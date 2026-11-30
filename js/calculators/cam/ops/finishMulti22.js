// PRAVIDLO 22 — DOKONČENÍ NA VÍC DRAH (uživatel 30. 11. 2026: „pokud by bral
// víc jak požadovaný přídavek, tak ať to sjede na dvakrát — jednou pro přídavek
// na hotovo a pak na hotovo").
//
// Úsek dokončovací dráhy, který by vzal víc než 2× přídavek (ops/finishCap22.js),
// se nevynechá hned: zkusí se před ním dráhy po TÉMŽE úseku posunuté od dílu
// o k·krok (krok = 2× přídavek, aspoň 0,5 mm), zvenku dovnitř. Každá musí sama
// splnit strop pravidla 22 proti zbytku, který po předchozích zbyl, a pak jede
// úsek na hotovo. Typicky: menší dokončovací nůž ve vnitřním rohu, hřebínek
// o kousek nad stropem.
//
// Nejde to (víc drah než MAX, posun mimo meze, držák ve zbytku) → úsek se
// vynechá a nahlásí jako dřív. Dráhy jsou samostatné řetězce (vlastní nájezd),
// bez rovného průměru na konci (`noRunOut`).

import { pointInLoop } from '../../../geom/geomCore.js';

/** Nejvýš tolik posunutých drah před úsekem na hotovo. */
export const MULTI22_MAX_PASSES = 4;

const inside = (pt, loop) => pointInLoop(pt, loop) === 'inside';

/**
 * Úsek dokončovací dráhy (střed nosu) posunutý o `off` OD dílu. Strana se pozná
 * tak, že bod o rádius nosu (+ 0,05) směrem k dílu leží v dílu.
 * @param {any} seg  úsečka (type 'line', p1, p2) nebo oblouk (type 'arc', cx, cz, r, startAngle, endAngle, dir)
 * @param off      posun [mm]
 * @param tipR     rádius nosu [mm]
 * @param partLoop obrys dílu
 * @returns posunutý úsek, nebo null
 */
export function offsetFinSeg(seg, off, tipR, partLoop) {
  const probe = Math.max(tipR, 0) + 0.05;
  if (seg.type === 'line') {
    const dx = seg.p2.x - seg.p1.x, dz = seg.p2.z - seg.p1.z, L = Math.hypot(dx, dz);
    if (!(L > 1e-9)) return null;
    let nx = -dz / L, nz = dx / L;
    const m = { x: (seg.p1.x + seg.p2.x) / 2, z: (seg.p1.z + seg.p2.z) / 2 };
    if (inside({ x: m.x + nx * probe, z: m.z + nz * probe }, partLoop)) { nx = -nx; nz = -nz; }
    else if (!inside({ x: m.x - nx * probe, z: m.z - nz * probe }, partLoop)) return null;   // díl vedle není — nevíme, kam ven
    const p1 = { x: seg.p1.x + nx * off, z: seg.p1.z + nz * off };
    const p2 = { x: seg.p2.x + nx * off, z: seg.p2.z + nz * off };
    return { ...seg, p1, p2, chainBreak: false };
  }
  if (seg.type === 'arc' && Number.isFinite(seg.cx) && Number.isFinite(seg.r)) {
    let sA = seg.startAngle, eA = seg.endAngle;
    if (seg.dir === 'G2' && eA > sA) eA -= 2 * Math.PI;
    if (seg.dir === 'G3' && eA < sA) eA += 2 * Math.PI;
    const am = (sA + eA) / 2;
    const vx = Math.sin(am), vz = Math.cos(am);
    const m = { x: seg.cx + vx * seg.r, z: seg.cz + vz * seg.r };
    let sgn;
    if (inside({ x: m.x + vx * probe, z: m.z + vz * probe }, partLoop)) sgn = -1;        // díl vně oblouku → ven = ke středu
    else if (inside({ x: m.x - vx * probe, z: m.z - vz * probe }, partLoop)) sgn = 1;    // díl uvnitř → ven = od středu
    else return null;
    const r = seg.r + sgn * off;
    if (!(r > 0.05)) return null;
    const at = (a) => ({ x: seg.cx + Math.sin(a) * r, z: seg.cz + Math.cos(a) * r });
    return { ...seg, r, p1: at(seg.startAngle), p2: at(seg.endAngle), chainBreak: false };
  }
  return null;
}

