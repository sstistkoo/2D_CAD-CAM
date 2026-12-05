// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – CYCLE95 (hrubování po obrysu, Sinumerik) v simulaci ║
// ║  + volání CYCLE93 / CYCLE97 (sinumerikTurnCycles.js)         ║
// ╚══════════════════════════════════════════════════════════════╝
//
// CYCLE95(NPP, MID, FALZ, FALX, FAL, FF1, FF2, FF3, VARI, DT, DAM, _VRT)
//   NPP   obrys: podprogram "KONTUR" nebo úsek "ANF:END" v témže programu
//   MID   max. hloubka přísuvu (poloměr)     FALZ / FALX  přídavek v Z / X (poloměr)
//   FAL   přídavek po obrysu (když FALZ/FALX chybí)
//   FF1   posuv hrubování, FF2 do zápichů (nekreslí se), FF3 dokončení
//   VARI  1–12: liché podélně, sudé čelně; 1–4 hrubování, 5–8 dokončení, 9–12 obojí
//         (vnější / vnitřní pozná výpočet sám z polohy nástroje)
//   _VRT  odskok (výchozí 1 mm)
// sinumerikInterp.js obrys najde, dosadí R-parametry a místo řádku cyklu vydá
// značku `;@CYC n`. Tady se značka rozvine z polohy nástroje před cyklem:
// třísky počítá stejný kód jako obrysové cykly TNC 810/820 a Fanuc G71/G72
// (heidenhainContourCycles.js). Zápichy (FF2) se nehrubují, DT/DAM se nekreslí.

import { expandSinumerik } from './sinumerikInterp.js';
import { getArcParams } from './camMath.js';
import { expandContourCycle } from './heidenhainContourCycles.js';
import { groove93, thread97 } from './sinumerikTurnCycles.js';

const NUM = '([-+]?(?:\\d+\\.?\\d*|\\.\\d+))';

/** Řádek → G-kódy a hodnoty X/Z (AC/IC), U/W, I/K, CR, F. */
function parse(raw) {
  let s = raw.toUpperCase();
  const ci = s.indexOf(';');
  if (ci >= 0) s = s.slice(0, ci);
  s = s.replace(/^\s*N\d+\s*/, '').replace(/"[^"]*"/g, '""');
  /** @type {Record<string, number>} */
  const w = {};
  const absAx = new Set(), incAx = new Set();
  s = s.replace(new RegExp(`\\b([XZ])\\s*=\\s*(AC|IC)\\s*\\(\\s*${NUM}\\s*\\)`, 'g'), (m, ax, k, v) => {
    w[ax] = parseFloat(v); (k === 'AC' ? absAx : incAx).add(ax); return ' ';
  });
  const cr = new RegExp(`\\bCR\\s*=\\s*${NUM}`).exec(s);
  if (cr) w.CR = parseFloat(cr[1]);
  const corner = /\b(RND|CHR|CHF)\s*=/.test(s);
  s = s.replace(/\b[A-Z]{2,}[A-Z0-9_]*\s*=\s*\S*/g, ' ');     // CR=, RND=, LIMS=… pryč
  for (const a of s.matchAll(new RegExp(`(?<![A-Z_])([XZUWIKF])\\s*${NUM}`, 'g'))) if (!(a[1] in w)) w[a[1]] = parseFloat(a[2]);
  const gs = [...s.matchAll(/(?<![A-Z_])G\s*0*(\d+)(?![.\d])/g)].map((a) => +a[1]);
  const home = /\b(G75|SUPA|GO_HOME)/.test(s);
  return { w, gs, absAx, incAx, corner, home, empty: !s.trim() };
}

/**
 * Rozvine značky `;@CYC n` (CYCLE93/95/97) z výstupu sinumerikInterp.js.
 * @param {{ lines: string[], map: number[], warnings: { line: number, msg: string }[], cycles: { name: string, args: number[], contour: string[] }[] }} ex
 * @param {number} xs  poloměr / zapsané X (0,5 při průměru)
 */
