// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Soustružnické cykly Fanuc pro simulaci              ║
// ║  G71 podélné hrubování, G72 čelní, G70 dokončení po obrysu   ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Program ze stroje s cykly G71/G72/G70 (dvoublokový zápis řady 0i):
//   G71 U2.0 R0.5                  hloubka třísky d (poloměr), odskok e
//   G71 P10 Q20 U0.4 W0.1 F0.25    obrys N10–N20, přídavky Δu (jako X), Δw, posuv
//   N10 G0 X20 … N20 X62           obrys hotového dílu (řízení ho při G71 jen čte)
//   G70 P10 Q20                    dokončení po obrysu, návrat do výchozího bodu
// Dřív parser četl U/W z řádků cyklu jako pohyby (nástroj poskočil) a místo
// hrubování projel jednou obrys. Tady se cykly rozvinou na pohyby: hrubovací
// třísky počítá stejný kód jako obrysové cykly TNC 810/820
// (heidenhainContourCycles.js), dokončení G70 = bloky obrysu + návrat.
// G76 závit (dvoublokový zápis 0i) – průchody G32 s konstantním průřezem třísky,
// viz thread76(). G73 opakování tvaru a zápichy G74/G75 – fanucGrooveCycles.js.
//
// Běží PO fanucMacro.js (proměnné už jsou čísla). Program bez G70–G76 → null.

import { expandFanuc } from './fanucMacro.js';
import { getArcParams } from './camMath.js';
import { expandContourCycle } from './heidenhainContourCycles.js';
import { patternRepeat73, peckGroove } from './fanucGrooveCycles.js';

const fmt = (v) => String(Number(v.toFixed(4)) + 0);
const NUM = '([-+]?(?:\\d+\\.?\\d*|\\.\\d+))';

/** Hodnota adresy v mm; zápis bez desetinné tečky = µm (P, Q u G76, D u G71). */
const um = (code, a) => {
  const m = new RegExp(`${a}\\s*${NUM}`).exec(code);
  return m ? (m[1].includes('.') ? Math.abs(+m[1]) : Math.abs(+m[1]) / 1000) : null;
};

/**
 * G76 – závitový cyklus (Fanuc 0i, dvoublokový zápis):
 *   G76 P(m)(r)(a) Q(Δdmin) R(d)        m dokončovacích průchodů, r sražení, a úhel nože;
 *                                       Δdmin nejmenší přísuv (µm), d přídavek na dokončení
 *   G76 X(U) Z(W) R(i) P(k) Q(Δd) F(L)  X = průměr dna závitu, i = kužel (poloměr začátek − konec),
 *                                       k = výška závitu (µm, poloměr), Δd = 1. přísuv (µm), L = stoupání
 * Přísuv n-tého průchodu Δd·√n (alespoň o Δdmin víc než minule) do k − d, pak m průchodů na
 * plnou hloubku. Průchod: rychloposuv X do hloubky, G32 do Z, rychloposuv X a Z zpět do
 * výchozího bodu. Sražení na konci (r) se nekreslí. Vnější/vnitřní podle polohy nástroje.
 * @param {Record<string, number>} w @param {string} code
 * @param {{ m: number, dmin: number, d: number } | null} f1  1. blok
 * @param {number} x @param {number} z @param {number} xs
 * @returns {{ lines: string[], warn?: undefined } | { lines: null, warn: string }}
 */
function thread76(w, code, f1, x, z, xs) {
  const xe = w.X != null ? w.X : w.U != null ? x + w.U : null;
  const ze = w.Z != null ? w.Z : w.W != null ? z + w.W : null;
  const k = um(code, 'P') ?? um(code, 'K'), d1 = um(code, 'Q') ?? um(code, 'D');
  const L = w.F ?? w.E;
  if (xe == null || ze == null || !(k > 0) || !(d1 > 0) || !(L > 0)) {
    return { lines: null, warn: 'G76: chybí cíl X/Z, výška závitu P, přísuv Q nebo stoupání F – vynecháno.' };
  }
  const m = f1 ? Math.max(1, f1.m) : 1, dmin = f1 ? f1.dmin : 0, fin = f1 ? Math.min(f1.d, k) : 0;
  const s = x >= xe ? 1 : -1;                    // vnější: nástroj nad dnem, přísuv k ose
  const crestEnd = xe * xs + s * k, taper = w.R ?? w.I ?? 0;
  const depths = [];
  for (let n = 1, prev = 0; n < 10000; n++) {
    const dd = Math.min(Math.max(d1 * Math.sqrt(n), prev + dmin), k - fin);
    depths.push(dd); prev = dd;
    if (dd >= k - fin - 1e-9) break;
  }
  for (let j = 0; j < m; j++) depths.push(k);
  const X = (r) => `X${fmt(r / xs)}`;
  const out = [];
  for (const dd of depths) {
    const rEnd = crestEnd - s * dd;
    out.push(`G0 ${X(rEnd + taper)}`, `G32 ${taper ? X(rEnd) + ' ' : ''}Z${fmt(ze)} F${fmt(L)}`, `G0 X${fmt(x)}`, `G0 Z${fmt(z)}`);
  }
  return { lines: out };
}

