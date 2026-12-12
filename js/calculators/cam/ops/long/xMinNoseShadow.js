// ── KULATÁ DESTIČKA U 📐 X MIN: STÍN NA SVAHU SE NAHLÁSÍ (12. 12. 2026) ─────
// Pravidlo 16: X min platí pro OBRYS destičky, takže střed kulatého nosu smí
// nejníž na X min + R. Na svahu nad X min se ale kružnice dotýká v tečném
// bodě, který leží o R·(1 − cos β) výš než její spodek (β = sklon svahu od
// osy Z). Pás svahu mezi X min a tímto bodem destička nedosáhne, aniž by
// spodkem sjela pod X min. Pravidlo 16 chce, aby se to, co za mezí zůstane,
// nahlásilo. Do teď to aplikace nehlásila.
// Nález z průchodu nožů 12. 12. 2026 (odlitek, úsek 4, X min 28,702):
// sražení 45° pod límcem Z −0,4…−6,9 zůstalo 1,76 mm nad přídavkem nožem
// SRDCN R6 (R3, R5 obdobně). 6 · (1 − cos 45°) = 1,76.
//
// Stín = obálka nosu se středem omezeným na X min + R minus obálka bez
// omezení, jen nad X min (pod ní je to volba uživatele) a jen kde stojí
// polotovar. Nezávisí na směru v Z, takže stačí světové souřadnice
// (zleva i zprava).
import { maxXAt } from '../../passHelpers.js';
import { insertExtent } from '../../materialRemoval.js';
import { getInsert } from '../../inserts/index.js';

const DZ = 0.1;      // krok vzorkování [mm]
const MIN_H = 0.05;  // menší stín se nehlásí [mm]

/**
 * @param {object} o
 * @param {object} o.prms              parametry CAM
 * @param {Array}  o.offsetPath        dráha STŘEDU nosu (offset o R + přídavek)
 * @param {Array}  o.stockPathSegments silueta polotovaru
 * @param {{xLo:number}|null} o.machiningRangeX  📐 rozsah X
 * @param {{zLo?:number, zHi?:number}|null} [o.machiningRange] rozsah Z
 * @param {Array}  o.foundErrors       kam přidat varování se zónami
 * @returns {number} počet nahlášených úseků
 */
export function noteXMinNoseShadow({ prms, offsetPath, stockPathSegments, machiningRangeX, machiningRange = null, foundErrors }) {
  if (!prms || !getInsert(prms).xMinNoseShadow || !machiningRangeX) return 0;
  const xLo = machiningRangeX.xLo;
  if (!Number.isFinite(xLo) || !(xLo > 0)) return 0;   // X min na ose: pod ní nic není
  if (!Array.isArray(offsetPath) || offsetPath.length === 0 || !Array.isArray(stockPathSegments)) return 0;
  const R = insertExtent(prms).down;
  if (!(R > MIN_H)) return 0;
  let zA = Infinity, zB = -Infinity;
  for (const s of offsetPath) {
    if (!s || !s.p1 || !s.p2) continue;
    zA = Math.min(zA, s.p1.z, s.p2.z); zB = Math.max(zB, s.p1.z, s.p2.z);
  }
  if (machiningRange) {
    if (Number.isFinite(machiningRange.zLo)) zA = Math.max(zA, Math.min(machiningRange.zLo, machiningRange.zHi));
    if (Number.isFinite(machiningRange.zHi)) zB = Math.min(zB, Math.max(machiningRange.zLo, machiningRange.zHi));
  }
  if (!(zB > zA)) return 0;
  const xC = xLo + R;
  // Střed nosu nad z' (null = mimo dráhu, tam díl není).
  const n = Math.ceil((zB - zA + 2 * R) / DZ) + 1;
  const z0 = zA - R;
  const centre = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = maxXAt(offsetPath, z0 + i * DZ);
    centre[i] = v === null ? -Infinity : v;
  }
  const k = Math.round(R / DZ);
  const zones = [];
  let cur = null;
  for (let i = k; i < n - k; i++) {
    const z = z0 + i * DZ;
    let env0 = Infinity, env1 = Infinity;
    for (let j = -k; j <= k; j++) {
      const c = centre[i + j];
      const sag = Math.sqrt(Math.max(R * R - (j * DZ) * (j * DZ), 0));
      env0 = Math.min(env0, c - sag);
      env1 = Math.min(env1, Math.max(c, xC) - sag);
    }
    const floor = Math.max(env0, xLo);
    const top = maxXAt(stockPathSegments, z);
    const h = top === null ? 0 : Math.min(env1, top) - floor;
    if (h > MIN_H) {
      if (cur && z - cur.zHi <= DZ * 1.5) { cur.zHi = z; cur.h = Math.max(cur.h, h); }
      else { cur = { zLo: z, zHi: z, h }; zones.push(cur); }
    }
  }
  const out = zones.filter(q => q.zHi - q.zLo >= 2 * DZ).map(q => ({ zLo: q.zLo, zHi: q.zHi, x: xC }));
  if (out.length > 0 && Array.isArray(foundErrors)) {
    const hMax = Math.max(...zones.map(q => q.h));
    foundErrors.push({
      type: 'warning', zones: out,
      msg: `Kulatá destička u 📐 X min (pravidlo 16): ${out.length} úsek(ů) svahu zůstane až ${hMax.toFixed(2)} mm nad X min — střed nosu smí nejníž na X min + R. Dobere dokončení nebo menší rádius.`,
    });
  }
  return out.length;
}
