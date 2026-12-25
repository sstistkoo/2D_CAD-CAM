// ╔══════════════════════════════════════════════════════════════╗
// ║  OSIŘELÝ KROK ZANOŘOVACÍHO ŘETĚZU → SAMOSTATNÝ VJEZD          ║
// ╚══════════════════════════════════════════════════════════════╝
//
// PROBLÉM (nález uživatele 17. 9. 2026): `N850 G1 X40.545 Z196.820 F0.25
// ; Zanoření 45.0°` sjede POSUVEM o 21 mm hloubky naráz a odebere při tom
// 269 mm² — tedy osminásobek Hloubky záběru (ap 2,5) v jediné třísce.
// *„Tady mně to zanořuje naráz a sjede celé zanoření po pár vrstvách naráz,
// taky chybí dodržení ap."*
//
// PROČ K TOMU DOJDE. Průchod označený `pocketReposition` NENÍ samostatný
// nájezd — je to POKRAČOVÁNÍ zanořovacího řetězu. Emise ho proto vydá jako
// přesun na `rampFeedFrom` v aktuální hloubce, protože předpokládá, že tam
// nástroj po předchozím kroku téhož řetězu STOJÍ. Když předchůdce v poli
// `passes` není, je ten předpoklad lež: přesun vede plným materiálem a
// `emitFeedToDepth` z něj udělá jednu dlouhou rampu.
//
// Řetěz se přitom staví SPRÁVNĚ — změřeno na dílu uživatele: osm kroků po
// 2,5 mm (55,545 → 53,045 → … → 40,545 → 38,984). Do výsledných `passes` se
// ale dostane jen ten poslední — ostatní cestou vypadnou (viz níž).
// Dokud se ta příčina nespraví, nesmí osiřelý krok aspoň LHÁT emisi.
//
// KDO ŘETĚZ ROZTRHNE: měřeno na dílu uživatele — ořez podle Z-LIMITŮ
// (čelisti/koník) v `calculatePipeline.js`. Ten vyhodí průchody mimo zónu
// (na tom dílu 7) a mezi nimi i kroky řetězu. Proto tenhle modul běží AŽ ZA
// ním; dřív v pipeline hlásí nula osiřelých, protože tam řetěz ještě celý je.
//
// CO TENHLE MODUL DĚLÁ — dvě větve podle toho, jestli kroku zbyl vlastní řez:
//   • `zStart ≈ zEnd` (jen nájezd, nic neobrábí) → krok se ZAHODÍ. Poslat
//     nástroj na hloubku kvůli nulovému řezu stálo na dílu uživatele 189 mm²
//     vnoření DRŽÁKU (náhradní obdélník) — změřeno, proto ta větev.
//   • jinak → přepíše se na SAMOSTATNÝ vjezd, týmž způsobem jako PRVNÍ krok
//     řetězu (`roughLong.js`, větev `first`): rampa začne na povrchu offsetové
//     čáry polotovaru, nejvýš však o JEDNU Hloubku záběru výš.
//
// Hlídá to `tests/cam-ramp-chain` — týž invariant („`pocketReposition` má
// předchůdce"), jen se teď dá splnit i zahozením/přepsáním kroku.

/** Tolerance, se kterou se kotva řetězu porovnává s předchůdcem (mm). */
const LINK_TOL = 0.01;
/** Pod tímhle už krok nic neobrábí (mm). */
const CUT_EPS = 0.05;

/**
 * Sedí krok `p` na konci předchozího kroku téhož řetězu?
 * Kotva `rampFeedFrom` se kopíruje z (x, zStart) předchůdce, takže se
 * porovnává přesně — tolerance je jen na zaokrouhlení.
 */
function linkedToPrev(p, prev, isParting) {
  if (!prev || !p.rampFeedFrom) return false;
  if (Math.abs(prev.x - p.rampFeedFrom.x) > LINK_TOL) return false;
  // Upichovák řetězí jinak: přesun jde v úrovni předchozího dna rovnou na
  // NOVÉ zápichové Z (viz `roughingStrategies.js`, větev `isParting`).
  if (isParting && Math.abs(p.zStart - p.rampFeedFrom.z) <= LINK_TOL) return true;
  return Math.abs(prev.zStart - p.rampFeedFrom.z) <= LINK_TOL;
}

/**
 * Přepíše osiřelé kroky řetězu na samostatné vjezdy s rampou nejvýš `step`.
 *
 * @param {Array} passes    průchody (mění se na místě)
 * @param {object} o
 * @param {number} o.step             Hloubka záběru (ap)
 * @param {number} o.plungeTan        tangens úhlu zanoření
 * @param {(z:number)=>number|null} o.surfaceXAtZ  povrch offsetové čáry polotovaru
 * @param {boolean} [o.isParting]     upichovák řetězí jinak
 * @returns {number} kolik kroků se přepsalo
 */
