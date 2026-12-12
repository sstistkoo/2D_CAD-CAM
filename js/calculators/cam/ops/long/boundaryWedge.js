// ── KLÍN U ZAČÁTKU ROZSAHU SE NAHLÁSÍ (pravidlo 11, 12. 12. 2026) ─────────
// Pravidlo 11: nástroj se nedotkne materiálu za začátkem rozsahu; kde by se
// dotkl, vjíždí se až tam, kde je celý mimo, a klín, který tím u hranice
// zůstane, se NAHLÁSÍ. Generátor hranici dodržuje (boundaryAnchor.js,
// posun rampy z klínu v roughEmit.js, kulatá vůbec nevjede), hlášení ale
// chybělo. Nález z průchodu nožů 12. 12. 2026 (odlitek, úsek 3, začátek
// rozsahu Z107,236): polotovar za hranicí stoupá pod 70° z X16,9 na X36,1
// a pás svahu Z105,9…107,1 do X min zůstal až 3,86 mm nad přídavkem nožem
// PDNNN, SRDCN R6 i R5 — destička na něj nedosáhne, aniž by zadní částí
// škrtla o svah za hranicí.
//
// Stín = obálka destičky v polohách, kde se nedotkne materiálu za hranicí,
// minus obálka bez té podmínky; jen v rozsahu, nad X min a pod polotovarem.
// Souřadnice generátoru: vjezd z +Z, rozsah leží pod `zHi` (zleva zrcadlené,
// zóny vrací pipeline zpět).
import { maxXAt } from '../../passHelpers.js';
import { insertWorldLoop, insertExtent, buildStockLoopRaw } from '../../materialRemoval.js';
import { polyIntersect, polyArea } from '../../../../geom/geomCore.js';

const DZ = 0.1;       // krok vzorkování [mm]
const REACH = 30;     // dál od hranice destička za ni nesahá [mm]
const TOL = 0.05;     // mm² — dotek bez úběru (jako boundaryAnchor.js)
const MIN_H = 0.05;   // menší stín se nehlásí [mm]
const LIFT_MAX = 60;  // výš se poloha nehledá [mm]

/** Nejnižší X obrysu `loop` posunutého o (x, z) na svislici z' (null = mimo). */
function loopBottomAt(loop, x, z, zq) {
  let lo = null;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const za = a.z + z, zb = b.z + z;
    if ((zq < Math.min(za, zb) - 1e-9) || (zq > Math.max(za, zb) + 1e-9)) continue;
    const v = (Math.abs(zb - za) < 1e-12 ? Math.min(a.x, b.x) : a.x + (b.x - a.x) * (zq - za) / (zb - za)) + x;
    if (lo === null || v < lo) lo = v;
  }
  return lo;
}

/**
 * @param {object} o
 * @param {object} o.prms              parametry CAM (souřadnice generátoru)
 * @param {Array}  o.offsetPath        dráha destičky (bod dráhy = počátek obrysu)
 * @param {Array}  o.stockPathSegments silueta polotovaru
 * @param {{zLo?:number, zHi?:number}|null} o.machiningRange rozsah Z (aktivní)
 * @param {{xLo:number}|null} [o.machiningRangeX] rozsah X (X min)
 * @param {Array}  o.foundErrors       kam přidat varování se zónami
 * @returns {number} počet nahlášených úseků
 */