/** Kód řádku: velkými, bez komentářů ( ) a ;, bez `/`; číslo bloku N, slova, G-kódy. */
function lineInfo(raw) {
  let s = raw.replace(/\([^)]*\)?/g, ' ').toUpperCase();
  const ci = s.indexOf(';');
  if (ci >= 0) s = s.slice(0, ci);
  s = s.trim();
  if (s.startsWith('/')) s = s.slice(1).trim();
  let n = null, m;
  if ((m = /^N\s*(\d+)\s*/.exec(s))) { n = parseInt(m[1], 10); s = s.slice(m[0].length); }
  if (s.startsWith('%') || /^O\d/.test(s) || /^<[^>]*>/.test(s)) s = '';
  /** @type {Record<string, number>} */
  const w = {};
  for (const a of s.matchAll(new RegExp(`([A-FH-Z])\\s*${NUM}`, 'g'))) if (!(a[1] in w)) w[a[1]] = parseFloat(a[2]);
  const gs = [...s.matchAll(/G\s*0*(\d+)(?![.\d])/g)].map((a) => +a[1]);
  return { code: s, n, w, gs, raw: s };
}

/**
 * Rozvine cykly G70–G76 v (už makry rozbaleném) programu Fanuc.
 * @param {string[]} lines
 * @param {{ xScale?: number }} [opts]  xScale = poloměr / zapsané X (0,5 při průměru)
 * @returns {{ lines: string[], map: number[], warnings: { line: number, msg: string }[] } | null}
 */
