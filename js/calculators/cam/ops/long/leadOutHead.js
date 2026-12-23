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

/**
 * SESTUP DOJEZDU NEJVÝŠ O JEDNU HLOUBKU ZÁBĚRU (12. 12. 2026, pravidlo 3).
 * Uzavírací krok řetězu (`finalPass` v roughLong.js) sleduje obrys s
 * `nextX = −∞`, aby dobral schod pod sebou. Na konci úseku ale obrys vede
 * přes límec dílu a dál po hraniční čáře (pravidlo 1) až tam, kde vyjde
 * z polotovaru: odlitek uživatele, úsek 5 nožem PDNNN — dojezd z X 31,57
 * sjel po čáře 62,5° na X 15,18 a vzal trojúhelník před čelem dílu naráz
 * (tříska 12,1 mm při ap 4). Dojezd se utne tam, kde klesne pod `xMin`.
 * @param {Array} lo dojezd (mění se na místě)
 * @param {number} xMin nejnižší dovolená poloha dráhy (vrstva − ap)
 * @returns {Array} lo
 */
export function capLeadOutDescent(lo, xMin) {
  for (let k = 0; k < lo.length; k++) {
    const s = lo[k];
    if (Math.min(s.x1, s.x2) >= xMin - TOL) continue;
    if (s.type === 'line' && s.x1 > xMin + TOL && s.x2 < s.x1) {
      const t = (s.x1 - xMin) / (s.x1 - s.x2);
      lo.splice(k, lo.length - k, { ...s, x2: xMin, z2: s.z1 + (s.z2 - s.z1) * t });
    } else {
      lo.splice(k, lo.length - k);
    }
    break;
  }
  return lo;
}

/**
 * Bod úseku dojezdu v parametru t ∈ [0, 1] (oblouk po úhlu, úsečka lineárně).
 * Úhly oblouku se narovnají podle smyslu jako v emisi (roughEmit.js): 'G2' =
 * klesající úhel, 'G3' = rostoucí — `atan2` vrací konec na ±π a bez toho by
 * se oblouk přes ±π interpoloval po opačné straně kružnice.
 */
export function segAt(s, t) {
  if (s.type === 'arc' && [s.cx, s.cz, s.r, s.startAngle, s.endAngle].every(Number.isFinite)) {
    let a1 = s.endAngle;
    if (s.dir === 'G2' && a1 > s.startAngle) a1 -= 2 * Math.PI;
    if (s.dir === 'G3' && a1 < s.startAngle) a1 += 2 * Math.PI;
    const a = s.startAngle + (a1 - s.startAngle) * t;
    return { x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r, a };
  }
  return { x: s.x1 + (s.x2 - s.x1) * t, z: s.z1 + (s.z2 - s.z1) * t };
}

/**
 * DOJEZD NAD 📐 X MAX SE UTNE (pravidlo 12, uživatel 12. 12. 2026: „zastav
 * ho na X max"). Dojezd po obrysu („bez schodků") vyjížděl po stěně až
 * na vršek schodu, i když ten leží nad X max — odlitek uživatele, úsek 5
 * (X max 28,702): dobrání kapsy a dojezd vrstvy X27,566 vyjely po stěně
 * na límec X31,566 a jely po něm. Dojezd se utne v místě, kde poprvé
 * přejde strop (úsečka i oblouk se rozdělí přesně na stropu).
 * @param {Array} lo dojezd (mění se na místě)
 * @param {number} xMax strop dráhy (X max + zdvih nosu)
 * @param {Array} [removed] sem se přidají odříznuté úseky (celé, i ten rozdělený)
 * @returns {boolean} utnuto?
 */
