// ── KLÍN U KONCE ROZSAHU SE NAHLÁSÍ (pravidlo 16, 21. 12. 2026) ───────────
// Pravidlo 16: za konec 📐 rozsahu Z nesmí žádná část plátku — konec dráhy se
// proto posune dovnitř o přesah destičky (`machiningRange.zLoCut`) a „co za
// mezí zůstane, se nahlásí". Hlášení chybělo. Nález z průchodu nožů 21. 12.
// 2026 (odlitek, úsek 3, ap 2,5 + přídavek 0,5, konec rozsahu Z38,871):
// polotovar klesá ke konci pod 17° a vrstva u X min skončila u CB na Z42,736
// (destička sahá 3,9 mm před střed nosu), PDNNN na Z46,03 — svah nad X min
// Z42…45,8 zůstal až 1,6 mm bez varování.
//
// Jen ROH U X MIN: stín destičky u konce rozsahu bez X min je dosah nástroje
// a kontrola pravidel ho za chybějící vrstvu nepovažuje (`czLim`, audit
// 26.–27. 11. 2026; range-end-leadout Z61,1…65,5). Hlásí se pás, kde by
// destička bez podmínky konce sjela až na X min, ale před koncem rozsahu
// nad X min zůstane (jako `xMinNoseShadow.js` u kulaté).
//
// Stín = obálka destičky v polohách, kde celá leží před koncem rozsahu
// (bod dráhy na Z ≥ zLoCut), minus obálka bez té podmínky; jen v rozsahu,
// nad X min a pod polotovarem. Souřadnice generátoru jako boundaryWedge.js:
// řez k −Z, konec rozsahu je `zLo` (zleva zrcadlené, zóny vrací pipeline).
import { maxXAt } from '../../passHelpers.js';
import { insertWorldLoop, insertExtent } from '../../materialRemoval.js';

const DZ = 0.1;       // krok vzorkování [mm]
const REACH = 30;     // dál od konce destička před střed nosu nesahá [mm]
const MIN_H = 0.05;   // menší stín se nehlásí [mm]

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
 * @param {{zLo?:number, zHi?:number, zLoCut?:number}|null} o.machiningRange rozsah Z
 * @param {{xLo:number}|null} [o.machiningRangeX] rozsah X (X min)
 * @param {Array}  o.foundErrors       kam přidat varování se zónami
 * @returns {number} počet nahlášených úseků
 */
export function noteRangeEndWedge({ prms, offsetPath, stockPathSegments, machiningRange, machiningRangeX = null, foundErrors }) {
  if (!prms || !machiningRange || !Array.isArray(offsetPath) || offsetPath.length === 0) return 0;
  const zEnd = Math.min(machiningRange.zLo ?? Infinity, machiningRange.zHi ?? Infinity);
  const zCut = machiningRange.zLoCut;
  if (!Number.isFinite(zEnd) || !Number.isFinite(zCut) || !(zCut > zEnd + 2 * DZ)) return 0;
  const zStart = Math.max(machiningRange.zLo ?? -Infinity, machiningRange.zHi ?? -Infinity);
  let loop;
  try { loop = insertWorldLoop(prms, false); } catch { return 0; }
  if (!loop || loop.length < 3) return 0;
  let zMax = -Infinity, zMin = Infinity;
  for (const p of loop) { zMax = Math.max(zMax, p.z); zMin = Math.min(zMin, p.z); }
  const xLo = machiningRangeX && Number.isFinite(machiningRangeX.xLo) && machiningRangeX.xLo > 0 ? machiningRangeX.xLo : null;
  if (xLo === null) return 0;
  const xFloorPath = xLo + insertExtent(prms).down;
  // Polohy bodu dráhy u konce: všechny (od konce rozsahu) a jen ty před `zCut`.
  const zB = Math.min(zCut + REACH, Number.isFinite(zStart) ? zStart : Infinity);
  const free = [], held = [];
  for (let z = zEnd; z <= zB + 1e-9; z += DZ) {
    const p = maxXAt(offsetPath, z);
    if (p === null) continue;
    const q = { x: Math.max(p, xFloorPath), z };
    free.push(q);
    if (z >= zCut - 1e-9) held.push(q);
  }
  if (free.length === 0 || held.length === 0) return 0;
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
  for (let z = zEnd + DZ / 2; z <= zB; z += DZ) {
    const top = maxXAt(stockPathSegments, z);
    if (top === null) { cur = null; continue; }
    const e0 = envOf(free, z), e1 = envOf(held, z);
    // Bez podmínky konce by destička na X min nedosáhla: dosah nástroje, ne roh.
    if (!Number.isFinite(e0) || e0 > xLo + MIN_H) { cur = null; continue; }
    const h = Math.min(e1, top) - xLo;
    if (h > MIN_H) {
      if (cur && z - cur.zHi <= DZ * 1.5) { cur.zHi = z; cur.h = Math.max(cur.h, h); }
      else { cur = { zLo: z, zHi: z, h }; zones.push(cur); }
    } else cur = null;
  }
  const out = zones.filter(q => q.zHi - q.zLo >= 2 * DZ);
  if (out.length > 0 && Array.isArray(foundErrors)) {
    const hMax = Math.max(...out.map(q => q.h));
    foundErrors.push({
      type: 'warning', zones: out.map(q => ({ zLo: q.zLo, zHi: q.zHi })),
      msg: `Konec 📐 rozsahu Z (pravidlo 16): u konce zůstane klín až ${hMax.toFixed(2)} mm — destička za konec rozsahu nesmí, vrstvy končí o její přesah dřív. Dobere ho sousední úsek nebo jiný nůž.`,
    });
  }
  return out.length;
}
