// ╔══════════════════════════════════════════════════════════════╗
// ║  Vjezd, který začíná v materiálu (pravidla 6 a 11)             ║
// ╚══════════════════════════════════════════════════════════════╝
//
// K začátku rampy nebo nájezdu po kontuře sjíždí nástroj svisle. Každé místo
// plánování hlídá začátek proti stavu, který zná v tu chvíli; pozdější kroky
// (posun kotvy, zkrácení rampy, přeřazení, uzavírací krok) ale vrstvu nad ním
// posunou nebo vynechají a svislý sjezd pak jede do plného materiálu. Průchod
// nožů 25. 12. 2026 (odlitek):
//  - úsek 3 DJ/TG (ap 4) a CB (ap 1,5): nájezd po kontuře od začátku 📐 rozsahu
//    Z107,236 pod klínem polotovaru vysokým 4,2 mm — `G1 X31.681` 90°, 34 mm²;
//  - úsek 5 CL (ap 1,5): rampa 5° zkrácená na jednu Hloubku začala 0,53 mm
//    pod vrškem odlitku.
// (Rampu posunutou až při výpisu G-kódu řeší ops/shiftRampOffWedge.js.)
// Kontrola běží nad KONEČNÝM pořadím průchodů. Začátek v materiálu se opraví
// v tomto pořadí:
//  1) dopředu na téže výšce — kde ji dřívější průchod už vybral a rampa odtud
//     není strmější než úhel zanoření (ne když na vrstvu navazuje další krok —
//     ten začíná na dně, které by tím zmizelo),
//  2) zpět po téže přímce nahoru, až vyjede z materiálu (v rozsahu, mimo díl,
//     s držákem),
//  3) nejde-li to, vrstva se nevydá a nahlásí se se zónou — jen když pod ní
//     nejede hlubší vrstva (ta by pak brala víc než ap).
// U hranice 📐 rozsahu se nájezd po kontuře měří celým obrysem destičky: CB má
// nos volný, ale zadní hranou sjíždí 1,6 mm do svahu ZA hranicí (pravidlo 11).
// Jen polygon: kulatá má vjezdy podle kružnice nosu (rule7Layers.js).

import { maxXAt } from '../../passHelpers.js';
import { insertWorldLoop, buildStockLoopRaw } from '../../materialRemoval.js';
import { polyIntersect, polyArea } from '../../../../geom/geomCore.js';
import { segAt } from './segUtils.js';
import { alignLeadOutHeads } from './leadOutHead.js';
import { zoneOf } from './skipZones.js';

const TOL = 0.3;      // mm pod povrchem, co se ještě bere jako dotek
const CLEAR = 0.02;   // opravený začátek: nad povrchem
const DZ = 0.1;       // krok hledání [mm]
const EDGE_MIN = 0.5;  // mm² — menší dotek bokem se nepočítá (jako kontrola pravidla 6)
const MAX_BACK = 60;  // nejdelší prodloužení rampy [mm]

/** Úsečky, po kterých průchod řeže (oblouk po tětivách). */
function cutSegs(p) {
  const out = [];
  if (Math.abs(p.zStart - p.zEnd) > 1e-6) out.push([p.x, p.zStart, p.x, p.zEnd]);
  if (p.ramp && Number.isFinite(p.ramp.x0)) out.push([p.ramp.x0, p.ramp.z0, p.x, p.zStart]);
  for (const key of ['contourLeadIn', 'contourLeadOut']) {
    for (const s of p[key] || []) {
      const n = s.type === 'arc' ? 12 : 1;
      let a = { x: s.x1, z: s.z1 };
      for (let k = 1; k <= n; k++) {
        const b = k === n ? { x: s.x2, z: s.z2 } : segAt(s, k / n);
        out.push([a.x, a.z, b.x, b.z]);
        a = b;
      }
    }
  }
  return out;
}

const chained = (p, prev) => !!(p.pocketReposition || p.rampFeedFrom || p.cleanApproach || p.emitChainFrom || (prev && prev.noRetract));

/**
 * @param {object} o
 * @param {Array<any>} o.passes konečné pořadí průchodů (mění se na místě)
 * @param {number} [o.from] první index
 * @param {object} o.prms parametry CAM
 * @param {Array<any>} o.stockPathSegments silueta polotovaru
 * @param {(z:number)=>number|null} o.offsetXAt offset dílu
 * @param {number} o.noseR rádius nosu
 * @param {number} o.step Hloubka (ap)
 * @param {number} o.plungeTan tan úhlu zanoření
 * @param {number} o.zHi začátek 📐 rozsahu / úseku (za něj se nesmí, pravidlo 11)
 * @param {(x0:number,z0:number,x1:number,z1:number)=>boolean} o.clearOf přímka mimo konturu
 * @param {(p:any)=>boolean} o.holderBad držák se nevejde
 * @param {Array<any>|null} [o.foundErrors] kam přidat upozornění
 * @returns {{moved:number, dropped:number}}
 */
