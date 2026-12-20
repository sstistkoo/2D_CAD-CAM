// ╔═════════════════════════════════════════════════╗
// ║  Kde smí ZAČÍT a kam smí DOJET zanořovací rampa               ║
// ╚═════════════════════════════════════════════════╝
// Vyňato z `ops/roughLong.js` (rozdělení generátoru, plán §3.A) BEZE ZMĚNY
// CHOVÁNÍ — otisk G-kódu 26 fixtures zůstal bajt po bajtu stejný.
//
// Pět dotazů kolem KOTVY zanoření:
//   • `holderEntryCapZ`    — nejpravější Z, kde se rampa vejde a držák taky,
//   • `holderEntryReachZ`  — kam až se kotva smí posunout ZA hranici úseku,
//   • `stockEntryRamp`     — kotva zvednutá po přímce zanoření na plánovací
//                            obrys (vjezd začíná na tečkované hranici),
//   • `findRampOutTarget`  — zrcadlo: kam rampa DOJEDE, než opustí siluetu,
//   • `findSteepCorner`    — roh, kde sklon obrysu dosáhne úhlu zanoření.
//
// `blockedAt` přichází z `runScan.js`, který se staví DŘÍV (závisí jen na
// offsetu kontury a siluetě polotovaru). Pořadí továren v generátoru proto
// není libovolné: runScan → depthTabs → residualGuard → holderFit →
// entryRamp → intervalScan.

import { pointInLoop } from '../../../../geom/geomCore.js';

/**
 * @param T                  výškové tabulky z `makeDepthTabs()`
 * @param holderFitsAt       test „vejde se držák?" z `makeHolderFit()`
 * @param stockLoopOffsetL   vůlí-posunutá silueta polotovaru (v rozsahu 📐)
 * @param stockLoopOffsetFullL táž silueta BEZ ořezu rozsahem (materiál za hranicí úseku)
 * @param plungeDirL         směr přímky zanoření + krok skenu
 * @param effPlungeTanL      tangenta efektivního úhlu zanoření
 * @param rangeZLoL          dolní mez rozsahu obrábění 📐
 * @param offsetXAt          hloubka offsetu kontury na Z
 * @param blockedAt          (x, z) => je tam překážka? — viz hlavička
 * @param noseLiftX          zvednutí programovaného bodu nad řezaný povrch
 *                           (`cam/inserts/*`; R u kulaté, 0 u ostatních)
 * @param noseR              rádius nosu (`cornerR`) — kotva rampy se měří
 *                           SPODKEM nosu, ne programovaným bodem (střed)
 * @param step               Hloubka (ap) — rampa z kotvy nesmí vzít víc
 */