/** Nejdál tolik se úsek prodlužuje dozadu do vzduchu [mm]. */
const LEAD_MAX = 20;

/**
 * Tečný vjezd: úsečka prodloužená DOZADU po své přímce do bodu, kde stopa nosu
 * nestojí v žádném zbytku a prodloužení nezajede do dílu. Nájezd pak dojede
 * do vzduchu a do materiálu se vjede po dráze — tříska roste plynule, ne
 * svislým zanořením do zbytku (round-r10-plunge-chain-end `N920`: kolmo 1,78 mm).
 * @returns {any[] | null} [vjezd, úsek], nebo null (oblouk / nenajde vzduch)
 */
function withTangentLead(seg, cap22, partHit, okPts) {
  if (seg.type !== 'line') return null;
  const dx = seg.p2.x - seg.p1.x, dz = seg.p2.z - seg.p1.z, L = Math.hypot(dx, dz);
  if (!(L > 1e-9)) return null;
  const ux = dx / L, uz = dz / L;
  for (let d = 0.5; d <= LEAD_MAX + 1e-9; d += 0.5) {
    const P = { x: seg.p1.x - ux * d, z: seg.p1.z - uz * d };
    const lead = [P, { x: seg.p1.x, z: seg.p1.z }];
    if (!okPts(lead) || partHit(lead)) return null;
    if (cap22.cutArea([P, { x: P.x + 1e-3 * ux, z: P.z + 1e-3 * uz }]) < 0.01) {
      return [{ type: 'line', p1: P, p2: { ...seg.p1 }, multiLead: true }, seg];
    }
  }
  return null;
}

/**
 * Dráhy před úsekem na hotovo, nebo null (nejde — úsek se vynechá).
 * @param {object} o
 * @param o.seg      úsek na hotovo
 * @param o.samples  (seg) → body úseku
 * @param o.cap22    model z makeFinCap22 (over/take/save/restore)
 * @param o.step     krok mezi drahami [mm]
 * @param o.tipR     rádius nosu
 * @param o.partLoop obrys dílu
 * @param o.okPts    (pts) → smí se tudy jet? (meze, držák, osa)
 * @param o.partHit  (pts) → zajede stopa po bodech do dílu?
 * @returns {{ groups: any[][] } | null} skupiny = samostatné řetězce zvenku
 *          dovnitř ([vjezd, posunutý úsek]); poslední skupina je úsek na hotovo
 *          (s vjezdem, jde-li to). Model `cap22` je po úspěchu odebraný,
 *          po neúspěchu beze změny.
 */
export function planMulti22({ seg, samples, cap22, step, tipR, partLoop, okPts, partHit }) {
  if (!cap22 || !(step > 0)) return null;
  // Nejvzdálenější potřebná dráha: první posun, na kterém strop vyjde.
  let M = 0;
  for (let k = 1; k <= MULTI22_MAX_PASSES; k++) {
    const s = offsetFinSeg(seg, k * step, tipR, partLoop);
    if (!s) return null;
    const pts = samples(s);
    if (!okPts(pts)) return null;
    if (!cap22.over(pts)) { M = k; break; }
  }
  if (!M) return null;
  const saved = cap22.save();
  const groups = [];
  // Každá dráha (i vjezd) musí sama splnit strop a vjet do materiálu tečně.
  const runGroup = (grp) => {
    for (const g of grp) {
      const pts = samples(g);
      if (!okPts(pts) || cap22.over(pts)) return false;
      cap22.take(pts);
    }
    return true;
  };
  for (let k = M; k >= 1; k--) {
    const s = offsetFinSeg(seg, k * step, tipR, partLoop);
    const grp = s ? withTangentLead(s, cap22, partHit, okPts) : null;
    if (!grp || !runGroup(grp)) { cap22.restore(saved); return null; }
    groups.push(grp);
  }
  // Úsek na hotovo: s tečným vjezdem, jde-li to; jinak běžný nájezd (zbývá
  // na něm jen přídavek po dráze před ním).
  const finGrp = withTangentLead(seg, cap22, partHit, okPts) || [seg];
  if (!runGroup(finGrp)) { cap22.restore(saved); return null; }
  groups.push(finGrp);
  return { groups };
}
