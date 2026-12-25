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

// Stopa destičky s DUPLICITNÍMI body a špičkou tam a zpět — CB:
// `(12.32, 11.17) (12.32, 11.16) (12.32, 11.17)` — dávala průnik se zbytkem
// nulový, takže nájezd sjel až s hranou v materiálu (kolize rychloposuvu,
// 16. 12. 2026). Body blíž než 0,02 mm se slijí, vrchol, kde se obrys vrací
// zpět po téže přímce, se vynechá.
function cleanLoop(loop) {
  if (!loop) return loop;
  let pts = [];
  for (const p of loop) {
    const q = pts[pts.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.z - q.z) > 0.02) pts.push(p);
  }
  while (pts.length > 2 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z) <= 0.02) pts.pop();
  for (let changed = true; changed && pts.length > 3;) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const ux = b.x - a.x, uz = b.z - a.z, vx = c.x - b.x, vz = c.z - b.z;
      const cross = ux * vz - uz * vx, dot = ux * vx + uz * vz;
      if (Math.abs(cross) < 1e-6 * Math.hypot(ux, uz) * Math.hypot(vx, vz) + 1e-9 && dot < 0) {
        pts = pts.filter((_, k) => k !== i);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

/** Vrstva má dojezd po kontuře. */
const lo0 = (p) => Array.isArray(p.contourLeadOut) && p.contourLeadOut.length > 0;

/**
 * @param {{ passes: any[], foot: {x:number,z:number}[]|null, stockLoop: {x:number,z:number}[]|null, gap: number }} o
 * @returns {number} počet snížených začátků
 */
export function lowerFaceRapidStarts({ passes, foot: footIn, stockLoop, gap }) {
  const foot = cleanLoop(footIn);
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
        // Sken po 0,5 mm končí před koncem vrstvy — dotyk až na něm (vrstva zkrácená
        // držákem, ap 1,5 + přídavek 0,2, úsek 8 DN: z X 18,73 na 11,376 řeže jen
        // posledních 0,35 mm, 7,3 mm posuvem vzduchem).
        if (touch === null && hits(p.xEnd, p.z)) touch = p.xEnd;
        // Bez dotyku až ke konci vrstvy: tělo vrstvy jede celé vzduchem a řeže až
        // dojezd (ap 2,5, úsek 5 čelně DN: 6,2 mm posuvem vzduchem před obloukem
        // `G2`, materiál vzala skloněná spodní hrana vrstvy nad ní). Začátek se
        // sníží na konec vrstvy + vůle.
        if (touch === null && lo0(p)) touch = p.xEnd;
        if (touch !== null) {
          for (let k = 0; k < 8; k++) {
            const m = (free + touch) / 2;
            if (hits(m, p.z)) touch = m; else free = m;
          }
          const xs = Math.ceil((free + gap) * 1000 - 1e-7) / 1000;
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
