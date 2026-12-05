// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Interpret Heidenhain Klartext (TNC 640) pro simulaci║
// ║  L/CC/C/CR, Q-parametry, FN, LBL, CALL LBL (REP), CALL PGM   ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Parser simulace (gcodeParser.js) čte ISO zápis (`G1 X50 Z-5`). Program
// z TNC 640 je ale v Klartextu (`7 L X+50 Z-5 FMAX`), takže se dřív
// nesimuloval vůbec (`X+50` není číslo pro regex). Tenhle modul program
// projede jako řízení — Q-parametry, skoky FN 9–12, podprogramy LBL,
// opakování CALL LBL … REP, volání CALL PGM — a pohyby vydá jako ISO řádky:
//   L … FMAX → G0, L … F/FU → G1 (G94/G95), C (kolem pólu CC) → G2/G3 I K,
//   CR … R → G2/G3 R, IX/IZ → přírůstky, CT → tečný oblouk G2/G3 I K,
//   RND R / CHF L → zkrátí sousední prvky a vloží oblouk / úsečku
//   (geometrie v heidenhainCorner.js), LP/CP/CTP → polárně kolem pólu CC. Ostatní řádky jdou jako komentář
//   (mapa řádků zůstává, zvýraznění ukazuje na původní řádek).
// Program v ISO / DIN PLUS (to píše náš generátor) se nemění (vrací null).

import { evalHeid } from './heidenhainExpr.js';
import { arcCenter, endTangent, tangentArc, cornerRound, cornerChamfer } from './heidenhainCorner.js';
import { expandCycle, SILENT_CYCLES } from './heidenhainCycles.js';
import { expandContourCycle } from './heidenhainContourCycles.js';

const MAX_STEPS = 200000;
const MAX_OUT = 200000;
const MAX_DEPTH = 19;       // TNC: 19 úrovní vnoření (LBL + PGM CALL)
const KLARTEXT_LINE = /^\s*\d*\s*(?:BEGIN\s+PGM|L\s+[XZI]|CC\s+[XZI]|C[RT]?\s+[XZI]|(?:LP|CP|CTP)\s+I?P[RA]|LBL\s|CALL\s+(?:LBL|PGM)|FN\s*\d+\s*:|Q[LR]?\d+\s*=|TOOL\s+CALL|CYCL\s+DEF)/im;

/** Je text Klartext (ne ISO)? */
export function isKlartext(code) {
  if (/^\s*\d*\s*BEGIN\s+PGM\b/im.test(code)) return true;
  return KLARTEXT_LINE.test(code) && !/^\s*N\d+\s*G\d/im.test(code);
}

function lineInfo(raw) {
  const ci = raw.indexOf(';');
  let s = (ci >= 0 ? raw.slice(0, ci) : raw).trim().replace(/\s*~$/, '').toUpperCase();   // ~ = pokračování bloku
  s = s.replace(/^\d+\s+/, '').replace(/^\d+$/, '');
  if (s.startsWith('*')) s = '';
  const lbl = /^LBL\s+(?:"([^"]*)"|'([^']*)'|(\d+))/.exec(s);
  return { code: s, label: lbl ? (lbl[1] ?? lbl[2] ?? String(+lbl[3])) : null };
}

const CONTOUR_CYCLES = new Set([810, 815, 820, 860, 870, 882, 883]);
const MOTION = new Set(['L', 'C', 'CR', 'CT', 'LP', 'CP', 'CTP']);
/** @type {Record<string, string>} */
const POLAR = { LP: 'L', CP: 'C', CTP: 'CT' };
const prepare = (lines) => ({ lines, info: lines.map(lineInfo) });
const fmt = (v) => String(Number(v.toFixed(4)) + 0);
const labelKey = (s) => { const m = /^(?:"([^"]*)"|'([^']*)'|(\d+))$/.exec(s.trim()); return m ? (m[1] ?? m[2] ?? String(+m[3])) : s.trim(); };

/**
 * Projede program Heidenhain Klartext.
 * @param {string} code
 * @param {{ resolveSub?: (name: string) => string | null, xScale?: number }} [opts]
 *   xScale = poloměr / zapsané X (0,5 při průměru) — pro střed oblouku I
 * @returns {{ lines: string[], map: number[], warnings: { line: number, msg: string }[] } | null}
 */