export function expandFanucCycles(lines, opts = {}) {
  const info = lines.map(lineInfo);
  if (!info.some((f) => f.gs.some((g) => g >= 70 && g <= 76))) return null;
  const xs = opts.xScale ?? 1;
  const out = [], map = [], warnings = [];
  const warn = (line, msg) => { if (warnings.length < 30 && !warnings.some((w) => w.msg === msg)) warnings.push({ line, msg }); };
  const emit = (t, i) => { out.push(t); map.push(i); };
  /** @type {Record<number, { d: number, e: number }>} */
  const first = {};
  /** @type {{ m: number, dmin: number, d: number } | null} */
  let first76 = null;
  /** @type {{ di: number, dk: number, d: number } | null} */
  let first73 = null;
  let x = null, z = null, feed = null;

  const findN = (n, from = 0) => { for (let k = from; k < info.length; k++) if (info[k].n === n) return k; return -1; };
  const findBack = (n, i) => { for (let k = i - 1; k >= 0; k--) if (info[k].n === n) return k; return -1; };
  /**
   * Řádky obrysu [ns, nf], nebo null. Čísla bloků se v programu opakují (N10 u každého
   * nástroje): bere se nejbližší obrys – u G71/G72/G73 nejdřív za cyklem, u G70 (obrys
   * bývá před ním) nejdřív před cyklem.
   */
  const range = (ns, nf, i, back = false) => {
    let a = back ? findBack(ns, i) : findN(ns, i + 1);
    if (a < 0) a = back ? findN(ns, i + 1) : findBack(ns, i);
    const b = a >= 0 ? findN(nf, a) : -1;
    if (a < 0 || b < 0) { warn(i, `Obrys N${ns}–N${nf} nenalezen – cyklus vynechán.`); return null; }
    return [a, b];
  };
  /** Obrys N…N ve skutečných souřadnicích (poloměr) z výchozího bodu (zapsané x0, z0). */
  const contourOf = (a, b, x0, z0, i) => {
    let cx = x0, cz = z0, g = 1;
    /** @type {{ x: number, z: number } | null} */
    let start = null;
    /** @type {import('./heidenhainCorner.js').El[]} */
    const els = [];
    for (let k = a; k <= b; k++) {
      const { w, gs, code } = info[k];
      if (!code) continue;
      if (/,\s*[CR]/.test(code)) warn(k, 'Sražení/zaoblení „,C“ / „,R“ v obrysu cyklu simulace nekreslí.');
      const mg = gs.find((v) => v <= 3);
      if (mg != null) g = mg;
      const nx = w.X != null ? w.X : w.U != null ? cx + w.U : cx;
      const nz = w.Z != null ? w.Z : w.W != null ? cz + w.W : cz;
      if (nx === cx && nz === cz) continue;
      const p = { x: cx * xs, z: cz }, e = { x: nx * xs, z: nz };
      if (!start) start = e;
      else if (g >= 2) {
        const ccw = g === 3;
        let c = null;
        if (w.I != null || w.K != null) c = { x: p.x + (w.I ?? 0), z: p.z + (w.K ?? 0) };
        else if (w.R != null) { const ap = getArcParams(p, e, w.R, ccw ? 'G3' : 'G2'); if (!ap.error) c = { x: ap.cx, z: ap.cz }; }
        if (!c) { warn(i, `Oblouk v obrysu (řádek ${k + 1}) nejde dopočítat – cyklus vynechán.`); return null; }
        els.push({ type: /** @type {'arc'} */ ('arc'), p, e, c, ccw });
      } else els.push({ type: /** @type {'line'} */ ('line'), p, e });
      cx = nx; cz = nz;
    }
    if (!start || !els.length) { warn(i, 'Obrys cyklu je prázdný – cyklus vynechán.'); return null; }
    return { start, els };
  };
  /** Za řádkem i následuje obrys a..b (jen prázdné/komentáře mezi) → vrátí b, jinak i. */
  const skipContour = (i, a, b) => {
    if (a <= i) return i;                      // obrys před cyklem (typicky G70) – nic nepřeskakovat
    for (let k = i + 1; k < a; k++) if (info[k].code) return i;
    return b;
  };

  for (let i = 0; i < info.length; i++) {
    const { w, gs, code } = info[i];
    const cyc = gs.find((g) => g >= 70 && g <= 76);
    if (cyc == null) {
      emit(lines[i], i);
      if (!code) continue;
      if (w.F != null && !gs.includes(4)) feed = w.F;
      if (gs.some((g) => g === 28 || g === 30 || g === 50 || g === 53)) { if (gs.some((g) => g === 28 || g === 30)) { x = null; z = null; } continue; }
      if (gs.includes(4)) continue;
      if (w.X != null) x = w.X; else if (w.U != null && x != null) x += w.U;
      if (w.Z != null) z = w.Z; else if (w.W != null && z != null) z += w.W;
      continue;
    }
    emit('; ' + lines[i].trim(), i);         // řádek cyklu sám nic nepohne
    const pq = w.P != null && w.Q != null;
    if (cyc === 73 && !pq) {                   // 1. blok G73 U(Δi) W(Δk) R(d)
      first73 = { di: w.U ?? 0, dk: w.W ?? 0, d: w.R ?? 1 };
      continue;
    }
    if ((cyc === 71 || cyc === 72) && !pq) {
      // 1. blok: G71 U(d) R(e) / G72 W(d) R(e)
      first[cyc] = { d: Math.abs((cyc === 71 ? w.U : w.W) ?? 0), e: Math.abs(w.R ?? 0) };
      continue;
    }
    if ((cyc === 71 || cyc === 72 || cyc === 73) && pq) {
      const r = range(w.P, w.Q, i);
      if (!r) continue;
      const [a, b] = r;
      const nextI = skipContour(i, a, b);
      if (x == null || z == null) { warn(i, `G${cyc}: neznámá poloha nástroje před cyklem – vynecháno.`); i = nextI; continue; }
      if (cyc === 73) {                        // jednoblokový zápis: G73 P Q I(Δi) K(Δk) U W D(d) F
        const ct = contourOf(a, b, x, z, i);
        if (ct) {
          const f = w.F ?? feed;
          if (w.F != null) feed = w.F;
          const pr = { di: w.I ?? first73?.di ?? 0, dk: w.K ?? first73?.dk ?? 0, d: w.D ?? first73?.d ?? 1, du: w.U ?? 0, dw: w.W ?? 0, f };
          for (const l of patternRepeat73(ct, { x, z, xs }, pr)) emit(l, i);
        }
        i = nextI;
        continue;
      }
      // Jednoblokový zápis (starší řízení): D = hloubka; bez desetinné tečky v µm
      const d = um(code, 'D') ?? first[cyc]?.d;
      if (!(d > 0)) { warn(i, `G${cyc}: chybí hloubka třísky (blok G${cyc} ${cyc === 71 ? 'U' : 'W'}… R…) – vynecháno.`); i = nextI; continue; }
      const ct = contourOf(a, b, x, z, i);
      if (!ct) { i = nextI; continue; }
      const f = w.F ?? feed;
      if (w.F != null) feed = w.F;
      const Q = { Q215: 1, Q463: d, Q460: first[cyc]?.e || 1, Q483: Math.abs(w.U ?? 0) * xs * 2, Q484: Math.abs(w.W ?? 0), Q478: f ?? undefined };
      const res = expandContourCycle(cyc === 71 ? 810 : 820, (n) => Q[n], { x, z, xScale: xs }, ct);
      if (res.warn) warn(i, res.warn.replace(/Cyklus 8[12]0/, `G${cyc}`));
      for (const l of res.lines) emit(l, i);
      i = nextI;                               // řízení obrys při hrubování jen čte
      continue;
    }
    if (cyc === 70 && pq) {
      const r = range(w.P, w.Q, i, true);
      if (!r) continue;
      if (x == null || z == null) warn(i, 'G70: neznámá poloha nástroje – bez návratu do výchozího bodu.');
      const [a, b] = r;
      for (let k = a; k <= b; k++) emit(lines[k], k);
      if (x != null && z != null) { emit(`G0 X${fmt(x)}`, i); emit(`G0 Z${fmt(z)}`, i); }
      i = skipContour(i, a, b);
      continue;
    }
    if (cyc === 76) {
      if (w.X == null && w.U == null && w.Z == null && w.W == null) {   // 1. blok: G76 P(m)(r)(a) Q(Δdmin) R(d)
        first76 = { m: Math.trunc(Math.abs(w.P ?? 10000) / 10000), dmin: um(code, 'Q') ?? 0, d: Math.abs(w.R ?? 0) };
        continue;
      }
      if (x == null || z == null) { warn(i, 'G76: neznámá poloha nástroje před cyklem – vynecháno.'); continue; }
      const res = thread76(w, code, first76, x, z, xs);
      if (!res.lines) { warn(i, res.warn); continue; }
      for (const l of res.lines) emit(l, i);
      continue;
    }
    if (cyc === 74 || cyc === 75) {
      if (w.X == null && w.U == null && w.Z == null && w.W == null) {   // 1. blok: G74 R(e) / G75 R(e)
        first[cyc] = { d: 0, e: Math.abs(w.R ?? 0) };
        continue;
      }
      // Bez P/Q/R/F to není cyklus (např. Sinumerik `G75 X150` přečtený jako Fanuc)
      if (w.P == null && w.Q == null && w.R == null && w.F == null && w.I == null && w.K == null) { warn(i, `G${cyc}: neúplný zápis cyklu – vynecháno.`); continue; }
      if (x == null || z == null) { warn(i, `G${cyc}: neznámá poloha nástroje před cyklem – vynecháno.`); continue; }
      const xe = w.X != null ? w.X : w.U != null ? x + w.U : null;
      const ze = w.Z != null ? w.Z : w.W != null ? z + w.W : null;
      const pi = um(code, 'P') ?? um(code, 'I') ?? 0, qk = um(code, 'Q') ?? um(code, 'K') ?? 0;
      const f = w.F ?? feed;
      if (w.F != null) feed = w.F;
      const res = peckGroove(cyc, { x, z, xs }, {
        xe, ze, plunge: cyc === 74 ? qk : pi, step: cyc === 74 ? pi : qk,
        e: first[cyc]?.e || 1, dd: um(code, 'R') ?? um(code, 'D') ?? 0, f,
      });
      if (res.warn) warn(i, res.warn);
      for (const l of res.lines) emit(l, i);
      continue;
    }
    warn(i, `G${cyc}: neúplný zápis cyklu – vynecháno.`);
  }
  return { lines: out, map, warnings };
}

/**
 * Fanuc: makra/podprogramy (fanucMacro.js) a pak cykly G70–G76.
 * @param {string} code
 * @param {{ resolveSub?: (name: string) => string | null }} subOpts
 * @param {number} xScale
 */
export function expandFanucAll(code, subOpts, xScale) {
  const fx = expandFanuc(code, subOpts);
  const cy = expandFanucCycles(fx ? fx.lines : code.split('\n'), { xScale });
  if (!cy) return fx;
  const back = (k) => (fx && k >= 0 ? fx.map[k] : k);
  return {
    lines: cy.lines,
    map: cy.map.map(back),
    warnings: [...(fx ? fx.warnings : []), ...cy.warnings.map((w) => ({ ...w, line: back(w.line) }))],
  };
}
