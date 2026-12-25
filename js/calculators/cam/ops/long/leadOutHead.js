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

import { startLeadOutAtDepth } from './segUtils.js';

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
 * SESTUPNÝ DOJEZD ZAČÍNAJÍCÍ POD VRSTVOU (25. 12. 2026, pravidlo 6). Vrstva na
 * dně osazení skončila o kousek ZA jeho hranou, dojezd po šikmé čáře pod
 * úhlem zanoření tam už leží níž a emise ho spojí s koncem vrstvy strměji
 * (odlitek, úsek 1 DN, ap 4: X 31,176 → čára od X 31,06, 63,9° místo 62,5°).
 * Vrstva proto skončí tam, kde čára protíná její hloubku — jen když čára
 * v prodloužení nejde pod offset dílu.
 * @param {any} pass vrstva s `contourLeadOut` (mění se na místě)
 * @param {(z:number)=>number|null} offsetXAt offset dílu
 */
export function alignDescendingHead(pass, offsetXAt) {
  const s = pass.contourLeadOut && pass.contourLeadOut[0];
  if (!s || s.type !== 'line' || typeof offsetXAt !== 'function') return;
  const dz = s.z2 - s.z1, drop = pass.x - s.x1;
  if (!(drop > TOL) || !(s.x1 - s.x2 > TOL) || Math.abs(dz) < 1e-6 || Math.abs(s.z1 - pass.zEnd) > TOL) return;
  const zNew = s.z1 - dz * drop / (s.x1 - s.x2);
  if ((pass.zStart - zNew) * (pass.zStart - pass.zEnd) <= 0) return;   // delší než vrstva
  // `offsetXAt` bere sousední svislici do 0,01 mm (schod offsetu) → o tolik na svahu výš.
  const tol = 0.01 + 0.011 * Math.abs((s.x1 - s.x2) / dz);
  for (let k = 0; k <= 8; k++) {
    const o = offsetXAt(s.z1 + (zNew - s.z1) * k / 8);
    if (o === null || o > s.x1 + drop * k / 8 + tol) return;
  }
  pass.zEnd = zNew;
  pass.contourLeadOut[0] = { ...s, x1: pass.x, z1: zNew };
}

/**
 * SESTUPNÝ DOJEZD POD DALŠÍ VRSTVU (25. 12. 2026, pravidlo 3). Vrstva vložená na
 * dno osazení je mělčí než ap, její dojezd ale sjel až pod hloubku další vrstvy
 * a pod vrstvou nad ní vzal víc než ap (odlitek, úsek 1 VJ, ap 2,5: vrstva
 * X31,676 mezi 33,045 a 30,545, dojezd na X30,376 — tříska 2,61 mm). Utne se na
 * hloubce další vrstvy, jen když tím místem hned jede ona a sjíždí tam po
 * kontuře shora.
 */
function capDescentAtNextLayer(passes, i, step) {
  const p = passes[i], q = passes[i + 1], lo = p.contourLeadOut;
  if (!(step > 0) || !lo || !lo.length || p.noRetract || !q || q.type !== 'long' || !(q.x < p.x - TOL)) return;
  const end = lo[lo.length - 1];
  if (!(end.x2 < q.x - TOL) || lo.some(s => s.x2 > s.x1 + 1e-6)) return;   // jen klesající
  const li = q.contourLeadIn && q.contourLeadIn[0];
  if (!li || li.x1 < p.x - TOL) return;
  const zs = [q.zEnd, q.zStart, li.z1];
  if (end.z2 < Math.min(...zs) || end.z2 > Math.max(...zs)) return;
  // Vrstva nad: nejhlubší dřívější, která tím místem projela.
  let above = Infinity;
  for (let k = 0; k < i; k++) {
    const u = passes[k];
    if (u && u.type === 'long' && end.z2 >= Math.min(u.zStart, u.zEnd) && end.z2 <= Math.max(u.zStart, u.zEnd)) above = Math.min(above, u.x);
  }
  if (!(above - end.x2 > step + TOL)) return;
  // Pozdější vrstva smí začínat rampou v kousku, který by se utnul (úsek 1 DN: X29,403).
  const startsHere = passes.slice(i + 2).some(u => u && u.type === 'long' && u.ramp
    && u.ramp.x0 < q.x - TOL && u.ramp.x0 > end.x2 - 0.3 && Math.abs(u.ramp.z0 - end.z2) < 0.5);
  if (!startsHere) capLeadOutDescent(lo, q.x);
}

