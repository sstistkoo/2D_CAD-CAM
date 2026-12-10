// ╔══════════════════════════════════════════════════════════════╗
// ║  První kotva rampy u hranice rozsahu: destička celá mimo        ║
// ║  materiál za hranicí (pravidlo 11)                              ║
// ╚══════════════════════════════════════════════════════════════╝
// Kotva řetězu zanoření se zakládá na povrchu polotovaru přímo na hranici
// rozsahu. Výška povrchu se bere v JEDNOM Z — stoupá-li polotovar za hranicí
// (úsek začíná na svahu), svislý sjezd na kotvu škrtne bokem destičky
// o materiál, který tenhle úsek neobrábí. Odlitek uživatele 10. 12. 2026,
// úsek zleva Z 55…30 na boku vydutého oblouku R24,5: `G1 X22.690` na Z30,
// bok PSBNR 1,6 mm², držák 1,4 mm². Pravidlo 11: „kde by se dotkl, vjíždí se
// až tam, kde je celý mimo" — kotva se posune DOVNITŘ rozsahu, na povrch,
// kde obrys destičky s materiálem za hranicí nemá společnou plochu. Klín,
// který u hranice zůstane, je klín pod mezní čarou (pravidlo 6).
// Souřadnice generátoru: vjezd z +Z, rozsah leží pod `zHi`.
import { insertWorldLoop } from '../../materialRemoval.js';
import { polyIntersect, polyArea } from '../../../../geom/geomCore.js';

const TOL = 0.05;     // mm² — dotek bez úběru
const REACH = 30;     // mm — kotva dál od hranice: destička za ni nesahá
const SHIFT_MAX = 15; // mm — dál se kotva neposouvá (vrstva se vynechá)
const DZ = 0.1;

/**
 * Z první kotvy rampy u hranice rozsahu, ze kterého svislý sjezd nezasáhne
 * destičkou materiál za hranicí.
 * @param {number} z0 navržené Z kotvy (obvykle hranice)
 * @param {object} o
 * @param {object} o.prms parametry CAM
 * @param {Array<{x:number,z:number}>|null} o.stockLoop CELÝ polotovar úseku (bez offsetu)
 * @param {number|null} o.zHi hranice rozsahu na straně vjezdu
 * @param {(z:number) => number|null} o.surfAt povrch offsetové čáry polotovaru
 * @param {number} [o.lift] zvednutí kotvy nad povrch (rádius nosu u kulaté)
 * @returns {number|null} Z kotvy; null = v dosahu není místo, kam sjet
 */
export function boundaryClearZ(z0, { prms, stockLoop, zHi, surfAt, lift = 0 }) {
  if (!stockLoop || !Number.isFinite(zHi) || !Number.isFinite(z0)) return z0;
  if (z0 > zHi + 1e-6 || z0 < zHi - REACH) return z0;
  const ol = insertWorldLoop(prms, false);
  if (!ol || ol.length < 3) return z0;
  let xTop = -Infinity;
  for (const p of stockLoop) if (p.x > xTop) xTop = p.x;
  const beyond = [{ x: -10, z: zHi }, { x: xTop + 50, z: zHi }, { x: xTop + 50, z: zHi + 200 }, { x: -10, z: zHi + 200 }];
  let mat;
  try { mat = polyIntersect([stockLoop], [beyond]); } catch { return z0; }
  if (!mat.length) return z0;
  const over = (x, z) => {
    const t = ol.map(p => ({ x: p.x + x, z: p.z + z }));
    try { return Math.abs(polyArea(polyIntersect([t], mat))); } catch { return 0; }
  };
  for (let d = 0; d <= SHIFT_MAX + 1e-9; d += DZ) {
    const z = z0 - d;
    const s = surfAt(z);
    if (s === null) continue;
    if (over(s + lift, z) <= TOL) return z;
  }
  return null;
}
