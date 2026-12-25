// ╔══════════════════════════════════════════════════════════════╗
// ║  Přední část držáku na konci vrstvy (pravidlo 2)                ║
// ╚══════════════════════════════════════════════════════════════╝
// Pravidlo 2 (rozšířeno 11. 12. 2026, schválil uživatel): držák se musí
// vejít CELÝ, i částí PŘED hrotem ve směru jízdy. Neutrální držáky (SRDCN,
// PDNNN) mají tělo ±12,5 mm kolem hrotu. Polovina před hrotem se v plánování
// vrstev nehlídala (`holderFitArea` ji přeskakuje: materiál současné vrstvy
// před hrotem se zkrácením průchodu vyřešit nedá). Na KONCI vrstvy ale před
// hrotem stojí materiál za koncem rozsahu nebo stěna, a ten se zkrácením
// vyřešit dá: odlitek uživatele, úsek 6 zleva nožem SRDCN, ap 4. Vrstvy
// končily na Z201 (rozsah do Z207) a přední část držáku vjela do polotovaru
// za hranicí (validátor: 1,1 → 22 mm² s hloubkou).
//
// Hlídá se polygonově proti modelu zbytku (`ResidualTracker`, offsetová
// čára = materiál) v pořadí, v jakém se průchody obrábějí. Měří se jen
// část obrysu držáku PŘED hrotem (z < 0 v soustavě výpočtu, kde vrstvy jedou
// k −Z), bez prostoru destičky. Když se konec nevejde, posouvá se proti
// jízdě, dokud se nevejde; nevejde-li se nikde, průchod zůstane, jak je
// (kolizi celou délkou vrstvy hlásí validátor — vlastnost nože, ne dráhy).

import { ResidualTracker } from '../../residualTracker.js';
import { residualHolderLoop, holderAreaInResidual, RESIDUAL_FIT_TOL } from '../../residualHolder.js';
import { polyIntersect } from '../../../../geom/geomCore.js';
import { zoneOf } from './skipZones.js';
import { toolFootprintVisual } from '../../materialRemoval.js';

// Těsně POD mezí validátoru (0,5 mm²): konec vrstvy zastavený přesně na ní
// (ap 1,5 + přídavek 0,2, úsek 6 DN: 0,500013 mm²) by validátor nad modelem
// s jinak zaokrouhlenými vrcholy hlásil jako kolizi.
const FRONT_FIT_TOL = RESIDUAL_FIT_TOL - 0.01;

/**
 * @param {object} o
 * @param {Array} o.passes konečné pořadí průchodů (mění se na místě)
 * @param {object} o.prms parametry CAM
 * @param {Array} o.stockPathSegments silueta odlitku
 * @param {Array|null} o.seedLoop offsetová silueta CELÉHO polotovaru (soustava výpočtu)
 * @param {Array|null} [o.foundErrors] kam přidat varování se zónami
 * @param {number} [o.dz] krok posunu konce [mm]
 * @param {number} [o.tol] dovolená plocha držáku v materiálu [mm²]
 * @returns {number} počet zkrácených vrstev
 */
