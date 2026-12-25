// PODÉLNÉ HRUBOVÁNÍ (osa Z) — generátor průchodů. Zleva = totéž zrcadleně (zMirror).

import { getInsert } from '../inserts/index.js';
import { mergeLayersOverHump } from './long/humpMerge.js';
import { envelopePartingLeads } from './long/partingEnvelope.js';
import { makeRegions } from './long/regions.js';
import { orderByHumps, leadInTail } from './long/humpOrder.js';
import { splitPocketsAtAir } from './long/airPieces.js';
import { castingAirEntry, airEntryBeforeAnchor } from './long/castingAirEntry.js';
import { splitPocketLeadOutsOverHumps } from './long/pocketHumpSplit.js';
import { guardInsertFlankLong } from './long/insertFlankGuard.js';
import { checkPlanInvariants } from './long/planCheck.js';
import { topXOnLoop, getEffectivePlungeAngle, plungeDisabled, wallPlungeOn, isAngleBetween, samplePartingEnvelope, fitArcsToPolyline, stockClearances, stockClearanceIsZero, stockOuterXAtZ, entryApproachDz } from '../camMath.js';
import { applyPlungeZero, plungeZeroWarning, clipUnderSkippedZones } from './long/plungeZero.js';
import { buildStockLoopRaw, insertExtent, offsetStockLoop, toolFootprint, toolFootprintVisual } from '../materialRemoval.js';
import { ResidualTracker } from '../residualTracker.js';
import { RESIDUAL_FIT_TOL } from '../residualHolder.js';
import { pointInLoop, polyIntersect, polyOffset } from '../../../geom/geomCore.js';
import { HOLDER_CLAMP_MARGIN, insertReachZ } from '../toolEnvelope.js';
import { makeAlreadyCut } from './long/alreadyCut.js';
import { makeLeadInChain } from './long/leadInChain.js';
import { genRule7Layers } from './long/rule7Layers.js'; import { clampFrontHolderEnds } from './long/frontHolderEnd.js'; import { fixBuriedEntries } from './long/buriedEntry.js';
import { HOLDER_ENTRY_STOCK_GAP, HOLDER_FIT_TOL, ENTRY_SHIFT_MAX, ENTRY_FIT_TOL, SKIM_MIN_LAYER, clipLeadOutToDepth } from './shared.js';
import { depthKey, subdivideLineSegs, mergeCollinearSegs, traceIfContinuous, isFaceLeadOut, segAt, subSeg } from './long/segUtils.js';
import { makeDepthTabs } from './long/depthTabs.js';
import { makeResidualGuard } from './long/residualGuard.js';
import { makeHolderFit } from './long/holderFit.js';
import { makeEntryRamp } from './long/entryRamp.js';
import { trimChainRampsOverCut } from './long/rampOverCut.js'; import { closePocketsAtRangeEnd } from './long/rangeEndClose.js';
import { makeIntervalScan } from './long/intervalScan.js';
import { makeRunScan } from './long/runScan.js';
import { makeHolderTrim } from './long/holderTrim.js'; import { dropLeadOutHead, capLeadOutDescent } from './long/leadOutHead.js';
import { makePlungeLines } from './long/plungeLines.js';
import { emitOpenInterval } from './long/openPass.js';
import { emitPocketInterval } from './long/pocketPass.js';
import { depthCutClampZ, makeChainRegistry } from './long/cutRegistry.js';
import { relinkOrphanChainSteps } from './long/chainRelink.js';
import { makeRealStock, passPath, pathLen } from './long/realStock.js';
import { collectFloorsAt, plateauFloors, attachPlateauDescent } from './long/floorLayers.js'; import { addSlopeTails } from './long/slopeTail.js'; import { boundaryClearZ } from './long/boundaryAnchor.js'; import { closeStepWindowLayered } from './long/closeStepCovered.js';
import { splitDeferred } from './long/deferSplit.js';
import { uncoveredHolderZones, zoneOf, BlockedDepths, rampSkipWarnings, capStripZone, clampedEndWarning, noteEntryShiftStrip } from './long/skipZones.js';

