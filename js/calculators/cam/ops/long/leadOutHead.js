// Začátek dojezdu po kontuře „pod vrstvou" (pravidlo 3).
//
// Dojezd začíná na offsetové dráze v konci vrstvy. Úvodní úseky, které leží
// na hloubce vrstvy nebo pod ní, se zahazují: emise jede jen KONCOVÉ body
// segmentů a úsek pod hloubkou by vedl pod vrstvu (part-10: jiná větev
// kontury 6 mm pod hotovní konturou).
//
// DNO NA HLOUBCE ale zůstává (11. 12. 2026, odlitek uživatele, úsek
// 10, MVJNR zprava). Žebřík hloubek padl o 0,01 mm pod offset dna X 9,743,
// vrstva se o dno zablokovala po 0,16 mm a celé dno (25 mm) se zahodilo jako
// „kousek pod vrstvou". Emise pak spojila konec vrstvy se stěnou jedinou
// šikmou čarou `G1 X10.925 Z139.199` přes celé dno a klín až 1,3 mm nad
// přídavkem zůstal stát. Totéž dělá `attachStepLeadOut` v `pocketPass.js`
// (26. 9. 2026): dlouhý úsek dna, který leží celý NAD hloubkou − tolerance,
// je trasa, po které vrstva dojede rovně ke stěně.

const TOL = 0.02;
const MIN_FLOOR = 0.05;

/**
 * Zahodí úvodní úseky dojezdu, které nepřidají nic nad hloubkou `x`.
 * Úsek dna (úsečka aspoň 0,05 mm, oba konce nad `x − 0,02`) zůstává — ale jen
 * když na hloubce leží CELÁ hlava, kterou by dřív zahodil prostý ořez. Klesá-li
 * dojezd za dnem pod vrstvu (sražení dolů k nižšímu dnu), vrátí se dosavadní
 * chování a zahodí se celá hlava: uzavírací kroky volají dojezd s `nextX`
 * = −∞, takže by jinak sjel pod vrstvu do neobrobeného materiálu.
 * @param {Array<any>} lo dojezd (mění se na místě)
 * @param {number} x hloubka vrstvy
 * @returns {Array<any>} týž dojezd
 */
export function dropLeadOutHead(lo, x) {
  let old = 0;
  while (old < lo.length && lo[old].x2 <= x + TOL) old++;
  const atDepth = (s) => Math.min(s.x1, s.x2) >= x - TOL;
  const floorAtDepth = (s) => s.type === 'line' && atDepth(s)
    && Math.hypot(s.x2 - s.x1, s.z2 - s.z1) >= MIN_FLOOR;
  let k = 0;
  while (k < old && !floorAtDepth(lo[k])) k++;
  if (k === old || !lo.slice(k, old).every(atDepth)) k = old;
  lo.splice(0, k);
  return lo;
}
