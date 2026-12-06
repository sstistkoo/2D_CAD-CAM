// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Fanuc G73 (opakování tvaru), G74 / G75 (zápichy)    ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Rozvinutí cyklů Fanuc 0i na pohyby pro simulaci (volá fanucCycles.js).
// Vstup i výstup ve stejném zápisu jako program (X průměr / poloměr podle xs).

const fmt = (v) => String(Number(v.toFixed(4)) + 0);

/**
 * @typedef {{ x: number, z: number }} Pt
 * @typedef {{ type: 'line' | 'arc', p: Pt, e: Pt, c?: Pt, ccw?: boolean }} El
 */

/**
 * G73 – opakování tvaru (odlitky, výkovky):
 *   G73 U(Δi) W(Δk) R(d)                 Δi, Δk = celkové odsazení 1. průchodu (poloměr, se znaménkem),
 *                                        d = počet průchodů
 *   G73 P(ns) Q(nf) U(Δu) W(Δw) F        Δu (zapsané X), Δw = přídavek na dokončení
 * Průchod j = 1..d jede celý obrys posunutý o Δi·(d−j)/(d−1) + Δu, Δk·(d−j)/(d−1) + Δw
 * a vrací se rychloposuvem do výchozího bodu.
 * @param {{ start: Pt, els: El[] }} ct   obrys ve skutečných souřadnicích (poloměr)
 * @param {{ x: number, z: number, xs: number }} at  výchozí bod (zapsané X) a měřítko X
 * @param {{ di: number, dk: number, d: number, du: number, dw: number, f: number | null }} p
 * @returns {string[]}
 */
export function patternRepeat73(ct, at, p) {
  const n = Math.max(1, Math.round(p.d) || 1);
  const out = [];
  for (let j = 1; j <= n; j++) {
    const t = n === 1 ? 0 : (n - j) / (n - 1);
    const dx = p.di * t + p.du * at.xs, dz = p.dk * t + p.dw;     // Δu zapsané X → poloměr
    const xz = (q) => `X${fmt((q.x + dx) / at.xs)} Z${fmt(q.z + dz)}`;
    out.push(`G0 ${xz(ct.start)}`);
    ct.els.forEach((el, k) => {
      const f = k === 0 && p.f != null ? ` F${fmt(p.f)}` : '';
      if (el.type === 'arc' && el.c) out.push(`${el.ccw ? 'G3' : 'G2'} ${xz(el.e)} I${fmt(el.c.x - el.p.x)} K${fmt(el.c.z - el.p.z)}${f}`);
      else out.push(`G1 ${xz(el.e)}${f}`);
    });
    out.push(`G0 X${fmt(at.x)} Z${fmt(at.z)}`);
  }
  return out;
}

/**
 * G74 (čelní – zápich/vrtání v Z, krok v X) a G75 (radiální – zápich v X, krok v Z):
 *   G74 R(e)                             e = odskok po každém záběru
 *   G74 X(U) Z(W) P(Δi) Q(Δk) R(Δd) F    G74: Q = záběr v Z, P = krok v X;
 *                                        G75: P = záběr v X, Q = krok v Z; Δd = odjetí na dně
 * Záběr: posuvem o krok hloubky, rychloposuvem zpět o e, … až na dno; pak (Δd od stěny)
 * rychloposuvem zpět na začátek zápichu a o krok dál, až ke koncové souřadnici.
 * Hodnoty v mm ve skutečných souřadnicích (poloměr); bez X (G74) / Z (G75) = jeden zápich.
 * @param {74 | 75} cyc
 * @param {{ x: number, z: number, xs: number }} at   výchozí bod (zapsané X)
 * @param {{ xe: number | null, ze: number | null, plunge: number, step: number, e: number, dd: number, f: number | null }} p
 *   plunge = záběr do hloubky, step = krok mezi zápichy (obojí mm, kladné)
 * @returns {{ lines: string[], warn?: string }}
 */
export function peckGroove(cyc, at, p) {
  // a = osa zápichu (hloubka), b = osa kroku; souřadnice v poloměru
  const ax = cyc === 74 ? 'z' : 'x';
  const a0 = cyc === 74 ? at.z : at.x * at.xs, b0 = cyc === 74 ? at.x * at.xs : at.z;
  const aE = cyc === 74 ? p.ze : p.xe != null ? p.xe * at.xs : null;
  const bE = cyc === 74 ? (p.xe != null ? p.xe * at.xs : b0) : (p.ze ?? b0);
  if (aE == null) return { lines: [], warn: `G${cyc}: chybí koncová souřadnice ${cyc === 74 ? 'Z' : 'X'} zápichu – vynecháno.` };
  const sa = Math.sign(aE - a0) || -1, sb = Math.sign(bE - b0);
  const out = [];
  const pt = (a, b) => (ax === 'z' ? { x: b, z: a } : { x: a, z: b });
  const mv = (g, a, b, f) => { const q = pt(a, b); out.push(`${g} X${fmt(q.x / at.xs)} Z${fmt(q.z)}${f}`); };
  const bs = [];
  if (sb === 0 || !(p.step > 0)) bs.push(b0, ...(bE !== b0 ? [bE] : []));
  else for (let b = b0, k = 0; k < 10000; k++) { bs.push(b); if (b === bE) break; b = sb > 0 ? Math.min(b + p.step, bE) : Math.max(b - p.step, bE); }
  if (bs.length > 2000) return { lines: [], warn: `G${cyc}: příliš mnoho zápichů (krok P/Q) – vynecháno.` };
  let fed = false;
  for (let k = 0; k < bs.length; k++) {
    const b = bs[k];
    if (k > 0) mv('G0', a0, b, '');
    let a = a0;
    for (let s = 0; s < 100000; s++) {
      const next = p.plunge > 0 ? (sa > 0 ? Math.min(a + p.plunge, aE) : Math.max(a - p.plunge, aE)) : aE;
      mv('G1', next, b, !fed && p.f != null ? ` F${fmt(p.f)}` : ''); fed = true;
      if (next === aE) break;
      mv('G0', next - sa * p.e, b, '');
      a = next;
    }
    // Odjetí od stěny na dně (Δd) proti směru kroku, pak zpět na začátek zápichu
    const bOut = p.dd > 0 && sb !== 0 ? b - sb * p.dd : b;
    if (bOut !== b) mv('G0', aE, bOut, '');
    mv('G0', a0, bOut, '');
  }
  mv('G0', a0, b0, '');
  return { lines: out };
}