export function genLongPasses(ctx) {
  // Pravidla PLÁTKU — viz cam/inserts/index.js.
  const ins = getInsert(ctx.prms);
  const passesAtStart = ctx.passes.length;   // 0° = bez zanořování filtruje jen svoje (long/plungeZero.js)
  const { prms, sRad, stockFace, step, offsetPath, stockWorldPoints, stockPathSegments, passes, foundErrors, offsetXAt, traceOffsetPath, findPocketExitZ, findLeadOutEndZ, machiningRange: machiningRangeIn, machiningRangeX, holderClampZEnd, interferenceGuides, gridTopX = null } = ctx;   // gridTopX: ops/sections/humpFirst.js
  // KONEC ROZSAHU Z (ruční 📐 uvnitř úseku i stěna pod X max, pravidlo 12)
  // platí pro OBRYS DESTIČKY: průchody končí STŘEDEM nosu, plátek sahá dál —
  // kulatá R 10 s X max 22 se zakousla do stěny až na X 24,9 (12. 10. 2026).
  // Posunutý konec `zLoCut` spočítá calculatePipeline (na hranici úseku se
  // neposouvá — pravidla 11/14). Začátek rozsahu hlídá pravidlo 11.
  const extL = insertExtent(prms);
  const machiningRange = (machiningRangeIn && Number.isFinite(machiningRangeIn.zLoCut))
    ? { ...machiningRangeIn, zLo: machiningRangeIn.zLoCut } : machiningRangeIn;
  // ── PODÉLNÉ HRUBOVÁNÍ (RIGHT → LEFT, standard soustružení) ─────
  // Pro každou hloubku currentX od (maxStockX − step) po minPartX:
  //   1. Najdi všechny Z-hranice na této hloubce (krajní stocku +
  //      průsečíky offsetu s horizontálou v currentX).
  //   2. Mezi každými dvěma sousedními hranicemi vzorkuj midpoint:
  //        — Je nad námi polotovar?  (stockOuter(zMid) >= currentX)
  //        — Je pod námi offset?      (offset(zMid) <= currentX nebo není)
  //      Když obojí → cut zone v tomto Z-intervalu.
  //   3. Sloučit sousední intervaly. Pas má zStart > zEnd
  //      (zStart = pravá hrana = max Z, typicky stockFace;
  //       zEnd = levá hrana = kde kontura zvedá offset nad currentX,
  //              nebo levý okraj polotovaru).
  //
  // Nájezd je rampovaný (G1 pod prms.entryAngle), ne svislý G0 plunge.
  // Pro monotonní tvar (kužel + rovný úsek) vyjde 1 průjezd na hloubku.

  // LEVÝ KONEC POLOTOVARU — dno pro sledování obrysu (dojezdy schodů, výjezdy
  // z kapes, cíle ramp). U válce je to −Délka.
  //
  // `|| 100` TU BÝT NESMÍ. Nula je u obou rozměrů polotovaru legitimní volba
  // (Čelo v Z 0 je nejběžnější) a `||` ji spolkne stejně jako prázdné pole,
  // které UI ukládá právě jako nulu (`applyParamChange` v camSimulator.js).
  // Hrubování zleva navíc Čelo a Délku PROHODÍ (`mirrorParamsZ`), takže Čelo 0
  // se v zrcadle stane Délkou 0 → dno spadlo na −100 a dráhy se plánovaly
  // 100 mm za koncem materiálu. Změřeno na válci Ø60 × 60, Čelo 0, zleva:
  // 7 průchodů a G-kód až na Z 100, proti 3 průchodům a Z 0,01 při Čele 0,01.
  //
  // U ODLITKU rozměry válce neříkají nic — autorita je silueta. Když Délka
  // chybí, vezme se proto její nejlevější Z, ne konstanta.
  const cylStockZ = (() => {
    // U ODLITKU JE AUTORITA SILUETA — VŽDYCKY, ne jen když je Délka prázdná.
    // Ptát se na siluetu až ZA podmínkou `len !== 0` znamenalo, že vyplněná
    // Délka sledovací dno OŘÍZLA, ačkoli o odlitku rozměry válce nic neříkají:
    // `part-1` Délka 5 → dno −5,000, ale silueta končí na −10,000. Dojezdy
    // schodů, výjezdy z kapes i cíle ramp se pak opíraly o zeď 5 mm nad
    // skutečným koncem materiálu.
    // Roky to nebylo vidět, protože se o dno u těchhle dílů žádná dráha
    // neopřela (`tests/cam-stock-zero-dimension` si to sám přiznával
    // v komentáři); odkryl to až vlastní žebřík hloubek úseku (11. 9. 2026),
    // který tam jeden dojezd dovedl — `Z-4.978` proti `Z-9.978`.
    if (prms.stockMode === 'casting') {
      let zMin = Infinity;
      for (const p of stockWorldPoints || []) {
        if (Number.isFinite(p.zReal)) zMin = Math.min(zMin, p.zReal);
      }
      if (Number.isFinite(zMin)) return zMin;
    }
    const len = parseFloat(prms.stockLength);
    if (Number.isFinite(len) && len !== 0) return -len;
    return 0;
  })();
  // Konec rozsahu obrábění 📐 je TVRDÉ dno pro KAŽDÝ řezný pohyb, ne jen pro
  // samotný řez vrstvy. Ten drží effZMin (viz níž), ale sledování obrysu
  // (findLeadOutEndZ) i cíl rampy (findRampOutTarget) si za dno braly polotovar
  // / siluetu odlitku — dojezd schodu a dokončení rampy pak rozsah přejely
  // o desítky mm (reálný nález na díle uživatele: dojezd na Z42 a rampa až na
  // Z21 při konci rozsahu Z61,1).
  const rangeZLoL = machiningRange ? machiningRange.zLo : -Infinity;
  const traceFloorL = Math.max(cylStockZ - (stockClearanceIsZero(prms) ? 0 : stockClearances(prms).z), rangeZLoL);   // dno = OFFSETOVÁ čára (31. 10. 2026: dojezd končil na Z−8,084 u nakresleného čela)

  // X-bounds offsetu
  let minPartX = 9999, maxPartX = -9999;
  offsetPath.forEach(os => {
    if (os.isDegenerate) return;
    if (os.type === 'line') {
      minPartX = Math.min(minPartX, os.p1.x, os.p2.x);
      maxPartX = Math.max(maxPartX, os.p1.x, os.p2.x);
    } else {
      minPartX = Math.min(minPartX, os.cx - os.r);
      maxPartX = Math.max(maxPartX, os.cx + os.r);
    }
  });

  // ── Rozsah obrábění 📐 ořezává i GEOMETRII, ze které se plánuje ────────
  // Díl se obrábí po ÚSECÍCH: co je mimo rozsah, se v téhle operaci neobrábí,
  // a nesmí proto ani ovlivňovat plánování drah. Bez ořezu odlitkový hrb ZA
  // hranicí rozsahu protahoval hloubkovou posloupnost (`maxStockX`) a vjezdy
  // mířily na povrch, který v rozsahu vůbec není — reálný nález na díle
  // uživatele: rozsah Z 108–195,6 (polotovar tam sahá do X≈48) vygeneroval
  // průchody na X≈65 a X≈59, tedy řez vzduchem.
  //
  // Kolize se dál hlídají proti CELÉMU polotovaru: obálka držáku se staví
  // v calculatePipeline.js z neořezaných `stockPathSegments`, stejně tak
  // validátor kolizí a model úběru. Ořez je JEN o tom, co se plánuje.
  const rangeClipZ = machiningRange
    ? { zLo: machiningRange.zLo, zHi: machiningRange.zHi } : null;
  // Vrch polotovaru v X — jen z části, která leží v rozsahu.
  let maxStockX = sRad;
  if (prms.stockMode === 'casting' && stockWorldPoints.length > 0) {
    maxStockX = -9999;
    stockWorldPoints.forEach(p => {
      if (rangeClipZ && (p.zReal < rangeClipZ.zLo - 0.01 || p.zReal > rangeClipZ.zHi + 0.01)) return;
      if (p.xReal > maxStockX) maxStockX = p.xReal;
    });
    // Body obrysu můžou být řídké (dlouhý segment přes celý rozsah): dobrat
    // ještě průsečíky obrysu s oběma hranicemi rozsahu.
    if (rangeClipZ) {
      for (const zB of [rangeClipZ.zLo, rangeClipZ.zHi]) {
        const xB = stockOuterXAtZ(prms, sRad, stockPathSegments, zB);
        if (xB !== null && xB > maxStockX) maxStockX = xB;
      }
    }
    if (maxStockX < 0) maxStockX = sRad;    // v rozsahu není polotovar vůbec
  }
  // VRCH PLÁNOVACÍ (vůlí-posunuté) siluety — polotovar končí až na offsetové
  // čáře, takže tam sahá i materiál, se kterým se musí počítat.
  // Přičtení Vůle X je tu EXAKTNÍ (jinde by šlo o antivzor — viz
  // offsetStockLoop): offset je Minkowského součet s elipsou o poloose `clrX`
  // v X, takže GLOBÁLNÍ maximum v X roste přesně o `clrX` bez ohledu na tvar
  // hranice. Platí i po ořezu rozsahem 📐 (offsetuje se až ořezaná smyčka).
  const clrXPlanL = stockClearanceIsZero(prms) ? 0 : stockClearances(prms).x;
  const planTopX = maxStockX + clrXPlanL;

  // O kolik leží programovaný bod (dráha) nad povrchem, který skutečně řeže —
  // u kulaté destičky rádius nosu, jinde 0 (viz `noseLiftX` v cam/inserts/).
  // Hloubky průchodů jsou v souřadnicích DRÁHY, silueta polotovaru v
  // souřadnicích POVRCHU; tenhle člen ty dvě soustavy srovnává.
  const noseLiftL = ins.noseLiftX || 0;
  // KOTVA RAMPY z povrchu = spodek NOSU na offsetové čáře polotovaru: střed
  // o rádius nosu výš (25. 9. 2026). U kulaté = noseLiftL; u polygonu, kde
  // noseLiftX zůstává 0 kvůli hloubkové mřížce, tu je R — jinak střed sjel
  // svisle o celé R do pásma polotovaru, než začala rampa.
  const anchorLiftL = ins.cornerR || 0;

  // Z-rozsah POLOTOVARU na zadané hloubce X (ořezaný rozsahem 📐 — viz výš).
  // `X` je poloha DRÁHY (střed nosu); řeže se o `noseLiftL` níž, takže se
  // silueta ptá na tu hlubší hodnotu.
  // Vrací { zMax, zMin, all } nebo null, pokud na této X polotovar není.
  //
  // MĚŘÍ SE NA VŮLÍ-POSUNUTÉ (OFFSETOVÉ) SILUETĚ — polotovar pro plánování
  // končí až tam (`stockPlanLoop` v materialRemoval.js, rozhodnutí uživatele
  // 20. 8. 2026). Syrový obrys tu do 11. 9. 2026 zůstal jako poslední
  // plánovací čtení `hIntersect(stockPathSegments)` a byl to DRUHÝ, rozporný
  // model „kde končí materiál": dno průchodu (`effZMin`) sedělo na kůře
  // odlitku, kdežto všechny výjezdy míří na offsetovou čáru. Emise ten rozdíl
  // dorovnávala až dodatečně (`offsetExitZ` v gcodeEmit.js), ale jen v okně
  // 4× Přídavek — na hraně skoro rovnoběžné s osou Z (oblouk R18 na dílu
  // uživatele) okno nestačilo a průchod zůstal stát na kůře:
  // `N1580 G1 Z119.340` místo Z 116,835, tedy 2,5 mm před tečkovanou čarou.
  const planLoopSpan = () => stockLoopOffsetFullL;
  // `crossAxis` — DESTIČKA SMÍ PŘEJET OSU (pokyn uživatele 18. 9. 2026:
  // *„nevadí, že plátek bude z půlky pod osou, na obrábění by to nemělo mít
  // vliv"*). Dráha je v souřadnicích STŘEDU NOSU, povrch se z ní dopočítá
  // odečtením `noseLiftX`; jakmile střed klesne pod rádius, vyjde povrch
  // ZÁPORNÝ a silueta polotovaru (ta žije jen na x ≥ 0) nemá co protnout →
  // `zs.length < 2` → hloubka se zahodí. U kulaté R 10 tak žebřík skončil
  // 10 mm nad osou, ačkoli u čela na ose stál sloupec materiálu (na dílu
  // uživatele Ø 18 × 22 mm za `N1400 G1 Z355.803`).
  // Pod osou je ale řez pořád platný — destička jde nosem skrz střed a bere
  // celý průřez, takže se povrch v takovém případě čte na ose (x = 0).
  // Ptá se JEN hloubková smyčka; detekce ÚSEKŮ (`regions.js`) a kontrola
  // plánu se ptají dál beze změny, aby dělení dílu zůstalo bitově stejné
  // (měřeno: obě varianty daly týž G-kód, tahle je z nich ta konzervativní).
  const stockZRangeAt = (Xpath, crossAxis = false) => {
    const X = crossAxis ? Math.max(0, Xpath - noseLiftL) : (Xpath - noseLiftL);
    const loop = planLoopSpan();
    // Bez siluety (degenerovaný polotovar) totéž pravidlo z rozměrů válce.
    if (!loop || loop.length < 3) {
      const clrZ = stockClearanceIsZero(prms) ? 0 : stockClearances(prms).z;
      const clrX = stockClearanceIsZero(prms) ? 0 : stockClearances(prms).x;
      if (X > sRad + clrX + 0.01) return null;
      return { zMax: stockFace + clrZ, zMin: cylStockZ - clrZ,
        all: [stockFace + clrZ, cylStockZ - clrZ] };
    }
    // Půlotevřené porovnání (jako `stockCrossingsAt` v intervalScan.js):
    // vrchol ležící přesně na X se započítá právě jednou, takže parita
    // „lichý počet nad Z = jsme v materiálu" v `passEntryZ` platí dál.
    const zs = [];
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      if ((a.x <= X && b.x > X) || (b.x <= X && a.x > X))
        zs.push(a.z + (b.z - a.z) * ((X - a.x) / (b.x - a.x)));
    }
    if (zs.length < 2) return null;
    zs.sort((a, b) => b - a);
    if (!rangeClipZ) return { zMax: zs[0], zMin: zs[zs.length - 1], all: zs };
    // Ořez na rozsah: hranice se přidají jako průsečíky tam, kde přes ně
    // materiál pokračuje, aby parita v passEntryZ zůstala konzistentní.
    const inR = zs.filter(z => z >= rangeClipZ.zLo - 1e-9 && z <= rangeClipZ.zHi + 1e-9);
    for (const zB of [rangeClipZ.zHi, rangeClipZ.zLo]) {
      const xB = topXOnLoop(loop, zB);
      if (xB !== null && xB > X + 0.01) inR.push(zB);
    }
    if (inR.length < 2) return null;      // v rozsahu na téhle hloubce nic není
    inR.sort((a, b) => b - a);
    return { zMax: inR[0], zMin: inR[inR.length - 1], all: inR };
  };

  // Posloupnost hloubek: topSurfX−step, …, ≥ minPartX, vždy s vynuceným
  // posledním průjezdem PŘESNĚ na minPartX (nedořezaný hřebínek).
  //
  // ── KOTVA JE PER ÚSEK (11. 9. 2026, pokyn uživatele) ──────────────────
  // Žebřík byl JEDEN pro celý díl, kotvený na NEJVYŠŠÍM průměru dílu. Úsek,
  // jehož vlastní vrch leží níž, pak dostal první vrstvu jen tak silnou, jak
  // zrovna padla globální mřížka — na dílu uživatele 11. 9. 2026 vyšel vlevo
  // (polotovar r 38,566, offsetová čára 39,566) první průchod na r 39,545,
  // tedy tříska **0,021 mm**: *„lízne kvůli tomu jenom tu vrchní dráhu"*.
  // Zároveň byly hloubky v různých úsecích shodné (`X47.045` v prvním
  // i druhém úseku), což je přesně ten příznak.
  //
  // Každý úsek si proto staví VLASTNÍ žebřík od SVÉHO nejvyššího průměru.
  // Kotva je OFFSETOVÁ čára (tam končí materiál — viz §5 docs/cam-pravidla-drah.md),
  // takže první tříska je rovnou `ap` a skim vrstvy nad mřížkou nejsou potřeba.
  const buildDepths = (topSurfX, planSurfX, reportRangeX = false) => {
  const depths = [];
  // SKIM VRSTVY NAD NAKRESLENÝM VRCHOLEM. Posloupnost je kotvená na siluetě
  // odlitku, jenže materiál může sahat až na offsetovou čáru — první průchod
  // proto ukousl `ap + VůleX` (změřeno na 17 fixtures přesně o Vůli X víc,
  // tj. 20–50 % přetížení podle `ap`: part-11 ap 5 → tříska 6,0; pocket-wall
  // ap 2 → 3,0). Sílu první třísky emise dorovnat neumí — tohle je jediné
  // místo, kde to jde opravit.
  //
  // Vrstvy se PŘIDÁVAJÍ nad stávající mřížku, mřížka se NEPOSOUVÁ. Posunutí
  // celé posloupnosti o Vůli X (první pokus, změřeno a zahozeno) je totiž
  // čistá ztráta: každá hloubka padne jinam vůči schodům a údolím a
  // `part-8` kvůli tomu přišel o 5 průchodů a 337 mm² úběru, `part-17`
  // dostal 2 tvrdé kolize proti nakreslenému odlitku. Takhle zůstanou
  // všechny dosavadní hloubky bitově stejné a přibude jen skim.
  // Skim se ROZDĚLÍ ROVNOMĚRNĚ tak, aby dosedl PŘESNĚ na první hloubku hlavní
  // mřížky. Dokud šel po `ap` od `planTopX`, obě mřížky se o Vůli X rozešly a
  // na jejich styku zbyla tenká vrstva: na dílu uživatele 65,545 → 62,545 (3,0
  // = ap) → 61,545 (jen 1,0), pak už zase 3,0 (nález 21. 8. 2026 „jedna vrstva
  // zvrchu nedodržuje ap"). Rovnoměrné dělení dá 2 × 2,0 mm — každá vrstva je
  // ≤ ap a hlavní mřížka zůstává bitově stejná (kotvená dál na `ladderTopX`),
  // což je podmínka z odstavce výš.
  //
  // POSLOUPNOST JE V SOUŘADNICÍCH DRÁHY (střed nosu), kotva `maxStockX` ale
  // v souřadnicích POVRCHU polotovaru. U malého nosu (0,4–1,2 mm) je ten
  // rozdíl pod rozlišením a nikdo si ho nevšiml; u KULATÉ destičky R10 to
  // znamenalo první třísku `ap + R`: nález uživatele 7. 9. 2026 — válec r50,
  // ap 2,5 → první průchod na X 49,25, tedy břit na r 39,25 a tříska
  // 10,75 mm. Kotva se proto zvedne o `noseLiftX` daného plátku (0 u všech
  // ostatních, takže jejich mřížka zůstává bitově stejná).
  const ladderTopX = topSurfX + noseLiftL;
  const ladderPlanTopX = planSurfX + noseLiftL;
  const firstMainX = ladderTopX - step;
  if (ladderPlanTopX > firstMainX + SKIM_MIN_LAYER * step && firstMainX > minPartX + 0.005) {
    const nSkim = Math.max(1, Math.ceil((ladderPlanTopX - firstMainX) / step - 1e-9));
    const hSkim = (ladderPlanTopX - firstMainX) / nSkim;
    for (let k = 1; k < nSkim; k++) {
      const d = ladderPlanTopX - k * hSkim;
      if (d > minPartX + 0.005) depths.push(d);
    }
  }
  for (let d = ladderTopX - step; d > minPartX + 0.005; d -= step) depths.push(d);
  if (depths.length === 0 || Math.abs(depths[depths.length - 1] - minPartX) > 0.005) {
    depths.push(minPartX);
  }
  // X-rozsah obrábění (📐): omezit hloubky průchodů na daný interval poloměrů.
  if (machiningRangeX) {
    // Meze platí pro OBRYS DESTIČKY, hloubky `d` jsou dráha STŘEDU nosu —
    // plátek sahá o `extL.down` níž (kulatá R, polygon rádius nosu). Bez toho
    // jela R 10 s X min 15 dnem až na X 5 a pod X max vypadly vrstvy, které
    // řežou pod ním, takže první zbylá brala ap + R (12. 10. 2026).
    // X max (strop): nad ním je v obráběné zóně vzduch, jde jen o to, aby pod
    // ním nezůstal pás — stačí rádius kulaté (`noseLiftL`); pomocné X max
    // vyvrtávání (dno díry) se tím nehýbe.
    const rxLo = machiningRangeX.xLo + (machiningRangeX.xLo > 0 ? extL.down : 0), rxHi = machiningRangeX.xHi + noseLiftL;
    const filtered = depths.filter(d => d >= rxLo - 0.005 && d <= rxHi + 0.005);
    if (reportRangeX && filtered.length === 0 && depths.length > 0) {
      const { xLo, xHi } = machiningRangeX;   // jedna mez může chybět (±∞)
      const span = !isFinite(xLo) ? `do ${xHi}` : !isFinite(xHi) ? `od ${xLo}` : `${xLo}–${xHi}`;
      foundErrors.push({ type: 'warning', msg: `X-rozsah obrábění (${span} mm): žádné hloubky průchodů neleží v zadaném intervalu — dráhy nebyly generovány.` });
    }
    // DNO PÁSU. Mřížka hloubek je kotvená na povrchu polotovaru, takže na
    // dolní mezi pásu nesedí — pod poslední hloubkou zůstával neobrobený
    // prstenec až `ap` silný (part-1, pás X 20…40: hloubky končí na r21,98).
    // Přidá se proto průchod PŘESNĚ na `xLo`, ale jen když mřížka pod mez
    // opravdu pokračovala (materiál tam tedy je) — pás, který díl celý
    // obsáhne, tím pádem nemění nic. Je to táž výjimka z kroku `ap`, jakou
    // dělá vynucený poslední průchod na `minPartX` výš.
    //
    // Horní mez se takhle dorovnat nedá ani nemusí: hloubka nad `xHi` se
    // v tomhle úseku neobrábí (patří sousednímu úseku, jehož dno je právě
    // `xHi`) a průchod na `xHi` by z ní nic neubral.
    if (filtered.length > 0) {
      const deepest = filtered[filtered.length - 1];
      const below = depths.some(d => d < rxLo - 1e-6);
      if (below && deepest - rxLo > Math.max(0.02, step * 0.02))
        filtered.push(rxLo);
    }
    depths.splice(0, depths.length, ...filtered);
  }
  return depths;
  };
  // Globální žebřík — jen pro detekci ÚSEKŮ (regions.js se ptá „vzal by tenhle
  // split na některé hloubce něco?"), aby dělení dílu na úseky zůstalo stejné.
  const depthsAll = buildDepths(maxStockX, planTopX, true);

  // Vrch smyčky v Z-okně úseku: vrcholy uvnitř okna + průsečíky na jeho
  // hranicích (týž vzor jako `maxStockX` výš).
  const loopTopXIn = (loop, zLo, zHi) => {
    if (!loop || loop.length < 3) return null;
    let top = -Infinity;
    for (const p of loop) {
      if (p.z < zLo - 0.01 || p.z > zHi + 0.01) continue;
      if (p.x > top) top = p.x;
    }
    for (const zB of [zLo, zHi]) {
      if (!Number.isFinite(zB)) continue;
      const t = topXOnLoop(loop, zB);
      if (t !== null && t > top) top = t;
    }
    return top > -Infinity ? top : null;
  };

  const effPlungeDegL = getEffectivePlungeAngle(prms);
  const effPlungeTanL = Math.tan(effPlungeDegL * Math.PI / 180);
  // Směr přímky zanoření jako JEDNOTKOVÝ vektor (ux v X, uz v Z) + krok skenu
  // podle DOMINANTNÍ osy. U mělkých úhlů (≤ 45°) vyjde krok přesně 0,5 mm
  // v Z, tedy bod po bodu totéž co dřívější parametrizace přes Δz; u strmých
  // se skenuje po 0,5 mm v X. Bez toho se při úhlu 90° (upichovák, Auto)
  // parametrizace přes Δz rozpadla: `t * tan(90°)` = 0,5 × 1,6e16, takže kotva
  // rampy vyšla na X 486 708 909 a přesně to se vydalo do G-kódu
  // (nález uživatele 27. 8. 2026: `N560 G0 X486708909.740`).
  const plungeDirL = (() => {
    const a = effPlungeDegL * Math.PI / 180;
    const ux = Math.abs(Math.sin(a)), uz = Math.abs(Math.cos(a));
    return { ux, uz, step: 0.5 / Math.max(ux, uz, 1e-9) };
  })();
  // Vjezd na UMĚLÉ hranici (rozsah 📐 / hranice regionu) se dělá RAMPOU právě
  // proto, že napravo od ní materiál dál STOJÍ — kolmý zápich by do něj sjel
  // i s držákem. Při úhlu zanoření 90° ale rampa na kolmý zápich degeneruje:
  // tan(90°) je 1,6e16, posun v Z vyjde nula a vydá se `G1 X… Z<hranice>`
  // označené „Rampa 90.0°“, které na hranici jen zapíchne. Guard tak byl
  // sám proti sobě.
  // Reálný nález na díle uživatele 26. 8. 2026 (upichovák, Auto = 90°):
  // 8 nálezů držáku / 393 mm² přesně na Startu rozsahu Z=333,06; s úhlem 45°
  // ten shluk zmizel úplně. Svislý vjezd na umělou hranici proto neplatí za
  // rampu a hloubka se řeší jako „rampa se sem nevejde“ (viz !rampOk níž).
  const entryRampIsPlunge = effPlungeDegL >= 89.5;

  // Uzavřená smyčka polotovaru (odlitek) — zvedání rampových kotev kapes
  // na hranici materiálu + vůli X; null = válec (rampy kotví postaru).
  // `stockLoopFullL` = CELÝ polotovar (hlídání kolizí držáku, viz
  // holderEntryCapZ níž), `stockLoopL` = ořezaný rozsahem 📐 (plánování drah,
  // viz rangeClipZ výš).
  // Silueta polotovaru se staví i pro VÁLEC (obdélník) — pravidlo „dojet vrstvu,
  // pak celou jednu stranu“ (docs/cam-pravidla-drah.md §6.0) musí platit vždy, ne jen
  // u odlitku. buildStockLoopRaw pro 'cylinder' vrací obdélník sRad × (Celo…−Delka).
  const stockLoopFullL = buildStockLoopRaw(prms, stockPathSegments);
  // Ořez smyčky Z-pásem rozsahu (Clipper). Víc komponent = polotovar je
  // v pásu přerušený; bere se ta s největším rozpětím X (hlavní kus).
  const clipLoopToRange = (loop, rz = rangeClipZ) => {
    if (!loop || !rz) return loop;
    let xTop = -Infinity;
    for (const p of loop) if (p.x > xTop) xTop = p.x;
    const band = [
      { x: -10, z: rz.zLo }, { x: xTop + 10, z: rz.zLo },
      { x: xTop + 10, z: rz.zHi }, { x: -10, z: rz.zHi },
    ];
    let parts = [];
    try { parts = polyIntersect([loop], [band]); } catch { return loop; }
    if (parts.length === 0) return null;
    let best = null, bestSpan = -Infinity;
    for (const pt of parts) {
      let lo = Infinity, hi = -Infinity;
      for (const p of pt) { if (p.x < lo) lo = p.x; if (p.x > hi) hi = p.x; }
      if (hi - lo > bestSpan) { bestSpan = hi - lo; best = pt; }
    }
    return best;
  };
  const stockLoopL = clipLoopToRange(stockLoopFullL);
  // PLÁNOVACÍ (vůlí-posunutá) silueta odlitku — „tečkovaná" offsetová čára
  // z náhledu. Sdílená implementace: offsetStockLoop v materialRemoval.js
  // (tam i důvod, proč se posouvá přes polyOffset a ne ad-hoc odečtením
  // vůle na konci zjištěné přímky — na diagonále to není totéž co posun
  // KOLMO k hranici; reálný nález na díle uživatele: dojezd „bez schodků"
  // u strmé stěny systematicky minul offsetovou čáru).
  const offsetLoopOf = (loop) => offsetStockLoop(loop, prms);
  const stockLoopOffsetL = offsetLoopOf(stockLoopL);
  // Táž čára nad CELÝM polotovarem (bez ořezu rozsahem) — hlídání kolize
  // držáku musí vidět i materiál za hranicí rozsahu (holderEntryCapZ níž).
  const stockLoopOffsetFullL = (stockLoopFullL === stockLoopL)
    ? stockLoopOffsetL : offsetLoopOf(stockLoopFullL);
  // Max X vůlí-posunuté siluety na dané Z (stejný vzor jako
  // planTopXAtZ v gcodeEmit.js, nad stockLoopOffsetL místo
  // stockLoop0OffsetRef) — offsetová čára pro vjezd na hranici rozsahu Z.
  // ── ZDE BY MĚL BÝT `+ noseLiftL` — ZMĚŘENO A ODLOŽENO 8. 9. 2026 ───────
  // Funkce vrací POVRCH, ale všichni odběratelé z ní staví KOTVU RAMPY, tedy
  // polohu programovaného bodu — a ten leží o rádius nosu výš. Bez toho sedí
  // kotva rovnou na povrchu, břit je hned na DNĚ a zanořovací řetěz nemá kam
  // sestupovat: kapsa Z 167…196 (9,6 mm materiálu) dostane JEDINÝ průchod,
  // který ji vezme celou místo po vrstvách `ap` (nález uživatele 7. 9. 2026,
  // kulatá destička R 10).
  //
  // S opravou (`t + noseLiftL`) se to spraví: průchodů 61 → 71, úběr
  // 4 865,8 → 5 051,2 mm², největší tříska 9,00 → 7,60 mm. JENŽE přibude
  // TVRDÁ KOLIZE: `G0 Z` z konce průchodu 63 (r 42,97, Z −3 → 30) projede
  // 4,25 mm² stojícího materiálu — a to i proti modelu, který zná pořadí,
  // takže to není stín vlastního řezu.
  //
  // Proč to hlídání nechytí: `safeRapidTo` se ptá `rapidHitsStock`, tedy
  // zbytku, který si emise po každém průchodu odebírá `noteCutPass` —
  // a ten ubírá PLÁNOVACÍ aproximaci pasu, ne skutečnou stopu dráhy, takže
  // ubere víc a v modelu je vzduch tam, kde materiál stojí. Dokud tenhle
  // rozpor trvá, oprava kotvy vyrábí kolize rychleji, než opravuje třísky.
  // Odemyká ji sjednocení zbytku emise se skutečnou dráhou (viz
  // `project_cam-shared-residual-model-next`), ne další podmínka tady.
  // Vrací polohu DRÁHY (středu nosu), ne povrch: odběratelé z ní staví KOTVU
  // RAMPY, tedy místo, kam nástroj postaví programovaný bod — a ten leží
  // o rádius nosu nad plochou, kterou řeže. Bez `noseLiftL` sedí kotva
  // rovnou na povrchu, takže se k ní sjíždí `vůle + R` KOLMO (u R 5 šest
  // milimetrů) — opakovaný nález uživatele „kolmý vjezd, nemám 90°
  // zanořování".
  const offsetStockTopXAtZ = (z) => topXOnLoop(stockLoopOffsetL, z);

  // Sken překážek a konce rovných úseků — viz ops/long/runScan.js.
  const { pocketBestX, dzScan, blockedAt, refineEngageZ, straightRunEndZ, stockRunEndZ, stockRunBackZ } =
    makeRunScan({ offsetXAt, stockLoopOffsetFullL });

  // ── Stojí na téhle hloubce v tom Z-okně vůbec materiál? ──────────────
  // `scan` v hloubkové smyčce hledá volné intervaly JEN proti hotovní
  // kontuře; polotovar ÚMYSLNĚ ignoruje, aby průchod směl přeletět mezeru
  // v odlitku (viz komentář u `scan`). Kdo ale průchodem POSOUVÁ, musí si
  // ověřit, že mu pod nástrojem vůbec něco zůstalo — jinak vyjede dráha
  // vzduchem. Dnes to potřebuje hlídání boční hrany destičky, které tahá
  // kotvu rampy doleva (viz ops/long/insertFlankGuard.js).
  //
  // Měří se PLÁNOVACÍ (vůlí-posunutou) siluetou: přídavek X/Z je v zadání
  // právě proto, že odlitek MŮŽE být až u té čáry. Prahem je `dzScan` —
  // týž, kterým emise zahazuje průchody, co „nic neuříznou"; jen se přiloží
  // na délku ZÁBĚRU místo na délku okna. Stačí materiál kdekoli v okně:
  // přeletět mezeru uvnitř průchodu se dál smí.
  //
  // ── STŘED NOSU × POVRCH (oprava 16. 9. 2026) ───────────────────────────
  // `X` je poloha DRÁHY (střed nosu), silueta mluví o POVRCHU — u kulaté
  // destičky se ty dvě soustavy liší o `noseLiftL` (rádius nosu). Bez toho
  // se otázka ptala „sahá materiál až ke STŘEDU nosu?", jenže ŘEŽE BŘIT,
  // který je o rádius níž. U R 10 z toho plynulo, že průchod, který reálně
  // ubírá (emise ho sama značí `; Přejezd materiálem posuvem` a model úběru
  // na něm naměří desítky mm²), se hlásil jako „jede VZDUCHEM". Proto ten
  // sloupec seděl na nule jen u polygonu (`noseLiftX = 0`) a rostl
  // s rádiusem: R 5 → 4, R 8 → 13, R 10 → 14 „vzduchových" průchodů.
  // Sousední `stockZRangeAt` (výš) i `stockCrossingsAt`
  // (`long/intervalScan.js`) tenhle člen odečítají odjakživa — tahle funkce
  // jako jediná ne. Viz [[project_cam-tool-centre-vs-surface]].
  const intervalHasStock = (X, zHi, zLo, ramp) => {
    if (!stockLoopOffsetL) return true;
    const h = Math.max(dzScan / 4, 0.01);
    const span = (zA, zB, xAt) => {
      let run = 0, best = 0;
      for (let z = zA; z <= zB + 1e-9; z += h) {
        const top = offsetStockTopXAtZ(z);
        if (top !== null && top >= xAt(z) - noseLiftL - 1e-9) { run += h; if (run > best) best = run; }
        else run = 0;
      }
      return best;
    };
    if (span(zLo, zHi, () => X) >= dzScan) return true;
    // RAMPA TAKY ŘEŽE. `G1 … ; Rampa 15.0°` je posuvová dráha, ne přejezd —
    // krok, jehož ROVNÝ úsek nic nebere, může mít celou hodnotu v rampě.
    // Týž vzor jako u dojezdu (docs/cam-pravidla-drah.md §7.2: „celá hodnota
    // takového kroku je v DOJEZDU, ne v řezu"), jen na druhém konci průchodu.
    //
    // Nález uživatele 7. 9. 2026: první verze téhle kontroly rampu neuměla,
    // zahodila celý průchod i s ní a uživatel viděl, že po posledním kuželu
    // *„nesjelo to po rampě… není tam dráha, ale jenom tečkovaná čára"*.
    if (!ramp || !Number.isFinite(ramp.x0) || !Number.isFinite(ramp.z0)) return false;
    const dz = ramp.z0 - zHi;
    if (!(Math.abs(dz) > 1e-9)) return false;
    const dx = ramp.x0 - X;
    const zA = Math.min(ramp.z0, zHi), zB = Math.max(ramp.z0, zHi);
    return span(zA, zB, (z) => X + dx * ((z - zHi) / dz)) >= dzScan;
  };

  // ── Kde smí ZAČÍT zanořovací rampa (strop podle držáku) ───────────────
  // Vjezd průchodu se dosud řídil jen tím, kde na dané hloubce začíná
  // polotovar (passEntryZ), plus ručním „Startem rozsahu Z" (📐). U odlitku,
  // kde NAPRAVO od obráběné zóny stojí hrb (velký průměr), byla kotva rampy
  // na povrchu TOHO hrbu — rampa odtud na hloubku vyšla desítky mm dlouhá,
  // nevešla se do intervalu a celý průchod se zahodil. Menší průměry pak
  // zůstaly nehrubované a obejít se to dalo jen ručním posunutím Startu
  // rozsahu Z doleva, až za hrb (reálný nález na díle uživatele).
  //
  // Tenhle helper takové místo najde sám: nejpravější Z, kde
  //   (a) nástroj stojí na povrchu (vůlí-posunutá silueta = „tečkovaná"
  //       offsetová čára, Přídavek X/Z polotovaru) a rampa odtud na hloubku
  //       ještě dosáhne nad dno intervalu,
  //   (b) vedle se vejde DRŽÁK — v celém svém axiálním dosahu od špičky
  //       (+ HOLDER_STOCK_GAP volného prostoru) nestojí materiál VYŠŠÍ, než
  //       je povrch v místě vjezdu.
  // Výsledek se pak zanořuje rampou úplně stejně jako vjezd na hranici
  // rozsahu Z — sdílí s ním i celý řetěz kotev (entryRampAnchor níž).
  const T = makeDepthTabs({ prms, stockLoopOffsetFullL, passes });
  const { DZ_CAP, holderLoopL, capZ0, capTab,
    stockTopTab, newFloorTab, notePassInto, syncCutFloor } = T;
  // Polygonový model zbytku pro hlídání držáku — viz ops/long/residualGuard.js.
  const { orderAware, residHolderL, residEntryArea, plungeHolderFitsAt, entryHolderArea } =
    makeResidualGuard({ prms, stockPathSegments, stockLoopOffsetFullL, holderLoopL, passes,
      offsetStockTopXAtZ, step });
  // Vejde se držák? — viz ops/long/holderFit.js.
  const { residTopAt, holderFitArea, ownCutOf, holderFitAreaAlong,
    holderFitsAt } = makeHolderFit({ T, prms, noseLiftX: noseLiftL });
  // Kotva vjezdu a rampa — viz ops/long/entryRamp.js.
  const { holderEntryCapZ, holderEntryReachZ, stockEntryRamp, findRampOutTarget,
    findSteepCorner, rampClearOfContour } = makeEntryRamp({ T, holderFitsAt, stockLoopOffsetL, stockLoopOffsetFullL, plungeDirL,
      effPlungeTanL, rangeZLoL, offsetXAt, blockedAt, noseLiftX: noseLiftL, noseR: ins.cornerR || 0, step });

  // Ořez sledování kontury obálkou držáku — viz ops/long/holderTrim.js.
  const { holderTrimLeadIn, holderTrimLeadOut } = makeHolderTrim({ holderClampZEnd, onLeadOutTrim: (lo, i) => holderBlockedDepths.noteLeadOutTrim(lo, i, step) });
  let plungeShallowed = 0;
  let deferredHolderSkips = 0;
  // Kapsové průchody bez rampy i bez nájezdu — viz `noEntrySkips` v pocketPass.js.
  let noEntrySkips = 0; const skipZones = [];   // kde se vynechalo (ops/long/skipZones.js)
  // Vrstvy zahozené pravidlem „kolmé zanoření je zakázané" (ops/long/openPass.js).
  // Objekt, ne číslo — `emitOpenInterval` do něj zapisuje zevnitř.
  const skipCounters = { plungeForbidden: 0, plungeOff: 0, zones: [] };

  // ── Upichovák (parting) v podélném hrubování ──
  // Zanoření je svislé a tělo plátku (šířka wIns) zasahuje od programovaného
  // bodu (střed rádiusu levého rohu) DOPRAVA. Roh kapsy se neurčuje sklonem
  // kontury (findPlungeCorner s tan90° nikdy nenajde), ale pravým okrajem
  // kapsy posunutým o (w−2r) — druhý rádius plátku pak přesně lícuje pravou
  // stěnu. Sjezdy/dojezdy po kontuře jedou po OBÁLCE (viz post-process níže).
  const isParting = ins.cutsFullWidth;
  const wInsL = isParting ? ins.widthZ : 0;
  const rInsL = isParting ? ins.cornerR : 0;
  const w2RL = isParting ? ins.flatSpanZ : 0;
  // Bez „Hrub. bez schodků": upichovák bere jen jednou stranou — žádné
  // sledování kontury (leadIn/leadOut/dokončení kapsy), jen svislé zápichy
  // a jízda v Z; schodky zůstávají.
  const partingNoDress = isParting && !prms.noStepRoughing;
  let partingNarrowPockets = 0;
  // Kapsy, jejichž DNO leží v tvrdé obálce držáku (dobrání se vynechá).
  let pocketHolderSkips = 0;
  // Kapsy, do kterých se mezi stěny nevejde DRŽÁK (clamp.span) — vynechané.
  // Hloubky, na kterých obálka DRŽÁKU něco zastavila. Tiché zahození je
  // horší než samo vynechání: uživatel nepozná, jestli jde o fyzikální mez
  // (držák se prostě nevejde), nebo o chybu — a hledá to v geometrii
  // (reálný nález: pravá strana part-13-zleva-flange, 17 průchodů pryč bez
  // jediného hlášení; jeden z counterů se dokonce plnil, ale nikdo ho
  // nehlásil — osiřel).
  //
  // Počítají se HLOUBKY, ne pokusy: zastavený interval ještě neznamená
  // ztrátu — táž hloubka bývá obsloužena jiným intervalem nebo přeskenováním
  // (na range-end-leadout dělalo počítání pokusů 17 „vynechaných průchodů",
  // ačkoli reálně chyběly 4). Ztráta = hloubka, na které nakonec NEVZNIKL
  // žádný průchod; vyhodnotí se až po smyčce proti skutečně vydaným
  // průchodům, takže na tom nezávisí, kolika `continue` se tam došlo.
  const holderBlockedDepths = new BlockedDepths();   // + kde (zóny varování, ops/long/skipZones.js)
  // Z-ZÓNY, které obálka držáku zahodila celé. Počítání po HLOUBKÁCH
  // (holderBlockedDepths výš) tuhle ztrátu neuvidí: stačí, aby táž hloubka
  // vydala průchod někde jinde, a zóna zmizí bez jediného slova — přesně tak
  // se u dílu uživatele potichu vypařila CELÁ pravá strana (Z 265→367,
  // 101 mm), protože držák by musel přes klín, na který nedosáhne destička.
  // Vyhodnotí se až proti skutečně vydaným průchodům (níž), aby zóny
  // dobrané dojezdem („bez schodků" sledování obrysu) nehlásily falešně.
  const holderDroppedZones = [];

  // Navázání: předchozí průchod končí přesně v bodě, odkud začíná leadIn
  // dalšího → nesmí odskočit (žádný zbytečný trojúhelník odskok+návrat),
  // plynule pokračuje po kontuře. Sdíleno kapsovou větví i fallbacky.
  const linkToPrev = (leadIn) => {
    const prevPass = passes[passes.length - 1];
    if (prevPass && prevPass.type === 'long' && !prevPass.contourLeadOut && leadIn.length > 0
        && Math.abs(prevPass.zEnd - leadIn[0].z1) < 0.05
        && Math.abs(prevPass.x - leadIn[0].x1) < step + 0.1) {
      prevPass.noRetract = true;
    }
  };

  // Najde bod na offsetPath, kde sklon dX/dZ ve směru jízdy (klesající Z)
  // dosáhne úhlu zanoření effPlungeDegL — odtud se opouští kontura a
  // jede se rampou na currentX. Skenuje od zFrom dolů k zStop. Vrací
  // {x,z}, nebo null, pokud sklon prahu nikdy nedosáhne.
  const findPlungeCorner = (zFrom, zStop) => {
    const h = 0.05;
    for (let z = zFrom; z > zStop + h; z -= h) {
      const xa = offsetXAt(z), xb = offsetXAt(z - h);
      if (xa === null || xb === null) continue;
      const slope = (xa - xb) / h;
      if (slope >= effPlungeTanL) return { x: xa, z };
    }
    return null;
  };

  // ── Dobírání kapsy „najednou" (pocketFinishAtOnce) ──
  // Když je zapnuté, kapsa se vykope celá hned (viz blok níže), a její
  // Z-zóna se zapíše sem. Hlavní smyčka hloubek X pak tutéž kapsu už
  // nezpracovává (přeskočí pocket-interval, jehož střed leží v zóně) a
  // otevřené průchody do ní nezajíždějí (leadOut se ořízne na vršek zóny).
  // DŮLEŽITÉ: blockedAt() je VŽDY čistá geometrie (žádné „potlačení"
  // uvnitř) — jinak by se kapsa jevila jako otevřená a otevřený řez by ji
  // pohltil do jednoho dlouhého průjezdu skrz materiál.
  const pocketDoneRanges = [];
  // Rohy strmé stěny, které už dojezd „bez schodků" (otevřený vjezd, idx===0)
  // sám sešel rampou dolů (viz findSteepCorner/findRampOutTarget níž). Kapsa
  // za bossem na HLUBŠÍ hloubce narazí na TENTÝŽ roh znovu (roh je vlastnost
  // obrysu, nezávislá na currentX) — bez téhle evidence by ho sledovala
  // (contourLeadIn) a rampovala odznova, i když tu stěnu už jednou prošel
  // jiný průchod (reálný nález na díle uživatele — doslovný duplicitní
  // úsek G-kódu). Tolerance 2 mm (roh se s hloubkou nepatrně posouvá).
  const rampedOutCorners = [];
  // reachedX = hloubka (X), na kterou ramp-out od tohoto rohu skutečně
  // sjel (rampTarget.x). Suppress smí platit jen když ramp POKRYL i
  // hloubku AKTUÁLNĚ zpracovávaného průchodu (reachedX <= depthX) — jinak
  // by se roh mylně považoval za "hotový" i po velkém skoku hloubek
  // (několik depthIdx bez viditelné kapsy za bossem), kde ramp sjel jen o
  // kousek (typicky jeden krok) a zbytek stěny až k aktuální hloubce
  // zůstal neobrobený (reálný nález na díle uživatele: schod bez dojezdu —
  // kapsa se kvůli téhle shodě celá potlačila, i leadOut otevřeného řezu
  // ustoupil ve prospěch téže — potlačené — kapsy).
  const cornerAlreadyRampedOut = (cx, cz, depthX) =>
    rampedOutCorners.some(c => Math.abs(c.x - cx) < 2 && Math.abs(c.z - cz) < 2 && c.reachedX <= depthX + 0.5);

  // Kolik by průchod uřízl navíc proti už naplánovaným — viz ops/long/alreadyCut.js.
  const { newCutArea, cutStats } = makeAlreadyCut({ T, noseLiftX: noseLiftL });

  // Hledání intervalů na hloubce — viz ops/long/intervalScan.js.
  const { stockCrossingsAt, passEntryZ, scanIntervals, scan,
    counters: scanCounters } = makeIntervalScan({
      // `ladderPlanTopX` (= planTopX + rádius nosu) je tu ZÁMĚRNĚ: booleovská
      // větev z něj staví STROP obdélníkového obalu, ze kterého se krájejí
      // vrstvy. Strop v souřadnicích POVRCHU zahodí právě ty hloubky, kde nos
      // leží nad polotovarem a bere první třísku — posloupnost pak sice
      // začínala správně, ale sken jí horní vrstvy smazal a první tříska
      // zůstala `ap + R` (viz `noseLiftX` v cam/inserts/).
      prms, offsetXAt, holderClampZEnd, stockLoopL, stockLoopOffsetL,
      planTopX: planTopX + noseLiftL, noseLiftX: noseLiftL,
      isParting, wInsL, rInsL, dzScan,
      blockedAt, refineEngageZ,
      holderBlockedDepths, onEntryShift: (x, zFrom, zTo) => noteEntryShiftStrip(holderDroppedZones, stockTopTab, DZ_CAP, zTo, zFrom, x) });

  // Z-rozsah dílu (kontury) — hranice úseků mimo něj nic nedělí (regions.js).
  // Přídavek Z je v tom proto, že offsetová čára končí o něj za konturou.
  const partZRange = (() => {
    const wp = ctx.worldPoints;
    if (!Array.isArray(wp) || wp.length < 2) return null;
    let lo = Infinity, hi = -Infinity;
    for (const p of wp) {
      if (!Number.isFinite(p.zReal)) continue;
      if (p.zReal < lo) lo = p.zReal;
      if (p.zReal > hi) hi = p.zReal;
    }
    if (!(hi > lo)) return null;
    const pad = Math.max(+prms.allowanceZ || 0, 0) + 1e-6;
    return { zLo: lo - pad, zHi: hi + pad };
  })();

  // Úseky (pravidlo 1: pata čáry zanoření, která vyjede z materiálu) a jejich
  // pořadí — ops/long/regions.js.
  const { computeRegions } = makeRegions({
    prms, depths: depthsAll, offsetXAt, interferenceGuides,
    stockLoopFullL, stockZRangeAt, partZRange,
  });
  const _regions = computeRegions();
  // Hranice úseku podle pravidla 1 platí na každé hloubce — kromě stěny
  // upichováku: NAD jejím vrcholem (`surf`) hranice neplatí a vrstva jde
  // vcelku. (Dřívější rozpouštění nad hrbem / v kůře údolí patřilo k dělení
  // uprostřed hrbu a údolí, zrušenému 24. 9. 2026.) Ptá se i planCheck.js.
  const edgeDissolved = (surf, kind, zEdge, depthX) =>
    Number.isFinite(surf) && depthX > surf + 0.01;
  const _geoRegions = _regions.slice().sort((a, b) => (b.zHi ?? Infinity) - (a.zHi ?? Infinity));
  const _geoIdx = new Map(_geoRegions.map((r, i) => [r, i]));
  // Dolní mez okna: rozpuštěná hranice pustí okno do sousedního úseku — ale
  // jen po PRVNÍ hranici, která drží.
  const regionFloorZ = (region, depthX) => {
    let walk = region;
    while (walk && walk.zLo !== -Infinity && edgeDissolved(walk.zLoSurf, walk.zLoKind, walk.zLo, depthX)) {
      walk = _geoRegions[(_geoIdx.get(walk) ?? -1) + 1];
    }
    return walk ? walk.zLo : -Infinity;
  };

  // ── PRŮSEČÍKY POLOTOVARU PRO KRUŽNICI NOSU (kulatá, 26. 9. 2026) ─────────
  // Plánovací silueta polotovaru rozšířená o rádius nosu (Minkowského součet
  // s kružnicí R): střed nosu na hloubce X je v ní právě tehdy, když se
  // kružnice nosu dotýká polotovaru. `stockCrossingsAt` se ptá jen na sloupec
  // pod SPODKEM nosu — materiál vedle (za stěnou, kde vrstva končí) nevidí,
  // přestože ho bok destičky bere. Nález uživatele 26. 9. 2026 (zleva, úsek
  // 2): blok Z 196…205 za stěnou drážky vzala až vrstva X 25,595 bokem
  // nosu najednou, vrstvy 38,1 … 28,1 nad ní chyběly.
  let _stockCircleLoop;
  const stockCrossingsCircleAt = (X) => {
    if (_stockCircleLoop === undefined) {
      _stockCircleLoop = null;
      try {
        const off = stockLoopOffsetL ? polyOffset([stockLoopOffsetL], noseLiftL) : null;
        if (off && off.length) _stockCircleLoop = off.slice().sort((u, v) => v.length - u.length)[0];
      } catch { _stockCircleLoop = null; }
    }
    if (!_stockCircleLoop) return [];
    const zs = [];
    const L = _stockCircleLoop, n = L.length;
    for (let i = 0; i < n; i++) {
      const a = L[i], b = L[(i + 1) % n];
      if ((a.x <= X && b.x > X) || (b.x <= X && a.x > X)) zs.push(a.z + (b.z - a.z) * ((X - a.x) / (b.x - a.x)));
    }
    zs.sort((p, q) => q - p);
    return zs;
  };
  // ── NÁJEZD PO KONTUŘE JEN POD MĚLČÍ VRSTVOU (kulatá, 26. 9. 2026) ───────
  // Část nájezdu nad předchozí vrstvou jede po kontuře, kterou mělčí vrstvy
  // už obrobily — posuv vzduchem (pravidlo 5): nález uživatele 26. 9. 2026,
  // poslední vrstva ve vybrání R 24,5 sjížděla k nájezdu 3,4 mm posuvem.
  // Zkrátí se na ocas pod `xTop`, ale jen když jeho začátek leží na dráze,
  // kterou už projel dřívější průchod (tam je nad ním jistě obrobeno —
  // jinak by k němu sjezd shora jel do materiálu, pravidlo 6).
  const pathNear = (q, xs, zs, tol) => {
    const segs = [];
    if (q.ramp) segs.push({ x1: q.ramp.x0, z1: q.ramp.z0, x2: q.x, z2: q.zStart });
    segs.push({ x1: q.x, z1: q.zStart, x2: q.x, z2: q.zEnd });
    for (const g of (q.contourLeadIn || []).concat(q.contourLeadOut || [])) segs.push(g);
    for (const g of segs) {
      if (!Number.isFinite(g.x1) || !Number.isFinite(g.z1) || !Number.isFinite(g.x2) || !Number.isFinite(g.z2)) continue;
      const arc = g.type === 'arc' && Number.isFinite(g.startAngle) && Number.isFinite(g.endAngle);
      const n = Math.max(2, Math.ceil(Math.hypot(g.x2 - g.x1, g.z2 - g.z1) / 0.05 - 1e-9));
      for (let j = 0; j <= n; j++) {
        const t = j / n;
        let x, z;
        if (arc) { const an = g.startAngle + (g.endAngle - g.startAngle) * t; x = g.cx + Math.sin(an) * g.r; z = g.cz + Math.cos(an) * g.r; }
        else { x = g.x1 + (g.x2 - g.x1) * t; z = g.z1 + (g.z2 - g.z1) * t; }
        if (Math.hypot(x - xs, z - zs) <= tol) return true;
      }
    }
    return false;
  };
  let regionMarkForTrim = 0;
  const trimLeadInTails = (from, xTop) => {
    if (!Number.isFinite(xTop)) return;
    for (let i = from; i < passes.length; i++) {
      const p = passes[i];
      if (!p || p.type !== 'long' || !Array.isArray(p.contourLeadIn) || p.contourLeadIn.length === 0) continue;
      const li = p.contourLeadIn;
      const tail = leadInTail(li, xTop);
      if (!tail || (tail.length === li.length && tail[0].x1 === li[0].x1 && tail[0].z1 === li[0].z1)) continue;
      const xs = tail[0].x1, zs = tail[0].z1;
      let covered = false;
      for (let k = regionMarkForTrim; k < from && !covered; k++) {
        const q = passes[k];
        if (q && q.type === 'long' && Number.isFinite(q.x) && pathNear(q, xs, zs, 0.1)) covered = true;
      }
      if (!covered) continue;
      p.contourLeadIn = tail;
      p.leadInTrimmed = true;
    }
  };
  // ── PRAVIDLO 7 JEDNÍM POSTUPEM (klíč plátku `rule7Layers`, ops/long/rule7Layers.js; `prms.rule7Layers === false` = starý postup)
  if (ins.rule7Layers && prms.rule7Layers !== false) {
    // Polotovar až k NEPOSUNUTÉMU konci rozsahu: střed nosu končí na zLoCut, bok nosu sahá dál (klín u stěny, 11. 12. 2026).
    const r7Ext = !!(machiningRangeIn && rangeClipZ && machiningRangeIn.zLo < rangeClipZ.zLo - 1e-6);
    const r7Loop = r7Ext ? offsetLoopOf(clipLoopToRange(stockLoopFullL, { zLo: machiningRangeIn.zLo, zHi: rangeClipZ.zHi })) : stockLoopOffsetL;
    let sZLo = Infinity, sZHi = -Infinity;
    // Konce CELÉHO polotovaru — hranice rozsahu uprostřed materiálu se nerozšiřuje.
    for (const p of stockLoopOffsetFullL || stockLoopOffsetL || []) { if (p.z < sZLo) sZLo = p.z; if (p.z > sZHi) sZHi = p.z; }
    const pad = noseLiftL + (stockClearanceIsZero(prms) ? 0 : stockClearances(prms).z) + 1;
    genRule7Layers({
      passes, step, offsetXAt, traceOffsetPath, foundErrors,
      // Na konci POLOTOVARU (ne na hranici úseku uprostřed materiálu) oblast
      // pokračuje do vzduchu o R + vůli, ať vrstva začne tam, kde se kružnice
      // nosu materiálu ještě nedotýká (rozsah úseku končí jen 5 mm za ním).
      regions: _regions.map(r => {
        let zHi = Math.min(r.zHi, rangeClipZ ? rangeClipZ.zHi : Infinity);
        let zLo = Math.max(r.zLo, rangeClipZ ? rangeClipZ.zLo : -Infinity);
        if (!(zHi < sZHi - 1e-6)) zHi = sZHi + pad;
        if (!(zLo > sZLo + 1e-6)) zLo = sZLo - pad;
        // Dolní mez je HRANICE ÚSEKU (pravidlo 1) — ne ruční konec rozsahu 📐
        // uprostřed úseku. Jen přes hranici úseku smí pokračovat řetěz
        // zanoření (pravidlo 14, `continueChainBeyond` v rule7Layers.js).
        // (porovnává se NEposunutý rozsah — posun o přesah plátku z hranice
        // úseku nedělá ruční konec rozsahu)
        const sectionLo = !(machiningRangeIn && machiningRangeIn.zLo > r.zLo + 0.5);
        return { zHi, zLo, sectionLo };
      }).filter(r => r.zHi > r.zLo + 0.1),
      depthsFor: (zLo, zHi) => {
        const top = loopTopXIn(r7Loop, r7Ext && Math.abs(zLo - rangeClipZ.zLo) < 1e-6 ? machiningRangeIn.zLo : zLo, zHi);
        return top === null ? [] : buildDepths(top, top);
      },
      stockLoop: r7Loop, stockLoopFull: stockLoopOffsetFullL, noseR: noseLiftL, plungeTan: effPlungeTanL, holderClamp: holderClampZEnd, wallPlunge: wallPlungeOn(prms),
      // Držák do polotovaru ani o kousek (pravidlo uživatele 25. 9. 2026) — přísně 0,05 mm².
      // Vjezd pravidla 7 se měří v POLOHÁCH po 2 mm, validátor plochu, kterou
      // držák za celý pohyb PŘEJEDE (tolerance 0,5 mm² na blok) — u stěny hrbu
      // 0,19 mm² v poloze = 0,7 mm² přejeté (díl (6), úsek 2). Proto přísněji.
      residEntryArea: orderAware ? residEntryArea : null, entryTol: 0.05, newCutArea, cutStats,
      clearX: stockClearanceIsZero(prms) ? 0 : stockClearances(prms).x,
      // Nakreslený (ne offsetový): s offsetovou čárou zde vznikly rampy vzduchem
      // a vrstvy před čelem (part-22, cam-stock-zero-dimension), pás se ubere i tak (31. 10. 2026).
      stockLoopRaw: stockLoopFullL,
      clearZ: stockClearanceIsZero(prms) ? 0 : stockClearances(prms).z,
      // Nejnižší střed nosu, který dosud projel sloupcem z (podlaha vydaných průchodů).
      floorAt: (z) => {
        T.syncCutFloor();
        const tab = T.cutFloorTab, i = Math.round((z - T.capZ0) / T.DZ_CAP);
        return tab && i >= 0 && i < tab.length ? tab[i] : Infinity;
      },
    });
    // 0° = bez zanořování i pro vrstvy pravidla 7: zbude jen vjezd ze vzduchu vodorovně (pravidlo 10, bod 2).
    if (plungeDisabled(prms)) { applyPlungeZero({ passes, passesAtStart, skipCounters, step, noseLiftL, offsetStockTopXAtZ, blockedAt, T }); plungeZeroWarning(skipCounters, foundErrors); }
    clampFrontHolderEnds({ passes, prms, stockPathSegments, seedLoop: stockLoopOffsetFullL, foundErrors }); return;   // přední část držáku (pravidlo 2)
  }
  for (const _region of _regions) {
  // ── VLASTNÍ ŽEBŘÍK HLOUBEK TOHOTO ÚSEKU (viz buildDepths výš) ──────────
  const _zHiR = Math.min(_region.zHi, rangeClipZ ? rangeClipZ.zHi : Infinity);
  const _zLoR = Math.max(_region.zLo, rangeClipZ ? rangeClipZ.zLo : -Infinity);
  // Kotvou je OFFSETOVÁ čára úseku (tam končí materiál) — mřížka pak jde po
  // přesných `ap` a skim vrstva je zbytečná (degeneruje na nulu). Bez
  // offsetové smyčky (Clipper selhal) se dopočte z vůle X.
  const _regRawTop = loopTopXIn(stockLoopL, _zLoR, _zHiR);
  const _regPlanTop = loopTopXIn(stockLoopOffsetL, _zLoR, _zHiR)
    ?? (_regRawTop === null ? null : _regRawTop + clrXPlanL);
  // NAD STĚNOU UPICHOVÁKU patří hloubky úseků pod ní TOMUHLE úseku (hranice
  // tam neplatí, `edgeDissolved`) — žebřík proto musí začít na nejvyšším
  // místě i těch připojených úseků, ne jen svého. Jinak je nevzal nikdo a
  // první vrstva prošla pod nimi (part-20: tříska 19 mm, X 46 pod X 65).
  // SPOLEČNÝ ŽEBŘÍK celé skupiny úseků spojených stěnou upichováku (nahoru
  // i dolů): úsek POD stěnou pokračuje v téže mřížce, na které skončil úsek
  // nad ní. S vlastním žebříkem od svého vrchu se krok na švu rozešel
  // (part-18: X 32,545 → 29,381 = 3,164 mm při ap 3; díl uživatele 2,66 při
  // ap 2,5) — tlustší vrstva a vynechané kapsy za čelem (vjezd > ap).
  let _kLo = _geoIdx.get(_region), _kHi = _kLo;
  if (_kLo !== undefined) {
    while (_kHi > 0 && Number.isFinite(_geoRegions[_kHi].zHiSurf)) _kHi--;
    while (_kLo < _geoRegions.length - 1 && Number.isFinite(_geoRegions[_kLo].zLoSurf)) _kLo++;
  }
  let _grpTop = _regPlanTop;
  for (let k = _kHi; k !== undefined && k <= _kLo; k++) {
    const nb = _geoRegions[k];
    if (nb === _region) continue;
    const t = loopTopXIn(stockLoopOffsetL, Math.max(nb.zLo, rangeClipZ ? rangeClipZ.zLo : -Infinity),
      Math.min(nb.zHi, rangeClipZ ? rangeClipZ.zHi : Infinity));
    if (t !== null && (_grpTop === null || t > _grpTop)) _grpTop = t;
  }
  let depths = _grpTop === null ? depthsAll : buildDepths(Math.max(_grpTop, gridTopX ?? -Infinity), Math.max(_grpTop, gridTopX ?? -Infinity));   // kroky „Nepřejíždět mezi hrby": mřížka celého úseku
  if (depths.length === 0) continue;
  // Schodová evidence obálky držáku platí v rámci jednoho regionu —
  // jiný region hrubuje jinou stěnu, jeho schody sem nepatří.
  if (holderClampZEnd && holderClampZEnd.resetStair) holderClampZEnd.resetStair();
  // Strmé stěny, kde rampa (viz níž) byla oříznuta na currentX (Hloubka
  // ap) — po skončení hloubkové smyčky TOHOTO regionu se sem doplní
  // dokončovací zákrok, který strmou stěnu dorampuje na její původní
  // (neořízlý) cíl, než se přejede na další region (reálný nález na díle
  // uživatele: bez toho zůstal klín materiálu pod ořízlou rampou navždy
  // neobrobený — nic dalšího už tam nezajíždí).
  const pendingRampCompletions = [];
  // Paměť přímek zanoření — viz ops/long/plungeLines.js.
  const { plungeLineRuns, notePlungeRun, plungeRunCovers } =
    makePlungeLines({ effPlungeTanL });
  // Začátek průchodů TOHOTO regionu — odložené zanoření se řadí na konec
  // svého regionu, ne až za celý program (viz konec smyčky regionů).
  const regionMark = passes.length;
  regionMarkForTrim = regionMark;
  // Vjezd na hranici rozsahu Z (machiningRange.zHi): kotva rampy se
  // ŘETĚZÍ mezi hloubkami (viz níž), ne restartuje pokaždé od povrchu —
  // jinak by každá hlubší vrstva znovu rampovala i tu ČÁST, kterou už
  // vyřízla vrstva PŘEDCHOZÍ (reálný nález na díle uživatele — druhá
  // rampa mířila zpátky nad povrch místo napojení na konec první).
  let entryRampAnchor = null;
  // Jakmile řetěz narazí na hranici (kontura/blokace), zbytek MÉNĚ než
  // Hloubka (ap) do skutečné cílové kontury se dořeže jedním kratším
  // krokem (níž), ne zahodí — pak se řetěz uzavře (nezkoušet znovu na
  // každé další, ještě hlubší vrstvě).
  let entryRampClosed = false;
  // Stojí nástroj OPRAVDU na kotvě řetězu? `pocketReposition` emituje přesun
  // z AKTUÁLNÍ polohy uvnitř kapsy (odskok → G0 Z → sjezd), ne nájezd zvenčí —
  // je bezpečný jen tehdy, když je kotva koncem PRÁVĚ VYDANÉHO průchodu.
  // Řetěz vjezdové rampy běží napříč hloubkami, takže se mezi jeho kroky může
  // vklínit průchod odjinud (typicky zanoření do kapsy na téže hloubce). Pak
  // kotva osiří a týž rychloposuv vede skrz stojící materiál — v takovém
  // případě se krok vydá jako normální vjezd (rampa od kotvy zůstává, jen se
  // k ní najede zvenčí). Hlídá tests/cam-ramp-chain.test.js.
  const chainTipIs = (anchor) => {
    const last = passes[passes.length - 1];
    return !!last && last.zStart !== undefined
      && Math.abs(last.x - anchor.x) < 0.01 && Math.abs(last.zStart - anchor.z) < 0.01;
  };
  // ── Obálka DRŽÁKU pro kapsový SPAN (Fáze 3b) ───────────────────────────────
  // Scan intervaly kapes vědomě neořezává (`holderClampZEnd` platí pro
  // jednostranně otevřený řez), takže by se do kapsy mezi dvě stěny pustil celý
  // interval a držák by se opřel o stěnu nad sebou. `clamp.span` vrací okno,
  // kam se držák mezi stěny opravdu vejde; null = kapsa je pro něj moc úzká
  // (patří jinému nástroji, ne podélnému hrubování).
  // MUSÍ se volat na KAŽDÉM místě, kde se kapsový interval bere ze `scan()` —
  // tedy i uvnitř bursteu „dobrat kapsu najednou", který si intervaly na každé
  // nové hloubce skenuje ZNOVU. Bez toho burst sjížděl ap po ap do kapsy širší
  // než držák a opíral se o stěnu (naměřeno na tests/cam-holder: 7 kolizí,
  // 12–32 mm² každá).
  const holderSpanClamp = (X, iv) => {
    if (!iv || !iv.blocked || !holderClampZEnd || !holderClampZEnd.span) return iv;
    const sp = holderClampZEnd.span(X, iv.zStart, iv.zEnd);
    if (!sp) return null;
    const out = { ...iv, zStart: Math.min(iv.zStart, sp.zStart), zEnd: Math.max(iv.zEnd, sp.zEnd) };
    return (out.zStart - out.zEnd < dzScan) ? null : out;
  };
  // Nejmělčí… vlastně naposledy ÚSPĚŠNÁ hloubka tohohle regionu — proti ní se
  // pozná, že posloupnost přestřelila nedosažitelnou hranici (viz uzavírací
  // vrstva na konci hloubkové smyčky).
  let lastDepthWithPasses = null;
  // Dna, která už se do žebříku vložila (viz „POSLEDNÍ VRSTVA NA DNĚ" níž).
  const floorsDone = new Set();
  // Dna mezi `currentX` a poslední vrstvou — viz ops/long/floorLayers.js.
  const collectFloors = (currentX, regZLo, regZHi, bowl) => collectFloorsAt({ currentX, regZLo, regZHi, bowl,
    passes, regionMark, lastDepthWithPasses, offsetXAt, offsetPath, floorsDone, dzScan });
  // Okno dna → jen v něm jede poslední vrstva (viz „POSLEDNÍ VRSTVA NA DNĚ").
  const floorWin = new Map();
  // ŘETĚZ ZANOŘENÍ OD HRANICE ROZSAHU NAVÁŽE NA VRSTVU, KTEROU JEL JINÝ VJEZD
  // (12. 10. 2026). Otevřený průchod si vjezd někdy postaví sám — kus za
  // vzduchovou mezerou (`airEntry`, čerstvý stav řetězu) nebo nájezd rampou
  // z povrchu (openPass.js) — a řetěz od hranice rozsahu (`entryRampAnchor`)
  // přitom zůstane na staré kotvě. Další hloubka z ní rampou nedosedla, vrstva
  // vypadla a uzavírací krok vydal hotovou vrstvu podruhé (part-11 zleva
  // u čelistí: X 29,566 dvakrát, pod ní nic). Když nový průchod na téže hloubce
  // pokrývá místo, kam by přímka zanoření z kotvy dosedla, kotva se posune na
  // jeho začátek — řetěz pak pokračuje z něj.
  const advanceChainOver = (from, X) => {
    if (!entryRampAnchor || entryRampClosed || passes.length <= from) return;
    const anchorDepthX = entryRampAnchor.x - (entryRampAnchor.first ? anchorLiftL - noseLiftL : 0);
    if (!(entryRampAnchor.x > X + 0.05 && anchorDepthX - X <= step + 0.05)) return;
    const zLand = entryRampAnchor.z - (entryRampAnchor.x - X) / effPlungeTanL;
    for (let i = passes.length - 1; i >= from; i--) {
      const q = passes[i];
      if (!q || q.type !== 'long' || Math.abs(q.x - X) > 1e-6
          || !Number.isFinite(q.zStart) || !Number.isFinite(q.zEnd)) continue;
      if (zLand <= Math.max(q.zStart, q.zEnd) + dzScan && zLand >= Math.min(q.zStart, q.zEnd) - dzScan) {
        entryRampAnchor = { x: X, z: q.zStart, first: false };
        return;
      }
    }
  };
  for (let depthIdx = 0; depthIdx < depths.length; depthIdx++) {
    const currentX = depths[depthIdx];
    const sz = stockZRangeAt(currentX, true);   // destička smí přejet osu — viz výš
    if (!sz) continue;
    // Rozsah obrábění (📐): ořízne Z-zónu na uživatelem zadaný interval;
    // + Z-okno regionu (region roughing).
    // Hloubku, na které se HORNÍ hranice rozpustila, bere úsek NAD ní —
    // jinak by ji obě poloviny vydaly dvakrát.
    if (_region.zHi !== Infinity && edgeDissolved(_region.zHiSurf, _region.zHiKind, _region.zHi, currentX)) continue;
    const regZHi = _region.zHi;
    const regZLo = regionFloorZ(_region, currentX, sz);
    // ── POSLEDNÍ (TENČÍ) VRSTVA NA DNĚ — kulatá destička (26. 9. 2026) ──────
    // Pravidlo 3: „Jediná vrstva, která smí být tenčí, je ta poslední — a ta
    // se udělá vždy. Na dně nesmí zůstat víc než přídavek." Žebřík jde po
    // celém `ap`, takže hloubka pod poslední vrstvou dno PODJEDE — a mezi
    // poslední vrstvou a dnem zůstane zbytek menší než `ap` (viz
    // `collectFloors` výš). Dno V MISCE (vybrání, drážka) se hlídá PŘED
    // každou hloubkou: hloubka ho podjede, i když jinde (v sousedním údolí)
    // řeže dál — nález uživatele 26. 9. 2026 (zprava, úsek 3: vybrání R 24,5
    // mezi body 25–24, pod poslední vrstvou čočka 2,5 mm, protože hloubka
    // X 29,666 řezala v údolí Z 81…83). Vrstva na dně pak jede jen v okně
    // dna, jinde by byla tenká vrstva mezi dvěma plnými.
    if (noseLiftL > 0 && lastDepthWithPasses !== null && lastDepthWithPasses - currentX > 0.1) {
      const floors = collectFloors(currentX, regZLo, regZHi, true);
      if (floors.length > 0) {
        for (const f of floors) { floorsDone.add(f.F.toFixed(4)); floorWin.set(f.F.toFixed(4), f.wins); }
        depths.splice(depthIdx, 0, ...floors.map(f => f.F));
        depthIdx--;
        continue;
      }
    }
    // Plošina na začátku vrstvy, na kterou tahle hloubka nepřijede (ops/long/floorLayers.js).
    if (lastDepthWithPasses !== null && lastDepthWithPasses - currentX > 0.1) {
      const floors = plateauFloors(collectFloors(currentX, regZLo, regZHi, false), { currentX, sz, regZLo, regZHi, offsetXAt, step, dzScan, depths, depthIdx, stockTopAt: offsetStockTopXAtZ, prevX: lastDepthWithPasses, fits: (z, x) => holderFitArea(z, x) <= HOLDER_FIT_TOL });
      if (floors.length > 0) {
        for (const f of floors) { floorsDone.add(f.F.toFixed(4)); floorWin.set(f.F.toFixed(4), f.wins); }
        depths.splice(depthIdx, 0, ...floors.map(f => f.F));
        depthIdx--;
        continue;
      }
    }
    const effZMin = Math.max(machiningRange ? Math.max(sz.zMin, machiningRange.zLo) : sz.zMin, regZLo);
    // Vjezd patří tam, kde v tomto Z-okně SKUTEČNĚ začíná polotovar
    // (passEntryZ výš) — okno regionu i rozsah 📐 můžou začínat ve vzduchu.
    // Null = na téhle hloubce v okně žádný materiál není.
    const rawZHi = Math.min(machiningRange ? Math.min(sz.zMax, machiningRange.zHi) : sz.zMax, regZHi);
    let effZMax = passEntryZ(rawZHi, effZMin, sz, currentX);
    // ── POSUNUTÝ VJEZD, NA KTERÉM SE NEDÁ ŘEZAT (23. 9. 2026) ──────────────
    // `passEntryZ` umí vjezd stáhnout z kraje okna na místo, kde SKUTEČNĚ
    // začíná polotovar. Jestli se od toho místa dá vést řez, se ale neptá —
    // zastupuje to test `blockedAt` na tom jednom Z, a ten rozhoduje jen
    // podle kontury POD krajem materiálu. Když okno pod posunutým vjezdem
    // vyjde kratší než řezný krok, hloubka nevydá NIC a v žebříku zůstane
    // díra širší než Hloubka záběru.
    //
    // Nález uživatele 23. 9. 2026 (kulatá R 10, `ap` 2,5): v úseku
    // Z 127,6…172,5 vypadla hloubka X 29,118 a mezi `N2730 G1 Z148.208`
    // (X 30,715) a `N2780 G1 Z148.310` (X 26,618) zůstal krok **4,097 mm**.
    // Sousední hloubky 31,618 a 26,618 přitom jedou normálně od kraje úseku
    // (Z 172,53) — jen u 29,118 padl kraj materiálu (Z 148,41) o vlásek NAD
    // offset čelní stěny, takže `blockedAt` řekl „volno" a okno pod vjezdem
    // vyšlo 0,1 mm. Místo vrstvy pak nastoupila uzavírací bisekce s
    // degenerovaným průchodem 0,2 mm (X 30,715).
    //
    // Ptáme se proto NAROVINO — ale NE skenem navíc: opravuje se až podle
    // VÝSLEDKU prvního skenu (níž, `scan0`), který se stejně musí udělat.
    // Zvlášť volaná sonda by na každé posunuté hloubce spustila `scan`
    // s týmiž argumenty DVAKRÁT — na dílu uživatele to stálo +13 % času
    // generování (5,37 → 6,08 s), a to `booleanScanIntervals` jede přes
    // Clipper. Takhle se druhý sken zaplatí jen tam, kde by hloubka jinak
    // nevydala nic.
    if (effZMax === null || effZMax - effZMin < 0.1) continue;
    // Skenem zprava doleva najdeme všechny volné intervaly (offset
    // nepřekračuje currentX). První interval (od pravé hrany
    // polotovaru) = klasický otevřený vjezd. Každý další interval je
    // kapsa za "bossem" kontury — vede se k ní sledováním kontury
    // (G1/G2/G3) a rampou pod úhlem zanoření, jen se zapnutým
    // zanořováním.
    //
    // Stock outline NEPROFILUJE řez (i kdyby měl casting přerušení /
    // dolíky uprostřed) — fyzický nástroj projíždí mezerou ve vzduchu
    // bez problému. Stopuje JEN kontura.
    const passMark = passes.length;
    let entryZ = effZMax;
    const __LOG = globalThis.__DEPTH__ && _region && Math.abs((_region.zHi ?? 0) + 227.6) < 1;
    if (__LOG) globalThis.__DEPTH__.push({ fáze: 'start', x: +currentX.toFixed(3),
      effZMax: +effZMax.toFixed(2), effZMin: +effZMin.toFixed(2), regZHi: +(+regZHi).toFixed(2), regZLo: +(+regZLo).toFixed(2) });
    let scan0 = scan(currentX, entryZ, effZMin, true);
    // POSUNUTÝ VJEZD, NA KTERÉM SE NEDÁ ŘEZAT (viz `rawZHi` výš): sken se
    // vrátil prázdný a vjezd nesedí na kraji okna → platí původní kraj,
    // přesně jako ve větvi `blockedAt` uvnitř `passEntryZ`. Opravuje se
    // i `effZMax`, ne jen `entryZ` — na `entryZ` visí `entryCapped`, ten
    // vypíná uzavírací bisekci a díra by vyšla VĚTŠÍ (5,0 místo 4,097 mm).
    // ── KULATÁ: KRAJ MATERIÁLU BERE BOK NOSU, NE JEHO SPODEK (26. 9. 2026) ──
    // `passEntryZ` hledá kraj materiálu pod SPODKEM nosu (`X − noseLiftX`).
    // U stěny hrbu tak vjezd padne skoro přímo na offset stěny a okno vyjde
    // kratší než krok skenu — hloubka se pak přesune na kraj úseku, stane se
    // z ní „kapsa" bez vjezdu a zahodí se. Kulatá destička ale materiál vedle
    // stěny bere BOKEM (kružnice R), takže vrstva má začít tam, kde se
    // kružnice materiálu teprve dotkne, a dojet ke stěně. Nález uživatele
    // 26. 9. 2026 (R 10, úsek 2): vrstvy 29,409 … 19,409 u pravé stěny hrbu
    // Z 138 vypadly, zatímco polygon tam sjel až na dno. Vjezd se hledá
    // nad kružnicí proti PLÁNOVACÍ siluetě polotovaru (bez odečtu hotových
    // vrstev — radši o kus víc vzduchu než sjezd do materiálu).
    // Totéž, když sken sice něco našel, ale NE u vjezdu (první interval
    // není otevřený): vjezd padl dovnitř offsetu stěny a interval u ní se
    // přeskočil, našlo se jen něco dál vlevo. Nález uživatele 26. 9. 2026
    // („✂ Po úsecích", úsek 2): po `N2340 G1 Z137.565` chyběly vrstvy
    // 46,73 / 44,23 / 41,73 u pravé stěny hrbu — kraj ramena polotovaru pod
    // spodkem nosu (Z 143,7) leží uvnitř offsetu stěny (Z 147,7).
    // Okno pro STŘED nosu sahá o R za konec materiálu pod spodkem nosu
    // (`sz.zMax`) — kružnice ho odtud ještě bere bokem; drží ho jen mez
    // úseku a rozsahu 📐.
    const zHiCircle = noseLiftL > 0
      ? Math.min(regZHi, machiningRange ? machiningRange.zHi : Infinity, sz.zMax + noseLiftL + 1)
      : rawZHi;
    if ((scan0.intervals.length === 0 || !scan0.firstOpen)
        && entryZ < zHiCircle - 1e-9 && noseLiftL > 0 && capTab) {
      const R = noseLiftL;
      const circleClear = (zc) => {
        for (let z = zc - R; z <= zc + R + 1e-9; z += DZ_CAP) {
          const t = stockTopTab(z);
          if (t !== null && t > currentX - Math.sqrt(Math.max(R * R - (z - zc) ** 2, 0)) + 0.01) return false;
        }
        return true;
      };
      let zc = entryZ;
      const zMaxC = Math.min(zHiCircle, entryZ + R + 1);
      while (zc < zMaxC && !circleClear(zc)) zc += DZ_CAP;
      if (zc < zMaxC && zc > entryZ + 1e-9) {
        const sC = scan(currentX, zc, effZMin, true);
        if (sC.firstOpen && sC.intervals.length > 0 && sC.intervals[0].zStart - sC.intervals[0].zEnd >= dzScan) {
          effZMax = zc; entryZ = zc; scan0 = sC;
        }
      }
    }
    if (scan0.intervals.length === 0 && entryZ < rawZHi - 1e-9) {
      effZMax = rawZHi; entryZ = rawZHi;
      scan0 = scan(currentX, entryZ, effZMin, true);
    }
    let { intervals, firstOpen } = scan0;
    // ── Zanořování (📥 „Zanořování"): najdi, KDE se dá začít ──────────────
    // Na tuhle hloubku se nedá vjet zprava — vjezd zahodila obálka DRŽÁKU
    // (napravo stojí materiál, do kterého by narazil) nebo se do okna
    // nevejde rampa od povrchu nad vjezdem (odlitkový hrb NAPRAVO od
    // obráběné zóny; rampa by vyšla delší než celé Z-okno). Vjezd se proto
    // posune doleva na nejpravější místo, kde zanoření opravdu MŮŽE začít:
    // nástroj tam stojí na offsetové čáře polotovaru, rampa odtud dosáhne a
    // vedle se vejde držák (holderEntryCapZ výš). Bez toho taková hloubka
    // vypadla celá a materiál zůstal stát — obejít se to dalo jen ručním
    // posunutím Startu rozsahu Z (reálný nález na díle uživatele).
    // Geometrie DESTIČKY je v tom už zahrnutá: mezní čáry hlídání jsou
    // zapracované do obrobitelné kontury, kterou sken respektuje.
    // Vjezd na hranici REGIONU je pro držák stejně nebezpečný jako posunutý
    // start zanoření: hranice leží UPROSTŘED materiálu (napravo od ní stojí
    // sousední region), takže se tam rampa musí posunout tam, kam držák pustí
    // — jinak vjede bokem do neobrobeného odlitku (reálný nález na díle
    // uživatele: oranžová kolize držáku uprostřed vybrání).
    // POZOR, ten holder cap NENÍ jen opatrnost: pokus vyjmout z něj hranici
    // ležící na ústí údolí (10. 8. 2026, „za ústím je přece vzduch") vyrobil
    // NOVÉ kolize držáku na 5 fixtures — držák je široký a dosáhne přes údolí
    // na protilehlý hrb, i když přímo za hranicí vzduch je.
    const regionCappedRaw = regZHi !== Infinity && Math.abs(effZMax - regZHi) < 1e-6;
    // Vjezd na hranici regionu, u kterého se potvrdilo (níž), že žádnou
    // rampu nepotřebuje — viz `noRampNeeded` níž. Ovlivňuje jen to, jestli
    // `emitOpenInterval` na tomhle vjezdu VYNUCUJE rampu (`entryCapped`);
    // pořadí obrábění (`regionCapped`, řádek s `__deferEntry` níž) se tím
    // nemění — hranice pořád patří regionu, jen se přes ni nejezdí šikmo.
    let noRampNeeded = false;
    if (prms.plungeRoughing && !plungeDisabled(prms)) {
      const surf0 = offsetStockTopXAtZ(entryZ);
      const rampReach = surf0 !== null ? entryZ - (surf0 - currentX) / effPlungeTanL : Infinity;
      if (!firstOpen || intervals.length === 0 || rampReach <= effZMin + 0.05 || regionCappedRaw) {
        let zCap = holderEntryCapZ(currentX, entryZ, effZMin);
        // Zanoření na hranici REGIONU smí vzniknout jen tam, kde se vedle
        // vjezdu vejde DRŽÁK. Hranice leží uprostřed materiálu (napravo od ní
        // stojí sousední region), takže bez takového místa by rampa vjela
        // bokem do neobrobeného odlitku — reálný nález na díle uživatele:
        // zanoření uprostřed vybrání mezi dvěma hrby, oranžová kolize držáku
        // 87 mm².
        // POZOR: `zCap === -Infinity` NEZNAMENÁ „všude nebezpečno". `zCap`
        // hledá kotvu RAMPY — místo, kde ještě STOJÍ materiál (nad currentX)
        // a odkud rampa sjede až na `effZMin`. Když v celém okně žádný takový
        // hrb není (rovná/kuželová stěna bez bossu — přesně tenhle případ:
        // reálný nález na díle uživatele, hloubky 44,566/42,066/39,566
        // v úseku [−83,5…61,3] — `holderEntryCapZ` nenašel ani JEDNO `z`, kde
        // by materiál nad currentX vůbec stál), hledání selže VŽDY, i když
        // je hranice samotná pro držák bez problému. Přímý (nerampovaný)
        // vjezd totiž rampu vůbec nepotřebuje — do prázdna rampovat netřeba.
        // Proto se nejdřív zeptá NAROVINO, jestli se vjezd, jak je (na
        // `entryZ`, hloubka `currentX`), do držáku vejde — a jen když NE,
        // zahodí se (jako dřív) celá hloubka.
        if (regionCappedRaw && !isFinite(zCap)) {
          // DVĚ podmínky, obě nutné:
          //  (1) nad hloubkou řezu ve vjezdu opravdu NIC NESTOJÍ — jen tehdy
          //      platí odůvodnění „není do čeho rampovat". Když tam materiál
          //      JE (a `zCap` selhal jen proto, že se rampa nevejde do okna),
          //      byl by z toho svislý sjezd do NEOBROBENÉHO materiálu; přesně
          //      to zakazuje bisekce `!entryCapped` níž („obyčejná vrstva by
          //      se zapíchla svisle") a u upichováku to hlídá order-aware
          //      `plungeHolderFitsAt`, který tudy obejít nesmíme. Tam platí
          //      původní chování: hloubku v tomhle úseku vynechat.
          //  (2) vjezd, jak je (na `entryZ`, ŠPIČKA na hloubce `currentX` —
          //      přísnější dotaz než `holderEntryCapZ`, který se ptá na
          //      špičku na POVRCHU), se vejde do držáku.
          const nothingToRampInto = surf0 === null || surf0 <= currentX + 0.05;
          if (!nothingToRampInto || !holderFitsAt(entryZ, currentX)) {
            holderBlockedDepths.add(depthKey(currentX), { zStart: entryZ, zEnd: effZMin });
            continue;
          }
          // Přímý vjezd na `entryZ` je bezpečný — `emitOpenInterval` níž ale
          // o tomhle testu neví a u KAŽDÉHO `entryCapped` vjezdu si vynucuje
          // rampu (jinou, samostatnou kotvu); bez kůry, do které by se dalo
          // rampovat, by ji nenašla a vrstvu by zahodila znovu, jen o kus
          // dál. `noRampNeeded` jí donesený přes `entryCapped` (níž) řekne
          // „tenhle vjezd už je hlídaný, nezkoušej stavět rampu".
          noRampNeeded = true;
        }
        if (isFinite(zCap) && zCap < entryZ - 1e-6) {
          let reScan = scan(currentX, zCap, effZMin, true);
          // Na kotvě „do jedné vrstvy" nejde řezat → původní kotva (její rampa
          // se v odložených zanořeních mění na částečný krok řetězu; part-15:
          // bez toho zmizel dobírací krok X 11,23).
          if (!(reScan.firstOpen && reScan.intervals.length > 0)) {
            const zLoose = holderEntryCapZ(currentX, entryZ, effZMin, true);
            if (isFinite(zLoose) && zLoose < entryZ - 1e-6 && Math.abs(zLoose - zCap) > 1e-9) {
              const rs = scan(currentX, zLoose, effZMin, true);
              if (rs.firstOpen && rs.intervals.length > 0) { zCap = zLoose; reScan = rs; }
            }
          }
          if (reScan.firstOpen && reScan.intervals.length > 0) {
            // ── CO LEŽÍ PŘED NOVÝM VJEZDEM, SE NEZAHAZUJE (26. 9. 2026) ─────
            // Sken od `zCap` vidí jen to, co je za ním. Intervaly mezi
            // původním vjezdem a `zCap` (kapsa, drážka) dřív zmizely s celou
            // svou vrstvou. Nález uživatele 26. 9. 2026 (zleva, „✂ Po úsecích",
            // úsek 2, R 10): po `N3270 G1 Z194.675` chyběly vrstvy 38,1 …
            // 28,1 u stěny drážky — kotva zanoření utekla až za hrb (Z 265)
            // a drážka se ztratila. Přidají se ZA intervaly od kotvy jako
            // samostatné kusy; o jejich vjezdu rozhodne dělení podle vzduchu
            // (`splitPocketsAtAir` níž) nebo kapsová větev.
            // Interval, přes který `zCap` vede, se rozdělí: kus před ním zůstane
            // (u osy zleva, 26. 9. 2026: vrstva X 8,095 v Z 356…369 vypadla
            // a další vrstva brala 5 mm).
            // Jen kulatá: u polygonu se na takové kusy nedostane držák (G-kód
            // se nezměnil, přibyla jen hlášení „NEOBROBENO" na 17 dílech).
            const before = intervals.filter(v => noseLiftL > 0 && v.zStart > zCap + dzScan)
              .map(v => (v.zEnd >= zCap ? { ...v, blocked: true } : { ...v, zEnd: zCap, blocked: false }))
              .map(v => ({ ...v, __preCap: true }));
            if (before.length === 0) capStripZone(holderDroppedZones, stockTopTab, DZ_CAP, zCap, entryZ, currentX); entryZ = zCap; intervals = reScan.intervals; firstOpen = reScan.firstOpen;
            if (before.length > 0) intervals = intervals.concat(before); else { const a = airEntryBeforeAnchor({ prms, zCap, zMax: effZMax, currentX, noseLift: noseLiftL, surfAt: offsetStockTopXAtZ, holderFits: holderFitsAt, scanAt: (z) => scan(currentX, z, effZMin, true) }); if (a) { entryZ = a.z; intervals = a.intervals; firstOpen = true; noRampNeeded = true; } }   // vzduch těsně před kotvou → vjezd ze vzduchu (pravidlo 10/2, castingAirEntry.js)
          }
        }
        // ── KOTVA SE NAŠLA, ALE ŘEZAT SE NA NÍ NEDÁ (17. 9. 2026) ──────────
        // Blok výš řeší jen `zCap === -Infinity` („kotva neexistuje"). Je ale
        // ještě druhý způsob, jak zůstat s vjezdem na hranici úseku: `zCap`
        // VYJDE, jenže na něm kontura nepustí řez (`reScan` nevrátí žádný
        // interval), takže `entryZ` zůstane, kde byl. `entryCapped` níž pak
        // vynutí rampu, ta nenajde kotvu a `if (!rampOk) return`
        // (ops/long/openPass.js) hloubku tiše zahodí i s materiálem pod ní.
        //
        // Nález uživatele 17. 9. 2026 (kulatá R 10, `part-22-round-r10`):
        // v úseku Z 127,6…172,5 vypadly hloubky 46,618 až 31,618 a celý kužel
        // Z 148…159 pak sebral JEDINÝ průchod uzavírací bisekce na X 30,715 —
        // 78,7 mm² jedním 11mm pohybem, tříska 7,0 mm = 2,8× ap. *„Zajíždí to
        // tam přes celý plátek."*
        //
        // Podmínka je PŘÍSNĚJŠÍ než u bloku výš a schválně: tam se ptá
        // `surf0 <= currentX` (povrch proti DRÁZE, tedy se připouští svislý
        // sjezd až o rádius nosu — změřené chování z 16. 9., viz levý úsek
        // dílu uživatele), tady se ptá na skutečný VZDUCH — povrch musí být
        // pod BŘITEM (`currentX - noseLiftL`). Volnější varianta tady sebrala
        // rampu i hloubkám, kde na hranici materiál stojí, a udělala z nich
        // čtyři svislé sjezdy po `ap`.
        if (regionCappedRaw && !noRampNeeded && Math.abs(entryZ - effZMax) < 1e-9
            && surf0 !== null && surf0 <= currentX - noseLiftL + 0.05
            && holderFitsAt(entryZ, currentX)) {
          noRampNeeded = true;
        }
      }
    }
    // Vjezd stojí na UMĚLÉ hranici — rozsah 📐 nebo posunutý start zanoření —
    // takže napravo od něj materiál dál stojí a kolmý zápich by do něj sjel;
    // zanořuje se rampou (níž).
    // Hranice REGIONU je umělá stejně jako hranice rozsahu 📐: napravo od ní
    // materiál dál stojí (patří sousednímu regionu), takže se na ni nesmí
    // kolmo zapíchnout — vjezd tam patří rampě.
    if (__LOG) globalThis.__DEPTH__.push({ fáze: 'po scan', x: +currentX.toFixed(3),
      entryZ: +entryZ.toFixed(2), firstOpen, ivs: intervals.map(v => `${v.zStart.toFixed(1)}→${v.zEnd.toFixed(1)}${v.blocked ? 'B' : ''}`).join(' ') });
    if (!noRampNeeded && castingAirEntry({ prms, entryZ, effZMax, regionCapped: regionCappedRaw, rangeCapped: !!(machiningRange && Math.abs(effZMax - machiningRange.zHi) < 1e-6), currentX, noseLift: noseLiftL, surfAt: offsetStockTopXAtZ, holderFits: holderFitsAt, chainBefore: !!(entryRampAnchor && !entryRampClosed && entryRampAnchor.z > entryZ + 0.5) })) noRampNeeded = true;   // vjezd na hraně odlitku ze vzduchu (pravidlo 10/2)
    const regionCapped = regionCappedRaw;
    const entryCapped = !noRampNeeded && ((entryZ !== effZMax)
      || (machiningRange && Math.abs(effZMax - machiningRange.zHi) < 1e-6)
      || regionCapped);
    // ── DRŽÁK NA NÁJEZDU PRŮCHODU (order-aware) ──────────────────────────
    // Poloha, ze které průchod sjíždí na hloubku, se proti držáku nekontroluje
    // vůbec — `holderEntryCapZ` běží jen v zanořovací větvi. I „normální" vjezd
    // do ÚDOLÍ má ale 20 mm držáku nad sebou v +Z a tam může stoupat kůra
    // odlitku (nález uživatele 26. 8. 2026: oranžová stopa 0,42 mm² na Z≈105
    // od sjezdu na Z≈84). Kolizní je SAMA POLOHA, ne cesta k ní — zdvih nad
    // konturu ji změřeně nechal beze změny, takže to nejde spravit přejezdem.
    //
    // Kontroluje se poloha NÁJEZDU (`zStart + Vůle Z + R`, viz rapidStopZ
    // v gcodeEmit.js), protože tam držák dosahuje nejdál v +Z. Vjezd se posune
    // doleva po `DZ_CAP`, dokud držák neprojde; když se nenajde nic, interval
    // se zahodí. Se STATICKOU obálkou tohle stálo −3 948 mm² úběru a vyrobilo
    // nové kolize (změřeno) — proto jen s order-aware modelem.
    if (orderAware && residHolderL && intervals.length > 0) {
      const approachDz = entryApproachDz(prms);
      const iv0 = intervals[0];
      // Posun je OMEZENÝ: dál než pár milimetrů se vjezd stěhovat nesmí, jinak
      // se změní i to, KUDY se k němu přijíždí — na `range-end-leadout` daleký
      // posun vyrobil sedm nových průchodů na Z≈173 a s nimi zdvih skrz kůru
      // (1 100 mm² kolizí, které tam předtím nebyly). Kde se v tom okně místo
      // nenajde, vjezd zůstane, jak byl.
      const zFloorEntry = Math.max(iv0.zEnd + dzScan, iv0.zStart - ENTRY_SHIFT_MAX);
      // HRUBĚ A PAK DOJEMNA. Dotaz na držák proti zbytku stojí polygonové
      // operace a tahle smyčka ho volá až 12× na každý interval a hloubku —
      // v profilu 27. 8. 2026 je to přes polovinu času plánování. Nejdřív se
      // proto skáče po 1 mm a teprve poslední krok se dojemní po DZ_CAP,
      // takže vyjde TÁŽ hodnota za zlomek dotazů (ověřeno otiskem 26 fixtures).
      const COARSE = Math.max(DZ_CAP * 4, 1);
      let zTry = iv0.zStart;
      while (zTry > zFloorEntry && entryHolderArea(currentX, zTry + approachDz) > ENTRY_FIT_TOL) {
        zTry -= COARSE;
      }
      // Zpátky nahoru po jemném kroku: hledá se PRVNÍ z shora, kde se držák vejde.
      if (zTry < iv0.zStart - 1e-9) {
        let zFine = Math.min(iv0.zStart, zTry + COARSE - DZ_CAP);
        while (zFine > zTry && entryHolderArea(currentX, zFine + approachDz) > ENTRY_FIT_TOL) {
          zFine -= DZ_CAP;
        }
        if (zFine > zTry) zTry = zFine;
      }
      // Nenašlo se v okně nic → vjezd zůstane, jak byl. Zahodit interval (natož
      // celou hloubku) se ZMĚŘENĚ nevyplácí: shodit `firstOpen` přeznačí zbytek
      // na KAPSU a spustí jinou větev — na `range-end-leadout` to samo o sobě
      // stálo dalších 340 mm² úběru.
      // `entryShifted`: vjezd UŽ NELEŽÍ na umělé hranici (`entryZ`), takže
      // brána rampy v `openPass.js` by propadla a průchod by se zanořil
      // kolmo — i když napravo od něj materiál dál stojí. Značka jí dovolí
      // najít vlastní kotvu (viz tam).
      if (zTry > zFloorEntry && zTry < iv0.zStart - 1e-9) { iv0.zStart = zTry; iv0.entryShifted = true; }
    }
    // Poslední vrstva na dně jede jen ve svém okně (viz výš). Kus, jehož
    // začátek okno uřízlo, začíná uprostřed materiálu → vjezd jako do kapsy.
    const fWins = floorWin.get(currentX.toFixed(4));
    if (fWins) {
      const clipped = [];
      let keepOpen = false;
      intervals.forEach((v, i) => {
        for (const w of fWins) {
          const zS = Math.min(v.zStart, w.hi), zE = Math.max(v.zEnd, w.lo);
          if (!(zS - zE > dzScan)) continue;
          const cutStart = zS < v.zStart - 1e-9, cutEnd = zE > v.zEnd + 1e-9;
          if (i === 0 && firstOpen && !cutStart && clipped.length === 0) keepOpen = true;
          clipped.push({ ...v, zStart: zS, zEnd: zE, blocked: cutEnd ? false : v.blocked });
        }
      });
      clipped.sort((a, b) => b.zStart - a.zStart);
      intervals = clipped;
      firstOpen = keepOpen && intervals.length > 0;
    }
    // Kapsa za hrbem přes vzduch → kusy se vjezdem ze vzduchu (pravidlo 7,
    // ops/long/airPieces.js).
    // U kulaté destičky rozhoduje KRUŽNICE nosu, ne sloupec pod jeho spodkem:
    // materiál za stěnou, kde vrstva končí, bere bok nosu (viz
    // `stockCrossingsCircleAt` výš), a kapsa, jejíž začátek je celý ve vzduchu,
    // se najíždí ze vzduchu (`airLead`).
    intervals = splitPocketsAtAir(intervals, firstOpen,
      noseLiftL > 0 ? stockCrossingsCircleAt(currentX) : stockCrossingsAt(currentX, sz),
      { airLead: noseLiftL > 0 });
    intervals.forEach((iv, idx) => {
      // Vynech triviálně krátké průchody (nic neuříznou).
      if (iv.zStart - iv.zEnd < dzScan) return;
      if (iv.airEntry) {
        // Kus materiálu za vzduchovou mezerou: vjezd ze vzduchu jako otevřený
        // průchod, s obálkou držáku jako první interval hloubky.
        if (holderClampZEnd) {
          const nz = holderClampZEnd(currentX, iv.zStart, iv.zEnd, { mainStair: false });
          if (nz === null) return;
          if (nz - HOLDER_CLAMP_MARGIN > iv.zEnd + 0.01) { holderBlockedDepths.noteClamp(currentX, iv.zEnd, nz); iv.zEnd = nz; iv.blocked = true; iv.holderClamped = true; }
          if (iv.zStart - iv.zEnd < dzScan) return;
        }
        // Držák na NÁJEZDU podle pořadí obrábění — táž kontrola jako u prvního
        // intervalu hloubky (výš). Statická obálka nestačí: part-17 (upichovák)
        // dostal vjezd, kde držák vůči offsetové čáře polotovaru vjel 2,5 mm²
        // do materiálu. Když se místo v okně ENTRY_SHIFT_MAX nenajde, kus se
        // nevydá (zbytek se hlásí jako neobrobený).
        if (orderAware && residHolderL) {
          const approachDz = entryApproachDz(prms);
          const zFloorEntry = Math.max(iv.zEnd + dzScan, iv.zStart - ENTRY_SHIFT_MAX);
          let zTry = iv.zStart;
          while (zTry > zFloorEntry && entryHolderArea(currentX, zTry + approachDz) > ENTRY_FIT_TOL) zTry -= DZ_CAP;
          if (!(zTry > zFloorEntry)) { holderBlockedDepths.add(depthKey(currentX), iv); return; }
          if (zTry < iv.zStart - 1e-9) { iv.zStart = zTry; iv.entryShifted = true; }
        }
        const nBefore = passes.length;
        emitOpenInterval({
          prms, passes, step, dzScan, DZ_CAP, capTab, currentX, iv, intervals, machiningRangeX,
          entryZ: iv.zStart, entryCapped: false, entryRampIsPlunge, effZMin, effPlungeTanL,
          traceFloorL, depthIdx, depths, _region, chainTipIs, findLeadOutEndZ,
          findRampOutTarget, findSteepCorner, holderClampZEnd, holderEntryReachZ,
          holderFitArea, holderFitAreaAlong, holderTrimLeadOut, offsetStockTopXAtZ,
          pendingRampCompletions, plungeHolderFitsAt, pocketDoneRanges,
          rampedOutCorners, residEntryArea, skipCounters, stockEntryRamp, stockTopTab,
          straightRunEndZ, traceOffsetPath, blockedAt, rampSt: { anchor: null, closed: false }, noseLiftX: noseLiftL, anchorLiftX: anchorLiftL,
          leadOutPastRampWall: ins.leadOutPastRampWall,
        });
        // ── VRSTVA JEDE PŘES VZDUCH DÁL (pravidlo 7) ────────────────────
        // Kus za vzduchovou mezerou má vlastní vjezd jen proto, aby se
        // neztratil, když se na PRVNÍ kus vjet nedá. Když ale první kus téže
        // vrstvy vyjel a skončil ve vzduchu (bez dojezdu, bez zablokování),
        // pokračuje se v něm dál — přes vzduch jede emise rychloposuvem,
        // stejně jako u otevřeného průchodu. Jinak průchod odskočil uprostřed
        // vrstvy a zbytek dojel až po čele jako nový průchod (nález uživatele
        // 25. 9. 2026, zleva úsek 1: `N370 G1 X29.566 Z28.772` + odskok,
        // zbytek vrstvy až `N1000 G1 Z79.494`). Spojí se jen tehdy, když tím
        // držák nepřibude oproti oběma kusům zvlášť.
        if (passes.length === nBefore + 1 && nBefore > 0) {
          const q = passes[nBefore], p = passes[nBefore - 1];
          const gapHi = idx > 0 ? intervals[idx - 1].zEnd : null;
          if (p && q && p.type === 'long' && q.type === 'long'
              && Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.x - currentX) < 1e-6
              && !p.blocked && !p.contourLeadOut && !p.noRetract && !q.pocketReposition
              && gapHi !== null && Math.abs(p.zEnd - gapHi) < 0.05 && q.zStart < p.zEnd) {
            const joined = { ...p, zEnd: q.zEnd, blocked: q.blocked };
            if (q.contourLeadOut) joined.contourLeadOut = q.contourLeadOut;
            if (q.holderClamped) joined.holderClamped = true;
            if (holderFitAreaAlong(joined) <= Math.max(holderFitAreaAlong(p), holderFitAreaAlong(q)) + 0.01) {
              passes.length = nBefore - 1; if (T.cutFloorSynced > passes.length) T.cutFloorSynced = passes.length;   // spojený průchod do modelu zbytku znovu (jinak ho líný prefix přeskočí)
              passes.push(joined);
            }
          }
        }
        advanceChainOver(nBefore, currentX);
        return;
      }
      if (idx === 0 && firstOpen) {
        // Otevřený vjezd zprava — viz ops/long/openPass.js.
        const nBeforeOpen = passes.length;
        const rampSt = { anchor: entryRampAnchor, closed: entryRampClosed };
        emitOpenInterval({
          prms, passes, step, dzScan, DZ_CAP, capTab, currentX, iv, intervals, machiningRangeX,
          entryZ, entryCapped, entryRampIsPlunge, effZMin, effPlungeTanL,
          traceFloorL, depthIdx, depths, _region, chainTipIs, findLeadOutEndZ,
          findRampOutTarget, findSteepCorner, holderClampZEnd, holderEntryReachZ,
          holderFitArea, holderFitAreaAlong, holderTrimLeadOut, offsetStockTopXAtZ,
          pendingRampCompletions, plungeHolderFitsAt, pocketDoneRanges,
          rampedOutCorners, residEntryArea, skipCounters, stockEntryRamp, stockTopTab,
          straightRunEndZ, traceOffsetPath, blockedAt, rampSt, noseLiftX: noseLiftL, anchorLiftX: anchorLiftL, stockLoopFullL, rangeZHi: rangeClipZ && rangeClipZ.zHi,
          leadOutPastRampWall: ins.leadOutPastRampWall,
        });
        entryRampAnchor = rampSt.anchor; entryRampClosed = rampSt.closed;
        advanceChainOver(nBeforeOpen, currentX);
        return;
      }
      // Kapsa za bossem kontury — viz ops/long/pocketPass.js. 0° = bez zanořování: do kapsy se nevjede, kus se nahlásí.
      if (prms.plungeRoughing && plungeDisabled(prms)) { skipCounters.plungeOff++; return; }
      const cnt ={ partingNarrowPockets, plungeShallowed, pocketHolderSkips, noEntrySkips, skipZones };
      const nBeforePocket = passes.length;
      emitPocketInterval({
        prms, passes, step, dzScan, currentX, idx, intervals, effZMin,
        effPlungeTanL, traceFloorL, maxStockX, isParting, partingNoDress, w2RL,
        cornerAlreadyRampedOut, findPlungeCorner, findPocketExitZ,
        holderBlockedDepths, holderClampZEnd, holderDroppedZones, holderFitArea,
        holderSpanClamp, holderTrimLeadIn, holderTrimLeadOut, linkToPrev,
        notePlungeRun, offsetXAt, ownCutOf, pocketBestX, pocketDoneRanges,
        residEntryArea, scan, stockEntryRamp, traceOffsetPath, cnt, entryZ, iv,
        pendingRampCompletions, findRampOutTarget,
        gapAtSectionEdge: regZHi !== Infinity && Math.abs(entryZ - regZHi) < 1e-6,
        noseLiftX: noseLiftL,
        // Klíč plátku `skipPocketsCuttingNothing` (dnes jen kulatá).
        newCutArea: ins.skipPocketsCuttingNothing ? newCutArea : null,
        buriedCutArea: newCutArea,   // pojistka zasypaného dobrání (pocketCornerBuried.js), všechny tvary
        // Klíč plátku `pocketLeadOutNoStep` (dnes jen kulatá): dojezd schodu.
        pocketLeadOut: ins.pocketLeadOutNoStep && prms.noStepRoughing ? {
          prevX: depthIdx > 0 ? depths[depthIdx - 1] : machiningRangeX && Number.isFinite(machiningRangeX.xHi) ? Math.min(currentX + step, machiningRangeX.xHi + noseLiftL) : null,   // 1. hloubka pod 📐 X max: dojezd po strop pásu (pravidlo 3)
          nextX: depthIdx + 1 < depths.length ? depths[depthIdx + 1] : -Infinity,
          findLeadOutEndZ,
        } : null,
      });
      ({ partingNarrowPockets, plungeShallowed, pocketHolderSkips, noEntrySkips } = cnt);
      if (iv.__preCap) for (let k = nBeforePocket; k < passes.length; k++) passes[k].__preCap = true;
      if (noseLiftL > 0) trimLeadInTails(nBeforePocket, Math.min(currentX + step,
        depthIdx > 0 && depths[depthIdx - 1] > currentX ? depths[depthIdx - 1] : Infinity));
    });
    // Pokud je Z-rozsah aktivní a jeho horní hrana je uvnitř polotovaru
    // (scanIntervals nevrátí žádné intervaly), vygenerujte rampový
    // vjezd od hranice rozsahu z povrchu polotovaru.
    // `entryRampIsPlunge`: při 90° by i tahle rampa byla kolmý zápich přesně
    // na hranici — viz komentář u jeho definice (nález 26. 8. 2026).
    if (entryCapped && !entryRampIsPlunge
        && intervals.length === 0 && !entryRampAnchor) {
      // Válcová obdoba offsetové čáry (bez smyčky není co offsetovat).
      // Přídavky (polo.) = 0 → povrchem je přímo poloměr polotovaru.
      const stockSurfX = sRad + (stockClearanceIsZero(prms) ? 0 : stockClearances(prms).x);
      // Kotvu posuň ZA hranici úseku, kam až pustí držák (holderEntryReachZ) —
      // jinak rampa vjíždí doprostřed údolí a jeho druhá půlka zůstane stát.
      // Strop je ÚSTÍ údolí (`zHiMouth`): dál už údolí není, tam by se kotva
      // šplhala na sousední hrb. Bez ústí (rozsah 📐, ne region) se nikam
      // neposouvá — hranici zvolil uživatel a ta má platit.
      const anchorZ = (_region.zHiValleyTop !== undefined && Math.abs(entryZ - _region.zHi) < 1e-6)
        ? holderEntryReachZ(currentX, entryZ, _region.zHiValleyTop, effZMin)
        : boundaryClearZ(entryZ, { prms, stockLoop: stockLoopFullL, zHi: rangeClipZ && rangeClipZ.zHi, surfAt: offsetStockTopXAtZ, lift: anchorLiftL });
      // Kotva je v souřadnicích DRÁHY (střed nosu) — táž oprava a týž důvod
      // jako u dvojčete v `openPass.js` (17. 9. 2026). `stockSurfX` je taky
      // povrch (válcová obdoba offsetové čáry), takže se `noseLiftL` přičítá
      // oběma větvím.
      const surfX0 = anchorZ === null ? null : stockLoopL ? offsetStockTopXAtZ(anchorZ) : stockSurfX;
      const surfX = surfX0 === null ? null : surfX0 + anchorLiftL;
      // Rampa z povrchu nesmí vzít víc než jednu vrstvu (pravidlo 3) — part-17
      // (upichovák, ap 3): X 17,7 → 9,9 naráz a držák v materiálu.
      if (surfX !== null && surfX > currentX + 0.05 && surfX0 + noseLiftL - currentX <= step + 0.05) {
        entryRampAnchor = { x: surfX, z: anchorZ, first: true };
        const zS = entryRampAnchor.z - (entryRampAnchor.x - currentX) / effPlungeTanL;
        // DNO PRŮCHODU MUSÍ ZASTAVIT KONTURA, ne dno okna. Dokud se sem chodilo
        // jen tehdy, když pod vjezdem opravdu bylo volno až na `effZMin`,
        // `zEnd: effZMin` sedělo. Jenže `intervals.length === 0` znamená i
        // „jediný interval zahodila obálka držáku" — a tam pod rampou kontura
        // stoupá. Změřeno na part-1 (regionRoughing, hloubka 15,978): rampa
        // dosedla na Z 194,83 a dno jelo až na Z −10, přestože offset je od
        // Z 183,98 dolů nad 43 → zajezd 27,2 mm pod hotovní konturu
        // (`tests/cam-gouge-invariants`; stejná vada na part-2/4/6/9).
        // Hledá se týmž krokem a týmž `blockedAt`/`refineEngageZ` jako
        // v `scanIntervals`, takže konec sedí na kontuře přesně jako u
        // běžného průchodu.
        let zEndRamp = effZMin;
        if (!blockedAt(currentX, zS)) {
          for (let zw = zS - dzScan; zw > effZMin; zw -= dzScan) {
            if (blockedAt(currentX, zw)) { zEndRamp = refineEngageZ(currentX, zw + dzScan, zw); break; }
          }
        } else zEndRamp = zS;   // rampa dosedla rovnou na konturu → žádné dno
        if (zS > effZMin - 0.05 && zS - zEndRamp > 0.05) {
          const passObj = { type: 'long', x: currentX, zStart: zS, zEnd: zEndRamp, blocked: true };
          passObj.ramp = { x0: entryRampAnchor.x, z0: entryRampAnchor.z };
          passObj.entryRangeRamp = true;
          passObj.zStart = zS;
          entryRampAnchor = { x: currentX, z: zS, first: false };
          passes.push(passObj);
        }
      }
    }
    // Zbytek MÉNĚ než Hloubka (ap): řetěz (entryRampAnchor) se na tomhle
    // kroku dál neposunul (currentX ho zablokovala kontura, obálka držáku
    // — firstOpen false — nebo ramp na téhle hloubce už nedosáhne
    // interval.zEnd) — ale řetěz ještě neskončil PŘESNĚ na dosažitelné
    // hranici. Místo úplného zahození najdi bisekcí největší X mezi
    // currentX (nejde) a posledním úspěšným krokem (jde), kde scan() (TÝŽ
    // helper co hlavní smyčka — kontura i obálka držáku) ještě pustí, a
    // dokonči tam poslední, kratší úsek — reálný nález na díle uživatele:
    // zbytek pod Hloubku (ap) po posledním úspěšném kroku řetězu zůstal
    // neobrobený.
    if (entryCapped
        && entryRampAnchor && !entryRampClosed && entryRampAnchor.x - currentX > 0.05) {
      entryRampClosed = true;
      // Bisekce hledá NEJMENŠÍ (nejhlubší) X mezi currentX (selže) a
      // entryRampAnchor.x (poslední úspěšný krok, triviálně projde) —
      // udržuje invariant loX=selže, hiX=projde a sbíhá k hranici odshora.
      // Nejvýš JEDNU vrstvu pod kotvou (pravidlo 3) — kotva z povrchu nad
      // vypadlými vrstvami by jinak dala rampu přes víc vrstev naráz
      // (part-17: X 17,7 → 9,9 při ap 3, držák v materiálu).
      // „Jedna vrstva" v soustavě HLOUBEK: kotva z povrchu (`first`) leží
      // o `anchorLiftL` nad offsetovou čarou, mřížka o `noseLiftL` (u polygonu
      // 0,8 × 0) — viz `freshTooDeep` v openPass.js.
      const anchorDepthX = entryRampAnchor.x - (entryRampAnchor.first ? anchorLiftL - noseLiftL : 0);
      let loX = Math.max(currentX, anchorDepthX - step - 1e-6), hiX = entryRampAnchor.x;
      let bestCiv = null, bestX = null;
      // ── SKEN TU ŽÁDNÉ INTERVALY NEVRACÍ ──────────────────────────────────
      // Test „scan() ještě pustí" nemohl v tomhle režimu projít NIKDY. Řetěz
      // vzniká právě tehdy, když `scan` vrátí PRÁZDNO (proto ta rampa od
      // hranice rozsahu vůbec je), takže `midIv` bylo pokaždé null, bisekce
      // jen sunula `loX` a uzavírací krok se nevydal.
      //
      // Nález uživatele 3. 9. 2026: rozsah Z uprostřed hřídele, žebřík hloubek
      // 12,803 → 9,803. Na hřídeli je hrubovací offset 10,317, takže vrstva
      // 9,803 tam nesmí — a mezi 12,803 a offsetem zůstalo 2,49 mm stát.
      //
      // V prázdném režimu se proto ptáme TÝMŽ způsobem jako hlavní blok rampy:
      // pustí přímka zanoření z kotvy na hloubku `mid` a je pod ní kus okna,
      // kde kontura nebrání? DVĚ MEZE, bez kterých to vyrábí smetí: krok musí
      // být MĚLČÍ než hloubka, na které řetěz selhal (jinak bisekce skončí na
      // `bestX === currentX`, tedy na hloubce, o které víme, že nejde), a okno
      // musí být delší než krok skenu (`holder-casting-slanted-face` dostal
      // průchod dlouhý 0,13 mm, `part-1` 0,05 mm).
      const stepWindow = (mid) => {
        if (!(mid - currentX > 0.05)) return null;
        const zS = entryRampAnchor.z - (entryRampAnchor.x - mid) / effPlungeTanL;
        if (!(zS > effZMin - 0.05)) return null;
        // CELÁ přímka zanoření, ne jen dosedací bod: rampa je řezný pohyb,
        // takže kde protne offset kontury, tam ukrojí hotový tvar (viz
        // rampClearOfContour v entryRamp.js).
        if (!rampClearOfContour(entryRampAnchor.x, entryRampAnchor.z, mid, zS)) return null;
        let zEnd = effZMin;
        for (let zw = zS - dzScan; zw > effZMin; zw -= dzScan) {
          if (blockedAt(mid, zw)) { zEnd = refineEngageZ(mid, zw + dzScan, zw, 0.01); break; }   // tol jako blockedAt (runScan.js)
        }
        return (zS - zEnd > dzScan) ? { zStart: zS, zEnd } : null;
      };
      // ── INTERVAL, KTERÝ NEZAČÍNÁ NA VJEZDU (30. 9. 2026) ──────────────────
      // Třetí případ vedle „první interval otevřený zprava" a „sken prázdný":
      // sken něco najde, ale interval nezačíná přesně na `entryZ` (`firstOpen`
      // false) — typicky údolí, kde u hranice úseku ještě kousek brání offset
      // stěny. Bisekce takový interval zahodila jako kapsu, `loX` se sunulo až
      // ke kotvě a poslední (tenčí) vrstva na dno se nevydala — pravidlo 3
      // („poslední vrstva se udělá vždy").
      //
      // Nález: `holder-casting-slanted-face` (polygon, ap 2) od sjednocení
      // generátoru 25. 9. 2026 — řetěz v údolí Z 22,4…68,6 skončil na X 11,846,
      // dno je 11,655 → na dně zůstalo 0,19 mm a dokončení tam vjelo kolmo
      // (`G1 X11.543`, 90° místo 15°). Na X 11,72…11,846 vracel sken interval
      // Z 68,27…22,59, přímka zanoření z kotvy (Z 28,83) do něj dosedá.
      //
      // Platí týž výklad jako u prázdného skenu (`stepWindow`): krok se vydá,
      // když přímka zanoření z kotvy dosedne DOVNITŘ některého intervalu,
      // celá přímka mine konturu a pod dosedem zbývá víc než krok skenu.
      // Interval už prošel obálkou držáku (`scan`), okno se jen zkrátí na dosed.
      const landWindow = (mid, ivs) => {
        if (!(mid - currentX > 0.05)) return null;
        const zS = entryRampAnchor.z - (entryRampAnchor.x - mid) / effPlungeTanL;
        const iv = ivs.find(v => v.zStart >= zS - 1e-6 && zS - v.zEnd > dzScan);
        if (!iv || !rampClearOfContour(entryRampAnchor.x, entryRampAnchor.z, mid, zS)) return null;
        return { zStart: zS, zEnd: iv.zEnd };
      };
      for (let k = 0; k < 20; k++) {
        const mid = (loX + hiX) / 2;
        const midScan = scan(mid, entryZ, effZMin, true);
        const midIv = (midScan.firstOpen && midScan.intervals.length > 0) ? midScan.intervals[0] : null;
        const zSmid = midIv ? entryRampAnchor.z - (entryRampAnchor.x - mid) / effPlungeTanL : null;
        const win = midIv ? null : (midScan.intervals.length === 0 ? stepWindow(mid) : landWindow(mid, midScan.intervals));
        if (midIv && zSmid > midIv.zEnd + 0.05
            && rampClearOfContour(entryRampAnchor.x, entryRampAnchor.z, mid, zSmid)) {
          bestCiv = midIv; bestX = mid; hiX = mid;
        } else if (win) {
          bestCiv = win; bestX = mid; hiX = mid;
        } else {
          loX = mid;
        }
      }
      // UŽ JETÉ OKNO SE NEVYDÁVÁ PODRUHÉ (12. 10. 2026). Kus téže hloubky za
      // vzduchovou mezerou (`airEntry`) si staví vlastní vjezd s čerstvým stavem
      // řetězu, takže řetěz od hranice rozsahu zůstane „otevřený" — a uzavírací
      // krok pak vydal tutéž vrstvu znovu (part-11 zleva: X 29,566 Z 40…80
      // dvakrát, druhý průchod 40 mm posuvem vzduchem).
      const zS2c = bestCiv ? entryRampAnchor.z - (entryRampAnchor.x - bestX) / effPlungeTanL : null;   // (uzavírací krok jde až na DALŠÍ hloubce — hledá se v celém úseku)
      const winCovered = bestCiv && passes.slice(regionMark).some(q => q && q.type === 'long'
        && Math.abs(q.x - bestX) < 0.02 && Number.isFinite(q.zStart) && Number.isFinite(q.zEnd)
        && Math.max(q.zStart, q.zEnd) >= Math.max(zS2c, bestCiv.zEnd) - 0.05 - dzScan
        && Math.min(q.zStart, q.zEnd) <= Math.min(zS2c, bestCiv.zEnd) + 0.05 + dzScan) || (bestCiv && closeStepWindowLayered(passes.slice(regionMark), bestX, entryRampAnchor.z, bestCiv.zEnd, step, dzScan));   // projedou ho běžné vrstvy (closeStepCovered.js)
      const closeRamp = bestCiv && { x: bestX, zStart: zS2c, zEnd: bestCiv.zEnd, ramp: { x0: entryRampAnchor.x, z0: entryRampAnchor.z } };   // držák na rampě do SKUTEČNÉHO polotovaru (ap 6 u9 WL: kolize 11,3 mm²; residualGuard.js)
      if (bestCiv && entryRampAnchor.x - bestX > 0.05 && !winCovered && !(machiningRangeX && bestX > machiningRangeX.xHi + noseLiftL + 0.005) && residEntryArea(closeRamp, [], RESIDUAL_FIT_TOL, stockLoopFullL) <= RESIDUAL_FIT_TOL) {   // nad 📐 X max se nevydává (pravidlo 12)
        const zS2 = zS2c;
        const finalPass = { type: 'long', x: bestX, zStart: zS2, zEnd: bestCiv.zEnd, blocked: true };
        finalPass.ramp = { x0: entryRampAnchor.x, z0: entryRampAnchor.z };
        finalPass.entryRangeRamp = true;
        // Uzavírací krok řetězu přichází až PO celé hloubkové smyčce, takže se
        // mezi něj a kotvu mohlo vklínit zanoření do kapsy z některé hloubky —
        // pak nástroj na kotvě nestojí a přesun uvnitř kapsy by vedl skrz
        // materiál (viz chainTipIs výš).
        if (!entryRampAnchor.first && chainTipIs(entryRampAnchor)) {
          finalPass.pocketReposition = true;
          finalPass.rampFeedFrom = { x: entryRampAnchor.x, z: entryRampAnchor.z };
        }
        // Poslední (kratší než Hloubka ap) krok řetězu dosedl na konturu —
        // schod vůči kroku NAD ním se dobere sledováním obrysu, stejně jako
        // u běžného průchodu „bez schodků" a u dokončení ořízlé rampy níž.
        // Bez toho průchod končil nasucho a hned odskočil (reálný nález na
        // díle uživatele: poslední schod na kuželu u čela zůstal nedojetý).
        // Napojení se NEtestuje přes traceIfContinuous (jako u dokončení
        // ořízlé rampy níž): konec tohohle průchodu bere booleovská větev ze
        // VZORKOVANÉ geometrie, takže na STRMÉ stěně leží o desetinu mm v Z
        // jinam než analytický dotyk offsetu — a desetina v Z je na stěně se
        // sklonem ~3,7 skoro půl mm v X, tedy nad pevnou tolerancí 0,1 mm.
        // Dojezd se pak zahodil celý a schod zůstal stát (reálný nález na díle
        // uživatele: „dojelo to přímo pod zanořováním k čelu a odskok").
        // Proti nebezpečnému případu (jiná větev kontury u zápichu, part-10:
        // sjezd 6 mm pod hotovní konturu) chrání shift níž — emise stejně jede
        // jen KONCOVÉ body segmentů, takže rozhoduje první koncový bod, a ten
        // musí ležet NAD hloubkou průchodu.
        if (prms.noStepRoughing) {
          const loTopX = entryRampAnchor.first ? Math.max(entryRampAnchor.x, currentX + step) : entryRampAnchor.x, lo = holderTrimLeadOut(
            traceOffsetPath(bestCiv.zEnd, findLeadOutEndZ(bestCiv.zEnd, loTopX, -Infinity, traceFloorL)), true);
          dropLeadOutHead(lo, bestX); capLeadOutDescent(lo, bestX - step);   // pravidlo 3: sestup nejvýš o ap (leadOutHead.js)
          // Průchod skončil o DRŽÁK, ne o konturu (okno z `scan`) → offset na
          // jeho konci leží POD hloubkou a dojezd by začínal pod ní. Emise jede
          // jen koncové body (viz výš), takže vyjede rovnou z konce průchodu;
          // plán musí říkat totéž, jinak model zbytku počítá s dipem, který se
          // nevydá (`holder-region-roughing`: o 0,17 mm níž než realita, Z 100,5,
          // hlídá `tests/cam-strategy-residual`).
          if (lo.length > 0 && lo[0].type === 'line' && lo[0].x1 < bestX - 0.02)
            lo[0] = { ...lo[0], x1: bestX, z1: bestCiv.zEnd };
          clipLeadOutToDepth(lo, loTopX);
          if (lo.length > 0) finalPass.contourLeadOut = lo;
        }
        // Uzavírací krok je MĚLČÍ než hloubka, na které se řetěz zavřel,
        // takže patří PŘED průchody, které tahle hloubka právě vydala — táž
        // hloubková monotonie a táž ochrana řetězu jako u odloženého zanoření.
        let at = passes.length;
        while (at > passMark && Number.isFinite(passes[at - 1].x)
               && passes[at - 1].x < bestX - 1e-6) at--;
        if (at < passes.length
            && (passes[at].pocketReposition || passes[at].cleanApproach
                || (at > passMark && passes[at - 1].noRetract))) at = passes.length;
        passes.splice(at, 0, finalPass);
        // JEDNO ap = JEDEN PRUCHOD, i kdyz se do nej sjizdi nadvakrat.
        // Uzaviraci krok NENI samostatna vrstva: je to jen mezikrok sjezdu
        // do vrstvy pod nim (12,803 minus ap 3 = 9,803). Zanori se na 10,307,
        // popojede v Z a odtud se dozanori na 9,803 - a teprve tam se jede
        // cela vrstva. Vydat obojí jako plnohodnotny pruchod znamena sjet
        // jedno ap DVAKRAT (uzivatel 3. 9. 2026).
        const below = passes[at + 1];
        if (below && below.ramp && !below.entryRangeRamp
            && Number.isFinite(below.x) && Number.isFinite(below.zStart)
            && below.x < bestX - 1e-6) {
          // Kotva se DOPOCITA z uhlu, ne hleda v modelu zbytku: ma sedet
          // PRESNE na konci mezikroku, aby mezi ne emise nevkladala odjezd
          // a prisun (rozdil 0,02 mm stacil na G0 X68.591 a zpatky).
          // Rampa jede k NIZSIMU z, takze jeji zacatek lezi VYS.
          const z0 = below.zStart + (bestX - below.x) / effPlungeTanL;
          if (z0 < finalPass.zStart - 1e-6 && z0 > finalPass.zEnd + 1e-6) {
            // POUZE EMISNI ZNACKY. `zEnd` ani `ramp` se NEMENI: obojí cte
            // model zbytku (a v booleovske vetvi i sken intervalu), takze by
            // se posunul start NEJHLUBSI vrstvy - zmereno, ta se scvrkla
            // z 9,4 mm na 0,21 mm a na dilu zustalo o 18 mm2 vic. Emise
            // proto jen zkrati telo mezikroku, potlaci odjezd a dalsi
            // pruchod necha rampovat rovnou z mista, kde nuz stoji.
            finalPass.emitZEnd = z0;
            finalPass.noRetract = true;
            below.emitChainFrom = true;
          }
        }
        // ── NEJEZDIT NA KONEC A ZPÁTKY, ALE PLYNULE DOLŮ ───────────────────
        // Uživatel 3. 9. 2026: *„to by nemělo jet na konec, ale mělo by to
        // dojet jenom tam, kde mám ten snap, a pak dolů dojet na hloubku ap
        // a pokračovat."* Průchod POD uzavíracím krokem bere TÝŽ pás Z jen
        // o `ap` níž, takže dojet nahoře až na konec, odskočit a vrátit se
        // rychloposuvem na novou rampu je práce navíc — a ta rampa navíc jde
        // desítky mm vzduchem, protože kotvu si hledala, když uzavírací krok
        // ještě neexistoval. Uzavírací krok proto skončí PŘESNĚ tam, kde
        // rampa toho hlubšího začíná, a nůž pokračuje bez odjezdu.
        //
        // Kotva se hledá proti PREFIXU BEZ TOHO PRŮCHODU: líný model by
        // započítal i jeho vlastní řez a `stockEntryRamp` by odpověděla
        // „start už je nad zbytkem" (změřeno — `residTop` vyšel přesně na
        // jeho hloubku) a vrátila null.
      }
    }
    // ── Poslední (kratší) vrstva před nedosažitelnou hranicí ───────────────
    // Hloubková posloupnost jde po celé Hloubce (ap) od povrchu, takže
    // poslední krok obvykle PŘESTŘELÍ hranici, za kterou už geometrie
    // nepustí. Typicky schodiště u čela: čelní hrana destičky se s hloubkou
    // vzdaluje od zdi (mezní čára „dojezd"), až okno vyjde nulové — hloubka
    // pak nevydá NIC a mezi poslední vrstvou a skutečnou hranicí zůstane
    // stát celý schod ap (reálný nález na díle uživatele: „chybí mi tam
    // jedna vrstva" pod poslední vrstvou u čela).
    // Bisekce najde nejhlubší X, kde sken ještě pustí použitelný vjezd, a
    // vrstvu tam dokončí — týž princip jako uzavření řetězu rampy výš, jen
    // pro obyčejný otevřený vjezd (tam žádný řetěz neběží).
    // JEN u nezakrytého vjezdu zprava (`!entryCapped`): stojí-li vjezd na
    // umělé hranici (rozsah 📐 / hranice úseku / posunutý start zanoření),
    // patří tam RAMPA a uzavření řetězu si řeší entryRampClosed výš — obyčejná
    // vrstva by se do neobrobeného materiálu zapíchla svisle.
    if (passes.length === passMark && !entryCapped && lastDepthWithPasses !== null
        && lastDepthWithPasses - currentX > 0.1) {
      let loX = currentX, hiX = lastDepthWithPasses;   // loX = nepustí, hiX = pustí
      let bestIv = null, bestX = null;
      for (let k = 0; k < 20; k++) {
        const mid = (loX + hiX) / 2;
        const ms = scan(mid, entryZ, effZMin, true);
        const iv0 = (ms.firstOpen && ms.intervals.length > 0) ? ms.intervals[0] : null;
        // `firstOpen` říká jen, že sken zprava začal ve volnu — krátký kus u
        // horní meze (pás vůle před čelem kratší než `dzScan`) ale ze seznamu
        // vypadne a `intervals[0]` je pak interval ZA stěnou kontury, kam se
        // zprava vjet nedá. Nález 7. 10. 2026 (hřídel s osazením, rε 0,8):
        // „poslední vrstva" X 5,214 v pásu vůle za koncem polotovaru
        // Z −62,1…−62,8 a k ní rampa 5° přes celý díl (`G1 X5.214 Z-62.000`).
        // Klíč plátku `realStockLayers` (pravidlo 9).
        // Stěna se tu bere PŘÍSNĚJI než v `blockedAt` (offset nad X − 0,01,
        // ne nad X + 0,01): sken intervalů (Clipper nad vzorkovaným
        // offsetem) a `blockedAt` se o tu setinu neshodnou. Těsně POD
        // plošinou (X 8,69 proti offsetu 8,70) sken plošinu zablokuje
        // a `intervals[0]` je až zápich za ní, `blockedAt` ale řekne „volno"
        // — bisekce pak vrátila poslední vrstvu jen v zápichu a obě plošiny
        // zůstaly 0,3 mm nad přídavkem (vyvrtávání ⌀30 s vybráním ⌀36,
        // 8. 10. 2026). Teď dojde k hloubce, kde vrstva vede od vjezdu přes
        // plošiny celá.
        const openR = !iv0 || !ins.realStockLayers || (() => {
          for (let z = iv0.zStart + dzScan; z < entryZ - 1e-9; z += dzScan) {
            const o = offsetXAt(z);
            if (o !== null && o > mid - 0.01) return false;
          }
          return true;
        })();
        // Pravidlo 2 (držák se musí vejít) i tady: sken intervalů zná jen
        // hotovou konturu a konce mělčích průchodů, ne materiál, který STOJÍ
        // (nedosažitelné údolí vpravo). Hloubková smyčka se na to ptá modelu
        // zbytku (`entryHolderArea`, viz posun vjezdu výš) — tahle bisekce ne,
        // a tak sem vracela právě vrstvy, které hloubková smyčka kvůli držáku
        // nevydala. Nález uživatele 6. 10. 2026: PCLNR u levé stěny údolí,
        // svislý sjezd u Z 78,5 a hlava 31 mm vpravo v pásu odlitku na kuželi
        // (9 kolizí držáku až 24 mm²; PWLNR 4).
        const holderOk = !iv0 || !orderAware
          || entryHolderArea(mid, iv0.zStart + entryApproachDz(prms)) <= ENTRY_FIT_TOL;
        if (iv0 && iv0.zStart - iv0.zEnd >= dzScan && holderOk && openR) { bestIv = iv0; bestX = mid; hiX = mid; }
        else loX = mid;
      }
      if (bestIv && lastDepthWithPasses - bestX > 0.1) {
        const closePass = { type: 'long', x: bestX, zStart: bestIv.zStart, zEnd: bestIv.zEnd, blocked: bestIv.blocked };
        // ── POSLEDNÍ VRSTVA SJEDE PO DNĚ ÚDOLÍ (8. 10. 2026) ───────────────
        // Hlubší hloubka nevydala nic, takže tahle vrstva je poslední všude,
        // kudy jede — i nad údolím, které je pod ní mělčí než `ap` (zápich,
        // kam destička dosáhne jen po mezní čáře). Rovně přes něj by v údolí
        // zůstal klín až 0,5 mm nad přídavkem (pravidlo 3; vyvrtávání ⌀30
        // s vybráním ⌀36, CCMT/DCMT). Tělo vrstvy proto skončí na hraně
        // údolí a dál se jede po obrysu jako dojezd „bez schodků" — přes
        // dno, zpátky nahoru a dál, dokud obrys nevystoupá k vrstvě nad ní.
        // Klíč plátku `closingLayerTracesFloor`.
        let dipZ = null;
        if (ins.closingLayerTracesFloor && prms.noStepRoughing) {
          let zOk = bestIv.zStart;
          for (let z = bestIv.zStart; z > bestIv.zEnd + 1e-9; z -= 0.05) {
            const o = offsetXAt(z);
            if (o === null || o >= bestX - 0.02) { zOk = z; continue; }
            if (o < bestX - 0.05) { dipZ = zOk; break; }
          }
        }
        if (dipZ !== null && dipZ < bestIv.zStart - dzScan) {
          const lo = holderTrimLeadOut(traceOffsetPath(dipZ,
            findLeadOutEndZ(dipZ, lastDepthWithPasses, -Infinity, Math.max(traceFloorL, effZMin))), true);
          clipLeadOutToDepth(lo, lastDepthWithPasses);
          if (!prms.noStepRoughingFace && isFaceLeadOut(lo)) lo.length = 0;
          if (lo.length > 0) {
            closePass.zEnd = dipZ;
            closePass.blocked = true;
            closePass.contourLeadOut = lo;
          }
        }
        if (!closePass.contourLeadOut && prms.noStepRoughing && bestIv.blocked) {
          // Schod vůči vrstvě NAD ní se dobere sledováním obrysu, stejně
          // jako u běžného průchodu „bez schodků".
          const lo = holderTrimLeadOut(
            traceOffsetPath(bestIv.zEnd, findLeadOutEndZ(bestIv.zEnd, lastDepthWithPasses, -Infinity, traceFloorL)), true);
          dropLeadOutHead(lo, bestX);
          clipLeadOutToDepth(lo, lastDepthWithPasses);
          if (!prms.noStepRoughingFace && isFaceLeadOut(lo)) lo.length = 0;
          if (lo.length > 0) closePass.contourLeadOut = lo;
        }
        passes.push(closePass);
      }
    }
    // Dno MIMO misku (plošina, osazení) se uzavírá až tehdy, když hloubka
    // pod ním nevydala NIC: jinak ho objede dojezd „bez schodků" hlubší
    // vrstvy a vrstva na dně by byla navíc (tenká vrstva mezi plnými).
    // Vloží se místo téhle (prázdné) hloubky.
    if (passes.length === passMark && noseLiftL > 0 && lastDepthWithPasses !== null
        && lastDepthWithPasses - currentX > 0.1) {
      const floors = collectFloors(currentX, regZLo, regZHi, false);
      if (floors.length > 0) {
        for (const f of floors) floorsDone.add(f.F.toFixed(4));
        depths.splice(depthIdx, 1, ...floors.map(f => f.F));
        depthIdx--;
        continue;
      }
    }
    if (fWins) attachPlateauDescent(passes, passMark, currentX, fWins, traceOffsetPath, offsetXAt);
    if (passes.length > passMark) lastDepthWithPasses = currentX;
    // Zanoření se stropem držáku (entryZ posunutý doleva, viz výš) bere
    // MENŠÍ průměr, než na jaký v tomhle Z-okně dosáhly ostatní regiony —
    // v pořadí se proto odloží až za ně, ať hrubování jde odshora dolů
    // a nezačíná zanořením (reálný požadavek uživatele).
    // Zanoření na hranici REGIONU se odkládá stejně jako posunutý vjezd:
    // „co je nahoře, má přednost" — nejdřív se odeberou všechny větší průměry
    // a teprve pak se rampou sjede pod hranicí do menšího (jinak by nad
    // zanořeným nástrojem stál materiál, který se teprve bude brát).
    // `noRampNeeded` = na hranici úseku je nad břitem VZDUCH (viz výš).
    // Pak neplatí ani důvod k odložení: odkládá se proto, aby nad zanořeným
    // nástrojem nestál materiál, který se teprve bude brát — a tady žádný
    // nestojí. Bez téhle výjimky skončily vrstvy 46,618…31,618 AŽ ZA
    // uzavírací bisekcí na X 30,715, tedy za HLUBŠÍM průchodem: ten pak vzal
    // celý kužel sám (78,7 mm², tříska 7,0 mm) a vrstvy po něm jely naprázdno.
    // Pořadí uvnitř úseku musí jít po klesajících průměrech — „co je nahoře,
    // má přednost" (docs/cam-pravidla-drah.md §6.0).
    if (entryZ !== effZMax || (regionCapped && !noRampNeeded)) {
      for (let i = passMark; i < passes.length; i++) passes[i].__deferEntry = true;
    }
  }
  // Dokončení ořízlých ramp (viz pendingRampCompletions výš) — teprve TEĎ,
  // po celé hloubkové smyčce tohoto regionu, je jisté, že žádná další
  // (hlubší) vrstva ten klín materiálu sama nenajde. Rozděleno na kroky
  // ≤ Hloubka (ap) — jeden souvislý záběr přes celou rampu by zase sebral
  // víc materiálu, než odpovídá nastavené hloubce (reálný nález na díle
  // uživatele). První krok najede bezpečně nad konturou (`pass.ramp` →
  // safeRapidTo), další kroky se jen ODSKOČÍ (`pocketReposition`,
  // stejný vzor jako „dobrat kapsu najednou") a rychloposuvem se vrátí na
  // konec předchozího kroku — odtud pracovní rampa řeže jen nový úsek.
  // Kam až sahá SOUVISLÝ materiál na hloubce X směrem doleva od zFrom: doběh
  // končí tam, kde vůlí-posunutá silueta polotovaru klesne pod hloubku kroku.
  // Za takovou mezerou je jiné místo dílu — vcelku se bere jen materiál, který
  // je V KUSE (stejné pravidlo jako u hranic úseků; reálný nález na díle
  // uživatele: doběh přeletěl celé údolí a dodělával vrstvu na druhé straně).
  //
  // Měří se na CELÉ vůlí-posunuté siluetě (`stockLoopOffsetFullL`, bez ořezu
  // rozsahem 📐): jestli je materiál v kuse, je vlastnost DÍLU, ne zvoleného
  // úseku obrábění. Hranice se dopočítá PŮLENÍM, ne po krocích vzorkování:
  // konec doběhu musí sednout PŘESNĚ na offsetovou čáru. O krok vzorkování
  // vedle by ho emise (`airSplitAxial`) už nesměla dotáhnout — prodloužení
  // výjezdu nesmí přejet konec průchodu — a řez by skončil o vůli dřív
  // (hlídá tests/cam-leadout-step na range-chain-insert-shadow).

  // Průchody PŘEDCHOZÍCH regionů — konstantní po celý tenhle blok, takže
  // se krájí jednou, ne v každém kroku každého řetězu (viz depthCutClampZ).
  const priorPasses = passes.slice(0, regionMark);
  // ── POKRÝVÁ KUS VRSTVY JINÝ PRŮCHOD TÉŽE HLOUBKY? (28. 9. 2026) ─────────
  // Porovnávat celé rozsahy Z nestačí: krok řetězu ramp míří na konec
  // regionu (`stepEndZ`), i když materiál na jeho hloubce končí mnohem dřív
  // a zbytek je vzduch, který emise stejně zahodí. Průchod téže hloubky, který
  // jel jen po konec materiálu, pak „nepokryl" a vrstva se vydala podruhé.
  // Nález uživatele (kulatá R 10, zleva, úsek 2, údolí Z 239–270): vrstvy
  // X 55,595 … 40,595 jely jako „kapsa po kontuře" a hned znovu jako
  // „zanoření v kapse" (`N3910 G1 Z264.100` = `N4320 G1 Z264.100`), X 30,595
  // dvakrát po 98 mm. Kryté musí být jen to Z, kde na té hloubce stojí
  // materiál (týž test jako `intervalHasStock`), a začátek kusu.
  const sameDepthCovers = (cands, x, zHi, zLo) => {
    const own = cands.filter(q => q && q.type === 'long' && Math.abs(q.x - x) < 1e-6
      && Number.isFinite(q.zStart) && Number.isFinite(q.zEnd));
    if (own.length === 0) return false;
    const tol = 0.05 + dzScan;
    const covers = (z) => own.some(q => z <= Math.max(q.zStart, q.zEnd) + tol && z >= Math.min(q.zStart, q.zEnd) - tol);
    if (!own.some(q => Math.max(q.zStart, q.zEnd) >= zHi - 0.05 && Math.min(q.zStart, q.zEnd) <= zHi + 0.05)) return false;
    for (let z = zHi; z >= zLo - 1e-9; z -= dzScan) {
      const top = offsetStockTopXAtZ(z);
      if (top !== null && top >= x - noseLiftL - 1e-9 && !covers(z)) return false;
    }
    return true;
  };
  for (const rc of pendingRampCompletions) {
    let curX = rc.resumeX, curZ = rc.resumeZ, first = true;
    const rcSteps = [];
    while (curX > rc.targetX + 1e-6) {
      const stepX = Math.max(rc.targetX, curX - step);
      const stepZ = curZ - (curX - stepX) / effPlungeTanL;
      const isLastStep = stepX <= rc.targetX + 1e-6;
      // Tenhle úsek přímky zanoření už jednou sjela kapsa za bossem z hlubší
      // vrstvy (plungeLineRuns výš) — roh strmé stěny je pro obě týž bod.
      // Bez tohohle testu se týž klín vyřízl DVAKRÁT: „Průchod 9/10" byl
      // doslovná kopie „Průchodu 4/5" a začínal znovu od vršku zanoření
      // (reálný nález na díle uživatele).
      if (plungeRunCovers(rc.resumeX, rc.resumeZ, stepX, curX)) {
        curX = stepX; curZ = stepZ;   // posuň se po přímce dál (kdyby hlubší krok ještě chyběl)
        continue;
      }
      // Meziкrok nekončí hned po rampě — pokračuje ROVNĚ (jako běžná
      // vrstva) až na společný cíl rc.targetZ (konec polotovaru v tomhle
      // regionu), stejně jako u prvního (nerozděleného) dojezdu. Poslední
      // krok už tam doletí přímo rampou (stepZ === rc.targetZ), navíc
      // rovný úsek nepotřebuje.
      // Rovný úsek mezikroku končí na STĚNĚ KONTURY (straightRunEndZ) — na
      // téhle (mělčí) hloubce může kontura stoupnout dřív než na cílové, tam
      // musí zastavit, aby nepodjel hotovní konturu. Doběh se ale NEomezuje
      // společným cílem rc.targetZ: leží-li stěna až ZA ním, mezikrok tam
      // dojede a schod dobere svým dojezdem (níž). Se stropem na rc.targetZ
      // končil nasucho uprostřed materiálu, přestože vrstva nad ním
      // (o Hloubku ap mělčí) byla obrobená až daleko za tím bodem — reálný
      // nález na díle uživatele.
      // ── MEZERA V MATERIÁLU DOBĚH NEUKONČUJE (1. 9. 2026) ─────────────────
      // Do 1. 9. 2026 se bralo `max(straightRunEndZ, stockRunEndZ)`, tedy „co
      // přijde dřív: stěna kontury, nebo konec SOUVISLÉHO materiálu". Jenže
      // vrstvy NAD tímhle krokem mezeru běžně přeletí: jejich `zEnd` sahá až
      // na konec regionu a emise (`airSplitAxial`) si vzduch sama rozseká na
      // rychloposuv. Krok řetězu se tak jediný zastavoval na první mezeře —
      // a materiál za ní pak musela vzít až o Hloubku (ap) hlubší vrstva,
      // tedy DVOJNÁSOBNÝM záběrem.
      //
      // Nález uživatele 1. 9. 2026 (podélně zleva, `N2510 G1 Z31.957`):
      // vrstva r 28,545 skončila na Z 31,96, přestože r 31,545 nad ní jede
      // až na Z 92. Silueta odlitku tam mezi Z 28,6 a 41,5 klesne pod r 28,5
      // (oblouk R16,5 se středem 43,72) — za tou mezerou ale materiál zase
      // je, až do Z 112. *„Ať to projede přes celé stejně jak ty vrstvy nad
      // tím až do konce."*
      //
      // Zůstává jen `straightRunEndZ` — STĚNA HOTOVNÍ KONTURY, tedy jediná
      // mez, kterou překročit nesmí. Změřeno: +153,6 mm² úběru na sadě,
      // kolize 0/0 v obou standardech, zajezd pod konturu dál 0.
      // ── ALE NE PŘES TO, CO TATÁŽ HLOUBKA UŽ MÁ ZA SEBOU (2. 9. 2026) ──
      // „Jako vrstvy nad tím" neznamená „přes celý díl". Údolí, kterým vede
      // HRANICE REGIONŮ, doběh přeletí (`airSplitAxial` z něj udělá
      // rychloposuv) a zastaví se až o stěnu na druhé straně — jenže tu
      // stěnu už sousední region na TÉŽE hloubce obrobil svým vlastním
      // průchodem. Nález uživatele 2. 9. 2026: „Průchod 40" r 28,545 dojel
      // na Z 112,92, přesně tam, kde skončil „Průchod 32" r 28,545 (jiný
      // region) — 11,8 mm posuvu po hotové dráze.
      //
      // Meze jsou DVĚ. První je DNO OKNA SVÉHO ÚSEKU (`regionFloorZ`, totéž,
      // čím se řídí hloubková smyčka výš) — přidáno 6. 9. 2026. Bez něj krok
      // řetězu přeletěl údolí a dodělával vrstvu na druhé straně hranice:
      // na dílu uživatele jel „Průchod 9" r 47,045 rovnou Z 205,142 → −5,000,
      // tedy 210 mm přes CELÝ díl a přes obě hranice úseků, a materiál za
      // hranicí pak vzal ještě podruhé vlastní průchod sousedního úseku
      // (r 47,045 Z 142,828 → 119,340). Tím padalo pravidlo §6.0
      // „nepřejíždět, dokud není celá pravá strana hotová" — a to je
      // PODMÍNKA, ne optimalizace.
      //
      // Dno okna bylo jako mez zamítnuté 2. 9. 2026 kvůli −197 mm² úběru.
      // Jenže úběr tady vetovat nesmí: `docs/cam-pravidla-drah.md:405`
      // („plán s dělením smí vetovat jen DRŽÁK, nikdy úběr") — hranice úseku
      // vzniká tam, kde mezní čára hlídání destičky VYJEDE Z POLOTOVARU,
      // takže za ni se materiál z téhle strany nedá vzít a patří sousedovi.
      //
      // Druhá mez je EVIDENCE — kam až na téhle hloubce dojel JINÝ REGION, a
      // to jen tehdy, když doběh v jeho úseku KONČÍ (viz depthCutClampZ:
      // ostrůvek uprostřed jízdy stopku nedělá, to stálo dalších 153,7 mm²).
      // Zůstává i po přidání dna okna: pokrývá hranice, které se na téhle
      // hloubce ROZPUSTILY (v kůře dna údolí), kde okno samo nezastaví.
      //
      // Uvnitř SVÉHO okna je „přeletět mezeru a pokračovat" pořád to, co
      // doběh dělat MÁ (rozhodnutí 1. 9. 2026, +153,6 mm²) — tam vrstvy
      // teprve vznikají.
      //
      // A když stopka padne, doběh KONČÍ U OFFSETOVÉ ČÁRY POLOTOVARU, ne až
      // za mezerou. Pravidlo „mezera doběh neukončuje" má smysl, dokud za ní
      // něco zbývá — když je to obrobené, přeletět údolí znamená rychloposuv
      // přes 24 mm a za ním pahýl 0,3 mm. Uživatel 2. 9. 2026: *„tady to jede
      // zas na druhou stranu, místo aby to končilo u offsetové čáry od
      // polotovaru"*. `stockRunBackZ` je POSLEDNÍ hrana materiálu před stopkou
      // — mezery po cestě se přeletí dál (to je pravidlo z 1. 9. 2026), jen
      // se nepokračuje ZA ni. Uživatel místo ukázal snapem: X 28,822 Z 79,975.
      const rawEndZ = straightRunEndZ(stepX, stepZ, traceFloorL);
      const szStep = stockZRangeAt(stepX);
      const rcFloor = Math.max(traceFloorL,
        depthCutClampZ(priorPasses, stepX, stepZ, rawEndZ),
        szStep ? regionFloorZ(_region, stepX, szStep) : -Infinity);
      const stepEndZ = isLastStep ? stepZ
        : (rcFloor > traceFloorL
          ? Math.max(straightRunEndZ(stepX, stepZ, rcFloor), stockRunBackZ(stepX, stepZ, rcFloor))
          : rawEndZ);
      // ── TUHLE VRSTVU UŽ JEDE HLOUBKOVÁ SMYČKA (26. 9. 2026) ─────────────
      // `plungeRunCovers` výš zná jen kapsy, které sjely RAMPOU. Průchod
      // údolím za hrbem ale do kapsy vjíždí NÁJEZDEM PO KONTUŘE (po přeřazení
      // přes hrb ho `humpOrder.js` nahradí zanořením shora po téže přímce),
      // takže ho evidence přímek nevidí — a řetěz pak celé údolí projel
      // podruhé vzduchem. Nález uživatele 26. 9. 2026 (kulatá R 10): za
      // „Průchodem 35" (`N1900 G1 Z195.278`) jel „Průchod 36 (oblouk G3)"
      // a „zanoření v kapse" doslova po týchž vrstvách X 58,045 … 50,545.
      // Krok se proto vynechá, když na TÉŽE hloubce v tomhle úseku už jede
      // průchod, který pokryje celý jeho rozsah Z (začne na přímce nebo
      // dřív a dojede aspoň tam, kam krok). Odložené vjezdy (`__deferEntry`)
      // se nepočítají — o těch se rozhodne až na konci úseku a můžou vypadnout.
      // Řetěz se tím přeruší: předchozí krok odjede normálně a další vydaný
      // krok najede jako PRVNÍ (zvenku), ne `pocketReposition` z místa, kde
      // nástroj nestojí.
      if (passes.some((q, qi) => qi >= regionMark && q && q.type === 'long' && !q.rampCompletion
          && !q.__deferEntry && Math.abs(q.x - stepX) < 1e-6
          && Number.isFinite(q.zStart) && Number.isFinite(q.zEnd)
          && q.zStart >= stepZ - 0.05 && q.zEnd <= stepEndZ + 0.05)
          || sameDepthCovers(passes.filter((q, qi) => qi >= regionMark && q && !q.rampCompletion && !q.__deferEntry),
            stepX, stepZ, stepEndZ)) {
        if (rcSteps.length > 0) delete rcSteps[rcSteps.length - 1].noRetract;
        first = true;
        curX = stepX; curZ = stepZ;
        continue;
      }
      const stepPass = { type: 'long', x: stepX, zStart: stepZ, zEnd: stepEndZ, blocked: true };
      // Řetěz dorampování strmé stěny — stejná povaha jako entryRangeRamp:
      // kroky leží NAD SEBOU podél TÉŽE stěny, nejsou to nezávislé bossy.
      // Značka je vyloučí z heuristiky „pravých stěn kapes" níž (viz tam).
      stepPass.rampCompletion = true;
      if (first) {
        // KOTVA PRVNÍHO KROKU ŘETĚZU LEŽÍ V MATERIÁLU. Sem nástroj teprve
        // PŘIJÍŽDÍ zvenčí, a `safeRapidTo` je bezpečná jen proti KONTUŘE, ne
        // proti polotovaru — u odlitku proto sjede rychloposuvem dovnitř
        // odlitku a zbytek na kotvu dojede RADIÁLNĚ. To je kolmý zápich,
        // který §3.1 u tohohle plátku zakazuje.
        //
        // Nález uživatele 7. 9. 2026: `N700 G0 X46.345` + `N710 G1 X44.545`
        // na Z 195,812, kde má plánovací silueta r 65,2 — tedy 1,8 mm
        // radiálně do plného materiálu. *„Tohle jede kolmo do materiálu,
        // protože mi tam chybí dodělat to zanořování."*
        //
        // Řešení podle poznámky „kotva rampy leží v materiálu": kotvu
        // NEZVEDAT (na ní visí celý řetěz), ale PRODLOUŽIT RAMPU po TÉŽE
        // přímce zanoření až na povrch. Nástroj pak vjíždí do materiálu
        // pod úhlem zanoření od jeho hrany, ne kolmo z jeho nitra.
        // Prodloužit se smí nejvýš o JEDNU Hloubku záběru (ap): výš už
        // materiál sebrala předchozí vrstva, takže tam nástroj vjíždí
        // vyčištěným prostorem. Bez tohohle stropu rampa začínala na PŮVODNÍM
        // povrchu odlitku a jela pak 63 mm v Z posuvem místem, které je
        // dávno obrobené (změřeno na díle uživatele: start až Z 258,668).
        const surf = offsetStockTopXAtZ(curZ);
        const x0 = (surf !== null && surf > curX + 0.05)
          ? Math.min(surf, curX + step)
          : curX;
        stepPass.ramp = (x0 > curX + 0.05)
          ? { x0, z0: curZ + (x0 - curX) / effPlungeTanL }
          : { x0: curX, z0: curZ };
        // Povrch polotovaru nezná, co z té přímky už sjela mělčí vrstva —
        // prodloužení se na konci sráží na zbývající materiál
        // (ops/long/rampOverCut.js).
        if (x0 > curX + 0.05) stepPass.__rampAnchor = { x: curX, z: curZ };
        first = false;
      } else {
        stepPass.ramp = { x0: curX, z0: curZ };
        stepPass.pocketReposition = true;
        stepPass.rampFeedFrom = { x: curX, z: curZ };
      }
      // Poslední krok smí normálně odjet (retrakt); mezikroky se ŘETĚZÍ
      // beze změny polohy (noRetract) — návaznost řeší odskok+reposition
      // NÁSLEDUJÍCÍHO kroku (pocketReposition výš), ne odjezd tohoto.
      if (stepX > rc.targetX + 1e-6) stepPass.noRetract = true;
      if (prms.noStepRoughing) {
        // Krok dosedl na konturu — schod vůči kroku NAD ním se dobere
        // sledováním obrysu, stejně jako u běžného průchodu „bez schodků"
        // (jinak zůstane mezi rampou a hotovní konturou klín; reálný nález
        // na díle uživatele v údolí). Platí i pro MEZIKROKY řetězu: každý
        // z nich je plnohodnotná vrstva na své hloubce a schod vůči vrstvě
        // nad sebou si dobírá sám (dřív dojížděl jen poslední krok, takže
        // mezikrok skončil nasucho na stěně — reálný nález na díle
        // uživatele). Návaznost řetězu to nerozbíjí: následující krok se
        // stejně odskočí a rychloposuvem vrátí na konec rampy toho
        // předchozího (`pocketReposition`/`rampFeedFrom` výš).
        const lo = holderTrimLeadOut(traceIfContinuous(
          traceOffsetPath(stepEndZ, findLeadOutEndZ(stepEndZ, curX, -Infinity, traceFloorL)),
          stepX, stepEndZ), true);
        dropLeadOutHead(lo, stepX);
        clipLeadOutToDepth(lo, curX);
        if (lo.length > 0) stepPass.contourLeadOut = lo;
      }
      rcSteps.push(stepPass);
      curX = stepX; curZ = stepZ;
    }
    if (rcSteps.length === 0) continue;
    // ── Kam v pořadí ten dobírací řetěz patří ─────────────────────────────
    // Rozhodnout SE MUSÍ až tady (dřív není jisté, že klín nevezme některá
    // hlubší vrstva sama), ale VYDAT se nemusí až tady. Přišitý na konec
    // regionu skočil mělký dobírák (např. Ø44,5) až za nejhlubší vrstvy
    // (Ø19,5) — program pak „dodělával nakonec" místo aby šel po vrstvách
    // dolů (reálná stížnost uživatele). Blok se proto vloží hned za poslední
    // průchod, který je ještě stejně hluboký nebo mělčí; hloubková
    // posloupnost tak zůstane monotónní.
    const deepestStepX = rcSteps[rcSteps.length - 1].x;
    let at = passes.length;
    while (at > regionMark && passes[at - 1].x < deepestStepX - 1e-6) at--;
    // Řetěz se nesmí rozříznout: `pocketReposition`/`noRetract` počítají
    // s tím, že nástroj stojí na konci PŘEDCHOZÍHO průchodu. Vložit blok mezi
    // ně by ten rychloposuv poslal skrz materiál — v takovém případě zůstane
    // dobírák na konci regionu (bezpečné, jen dřívější pořadí).
    if (at < passes.length
        && (passes[at].pocketReposition || passes[at].cleanApproach
            || (at > regionMark && passes[at - 1].noRetract))) at = passes.length;
    passes.splice(at, 0, ...rcSteps);
  }
  // Kus vrstvy před `zCap` (viz výš), který celý projede dobírací řetěz ramp
  // na téže hloubce, by jel podruhé vzduchem (pravidlo 5) — zahodí se.
  for (let i = passes.length - 1; i >= regionMark; i--) {
    const p = passes[i];
    if (!p || !p.__preCap) continue;
    delete p.__preCap;
    const lo = Math.min(p.zStart, p.zEnd), hi = Math.max(p.zStart, p.zEnd);
    if (passes.some((q, qi) => qi >= regionMark && q && q.rampCompletion && Math.abs(q.x - p.x) < 1e-6
        && Math.min(q.zStart, q.zEnd) <= lo + 0.05 && Math.max(q.zStart, q.zEnd) >= hi - 0.05)) passes.splice(i, 1);
  }
  // Přesun odloženého zanoření na konec TOHOTO REGIONU (stabilně, pořadí
  // uvnitř skupin zůstává) — „co je nahoře, má přednost". Region je vlastní
  // Z-zóna dílu: odsouvat zanoření až za VŠECHNY ostatní regiony nemá důvod
  // (materiál nad ním vzaly vrstvy tohohle regionu) a jen to zbytečně tříští
  // pořadí — zanoření patří hned za poslední vrstvu svého místa (reálný nález
  // na díle uživatele: zanoření se dělalo úplně nakonec programu).
  if (passes.length > regionMark) {
    const { head, tail } = splitDeferred(passes, regionMark);   // + navazující uzavírací krok (ops/long/deferSplit.js)
    // ── DRŽÁK U ODLOŽENÝCH VJEZDŮ ────────────────────────────────────────
    // Odložené zanoření se provede až ZA celým regionem, takže se musí
    // posuzovat proti tomu, co po regionu ZBUDE — ne proti stavu v okamžiku
    // plánování. Hlídat to už při hledání kotvy nejde: tam je zapsaná jen
    // hrstka průchodů a model pak zamítá vjezdy do prostoru, který v době
    // provedení dávno nestojí (na range-end-leadout 119 mm² „vnoření" proti
    // materiálu, který tam není — stálo to 21 % úběru).
    //
    // Zahazuje se od PRVNÍHO nevyhovujícího dál: řada jde po klesajících
    // průměrech, takže hlubší zákroky jsou na tom vždycky hůř, a useknutí
    // konce nepřetrhne řetěz uprostřed (`noRetract`/`rampFeedFrom` míří
    // dopředu, poslední průchod žádného následníka nepotřebuje).
    if (tail.length > 0 && capTab) {
      const floor = newFloorTab();
      for (let i = 0; i < regionMark; i++) notePassInto(floor, passes[i]);
      for (const p of head) notePassInto(floor, p);
      T.activeFloorTab = floor;
      // ZAHAZUJE SE JEN TO, CO LEŽÍ POD ZAHOZENÝM (24. 9. 2026). Dřív se
      // zahodilo všechno od PRVNÍHO nevyhovujícího dál — jenže řada zahrnuje
      // i kusy daleko v Z (bossy dál vlevo), kterých se ten náraz netýká.
      // Na dílu uživatele s upichovákem tak kvůli držáku u stěny Z 203
      // (nad kapsou za hrbem, kterou držák nevezme) vypadla CELÁ levá část
      // dílu Z 0…195. Hlubší průchod, který leží v rozsahu Z zahozeného,
      // se zahodí dál (řezal by pod stojícím materiálem); jinde se jede.
      // Řetěz kapsy navazující na zahozený průchod padá s ním.
      const dropped = [];
      const keep = [];
      let chainDropped = false;
      for (let i = 0; i < tail.length; i++) {
        const p = tail[i];
        if (!p || p.type !== 'long' || !Number.isFinite(p.x) || !Number.isFinite(p.zStart)) { keep.push(p); continue; }
        // Leží-li zahozený kus mělčí vrstvy jen u ZAČÁTKU tohoto průchodu,
        // začátek se posune za něj (pod ním stojí materiál); zbytek jede.
        if (!p.ramp && !p.contourLeadIn && !p.pocketReposition && !p.cleanApproach) {
          const dirS = p.zStart > p.zEnd ? -1 : 1;
          for (let guard = 0; guard < dropped.length; guard++) {
            // Kus ležící na cestě průchodu (u začátku nebo kousek za ním) —
            // začátek se posune za něj, kus vpravo od něj je stejně krátký.
            const zHiNow = Math.max(p.zStart, p.zEnd), zLoNow = Math.min(p.zStart, p.zEnd);
            const cover = dropped.find(d => p.x < d.x - 1e-6 && zLoNow < d.zHi && zHiNow > d.zLo
              && (dirS < 0 ? d.zLo < p.zStart : d.zHi > p.zStart));
            if (!cover) break;
            // + vůle polotovaru v Z: držák musí projít i proti offsetové čáře
            // (odlitek smí být až tak velký), ne jen proti nakreslenému obrysu.
            const clrZ = (stockClearanceIsZero(prms) ? 0 : stockClearances(prms).z) + 0.5;
            const zS = dirS < 0 ? cover.zLo - clrZ : cover.zHi + clrZ;
            if (dirS < 0 ? zS <= p.zEnd + dzScan : zS >= p.zEnd - dzScan) break;
            p.zStart = zS; p.entryShifted = true; if (plungeDisabled(prms)) p.__plungeOffDrop = true;   // 0°: začátek v materiálu → vynechat
          }
        }
        const zHiP = Math.max(p.zStart, p.zEnd), zLoP = Math.min(p.zStart, p.zEnd);
        const under = dropped.some(d => p.x < d.x - 1e-6 && zLoP < d.zHi && zHiP > d.zLo);
        const chained = chainDropped && (p.pocketReposition || p.cleanApproach);
        // Narazí-li držák jen u ZAČÁTKU rovného průchodu (bez rampy a nájezdu —
        // tam by posun rozbil vjezd), posune se začátek doleva, kam držák projde.
        // Zahodí se jen ten kus (a co leží pod ním), ne celý průchod: díl
        // uživatele s upichovákem ztrácel celý bok bossu Z 139…147, protože
        // průchod X 30,4 začínal u stěny Z 194,5, kde držák visí nad kapsou za hrbem.
        if (!under && !chained && !p.ramp && !p.contourLeadIn && !p.pocketReposition
            && !p.cleanApproach && holderFitAreaAlong(p) > HOLDER_FIT_TOL) {
          const dir = p.zStart > p.zEnd ? -1 : 1;
          const len = Math.abs(p.zStart - p.zEnd);
          for (let d = 1; d < len - dzScan; d += 1) {
            const zS = p.zStart + dir * d;
            if (holderFitAreaAlong({ ...p, zStart: zS }) <= HOLDER_FIT_TOL) {
              dropped.push({ x: p.x, zHi: Math.max(p.zStart, zS), zLo: Math.min(p.zStart, zS) });
              p.zStart = zS; p.entryShifted = true; if (plungeDisabled(prms)) p.__plungeOffDrop = true;
              break;
            }
          }
        }
        // RAMPA, KTEROU ZABLOKOVAL DRŽÁK, SE POSUNE DOLEVA (25. 9. 2026). Držák
        // sahá od špičky 20 mm na stranu obrábění, takže na začátku rampy u
        // šikminy polotovaru narazí (úsek 3 uživatele: X 14,67, rampa z Z 93,7,
        // 89 mm²) a celá vrstva se zahodila. Vrstva se ale vejde víc vlevo:
        // rampa se posouvá po 0,5 mm, její horní bod se přepočítá na spodek
        // nosu na offsetové čáře, nesmí vzít víc než jednu vrstvu materiálu
        // a držák musí být volný (přísně — „hlavně ať nevjede držákem do
        // polotovaru"). Kus vpravo, kam se nedostane, se zahodí a hlásí jako dřív.
        if (!under && !chained && p.ramp && Number.isFinite(p.ramp.x0) && !p.contourLeadIn
            && !p.pocketReposition && !p.cleanApproach && holderFitAreaAlong(p) > HOLDER_FIT_TOL) {
          const dir = p.zStart > p.zEnd ? -1 : 1;
          for (let d = 0.5; d < 60; d += 0.5) {
            const z0 = p.ramp.z0 + dir * d;
            const top = offsetStockTopXAtZ(z0);
            if (top === null) continue;
            if (top + noseLiftL - p.x > step + 0.05) break;          // víc než vrstva — dál už jen hůř
            const x0 = Math.max(p.ramp.x0, top + anchorLiftL);
            const zS = z0 + dir * (x0 - p.x) / effPlungeTanL;
            if (dir < 0 ? zS <= p.zEnd + dzScan : zS >= p.zEnd - dzScan) break;
            const cand = { ...p, zStart: zS, ramp: { x0, z0 } };
            if (holderFitAreaAlong(cand) <= 0.05) {
              dropped.push({ x: p.x, zHi: Math.max(p.zStart, zS), zLo: Math.min(p.zStart, zS) });
              p.zStart = zS; p.ramp = { x0, z0 }; p.entryShifted = true; p.rampAllFeed = true;
              break;
            }
          }
        }
        // ČÁSTEČNÝ KROK ŘETĚZU (25. 9. 2026). Když se ani posunutá rampa nevejde
        // (držák vpravo + stěna kontury vlevo), vrstva se nezahodí celá: z konce
        // rampy předchozí, mělčí vrstvy se sjede dál pod úhlem zanoření, dokud
        // rampa nenarazí na konturu (nebo nedojde na hloubku vrstvy) — i když to
        // není celé ap. Týž tvar, jaký dělá řetěz u levé stěny údolí úseku 2
        // (uživatel: „i kdyby to nebylo celé ap, ať se to udělá").
        if (!under && !chained && p.ramp && Number.isFinite(p.ramp.x0) && !p.contourLeadIn
            && !p.pocketReposition && !p.cleanApproach && holderFitAreaAlong(p) > HOLDER_FIT_TOL) {
          const dir = p.zStart > p.zEnd ? -1 : 1;
          const zHiQ = Math.max(p.zStart, p.zEnd), zLoQ = Math.min(p.zStart, p.zEnd);
          let q = null;
          for (const c of [...head, ...keep]) {
            if (!c || c.type !== 'long' || !c.ramp || !Number.isFinite(c.x)) continue;
            if (!(c.x > p.x + 0.05 && c.x - p.x <= step + 0.05)) continue;
            if (!(c.zStart < zHiQ && c.zStart > zLoQ)) continue;
            if (!q || c.x < q.x) q = c;
          }
          if (q) {
            // Rampa jede, dokud nenarazí na OFFSETOVOU čáru kontury (stěnu) —
            // ne jen do konce intervalu původní hloubky: na mělčí hloubce je
            // stěna dál (uživatel: „není to úplně dojeté").
            let xL = q.x, zL = q.zStart;
            const ds = 0.1;
            for (let k = 0; k < 2000; k++) {
              const zN = zL + dir * ds, xN = xL - ds * effPlungeTanL;
              if (xN <= p.x) { zL += dir * (xL - p.x) / effPlungeTanL; xL = p.x; break; }
              if (dir < 0 ? zN < rangeZLoL : false) break;
              if (blockedAt(xN, zN)) {
                let lo = 0, hi = ds;                    // dosednout PŘESNĚ na čáru
                for (let b = 0; b < 20; b++) {
                  const m = (lo + hi) / 2;
                  if (blockedAt(xL - m * effPlungeTanL, zL + dir * m)) hi = m; else lo = m;
                }
                xL -= lo * effPlungeTanL; zL += dir * lo;
                break;
              }
              xL = xN; zL = zN;
            }
            if (q.x - xL > 0.3) {
              const full = xL <= p.x + 1e-6;
              const cand = { ...p, x: xL, zStart: zL, zEnd: full ? p.zEnd : zL, ramp: { x0: q.x, z0: q.zStart } };
              if (!full) {
                // DOBRAT SCHODEK: po stěně (offsetu) nahoru až na hloubku
                // předchozí vrstvy, teprve pak odjet — týž dojezd jako kroky
                // dobíracího řetězu výš (uživatel: „chybí dobrat schodek,
                // vyjetí nahoru a teprve pak pryč").
                delete cand.contourLeadOut;
                const lo = holderTrimLeadOut(traceIfContinuous(
                  traceOffsetPath(zL, findLeadOutEndZ(zL, q.x, -Infinity, traceFloorL)),
                  xL, zL), true);
                while (lo.length > 0 && lo[0].x2 <= xL + 0.02) lo.shift();
                clipLeadOutToDepth(lo, q.x);
                if (lo.length > 0) cand.contourLeadOut = lo;
              }
              if (holderFitAreaAlong(cand) <= 0.05) {
                if (!full && !cand.contourLeadOut) delete p.contourLeadOut;
                Object.assign(p, cand);
                p.entryShifted = true; p.rampAllFeed = true;
              }
            }
          }
        }
        if (under || chained || holderFitAreaAlong(p) > HOLDER_FIT_TOL) {
          dropped.push({ x: p.x, zHi: zHiP, zLo: zLoP });
          chainDropped = true;
          continue;
        }
        chainDropped = false;
        notePassInto(floor, p);   // co projde, samo řeže pro ty za sebou
        keep.push(p);
      }
      T.activeFloorTab = null;
      if (dropped.length > 0) {
        deferredHolderSkips += dropped.length;
        tail.length = 0;
        for (const p of keep) tail.push(p);
        // Líný prefixový model by si jinak nadál připisoval řezy zahozených
        // průchodů — postavit ho znovu.
        T.cutFloorTab = null; T.cutFloorSynced = 0;
      }
    }
    // ODLOŽENÝ KUS, KTERÝ CELÝ JEDE DOBÍRACÍ ŘETĚZ RAMP TÉŽE HLOUBKY (28. 9.
    // 2026). Řetěz (`rampCompletion`) odložené vjezdy záměrně nevidí — o nich
    // se rozhoduje až tady. Když ale vjezd přežije hlídání držáku a jeho
    // materiál už bere krok řetězu na téže hloubce, jel by podruhé: úsek 2
    // uživatele, `N4970 G1 Z367.540` (X 30,595, 98 mm vzduchem) po `N4820`.
    // Na odložený kus nesmí navazovat řetěz kapsy (ten by ztratil předchůdce).
    for (let i = tail.length - 1; i >= 0; i--) {
      const p = tail[i];
      if (!p || p.type !== 'long' || p.rampCompletion || !Number.isFinite(p.x)
          || !Number.isFinite(p.zStart) || !Number.isFinite(p.zEnd)) continue;
      const nx = tail[i + 1];
      if (nx && (nx.pocketReposition || nx.cleanApproach)) continue;
      if (sameDepthCovers(head.filter(q => q && q.rampCompletion), p.x,
        Math.max(p.zStart, p.zEnd), Math.min(p.zStart, p.zEnd))) tail.splice(i, 1);
    }
    passes.length = regionMark;
    for (const p of head) passes.push(p);
    // ── ODLOŽIT SE SMÍ JEN ZA MĚLČÍ, NE ZA HLUBŠÍ (2. 9. 2026) ───────────
    // „Co je nahoře, má přednost" platí, dokud se odkládá za VĚTŠÍ průměry.
    // Když ale v `head` zůstane vrstva HLUBŠÍ než odložená skupina, přesun
    // na konec regionu pořadí obrátí — a to není jen kosmetika: kotvy ramp
    // se hledají proti modelu zbytku v POŘADÍ PLÁNOVÁNÍ, takže kotva průchodu
    // z `head` může sedět na hloubce, kterou teprve odebere odložená skupina.
    // Sjezd k ní se pak musí prořezat plným materiálem KOLMO DOLŮ, což je
    // u plátku s úhlem < 90° zakázané (§3.1 pravidel drah).
    //
    // Nález uživatele 2. 9. 2026 (rozsah Z uprostřed polotovaru): pořadí
    // vyšlo r 9,803 → 6,803 → 18,803 → 15,803 → 12,803 a kotva první vrstvy
    // seděla na r 12,783 = přesně zbytek po vrstvě r 12,803, která jede AŽ
    // POTOM. Výsledek `N160 G1 X12.783` — 11,8 mm radiálně do plného kusu.
    //
    // Skupina se proto vloží tam, kam patří hloubkově — týž postup, jakým se
    // řadí dobírací řetěz ramp o pár řádků výš (včetně ochrany řetězu).
    if (tail.length > 0) {
      let deepestTailX = Infinity;
      for (const p of tail) if (Number.isFinite(p.x) && p.x < deepestTailX) deepestTailX = p.x;
      let at = passes.length;
      if (Number.isFinite(deepestTailX)) {
        while (at > regionMark && Number.isFinite(passes[at - 1].x)
               && passes[at - 1].x < deepestTailX - 1e-6) at--;
        if (at < passes.length
            && (passes[at].pocketReposition || passes[at].cleanApproach
                || (at > regionMark && passes[at - 1].noRetract))) at = passes.length;
      }
      passes.splice(at, 0, ...tail);
    }
    // Pravidlo 7: pravá strana hrbu celá dřív, než se přes hrb přejede —
    // ops/long/humpOrder.js.
    // Dojezd z kapsy nepřejíždí hrb dřív, než je údolí hotové —
    // ops/long/pocketHumpSplit.js.
    const ordered = orderByHumps(splitPocketLeadOutsOverHumps(passes.slice(regionMark), step), offsetXAt,
      { tailStep: noseLiftL > 0 ? step : 0, step, plungeTan: effPlungeTanL, stockTopAt: offsetStockTopXAtZ });
    passes.length = regionMark;
    // DRŽÁK PO PŘEŘAZENÍ. Průchod odsunutý za hrb jede po jiném materiálu,
    // než s jakým ho hlídání držáku plánovalo (v původním pořadí). Prověří se
    // proto znovu — týmž modelem jako odložené vjezdy výš — proti tomu, co
    // v NOVÉM pořadí před ním opravdu stojí. Kde by držák narazil, průchod
    // (i s řetězem, který na něj navazuje) se nevydá a hlásí se. Nález
    // 24. 9. 2026, part-20-zleva-parting-taper: dobírání dna kapsy za hrbem
    // vjelo držákem do boku, který dřív vzala vrstva spojená přes hrb.
    let floorHO = null;
    if (capTab && ordered.some(p => p.__movedByHump)) {
      floorHO = newFloorTab();
      for (let i = 0; i < regionMark; i++) notePassInto(floorHO, passes[i]);
    }
    let dropChain = false;
    for (const p of ordered) {
      const moved = p.__movedByHump;
      delete p.__movedByHump;
      if (dropChain && (p.pocketReposition || p.cleanApproach)) { deferredHolderSkips++; continue; }
      dropChain = false;
      if (floorHO && moved && p.type === 'long' && Number.isFinite(p.x) && Number.isFinite(p.zStart)) {
        T.activeFloorTab = floorHO;
        const bad = holderFitAreaAlong(p) > HOLDER_FIT_TOL;
        T.activeFloorTab = null;
        if (bad) { deferredHolderSkips++; dropChain = true; continue; }
      }
      if (floorHO) notePassInto(floorHO, p);
      passes.push(p);
    }
    if (floorHO) { T.cutFloorTab = null; T.cutFloorSynced = 0; }
  }
  } // konec smyčky regionů
  if (plungeDisabled(prms)) applyPlungeZero({ passes, passesAtStart, skipCounters, step, noseLiftL, offsetStockTopXAtZ, blockedAt, T });
  else clipUnderSkippedZones({ passes, passesAtStart, step, noseLiftL, T }, [...skipCounters.zones, ...skipZones, ...[...holderBlockedDepths.where.values()].flat()], foundErrors);   // pod vynechanou vrstvou (ops/long/skippedLayerClip.js)

  if (deferredHolderSkips > 0)
    foundErrors.push({ type: 'warning', msg: `Hlídání držáku: ${deferredHolderSkips} odložené zanoření vynecháno — po obrobení zbytku úseku by se do něj držák už nevešel.` });
  if (noEntrySkips > 0) {
    const phrase = noEntrySkips === 1 ? '1 vrstva vynechána'
      : (noEntrySkips < 5 ? `${noEntrySkips} vrstvy vynechány` : `${noEntrySkips} vrstev vynecháno`);
    foundErrors.push({ type: 'warning', zones: skipZones.filter(z => z.kind === 'noEntry').map(z => zoneOf(z.zLo, z.zHi, z.x)), msg: `Zanořování: ${phrase} — do kapsy nevede ani rampa, ani nájezd po kontuře (jinak by se muselo zapíchnout kolmo). Materiál zůstává pro dokončování.` });
  }
  plungeZeroWarning(skipCounters, foundErrors);
  rampSkipWarnings(skipCounters, foundErrors, passes); clampedEndWarning(holderBlockedDepths, foundErrors, passes);   // vynechané vjezdy, zkrácené konce (pravidlo 2) — se zónou (ops/long/skipZones.js)
  if (plungeShallowed > 0)
    foundErrors.push({ type: 'warning', msg: `POZNÁMKA: Zanořování — ${plungeShallowed} průchodů do kapsy nedosáhlo plné cílové hloubky v jednom kroku (rampa pod ${effPlungeDegL.toFixed(1)}° pokračuje dalším krokem).` });
  if (scanCounters.partingWallDropped > 0)
    foundErrors.push({ type: 'warning', msg: `Upichovák: ${scanCounters.partingWallDropped} vrstva/vrstev u stěny vynechána — široký plátek (${wInsL} mm) by do ní zajel tělem.` });
  if (partingNarrowPockets > 0)
    foundErrors.push({ type: 'warning', msg: `Upichovák: ${partingNarrowPockets} kapsa/kapes užších než plátek (${wInsL} mm) vynechána — plátek se do nich nevejde.` });
  if (pocketHolderSkips > 0)
    foundErrors.push({ type: 'warning', zones: skipZones.filter(z => z.kind === 'pocketHolder').map(z => zoneOf(z.zLo, z.zHi, z.x)), msg: `Hlídání držáku: ${pocketHolderSkips} prohlubeň/prohlubní se nedobírá až na dno — držák se tam nevejde. Dokončování je ze stejného důvodu přemostí rovným průměrem; dno patří jinému nástroji.` });
  // Ztracené hloubky = ty, kde obálka držáku něco zastavila a nakonec z nich
  // NEVZNIKL žádný průchod. Vyhodnocuje se až tady, proti skutečně vydaným
  // průchodům — počítat pokusy uvnitř smyčky nafukuje číslo (viz komentář
  // u holderBlockedDepths).
  if (holderBlockedDepths.size > 0) {
    const machined = new Set();
    for (const p of passes) if (p.type === 'long') machined.add(depthKey(p.x));
    const lostKeys = [...holderBlockedDepths].filter(k => !machined.has(k)), lost = lostKeys.length;
    if (lost > 0)
      foundErrors.push({ type: 'warning', zones: holderBlockedDepths.zonesOf(lostKeys), msg: `Hlídání geometrie (držák): ${lost} hloubka/hloubek se nedá obrobit — držák by narazil do materiálu (čelo u osy, úzká kapsa, prostor za přírubou). Zbytek obrobte jiným nástrojem/upnutím.` });
  }
  // Zóny zahozené obálkou držáku, kam nakonec NIC nezajelo — ops/long/skipZones.js.
  if (holderDroppedZones.length > 0) {
    const { cnt, worst, zones } = uncoveredHolderZones(passes, holderDroppedZones);
    if (cnt > 0)
      foundErrors.push({ type: 'warning', zones, msg: `Hlídání geometrie (držák): ${cnt} úsek(ů) polotovaru zůstalo NEOBROBENO (nejdelší ${worst.toFixed(0)} mm) — držák se k nim nedostane (klín za bossem/přírubou, na který nedosáhne destička). Obrobte je z druhé strany (Hrubování zprava/zleva) nebo jiným nástrojem.` });
  }

  // Sjezdy/dojezdy upichováku po OBÁLCE — viz ops/long/partingEnvelope.js.
  if (ins.envelopeAlongContour) envelopePartingLeads(passes, offsetXAt, w2RL);

  // ── ŘETĚZ PO KONTUŘE SE NEJEZDÍ DVAKRÁT (2. 9. 2026) ──────────────────
  // `traceOffsetPath` je VÝŘEZ jedné sdílené `offsetPath` podle Z, takže dva
  // řetězy s překrytým Z-pásmem nevydají podobnou dráhu, ale DOSLOVA TUTÉŽ —
  // bez ohledu na to, který průchod, hloubka nebo region je vyrobil. Evidenci
  // měly jen přímky zanoření a rohy; řetězy žádnou, a tak se výjezd z kapsy
  // jezdil znovu za každý zákrok bursteu (nález uživatele 2. 9. 2026:
  // „Průchod 43" opakoval 28,3 mm výjezdu „Průchodu 42", segment po segmentu).
  //
  // Dojezd (`contourLeadOut`) se ořezává po SUFIXU — konec řetězu smí zmizet,
  // nástroj tam prostě dřív odjede.
  //
  // Nájezd (`contourLeadIn`) se NEŘEŽE po částech: není to jen řez, ale i
  // CESTA k rampě, a z půlky řetězu by se na její začátek muselo
  // rychloposuvem po tětivě, tedy skrz konturu. Buď je celý po projeté dráze
  // — pak zmizí celý a průchod najede standardně `safeRapidTo` (výjezd nad
  // konturu → přejezd v Z → sjezd), což je táž cesta jako u kteréhokoli
  // zákroku bez nájezdu — nebo zůstane, jak je. Podmínkou je RAMPA: bez ní
  // by `safeRapidTo` mířila na `(pass.x, pass.zStart)`, tedy kolmý zápich na
  // hloubku, který je u plátků s úhlem < 90° zakázaný (§3.1 pravidel drah).
  //
  // A ořezává se jen u DOBRÁNÍ KAPSY (`pocketClean`) — tam je opakování
  // vlastností zadání: poslední zákrok bursteu i dobrání sledují `exitZ`
  // z `findPocketExitZ`, tedy TÝŽ bod na téže kontuře. U běžných průchodů
  // dojezd nejen řeže, ale i VYVÁŽÍ NÁSTROJ VEN; jeho zkrácení posune 45°
  // odskok do místa, kde už držák místo nemá (změřeno: plošný ořez udělal
  // na `part-18-parting-90-ramp` novou kolizi držáku 1,0 mm² při nezměněném
  // úběru — táž povaha jako nález „Odskok/odstup vs. držák").
  //
  // Běží až TADY, nad hotovým `passes` v pořadí obrábění: producentů řetězů
  // je sedm (otevřený průchod, kapsa, burst, dobrání kapsy, dobrání rampy,
  // doběh na konec profilu, mezikrok řetězu) a evidence se musí sbírat v tom
  // pořadí, ve kterém se opravdu jede.
  // ── UZAVÍRACÍ RAMPA, KTERÁ NIC NOVÉHO NEVEZME (klíč plátku
  // `skipPocketsCuttingNothing`, dnes jen kulatá) ─────────────────────────
  // Uzavírací vrstva na konci úseku (`entryRangeRamp`) se plánuje dřív, než
  // je jasné, co pod ní vezmou hlubší kapsové průchody. Na dílu uživatele
  // (23. 9. 2026, R 10) tak zůstala rampa X 37,446 Z 52,7 → 21,0 hned vedle
  // hotové vrstvy X 37,066 a pak znovu sjela 45° sjezd u čela — celá dráha
  // po už vyříznutém (model: 0 mm²). Posuzuje se proti podlaze VŠECH
  // průchodů před ní v pořadí obrábění, celou dráhou (rampa, tělo, nájezd,
  // dojezd), stejným modelem jako „kapsa po kontuře" (`alreadyCut.js`).
  if (ins.skipPocketsCuttingNothing) {
    for (let i = passes.length - 1; i >= 0; i--) {
      const q = passes[i];
      if (!q || q.type !== 'long' || !q.entryRangeRamp) continue;
      const segs = [];
      if (q.ramp && Number.isFinite(q.ramp.x0)) segs.push({ type: 'line', x1: q.ramp.x0, z1: q.ramp.z0, x2: q.x, z2: q.zStart });
      for (const sg of q.contourLeadIn || []) segs.push(sg);
      segs.push({ type: 'line', x1: q.x, z1: q.zStart, x2: q.x, z2: q.zEnd });
      for (const sg of q.contourLeadOut || []) segs.push(sg);
      const floor = T.newFloorTab();
      for (let j = 0; j < i; j++) T.notePassInto(floor, passes[j]);
      const saved = T.activeFloorTab;
      T.activeFloorTab = floor;
      const a = newCutArea(segs);
      T.activeFloorTab = saved;
      if (a <= 0.01) passes.splice(i, 1);
    }
    T.cutFloorTab = null; T.cutFloorSynced = 0;
  }
  {
    const reg = makeChainRegistry();
    // RAMPY zvlášť — viz „NÁJEZD DOKONČENÍ KAPSY PO RAMPÁCH" níž.
    const rampReg = makeChainRegistry();
    // Strmý / zasypaný nájezd → řetěz ramp (klíč plátku `leadInSteepToChain`).
    const leadChain = ins.leadInSteepToChain ? makeLeadInChain({
      T, newCutArea, step, plungeTan: effPlungeTanL, offsetXAt, holderFitArea, ownCutOf,
      rampDipTol: Math.max(0.05, 0.5 * Math.min(parseFloat(prms.allowanceX) || 0, parseFloat(prms.allowanceZ) || 0)),
      backReach: noseLiftL + (stockClearanceIsZero(prms) ? 0 : stockClearances(prms).z) + 1,
      noseReach: noseLiftL + 1,
    }) : null;
    let trimmed = 0, dropped = 0;
    for (const p of passes) {
      if (leadChain) leadChain.advance(p);
      if (!p || p.type !== 'long') continue;
      const li = p.contourLeadIn;
      // ── NÁJEZD DOKONČENÍ KAPSY PO RAMPÁCH SE NEOPAKUJE (25. 9. 2026) ─────
      // Dokončení kapsy („kapsa bez schodků") sjíždí šikmou čarou pod úhlem
      // zanoření od vrcholu stěny až na dno. Tutéž přímku ale už kus po kusu
      // projely rampy zanořovacích vrstev (každá o ap níž, konec jedné =
      // začátek další), takže nájezd jel celý řetěz posuvem znovu. Nález
      // uživatele (zleva úsek 1): `N1160 G1 X22.967 Z44.968` od Z12,5, přitom
      // rampy vrstev X29,566 / 27,066 / 24,566 dojely až na Z39,005 —
      // *„zabere úplně zhora a projíždí celé zanořování znova místo aby
      // pokračovala v zanořování tam, kde skončila"*. Nájezd se proto ořízne
      // (i uprostřed úsečky) na první bod, kudy rampa ani řetěz nejel, a
      // navazuje tam. Sjede se k němu svisle — jen když je ten sloupec nad
      // ním už vybraný (dráha nic neuřízne).
      // Totéž u přejezdu přes hrb (`pocketHumpSplit.js`): plošinu vrcholu
      // mohl mezitím projet kus téže vrstvy za hrbem (zleva úsek 1:
      // `N1330 G1 X28.556 Z68.053` znovu po `N1240`).
      if ((p.pocketClean || p.humpCrossing) && !p.ramp && T && Array.isArray(li) && li.length > 0) {
        const done = (x, z) => rampReg.hasPoint(x, z) || reg.hasPoint(x, z);
        let k = 0, cutAt = null;
        while (k < li.length) {
          const s = li[k];
          const n = Math.max(1, Math.ceil(Math.hypot(s.x2 - s.x1, s.z2 - s.z1) / 0.3 - 1e-9));
          let first = -1;
          const arc = s.type === 'arc' && Number.isFinite(s.startAngle) && Number.isFinite(s.endAngle);
          for (let j = 0; j <= n; j++) {
            const t = j / n;
            let x, z;
            if (arc) {
              const a = s.startAngle + (s.endAngle - s.startAngle) * t;
              x = s.cx + Math.sin(a) * s.r; z = s.cz + Math.cos(a) * s.r;
            } else { x = s.x1 + (s.x2 - s.x1) * t; z = s.z1 + (s.z2 - s.z1) * t; }
            if (!done(x, z)) { first = j; break; }
          }
          if (first < 0) { k++; continue; }           // celý úsek projetý
          if (first > 0 && s.type === 'line') cutAt = { k, t: (first - 1) / n };
          // Oblouk i UPROSTŘED (klíč plátku `pocketRampAlongWall`): rampa
          // po vyduté stěně jede po offsetu (ops/long/pocketPass.js), takže
          // její konec leží uvnitř oblouku stěny — střih jen na začátku
          // oblouku by ten kus rampy projel znovu.
          else if (first > 0 && arc && ins.pocketRampAlongWall) cutAt = { k, t: (first - 1) / n };
          else if (k > 0) cutAt = { k, t: 0 };
          break;
        }
        if (cutAt && k < li.length) {
          const s = li[cutAt.k];
          const midArc = s.type !== 'line' && cutAt.t > 0;
          const p0 = midArc ? segAt(s, cutAt.t)
            : { x: s.x1 + (s.x2 - s.x1) * cutAt.t, z: s.z1 + (s.z2 - s.z1) * cutAt.t };
          const x0 = p0.x, z0 = p0.z;
          const head = s.type === 'line' ? { ...s, x1: x0, z1: z0 } : midArc ? subSeg(s, cutAt.t, 1) : s;
          const drop = { type: 'line', x1: x0 + 2 * step, z1: z0, x2: x0, z2: z0 };
          // Uprostřed oblouku stojí ve sloupci nad bodem hřebínek mezi
          // oblouky stěny (kruhové vybrání: 0,019 mm²) — práh 0,05 mm² jako
          // u držáku podél rampy. Sjezd k bodu jede `safeRapidTo`, která
          // rychloposuv zastaví nad zbytkem a hřebínek projede posuvem.
          if (newCutArea([drop]) <= (midArc ? 0.05 : 0.01) && Math.hypot(head.x2 - head.x1, head.z2 - head.z1) > 0.05) {
            trimmed += cutAt.k;
            li.splice(0, cutAt.k + 1, head);
          }
        }
      }
      if (p.ramp && Number.isFinite(p.ramp.x0) && Number.isFinite(p.ramp.z0))
        rampReg.note([{ type: 'line', x1: p.ramp.x0, z1: p.ramp.z0, x2: p.x, z2: p.zStart }]);
      // ── NÁJEZD JEN OD MĚLČÍ VRSTVY (klíč plátku `leadInTailBelowPrev`) ─────
      // „Kapsa po kontuře" traceuje nájezd od konce předchozího intervalu —
      // u poslední vrstvy u osy to byl celý díl (úsek 2 uživatele 28. 9. 2026:
      // `N5580 G1 X17.244` 11 mm kolmo, dno, stěna 23 mm, šikmina 58 mm posuvem
      // po hotovém). Ořez duplicit ho nezkrátí, protože vede i po TĚLECH
      // průchodů (ta se do evidence řetězů nezapisují). Nad mělčí vrstvou
      // (x + ap) je ale všechno vybrané — nájezd proto začne tam, kde naposled
      // klesne pod ni (`leadInTail`, tentýž ocas jako u přeřazení přes hrb),
      // když (a) odříznutý kus podle modelu úběru jede vzduchem (pod 0,01 mm²
      // na mm — týž práh jako kontrola pravidla 5), nebo je začátek nájezdu
      // ZASYPANÝ (sjet k němu jde jen kolmo materiálem — pravidlo 6; co by
      // odříznutý kus vzal, leží pod mezí zanoření a má zůstat), a (b) sloupec
      // nad začátkem ocasu je vybraný (sjede se k němu shora).
      if (ins.leadInTailBelowPrev && Array.isArray(li) && li.length > 1 && T && Number.isFinite(p.x)
          && !p.ramp && !p.pocketClean && !p.humpCrossing && !p.pocketReposition && !p.cleanApproach) {
        const tail = leadInTail(li, p.x + step);
        const t0 = tail && tail[0];
        if (t0 && Math.hypot(t0.x1 - li[0].x1, t0.z1 - li[0].z1) > 0.05) {
          const k = li.length - tail.length;
          const s = li[k];
          const cutSeg = s.type === 'arc' && Number.isFinite(t0.startAngle)
            ? { ...s, x2: t0.x1, z2: t0.z1, endAngle: t0.startAngle } : { ...s, x2: t0.x1, z2: t0.z1 };
          const prefix = li.slice(0, k).concat(Math.hypot(cutSeg.x2 - cutSeg.x1, cutSeg.z2 - cutSeg.z1) > 1e-6 ? [cutSeg] : []);
          const len = prefix.reduce((a, g) => a + Math.hypot(g.x2 - g.x1, g.z2 - g.z1), 0);
          if (len > 1) {
            const floor = T.newFloorTab();
            for (const q of passes) { if (q === p) break; T.notePassInto(floor, q); }
            const saved = T.activeFloorTab;
            T.activeFloorTab = floor;
            const drop = { type: 'line', x1: t0.x1 + 2 * step, z1: t0.z1, x2: t0.x1, z2: t0.z1 };
            const s0 = li[0];
            const buried = newCutArea([{ type: 'line', x1: s0.x1 + step, z1: s0.z1, x2: s0.x1, z2: s0.z1 }]) > 0.05;
            const ok = (buried || newCutArea(prefix) <= 0.01 * len) && newCutArea([drop]) <= 0.05;
            T.activeFloorTab = saved;
            if (ok) { li.splice(0, li.length, ...tail); p.leadInTrimmed = true; trimmed += k; }
          }
        }
      }
      // ── NÁJEZD STRMĚJI NEŽ ÚHEL ZANOŘENÍ / ZE ZÁPICHU → ŘETĚZ RAMP ─────────
      // Nájezd, který by i po ořezu výš sjel do materiálu strměji, než smí
      // (84° po čele), nebo k jehož začátku se musí zapíchnout, se nahradí
      // rampou ze začátku vrstvy o ap výš — viz ops/long/leadInChain.js.
      if (leadChain && leadChain.fix(p, passes) && p.leadInChained)
        rampReg.note([{ type: 'line', x1: p.ramp.x0, z1: p.ramp.z0, x2: p.x, z2: p.zStart }]);      if (Array.isArray(li) && li.length > 0) {
        // ── NÁJEZD SE ORÁZÁVÁ I ČÁSTEČNĚ ───────────────────────────────
        // „Kapsa po kontuře" sleduje JEDNU sdílenou offsetovou dráhu, takže
        // hlubší průchod má s mělčím vždycky společnou HLAVU — a ta se
        // jela znovu. Nález uživatele 8. 9. 2026 (kulatá R 5): 65 řezných
        // pohybů se jelo víckrát (oblouk `G3 X35.966 Z9.503` pětkrát) a
        // 404 ze 694 řezných pohybů neubralo NIC — 730 mm posuvu naprázdno.
        //
        // PROČ JE ČÁSTEČNÝ OŘEZ BEZPEČNÝ I BEZ RAMPY. Duplicitní prefix je
        // z definice dráha, kterou už dřívější průchod PROJEL — prostor
        // podél ní je tedy vyříznutý. Nový začátek navíc leží pořád NA
        // KONTUŘE (`entry` se bere z `li[0]`, viz ops/roughEmit.js), takže
        // se k němu dojede běžným `safeRapidTo(…, touch)`: výjezd nad
        // konturu, přejezd v Z, sjezd na povrch. To je něco jiného než
        // ZAHOZENÍ CELÉHO nájezdu — tam `entry` spadne na `(pass.x,
        // pass.zStart)`, tedy na vlastní hloubku průchodu, a nájezd by byl
        // kolmý zápich (§3.1). Proto u celého zahození podmínka rampy
        // zůstává, u částečného ořezu ne.
        // Co z nájezdu zůstane a vede po projeté dráze, se značí pro emisi
        // stejně jako u dojezdu níž (`overCut` → rychloposuv). Prefix se
        // ořízne, ale projetý úsek UPROSTŘED nájezdu (plošina mezi schodem
        // a sjezdem) ořezat nejde — průchod se k dalšímu kusu musí dostat.
        // Klíč plátku `leadInRapidOverCut` (dnes jen kulatá, viz inserts/round.js).
        const markOverCut = (segs) => {
          if (!ins.leadInRapidOverCut) return;
          for (const s of segs) {
            if (s.type !== 'line') continue;
            if (Math.hypot(s.x2 - s.x1, s.z2 - s.z1) < 2) continue;
            if (reg.isDuplicate(s)) s.overCut = true;
          }
        };
        const np = reg.duplicatePrefix(li);
        if (np === li.length) {
          if (p.ramp) { delete p.contourLeadIn; dropped++; }
          else if (ins.leadInRapidOverCut && li.length > 1) {
            // CELÝ NÁJEZD PO PROJETÉ DRÁZE, BEZ RAMPY (klíč plátku,
            // dnes jen kulatá). Zahodit ho celý nejde (kolmý zápich, §3.1),
            // ale jeho začátek nemusí ležet tam, kde začal plánovaný řetěz —
            // typicky UPROSTŘED plošiny hrbu na hranici úseku. Nález
            // uživatele 23. 9. 2026: `G0 Z61.271 / G1 X37.456` na plošině
            // Z 55,5…67,1 — *„ať to nezačíná nikde uprostřed toho hrbolu"*.
            // Nechá se jen POSLEDNÍ úsek: začíná v rohu, kde kontura zahne,
            // a vede na hloubku průchodu.
            trimmed += li.length - 1;
            li.splice(0, li.length - 1);
            markOverCut(li); reg.note(li);
          }
          else { markOverCut(li); reg.note(li); }
        } else {
          if (np > 0) { li.splice(0, np); trimmed += np; }
          markOverCut(li);
          reg.note(li);
        }
      }
      const lo = p.contourLeadOut;
      if (Array.isArray(lo) && lo.length > 0) {
        // ZNAČKA PRO EMISI: úsek vede po dráze, kterou už někdo projel.
        // Zahodit se nesmí (viz odstavec o `pocketClean` výš), ale emise ho
        // přejede RYCHLOPOSUVEM místo posuvem — geometrie se nemění, jen
        // druh pohybu (docs/cam-pravidla-drah.md §5.4). Značí se PŘED
        // `reg.note(lo)`, jinak by se úsek označil sám sebou.
        //
        // PROČ ZNAČKA A NE JEN DOTAZ V EMISI: ten dotaz je polygonová operace
        // proti celému zbytku a v emisi by běžel na KAŽDÝ úsek dojezdu. Tady
        // se pokrytí počítá jednou, vzorkovaně, a emise drahý test pustí jen
        // na tu hrstku označených.
        //
        // A ptá se JEN na úsečky delší než 2 mm — `isDuplicate` sám vzorkuje
        // po 0,3 mm a na oblouku ani na milimetrovém kousku ho emise stejně
        // nevyužije (§5.4). Bez obojího přetekl `tests/cam-finish-holder`
        // v PLNÉ SADĚ vlastní 90s timeout; izolovaně přitom běžel 52 s
        // (a `cam_fingerprint` hlásil šum), takže standalone měření ten rozdíl
        // NEUKÁŽE — pozná se až na plné sadě.
        //
        // Jednoosost se tu ZÁMĚRNĚ netestuje: emise ji posuzuje proti SVÉ
        // aktuální poloze (`cur`), která po radiálním výjezdu nemusí sedět na
        // `s.x1/z1`. Test tady by pár převodů zahodil (změřeno na part-1/2/20).
        for (const s of lo) {
          if (s.type !== 'line') continue;
          if (Math.hypot(s.x2 - s.x1, s.z2 - s.z1) < 2) continue;
          if (reg.isDuplicate(s)) s.overCut = true;
        }
        const n = p.pocketClean ? reg.duplicateSuffix(lo) : 0;
        if (n > 0) { lo.length = lo.length - n; trimmed += n; }
        // ── DOJEZD DOKONČENÍ KAPSY KONČÍ, KDE NAJEDE NA PROJETOU STĚNU ──────
        // `duplicateSuffix` bere jen CELÉ úseky. Oblouk stěny ale začíná
        // dole, kam mělčí vrstva nedosáhla, a jeho horní část už projel
        // dojezd té vrstvy — celý tedy „projetý" není a jel se znovu až
        // nahoru (zleva úsek 1, 25. 9. 2026: `N1170 G3 X26.631 Z50.453`
        // a `N1180 G2 X28.553 Z55.241` po stopě `N1110`/`N1120` —
        // *„ta vrstva poslední to zas projíždí až nahoru"*). Poslední úsek
        // se proto zkrátí v prvním bodě, kde najede na projetou dráhu — když
        // je projetý i zbytek za ním (≥ 90 %; konec se od stopy smí lišit
        // o desetiny, dojezd končí o kousek dál než ta mělčí).
        if (p.pocketClean && lo.length > 0) {
          const pts = [];
          lo.forEach((sg, k) => {
            const arcS = sg.type === 'arc' && Number.isFinite(sg.startAngle) && Number.isFinite(sg.endAngle);
            const m = Math.max(2, Math.ceil(Math.hypot(sg.x2 - sg.x1, sg.z2 - sg.z1) / 0.2 - 1e-9));
            for (let j = k === 0 ? 0 : 1; j <= m; j++) {
              const t = j / m;
              if (arcS) {
                const an = sg.startAngle + (sg.endAngle - sg.startAngle) * t;
                pts.push({ k, t, a: an, x: sg.cx + Math.sin(an) * sg.r, z: sg.cz + Math.cos(an) * sg.r });
              } else pts.push({ k, t, x: sg.x1 + (sg.x2 - sg.x1) * t, z: sg.z1 + (sg.z2 - sg.z1) * t });
            }
          });
          const on = pts.map(q => reg.hasPoint(q.x, q.z));
          let cut = -1;
          for (let j = 1; j < pts.length - 1; j++) {
            if (!on[j] || on[j - 1]) continue;
            const rest = on.slice(j);
            if (rest.filter(Boolean).length >= 0.9 * rest.length) { cut = j; break; }
          }
          if (cut > 0) {
            const q = pts[cut], sg = lo[q.k];
            const part = sg.type === 'arc' && q.a !== undefined
              ? { ...sg, x2: q.x, z2: q.z, endAngle: q.a } : { ...sg, x2: q.x, z2: q.z };
            const keep = lo.slice(0, q.k);
            if (Math.hypot(part.x2 - part.x1, part.z2 - part.z1) > 0.05) keep.push(part);
            trimmed += lo.length - keep.length;
            lo.length = 0; lo.push(...keep);
          }
        }
        if (lo.length === 0) delete p.contourLeadOut;
        else reg.note(lo);
      }
      // RAMPA JE TAKY PROJETÁ DRÁHA (klíč plátku `pocketRampAlongWall`).
      // Rampa po čáře zanoření leží přesně na offsetu, a když po ní později
      // vede nájezd jiné vrstvy, je to duplicita jako po nájezdu. Bez toho se
      // ořez začátku nájezdu zastavil na 45° kusu u rohu kruhového vybrání
      // (projela ho rampa, ne nájezd) a vrstva X 29,118 údolí pak jela
      // nájezdem přes celé hotové dno vybrání (díl uživatele 28. 9. 2026).
      // Zapisuje se až po vlastním nájezdu průchodu, ať ho neoznačí sám.
      if (ins.pocketRampAlongWall && p.ramp && Number.isFinite(p.ramp.x0) && Number.isFinite(p.ramp.z0))
        reg.note([{ type: 'line', x1: p.ramp.x0, z1: p.ramp.z0, x2: p.x, z2: p.zStart }]);
    }
    if (leadChain) dropped += leadChain.dropIdle(passes);
    if (trimmed > 0 || dropped > 0)
      foundErrors.push({ type: 'warning', msg: `Bez schodků: vypuštěno ${trimmed} úseků dojezdu a ${dropped} nájezdů — vedly po dráze, kterou už dřívější průchod projel.` });
  }

  // Hlídání geometrie destičky — viz ops/long/insertFlankGuard.js.
  if (prms.respectInsertGeometry && ins.hasFlankGeometry) {
    const adjusted = guardInsertFlankLong(passes, prms, offsetPath, intervalHasStock);
    // ── RAMPA, KTERÁ NEDOSÁHNE NA SVOU HLOUBKU = DUPLICITA ────────────────
    // Průchod, jehož rovný úsek nic nebere a jehož rampa navíc DOSEDÁ VE
    // VZDUCHU, není vrstvou na své hloubce: emise mu rampu stejně ustřihne
    // tam, kde vyjede z materiálu, takže uřízne jen pás mezi svým startem
    // a tím výjezdem — a ten leží v hloubkách MĚLČÍCH vrstev, které ho už
    // vzaly. Je to tedy zopakovaná rampa, ne nový záběr.
    //
    // Nález uživatele 7. 9. 2026: „Průchod 11" rampoval X 51,207 → 46,837
    // (Z 211,5 → 195,2) a odjel, aniž by na svou hloubku 44,545 dosáhl —
    // těsně vedle rampy „Průchodu 9" (X 51,253 → 47,045). *„N670 tady tohle
    // tu vůbec nemá být."* Práci za něj odvede řetěz dorampování, který
    // navazuje o Hloubku záběru výš.
    for (let i = passes.length - 1; i >= 0; i--) {
      const q = passes[i];
      if (!q || q.type !== 'long' || !q.ramp) continue;
      if (q.contourLeadOut || q.contourLeadIn || q.rampCompletion) continue;
      if (intervalHasStock(q.x, q.zStart, q.zEnd)) continue;      // rovný úsek bere
      const land = offsetStockTopXAtZ(q.zStart);
      if (land !== null && land >= q.x - 1e-9) continue;           // rampa dosedla v materiálu
      passes.splice(i, 1);
    }
    if (adjusted > 0)
      foundErrors.push({ type: 'warning', msg: `Hlídání destičky: ${adjusted} hrubovacích průchodů zkráceno, aby boční ostří nezajelo do kontury.` });
  }

  // ── Doběh přes KONEC PROFILU do konce polotovaru ───────────────────
  // POŘADÍ: běží AŽ ZA hlídáním destičky. `guardInsertFlankLong` přeskakuje
  // průchody, které mají `contourLeadOut` — kdyby doběh běžel před ním,
  // znamenalo by přidání doběhu, že se na ten průchod hlídání boční hrany
  // vůbec nepodívá (ani na ty, které ho dostaly nově; 2. 9. 2026).
  // Kontura končí čelem (poslední prvek profilu), takže offsetová čára
  // skončí v jeho rohu — jenže polotovar tam ještě pokračuje (odřezek
  // ve sklíčidle). Průchod, který na ten roh dojel, tam nechá stát
  // prstenec: reálný nález uživatele — dráhy končily na Z−1,3, zatímco
  // sousední (ničím nezablokované) průchody jedou přes celý zbytek na
  // Z−9. Prstenec pak navíc drží i DOKONČOVÁNÍ, protože jeho doběh
  // (`finRunOut` v gcodeEmit) couvne, když nad hotovní čarou stojí víc
  // než jedna tříska.
  //
  // Doběh se přidá jen tam, kde profil OPRAVDU končí (dál v Z už žádná
  // offsetová čára není) a v té hloubce ještě stojí materiál. Konec
  // určuje `stockRunEndZ` — táž funkce, jakou používá doběh mezikroků
  // rampy, takže se skončí na vůlí-posunuté siluetě polotovaru.
  {
    const zFloorEnd = Math.max(
      stockLoopOffsetFullL ? Math.min(...stockLoopOffsetFullL.map(p => p.z)) - 1 : -1e4,
      rangeZLoL);
    for (const p of passes) {
      if (p.type !== 'long') continue;
      // `noRetract` = průchod se ŘETĚZÍ do dalšího zákroku beze změny polohy.
      // Prodloužení konce profilu (odřezek ve sklíčidle) by mu ten řetěz
      // rozvázalo, proto se ho původně netýkalo. Návrat na hloubku vrstvy
      // (`backAtDepth` níž) je jiná situace: tam doběh JE ta vrstva a další
      // zákrok se stejně napolohuje sám (`pocketReposition`/`safeRapidTo`).
      const chained = !!p.noRetract;
      const lo = p.contourLeadOut;
      const end = (lo && lo.length > 0)
        ? { x: lo[lo.length - 1].x2, z: lo[lo.length - 1].z2 }
        : (Number.isFinite(p.x) && Number.isFinite(p.zEnd) ? { x: p.x, z: p.zEnd } : null);
      if (!end || !Number.isFinite(end.x) || !Number.isFinite(end.z)) continue;
      if (end.z <= zFloorEnd + 0.05) continue;              // už je na dně okna
      // ── „PROFIL POKRAČUJE" MUSÍ ZNAMENAT „V TÉHLE VÝŠCE" (2. 9. 2026) ───
      // Test se ptal jen, jestli offsetová čára v dalších 0,2 mm vůbec
      // existuje. Jenže existovat může HLUBOKO POD hloubkou vrstvy — pak
      // sledování obrysu skončí (`findPocketExitZ` se vrátí, jakmile offset
      // klesne na hloubku průchodu: „zbytek si vezme hlubší vrstva") a žádná
      // hlubší vrstva v tom Z-okně nepřijde. Vrstva pak stojí uprostřed
      // materiálu.
      //
      // Nález uživatele 2. 9. 2026 (mezní čára destičky u krčku Z 82):
      // dojezd r 25,545 skončil na Z 78,17, ale plánovací silueta drží nad
      // stopou nástroje až do Z 81,6 — 3,4 mm vrstvy zůstalo stát,
      // *„chtělo by to, aby to protáhl tu vrstvu až na konec k té offsetové
      // čáře od polotovaru"*.
      //
      // Doběh se proto přidá i tehdy, když offset před nástrojem sice je,
      // ale LEŽÍ POD ním — v té výšce už není co sledovat. Kam až se dojede,
      // rozhoduje beze změny `stockRunEndZ`/`straightRunEndZ` níž: stěna
      // kontury, nebo vůlí-posunutá silueta polotovaru.
      //
      // PODMÍNKA: dojezd musí končit NA HLOUBCE SVÉ VRSTVY. Řetěz, který
      // vyšplhal po obrysu nahoru, končí na jiném průměru a rovný doběh
      // odtud není prodloužení vrstvy, ale NOVÝ řez ve výšce, kterou nikdo
      // neplánoval — změřeno: na `part-10` a `part-20` takový doběh
      // spustil hlídání boční hrany destičky, to zahodilo CELÝ dojezd
      // průchodu a stálo −42 a −398 mm².
      //
      // A platí jen pro VÝJEZD Z KAPSY, který se po obrysu vrátil na svou
      // hloubku. Právě `findPocketExitZ` má pravidlo „offset klesl na hloubku
      // průchodu → zbytek si vezme hlubší vrstva"; u ostatních dojezdů konec
      // určuje `findLeadOutEndZ` proti sousedním hloubkám a doplňovat mu
      // doběh není co. Změřeno, proč tak úzce: bez podmínky na kapsu je test
      // splněný skoro vždycky (průchod bez dojezdu končí `end.x === p.x`
      // z definice) — hnulo se 21 z 28 fixtures; jen s podmínkou na dojezd
      // pořád `part-10` prodělal 50,4 mm².
      const offAhead = offsetXAt(end.z - 0.2);
      const backAtDepth = offAhead !== null && offAhead < end.x - 0.02
        && lo && lo.length > 0 && (p.pocketEntry || p.pocketClean)
        && Number.isFinite(p.x) && Math.abs(end.x - p.x) <= 0.05;
      if (offAhead !== null && !backAtDepth) continue;
      if (chained && !backAtDepth) continue;
      // KONEC PROFILU NENÍ KONEC DÍLU. Test výš kouká jen 0,2 mm dopředu,
      // takže „profil skončil" platí i pro ČELO, za kterým dál ve směru řezu
      // leží CELÝ zbytek dílu. Při hrubování ZLEVA průchod dobírá odřezek
      // PŘED čelem (na dílu uživatele Z−8…−2,2) a profil od Z 0 dál mu leží
      // v cestě — jenže `stockRunEndZ` se ptá jen siluety POLOTOVARU, a ta
      // o kontuře neví. Doběh pak projel dílem po celé délce: 7 průchodů
      // X 16,5…0 od Z−9,8 na Z+368, tedy díl uříznutý až na osu
      // (⌀111 × 350, upichovák, „Podélně zleva").
      //
      // Doběh proto končí tím, co přijde DŘÍV — hranou polotovaru, nebo
      // STĚNOU KONTURY. `straightRunEndZ` je táž mez, jakou používá konec
      // běžného zablokovaného průchodu, takže se skončí přesně na dotyku
      // s offsetovou čarou; kde kontura nestojí, vrátí dno okna a doběh
      // dojede na siluetu jako dřív (part-17 beze změny).
      const zRun = Math.max(
        stockRunEndZ(end.x, end.z, zFloorEnd),
        straightRunEndZ(end.x, end.z, zFloorEnd));
      if (!(end.z - zRun > 0.2)) continue;                  // za koncem už není materiál
      const seg = { type: 'line', x1: end.x, z1: end.z, x2: end.x, z2: zRun };
      if (lo && lo.length > 0) lo.push(seg); else p.contourLeadOut = [seg];
    }
  }

  // ── PRAVIDLO 9: VRSTVA A DOJEZD JEN NAD SKUTEČNÝM POLOTOVAREM ─────────
  // (klíč plátku `realStockLayers`, měření v ops/long/realStock.js)
  // Intervaly hloubkové smyčky i doběh výš se hledají na PLÁNOVACÍ siluetě
  // (polotovar + vůle). Pravidlo 9: plánovací obrys určuje jen, kde končí
  // rychloposuv; jestli kus vrstvy něco ubere, rozhoduje nakreslený polotovar.
  //   • Průchod, který celou dráhou (rampa, nájezd, tělo, dojezd) ze
  //     skutečného polotovaru nic neubere, se nevydá.
  //   • Konec dojezdu, který ze skutečného polotovaru nic neubere (nad tím,
  //     co vzal sám průchod), se ořízne — vrstva končí, kde končí materiál
  //     (pravidlo 4), vzduchem se posuvem nejede (pravidlo 5).
  // Nález 7. 10. 2026 (hřídel r 5 × 60, osazení r 10 = r polotovaru, rε 0,4,
  // Vůle 1): vrstvy X 3,5 / 2 / 0,5 / 0 celé v pásu vůle před čelem
  // (Z 0…1) a dojezd první vrstvy posuvem po vršku osazení až na Z −62,712,
  // tedy za konec polotovaru.
  // Měří se jen proti polotovaru a vlastní dráze průchodu — co vzaly DŘÍVĚJŠÍ
  // průchody, tu nehraje roli (to řeší značky `overCut` výš), takže se hne
  // jen to, co leží ve vůli mimo nakreslený polotovar. Průchody svázané se
  // sousedními (navázání bez odjezdu, řetěz zanoření, přesun z místa, kde
  // nůž stojí) se nemění — jejich konec je začátek dalšího.
  if (ins.realStockLayers) {
    const real = makeRealStock({ rawLoop: stockLoopOffsetFullL, footprint: toolFootprintVisual(prms) });   // pravidlo 9: offsetová čára
    const idle = (a, len) => a <= 0.01 * Math.max(len, 1);
    const chainsInto = (q) => !!q && !!(q.pocketReposition || q.cleanApproach || q.emitChainFrom);
    // S offsetovou čarou je v pásu vůle „materiál" i tam, kde ho už vzal DŘÍVĚJŠÍ průchod — měří se proto i proti nim.
    // Průchody před i se během smyčky nemění (maže/zkracuje se jen i a výš) → podlaha předem.
    const floors = real ? real.prefixFloors(passes.map(q => (q && q.type === 'long' && Number.isFinite(q.x) ? passPath(q) : []))) : null;
    for (let i = real ? passes.length - 1 : -1; i >= 0; i--) {
      const p = passes[i];
      if (!p || p.type !== 'long' || !Number.isFinite(p.x)) continue;
      const nextChains = chainsInto(passes[i + 1]);
      if (!p.noRetract && !nextChains && !chainsInto(p) && !(i > 0 && passes[i - 1] && passes[i - 1].noRetract)) {
        const path = passPath(p);
        if (path.length > 0 && idle(real.cutArea(floors.maps[i], null, floors.before(i)), pathLen(path))) { passes.splice(i, 1); continue; }
      }
      const lo = p.contourLeadOut;
      if (p.noRetract || nextChains || !Array.isArray(lo) || lo.length === 0) continue;
      const head = passPath(p, { leadOut: false });
      while (lo.length > 0) {
        const tail = lo[lo.length - 1];
        if (!idle(real.cutArea([tail], head.concat(lo.slice(0, -1))), pathLen([tail]))) break;
        lo.pop();
      }
      if (lo.length === 0) delete p.contourLeadOut;
    }
  }


  // Diagnostický seam (v produkci no-op, vzor `__RAPID_STOCK_DUMP__`
  // v gcodeEmit.js): MODEL ZBYTKU, podle kterého strategie rozhoduje
  // o vjezdech, zanořeních a odložených zákrocích (`residTopAt`). Test
  // `cam-strategy-residual` ho porovnává s reálně projetou dráhou —
  // rozejít se smějí jen tam, kde je to změřené a přišpendlené.
  //
  // Staví se ZNOVU z hotového `passes`, ne z běhového `cutFloorTab`: ten je
  // líný prefix (`syncCutFloor`) a `passes` se za jeho značkou ještě mění —
  // dobírací řetězy se vkládají `splice` doprostřed a konec regionu pořadí
  // přeskládá. Dump je proto stav „po všech průchodech", což je přesně to,
  // co má smysl porovnávat s dojetým programem.
  if (globalThis.__FLOOR_TAB_DUMP__ && capTab) {
    const tab = newFloorTab();
    for (const p of passes) notePassInto(tab, p);
    globalThis.__FLOOR_TAB_DUMP__.push({
      z0: capZ0, dz: DZ_CAP, stock: Array.from(capTab), floor: Array.from(tab),
      // Viz `len` u trackeru níž — generátor běží víckrát a jen jeden běh
      // skončí v `calc`, podle kterého se emituje G-kód.
      len: passes.length,
    });
  }

  // ── POLYGONOVÝ model zbytku (docs/cam-order-aware-holder.md, krok 1) ────
  // Výškové pole výš neumí TUNEL: když zanoření nebo dojezd po kontuře
  // podjede pod stojícím materiálem, srazí celý sloupec na hloubku tunelu.
  // Změřeno na part-8 (11,2 mm) a holder-casting-slanted-face (13,6 mm) —
  // právě na těch dvou dílech, kde zůstávají doložené kolize držáku.
  //
  // Plní se AŽ TADY, z hotového `passes`: pole se za běhu ještě mění
  // (dobírací řetězy se vkládají `splice` doprostřed, konec regionu pořadí
  // přeskládá), takže „pořadí obrábění" je až tenhle finální stav. Krok 2,
  // který se bude ptát UPROSTŘED plánování, si bude muset vzít prefix —
  // a tenhle rozdíl je potřeba mít na paměti.
  //
  // POUZE PRO SEAM. Hlídání běží nad `residTracker` výš, který se plní líně
  // za jízdy; tenhle blok staví model ZNOVU a celý, což má smysl jen pro
  // měření (test potřebuje stav „po všech průchodech"). V produkci by to byla
  // druhá, zahozená stavba téhož — a od zapnutí `orderAwareHolder` výchozí
  // by běžela při každém přepočtu.
  const passHolderBad = (q) => holderFitAreaAlong(q) > HOLDER_FIT_TOL || holderFitArea(q.zStart, q.x, 0, ownCutOf(q, [])) > HOLDER_FIT_TOL || (orderAware && residEntryArea(q, [], RESIDUAL_FIT_TOL) > RESIDUAL_FIT_TOL), canPlunge = !plungeDisabled(prms) && !isParting; if (canPlunge) addSlopeTails({ passes, from: passesAtStart, step, plungeTan: effPlungeTanL, offsetXAt, minX: machiningRangeX && machiningRangeX.xLo > 0 ? machiningRangeX.xLo + extL.down : -Infinity, stockTopAt: offsetStockTopXAtZ, clearOf: rampClearOfContour, avoidZones: skipZones.filter(z => z.kind === 'pocketHolder'), leadOut: !!prms.noStepRoughing, holderBad: passHolderBad });   // tenká poslední vrstva po svahu (ops/long/slopeTail.js)
  // Vrstva pokračuje přes nízký hrb — viz ops/long/humpMerge.js.
  const hummockMerges = mergeLayersOverHump(passes, ins, offsetXAt, dzScan, DZ_CAP);

  // ── ZÁVĚREČNÁ KONTROLA PLÁNU — viz ops/long/planCheck.js ──────────────
  // Až TADY, za všemi zásahy do drah (hlídání destičky i držáku, dojezdy,
  // dorampování, přeskupení, slučování přes hrb). Dřív by kontrolovala stav,
  // který ještě někdo přepíše — a přesně tím vznikly obě vady ze 7. 9. 2026.
  // Nic nemění, jen hlásí.
  for (const msg of checkPlanInvariants({
    passes, regions: _regions, edgeDissolved, stockZRangeAt,
    hasStock: intervalHasStock, dzScan,
  })) foundErrors.push({ type: 'warning', msg });

  // ── OSIŘELÝ KROK ZANOŘOVACÍHO ŘETĚZU ──────────────────────────────
  // POŘADÍ: AŽ ÚPLNĚ NAKONEC. Kotva řetězu je vazba na SOUSEDA v poli, a to
  // pole ještě přeskládají doběhy a dělení regionů (`passes.splice` níž) —
  // krok, který byl v půlce plánování navázaný, tím osiří. Kontrolovat to
  // dřív znamená nezjistit nic (změřeno: na dílu uživatele to v tomhle místě
  // hlásilo nula osiřelých a v `calc.passes` byl jeden).
  // Krok označený `pocketReposition` slibuje emisi, že nástroj stojí na konci
  // předchozího kroku téhož řetězu. Když ten předchůdce v `passes` není, je
  // to lež a emise z přesunu udělá dlouhou rampu plným materiálem (na dílu
  // uživatele 21 mm hloubky a 269 mm² v jedné třísce). Přepsat na samostatný
  // vjezd s rampou nejvýš o Hloubku záběru — viz `long/chainRelink.js`.
  {
    const n = relinkOrphanChainSteps(passes, {
      step, plungeTan: effPlungeTanL, surfaceXAtZ: offsetStockTopXAtZ, isParting,
    });
    if (n > 0) foundErrors.push({ type: 'warning', msg: `POZNÁMKA: ${n} zanořovacích kroků nemělo na co navázat — vjíždějí samostatně, nejvýš o Hloubku záběru.` });
  }
  // Uzavírací rampa nejede po přímce, kterou už sjela mělčí vrstva — až
  // tady, nad konečným pořadím a tvarem průchodů (ops/long/rampOverCut.js).
  trimChainRampsOverCut(passes, {
    T, noseLiftX: noseLiftL, plungeTan: effPlungeTanL, stockTopAt: offsetStockTopXAtZ,
  }); closePocketsAtRangeEnd(passes, { zLo: rangeZLoL, offsetXAt, step, plungeTan: effPlungeTanL }); if (canPlunge && ins.hasFlankGeometry) fixBuriedEntries({ prms, offsetXAt, passes, from: passesAtStart, stockPathSegments, noseR: ins.cornerR || 0, step, plungeTan: effPlungeTanL, zHi: machiningRange ? machiningRange.zHi : Infinity, clearOf: rampClearOfContour, holderBad: passHolderBad, foundErrors }); clampFrontHolderEnds({ passes, prms, stockPathSegments, seedLoop: stockLoopOffsetFullL, foundErrors });   // přední část držáku na konci vrstvy (pravidlo 2)

  if (globalThis.__RESIDUAL_TRACKER_DUMP__) {
    const tracker = new ResidualTracker(prms, stockPathSegments, {
      seedLoop: stockLoopOffsetFullL || undefined,
      footprint: toolFootprint(prms),
    });
    tracker.noteAll(passes);
    globalThis.__RESIDUAL_TRACKER_DUMP__.push({
      loops: tracker.loops.map(l => l.map(q => ({ x: q.x, z: q.z }))),
      seed: tracker.seedLoop ? tracker.seedLoop.map(q => ({ x: q.x, z: q.z })) : null,
      count: tracker.count,
      // KTERÝ BĚH TO JE. `calculate()` pouští generátor VÍCKRÁT (a headless
      // runner volá `calculate()` dvakrát), přičemž jednotlivé běhy nemusí
      // vydat totéž — do `calc`, ze kterého se pak emituje G-kód, se dostane
      // jen jeden z nich. Bez tohohle čísla si měřicí test nemá jak vybrat
      // ten správný a porovnává model z jednoho běhu s dráhou z jiného
      // (na `part-8` to vypadalo jako „model lže o 5,786 mm").
      len: passes.length,
    });
  }
}

// Registr strategií hrubování. Klíč = prms.roughingStrategy.
