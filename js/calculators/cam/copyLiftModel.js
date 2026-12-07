// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – model zbytku pro výjezd nahoru (kopírovací hrubování)   ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Kopírovací hrubování (pravidlo 23, ops/copyRough.js) bere po kontuře
// i tělem destičky — generátor i kontrola pravidel počítají zbytek celou
// destičkou. Model rychloposuvů emise (`rapidStock`, gcodeEmit.js) odečítá
// jen nos, takže výjezd nahoru jel „materiálem" posuvem tam, kde už byl
// vzduch (karusel pocket-buried-corner 26 mm). Výjezd se proto u této
// strategie ptá samostatného modelu odečítaného celou destičkou; ostatní
// rozhodnutí emise (nájezdy dokončení) zůstávají na `rapidStock`.

import { StockModel, polyArea, polyOffset, polySimplify, toolSweep } from '../../geom/geomCore.js';
import { topXOnLoop } from './camMath.js';
import { toolFootprintVisual, insertWorldLoop } from './materialRemoval.js';
import { holderWorldLoop } from './collisionValidator.js';

/**
 * Bez kopírovací strategie (nebo bez polotovaru) vrací dotazy emise beze
 * změny (`hits0`, `top0`) a `cut` nic nedělá.
 * @param {boolean} on hrubování ≈ Kopírovací (`roughingKey(S) === 'copy'`)
 * @param {any} prms
 * @param {{x:number,z:number}[]|null} stockLoop0 syrový obrys polotovaru
 * @param {(x1: number, z1: number, x2: number, z2: number) => boolean} hits0
 * @param {(z: number) => number|null} top0
 * @param {boolean} [back] držák zrcadlený v Z (obrábění zleva)
 */
export function makeCopyLiftModel(on, prms, stockLoop0, hits0, top0, back = false) {
  const vis = on && stockLoop0 ? toolFootprintVisual(prms) : null;
  if (!vis || vis.length < 3) return { cut: () => {}, hits: hits0, top: top0, clear: null };
  const model = new StockModel([stockLoop0]);
  let bodyLoops = null;
  const bodies = () => bodyLoops || (bodyLoops = [insertWorldLoop(prms, back), prms.respectInsertGeometry ? holderWorldLoop(prms, back) : null]
    .filter((l) => l && l.length >= 3).map((l) => polyOffset([l], -0.05)[0] || l));
  // Rychloposuv jako validátor kolizí: CELÁ destička (i zadní polovina)
  // a držák nesmí do zbytku (ten obsahuje i hotový díl).
  const clear = (x1, z1, x2, z2) => {
    const seg = [{ x: x1, z: z1 }, { x: x2, z: z2 }];
    for (const l of bodies()) {
      try { if (Math.abs(polyArea(model.collide(toolSweep(l, seg)))) > 0.5) return false; } catch { return false; }
    }
    return true;
  };
  let n = 0;
  return {
    cut: (pts) => {
      try {
        model.cut(toolSweep(vis, pts));
        if (++n % 24 === 0) model.loops = polySimplify(model.loops, 0.002);
      } catch { /* model je jen pro výjezd — pokračovat bez řezu */ }
    },
    // Posuvem jen tam, kde by rychloposuv podle validátoru kolizí narazil
    // (jinak „posuv vzduchem“, pravidlo 5: karusel sections3 25 mm).
    hits: (x1, z1, x2, z2) => !clear(x1, z1, x2, z2),
    clear: (...a) => clear(...a),
    top: (z) => {
      let t = null;
      for (const loop of model.loops) { const v = topXOnLoop(loop, z); if (v !== null && (t === null || v > t)) t = v; }
      return t;
    },
  };
}