export function capLeadOutRise(lo, xMax, removed) {
  if (!Array.isArray(lo) || !Number.isFinite(xMax)) return false;
  for (let k = 0; k < lo.length; k++) {
    const s = lo[k];
    const N = s.type === 'arc' ? 32 : 1;
    let prevT = 0, hit = null;
    for (let i = 1; i <= N; i++) {
      const t = i / N;
      if (segAt(s, t).x > xMax + TOL) { hit = [prevT, t]; break; }
      prevT = t;
    }
    if (!hit) continue;
    if (Array.isArray(removed)) removed.push(...lo.slice(k));
    if (segAt(s, 0).x > xMax + TOL) { lo.splice(k, lo.length - k); return true; }
    let [a, b] = hit;
    for (let it = 0; it < 40; it++) { const m = (a + b) / 2; if (segAt(s, m).x > xMax) b = m; else a = m; }
    const p = segAt(s, a);
    const cut = { ...s, x2: p.x, z2: p.z };
    if (p.a !== undefined) cut.endAngle = p.a;
    lo.splice(k, lo.length - k);
    if (Math.hypot(cut.x2 - cut.x1, cut.z2 - cut.z1) > 1e-3) lo.push(cut);
    return true;
  }
  return false;
}

/**
 * Pás za vršky nad stropem, který utnutý dojezd dřív vybíral: část odříznutého
 * konce ZA jeho nejvyšším bodem, pokud znovu klesne pod strop (dojezd přejel
 * límec nad X max a sjel za ním do materiálu — úsek 5 odlitku, nůž DJ:
 * Z−0,3…−9,2). Bez přejetí nad X max se tam destička nedostane.
 */
function behindCrestZone(tail, xMax) {
  const pts = [];
  for (const s of tail) for (let i = 0; i <= (s.type === 'arc' ? 16 : 1); i++) pts.push(segAt(s, i / (s.type === 'arc' ? 16 : 1)));
  if (pts.length < 2) return null;
  let iTop = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].x > pts[iTop].x) iTop = i;
  const after = pts.slice(iTop);
  if (!after.some(q => q.x < xMax - 0.05)) return null;
  const zs = after.map(q => q.z);
  return { zLo: Math.min(...zs), zHi: Math.max(...zs) };
}

/**
 * Utne dojezdy všech podélných průchodů na stropu 📐 X max (viz capLeadOutRise).
 * Pás, který utnutý dojezd vybíral za límcem nad stropem, se nahlásí zónou.
 */
export function capLeadOutsAtXMax(passes, machiningRangeX, noseLift = 0, foundErrors = null) {
  const xHi = machiningRangeX && machiningRangeX.xHi;
  if (!Number.isFinite(xHi) || !Array.isArray(passes)) return 0;
  const xMax = xHi + noseLift;
  let n = 0;
  const zones = [];
  for (const p of passes) {
    const tail = [];
    if (p && p.type === 'long' && Array.isArray(p.contourLeadOut) && capLeadOutRise(p.contourLeadOut, xMax, tail)) {
      n++;
      if (p.contourLeadOut.length === 0) delete p.contourLeadOut;
      const zone = behindCrestZone(tail, xMax);
      if (zone && zone.zHi - zone.zLo > 0.05) zones.push(zone);
    }
  }
  // Přejezd přes hrb (`humpCrossing`, pocketHumpSplit.js), jehož nájezd se
  // zkrátil o kus, který měl projet teď utnutý dojezd, začíná v pásu za
  // vrškem — sjel by k němu kolmo materiálem (ap 1, úsek 5, DJ: `G1 X26.498`
  // 90°, tříska 2,66 mm). Pás zůstává (hlášení výš), přejezd se nevydá.
  for (let i = passes.length - 1; i >= 0 && zones.length; i--) {
    const p = passes[i], g = p && p.humpCrossing && Array.isArray(p.contourLeadIn) ? p.contourLeadIn[0] : null;
    if (g && g.x1 < xMax - 0.05 && zones.some(z => g.z1 >= z.zLo - 0.05 && g.z1 <= z.zHi + 0.05)) passes.splice(i, 1);
  }
  if (zones.length && Array.isArray(foundErrors)) {
    foundErrors.push({
      type: 'warning', zones,
      msg: `📐 X max (pravidlo 12): dojezd se zastavil na X max — za vrškem nad X max zůstane materiál, kam se destička bez přejetí nad X max nedostane. Dobere ho sousední úsek.`,
    });
  }
  return n;
}