export function noteBoundaryWedge({ prms, offsetPath, stockPathSegments, machiningRange, machiningRangeX = null, foundErrors }) {
  if (!prms || !machiningRange || !Array.isArray(offsetPath) || offsetPath.length === 0) return 0;
  const zHi = Math.max(machiningRange.zLo ?? -Infinity, machiningRange.zHi ?? -Infinity);
  if (!Number.isFinite(zHi)) return 0;
  const zLoR = Math.min(machiningRange.zLo ?? Infinity, machiningRange.zHi ?? Infinity);
  let loop, stock;
  try { loop = insertWorldLoop(prms, false); stock = buildStockLoopRaw(prms, stockPathSegments); } catch { return 0; }
  if (!loop || loop.length < 3 || !stock || stock.length < 3) return 0;
  let xTop = -Infinity;
  for (const p of stock) if (p.x > xTop) xTop = p.x;
  const beyond = [{ x: -10, z: zHi }, { x: xTop + 50, z: zHi }, { x: xTop + 50, z: zHi + 200 }, { x: -10, z: zHi + 200 }];
  let mat;
  try { mat = polyIntersect([stock], [beyond]); } catch { return 0; }
  if (!mat.length || !(Math.abs(polyArea(mat)) > TOL)) return 0;
  const over = (x, z) => {
    const t = loop.map(p => ({ x: p.x + x, z: p.z + z }));
    try { return Math.abs(polyArea(polyIntersect([t], mat))); } catch { return 0; }
  };
  let zMax = -Infinity, zMin = Infinity;
  for (const p of loop) { zMax = Math.max(zMax, p.z); zMin = Math.min(zMin, p.z); }
  const xLo = machiningRangeX && Number.isFinite(machiningRangeX.xLo) && machiningRangeX.xLo > 0 ? machiningRangeX.xLo : -Infinity;
  const xFloorPath = Number.isFinite(xLo) ? xLo + insertExtent(prms).down : -Infinity;
  // Polohy destičky (bod dráhy) v pásu u hranice: volná a s podmínkou pravidla 11.
  const zA = Math.max(zHi - REACH, Number.isFinite(zLoR) ? zLoR : -Infinity);
  const free = [], held = [];
  for (let z = zHi; z >= zA - 1e-9; z -= DZ) {
    const p = maxXAt(offsetPath, z);
    if (p === null) continue;
    const x0 = Math.max(p, xFloorPath);
    free.push({ x: x0, z });
    if (over(x0, z) <= TOL) { held.push({ x: x0, z }); continue; }
    let a = x0, b = x0 + LIFT_MAX;
    if (over(b, z) > TOL) continue;
    for (let k = 0; k < 30 && b - a > 0.005; k++) { const m = (a + b) / 2; if (over(m, z) > TOL) a = m; else b = m; }
    held.push({ x: b, z });
  }
  if (free.length === 0) return 0;
  const envOf = (list, zq) => {
    let e = Infinity;
    for (const q of list) {
      if (zq < q.z + zMin - 1e-9 || zq > q.z + zMax + 1e-9) continue;
      const v = loopBottomAt(loop, q.x, q.z, zq);
      if (v !== null && v < e) e = v;
    }
    return e;
  };
  const zones = [];
  let cur = null;
  for (let z = zHi - DZ / 2; z >= zA; z -= DZ) {
    const top = maxXAt(stockPathSegments, z);
    if (top === null) continue;
    const e0 = envOf(free, z), e1 = envOf(held, z);
    if (!Number.isFinite(e0)) continue;
    const h = Math.min(e1, top) - Math.max(e0, xLo);
    if (h > MIN_H) {
      if (cur && cur.zLo - z <= DZ * 1.5) { cur.zLo = z; cur.h = Math.max(cur.h, h); }
      else { cur = { zLo: z, zHi: z, h }; zones.push(cur); }
    } else cur = null;
  }
  const out = zones.filter(q => q.zHi - q.zLo >= 2 * DZ);
  if (out.length > 0 && Array.isArray(foundErrors)) {
    const hMax = Math.max(...out.map(q => q.h));
    foundErrors.push({
      type: 'warning', zones: out.map(q => ({ zLo: q.zLo, zHi: q.zHi })),
      msg: `Začátek 📐 rozsahu Z (pravidlo 11): u hranice zůstane klín až ${hMax.toFixed(2)} mm — destička by se dotkla polotovaru za hranicí. Dobere ho sousední úsek nebo jiný nůž.`,
    });
  }
  return out.length;
}