export function expandHeidenhain(code, opts = {}) {
  if (!isKlartext(code)) return null;
  const xScale = opts.xScale ?? 1;
  const main = prepare(code.split('\n'));
  const out = [], map = [], warnings = [];
  const Q = new Map(), warnedQ = new Set(), extCache = new Map();
  let steps = 0, halted = false;
  // Modální stav pohybu (zapsané souřadnice; null = neznámá poloha)
  const st = { x: null, z: null, ccx: null, ccz: null, feed: null, fmode: null, dr: 'G2', lastG: 'G1', /** @type {number | null} */ pr: null, /** @type {number | null} */ pa: null, ox: 0, oz: 0, m136: false, /** @type {number | null} */ cycle: null,
    /** @type {{ lbl: string | null, pgm: string | null } | null} */ contour: null };

  /** Poslední vydaný pohyb (index v out, geometrie, G, posuv/M) — RND/CHF ho zkrátí, CT z něj bere tečnu. */
  /** @type {{ idx: number, el: import('./heidenhainCorner.js').El | null, g: string, tail: string } | null} */
  let lastMove = null;
  /** @type {{ kind: string, val: number, orig: number, feed: number | null } | null} */
  let pendingCorner = null;
  /** Sběr obrysu pro cykly 810/815/820 (místo vydání pohybů). @type {{ idx: number, el: import('./heidenhainCorner.js').El | null, end: { x: number, z: number } | null }[] | null} */
  let capture = null;

  const warn = (line, msg) => {
    if (warnings.length < 30 && !warnings.some((w) => w.msg === msg)) warnings.push({ line, msg });
  };
  const emitAt = (text, orig) => { if (out.length < MAX_OUT) { out.push(text); map.push(orig); } };
  /** Prvek → ISO řádek (absolutně; oblouk se středem I K v poloměru). */
  const moveText = (g, el, tail) => {
    const xz = ` X${fmt(el.e.x / xScale)} Z${fmt(el.e.z)}`;
    if (el.type === 'line') return g + xz + tail;
    return (el.ccw ? 'G3' : 'G2') + xz + ` I${fmt(el.c.x - el.p.x)} K${fmt(el.c.z - el.p.z)}` + tail;
  };

  function loadPgm(name) {
    if (!extCache.has(name)) {
      const text = opts.resolveSub ? opts.resolveSub(name) : null;
      extCache.set(name, typeof text === 'string' ? prepare(text.split('\n')) : null);
    }
    return extCache.get(name);
  }

  /** @returns {'ret' | undefined} */
  function run(src, from, to, frame, fixed, depth, kind) {
    const origOf = (i) => (fixed ?? i);
    const lookup = (n) => {
      if (n.startsWith('QL')) return frame.ql.get(n) ?? 0;
      if (!Q.has(n) && !warnedQ.has(n)) { warnedQ.add(n); warn(-1, `${n} není v programu přiřazen – počítám 0 (na stroji může mít jinou hodnotu).`); }
      return Q.get(n) ?? 0;
    };
    const ev = (expr, i) => {
      const v = evalHeid(expr, lookup);
      if (Number.isNaN(v)) warn(origOf(i), `Výraz „${expr.trim()}“ nelze vyhodnotit.`);
      return v;
    };
    const setQ = (n, v) => { if (Number.isNaN(v)) return; if (n.startsWith('QL')) frame.ql.set(n, v); else Q.set(n, v); };
    const emit = (text, i) => {
      if (out.length >= MAX_OUT) { halted = true; warn(origOf(i), 'Rozbalený program je příliš dlouhý – simulace zkrácena.'); return; }
      out.push(text); map.push(origOf(i));
    };
    const comment = (i) => emit('; ' + src.lines[i].trim(), i);
    const findLabel = (key) => src.info.findIndex((f) => f.label === key);

    /** Slova pohybového bloku → hodnoty (X+Q1, IZ-5, F200, FU0.2, FMAX, DR-, R+10, M3). */
    const words = (s, i) => {
      const w = { m: [] };
      for (const tok of s.split(/\s+/).slice(1)) {
        if (tok === 'FMAX') { w.fmax = true; continue; }
        if (tok === 'FAUTO' || tok === 'RL' || tok === 'RR' || tok === 'R0') continue;
        const m = /^(IPR|IPA|PR|PA|IX|IZ|IY|X|Y|Z|DR|R|FU|FZ|F|M)([+-]?)(.*)$/.exec(tok);
        if (!m) continue;
        if (m[1] === 'DR') { w.dr = m[2] === '-' ? 'G2' : 'G3'; continue; }
        if (m[1] === 'M') { w.m.push('M' + m[3]); continue; }
        let v;
        if (/^Q[LR]?\d+$/.test(m[3])) v = lookup(m[3]);
        else if (m[3] === '' ) continue;
        else v = parseFloat(m[3]);
        if (!Number.isFinite(v)) { warn(origOf(i), `Hodnotu ${tok} nelze přečíst.`); continue; }
        w[m[1]] = m[2] === '-' ? -v : v;
      }
      // Posunutí nulového bodu (CYCL DEF 7 / TRANS DATUM) platí pro absolutní X/Z
      if (w.X != null) w.X += st.ox;
      if (w.Z != null) w.Z += st.oz;
      return w;
    };
    /** Posunutí nulového bodu: X+10 absolutně, IX+5 přírůstkově (zapsané jednotky). */
    const datum = (s) => {
      for (const a of s.matchAll(/\b(I?)([XZ])([+-]?)([\d.]+|Q[LR]?\d+)/g)) {
        let v = /^Q/.test(a[4]) ? lookup(a[4]) : parseFloat(a[4]);
        if (a[3] === '-') v = -v;
        if (!Number.isFinite(v)) continue;
        if (a[2] === 'X') st.ox = a[1] ? st.ox + v : v; else st.oz = a[1] ? st.oz + v : v;
      }
    };
    /**
     * Obrys pro 810/815/820: úsek LBL (CYCL DEF 14) nebo program SEL CONTOUR se projede
     * interpretem (RND/CHF/CT/polárně platí), pohyby se nevydají, jen se sesbírá geometrie.
     * @returns {{ start: { x: number, z: number }, els: import('./heidenhainCorner.js').El[] } | null}
     */
    const captureContour = (i) => {
      const c0 = st.contour;
      if (!c0) { warn(origOf(i), `Cyklus ${st.cycle}: chybí obrys (CYCL DEF 14 / SEL CONTOUR) – vynecháno.`); return null; }
      if (depth >= MAX_DEPTH) { warn(origOf(i), `Obrys cyklu ${st.cycle}: překročeno vnoření.`); return null; }
      let go;
      if (c0.lbl != null) {
        const t = findLabel(c0.lbl);
        if (t < 0) { warn(origOf(i), `Obrys LBL ${c0.lbl} nenalezen – cyklus ${st.cycle} vynechán.`); return null; }
        go = () => run(src, t + 1, src.lines.length, frame, fixed, depth + 1, 'sub');
      } else {
        const p = loadPgm(c0.pgm);
        if (!p) { warn(origOf(i), `Obrys ${c0.pgm} nenalezen (načti ho v CAM Editoru) – cyklus ${st.cycle} vynechán.`); return null; }
        go = () => run(p, 0, p.lines.length, { ql: new Map() }, fixed ?? i, depth + 1, 'pgm');
      }
      const save = { ...st }, saveLast = lastMove, savePend = pendingCorner, saveHalt = halted, n0 = out.length;
      st.x = null; st.z = null; lastMove = null; pendingCorner = null;
      capture = [];
      go();
      const cap = capture.sort((a, b) => a.idx - b.idx);
      capture = null;
      out.length = n0; map.length = n0;
      Object.assign(st, { x: save.x, z: save.z, ccx: save.ccx, ccz: save.ccz, dr: save.dr, fmode: save.fmode, feed: save.feed, pr: save.pr, pa: save.pa });
      lastMove = saveLast; pendingCorner = savePend; halted = saveHalt;
      const sx = st.ox * xScale, sz = st.oz;
      const sh = (p) => ({ x: p.x - sx, z: p.z - sz });
      if (!cap.length || !cap[0].end) { warn(origOf(i), `Obrys cyklu ${st.cycle}: neznámý počáteční bod (první blok potřebuje X i Z) – vynecháno.`); return null; }
      if (cap.slice(1).some((x) => !x.el)) { warn(origOf(i), `Obrys cyklu ${st.cycle} obsahuje prvek, který nejde dopočítat – vynecháno.`); return null; }
      return {
        start: sh(cap[0].end),
        els: cap.slice(1).map(({ el }) => ({ ...el, p: sh(el.p), e: sh(el.e), ...(el.c ? { c: sh(el.c) } : {}) })),
      };
    };
    /** CYCL CALL / M99: rozvine naposledy definovaný cyklus z výchozí polohy nástroje. */
    const callCycle = (i) => {
      if (st.cycle == null) { warn(origOf(i), 'CYCL CALL bez CYCL DEF – vynecháno.'); return; }
      if (SILENT_CYCLES.has(st.cycle)) return;
      if (CONTOUR_CYCLES.has(st.cycle)) {
        const ct = captureContour(i);
        if (!ct) return;
        const r = expandContourCycle(st.cycle, (n) => Q.get(n), { x: st.x, z: st.z, xScale, ox: st.ox, oz: st.oz }, ct);
        if (r.warn) warn(origOf(i), r.warn);
        for (const l of r.lines) emit(l, i);
        if (r.lines.length) { st.fmode = 'G95'; st.feed = null; }
        lastMove = null;
        return;
      }
      const r = expandCycle(st.cycle, (n) => Q.get(n), { x: st.x, z: st.z, xScale, ox: st.ox, oz: st.oz });
      if (!r) { warn(origOf(i), `Cyklus ${st.cycle} se nesimuluje – jeho dráha v náhledu chybí.`); return; }
      if (r.warn) warn(origOf(i), r.warn);
      for (const l of r.lines) emit(l, i);
      if (r.lines.some((l) => / G95 /.test(l + ' '))) { st.fmode = 'G95'; st.feed = null; }
      lastMove = null;
    };
    /** Cíl bloku v zapsaných souřadnicích (+ přírůstky IX/IZ). */
    const target = (w) => {
      const ax = (abs, inc, cur) => (w[abs] != null ? w[abs] : w[inc] != null ? (cur ?? 0) + w[inc] : cur);
      return { x: ax('X', 'IX', st.x), z: ax('Z', 'IZ', st.z) };
    };
    // M136 = posuv F v mm/ot (do M137), jinak F = mm/min; FU vždy mm/ot
    const feedWords = (w) => {
      let s = '';
      const m136 = w.m.find((x) => /^M0*13[67]$/.test(x));
      if (m136) st.m136 = /6$/.test(m136);
      const mode = w.FU != null ? 'G95' : w.F != null || m136 ? (st.m136 ? 'G95' : 'G94') : null;
      if (mode && mode !== st.fmode) { s += ' ' + mode; st.fmode = mode; }
      const f = w.FU ?? w.F;
      if (f != null) { st.feed = f; s += ` F${fmt(f)}`; }
      return s;
    };
    /**
     * Polární cíl LP / CP / CTP kolem pólu CC → w.X, w.Z (zapsané souřadnice).
     * PA se měří od +Z k +X (proti směru hodin), PR/PA jsou modální, IPR/IPA přírůstky.
     * CP: poloměr = vzdálenost od pólu, IPA přes 180° se vydá po půlkruzích.
     */
    const polarTarget = (w, k, i) => {
      if (st.ccx == null || st.ccz == null) { warn(origOf(i), `${k} bez pólu CC – vynecháno.`); return false; }
      const O = { x: st.ccx * xScale, z: st.ccz };
      const P = st.x != null && st.z != null ? { x: st.x * xScale, z: st.z } : null;
      const cur = P ? { pr: Math.hypot(P.x - O.x, P.z - O.z), pa: Math.atan2(P.x - O.x, P.z - O.z) * 180 / Math.PI } : null;
      const pr0 = k === 'CP' ? cur?.pr : st.pr ?? cur?.pr;
      const pa0 = k === 'CP' ? cur?.pa : st.pa ?? cur?.pa;
      const pr = k === 'CP' ? pr0 : w.PR ?? (w.IPR != null && pr0 != null ? pr0 + w.IPR : pr0);
      const pa = w.PA ?? (w.IPA != null && pa0 != null ? pa0 + w.IPA : pa0);
      if (pr == null || pa == null) { warn(origOf(i), `${k}: neznámá poloha nebo PR/PA – vynecháno.`); return false; }
      const at = (a) => ({ x: O.x + pr * Math.sin(a * Math.PI / 180), z: O.z + pr * Math.cos(a * Math.PI / 180) });
      if (k === 'CP' && w.IPA != null && Math.abs(w.IPA) > 180 && P && cur) {
        const ccw = (w.dr ?? st.dr) === 'G3', sg = ccw ? 1 : -1;
        let p = P;
        for (let a = 180; a < Math.abs(w.IPA) - 1e-9; a += 180) {
          const e = at(cur.pa + sg * a), el = { type: /** @type {'arc'} */ ('arc'), p, e, c: O, ccw };
          lastMove = { idx: out.length, el, g: ccw ? 'G3' : 'G2', tail: '' };
          if (capture) capture.push({ idx: out.length, el, end: e });
          emit(moveText('G1', el, ''), i);
          st.x = e.x / xScale; st.z = e.z; p = e;
        }
      }
      const E = at(pa);
      w.X = E.x / xScale; w.Z = E.z; delete w.IX; delete w.IZ;
      st.pr = pr; st.pa = pa;
      return true;
    };
    const coords = (t, w) => {
      let s = '';
      if (w.X != null || w.IX != null) s += t.x != null && st.x != null || w.X != null ? ` X${fmt(t.x)}` : ` U${fmt(w.IX)}`;
      if (w.Z != null || w.IZ != null) s += t.z != null && st.z != null || w.Z != null ? ` Z${fmt(t.z)}` : ` W${fmt(w.IZ)}`;
      return s;
    };

    let pc = from;
    while (pc < to && !halted) {
      if (++steps > MAX_STEPS) { halted = true; warn(origOf(pc), 'Program se zřejmě zacyklil – simulace zastavena.'); break; }
      const i = pc;
      const { code: c, label } = src.info[i];
      pc = i + 1;
      // Prázdný řádek beze změny; komentář a strukturní blok `* - …` jako komentář,
      // jinak by parser z textu `* - ZAPICH X20` četl pohyb na X20.
      if (!c) { emit(src.lines[i].trim() ? '; ' + src.lines[i].trim() : src.lines[i], i); continue; }
      let kw = (/^[A-Z]+/.exec(c) || [''])[0];
      let m;

      if (label != null) { comment(i); if (label === '0' && kind === 'sub') return 'ret'; continue; }
      if (kw === 'END' && /^END\s+PGM\b/.test(c)) { comment(i); if (kind === 'main') halted = true; return 'ret'; }
      if (MOTION.has(kw)) {
        const w = words(c, i);
        const pk = POLAR[kw];
        if (pk && !polarTarget(w, kw, i)) { comment(i); continue; }
        if (pk) kw = pk;      // LP → L, CP → C, CTP → CT (cíl už je v X/Z)
        const t = target(w);
        let g;
        if (kw === 'L' || kw === 'CT') g = w.fmax ? 'G0' : 'G1';
        else { g = w.dr ?? st.dr; st.dr = g; }
        // Geometrie prvku ve skutečných souřadnicích (pro RND/CHF/CT); null = neznámá poloha
        const P = st.x != null && st.z != null ? { x: st.x * xScale, z: st.z } : null;
        const E = t.x != null && t.z != null ? { x: t.x * xScale, z: t.z } : null;
        /** @type {import('./heidenhainCorner.js').El | null} */
        let el = null;
        if (P && E) {
          if (kw === 'L') el = { type: 'line', p: P, e: E };
          else if (kw === 'C' && st.ccx != null && st.ccz != null) el = { type: 'arc', p: P, e: E, c: { x: st.ccx * xScale, z: st.ccz }, ccw: g === 'G3' };
          else if (kw === 'CR') { const cc = arcCenter(P, E, w.R ?? 0, g === 'G3'); if (cc) el = { type: 'arc', p: P, e: E, c: cc, ccw: g === 'G3' }; }
          else if (kw === 'CT') { const d = lastMove?.el && endTangent(lastMove.el); if (d) el = tangentArc(P, d, E); }
        }
        if (kw === 'CT' && !el) warn(origOf(i), 'Tečný oblouk CT bez známého předchozího prvku – simulace kreslí přímku.');
        let line = g + coords(t, w);
        if (kw === 'C') {
          if (st.x == null || st.z == null || st.ccx == null) warn(origOf(i), 'Oblouk C bez známé polohy nebo pólu CC – v simulaci nepřesně.');
          line += ` I${fmt(((st.ccx ?? st.x ?? 0) - (st.x ?? 0)) * xScale)} K${fmt((st.ccz ?? st.z ?? 0) - (st.z ?? 0))}`;
        }
        if (kw === 'CR') line += ` R${fmt(w.R ?? 0)}`;
        let tail = w.fmax ? '' : feedWords(w);
        if (w.fmax) { const mf = w.m.find((x) => /^M0*13[67]$/.test(x)); if (mf) st.m136 = /6$/.test(mf); }
        const m99 = w.m.some((x) => /^M0*99$/.test(x));
        w.m = w.m.filter((x) => !/^M0*(99|89)$/.test(x));
        if (w.m.length) tail += ' ' + w.m.join(' ');
        // Blok bez pohybu (`L M8`, `L F0.2`, cíl = poloha): není prvek obrysu. RND/CHF
        // a CT se vztahují k předchozímu skutečnému pohybu, souřadnice se nevydají.
        if (kw === 'L' && P && E && Math.hypot(E.x - P.x, E.z - P.z) < 1e-9 && lastMove?.el) {
          if (tail) emit(g + tail, i); else comment(i);
          if (m99) callCycle(i);
          if (w.m.some((x) => /^M0*(2|30)$/.test(x))) { if (kind === 'main') halted = true; return 'ret'; }
          continue;
        }
        let rewrite = kw === 'CT' && el != null;
        if (pendingCorner) {
          const pc0 = pendingCorner;
          pendingCorner = null;
          const res = lastMove?.el && el ? (pc0.kind === 'RND' ? cornerRound(lastMove.el, el, pc0.val) : cornerChamfer(lastMove.el, el, pc0.val)) : null;
          if (res) {
            out[lastMove.idx] = moveText(lastMove.g, res.el1, lastMove.tail);
            const ce = capture?.find((x) => x.idx === lastMove.idx);
            if (ce) ce.el = res.el1;
            if (capture) capture.push({ idx: out.length, el: res.corner, end: res.corner.e });
            let ct = '';
            if (pc0.feed != null) { ct = ` F${fmt(pc0.feed)}`; if (w.F == null && w.FU == null && st.feed != null) tail += ` F${fmt(st.feed)}`; }
            emitAt(moveText(lastMove.g === 'G0' && g === 'G0' ? 'G0' : 'G1', res.corner, ct), pc0.orig);
            el = res.el2; rewrite = true;
          } else warn(pc0.orig, `${pc0.kind} ${fmt(pc0.val)}: roh nelze ${pc0.kind === 'RND' ? 'zaoblit' : 'srazit'} (neznámá poloha, rovnoběžné nebo krátké prvky${pc0.kind === 'CHF' ? ', CHF jen mezi přímkami' : ''}) – vynecháno.`);
        }
        line = rewrite && el ? moveText(g, el, tail) : line + tail;
        lastMove = { idx: out.length, el, g, tail };
        if (capture) capture.push({ idx: out.length, el, end: E });
        emit(line, i);
        st.x = t.x; st.z = t.z;
        if (m99) callCycle(i);
        if (w.m.some((x) => /^M0*(2|30)$/.test(x))) { if (kind === 'main') halted = true; return 'ret'; }
        continue;
      }
      if (kw === 'APPR' || kw === 'DEP') {
        // Nájezd / odjezd: přímka do zadaného bodu, DEP LT/LN LEN = odjezd o délku po tečně
        const w = words(c.replace(/^(APPR|DEP)\s+\S+/, '$1'), i);
        let t = target(w);
        const len = /\bLEN\s*([+-]?[\d.]+)/.exec(c), d = lastMove?.el && endTangent(lastMove.el);
        if (w.X == null && w.Z == null && w.IX == null && w.IZ == null && kw === 'DEP' && len && d && st.x != null && st.z != null) {
          const L = Math.abs(parseFloat(len[1]));
          t = { x: (st.x * xScale + d.x * L) / xScale, z: st.z + d.z * L };
        }
        if (t.x == null || t.z == null || (t.x === st.x && t.z === st.z)) { warn(origOf(i), `${kw}: bod nájezdu/odjezdu neznámý – vynecháno.`); comment(i); continue; }
        warn(origOf(i), 'APPR/DEP: nájezd a odjezd simulace kreslí jako přímku.');
        const g = w.fmax ? 'G0' : 'G1', tail = w.fmax ? '' : feedWords(w);
        const el = st.x != null && st.z != null ? { type: /** @type {'line'} */ ('line'), p: { x: st.x * xScale, z: st.z }, e: { x: t.x * xScale, z: t.z } } : null;
        lastMove = { idx: out.length, el, g, tail };
        emit(`${g} X${fmt(t.x)} Z${fmt(t.z)}${tail}`, i);
        st.x = t.x; st.z = t.z;
        continue;
      }
      if ((m = /^TRANS\s+DATUM\s+(AXIS|RESET)(.*)$/.exec(c))) {
        if (m[1] === 'RESET') { st.ox = 0; st.oz = 0; } else datum(m[2]);
        comment(i); continue;
      }
      if (kw === 'CC') {
        const w = words(c, i);
        st.ccx = w.X != null ? w.X : w.IX != null ? (st.x ?? 0) + w.IX : st.ccx ?? st.x;
        st.ccz = w.Z != null ? w.Z : w.IZ != null ? (st.z ?? 0) + w.IZ : st.ccz ?? st.z;
        comment(i); continue;
      }
      if (kw === 'RND' || kw === 'CHF') {
        // Roh mezi posledním a příštím pohybem — dopočítá se u příštího pohybu
        const v = new RegExp(`^${kw}\\s+${kw === 'RND' ? 'R' : ''}\\s*([+-]?[\\d.]+|Q[LR]?\\d+)`).exec(c);
        const f = /\bF([\d.]+)/.exec(c);
        const val = v ? (/^Q/.test(v[1]) ? lookup(v[1]) : Math.abs(parseFloat(v[1]))) : NaN;
        if (!Number.isFinite(val)) warn(origOf(i), `${kw}: hodnotu nelze přečíst – vynecháno.`);
        else pendingCorner = { kind: kw, val, orig: origOf(i), feed: f ? parseFloat(f[1]) : null };
        comment(i); continue;
      }
      // Pokračovací řádek parametrů cyklu: `Q551=+0 Q552=-30 …` (víc přiřazení číslem / Q)
      if (/^(?:Q\d+\s*=\s*[+-]?(?:[\d.]+|Q[LR]?\d+)\s+){1,}Q\d+\s*=\s*[+-]?(?:[\d.]+|Q[LR]?\d+)$/.test(c)) {
        for (const a of c.matchAll(/\b(Q\d+)\s*=\s*([+-]?(?:[\d.]+|Q[LR]?\d+))/g)) setQ(a[1], ev(a[2], i));
        comment(i); continue;
      }
      if ((m = /^(Q[LR]?\d+)\s*=\s*(.+)$/.exec(c))) { setQ(m[1], ev(m[2], i)); comment(i); continue; }
      if ((m = /^FN\s*(\d+)\s*:\s*(.*)$/.exec(c))) {
        const fn = +m[1], body = m[2];
        let a;
        if (fn <= 7 && (a = /^(Q[LR]?\d+)\s*=\s*(.+)$/.exec(body))) setQ(a[1], ev(a[2].replace(/\bDIV\b/g, '/'), i));
        else if ((fn === 8 || fn === 13) && (a = /^(Q[LR]?\d+)\s*=\s*(.+?)\s+(LEN|ANG)\s+(.+)$/.exec(body))) {
          const p = ev(a[2], i), q = ev(a[4], i);
          setQ(a[1], fn === 8 ? Math.hypot(p, q) : Math.atan2(q, p) * 180 / Math.PI);
        } else if (fn >= 9 && fn <= 12 && (a = /^IF\s+(.+?)\s+(EQU|NE|GT|LT)\s+(.+?)\s+GOTO\s+LBL\s+(.+)$/.exec(body))) {
          const p = ev(a[1], i), q = ev(a[3], i);
          const ok = a[2] === 'EQU' ? Math.abs(p - q) < 1e-9 : a[2] === 'NE' ? Math.abs(p - q) >= 1e-9 : a[2] === 'GT' ? p > q : p < q;
          if (ok) {
            const t = findLabel(labelKey(a[4]));
            if (t >= 0) pc = t; else { warn(origOf(i), `LBL ${a[4]} nenalezen.`); break; }
          }
        } else if (fn === 14) { warn(origOf(i), `FN 14: ${body} – chyba programu, simulace zastavena.`); halted = true; break; }
        else warn(origOf(i), `FN ${fn} simulace neumí – vynecháno.`);
        comment(i); continue;
      }
      if ((m = /^CALL\s+LBL\s+("[^"]*"|'[^']*'|\d+)(?:\s+REP\s*(\d+))?/.exec(c))) {
        const t = findLabel(labelKey(m[1]));
        comment(i);
        if (t < 0) { warn(origOf(i), `LBL ${m[1]} nenalezen – v simulaci chybí.`); continue; }
        if (m[2] != null) { for (let k = 0; k < +m[2] && !halted; k++) run(src, t + 1, i, frame, fixed, depth, kind); continue; }
        if (depth >= MAX_DEPTH) { warn(origOf(i), `CALL LBL ${m[1]}: překročeno vnoření ${MAX_DEPTH} úrovní.`); continue; }
        run(src, t + 1, src.lines.length, frame, fixed, depth + 1, 'sub');
        continue;
      }
      if ((m = /^(?:CALL\s+PGM|PGM\s+CALL)\s+"?([^"\s]+)"?/.exec(c))) {
        const name = m[1].replace(/^.*[\\/:]/, '').replace(/\.[A-Z0-9]+$/, '');
        const p = loadPgm(name);
        comment(i);
        if (!p) { warn(origOf(i), `Program ${name} nenalezen – v simulaci chybí (načti ho v CAM Editoru).`); continue; }
        if (depth >= MAX_DEPTH) { warn(origOf(i), `CALL PGM ${name}: překročeno vnoření.`); continue; }
        run(p, 0, p.lines.length, { ql: new Map() }, fixed ?? i, depth + 1, 'pgm');
        continue;
      }
      if (kw === 'TOOL' && /^TOOL\s+CALL\b/.test(c)) {
        const tn = /^TOOL\s+CALL\s+(\d+)/.exec(c), s = /\bS([\d.]+)/.exec(c);
        emit([tn ? `T${tn[1]}` : '', s ? `G97 S${s[1]}` : ''].join(' ').trim() || '; ' + src.lines[i].trim(), i);
        continue;
      }
      if (/^FUNCTION\s+TURNDATA\s+SPIN\b/.test(c)) {
        const vc = /VC:\s*([\d.]+)/.exec(c), sm = /SMAX:\s*([\d.]+)/.exec(c), s = /\bS:\s*([\d.]+)/.exec(c);
        if (sm) emit(`G26 S${sm[1]}`, i);
        if (/VCONST:\s*ON/.test(c) && vc) emit(`G96 S${vc[1]}`, i);
        else if (s) emit(`G97 S${s[1]}`, i);
        else if (!sm) comment(i);
        continue;
      }
      if ((m = /^CYCL\s+DEF\s+(\d+)(?:\.(\d+))?(.*)$/.exec(c))) {
        const n = +m[1];
        if (n === 7) { if (m[2] && +m[2] > 0) datum(m[3]); comment(i); continue; }
        if (n === 14) {   // CYCL DEF 14.1 CONTOUR LABEL 2 – obrys pro 810/815/820
          const lb = /LABEL\s*("[^"]*"|'[^']*'|\d+)/.exec(m[3]);
          if (lb) st.contour = { lbl: labelKey(lb[1]), pgm: null };
          comment(i); continue;
        }
        st.cycle = n;
        // Parametry napsané na témže řádku (`… Q215=+0 Q460=+2`)
        for (const a of m[3].matchAll(/\b(Q\d+)\s*=\s*([+-]?(?:[\d.]+|Q[LR]?\d+))/g)) setQ(a[1], ev(a[2], i));
        comment(i); continue;
      }
      if ((m = /^SEL\s+CONTOUR\s+"?([^"\s]+)"?/.exec(c))) {
        st.contour = { lbl: null, pgm: m[1].replace(/^.*[\\/:]/, '').replace(/\.[A-Z0-9]+$/, '') };
        comment(i); continue;
      }
      if ((m = /^CYCL\s+CALL\b(.*)$/.exec(c))) {
        comment(i);
        const pos = /^\s*POS\b(.*)$/.exec(m[1]);
        if (pos) {
          const w = words('POS ' + pos[1], i), t = target(w);
          // Jen známé osy (dřív neznámá osa = 0, tj. přejezd do osy / na Z0)
          const ax = `${t.x != null ? ` X${fmt(t.x)}` : ''}${t.z != null ? ` Z${fmt(t.z)}` : ''}`;
          if (ax) emit('G0' + ax, i);
          if (t.x == null || t.z == null) warn(origOf(i), 'CYCL CALL POS: poloha v jedné ose neznámá – cyklus se může vynechat.');
          st.x = t.x; st.z = t.z;
        }
        callCycle(i);
        continue;
      }
      if (kw === 'CYCL' || kw === 'TCH') { warn(origOf(i), `Cyklus „${c.slice(0, 40)}“ se nesimuluje – jeho dráha v náhledu chybí.`); comment(i); continue; }
      if (/^M0*(2|30)\b/.test(c)) { emit(c, i); if (kind === 'main') halted = true; return 'ret'; }
      if (/^M0*13[67]\b/.test(c)) {     // M136 / M137 samostatně: přepnutí jednotek posuvu
        st.m136 = /^M0*136/.test(c);
        const mode = st.m136 ? 'G95' : 'G94';
        emit(mode !== st.fmode ? `${mode} ; ${c}` : c, i); st.fmode = mode; continue;
      }
      if (/^M\d+/.test(c)) { emit(c, i); continue; }
      comment(i);    // BEGIN PGM, BLK FORM, FUNCTION MODE, STOP, …
    }
    return undefined;
  }

  run(main, 0, main.lines.length, { ql: new Map() }, null, 0, 'main');
  if (pendingCorner) warn(pendingCorner.orig, `${pendingCorner.kind} bez následujícího pohybu – vynecháno.`);
  return { lines: out, map, warnings };
}