export function makeEntryRamp({
  T, holderFitsAt, stockLoopOffsetL, stockLoopOffsetFullL = stockLoopOffsetL, plungeDirL, effPlungeTanL, rangeZLoL,
  offsetXAt, blockedAt, noseLiftX = 0, noseR = 0, step = Infinity,
}) {
  const { DZ_CAP, capTab, stockTopTab } = T;
  const holderEntryCapZ = (X, zHi, zFloor, loose = false) => {
    if (!capTab || zHi - zFloor < 0.1) return -Infinity;
    // Záloha = kotva podle PŮVODNÍCH podmínek (bez a2). Když kotva do jedné
    // vrstvy neexistuje, platí dál ona: rampa z ní se v odložených zanořeních
    // mění na částečný krok řetězu (part-15: X 11,23 a 15,70 by jinak zmizely).
    // `loose` = rovnou ji (volající ji zkusí, když na přísné nejde řezat).
    let fallback = -Infinity;
    for (let z = zHi; z > zFloor; z -= DZ_CAP) {
      const top = stockTopTab(z);
      if (top === null || top <= X + 0.05) continue;              // vzduch / už pod hloubkou
      // KULATÁ: KOTVA SE SJÍŽDÍ SVISLE CELOU KRUŽNICÍ NOSU (26. 9. 2026).
      // Kotva leží spodkem nosu na povrchu, jenže nos je kružnice R: vedle
      // kotvy stojí-li materiál výš (stěna zbytku po předchozím úseku), sjezd
      // k ní ho zadní stranou destičky škrábne. Nález uživatele 26. 9. 2026
      // („✂ Po úsecích", úsek 2, R 10): `G0 Z186.835` + `G1 X27.795` —
      // kružnice sahala na Z 196,8 do stěny X ≈ 29,2 po úseku 1. Kotva se
      // proto posune doleva, dokud není celá kružnice nad zbytkem.
      if (noseLiftX > 0 && !circleClearOfResid({ x: top + noseLiftX, z })) continue;
      if (fallback === -Infinity && z - (top - X) / effPlungeTanL > zFloor + 0.05
          && holderFitsAt(z, top)) { fallback = z; if (loose) return z; }
      if (loose) continue;
      // Rampa začíná na ZBÝVAJÍCÍM materiálu — kde mělčí vrstva už ubrala,
      // je kratší (viz a2 níž; bez toho se hlubší vrstvy téhož úseku
      // ptaly na rampu z neobrobeného povrchu a vypadly).
      // Zbytek se zjišťuje jen tam, kde syrová offsetová čára podmínku
      // nesplní — `residTopSafe` synchronizuje model podlahy (`syncCutFloor`)
      // a volaný na každém vzorku měnil pořadí synchronizace (part-15:
      // zmizel dobírací krok X 11,23).
      const rawRampOk = z - (top - X) / effPlungeTanL > zFloor + 0.05;
      const rawLayerOk = top + noseLiftX - X <= step + 0.05;
      const mat = rawRampOk && rawLayerOk ? top : residTopSafe(z);
      const rampTop = mat !== null && mat > X + 0.05 ? mat : top;
      if (z - (rampTop - X) / effPlungeTanL <= zFloor + 0.05) continue;   // (a) rampa se nevejde
      // (a2) rampa by vzala víc než JEDNU vrstvu (pravidlo 3, měří se
      // materiálem) — takovou kotvu stejně zamítne `emitOpenInterval`
      // a hloubka by vypadla celá. Nález uživatele 25. 9. 2026 (zleva,
      // „✂ Po úsecích", úsek 4): po úseku 3 zbyla u meze šikmina jen do
      // X 42,8 (místo 64,5), držák se na ni vešel, kotva sedla na mez
      // X 40,3 nad vrstvou X 22,8 a čtyři horní vrstvy zmizely — ručně
      // zadaný rozsah nad původním polotovarem jel 6 vrstev.
      // Měří se ZBÝVAJÍCÍ materiál (`residTopSafe`): kde mělčí vrstva už
      // ubrala, je nad touto vrstvou jen jedna vrstva, i když offsetová čára
      // polotovaru leží o kousek výš (tamtéž: X 22,95 nad vrstvami 22,78
      // a 20,28 → 2,67 mm, ale po vrstvě 22,78 zbývá 2,5).
      if (mat !== null && mat + noseLiftX - X > step + 0.05) continue;
      // (b) vejde se DRŽÁK — a to V HLOUBCE, na kterou rampa dosedne.
      // Rampa se tu ZÁMĚRNĚ nepočítá jako vlastní řez (na rozdíl od kapsy):
      // vykope si jen svou čáru, kdežto držák je v ose Z 20 mm široký, takže
      // odečíst mu celý pás je moc velkorysé — zkoušeno a zamítnuto, pustilo
      // to kotvy, na kterých holder-region-roughing, part-15-finish-zprava
      // a range-end-leadout vyrobily 4–6 nových kolizí (až 87,9 mm²).
      if (holderFitsAt(z, top)) return z;                          // (b) držák se vejde
    }
    return fallback;
  };
  // Protipól `holderEntryCapZ`: kam až se kotva zanoření smí posunout ZA
  // hranici úseku, aby sebrala co nejvíc materiálu.
  //
  // Hranice úseku leží ve STŘEDU dna údolí, takže kotva na ní vjíždí
  // doprostřed volného prostoru a půlka údolí zůstane stát — opakovaný nález
  // uživatele („bere to od prostředka"). Posunout SAMOTNOU HRANICI se dvakrát
  // nepovedlo (viz „ZBÝVÁ — hranice úseku" v docs/geometry-libs-migration.md):
  // hranice určuje, komu materiál PATŘÍ, a její posun rozbíjel pokrytí jinde.
  // Tohle vlastnictví nemění — posouvá jen KOTVU RAMPY. Je to bezpečné, protože
  // úseky jdou po řadě odshora: materiál za hranicí (větší z) UŽ JE OBROBENÝ,
  // takže rampa tudy jede vzduchem a do vrstvy vjede od kraje údolí místo
  // z jeho středu.
  const holderEntryReachZ = (X, zFrom, zCeil, zFloor) => {
    if (!capTab || !(zCeil > zFrom)) return zFrom;
    let best = zFrom;
    for (let z = zFrom + DZ_CAP; z <= zCeil + 1e-9; z += DZ_CAP) {
      const top = stockTopTab(z);
      if (top === null || top <= X + 0.05) break;      // vzduch / pod hloubkou → dál nemá smysl
      if (z - (top - X) / effPlungeTanL <= zFloor + 0.05) break;   // rampa by se nevešla
      if (!holderFitsAt(z, top)) break;                // dál už na držák není místo
      best = z;
    }
    return best;
  };

  // Rampa od hranice polotovaru: když vstup průchodu leží v KŮŘE odlitku,
  // kotva se zvedne po přímce zanoření až NA PLÁNOVACÍ OBRYS (vůlí-posunutou
  // siluetu) — posuv začíná na tečkované hranici a kůra se řeže pod úhlem
  // zanoření (žádný kolmý sjezd doprostřed kůry). Null = vstup je ve vzduchu.
  //
  // Testuje se přímo proti OFFSETOVÉ smyčce, žádné ruční přičtení vůle na
  // konci nalezené přímky: to na diagonále není totéž co posun KOLMO
  // k hranici (přesně stejná oprava jako u zrcadlového findRampOutTarget
  // níž). Konec se dopřesní půlením, ať kotva sedne PŘESNĚ na čáru, ne
  // o krok skenu (0,5 mm) dál.
  //
  // ── KOTVA PATŘÍ NA POVRCH ZBYTKU, NE NA SYROVÝ ODLITEK (1. 9. 2026) ─────
  // Silueta odlitku neví nic o POŘADÍ: nad vrstvou, kterou právě plánujeme,
  // je po mělčích průchodech vzduch, ale `stockLoopOffsetL` tam pořád hlásí
  // plný materiál. Kotva se proto šplhala až na povrch surového odlitku a
  // rampa odtud vyšla desítky mm dlouhá — celá vzduchem, pracovním posuvem.
  // Reálný nález uživatele 1. 9. 2026: `N450 G1 X49.545 Z214.472 ; Rampa
  // 15.0°` začínal na Z 258,4 (44 mm), `N2860 G1 X31.545 Z−1.009` na Z 19,1
  // (20 mm) — „rampy jedou odzhora, což je blbost".
  //
  // `residTopSafe` = povrch ZBÝVAJÍCÍHO materiálu: nižší z offsetové čáry
  // polotovaru a už vyříznuté podlahy (`cutFloorTab`, tentýž líný prefix
  // `passes`, jaký používá hlídání držáku). Ze dvou sousedních vzorků se bere
  // VYŠŠÍ hodnota podlahy — kotva tak radši vyjede o kus výš, než aby sedla
  // POD povrch, kam pak nesmí rychloposuv (opačné zaokrouhlení než
  // `residTopAt` v holderFit.js, kde je bezpečná strana ta druhá).
  const residTopSafe = (z) => {
    const t = stockTopTab(z);
    if (t === null) return null;
    if (!T.activeFloorTab) T.syncCutFloor();
    const tab = T.activeFloorTab || T.cutFloorTab;
    if (!tab) return t;
    const fi = (z - T.capZ0) / DZ_CAP;
    let cut = -Infinity;
    for (const i of [Math.floor(fi), Math.floor(fi) + 1]) {
      if (i < 0 || i >= tab.length) continue;
      if (tab[i] > cut) cut = tab[i];
    }
    // PODLAHA JE DRÁHA, POVRCH JE O `noseLiftX` NÍŽ (18. 9. 2026).
    // `cutFloorTab` si zapisuje `p.x`, tedy STŘED NOSU. U kulaté destičky
    // ale průchod vykope až na `p.x − R` (nos je koule R), takže model
    // hlásil o celé R víc stojícího materiálu, než tam je. Důsledek:
    // `atResidTop` řeklo „vstup je pod povrchem, je čím rampovat" i tam, kde
    // je dávno vzduch, `stockEntryRamp` vydal rampu dlouhou 0,24 mm a sjezd
    // k jejímu začátku se emitoval RADIÁLNĚ — na dílu uživatele z toho bylo
    // sedm 90° sjezdů po ~2 mm místo nájezdu po kontuře.
    // Šesté místo téhož rozporu, viz docs/cam-pravidla-drah.md §4.2a
    // a [[project_cam-tool-centre-vs-surface]]. Ostatní tvary mají
    // `noseLiftX = 0`, takže se jich to nedotkne.
    return cut === -Infinity ? t : Math.min(t, cut - noseLiftX);
  };
  const atResidTop = (q) => {
    const top = residTopSafe(q.z);
    return top !== null && q.x >= top - 0.02;
  };
  // ZAČÁTEK RAMPY POD DNEM MĚLČÍ VRSTVY (polygon, 20. 12. 2026, pravidlo 6).
  // Polygon porovnává STŘED nosu s povrchem (`noseLiftX = 0`). Kde ale mělčí
  // vrstva odlitek opravdu řezala, je povrch zbytku spodek JEJÍHO nosu
  // (podlaha − R): rampa „od povrchu odlitku" začínající pod tou podlahou
  // sjela svisle spodkem nosu do toho, co vrstva nechala (průchod nožů
  // ap 2,5, u8 VJ R0,8: `G1 X16.925` 0,31 mm pod podlahou 17,239, kontrola
  // 90°). Rampa pak pokračuje nahoru, až střed dojde na tu podlahu.
  const underCutFloor = (q) => {
    if (noseLiftX > 0 || !(noseR > 0)) return false;
    const t = stockTopTab(q.z);
    const tab = T.activeFloorTab || T.cutFloorTab;
    if (t === null || !tab) return false;
    const fi = (q.z - T.capZ0) / DZ_CAP;
    let cut = -Infinity;
    for (const i of [Math.floor(fi), Math.floor(fi) + 1]) {
      if (i >= 0 && i < tab.length && tab[i] > cut) cut = tab[i];
    }
    return cut > q.x + 0.02 && cut - noseR < t;
  };
  // KOTVU URČUJE SPODEK NOSU, NE STŘED (uživatel 25. 9. 2026): offsetová čára
  // polotovaru JE začátek polotovaru a rampa má začít tam, kde se jí spodek
  // rádiusu dotkne. Programovaný bod je střed nosu — měřený přímo proti čáře
  // sjel svisle o celé R do pásma polotovaru (`N2340 G1 X17.794` s R1, čára
  // na X17,743, spodek nosu 16,794) a teprve pak začala rampa.
  const inStockBand = (p) => pointInLoop({ x: p.x - noseR, z: p.z }, stockLoopOffsetL) !== 'outside';
  // ── KULATÁ: ZAČÁTEK RAMPY MĚŘENÝ CELOU KRUŽNICÍ NOSU (26. 9. 2026) ──────
  // `atResidTop` porovnává programovaný bod (STŘED nosu) s POVRCHEM zbytku.
  // U kulaté destičky tak „vstup je nad zbytkem" vyjde, i když spodek nosu
  // leží až o R pod povrchem — rampa se nevydá a kapsa bez nájezdu po kontuře
  // se zahodí (drážka úseku 2 dílu uživatele 26. 9. 2026: vrstvy 26,9…19,4
  // v Z 148…195 vynechané). Globálně to přepnout nejde — změřeno: ostatní
  // vjezdy by se začaly sjíždět svisle bokem nosu do materiálu (P6).
  // Proto volitelně (`noseAware`): vjezd v materiálu = spodek nosu pod
  // zbytkem, a rampa začíná až tam, kde je CELÁ kružnice nosu nad zbytkem
  // — svislý sjezd k ní pak jede vzduchem i bokem nosu.
  const circleClearOfResid = (q) => {
    const R = noseLiftX;
    for (let z = q.z - R; z <= q.z + R + 1e-9; z += DZ_CAP) {
      const top = residTopSafe(z);
      if (top !== null && top > q.x - Math.sqrt(Math.max(R * R - (z - q.z) ** 2, 0)) + 0.02) return false;
    }
    return true;
  };
  const stockEntryRamp = (X, zEntry, opts = null) => {
    if (!stockLoopOffsetL) return null;
    const noseAware = !!(opts && opts.noseAware) && noseLiftX > 0;
    if (pointInLoop({ x: X - noseR + 0.05, z: zEntry - 0.05 }, stockLoopOffsetL) !== 'inside') return null;
    // Vstup leží NAD zbytkem (mělčí vrstvy ho odebraly) → žádná kůra k
    // prorampování není; volající si najede po kontuře jako jindy.
    if (atResidTop({ x: X + 0.05 - (noseAware ? noseLiftX : 0), z: zEntry - 0.05 })) return null;
    // `noseAware` končí JEN na volné kružnici: spodek nosu nad povrchem
    // nestačí — u stěny zbytku (napravo od začátku rampy) by k němu svislý
    // sjezd škrábl zadní stranou destičky (úsek 2 „✂ Po úsecích" uživatele
    // 26. 9. 2026: `G1 X27.795` na Z 186,835, kružnice do stěny na Z 196,2).
    // Když se kružnice po přímce zanoření neuvolní, rampa odsud neexistuje
    // a volající (`noseEntryRamp`) zkusí vjezd dál vlevo.
    const done = noseAware
      ? (q) => circleClearOfResid(q)
      : (q) => !inStockBand(q) || (atResidTop(q) && !underCutFloor(q));
    const at = (t) => ({ x: X + t * plungeDirL.ux, z: zEntry + t * plungeDirL.uz });
    let t = 0;
    for (let i = 0; i < 300; i++) {
      const tPrev = t;
      t += plungeDirL.step;
      const p = at(t);
      // HRANICÍ JE I HOTOVNÍ KONTURA (stejně jako u findRampOutTarget níž):
      // stoupá-li přímka zanoření do materiálu, který po hrubování ZŮSTÁVÁ
      // (boss mezi vstupem a povrchem), vedla by rampa skrz díl. Dřív se
      // testovala jen silueta polotovaru — u kapsy za bossem to dalo rampu
      // zajíždějící 15 mm pod konturu (pocket-wall-at-plunge-angle).
      // Taková rampa neexistuje: null, ať volající zvolí jinou cestu.
      if (blockedAt(p.x, p.z)) return null;
      if (done(p)) {
        // KONEC SMYČKY ≠ KONEC MATERIÁLU (10. 12. 2026). `stockLoopOffsetL` je
        // ořezaná rozsahem 📐 — přímka zanoření z ní „vyjde“ na hranici úseku,
        // i když polotovar za hranicí pokračuje. Kotva by ležela v materiálu
        // a sjezd k ní by byl kolmý (odlitek uživatele, úsek zleva Z 95…118:
        // `G1 X15.266` 90°, 0,6 mm do polotovaru za hranicí). Rampa, která by
        // musela začít až za hranicí v materiálu, odporuje pravidlu 11 —
        // neexistuje; volající zkusí rampu z povrchu, řetěz, nebo vrstvu nahlásí.
        if (!atResidTop(p) && pointInLoop({ x: p.x - noseR, z: p.z }, stockLoopOffsetFullL) === 'inside') return null;
        let lo = tPrev, hi = t;
        for (let k = 0; k < 24; k++) {
          const m = (lo + hi) / 2;
          const q = at(m);
          if (done(q)) hi = m; else lo = m;
        }
        const q = at(hi);
        // `surfX` = výška MATERIÁLU na začátku rampy (střed nosu zmenšený
        // o kus nad offsetovou čarou, který jede vzduchem) — podle ní se
        // posuzuje „rampa nevezme víc než jednu vrstvu" (pravidlo 3).
        return { x0: q.x, z0: q.z, surfX: q.x - noseR + noseLiftX };
      }
    }
    return null;
  };
  // Zrcadlo stockEntryRamp: z rohu (kde sklon obrysu dosáhl úhlu zanoření,
  // viz findSteepCorner níže) se pokračuje DOLŮ/DOVNITŘ přímkou pod úhlem
  // zanoření, dokud neopustí VŮLÍ-POSUNUTOU siluetu odlitku (stockLoopOffsetL
  // — stejnou offsetovou čáru jako v náhledu/simulátoru, viz
  // planTopXAtZ v gcodeEmit.js). Používá se pro dojezd „bez
  // schodků" u strmé stěny, kde by sledování PŘESNÉHO obrysu
  // (traceOffsetPath) muselo kopírovat celou výšku stěny (reálný nález na
  // díle uživatele — stěna skoro svislá desítky mm, teprve při dně strmě
  // padá). Testuje se přímo proti OFFSETOVÉ siluetě (žádné ruční odečítání
  // vůle na konci) — dřívější verze počítala proti syrové siluetě a na
  // konci odečetla skalární vůli, což na diagonále není totéž co posun
  // KOLMO k hranici → systematicky minula offsetovou čáru.
  // HRANICÍ RAMPY JE I HOTOVNÍ KONTURA: dřív se testovala JEN silueta
  // polotovaru, takže na dílu, kde za údolím kontura zase stoupá, rampa
  // (a navazující dokončovací kroky) vedla přímkou SKRZ díl — reálný nález na
  // díle uživatele: zajezd až 18 mm pod offsetovou čáru hotovní kontury.
  // Latentní od zavedení dojezdu rampou; naplno se projeví, až když rampa může
  // přejet celé údolí (sloučené regiony). Konec se dopřesní půlením, ať rampa
  // dosedne PŘESNĚ na konturu, ne o krok skenu dřív.
  const findRampOutTarget = (cx, cz) => {
    if (!stockLoopOffsetL) return null;
    if (pointInLoop({ x: cx - 0.05, z: cz - 0.05 }, stockLoopOffsetL) !== 'inside') return null;
    const at = (t) => ({ x: cx - t * plungeDirL.ux, z: cz - t * plungeDirL.uz });
    // Konec rozsahu obrábění 📐 je stejná zeď jako kontura: rampa se na něm
    // zastaví (a dál pokračuje leda rovný úsek uvnitř rozsahu), místo aby ho
    // přejela.
    // Svíslý zápich (90°) se v Z nehne — na konec rozsahu nikdy nedojede.
    const tMax = plungeDirL.uz > 1e-9 ? (cz - rangeZLoL) / plungeDirL.uz : Infinity;
    // Z offsetové čáry musí vyjet celý PŘEDNÍ SPODNÍ oblouk nosu (od směru
    // jízdy po kolmici dolů), ne jen jeho střed — jinak nos u výjezdu do
    // prázdna nechá srpek po rádiusu (uživatel 31. 10. 2026, úsek 2 u S14:
    // `G1 X36.697 Z107.555 ; Rampa`, srpek 0,075 mm × 0,2 mm).
    const noseOut = (p) => {
      if (pointInLoop(p, stockLoopOffsetL) !== 'outside') return false;
      if (!(noseR > 0)) return true;
      for (let k = 0; k <= 6; k++) {
        const a = (k / 6) * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
        const q = { x: p.x + noseR * (-c * plungeDirL.ux - s * plungeDirL.uz), z: p.z + noseR * (-c * plungeDirL.uz + s * plungeDirL.ux) };
        if (pointInLoop(q, stockLoopOffsetL) === 'inside') return false;
      }
      return true;
    };
    let t = 0;
    for (let i = 0; i < 300; i++) {
      const tPrev = t;
      t += plungeDirL.step;
      if (t >= tMax) return tMax > 1e-6 ? at(tMax) : null;
      const p = at(t);
      if (blockedAt(p.x, p.z)) {
        let lo = tPrev, hi = t;
        for (let k = 0; k < 24; k++) {
          const m = (lo + hi) / 2;
          const q = at(m);
          if (blockedAt(q.x, q.z)) hi = m; else lo = m;
        }
        return lo > 1e-6 ? at(lo) : null;
      }
      if (noseOut(p)) {
        let lo = tPrev, hi = t;
        for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (noseOut(at(m))) hi = m; else lo = m; }
        return at(hi);
      }
    }
    return null;
  };
  // Bod, kde sklon OBRYSU (ne naivní sken po 0,05 mm — viz komentář u volání)
  // dosáhne úhlu zanoření a VYDRŽÍ (min. 1 mm), ne jen okrajový hrot na
  // vstupu (napojení currentX → offset kontury bývá krátký a strmý samo o
  // sobě — zaoblení/přechod).
  // Mez sklonu se porovnává s malou tolerancí, a to NENÍ kosmetika: stěna
  // vzniklá GEOMETRIÍ PLÁTKU (mezní čára „stínu" břitu, kterou vkládá
  // buildMachinableContour místo nedosažitelného oblouku) klesá PŘESNĚ pod
  // úhlem zanoření — u automatického úhlu je totiž effPlungeDeg = |Natočení|
  // plátku (getEffectivePlungeAngle), tedy TÝŽ úhel, pod kterým se mezní čára
  // konstruuje. Ostré porovnání (>=) na ní kvůli zaokrouhlení dopadalo o ~1e-5
  // relativně POD mez, takže se roh nenašel NIKDY a dojezd „bez schodků" sjel
  // celou stěnu jedním nekontrolovaným úsekem místo rampy ořízlé na Hloubku
  // (ap) — reálný nález na díle uživatele: zajezd 4,5 mm v X pod hloubku
  // vrstvy a záběr proti polotovaru přes ap. Tolerance 0,1 % tangenty ≈ 0,06°
  // při 15°, tj. fyzikálně nic, ale okrajový případ spolehlivě chytí.
  const steepTanTol = effPlungeTanL * 1e-3;
  const findSteepCorner = (zFrom, zStop) => {
    const h = 0.05, minRun = 20; // 20×0,05 = 1 mm trvalého sklonu
    let runLen = 0, runX = null, runZ = null;
    for (let z = zFrom; z > zStop + h; z -= h) {
      const xa = offsetXAt(z), xb = offsetXAt(z - h);
      if (xa === null || xb === null) { runLen = 0; continue; }
      if ((xa - xb) / h >= effPlungeTanL - steepTanTol) {
        if (runLen === 0) { runX = xa; runZ = z; }
        if (++runLen >= minRun) return { x: runX, z: runZ };
      } else {
        runLen = 0;
      }
    }
    return null;
  };

  // Vede přímka zanoření z kotvy na dosednutí VZDUCHEM (nad hotovní
  // konturou)? Vzorkuje se CELÁ úsečka včetně obou konců, protože rampa je
  // ŘEZNÝ pohyb: kde protne offset kontury, tam ukrojí hotový tvar.
  //
  // Proč to tu chybělo: `stockEntryRamp` i `findRampOutTarget` si přímku samy
  // KONSTRUUJÍ, a proto se cestou ptají `blockedAt`. Uzavírací krok řetězu
  // (`roughLong.js`) naproti tomu přímku jen DOPOČÍTÁ z kotvy a hloubky —
  // a ptal se leda na dosedací bod (`stepWindow`), nebo na nic (větev
  // s intervalem ze `scan`). Nález na díle uživatele 7. 9. 2026 (kulatá
  // destička R10): `N2250 G1 X29.635 Z46.401 ; Rampa 45.0°` vedla celou svou
  // délkou pod offsetem kontury (37,20 → 34,76 proti dráze 35,77 → 29,64)
  // a ukrojila 36,8 mm² hotového dílu. Kotva sama ležela 1,4 mm pod offsetem:
  // v tom místě je vnitřní rádius menší než nos destičky, takže se tam
  // nástroj nedostane vůbec — správná odpověď je průchod nevydat.
  const rampClearOfContour = (x0, z0, x1, z1) => {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (!(len > 1e-9)) return !blockedAt(x0, z0);
    const n = Math.max(2, Math.ceil(len / 0.2 - 1e-9));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      if (blockedAt(x0 + dx * t, z0 + dz * t)) return false;
    }
    return true;
  };

  return { holderEntryCapZ, holderEntryReachZ, stockEntryRamp, findRampOutTarget,
    findSteepCorner, rampClearOfContour };
}
