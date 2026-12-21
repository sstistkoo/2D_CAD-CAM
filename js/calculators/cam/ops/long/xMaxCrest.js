// ╔══════════════════════════════════════════════════════════════╗
// ║  ZBYTEK ZA VRŠKEM NAD 📐 X MAX (pravidlo 12) — hlášení          ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Průchod nožů s ap 2,5 a přídavkem 0,5 (19. 12. 2026), odlitek úsek 5
// „pod Ø57.4" (X max 28,702), nůž TG: díl má na Z 9,5…0 límec X 30,566 (nad
// X max) a za ním čelo; polotovar pokračuje do Z −8,2. Pás pod X max za
// límcem je bez přejetí nad X max nedosažitelný — vrstvy tam žádná nevznikne
// a zbytek zůstane stát (pravidlo 12 je v pořádku), ale hlášení o něm vzniklo
// jen náhodou: ořez dojezdu na X max (capLeadOutsAtXMax) při ap 4 zónu přinesl,
// při ap 2,5 žádný dojezd k límci nevedl a zbytek zůstal bez varování.
//
// Za prvním vrškem offsetu nad stropem dráhy (X max + zdvih nosu), počítáno
// od začátku rozsahu ve směru obrábění, se nahlásí každý pás (i za dalšími vršky), kde pod X max stojí
// polotovar silnější než MIN_H nad offsetem a nad nímž žádný průchod nejel.
// Pás už nahlášený jiným varováním se zónou se nehlásí znovu.

import { maxXAt } from '../../passHelpers.js';

const DZ = 0.25;     // krok vzorkování [mm]
const TOL = 0.02;    // offset nad stropem — teprve pak je to vršek [mm]
// Práh jako kontrola pravidel (TOL_FLOOR 0,1): úsek 5 nožem CB (ap 2,5) nechal za
// límcem v rohu u čela polotovaru Z−8 zbytek 0,26 mm pod mezní čarou 25° bez varování.
const MIN_H = 0.1;   // tenčí zbytek se nehlásí [mm]
export const XMAX_CREST_MSG = '📐 X max (pravidlo 12): za vrškem nad X max zůstane materiál, kam se destička bez přejetí nad X max nedostane. Dobere ho sousední úsek.';

/** Z-rozsahy, které pokrývá průchod (tělo, rampa, nájezd a dojezd po obrysu). */
function passSpans(passes) {
  const out = [];
  for (const p of passes || []) {
    if (!p || p.type !== 'long') continue;
    const zs = [];
    if (Number.isFinite(p.zStart)) zs.push(p.zStart);
    if (Number.isFinite(p.zEnd)) zs.push(p.zEnd);
    if (p.ramp && Number.isFinite(p.ramp.z0)) zs.push(p.ramp.z0);
    for (const k of ['contourLeadIn', 'contourLeadOut'])
      for (const s of p[k] || []) if (s && Number.isFinite(s.z1) && Number.isFinite(s.z2)) out.push([Math.min(s.z1, s.z2), Math.max(s.z1, s.z2)]);
    if (zs.length) out.push([Math.min(...zs), Math.max(...zs)]);
  }
  return out;
}

/**
 * @param {object} o
 * @param {Array}  o.offsetPath        dráha destičky (souřadnice generátoru, obrábí se od vyššího Z)
 * @param {Array}  o.stockPathSegments silueta polotovaru
 * @param {{zLo?:number, zHi?:number}|null} o.machiningRange rozsah Z
 * @param {{xHi?:number}|null} o.machiningRangeX rozsah X (X max)
 * @param {number} [o.noseLift]        zdvih nosu (strop dráhy = X max + zdvih)
 * @param {Array}  o.passes            naplánované průchody
 * @param {Array}  o.foundErrors       kam přidat varování se zónami
 * @returns {number} počet nahlášených pásů
 */
export function noteBehindXMaxCrest({ offsetPath, stockPathSegments, machiningRange, machiningRangeX, noseLift = 0, passes, foundErrors }) {
  const xHi = machiningRangeX && machiningRangeX.xHi;
  if (!Number.isFinite(xHi) || !machiningRange || !Array.isArray(offsetPath) || !offsetPath.length
      || !Array.isArray(stockPathSegments) || !stockPathSegments.length || !Array.isArray(foundErrors)) return 0;
  const zHi = Math.max(machiningRange.zLo ?? -Infinity, machiningRange.zHi ?? -Infinity);
  const zLo = Math.min(machiningRange.zLo ?? Infinity, machiningRange.zHi ?? Infinity);
  if (!Number.isFinite(zHi) || !Number.isFinite(zLo) || !(zHi > zLo)) return 0;
  const ceil = xHi + noseLift;
  const crestAt = (z) => { const o = maxXAt(offsetPath, z); return o !== null && o > ceil + TOL; };
  let z = zHi;
  while (z >= zLo && !crestAt(z)) z -= DZ;
  if (z < zLo) return 0;
  const spans = passSpans(passes);
  const known = [];
  // Pás, který už nese jiné varování se zónou (držák, pravidlo 11, dojezd
  // utnutý na X max…), se nehlásí znovu — zbytek tam má svou příčinu.
  for (const e of foundErrors) {
    if (e && Array.isArray(e.zones))
      for (const q of e.zones) if (Number.isFinite(q.zLo) && Number.isFinite(q.zHi) && !Number.isFinite(q.xLo)) known.push([q.zLo, q.zHi]);
  }
  const inAny = (list, zq) => list.some(([a, b]) => zq >= a - 1e-6 && zq <= b + 1e-6);
  const zones = [];
  let cur = null;
  for (; z >= zLo - 1e-9; z -= DZ) {
    if (crestAt(z)) { cur = null; continue; }    // vršek sám (i další za ním)
    const top = maxXAt(stockPathSegments, z);
    const o = maxXAt(offsetPath, z);
    const h = top === null ? 0 : Math.min(top, xHi) - Math.max(o === null ? 0 : o - noseLift, 0);
    if (h > MIN_H && !inAny(spans, z) && !inAny(known, z)) {
      if (cur && cur.zLo - z <= DZ * 1.5) cur.zLo = z;
      else { cur = { zLo: z, zHi: z }; zones.push(cur); }
    } else cur = null;
  }
  const real = zones.filter(q => q.zHi - q.zLo >= DZ);
  if (!real.length) return 0;
  foundErrors.push({ type: 'warning', zones: real, msg: XMAX_CREST_MSG });
  return real.length;
}
