// Polotovar z dráhy programu pro „🎯 Auto-rozměr“ (cam/sim/autoStock.js).
//
// Program ze stroje (načtený v CAM Editoru) obvykle definici polotovaru nemá
// (WORKPIECE / BLK FORM) a v CAM k němu nebývá nakreslený díl: Auto-rozměr
// z obrysu pak neměl z čeho počítat, nebo počítal z obrysu, který k programu
// nepatří (ukázkový díl Ø80 proti kolu Ø800). Tady se válec dopočítá tak, aby
// obalil všechny pracovní pohyby (G1/G2/G3) programu.

import { parseManualGCodeToPath } from '../gcodeParser.js';

/** Posuv na otáčku nad touto hodnotou = polohování, ne řez (mm/ot). */
const POSITIONING_FEED = 2.5;

/**
 * Rozsah pracovních pohybů programu: největší poloměr a rozsah Z (rychloposuvy
 * se nepočítají, počáteční bod pracovního pohybu ano) a otvor (boreR, viz boreRadius).
 * @param {string} code @param {object} prms @param {object} [opts]  volby parseru (resolveSub)
 * @returns {{ maxR: number, minZ: number, maxZ: number, boreR: number } | null}  null = program bez řezu
 */
export function toolpathExtent(code, prms, opts) {
  if (!code || !code.trim()) return null;
  let path;
  try { path = parseManualGCodeToPath(code, prms, false, opts); } catch { return null; }
  // Polohování pracovním posuvem: programy ze stroje najíždějí a odjíždějí vzduchem
  // `G1 F35` / `G1 F100 Z280` – v G95 to je 35–100 mm/ot, ne řez (řez ≲ 2 mm/ot).
  const isWork = (q) => q.type !== 'G0' && !(q.feedMode !== 'G94' && q.feed > POSITIONING_FEED);
  let maxR = 0, minZ = Infinity, maxZ = -Infinity, n = 0;
  for (let i = 1; i < path.length; i++) {
    if (!isWork(path[i])) continue;
    for (const p of [path[i - 1], path[i]]) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
      maxR = Math.max(maxR, Math.abs(p.x)); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
      n++;
    }
  }
  if (!n || !(maxR > 0)) return null;
  return { maxR, minZ, maxZ, boreR: boreRadius(path, isWork, minZ, maxZ) };
}

/**
 * Otvor v polotovaru (náboj kola, kroužek) podle vnitřního nože: po řezu odskočí
 * k ose (vyvrtávací tyč), takže materiál má nad sebou a pod ním je vzduch. Otvor
 * = o 1 mm menší než nejmenší řez vnitřním nožem, ale aspoň tak velký, aby jím
 * projely rychloposuvy uvnitř polotovaru. 0 = plný polotovar: žádný vnitřní nůž,
 * nebo program řeže u osy (vrtání, čelo do středu) – díru si pak dělá sám.
 * @param {{ x: number, z: number, type: string }[]} path
 * @param {(q: any) => boolean} isWork  pracovní pohyb (řez)
 */
function boreRadius(path, isWork, minZ, maxZ) {
  let inner = Infinity, runStart = -1;
  for (let i = 1; i < path.length; i++) {
    if (!isWork(path[i])) continue;
    if (Math.abs(path[i].x) < 1 && path[i].z < maxZ - 1) return 0;   // řez u osy
    if (runStart < 0) runStart = i;
    if (i + 1 < path.length && isWork(path[i + 1])) continue;
    // Konec běhu řezů: kam jde první pohyb, který mění X?
    for (let k = i + 1; k < path.length && !isWork(path[k]); k++) {
      const dx = Math.abs(path[k].x) - Math.abs(path[k - 1].x);
      if (Math.abs(dx) < 1e-6) continue;
      if (dx < 0) for (let m = runStart - 1; m <= i; m++) inner = Math.min(inner, Math.abs(path[m].x));
      break;
    }
    runStart = -1;
  }
  if (!Number.isFinite(inner) || inner <= 1) return 0;
  let r = inner - 1;
  for (let i = 0; i < path.length; i++) {
    const q = path[i], rq = Math.abs(q.x);
    if (!isWork(q) && rq < inner && q.z > minZ && q.z < maxZ - 1) r = Math.max(r, rq);
  }
  return r;
}

/**
 * Patří obrys k programu? Ne, když program řeže zjevně mimo polotovar z obrysu:
 * poloměr přes 1,5× větší, nebo rozsah Z úplně mimo.
 * @param {{ maxR: number, minZ: number, maxZ: number }} stock  válec z obrysu (poloměr, -délka, čelo)
 * @param {{ maxR: number, minZ: number, maxZ: number }} path   toolpathExtent()
 */
export function contourFitsPath(stock, path) {
  if (path.maxR > stock.maxR * 1.5) return false;
  return !(path.minZ > stock.maxZ || path.maxZ < stock.minZ);
}

/**
 * Rozměry válce, který obalí dráhu: průměr, délka pod Z0, čelo a otvor (jako params).
 * @param {{ maxR: number, minZ: number, maxZ: number, boreR?: number }} ext
 */
export function stockFromExtent(ext) {
  return {
    stockDiameter: Math.ceil((ext.maxR + 1) * 2),
    stockLength: Math.ceil(Math.max(0, -ext.minZ)),
    stockFace: Math.ceil(ext.maxZ),
    stockBore: ext.boreR > 0 ? Math.floor(ext.boreR * 2 * 10) / 10 : 0,
  };
}