export function fixBuriedEntries({ passes, from = 0, prms, stockPathSegments, offsetXAt, noseR, step, plungeTan, zHi, clearOf, holderBad, foundErrors = null }) {
  const res = { moved: 0, dropped: 0 };
  if (!Array.isArray(passes) || !(plungeTan > 0) || !(step > 0)) return res;
  alignLeadOutHeads(passes, from, offsetXAt, step);
  if (globalThis.__DISABLE_BURIED_ENTRY__) return res;   // jen testy: plán bez téhle kontroly
  const segs = [], zones = [];
  // Jak hluboko pod povrchem zbytku leží spodek nosu se středem (x, z).
  const depthAt = (x, z) => {
    const raw = maxXAt(stockPathSegments, z);
    if (raw === null) return -Infinity;
    let cut = Infinity;
    for (const [x1, z1, x2, z2] of segs) {
      if (z < Math.min(z1, z2) - 0.05 || z > Math.max(z1, z2) + 0.05) continue;
      const v = Math.abs(z2 - z1) < 1e-9 ? Math.min(x1, x2) : x1 + (x2 - x1) * Math.min(1, Math.max(0, (z - z1) / (z2 - z1)));
      if (v < cut) cut = v;
    }
    return Math.min(raw, cut - noseR) - (x - noseR);
  };
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (!p || p.type !== 'long' || !Number.isFinite(p.x) || !Number.isFinite(p.zStart) || !Number.isFinite(p.zEnd)) continue;
    const li = p.contourLeadIn && p.contourLeadIn.length ? p.contourLeadIn : null;
    const s0 = li ? { x: li[0].x1, z: li[0].z1 } : p.ramp && Number.isFinite(p.ramp.x0) ? { x: p.ramp.x0, z: p.ramp.z0 } : null;
    if (i >= from && s0 && !chained(p, passes[i - 1]) && (depthAt(s0.x, s0.z) > TOL || (li && edgeCut(s0.x, s0.z) > EDGE_MIN))) {
      if (moveStart(p, s0, li, passes[i + 1])) res.moved++;
      else if (canDrop(i)) {
        zones.push(zoneOf(Math.min(p.zStart, p.zEnd, s0.z), Math.max(p.zStart, p.zEnd, s0.z), p.x));
        passes.splice(i, 1); i--; res.dropped++;
        continue;
      }
    }
    segs.push(...cutSegs(p));
  }
  if (zones.length > 0 && foundErrors) {
    foundErrors.push({ type: 'warning', zones, msg: `Vjezd (pravidlo 6): ${zones.length} vrstev vynecháno — nájezd by sjel kolmo do plného materiálu a rampa se před něj nevejde. Zbytek obrobte sousedním úsekem nebo jiným nástrojem.` });
  }
  return res;

  function moveStart(p, s0, li, next) {
    if (!li && !p.noRetract && !(next && chained(next, p))) {
      // 1) dopředu na téže výšce
      const dir = Math.sign(p.zStart - s0.z);
      for (let z = s0.z + dir * DZ, k = 0; dir !== 0 && k < 600; z += dir * DZ, k++) {
        if (dir * (p.zEnd - z) <= 0.3) break;
        if (depthAt(s0.x, z) > CLEAR) continue;
        const run = Math.max(dir * (p.zStart - z), (s0.x - p.x) / plungeTan), zS = z + dir * run;
        if (dir * (p.zEnd - zS) < 0.05 || !clearOf(s0.x, z, p.x, zS)) break;
        const c = { ...p, ramp: { ...p.ramp, x0: s0.x, z0: z }, zStart: zS };
        if (holderBad(c)) break;
        p.ramp = { x0: s0.x, z0: z }; p.zStart = zS;
        return true;
      }
    }
    // 2) zpět po přímce zanoření nahoru
    const dirZ = Math.sign(p.zStart - p.zEnd) || 1;
    const tan = li ? plungeTan : Math.min(plungeTan, (s0.x - p.x) / Math.max(1e-9, Math.abs(s0.z - p.zStart)));
    if (!(tan > 1e-4)) return false;
    for (let d = DZ; d <= MAX_BACK; d += DZ) {
      const z = s0.z + dirZ * d, x = s0.x + tan * d;
      if (z > zHi + 1e-6) return false;
      if (depthAt(x, z) > CLEAR) continue;
      if (!clearOf(x, z, s0.x, s0.z)) return false;
      if (li) {
        const lead = { type: 'line', x1: x, z1: z, x2: s0.x, z2: s0.z };
        if (holderBad({ ...p, contourLeadIn: [lead, ...li] })) return false;
        p.contourLeadIn = [lead, ...li];
      } else {
        const c = { ...p, ramp: { ...p.ramp, x0: x, z0: z } };
        if (holderBad(c)) return false;
        p.ramp = { x0: x, z0: z };
      }
      return true;
    }
    return false;
  }

  // Plocha destičky v syrovém polotovaru, stojí-li na začátku rozsahu.
  function edgeCut(x, z) {
    if (Math.abs(z - zHi) > 0.01) return 0;
    try {
      const loop = insertWorldLoop(prms, false), stock = buildStockLoopRaw(prms, stockPathSegments);
      return loop && stock ? Math.abs(polyArea(polyIntersect([stock], [loop.map(q => ({ x: q.x + x, z: q.z + z }))]))) : 0;
    } catch { return 0; }
  }

  // Pod vynechanou vrstvou nesmí jet hlubší samostatná vrstva.
  function canDrop(i) {
    const p = passes[i];
    const spanOf = (q) => { const zs = [q.zStart, q.zEnd, ...(q.ramp ? [q.ramp.z0] : [])]; return [Math.min(...zs), Math.max(...zs)]; };
    const [lo, hi] = spanOf(p);
    if (p.noRetract) return false;
    const next = passes[i + 1];
    if (next && chained(next, null)) return false;
    return !passes.slice(i + 1).some(q => {
      if (!q || q.type !== 'long' || q.slopeTail || !(q.x < p.x - 1e-3)) return false;
      const [a, b] = spanOf(q);
      return Math.min(hi, b) - Math.max(lo, a) > 0.1;
    });
  }
}