export function relinkOrphanChainSteps(passes, { step, plungeTan, surfaceXAtZ, isParting = false }) {
  if (!Array.isArray(passes) || !(step > 0) || !(plungeTan > 1e-9)) return 0;
  let fixed = 0;
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (!p || !p.pocketReposition || !p.rampFeedFrom) continue;
    if (linkedToPrev(p, passes[i - 1], isParting)) continue;
    // OSIŘELÝ BEZ VLASTNÍHO ŘEZU → PRYČ. Krok řetězu, kterému zbyl jen
    // nájezd (`zStart ≈ zEnd`), po ztrátě předchůdců nic neobrábí — existuje
    // jen proto, aby se po rampě navázalo. Přepsat ho na samostatný vjezd
    // znamená poslat nástroj na hloubku kvůli nulovému řezu, a na dílu
    // uživatele to změřeně stálo 189 mm² vnoření DRŽÁKU (náhradní obdélník).
    // Zahodit ho je levnější i bezpečnější; materiál pod ním dobere sousední
    // vrstva nebo jiná operace.
    if (Math.abs(p.zStart - p.zEnd) < CUT_EPS) {
      passes.splice(i, 1);
      i--; fixed++;
      continue;
    }
    // OSIŘELÝ SE ŘEZEM. Ze samostatného vjezdu smí rampa začít nejvýš o `step` výš —
    // nad tím materiál sebrala předchozí vrstva, takže by rampa jela dávno
    // vyčištěným prostorem (týž strop jako u prvního kroku řetězu).
    const surf = surfaceXAtZ ? surfaceXAtZ(p.zStart) : null;
    const x0 = (surf !== null && surf > p.x + 0.05)
      ? Math.min(surf, p.x + step)
      : p.x;
    p.ramp = (x0 > p.x + 0.05)
      ? { x0, z0: p.zStart + (x0 - p.x) / plungeTan }
      : { x0: p.x, z0: p.zStart };
    delete p.pocketReposition;
    delete p.rampFeedFrom;
    fixed++;
  }
  return fixed;
}

/**
 * Rozpojí ZKRÁCENÝ MEZIKROK, kterému zmizel partner.
 *
 * Uzavírací krok řetězu (`roughLong.js`, „JEDNO ap = JEDEN PRŮCHOD") se
 * zkrátí na `emitZEnd` a nechá nástroj stát (`noRetract`), protože hned za
 * ním jede hlubší průchod, který z toho místa rovnou pokračuje rampou
 * (`emitChainFrom`). Obě značky jsou slib emisi o SOUSEDOVI v poli — a pole
 * se potom ještě čistí a přeskládává, stejně jako u `pocketReposition` výš.
 *
 * Nález 30. 9. 2026 (`part-21-zleva-insert-shadow`): hlubší průchod X 8,94 za
 * čelem dílu cestou vypadl, uzavírací krok X 10,312 zůstal useknutý na
 * Z 345,599 a za jeho koncem stálo 1,44 mm materiálu téže vrstvy
 * (pravidlo 4). Bez partnera je uzavírací krok obyčejná vrstva a má dojet
 * na svůj konec. Obráceně: `emitChainFrom` bez zkráceného předchůdce by
 * vjel z místa, kde nástroj nestojí — taky pryč.
 *
 * @param {Array} passes průchody (mění se na místě)
 * @returns {number} kolik vazeb se rozpojilo
 */
export function unpairOrphanChainSplits(passes) {
  if (!Array.isArray(passes)) return 0;
  let fixed = 0;
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (!p) continue;
    const next = passes[i + 1], prev = passes[i - 1];
    if (Number.isFinite(p.emitZEnd) && !(next && next.emitChainFrom)) {
      delete p.emitZEnd;
      delete p.noRetract;
      fixed++;
    }
    if (p.emitChainFrom && !(prev && Number.isFinite(prev.emitZEnd))) {
      delete p.emitChainFrom;
      fixed++;
    }
  }
  return fixed;
}

/**
 * Leží bod (x0, z0) pod rampou některého dřívějšího průchodu, aniž by tam
 * jiný dojel tělem na x0 nebo hloub? Kudy nejel nikdo, tam vyčištěno není
 * (ap 1, úsek 6 TG: začátek 0,03 mm před rampou vrstvy nad ním, 90°).
 */
