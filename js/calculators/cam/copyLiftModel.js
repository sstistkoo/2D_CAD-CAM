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
import { toolFootprintVisual } from './materialRemoval.js';

/**
 * Bez kopírovací strategie (nebo bez polotovaru) vrací dotazy emise beze
 * změny (`hits0`, `top0`) a `cut` nic nedělá.
 * @param {boolean} on hrubování ≈ Kopírovací (`roughingKey(S) === 'copy'`)
 * @param {any} prms
 * @param {{x:number,z:number}[]|null} stockLoop0 syrový obrys polotovaru
 * @param {(x1: number, z1: number, x2: number, z2: number) => boolean} hits0
 * @param {(z: number) => number|null} top0
 */
export function makeCopyLiftModel(on, prms, stockLoop0, hits0, top0) {
  const vis = on && stockLoop0 ? toolFootprintVisual(prms) : null;
  if (!vis || vis.length < 3) return { cut: () => {}, hits: hits0, top: top0 };
  // Test dotyku zúženou destičkou (o toleranci validátoru).
  const slim = polyOffset([vis], -0.05)[0] || vis;
  const model = new StockModel([stockLoop0]);
  let n = 0;
  return {
    cut: (pts) => {
      try {
        model.cut(toolSweep(vis, pts));
        if (++n % 24 === 0) model.loops = polySimplify(model.loops, 0.002);
      } catch { /* model je jen pro výjezd — pokračovat bez řezu */ }
    },
    hits: (x1, z1, x2, z2) => {
      try { return Math.abs(polyArea(model.collide(toolSweep(slim, [{ x: x1, z: z1 }, { x: x2, z: z2 }])))) > 0.5; } catch { return true; }
    },
    top: (z) => {
      let t = null;
      for (const loop of model.loops) { const v = topXOnLoop(loop, z); if (v !== null && (t === null || v > t)) t = v; }
      return t;
    },
  };
}
