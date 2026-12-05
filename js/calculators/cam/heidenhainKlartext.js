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
//   CR … R → G2/G3 R, IX/IZ → přírůstky. Ostatní řádky jdou jako komentář
//   (mapa řádků zůstává, zvýraznění ukazuje na původní řádek).
// Program v ISO / DIN PLUS (to píše náš generátor) se nemění (vrací null).

import { evalHeid } from './heidenhainExpr.js';

const MAX_STEPS = 200000;
const MAX_OUT = 200000;
const MAX_DEPTH = 19;       // TNC: 19 úrovní vnoření (LBL + PGM CALL)
const KLARTEXT_LINE = /^\s*\d*\s*(?:BEGIN\s+PGM|L\s+[XZI]|CC\s+[XZI]|CR?\s+[XZI]|LBL\s|CALL\s+(?:LBL|PGM)|FN\s*\d+\s*:|Q[LR]?\d+\s*=|TOOL\s+CALL|CYCL\s+DEF)/im;

/** Je text Klartext (ne ISO)? */
export function isKlartext(code) {
  if (/^\s*\d*\s*BEGIN\s+PGM\b/im.test(code)) return true;
  return KLARTEXT_LINE.test(code) && !/^\s*N\d+\s*G\d/im.test(code);
}

function lineInfo(raw) {
  const ci = raw.indexOf(';');
  let s = (ci >= 0 ? raw.slice(0, ci) : raw).trim().toUpperCase();
  s = s.replace(/^\d+\s+/, '').replace(/^\d+$/, '');
  if (s.startsWith('*')) s = '';
  const lbl = /^LBL\s+(?:"([^"]*)"|'([^']*)'|(\d+))/.exec(s);
  return { code: s, label: lbl ? (lbl[1] ?? lbl[2] ?? String(+lbl[3])) : null };
}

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
  const st = { x: null, z: null, ccx: null, ccz: null, feed: null, fmode: null, dr: 'G2', lastG: 'G1' };

  const warn = (line, msg) => {
    if (warnings.length < 30 && !warnings.some((w) => w.msg === msg)) warnings.push({ line, msg });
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
        const m = /^(IX|IZ|IY|X|Y|Z|DR|R|FU|FZ|F|M)([+-]?)(.*)$/.exec(tok);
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
      return w;
    };
    /** Cíl bloku v zapsaných souřadnicích (+ přírůstky IX/IZ). */
    const target = (w) => {
      const ax = (abs, inc, cur) => (w[abs] != null ? w[abs] : w[inc] != null ? (cur ?? 0) + w[inc] : cur);
      return { x: ax('X', 'IX', st.x), z: ax('Z', 'IZ', st.z) };
    };
    const feedWords = (w) => {
      let s = '';
      const mode = w.FU != null ? 'G95' : w.F != null ? 'G94' : null;
      if (mode && mode !== st.fmode) { s += ' ' + mode; st.fmode = mode; }
      const f = w.FU ?? w.F;
      if (f != null) { st.feed = f; s += ` F${fmt(f)}`; }
      return s;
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
      if (!c) { emit(src.lines[i], i); continue; }
      const kw = (/^[A-Z]+/.exec(c) || [''])[0];
      let m;

      if (label != null) { comment(i); if (label === '0' && kind === 'sub') return 'ret'; continue; }
      if (kw === 'END' && /^END\s+PGM\b/.test(c)) { comment(i); if (kind === 'main') halted = true; return 'ret'; }
      if (kw === 'L' || kw === 'C' || kw === 'CR' || kw === 'CT') {
        const w = words(c, i);
        const t = target(w);
        let g;
        if (kw === 'L') g = w.fmax ? 'G0' : 'G1';
        else if (kw === 'CT') { g = 'G1'; warn(origOf(i), 'Tečný oblouk CT simulace kreslí jako přímku.'); }
        else { g = w.dr ?? st.dr; st.dr = g; }
        let line = g + coords(t, w);
        if (kw === 'C') {
          if (st.x == null || st.z == null || st.ccx == null) warn(origOf(i), 'Oblouk C bez známé polohy nebo pólu CC – v simulaci nepřesně.');
          line += ` I${fmt(((st.ccx ?? st.x ?? 0) - (st.x ?? 0)) * xScale)} K${fmt((st.ccz ?? st.z ?? 0) - (st.z ?? 0))}`;
        }
        if (kw === 'CR') line += ` R${fmt(w.R ?? 0)}`;
        if (!w.fmax) line += feedWords(w);
        if (w.m.length) line += ' ' + w.m.join(' ');
        emit(line, i);
        st.x = t.x; st.z = t.z;
        if (w.m.some((x) => /^M0*(2|30)$/.test(x))) { if (kind === 'main') halted = true; return 'ret'; }
        continue;
      }
      if (kw === 'CC') {
        const w = words(c, i);
        st.ccx = w.X != null ? w.X : w.IX != null ? (st.x ?? 0) + w.IX : st.ccx ?? st.x;
        st.ccz = w.Z != null ? w.Z : w.IZ != null ? (st.z ?? 0) + w.IZ : st.ccz ?? st.z;
        comment(i); continue;
      }
      if (kw === 'LP' || kw === 'CP' || kw === 'RND' || kw === 'CHF') {
        warn(origOf(i), `${kw} (${kw === 'RND' || kw === 'CHF' ? 'zaoblení/sražení rohu' : 'polární souřadnice'}) simulace neumí – vynecháno.`);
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
      if (kw === 'CYCL' || kw === 'TCH') { if (kw === 'TCH' || /^CYCL\s+DEF/.test(c)) warn(origOf(i), `Cyklus „${c.slice(0, 40)}“ se nesimuluje – jeho dráha v náhledu chybí.`); comment(i); continue; }
      if (/^M0*(2|30)\b/.test(c)) { emit(c, i); if (kind === 'main') halted = true; return 'ret'; }
      if (/^M\d+/.test(c)) { emit(c, i); continue; }
      comment(i);    // BEGIN PGM, BLK FORM, FUNCTION MODE, STOP, …
    }
    return undefined;
  }

  run(main, 0, main.lines.length, { ql: new Map() }, null, 0, 'main');
  return { lines: out, map, warnings };
}
