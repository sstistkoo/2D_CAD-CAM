// ČELNĚ: začátek posuvu (`xStart`) nad SKUTEČNĚ zbylým polotovarem (pravidlo 5).
//
// `rapidStartXAt` (roughFace.js) staví nájezd nad syrový polotovar. Natočená
// destička ale pás další vrstvy částečně odebere už tělem v předchozím průchodu
// — neutrální PDNNN 62,5° nad hřídelí Ø43,6 odlitku jela 7–9 mm posuvem vzduchem
// na každé vrstvě (průchod nožů čelně 16. 12. 2026, úsek 1: 37 hlášení P5).
//
// Model: plánovací obrys polotovaru (s přídavkem — odlitek může být až u něj)
// minus stopy předchozích průchodů a jejich dojezdů. Začátek se sníží na první
// polohu nad tímhle zbytkem + vůle nájezdu; nikdy se nezvedá.
//
// Jen pro POLYGON: vizuální stopa kulaté destičky je řezná půlka pro podélné
// hrubování a čelně neleží tam, kde nos řeže (leadOutIdle.js, part-23).

import { toolSweep, polyIntersect, polyDifference, polyUnion, polyArea } from '../../../../geom/geomCore.js';

const TOUCH = 1e-3;        // mm² — dotyk se zbytkem
const SCAN = 0.5;          // krok hledání dotyku (mm), pak půlení
const MIN_DROP = 1;        // menší snížení nestojí za změnu programu

/**
 * @param {{ passes: any[], foot: {x:number,z:number}[]|null, stockLoop: {x:number,z:number}[]|null, gap: number }} o
 * @returns {number} počet snížených začátků
 */
export function lowerFaceRapidStarts({ passes, foot, stockLoop, gap }) {
  if (!foot || foot.length < 3 || !stockLoop || stockLoop.length < 3) return 0;
  let rest = [stockLoop];
  let n = 0;
  const hits = (x, z) => {
    const fp = foot.map(q => ({ x: q.x + x, z: q.z + z }));
    return Math.abs(polyArea(polyIntersect([fp], rest))) > TOUCH;
  };
  for (const p of passes) {
    if (p.type !== 'face') continue;
    try {
      if (!p.contourLeadIn && p.xStart - p.xEnd > MIN_DROP && !hits(p.xStart, p.z)) {
        let free = p.xStart, touch = null;
        for (let x = p.xStart - SCAN; x > p.xEnd; x -= SCAN) {
          if (hits(x, p.z)) { touch = x; break; }
          free = x;
        }
        if (touch !== null) {
          for (let k = 0; k < 8; k++) {
            const m = (free + touch) / 2;
            if (hits(m, p.z)) touch = m; else free = m;
          }
          const xs = Math.ceil((free + gap) * 1000) / 1000;
          // `rapidToStart`: emise sjede rychloposuvem až sem — její vlastní model zbytku
          // odebírá plánovací stopou (jen nos) a tělo natočené destičky nezná.
          if (xs < p.xStart - MIN_DROP) { p.xStart = xs; p.rapidToStart = true; n++; }
        }
      }
      let sw = toolSweep(foot, [{ x: p.xStart, z: p.z }, { x: p.xEnd, z: p.z }]);
      const lo = p.contourLeadOut;
      if (lo && lo.length) {
        const pts = [{ x: lo[0].x1, z: lo[0].z1 }, ...lo.map(s => ({ x: s.x2, z: s.z2 }))];
        sw = polyUnion(sw, toolSweep(foot, pts));
      }
      rest = polyDifference(rest, sw);
    } catch { /* geometrie selhala → průchod beze změny */ }
  }
  return n;
}
