// PRAVIDLO 22 — dokončování ubere nejvýš 2× přídavek (uživatel 30. 11. 2026).
//
// `finDeepCut` (ops/finishEmit.js) měří zbytek jen ve SLOUPCI pod středem nosu
// (výška zbytku na daném Z). Materiál PŘED nosem — u úseku, který jde strmě
// nebo k ose — tak nevidí: round-r10-finish-steep-arc bral dokončovací nůž
// v průměru 2,8 mm při přídavku 0,5, carousel-zigzag-center-range 1,9 mm při 0,2.
//
// Tady se měří stejně jako v kontrole P22 (`scripts/cam_rules_check.mjs`):
// plocha, kterou stopa nástroje po úseku ubere ze zbytku nad hotovým tvarem,
// děleno (délka úseku + šířka stopy napříč pohybem) = průměrná tloušťka
// (`chipThickness`). Šířka stopy je ve jmenovateli kvůli krátkým pohybům:
// nájezd kulaté R10 dlouhý 2,8 mm sebere přídavek celou šířkou nosu a
// „úběr ÷ délka" by z 0,5 mm udělal 5 mm. U dlouhého úseku rozdíl nehraje.
// Model se úsek po úseku odebírá (další úsek nevidí, co sundal předchozí).
//
// Jen s přepínačem `finishCapAllowance`.

import { StockModel, polyArea, polyDifference, toolSweep } from '../../../geom/geomCore.js';

/**
 * Průměrná tloušťka, kterou pohyb po bodech `pts` ubral: úběr ÷ (délka + šířka
 * stopy `foot` napříč směrem pohybu). Sdílí ji kontrola P22.
 * @param {number} area úběr [mm²]
 * @param {{x:number,z:number}[]} pts
 * @param {{x:number,z:number}[]|null} foot obrys nástroje kolem středu
 */
export function chipThickness(area, pts, foot) {
  let L = 0;
  for (let k = 1; k < pts.length; k++) L += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
  const a = pts[0], b = pts[pts.length - 1];
  const c = Math.hypot(b.x - a.x, b.z - a.z);
  let W = 0;
  if (foot && foot.length > 2 && c > 1e-9) {
    const nx = -(b.z - a.z) / c, nz = (b.x - a.x) / c;
    let lo = Infinity, hi = -Infinity;
    for (const p of foot) { const d = p.x * nx + p.z * nz; if (d < lo) lo = d; if (d > hi) hi = d; }
    W = hi - lo;
  }
  return L + W > 1e-9 ? area / (L + W) : 0;
}

/**
 * @param {{ rapidStock: any, rapidFoot: {x:number,z:number}[]|null, partLoop: {x:number,z:number}[]|null, cap: number }} o
 *   cap = strop průměrné tloušťky [mm] (2× přídavek, nejméně 0,5, + 0,2)
 * @returns {{ over: (pts: {x:number,z:number}[]) => boolean, take: (pts: {x:number,z:number}[]) => void, cutArea: (pts: {x:number,z:number}[]) => number, save: () => any, restore: (s: any) => void } | null}
 */
export function makeFinCap22({ rapidStock, rapidFoot, partLoop, cap }) {
  if (!rapidStock || !rapidFoot || rapidFoot.length < 3 || !partLoop || partLoop.length < 3 || !(cap > 0)) return null;
  let model;
  try { model = new StockModel(polyDifference(rapidStock.loops, [partLoop])); } catch { return null; }
  const lenOf = (pts) => { let L = 0; for (let k = 1; k < pts.length; k++) L += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z); return L; };
  return {
    /** Ubral by úsek v průměru víc než strop? (krátké úseky < 1 mm se neměří, jako v P22) */
    over(pts) {
      const L = lenOf(pts);
      if (!(L > 1)) return false;
      try { return chipThickness(Math.abs(polyArea(model.collide(toolSweep(rapidFoot, pts)))), pts, rapidFoot) > cap; } catch { return false; }
    },
    /** Úsek se pojede — jeho úběr ze modelu odebrat. */
    take(pts) {
      try { model.cut(toolSweep(rapidFoot, pts)); } catch { /* jen plánování */ }
    },
    /** Kolik by stopa po bodech ubrala ze zbytku [mm²] (bez odebrání). */
    cutArea(pts) {
      try { return Math.abs(polyArea(model.collide(toolSweep(rapidFoot, pts)))); } catch { return Infinity; }
    },
    /** Stav modelu (pro pokus, který se může vrátit — ops/finishMulti22.js). */
    save() { return model.loops.map(l => l.slice()); },
    restore(loops) { model.loops = loops.map(l => l.slice()); },
  };
}