export function clampFrontHolderEnds({ passes, prms, stockPathSegments, seedLoop, foundErrors = null, dz = 0.25, tol = FRONT_FIT_TOL }) {
  if (!prms || !prms.respectInsertGeometry || globalThis.__DISABLE_HOLDER_CLAMP__) return 0;
  if (!Array.isArray(passes) || passes.length === 0) return 0;
  const hl = residualHolderLoop(prms, false);
  if (!hl) return 0;
  let zMin = Infinity, xMin = Infinity, xMax = -Infinity;
  for (const p of hl) { if (p.z < zMin) zMin = p.z; if (p.x < xMin) xMin = p.x; if (p.x > xMax) xMax = p.x; }
  if (!(zMin < -0.05)) return 0;   // držák před hrot nesahá (běžný pravý/levý nůž)
  let front;
  try {
    front = polyIntersect([hl], [[{ x: xMin - 1, z: zMin - 1 }, { x: xMax + 1, z: zMin - 1 }, { x: xMax + 1, z: 0 }, { x: xMin - 1, z: 0 }]])
      .filter(l => l && l.length >= 3);
  } catch { return 0; }
  if (!front || front.length === 0) return 0;
  // Stopa destičky jako ve validátoru (celý obrys, ne plánovací): PSBNR bere
  // 3,85 mm před hrotem a nad konci mělčích vrstev pak nic nestojí.
  const tracker = new ResidualTracker(prms, stockPathSegments, { seedLoop: seedLoop || undefined, footprint: toolFootprintVisual(prms) || undefined });
  if (!tracker.valid) return 0;
  const areaAt = (x, z) => front.reduce((s, l) => s + holderAreaInResidual(tracker.loops, l, x, z), 0);
  const chainsInto = (q) => !!q && !!(q.pocketReposition || q.cleanApproach || q.emitChainFrom || q.rampFeedFrom);
  // KAM SMÍ KONEC USTOUPIT, když na vrstvu navazuje další průchod (12. 12. 2026).
  // Zanoření v kapse (`pocketReposition`) se vrací na `rampFeedFrom` — začátek
  // této vrstvy —, takže kratší konec navázání nevadí, jen nesmí ustoupit za
  // ten bod. `emitChainFrom` platí jen s `noRetract` předchozí vrstvy (ta se
  // nezkracuje vůbec); bez něj je to zbylá značka po přeřazení. Ostatní
  // navázání (`cleanApproach`, zanoření bez bodu) konec drží.
  // Nález: odlitek, úsek 5 nožem DN — vrstvy X 11,57 a 8,58 v údolí Z 83…96
  // končily přední částí držáku v levém svahu (validátor 1,3 a 7 mm²).
  const endLimit = (p, q) => {
    if (!q || !(q.pocketReposition || q.cleanApproach || q.rampFeedFrom)) return Infinity;
    if (q.cleanApproach) return p.zEnd;
    const f = q.rampFeedFrom;
    if (!f) return p.zEnd;
    return Math.abs(f.x - p.x) < 0.05 ? f.z : Infinity;
  };
  const zones = [];
  // Zóna varování: od nového konce přes původní konec / dojezd po kontuře
  // (nejmenší z) až o dosah přední části držáku dál — tam se kvůli ní nedá dojet.
  const reach = -zMin;
  const leadOutLo = (p) => (p.contourLeadOut || []).reduce((m, s) => Math.min(m, s.z1, s.z2), p.zEnd) - reach;
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    const own = p && p.type === 'long' && Number.isFinite(p.x) && p.zStart > p.zEnd && !p.noRetract;
    const free = own && !chainsInto(passes[i + 1]);
    const zLim = own ? Math.min(p.zStart, endLimit(p, passes[i + 1])) : -Infinity;
    if (own && zLim > p.zEnd + dz && areaAt(p.x, p.zEnd) > tol) {
      let z = p.zEnd + dz, ok = null;
      for (; z < zLim - 1e-9; z += dz) if (areaAt(p.x, z) <= tol) { ok = z; break; }
      if (ok !== null) {
        zones.push(zoneOf(leadOutLo(p), ok, p.x));
        p.zEnd = ok;
        delete p.contourLeadOut;
        p.frontHolderEnd = true;
      }
    } else if (free && Array.isArray(p.contourLeadOut) && p.contourLeadOut.length > 0) {
      // Dojezd po kontuře (u10: podél dna k Z149,5 pod stěnou Z138) se utne
      // před prvním místem, kde by přední část držáku vjela do materiálu.
      const lo = p.contourLeadOut, lo0 = leadOutLo(p);
      let cut = -1, part = null;
      for (let k = 0; k < lo.length && cut < 0; k++) {
        const s = lo[k];
        if (s.type === 'line') {
          const n = Math.max(1, Math.ceil(Math.hypot(s.x2 - s.x1, s.z2 - s.z1) / dz - 1e-9));
          for (let j = 1; j <= n; j++) {
            const t = j / n, x = s.x1 + (s.x2 - s.x1) * t, zz = s.z1 + (s.z2 - s.z1) * t;
            if (areaAt(x, zz) > tol) {
              cut = k;
              const u = (j - 1) / n;
              if (u > 1e-6) part = { ...s, x2: s.x1 + (s.x2 - s.x1) * u, z2: s.z1 + (s.z2 - s.z1) * u };
              break;
            }
          }
        } else if (areaAt(s.x2, s.z2) > tol) cut = k;
      }
      if (cut >= 0) {
        p.contourLeadOut = lo.slice(0, cut).concat(part ? [part] : []);
        const last = p.contourLeadOut[p.contourLeadOut.length - 1];
        zones.push(zoneOf(lo0, last ? Math.min(last.z1, last.z2) : p.zEnd, p.x));
        if (p.contourLeadOut.length === 0) delete p.contourLeadOut;
        p.frontHolderEnd = true;
      }
    }
    tracker.notePass(p);
  }
  if (zones.length > 0 && foundErrors) {
    foundErrors.push({ type: 'warning', zones, msg: `Držák (pravidlo 2): ${zones.length} vrstev končí dřív — přední část držáku by na konci vjela do materiálu za vrstvou. Zbytek obrobte z druhé strany nebo jiným nástrojem.` });
  }
  return zones.length;
}
