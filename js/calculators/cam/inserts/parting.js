// ╔════════════════════════════════════════════════════════╗
// ║  UPICHOVACÍ / ZAPICHOVACÍ PLÁTEK — pravidla pro generátor drah  ║
// ╚════════════════════════════════════════════════════════╝
//
// JEDINÝ tvar, který řeže CELOU spodní hranou šířky b — a jediný, jehož
// BOK reálně naráží, takže se tělo započítává do kolizní obálky.
// Z toho plyne všechno ostatní:
//
//  • Obrys sahá od −R za špičkou po (b − R) před ní — to je `bodyZ`. Kdykoli
//    se počítá obálka nebo se někam ZAPICHUJE, musí se brát maximum předlohy
//    přes celé to okno, ne jen bod špičky.
//  • Kapsa užší než b se přeskočí — plátek se do ní nevejde.
//  • Sjezdy a dojezdy jedou po OBÁLCE, ne po holem offsetu.
//  • Úhel zanoření je 90°: spodní hrana JE obráběcí hrana (rozhodnutí
//    uživatele 26. 8. 2026).
export function partingInsert(prms) {
  const b = Math.max(parseFloat(prms.toolLength) || 0, 0);
  const R = Math.max(parseFloat(prms.toolRadius) || 0, 0);
  const r = b > 0 ? Math.min(R, b / 2) : R;
  return {
    shape: 'parting',
    cutsFullWidth: b > 0.01,
    widthZ: b,
    cornerR: r,
    // Rovná část spodního ostří mezi oběma rádiusy.
    flatSpanZ: Math.max(0, b - 2 * r),
    // Rozpětí těla v ose Z od špičky — táž čísla jako obrys v insertPreview.
    bodyZ: { lo: -r, hi: Math.max(0, b - r) },
    // Čelně se plátek opře celým záběrem, ne jen nosem.
    faceCoverZ: (rTip) => Math.max(b, 2 * rTip),
    // Má BOK A HŘBET, jejichž sklon se musí hlídat proti kontuře: hlídaní
    // uvnitř si pak samo řeší znaménko natočení (záporné = čelní hrana,
    // kladné = hrana hřbetu u pravých stěn kapes).
    hasFlankGeometry: false,
    tiltedFlank: false,
    // Hlídání geometrie destičky se pro tenhle tvar nepočítá (getToolClearanceRange
    // ani getPlungeGuardRange ho nevydají) — klíč je tu jen pro úplnost.
    guideKinds: [], plungeGuide: false,
    // Mezní čáru zanoření nevydává, takže konturu řezat nemá čím.
    plungeGuideCutsContour: false,
    // Offset na mezní čáru zanoření se nenapojuje — viz round.js.
    plungeGuideJoinsOffset: false,
    // Zvednutí programovaného bodu nad řezaný povrch (viz round.js): rádius
    // nosu je tu 0,4–1,2 mm, tedy pod rozlišením, na kterém jsou dráhy
    // těchto plátků odladěné. Ponecháno na 0, aby se hloubková
    // posloupnost nepohnula — posun celé mřížky je měřeně ztrátový
    // (viz komentář u `depths` v ops/roughLong.js).
    noseLiftX: 0,
    faceRapidOverRest: false,   // jen polygon (ops/face/rapidStartLower.js)
    // Sjezd na hloubku zůstává radiální (viz `rampedApproach` v round.js).
    rampedApproach: false,
    envelopeAlongContour: true,
    // Sloučení vrstvy přes nízký hrb (27. 8. 2026). U ostatních tvarů zatím
    // vypnuté: spouštělo se na drobných rozdílech hranic intervalů a rozvedlo
    // booleovskou a scan-line větev (na `part-1` o 22 mm² úběru).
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
    bodyInCollisionEnvelope: true,
    faceBodyZFromWidth: true,
    // Tělo nad břitem (úběr materiálu — toolFootprintVisual) míří osově, je-li
    // destička natočená do čela (čelní zápich, −90° → +Z, +90° → −Z); 0 = radiálně ven.
    bodySweepZ: Math.abs((parseFloat(prms.toolAngle) || 0) + 90) < 1 ? 1 : Math.abs((parseFloat(prms.toolAngle) || 0) - 90) < 1 ? -1 : 0,
    plungeAngleMaxDeg: 90,
    // Zanoření je VŽDY kolmo — ruční „Úhel zanoření" se nepoužije (pravidlo 6:
    // „Upichovák: kolmo"; uživatel 25. 9. 2026 viděl u upichováku 15°, které
    // v poli zůstalo z polygonu).
    plungeFixed: true,
    // Podélně se upichovákem NEHRUBUJE (rozhodnutí uživatele 25. 9. 2026):
    // hrubuje se čelně zápichy, na konci objede tvar na hotovo. Podélné
    // hrubování upichovákem dělalo v generátoru nejvíc problémů.
    longRoughing: false,
    autoPlungeAngleDeg: 90,
    canPartOff: true,
    hasGrooveProfile: true,
    partOffCornerR: r,
    finishAlongEnvelope: true,
    // ── OPRAVY Z 23. 9. 2026 PRO KULATOU — TADY VYPNUTÉ ──────────────────
    // Klíče existují u každého plátku (hlídá tests/cam-insert-keys.test.js),
    // aby se žádné rozhodnutí nedalo zdědit ze sdíleného kódu. Význam viz
    // round.js; zapnout je pro tenhle plátek je změna chování, která chce
    // vlastní měření na jeho fixtures.
    skipPocketsCuttingNothing: false,
    leadInRapidOverCut: false,
    pocketLeadOutNoStep: false,
    xMinNoseShadow: false,
    pocketRampAlongWall: false,
    pocketLeadInFromPrev: false,
    leadInTailBelowPrev: false,
    airSplitFullNose: false,
    leadInStartNoPlunge: false,
    leadInSteepToChain: false,
    approachFromNoseContact: false,
    rule7Layers: false,
    wallPlunge: false,   // kolmý vjezd u strmé stěny — jen kulatá (round.js)
    realStockLayers: false,
    leadOutPastRampWall: false,
    closingLayerTracesFloor: false,
    finishRampFromContact: false,
    leadOutTrimNoseCircle: false,
    faceLayerNoseLead: false,   // viz round.js
    faceLayerEdgeLead: false,   // viz polygon.js
    facePastAxis: false,   // viz polygon.js
    faceLeadIdleByFresh: false,   // viz polygon.js
    faceShoulderChipLayers: false,   // viz round.js
    faceCornerCusp: false,   // viz round.js
    faceConvexCornerArc: false,   // široké tělo se dvěma rohy: oblouk posune konec vrstvy u osazení (viz polygon.js)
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
    guideRotDeg: 0,
    guideTipDeg: 90,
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
    chipThinning: false,
    canBore: false,
    pointLengthZ: 0,
  };
}
