// ╔══════════════════════════════════════════════════════╗
// ║  VYVRTÁVÁNÍ — KOPÍROVACÍ HRUBOVÁNÍ V DÍŘE (odlitky)     ║
// ╚══════════════════════════════════════════════════════╝
// Pravidlo 23, doplněk „Uvnitř (předlitá díra)" (docs/cam-pravidla.md,
// schválil uživatel 7. 12. 2026): zrcadlo vnějšího kopírovacího hrubování
// v ose X jako pravidlo 13 — tentýž výpočet jako vyvrtávání (ops/bore.js),
// jen strategie v zrcadle je ≈ Kopírovací a polotovar díry je nakreslený
// polotovar (obrys předlité díry); není-li, předvrtání.
//
// Hrub. + ◎ Vnitřní (ne jen dokončení), zprava i zleva (zrcadlo vyvrtávání
// zleva navíc překlopí Z), soustruh i karusel (díra je na karuselu tentýž
// svět: X radiálně, Z osa stolu — test karusel-cam-equivalence).
// Podélné vyvrtávání se nemění — polotovar z výkresu bere jen kopírovací.
//
// Čistá geometrie bez importu ops/bore.js (žádný cyklus importů).

import { roughingKey } from '../roughingKey.js';
import { segmentsFromPoints } from '../boreContour.js';
import { buildStockLoopRaw } from '../materialRemoval.js';
import { stockHoleRadiusAt } from '../stockHole.js';
import { polyIntersect } from '../../../geom/geomCore.js';
import { roughedProfile } from './boreFinish.js';

/** Dá se v díře hrubovat kopírovacím? (viditelnost přepínače ≈ Kopírovací) */
export function boreCopyAvailable(prms) {
  return !!prms && !!prms.boreActive && !prms.finishOnly;
}

/** Hrubuje se díra kopírovacím? (na druh operace jen přes roughingKey) */
export function boreCopyWanted(prms) {
  return boreCopyAvailable(prms) && roughingKey({ params: { ...prms } }) === 'copy';
}

/**
 * Smyčka nakresleného polotovaru (skutečný svět, x = poloměr) — jen
 * polotovar z výkresu (odlitek); válec předlitou díru nemá.
 * @returns {Array<{x:number,z:number}>|null}
 */
export function drawnStockLoop(S) {
  const p = S && S.params;
  if (!p || p.stockMode !== 'casting' || !Array.isArray(S.stockPoints) || S.stockPoints.length < 2) return null;
  const segs = segmentsFromPoints(S.stockPoints, p.mode).filter(Boolean);
  if (!segs.length) return null;
  return buildStockLoopRaw({ stockMode: 'casting' }, segs);
}

/**
 * Profil předlité díry v zrcadlovém Z (jako roughedProfile u dokončení):
 * body {z, r} od čela do hloubky `depth`. null = polotovar u ústí díru nemá
 * (plný) — pak rozhodne předvrtání.
 * @param o — { s, zF, rRef, depth }
 */
export function coredHoleProfile(loop, { s, zF, rRef, depth }) {
  if (!loop || loop.length < 3) return null;
  // Díra těsně za ústím (0,5 mm do díry) — plný polotovar u osy díru nemá.
  const rMouth = stockHoleRadiusAt(loop, zF - s * 0.5);
  if (rMouth === null || !Number.isFinite(rMouth)) return null;
  const zf = s * zF, zEnd = zf - depth;
  const box = [{ x: 0, z: zf }, { x: rRef, z: zf }, { x: rRef, z: zEnd }, { x: 0, z: zEnd }];
  const mat = polyIntersect([loop.map(q => ({ x: q.x, z: s * q.z }))], [box]);
  if (!mat.length) return null;
  return roughedProfile(mat, { s, zF, rRef, depth });
}

/** Nejmenší poloměr profilu v pásu hloubek [z0, z1] zrcadlového Z (z0 > z1). */
export function profileMinR(profile, z0, z1) {
  let best = Infinity;
  for (let i = 0; i < profile.length; i++) {
    const p = profile[i], q = profile[i + 1];
    if (p.z <= z0 + 1e-6 && p.z >= z1 - 1e-6) best = Math.min(best, p.r);
    if (q) {
      for (const zc of [z0, z1]) {
        if ((p.z - zc) * (q.z - zc) < 0) best = Math.min(best, p.r + (q.r - p.r) * (zc - p.z) / (q.z - p.z));
      }
    }
  }
  return best;
}

/** Poloměr profilu díry v zrcadlovém Z (mezi body lineárně; mimo profil 0). */
function profileRAt(profile, z) {
  for (let i = 0; i + 1 < profile.length; i++) {
    const p = profile[i], q = profile[i + 1];
    if (z <= p.z + 1e-9 && z >= q.z - 1e-9) {
      return Math.abs(p.z - q.z) < 1e-9 ? Math.min(p.r, q.r) : p.r + (q.r - p.r) * (z - p.z) / (q.z - p.z);
    }
  }
  return 0;
}

const BAR_STEP = 0.25;

/**
 * AKTUÁLNÍ díra pro kontrolu tyče (pravidlo 23, uvnitř: „protější stěna =
 * nejužší místo aktuálního zbytku od ústí po špičku"): profil předlité díry
 * po krocích hloubky, který rozšiřují řezné pohyby programu (střed nosu +
 * rádius nosu). Tyč je válec od ústí po špičku — v každé hloubce mezi nimi
 * sahá k ose stejně daleko, rozhoduje tedy nejužší místo toho pásu.
 * @param g — geometrie vyvrtávání s `roughed` (profil předlité díry), s, zF, k
 * @param noseR — rádius nosu destičky [mm]
 * @returns {{cut(x1,z1,x2,z2):void, wallAt(z):number}} x = poloměr, z = skutečné Z
 */
export function coredBarModel(g, noseR) {
  const zf = g.s * g.zF, depth = g.L + 1;
  const n = Math.max(1, Math.ceil(depth / BAR_STEP - 1e-9));
  const R = [];
  for (let i = 0; i <= n; i++) R.push(profileRAt(g.roughed, zf - i * BAR_STEP));
  const idx = (z) => Math.round((zf - g.s * z) / BAR_STEP);
  return {
    cut(x1, z1, x2, z2) {
      const a = idx(z1), b = idx(z2);
      const lo = Math.max(0, Math.min(a, b)), hi = Math.min(n, Math.max(a, b));
      for (let i = lo; i <= hi; i++) {
        const t = a === b ? 1 : (i - a) / (b - a);
        const x = a === b ? Math.max(x1, x2) : x1 + (x2 - x1) * Math.min(1, Math.max(0, t));
        if (x + noseR > R[i]) R[i] = x + noseR;
      }
    },
    wallAt(z) {
      const hi = Math.min(n, Math.max(0, idx(z)));
      let best = Infinity;
      for (let i = 0; i <= hi; i++) if (R[i] < best) best = R[i];
      return best;
    },
  };
}
