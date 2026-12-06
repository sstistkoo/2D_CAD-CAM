// Kontrola programu ze stroje proti výkresu: kde program NECHÁVÁ materiál.
//
// Zajetí do hotového dílu hlídá contourGouge.js (červeně). Tady opačný případ:
// na konci simulace zbylý materiál MIMO hotový díl = místa, kam program nedojel
// (chybějící průchod, ručně zkrácený blok, jiný přídavek). Vybarví se žlutě
// (drawToolpath.js) a ohlásí. Jen u programu z editoru (S.gcodeDirty – program ze
// stroje / ručně upravený); vygenerovaný program se nekontroluje (beze změny).
//
// Souřadnice jako simPath ({x = poloměr, z}).

import { polyArea, polyDifference, polyIntersect, polyOffset } from '../../../geom/geomCore.js';
import { offsetSilhouetteLoop } from '../toolEnvelope.js';
import { radialFlip } from '../toolRadialFlip.js';
import { showToast } from '../../../state.js';

/** Tolerance [mm]: tenčí zbytek (stopa rádiusu destičky, tětivy oblouků) se nehlásí. */
export const LEFTOVER_TOL = 0.1;
/** Menší plochy [mm²] se nehlásí. */
const MIN_AREA = 0.5;

const area = (loops) => Math.abs(polyArea(loops));
const erode = (loops, d) => { try { return polyOffset(loops, -d) || []; } catch { return []; } };

/**
 * Zbytek materiálu mimo hotový díl.
 * Materiál pod spodkem výkresu (upíchnutí, upnutí) se nepočítá.
 * @param {Array} contourSegments  calc.contourSegments (hotová kontura)
 * @param {{x:number,z:number}[][]} stockLoops  zbývající materiál (MaterialRemoval.model.loops)
 * @param {{x:number,z:number}[] | null} baseLoop  polotovar před obráběním
 * @returns {{ loops: {x:number,z:number}[][], thick: number, area: number } | { mismatch: true } | null}
 *   thick = tloušťka největšího zbytku (dolní odhad, mm); mismatch = výkres k programu nepatří
 */
export function leftoverRegions(contourSegments, stockLoops, baseLoop) {
  const raw = offsetSilhouetteLoop(contourSegments);
  if (!raw || raw.length < 3 || !stockLoops) return null;
  let part;
  try { part = polyOffset([raw], LEFTOVER_TOL) || [raw]; } catch { part = [raw]; }
  const zMin = Math.min(...raw.map((p) => p.z));
  const B = 1e5;
  const clip = [[{ x: -1, z: zMin }, { x: B, z: zMin }, { x: B, z: B }, { x: -1, z: B }]];
  const outside = (loops) => { try { return polyDifference(polyIntersect(loops, clip), part); } catch { return []; } };
  const left = outside(stockLoops).filter((l) => l.length >= 3 && area([l]) > MIN_AREA && erode([l], 0.15).length);
  const total = area(left);
  // Program skoro nic z toho, co se má ubrat, neubral → výkres k němu nepatří
  const expected = baseLoop ? area(outside([baseLoop])) : 0;
  if (expected > 0 && total > expected * 0.6) return { mismatch: true };
  let thick = 0;
  for (const l of left) {
    let d = 0.15;
    for (const t of [0.25, 0.5, 1, 2, 3, 5, 10, 20, 50]) { if (erode([l], t).length) d = t; else break; }
    thick = Math.max(thick, 2 * d);
  }
  return { loops: left, thick, area: total };
}

/**
 * @param {{ S: any, getRemovalModel: (calc: any) => any, boreSimFor: (calc: any) => any }} ctx
 */
export function createLeftoverView({ S, getRemovalModel, boreSimFor }) {
  /** @type {{ calc: any, res: any }} */
  let cache = { calc: null, res: null };
  /** Zbytek po celém programu (jen na konci simulace), jinak null. */
  function getLeftover(calc) {
    if (!S.gcodeDirty || !calc || S.simProgress < 1 - 1e-9) return null;
    if (!calc.contourSegments || !calc.contourSegments.length) return null;
    // Karusel po X: getRemovalModel vrací úběr už ve skutečných osách (xzSim.removal),
    // calc.contourSegments taky → stejný výpočet jako u soustruhu.
    if (radialFlip(S.params) || boreSimFor(calc)) return null;
    if (cache.calc === calc) return cache.res;
    const rm = getRemovalModel(calc);
    if (!rm || !rm.model) return null;
    const res = leftoverRegions(calc.contourSegments, rm.model.loops, rm.baseLoop);
    cache = { calc, res: res && 'loops' in res && res.loops.length ? res : null };
    if (res && 'mismatch' in res) showToast('Kontrola proti výkresu: nakreslený díl k programu zřejmě nepatří – zbytek materiálu se nehlásí.');
    else if (cache.res) {
      const n = cache.res.loops.length;
      showToast(`⚠ Program nechává materiál mimo hotový díl: ${n} ${n === 1 ? 'místo' : n < 5 ? 'místa' : 'míst'}, `
        + `nejsilnější přes ${String(+cache.res.thick.toFixed(1)).replace('.', ',')} mm (žlutě)`);
    }
    return cache.res;
  }
  return { getLeftover };
}