function rampAboveStart(passes, i, x0, z0) {
  let low = Infinity;
  for (let k = 0; k < i; k++) {
    const q = passes[k];
    if (!q || q.type !== 'long' || !Number.isFinite(q.x)) continue;
    if (z0 >= Math.min(q.zStart, q.zEnd) && z0 <= Math.max(q.zStart, q.zEnd)) low = Math.min(low, q.x);
    const r = q.ramp;
    if (r && Number.isFinite(r.x0) && Number.isFinite(r.z0) && Math.abs(r.z0 - q.zStart) > 1e-6
        && z0 >= Math.min(r.z0, q.zStart) && z0 <= Math.max(r.z0, q.zStart)) {
      low = Math.min(low, q.x + (r.x0 - q.x) * (z0 - q.zStart) / (r.z0 - q.zStart));
    }
  }
  return low > x0 + 0.05;
}

/**
 * Zkrátí RAMPU, která vede vyčištěným prostorem.
 *
 * Nález uživatele 17. 9. 2026: `N1670 G1 X60.471 Z215.239 ; Rampa 45.0°`
 * začíná na `x0` = 75,464, tedy 15 mm nad hloubkou průchodu, a **neodebere
 * nic** (změřeno 0,00 mm²) — materiál tam vzaly mělčí vrstvy. Je to 21 mm
 * posuvu vzduchem a v náhledu z toho vznikne dlouhá čára nad skutečným
 * zanořením. *„Odstraň tu čáru zanořování, co je nad tím zanořováním."*
 *
 * Kotva rampy leží na povrchu polotovaru (tam, kde se nos dotkne), což je
 * správně pro PRVNÍ vrstvu. U hlubší vrstvy je ale prostor nad ní už
 * vyhrubovaný, takže rampa smí začít nejvýš o `step` (ap) nad vlastní
 * hloubkou — týž strop, jaký má první krok zanořovacího řetězu
 * (`roughLong.js`, větev `first`).
 *
 * BEZPEČNOSTNÍ PODMÍNKA: zkrátit se smí JEN tam, kde je nad rampou opravdu
 * vyčištěno — tedy když nějaký DŘÍVĚJŠÍ průchod přes týž Z-rozsah šel až
 * na `x + step` nebo hloub. Bez toho by se rampa zkrátila i u vrstvy, která
 * do plného materiálu teprve vjíždí, a nos by tam zapíchl kolmo.
 *
 * @param {Array} passes průchody (mění se na místě)
 * @param {object} o
 * @param {number} o.step      Hloubka záběru (ap)
 * @param {number} o.plungeTan tangens úhlu zanoření
 * @returns {number} kolik ramp se zkrátilo
 */
export function capRampsThroughAir(passes, { step, plungeTan }) {
  if (!Array.isArray(passes) || !(step > 0) || !(plungeTan > 1e-9)) return 0;
  let fixed = 0;
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (!p || p.type !== 'long' || !p.ramp) continue;
    if (!(p.ramp.x0 - p.x > step + 0.05)) continue;
    const zLo = Math.min(p.zStart, p.ramp.z0), zHi = Math.max(p.zStart, p.ramp.z0);
    // Kam až se nad rampou UŽ obrobilo (nejmenší hloubka dřívějšího průchodu
    // přes týž Z-rozsah).
    let cut = Infinity;
    for (let k = 0; k < i; k++) {
      const q = passes[k];
      if (!q || q.type !== 'long' || q.x === undefined) continue;
      const qLo = Math.min(q.zStart, q.zEnd), qHi = Math.max(q.zStart, q.zEnd);
      if (Math.min(qHi, zHi) - Math.max(qLo, zLo) <= 0.5) continue;   // neleží nad sebou
      if (q.x < cut) cut = q.x;
    }
    const x0 = Math.max(p.x + step, cut);
    if (!(x0 < p.ramp.x0 - 0.05)) continue;    // není co zkracovat
    // Nad novým začátkem vedla mělčí vrstva jen svou RAMPOU, a ta je tu výš
    // (25. 12. 2026, pravidlo 6; ap 1,5 + přídavek 0,2, úsek 5 SB: rampa z X 17,95
    // zkrácená na 17,44 u Z 81,6, kde rampa vrstvy X 17,066 vede v X 17,79 →
    // `G1 X17.440` 90°, 0,35 mm do zbytku). Rampa se nechá od povrchu.
    if (rampAboveStart(passes, i, x0, p.zStart + (x0 - p.x) / plungeTan * (p.ramp.z0 < p.zStart ? -1 : 1))) continue;
    p.ramp = { x0, z0: p.zStart + (x0 - p.x) / plungeTan };
    fixed++;
  }
  return fixed;
}