export function expandSinumerikCycles(ex, xs) {
  const out = [], map = [], warnings = [...ex.warnings];
  const warn = (line, msg) => { if (warnings.length < 30 && !warnings.some((w) => w.msg === msg)) warnings.push({ line, msg }); };
  let x = null, z = null, inc = false, feed = null;
  /** Nový cíl v zapsaných souřadnicích podle řádku (G90/G91, AC/IC, U/W). */
  const step = (p, cx, cz, incMode) => {
    const ax = (A, D, cur) => {
      if (p.w[A] == null) return p.w[D] != null && cur != null ? cur + p.w[D] : cur;
      const rel = p.incAx.has(A) || (incMode && !p.absAx.has(A));
      return rel ? (cur == null ? null : cur + p.w[A]) : p.w[A];
    };
    return [ax('X', 'U', cx), ax('Z', 'W', cz)];
  };

  ex.lines.forEach((line, k) => {
    const mk = /^;@CYC (\d+)$/.exec(line);
    if (!mk) {
      out.push(line); map.push(ex.map[k]);
      const p = parse(line);
      if (p.empty) return;
      if (p.gs.includes(91)) inc = true;
      if (p.gs.includes(90)) inc = false;
      if (p.w.F != null && !p.gs.includes(4)) feed = p.w.F;
      if (p.home) { x = null; z = null; return; }
      if (p.gs.includes(4)) return;
      [x, z] = step(p, x, z, inc);
      return;
    }
    const orig = ex.map[k];
    const cyc = ex.cycles[+mk[1]];
    out.push('; ' + cyc.name); map.push(orig);
    if (cyc.name !== 'CYCLE95') {
      if (x == null || z == null) { warn(orig, `${cyc.name}: neznámá poloha nástroje před cyklem – vynecháno.`); return; }
      const res = (cyc.name === 'CYCLE93' ? groove93 : thread97)(cyc.args, { x, z, xs, feed });
      if (res.warn) warn(orig, res.warn);
      for (const l of res.lines ?? []) { out.push(l); map.push(orig); }
      return;
    }
    const [MID, FALZ, FALX, FAL, FF1, , FF3, VARI, , , VRT] = cyc.args;
    const ok = (v) => Number.isFinite(v);
    const v = ok(VARI) ? Math.trunc(Math.abs(VARI)) % 100 : 0;
    if (v < 1 || v > 12) { warn(orig, `CYCLE95: VARI=${ok(VARI) ? VARI : '?'} simulace nezná – vynecháno.`); return; }
    if (x == null || z == null) { warn(orig, 'CYCLE95: neznámá poloha nástroje před cyklem – vynecháno.'); return; }
    const rough = v <= 4 || v >= 9, finish = v >= 5;
    if (rough && !(MID > 0)) { warn(orig, 'CYCLE95: chybí hloubka přísuvu MID – vynecháno.'); return; }
    // Obrys: první blok = počáteční bod, dál prvky (skutečný poloměr)
    let cx = null, cz = null, cInc = false, g = 1, corner = false;
    /** @type {{ x: number, z: number } | null} */
    let start = null;
    /** @type {import('./heidenhainCorner.js').El[]} */
    const els = [];
    for (const l of cyc.contour) {
      const p = parse(l);
      if (p.empty) continue;
      if (p.gs.includes(91)) cInc = true;
      if (p.gs.includes(90)) cInc = false;
      const mg = p.gs.find((q) => q <= 3);
      if (mg != null) g = mg;
      if (p.corner) corner = true;
      // Blok bez souřadnice (G42, F…, samotné návěští ANF:) není bod obrysu – jinak by se
      // počátečním bodem obrysu stala poloha nástroje
      if (p.w.X == null && p.w.Z == null && p.w.U == null && p.w.W == null) continue;
      const [nx, nz] = step(p, cx ?? (start ? null : x), cz ?? (start ? null : z), cInc);
      if (nx == null || nz == null || (nx === cx && nz === cz)) continue;
      const e = { x: nx * xs, z: nz };
      if (!start) { start = e; cx = nx; cz = nz; continue; }
      const pt = { x: cx * xs, z: cz };
      if (g >= 2) {
        const ccw = g === 3;
        let c = null;
        if (p.w.I != null || p.w.K != null) c = { x: pt.x + (p.w.I ?? 0), z: pt.z + (p.w.K ?? 0) };
        else if (p.w.CR != null) { const ap = getArcParams(pt, e, p.w.CR, ccw ? 'G3' : 'G2'); if (!ap.error) c = { x: ap.cx, z: ap.cz }; }
        if (!c) { warn(orig, 'CYCLE95: oblouk obrysu nejde dopočítat – vynecháno.'); return; }
        els.push({ type: /** @type {'arc'} */ ('arc'), p: pt, e, c, ccw });
      } else els.push({ type: /** @type {'line'} */ ('line'), p: pt, e });
      cx = nx; cz = nz;
    }
    if (!start || !els.length) { warn(orig, 'CYCLE95: obrys je prázdný – vynecháno.'); return; }
    if (corner) warn(orig, 'CYCLE95: sražení/zaoblení RND/CHR/CHF v obrysu simulace nekreslí.');
    const fx = ok(FALX) ? FALX : ok(FAL) ? FAL : 0, fz = ok(FALZ) ? FALZ : ok(FAL) ? FAL : 0;
    const Q = {
      Q215: rough && finish ? 0 : rough ? 1 : 2, Q463: ok(MID) ? MID : 2, Q460: ok(VRT) && VRT > 0 ? VRT : 1,
      Q483: Math.abs(fx) * 2, Q484: Math.abs(fz), Q478: ok(FF1) ? FF1 : feed ?? undefined, Q505: ok(FF3) ? FF3 : undefined,
    };
    const res = expandContourCycle(v % 2 ? 810 : 820, (n) => Q[n], { x, z, xScale: xs }, { start, els });
    if (res.warn) warn(orig, res.warn.replace(/Cyklus 8[12]0/, 'CYCLE95'));
    for (const l of res.lines) { out.push(l); map.push(orig); }
  });
  return { lines: out, map, warnings };
}

/**
 * Sinumerik: R-parametry, skoky, podprogramy (sinumerikInterp.js) a pak CYCLE95.
 * @param {string} code
 * @param {{ resolveSub?: (name: string) => string | null }} subOpts
 * @param {number} xScale
 */
export function expandSinumerikAll(code, subOpts, xScale) {
  const ex = expandSinumerik(code, subOpts);
  if (!ex || !ex.cycles.length) return ex;
  return expandSinumerikCycles(ex, xScale);
}
