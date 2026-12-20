// ╔════════════════════════════════════════════════════════╗
// ║  ČTYŘSTRANNÁ (POLYGON) DESTIČKA — pravidla pro generátor drah  ║
// ╚════════════════════════════════════════════════════════╝
//
// Řeže nosem (rádius R), ale má NAKLONĚNÝ BOK: při záporném natočení se
// čelní hrana zvedá od špičky, a tam, kam už nedosáhne, se čelní průchody
// musí zkrátit. Zadní hrany má uvolněné úlevem, takže se do kolizní obálky
// (na rozdíl od upichováku) NEZAPOČÍTÁVAJÍ — nakreslený klín úlev nemodeluje
// a složení celého těla by falešně ubíralo legitimní průchody.
export function polygonInsert(prms) {
  const R = Math.max(parseFloat(prms.toolRadius) || 0, 0);
  // Natočení: záporné = čelní hrana stoupá od špičky (odtud to hlídání).
  const tiltDeg = -(parseFloat(prms.toolAngle) || 0);
  // Úhel SPODNÍ (vedlejší) hrany destičky: podélně natočení PU, čelně
  // natočení + ε − 90, shora omezený úhlem hřbetu α. Auto úhel zanoření
  // i jeho STROP (pravidlo 6: polygon nesmí zanořovat strměji než spodní
  // hrana, ať je v nastavení cokoli — uživatel 25. 9. 2026: „ať se nastavuje
  // podle natočení PU, teda spodní strany plátku").
  const bottomEdgeDeg = (() => {
    const rot = parseFloat(prms.toolAngle) || 0;
    const tip = parseFloat(prms.toolTipAngle) || 90;
    const clearDeg = parseFloat(prms.toolClearanceAngle) || 0;
    const rawAngle = prms.roughingStrategy === 'face' ? Math.abs(rot + tip - 90) : Math.abs(rot);
    const a = clearDeg > 0 ? Math.min(rawAngle, clearDeg) : rawAngle;
    return Math.max(0.5, Math.min(89, a));
  })();
  return {
    shape: 'polygon',
    // Čelně: vypuklý roh offsetu obloukem kolem vrcholu kontury (ops/face/convexCorners.js).
    // Jen tvary s jedním nosem — upichovák má široké tělo se dvěma rohy.
    faceConvexCornerArc: true,
    cutsFullWidth: false,
    widthZ: 0,
    cornerR: R,
    flatSpanZ: 0,
    bodyZ: { lo: 0, hi: 0 },
    faceCoverZ: (rTip) => 2 * rTip,
    // `tiltDeg` se dřív vydával jako klíč, ale nikdo ho nečetl — jen tady
    // slouží k `tiltedFlank`. Odebráno 23. 9. 2026 (sada klíčů musí být
    // u všech plátků stejná, tests/cam-insert-isolation.test.js).
    // Má BOK A HŘBET, jejichž sklon se musí hlídat proti kontuře: hlídaní
    // uvnitř si pak samo řeší znaménko natočení (záporné = čelní hrana,
    // kladné = hrana hřbetu u pravých stěn kapes).
    hasFlankGeometry: true,
    tiltedFlank: tiltDeg > 0.01,
    // Obě mezní čáry: čelní hrana ('dojezd', natočení + vrchol) i spodní
    // ('zanoreni', natočení). Beze změny — tady je hlídání hotové.
    guideKinds: ['dojezd', 'zanoreni'],
    plungeGuide: false,
    // Mezní čára zanoření je u tohohle tvaru jen HRANICE, ne kontura
    // materiálu — dráhy jsou na to odladěné (viz round.js).
    plungeGuideCutsContour: false,
    // Offset na mezní čáru zanoření se nenapojuje — viz round.js.
    plungeGuideJoinsOffset: false,
    // Zvednutí programovaného bodu nad řezaný povrch (viz round.js): rádius
    // nosu je tu 0,4–1,2 mm, tedy pod rozlišením, na kterém jsou dráhy
    // těchto plátků odladěné. Ponecháno na 0, aby se hloubková
    // posloupnost nepohnula — posun celé mřížky je měřeně ztrátový
    // (viz komentář u `depths` v ops/roughLong.js).
    noseLiftX: 0,
    // Čelně: nájezd nad zbylý polotovar po stopách CELÉ destičky (ops/face/rapidStartLower.js).
    // Tělo natočeného polygonu (PDNNN 62,5°) bere pás další vrstvy už v předchozím průchodu.
    faceRapidOverRest: true,
    // Poslední kousek na hloubku (`Vůle X + R`) jde ŠIKMO pod úhlem zanoření,
    // ne radiálně — viz `emitFeedToDepth` v gcodeEmit.js.
    //
    // Do 10. 9. 2026 to měla zapnuté jen kulatá a u polygonu se sjíždělo
    // KOLMO. Není to detail: délka toho kousku je `Vůle X + R`, takže při
    // R 0,8 je to 1,80 mm a při R 1,3 už 2,30 mm — u nastaveného úhlu 10°
    // je 90° sjezd hrubé porušení. Nález uživatele 10. 9. 2026 na jeho dílu
    // (`N2550 G1 X49.525`, `N2390 G1 X17.045`, …).
    //
    // ZMĚŘENO na obou jeho souborech (polygon, ap 2,5, úhel 10°):
    //   R 0,8: řezy strmější než 10° 8 → 4, svislé 7 → 3
    //   R 1,3: řezy strmější než 10° 9 → 5, svislé 9 → 5
    // Úběr, největší tříska, třísky nad ap, duplicity i kolize (syrové
    // i offsetové) BEZE ZMĚNY. Zbylé svislé sjezdy jsou ty, kde couvnutí
    // v Z neprojde testem proti materiálu/držáku — tam zůstává radiální
    // sjezd, protože couvnout se nedá (viz komentář u emitFeedToDepth).
    rampedApproach: true,
    envelopeAlongContour: false,
    mergesOverHump: true,
    // ── ROZHODNUTÍ, KTERÁ DŘÍV ŽILA MIMO (audit 10. 9. 2026) ─────────────
    // Devět míst v generátoru se ptalo přímo `prms.toolShape === '…'`, takže
    // zásah pro jeden tvar sahal na ostatní (dvakrát se to letos stalo).
    // Teď jsou to klíče tady; sdílený kód se ptá jen jich.
    //   footprintIsNoseOnly     — stopa pro model úběru je JEN nos, ne tělo
    //   bodyInCollisionEnvelope — tělo plátku se počítá do kolizní oblasti
    //   faceBodyZFromWidth      — čelně: dosah těla v +Z ze ŠÍŘKY, ne z ap
    //   plungeAngleMaxDeg       — strop úhlu zanoření
    //   autoPlungeAngleDeg      — auto úhel (null = spočítá se z tvaru)
    //   canPartOff              — umí upíchnout (zápich po svislé úsečce)
    //   hasGrooveProfile        — má vůbec definovaný zápichový profil
    //   partOffCornerR          — pracovní rádius při upichování
    //   finishAlongEnvelope     — dokončování po obálce plátku, ne po offsetu
    footprintIsNoseOnly: false,
    bodyInCollisionEnvelope: false,
    faceBodyZFromWidth: false,
    bodySweepZ: 0,   // tělo nad břitem radiálně ven (viz parting.js)
    plungeAngleMaxDeg: bottomEdgeDeg,
    // Ruční úhel zanoření platí, jen ne strměji než spodní hrana (strop výš).
    plungeFixed: false,
    // Smí hrubovat podélně (u upichováku ne, viz parting.js).
    longRoughing: true,
    // Auto úhel zanoření = úhel spodní hrany destičky (podélně natočení,
    // čelně natočení + ε − 90), shora omezený úhlem hřbetu α. Dřív se to
    // počítalo v camMath.js pod `autoPlungeAngleDeg === null` — vzorec
    // polygonu tak žil ve sdíleném souboru (audit 23. 9. 2026).
    autoPlungeAngleDeg: bottomEdgeDeg,
    canPartOff: false,
    hasGrooveProfile: false,
    partOffCornerR: R,
    finishAlongEnvelope: false,
    // ── OPRAVY Z 23. 9. 2026 PRO KULATOU — TADY VYPNUTÉ ──────────────────
    // Klíče existují u každého plátku (hlídá tests/cam-insert-keys.test.js),
    // aby se žádné rozhodnutí nedalo zdědit ze sdíleného kódu. Význam viz
    // round.js; zapnout je pro tenhle plátek je změna chování, která chce
    // vlastní měření na jeho fixtures.
    skipPocketsCuttingNothing: false,
    leadInRapidOverCut: false,
    // pocketLeadOutNoStep — ZAPNUTO 11. 12. 2026 (pravidlo 3). Odlitek uživatele,
    //   úsek 9 (drážka R 24,5, VNMG/DNMG/TNMG zleva): kapsová vrstva X 20,33
    //   skončila u stoupající stěny drážky a odskočila, klín Z 37,8…48,3 až
    //   3,5 mm nad přídavkem zůstal stát. Měřeno: otisk 32 dílů shodný,
    //   baseline pravidel beze změny, průchod 11 nožů × úseky 6–10 mění jen
    //   tyto tři úseky (každý 1 → 0 porušení).
    pocketLeadOutNoStep: true,
    xMinNoseShadow: false,
    pocketRampAlongWall: false,
    // pocketLeadInFromPrev — další zákrok kapsy (zanoření v kapse) začne nájezd
    //   tam, kde skončil předchozí (prevRampEnd), ne znovu od rohu kapsy.
    //   Díl uživatele 12. 11. 2026 (PSBNR, Úsek 1+2): každá vrstva vyjela na
    //   G0 X135.98, najela k rohu X133 Z288 a jela 15° čáru posuvem znovu.
    pocketLeadInFromPrev: true,
    leadInTailBelowPrev: false,
    airSplitFullNose: false,
    leadInStartNoPlunge: false,
    leadInSteepToChain: false,
    approachFromNoseContact: false,
    rule7Layers: false,
    wallPlunge: false,   // kolmý vjezd u strmé stěny — jen kulatá (round.js)
    // ── PRAVIDLO 9 VE STARÉM HLOUBKOVÉM CYKLU (7. 10. 2026) ───────────────
    //   realStockLayers — vrstva, která celou dráhou ze SKUTEČNÉHO polotovaru
    //                     nic neubere, se nevydá a konec dojezdu ve vůli se
    //                     ořízne (ops/long/realStock.js); bisekce poslední
    //                     kratší vrstvy bere jen interval otevřený zprava.
    //                     Nález: hřídel s osazením r = r polotovaru, rε 0,4
    //                     a Vůle 1 — vrstvy v pásu vůle před čelem a dojezd po
    //                     vršku osazení za konec polotovaru. Kulatá to má
    //                     v rule7Layers, upichovák (stopa tělem) zatím ne.
    realStockLayers: true,
    //   leadOutPastRampWall — dojezd „bez schodků", jehož rampa z rohu
    //                     přejela nedosažitelný zápich a dosedla na protější
    //                     stěnu, pokračuje za ní po obrysu (plošina za
    //                     zápichem dostane poslední vrstvu, pravidlo 3;
    //                     ops/long/openPass.js, 8. 10. 2026).
    leadOutPastRampWall: true,
    //   closingLayerTracesFloor — poslední (kratší) vrstva z bisekce nad
    //                     údolím mělčím než ap sjede po obrysu na jeho dno
    //                     (ops/roughLong.js, 8. 10. 2026).
    closingLayerTracesFloor: true,
    //   finishRampFromContact — nájezdová rampa dokončení jede posuvem jen
    //                     od místa, kde něco řeže; dál od cíle rychloposuvem
    //                     (pravidlo 5; rampa 5° z bodu 2 mm nad cílem byla
    //                     23 mm vzduchem — ops/finishEmit.js, 9. 10. 2026).
    finishRampFromContact: true,
    leadOutTrimNoseCircle: false,
    faceLayerNoseLead: false,   // viz round.js
    // Čelně: obrys destičky sahá ve směru marche (k NEobrobené straně) dál
    // než kruh nosu — neutrální DN 62,5° o 7,2 mm, CB/SB o 3,9 mm. Hrana pod
    // nosem řeže sloupec pod vrstvou, takže první vrstvy u čela se dělí od
    // místa, kde se čela dotkne tahle hrana (roughFace.js `edgeLeadF`). Dřív
    // první vrstva DN vzala 6–7 mm při ap 4 (průchod nožů čelně, 16. 12. 2026).
    faceLayerEdgeLead: true,
    // Čelně: vrstva nad vrškem dílu přejede osu tak daleko, aby obrys destičky
    // pokryl sloupec u osy celou výškou vrstvy (CB: hrana pod 25° nechávala
    // „čep" 0,5 mm × ap; ops/face/axisOvertravel.js, strop max(2 × R, 3 mm)). Z téže
    // příčiny se dojezd „bez schodků" neutíná v rohu u stěny rovnoběžné s osou,
    // když ji vrstva sama nepokryje (`faceWallCovered`).
    facePastAxis: true,
    // Čelně: nečinný dojezd „bez schodků“ se pozná i podle NOVÉ plochy stopy
    // ořezané polotovarem — široké tělo se šikmým dojezdem polotovaru dotkne,
    // i když nic nového nebere (ops/face/leadOutIdle.js, 16. 12. 2026).
    faceLeadIdleByFresh: true,
    faceShoulderChipLayers: false,   // viz round.js
    faceCornerCusp: false,   // viz round.js
    faceDescentAtPlungeAngle: false,   // viz round.js
    // Průhyb tětivy nosu v modelu úběru — jen kulatá (viz round.js).
    footprintChordTol: 0,
    // ── DŘÍV SDÍLENÝ KÓD, TEĎ VLASTNÍ HODNOTA PLÁTKU (audit 23. 9. 2026) ──
    //   holderSeatZ  — o kolik nad destičkou sedí spodní hrana NÁHRADNÍHO
    //                  držáku (obdélník, když není nakreslený obrys). Dřív
    //                  jeden vzorec v collisionValidator.js a insertPreview.js
    //                  pro VŠECHNY tvary z `toolLength` — tedy z délky hrany
    //                  polygonu / šířky upichováku i u kulaté. Hodnota je zatím
    //                  všude tatáž, ale změnit ji jde už jen pro jeden plátek.
    //   guideRotDeg, guideTipDeg — úhly hran pro mezní čáry
    //                  (interferenceGuides.js). Čte je jen plátek, který čáry
    //                  z vlastních hran vydává (polygon); ostatní mají
    //                  neutrální 0 / 90 a jejich čáry z nich nevznikají.
    holderSeatZ: Math.max(Math.max(parseFloat(prms.toolLength) || 10, 1), Math.max(parseFloat(prms.toolRadius) || 0.8, 0.1), 4),
    guideRotDeg: parseFloat(prms.toolAngle) || 0,
    guideTipDeg: parseFloat(prms.toolTipAngle) || 90,
    // ── VRTÁK (7. 10. 2026) — klíče, které zapíná jen inserts/drill.js ──
    //   footprintIsOutline — stopa pro úběr i test dotyku = PŘESNÝ obrys
    //                  nástroje (bez stadionu kolem nosu a bez zametení těla
    //                  v X — vrták v ose by jinak „vyvrtal" díru o ≥3 mm větší)
    //   holderAxial  — náhradní držák (obdélník) sedí ZA nástrojem v ose Z
    //                  (sklíčidlo/pouzdro vrtáku), ne nad ním v X
    //   canDrill     — umí operaci Vrtání (ops/drill.js)
    //   canBore      — smí vyvrtávat (ops/bore.js, pravidlo 13: vnitřní = zrcadlo vnějšího)
    //   pointLengthZ — osová délka špičky (hloubka „na plný ⌀" = + tahle délka)
    footprintIsOutline: false,
    holderAxial: false,
    canDrill: false,
    zigzagPockets: false,
    //   chipThinning — rádius rε určuje tloušťku třísky při malém ap
    //   (konst. tloušťka třísky, cam/feedTuning.js chipFeedFactor)
    chipThinning: true,
    canBore: true,
    pointLengthZ: 0,
  };
}
