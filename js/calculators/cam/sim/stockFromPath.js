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
 * se nepočítají, počáteční bod pracovního pohybu ano).
 * @param {string} code @param {object} prms
 * @returns {{ maxR: number, minZ: number, maxZ: number } | null}  null = program bez řezu
 */
export function toolpathExtent(code, prms) {
  if (!code || !code.trim()) return null;
  let path;
  try { path = parseManualGCodeToPath(code, prms); } catch { return null; }
  let maxR = 0, minZ = Infinity, maxZ = -Infinity, n = 0;
  for (let i = 1; i < path.length; i++) {
    const q = path[i];
    if (q.type === 'G0') continue;
    // Polohování pracovním posuvem: programy ze stroje najíždějí a odjíždějí vzduchem
    // `G1 F35` / `G1 F100 Z280` – v G95 to je 35–100 mm/ot, ne řez (řez ≲ 2 mm/ot).
    if (q.feedMode !== 'G94' && q.feed > POSITIONING_FEED) continue;
    for (const p of [path[i - 1], path[i]]) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
      maxR = Math.max(maxR, Math.abs(p.x)); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
      n++;
    }
  }
  return n && maxR > 0 ? { maxR, minZ, maxZ } : null;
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
 * Rozměry válce, který obalí dráhu: průměr, délka pod Z0 a čelo (jako params).
 * @param {{ maxR: number, minZ: number, maxZ: number }} ext
 */
export function stockFromExtent(ext) {
  return {
    stockDiameter: Math.ceil((ext.maxR + 1) * 2),
    stockLength: Math.ceil(Math.max(0, -ext.minZ)),
    stockFace: Math.ceil(ext.maxZ),
  };
}