/**
 * Hlavy dojezdů všech vrstev polygonu nad KONEČNÝM pořadím: sestupný začíná na
 * hloubce vrstvy (`alignDescendingHead`; úsek 1 VJ, ap 1,5 a 2: dojezd zapsaný
 * jinde než u poličky, 60° místo 52°) a stoupající od paty stěny pod vrstvou
 * se utne na její hloubce (úsek 6 VJ, ap 3: `G1 X8.244 Z203.909` 87°).
 */
export function alignLeadOutHeads(passes, from, offsetXAt, step) {
  for (let i = from; i < passes.length; i++) {
    const p = passes[i], lo = p && p.type === 'long' && p.contourLeadOut;
    if (!lo || !lo.length || Math.abs(p.zStart - p.zEnd) < 1e-6) continue;
    alignDescendingHead(p, offsetXAt);
    if (lo[0].x1 < p.x - TOL) p.contourLeadOut = startLeadOutAtDepth(p.contourLeadOut, p.x);
    capDescentAtNextLayer(passes, i, step);
  }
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

/**
 * Nájezd po kontuře, jehož oblouk ke konci klesá strměji než úhel zanoření:
 * od místa, kde na něj sklon dosáhne, pokračuje přímkou pod tímto úhlem na
 * hloubku `d` (odchyluje se od kontury ven, do dílu nejede). Klín pod ní
 * vezmou hlubší vrstvy nebo dokončení. null = není co narovnat.
 * @param {Array<any>} li nájezd
 * @param {number} d hloubka vrstvy
 * @param {number} plungeTan tan úhlu zanoření
 * @returns {{li: Array<any>, zStart: number}|null}
 */
export function flattenLeadIn(li, d, plungeTan) {
  const i = li.findIndex(s => arcTooSteep(s, plungeTan));
  if (i < 0) return null;
  const s = li[i], N = 64;
  let k = 0;
  for (let a = segAt(s, 0); k < N; k++) {
    const b = segAt(s, (k + 1) / N);
    if (a.x - b.x > plungeTan * Math.abs(b.z - a.z)) break;
    a = b;
  }
  const p = segAt(s, k / N), out = li.slice(0, i);
  if (k > 0) out.push({ ...s, x2: p.x, z2: p.z, ...(p.a !== undefined ? { endAngle: p.a } : {}) });
  if (!(p.x > d + 0.02)) return null;
  const zStart = p.z + Math.sign(s.z2 - s.z1) * (p.x - d) / plungeTan;
  out.push({ type: 'line', x1: p.x, z1: p.z, x2: d, z2: zStart });
  return { li: out, zStart };
}

/**
 * Klesá oblouk k ose někde strměji než úhel zanoření (+ 1°, tolerance kontroly
 * pravidla 6)? Tětiva nestačí: kulatá ap 5, úsek 2 — tětiva 40°, konec 56°.
 */
export const arcTooSteep = (s, plungeTan) => {
  if (s.type !== 'arc' || !(s.x1 - s.x2 > 0.05)) return false;
  const lim = Math.tan(Math.min(89, Math.atan(plungeTan) * 180 / Math.PI + 1) * Math.PI / 180);
  let a = segAt(s, 0);
  for (let k = 1; k <= 12; k++) {
    const b = segAt(s, k / 12);
    if (a.x - b.x > 0.02 && a.x - b.x > lim * Math.abs(b.z - a.z)) return true;
    a = b;
  }
  return false;
};
