// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – výpočetní jádro (calculate pipeline)                     ║
// ╚══════════════════════════════════════════════════════════════╝
// Vytaženo z camSimulator.js (Fáze B). computeCalculation(S, lightOnly)
// je bývalé calculate() — čte/zapisuje sdílený stav S a vrací calc objekt.
// V camSimulator.js zůstává tenký wrapper calculate() → computeCalculation(S).

import { bridge } from '../../bridge.js';
import { zoneOf } from './ops/long/skipZones.js';
import { topXOnLoop, _locateOnContour, dropTinyArcs, fitArcsToPolyline, getArcParams, getNormal, intersectSegAtZ, samplePartingEnvelope, segEndPoint, segStartPoint, syncArcEndpoints } from './camMath.js';
import { getEffectivePlungeAngle, wallPlungeOn } from './camMath.js';
import { buildMachinableContour, extendOffsetStartToAxis, machinableRangeOf, foldContourToMachiningSide, getPlungeGuardRange, getToolClearanceRange, markDominatedGuides, normalizeContourDirection, removeContourSelfIntersections, resolveOuterProfile, resolvePointsToAbsolute, segInterferesWithTool, spliceBridgeSegments, trimAndRemoveLoops } from './contourBuild.js';
import { buildRawOffsets, isOuterArc } from './toolOffset.js';
import { parseManualGCodeToPath } from './gcodeParser.js';
import { pathTimeSeconds } from './feedRates.js';
import { computeInterferenceGuides } from './interferenceGuides.js';
import { bridgePlungeGuidesIntoContour } from './plungeContourBridge.js';
import { joinPlungeGuideOffsets } from './guideOffsetJoin.js';
import { relinkOrphanChainSteps, capRampsThroughAir, unpairOrphanChainSplits } from './ops/long/chainRelink.js';
import { hIntersect, makePassHelpers, maxXAt } from './passHelpers.js';
import { ROUGHING_STRATEGIES } from './roughingStrategies.js';
import { planSections } from './ops/sections/sectionPlan.js';
import { sectionGuides } from './ops/sections/sectionGuides.js';
import { partOffGeom } from './threadHelpers.js';
import { partOffReachWarning } from './partOffReach.js';
import { radialFlip } from './toolRadialFlip.js';
import { getInsert } from './inserts/index.js';
import { makeHolderClamp, makeFinishTipGuard } from './toolEnvelope.js';
import { buildFinishPath, clipFinishBand, finishPartingEnvelope } from './ops/finish.js';
import { floorFinishZHi, floorFinishFace } from './ops/zigzagFloor.js';
import { extendRoughOffsetBelowStockEnd } from './offsetStockEnd.js';
import { buildCopyOffset } from './ops/copyRough.js';
import { mirrorCalcZ, mirrorParamsZ, mirrorPointChain, mirrorZLimits } from './zMirror.js';
import { swapsXZ, swapState, finishSwappedCalc } from './xzSwap.js';
import { buildStockLoopRaw, insertExtent, stockPlanLoop } from './materialRemoval.js';
import { resolveRangeX, xMaxWallZ } from './rangeX.js';
import { splitBoreFromSegments } from './boreContour.js';
import { applyPreDrillPlan } from './ops/borePreDrill.js';
import { unmirrorErrorZones } from './ops/long/skipZones.js';
import { noteXMinNoseShadow } from './ops/long/xMinNoseShadow.js';
import { noteBoundaryWedge } from './ops/long/boundaryWedge.js';
import { noteRangeEndWedge } from './ops/long/rangeEndWedge.js';
import { capLeadOutsAtXMax } from './ops/long/leadOutHead.js'; import { dropEntriesOverXMax } from './ops/long/xMaxEntry.js';
import { noteBehindXMaxCrest } from './ops/long/xMaxCrest.js';
import { roughingKey, mirrorsWorldZ, enforceInsertStrategy } from './roughingKey.js';

export { roughingKey, mirrorsWorldZ, enforceInsertStrategy };

// VRTÁ JEN VRTÁK — a vrták nic jiného neumí. Operaci Vrtání proto určuje
// NÁSTROJ, ne přepínač: uživatel 7. 10. 2026 dal do úseku vrták ⌀5, Vrtání
// zůstalo „Neaktivní" a 🔄 Dráhy vyrobily HRUBOVÁNÍ vrtákem (R2,5 jako
// rádius špičky). Opraví se přímo stav jako u enforceInsertStrategy, ať
// panel, pipeline i emise vidí totéž: s vrtákem je program vrtací cyklus,
// s jiným nástrojem se vrtání vypne. Cykly, které vrták neumí (závit,
// upich, vyvrtávání), se s ním vypnou — v pořadí emise by vrtání přebily.
export function enforceInsertOperation(params) {
  if (!params) return;
  const drill = !!getInsert(params).canDrill;
  params.drillActive = drill;
  if (!drill) return;
  if (params.threadActive) params.threadActive = false;
  if (params.partOffZ != null) params.partOffZ = null;
  if (params.boreActive) params.boreActive = false;
}

// Seznam operací hrubování (operations[] model). Dokud neexistuje
// persistentní S.operations (+ UI), odvodí se z typu × směru jako jediná
// operace — zachovává dosavadní chování.
export function getRoughingOperations(S) {
  if (Array.isArray(S.operations) && S.operations.length > 0) return S.operations;
  return [{ kind: roughingKey(S) }];
}

// ── CALCULATED DATA (memoized) ──
/**
 * Simulovaná dráha (+ čas a délka) SAMOTNÁ, bez plánování průchodů.
 *
 * Plán dráh na TEXTU programu nezávisí — `S.manualGCode` do něj vstupuje
 * jediným místem, a to až tady, na konci. Po přegenerování programu proto
 * stačí obnovit tuhle stopu a nechat plán stát (viz `fullUpdate()` v panelu).
 *
 * @param {object} S    stav simulátoru
 * @param {object} prms už vyřešené parametry (zrcadlené u „zleva“); dopočítají
 *                      se samy, když se nepředají
 */
export function computeSimPath(S, prms = null) {
  const p = prms || (mirrorsWorldZ(S) ? mirrorParamsZ(S.params) : S.params);
  const simPath = parseManualGCodeToPath(S.manualGCode, p, S.flipX !== S.flipZ);
  const { seconds, length } = pathTimeSeconds(simPath, p);
  return { simPath, estimatedTimeSeconds: seconds, totalPathLength: length };
}

export function computeCalculation(S, lightOnly = false, skipRoughing = false) {
  // Karusel „po X": celý výpočet v prohozených osách X ↔ Z (cam/xzSwap.js).
  if (swapsXZ(S)) {
    const S2 = swapState(S);
    return finishSwappedCalc(S, S2, computeCalculation(S2, lightOnly, skipRoughing), lightOnly, computeSimPath);
  }
  // „Dobrat naráz" odstraněno z UI (Fáze 5): kapsu je vždy potřeba
  // dobrat až na dno (postupné dotahování mělčími průchody dno hluboké
  // úzké kapsy nedosáhne — rampa z rohu je omezená šířkou kapsy). Proto
  // je „dobrání kapsy" nyní VŽDY zapnuté; schodky uvnitř kapsy zahlazuje
  // dokončovací průchod po kontuře (sledování offsetu, bez kolmého
  // zajetí — vjezdy rampou od hranice polotovaru). Staré projekty se
  // normalizují zde — jediné hrdlo, kterým teče každá generace.
  S.params.pocketFinishAtOnce = true;
  // Vrták = vrtání (viz enforceInsertOperation) — i u starých projektů a částí.
  enforceInsertOperation(S.params);
  // Vyvrtávání z plného: ⌀ a hloubka předvrtání podle vrtáku (ops/borePreDrill.js).
  applyPreDrillPlan(S);
  // ── Druhá strana (zleva, podélně i čelně) = TÝŽ výpočet v Z-ZRCADLE ───
  // Vstup se překlopí (z → −z), celý zbytek funkce pak řeší obyčejné
  // hrubování zprava se standardním pravým nožem a hotový výsledek se před
  // returnem překlopí zpátky (mirrorCalcZ). Detaily a konvence: zMirror.js.
  // Pravá strana projde s mirZ=false doslova beze změny.
  const mirZ = mirrorsWorldZ(S);
  const prms = mirZ ? mirrorParamsZ(S.params) : S.params;
  const zLimits = mirZ ? mirrorZLimits(S.zLimits) : S.zLimits;
  const mirPts = (pts) => mirZ ? mirrorPointChain(pts) : pts;
  const absContour = mirPts(resolvePointsToAbsolute(S.contourPoints));
  const absStock = mirPts(resolvePointsToAbsolute(S.stockPoints));
  let worldPoints = absContour.map(p => ({ ...p, xReal: prms.mode === 'DIAMON' ? p.xAbs / 2 : p.xAbs, zReal: p.zAbs }));
  const stockWorldPoints = absStock.map(p => ({ ...p, xReal: prms.mode === 'DIAMON' ? p.xAbs / 2 : p.xAbs, zReal: p.zAbs }));
  // Oboustranně nakreslenou konturu (vrch i zrcadlený spodek) složit na stranu
  // polotovaru — jinak by se offsetovala a obráběla i zrcadlená −X půlka.
  worldPoints = foldContourToMachiningSide(worldPoints, stockWorldPoints);

  // Lehký přepočet pro PLYNULÉ tažení bodů: spočítá jen body kontury/
  // polotovaru (z nich draw() kreslí konturu) + obrys polotovaru. Dráhy/
  // offsety/hrubování/simulace se NEpočítají — to je drahé a přepočítá se
  // až po puštění myši. Po dobu tažení se proto dráhy SKRYJÍ (prázdná pole
  // níže) a po puštění (handleMouseUp → plný calculate()) se zase ukážou.
  if (lightOnly) {
    const stockPathSegments = [];
    for (let i = 0; i < stockWorldPoints.length - 1; i++) {
      const p1 = stockWorldPoints[i], p2 = stockWorldPoints[i + 1], type = p2.type;
      if (type === 'G1') {
        stockPathSegments.push({ type: 'line', p1: { x: p1.xReal, z: p1.zReal }, p2: { x: p2.xReal, z: p2.zReal } });
      } else if (type === 'G2' || type === 'G3') {
        const arc = getArcParams({ x: p1.xReal, z: p1.zReal }, { x: p2.xReal, z: p2.zReal }, p2.rVal, type);
        const startAngle = Math.atan2(p1.xReal - arc.cx, p1.zReal - arc.cz);
        const endAngle = Math.atan2(p2.xReal - arc.cx, p2.zReal - arc.cz);
        stockPathSegments.push({ type: 'arc', ...arc, dir: type, startAngle, endAngle });
      }
    }
    let stockTopX = (parseFloat(prms.stockDiameter) || 0) / 2;
    if (prms.stockMode === 'casting' && stockWorldPoints.length > 0) {
      stockTopX = -9999;
      stockWorldPoints.forEach(p => { if (p.xReal > stockTopX) stockTopX = p.xReal; });
    }
    const lightCalc = {
      worldPoints, stockWorldPoints, contourSegments: [], machinableContour: null,
      offsetPath: [], finishOffsetPath: [], finishRefPath: [], finishUnreachablePath: [], stockPathSegments,
      passes: [], simPath: [], retractDist: parseFloat(prms.retractDistance) || 2.0,
      totalPathLength: 0, estimatedTimeSeconds: 0,
      interferenceSegments: [], flankSegments: [], interferenceGuides: [], stockTopX,
    };
    return mirZ ? mirrorCalcZ(lightCalc) : lightCalc;
  }

  const tipR = parseFloat(prms.toolRadius) || 0;
  const allowanceX = parseFloat(prms.allowanceX) || 0;
  const allowanceZ = parseFloat(prms.allowanceZ) || 0;
  const finishAllowance = parseFloat(prms.finishAllowance) || 0;
  const retractDist = parseFloat(prms.retractDistance) || 2.0;

  let contourSegments = [];
  let finishOffsetPath = [];
  // Dokončovací offset úseků, kam destička nedosáhne (Hlídat geometrii):
  // nestrojí se, ale vykreslí se tečkovaně a blokuje rychloposuvy.
  let finishUnreachablePath = [];
  let stockPathSegments = [];
  const foundErrors = [];

  // Upichnutí (part-off): polygonální destička nemá definovaný zápichový
  // profil → varovat a nevytvářet dráhy (viz partOffGeom / generateAutoGCode).
  if (prms.partOffZ != null && isFinite(parseFloat(prms.partOffZ)) && !getInsert(prms).hasGrooveProfile) {
    foundErrors.push({ type: 'warning', msg: 'Upichnutí: polygonální (kosočtvercová) destička není podporována — zvol kulatý nebo upichovací plátek. Dráhy nevygenerovány.' });
  }

  for (let i = 0; i < worldPoints.length - 1; i++) {
    const p1 = worldPoints[i], p2 = worldPoints[i + 1], type = p2.type;
    // G0 = export vygeneroval pouze "přesun" mezi dvěma nesouvisejícími
    // entitami (mezera mezi nimi v CADu nic nemá nakresleno) — takový
    // segment NENÍ součástí kontury a nesmí se obrábět ani zobrazovat
    // jako spojnice (viz removeContourSelfIntersections/chainBreak níže).
    if (type === 'G1') {
      contourSegments.push({ type: 'line', p1: { x: p1.xReal, z: p1.zReal }, p2: { x: p2.xReal, z: p2.zReal }, orig: p2, origIdx: i + 1 });
    } else if (type === 'G2' || type === 'G3') {
      const arc = getArcParams({ x: p1.xReal, z: p1.zReal }, { x: p2.xReal, z: p2.zReal }, p2.rVal, type);
      if (arc.error) foundErrors.push(`Řádek ${i + 2}: Rádius R${p2.r} je příliš malý.`);
      // Nevejde se jen do DUTÉHO zaoblení menšího než R plátku. Vypuklý roh
      // plátek objede při jakémkoli rádiusu a přídavek tu nehraje roli
      // (hotovní dráha jede v R plátku; dutý R = R plátku se vejde přesně).
      // Dřív se hlásil každý oblouk < R + přídavky — na part-22/23 tak
      // „kolidovaly" vypuklé hrany R 6 a dutá R 10 kulatou R 10 (13. 10. 2026).
      // Vrták (canDrill) konturu neobjíždí — jeho ⌀/2 není rádius špičky.
      else if (arc.r < tipR - 1e-3 && !getInsert(prms).canDrill
        && !isOuterArc({ ...arc, p1: { x: p1.xReal, z: p1.zReal }, p2: { x: p2.xReal, z: p2.zReal }, dir: type }))
        foundErrors.push(`KOLIZE (Řádek ${i + 2}): Rádius kontury menší než nástroj.`);
      const startAngle = Math.atan2(p1.xReal - arc.cx, p1.zReal - arc.cz);
      const endAngle = Math.atan2(p2.xReal - arc.cx, p2.zReal - arc.cz);
      contourSegments.push({ type: 'arc', ...arc, p1: { x: p1.xReal, z: p1.zReal }, p2: { x: p2.xReal, z: p2.zReal }, dir: type, startAngle, endAngle, origIdx: i + 1 });
    }
  }
  // Díra NAPOJENÁ NA ČELO (uzavřený řez: dno → stěna díry → čelo → vnější
  // obrys) vnějšímu hrubování nepatří — obrobí ji Vyvrtávání (pravidlo 13,
  // cam/boreContour.js). Dokud se nevyjímala, brala ji vnější kontura jako
  // vzduch nad dílem a vrstvy jely skrz stěnu dílu až k ose (8. 10. 2026).
  // Body kontury (worldPoints ↔ S.contourPoints) zůstávají — mizí jen segmenty.
  const boreSplit = splitBoreFromSegments(contourSegments);
  if (boreSplit) contourSegments = boreSplit.outer;
  // Odfiltrovat degenerované (nulové délky) segmenty dříve než normalizeContourDirection:
  // segment G0→G1 na stejném bodě (kreslení záměrně začíná na bodu bez pohybu)
  // by způsobil, že slepá-odbočka check zahodí správně otočené čelní segmenty —
  // konec degenerátu = konec otočeného čela → detekováno jako slepá odbočka.
  contourSegments = contourSegments.filter(s => {
    const p1 = s.type === 'line' ? s.p1 : null;
    const p2 = s.type === 'line' ? s.p2 : null;
    if (!p1 || !p2) return true; // arcs kept
    return Math.hypot(p2.x - p1.x, p2.z - p1.z) > 1e-4;
  });
  // Sjednotit směr průchodu kontury (otočit pozpátku nakreslené entity, např.
  // oblouk) — jinak je offsetový trimmer nenaváže a zahodí (chybějící dráhy).
  normalizeContourDirection(contourSegments);
  // Snapshot PŘED přemostěním/odstraněním smyček — spliceBridgeSegments
  // může segmenty (např. malý zaoblovací rádius pod mostem) z kontury
  // úplně odstranit, protože dráha tam nepojede. Pro detekci kolize
  // tvaru destičky (interferenceSegments níže) ale potřebujeme i tyto
  // odstraněné segmenty — i když se neobrábí, destička by je při
  // přejezdu mostu mohla narážet, takže uživatel o nich má vědět.
  const rawContourForInterference = contourSegments.map(s => structuredClone(s));
  // Nejprve "mostové" segmenty (nově nakreslený úsek, který oběma konci
  // dopadá doprostřed jiných segmentů přes G0 mezeru) zařadíme na jejich
  // geometrické místo v kontuře — nahradí úsek, který přemosťují.
  if (contourSegments.length > 2) {
    contourSegments = spliceBridgeSegments(contourSegments);
  }
  // Odstranění samoprotnutí (global loop-removal) se dělá nad CELOU
  // konturou napříč G0 mezerami — nový segment může "podjet" pod
  // stávající konturu i přes místo, kde CAD export vložil G0 přeskok
  // (segmenty na sebe geometricky nenavazují, ale protnutí mezi nimi
  // pořád určuje, kde se má vnitřní smyčka vyříznout).
  // Profilování: průchod grafem — v každém uzlu se dvěma výstupy
  // vybere vnější (vyšší X) větev, nebo větev z Hlídání geometrie (fromInsert).
  // Snapshot originálu se použije pro kreslení ztlumeného pozadí.
  const rawContourForProfile = contourSegments.map(s => structuredClone(s));
  let profileModeActive = false;
  // Výběr vnější větve běží VŽDY (nezávisle na přepínači „Auto profil") —
  // aktivuje se jen u kontur s větvením (z bodu vychází víc segmentů) nebo
  // se samoprotnutím, čistých kontur se nedotkne. Tím se uzavřené tvary
  // a zpětné úsečky vyloučí jak pro generování drah, tak pro hlídání
  // geometrie destičky (profileModeActive níže přepočítá interference).
  if (contourSegments.length > 2) {
    const { segs: outerSegs, hadBranches } = resolveOuterProfile(contourSegments);
    if (hadBranches) {
      contourSegments = outerSegs;
      profileModeActive = true;
    }
  }
  // Klasické odstranění smyček (self-intersection) jako fallback.
  if (contourSegments.length > 2) {
    const lenBefore = contourSegments.length;
    contourSegments = removeContourSelfIntersections(contourSegments);
    if (!profileModeActive && contourSegments.length < lenBefore)
      profileModeActive = true;
  }
  // Až po vyříznutí smyček označíme zbývající skutečné mezery (G0
  // přeskoky, které se nepodařilo/nemělo spojit ořezem) jako chainBreak —
  // tam dráha najede rychloposuvem místo spojovacího řezu/čáry.
  for (let i = 1; i < contourSegments.length; i++) {
    const prevEnd = segEndPoint(contourSegments[i - 1]);
    const curStart = segStartPoint(contourSegments[i]);
    if (Math.hypot(curStart.x - prevEnd.x, curStart.z - prevEnd.z) > 1e-4) {
      contourSegments[i].chainBreak = true;
    }
  }
  // Slepá odbočka: chainBreak segment, jehož KONEC se vrací do bodu, kde
  // kontura už pokračuje (= konec předchozího segmentu). Dráha by sem
  // musela rychloposuvem zajet a zase se vrátit na stejné místo —
  // typicky zbytkový/duplicitní úsek z CADu uvnitř kontury, který nejde
  // obrobit. Odstranit a nahlásit jako varování.
  for (let i = contourSegments.length - 1; i >= 1; i--) {
    const seg = contourSegments[i];
    if (!seg.chainBreak) continue;
    const segEnd = segEndPoint(seg);
    const prevEnd = segEndPoint(contourSegments[i - 1]);
    if (Math.hypot(segEnd.x - prevEnd.x, segEnd.z - prevEnd.z) < 1e-4) {
      foundErrors.push({ type: 'warning', msg: `POZNÁMKA: Uzavřená odbočka kontury u X${segEnd.x.toFixed(2)} Z${segEnd.z.toFixed(2)} nelze obrobit — vynechána.` });
      contourSegments.splice(i, 1);
      if (i < contourSegments.length) {
        const nextSeg = contourSegments[i];
        const nextStart = segStartPoint(nextSeg);
        nextSeg.chainBreak = Math.hypot(nextStart.x - prevEnd.x, nextStart.z - prevEnd.z) > 1e-4;
      }
    }
  }
  for (let i = 0; i < stockWorldPoints.length - 1; i++) {
    const p1 = stockWorldPoints[i], p2 = stockWorldPoints[i + 1], type = p2.type;
    if (type === 'G1') {
      stockPathSegments.push({ type: 'line', p1: { x: p1.xReal, z: p1.zReal }, p2: { x: p2.xReal, z: p2.zReal } });
    } else if (type === 'G2' || type === 'G3') {
      const arc = getArcParams({ x: p1.xReal, z: p1.zReal }, { x: p2.xReal, z: p2.zReal }, p2.rVal, type);
      const startAngle = Math.atan2(p1.xReal - arc.cx, p1.zReal - arc.cz);
      const endAngle = Math.atan2(p2.xReal - arc.cx, p2.zReal - arc.cz);
      stockPathSegments.push({ type: 'arc', ...arc, dir: type, startAngle, endAngle });
    }
  }

  // Detekce kolize tvaru destičky s konturou (vrcholový úhel / natočení) —
  // segmenty, jejichž normála leží mimo úhlový rozsah, který destička
  // bez záběru bočním ostřím pokryje.
  const clearance = getToolClearanceRange(prms);
  const interferenceSegments = [];   // hrot nedosáhne → ovlivňuje dráhy
  const flankSegments = [];           // hřbet koliduje → jen varování + vizualizace
  if (clearance) {
    rawContourForInterference.forEach(seg => {
      const itype = segInterferesWithTool(seg, clearance);
      if (itype === 'tip') interferenceSegments.push(seg);
      else if (itype === 'flank') flankSegments.push(seg);
    });
  }

  // Automatické mezní čáry: jen při zapnutém Hlídání geometrie (jinak by
  // zůstaly vykreslené i po vypnutí). Ruční čáry (S.guideLines) netknuté.
  // Hranice pro ořez mezních čar = OFFSETOVÁ čára polotovaru (Přídavek X/Z
  // polo.), ne syrová silueta — pravidlo uživatele 16. 9. 2026, podrobně
  // u `stockLoopG2` v interferenceGuides.js. `null` (Clipper selhal) =
  // staré chování.
  const guideStockLoop = stockPlanLoop(prms, stockPathSegments);
  let interferenceGuides = (clearance && prms.respectInsertGeometry)
    ? computeInterferenceGuides(interferenceSegments, rawContourForInterference, clearance, prms, worldPoints, stockWorldPoints, guideStockLoop)
    : [];

  // ── MEZ ZANOŘENÍ U KULATÉ DESTIČKY ─────────────────────────────────────
  // Celý břit je nos, takže `clearance` je pro ni null a čáry jí nevznikaly
  // žádné. Omezení má ale jedno — ÚHEL ZANOŘENÍ: stěnu strmější, než jakou
  // stihne sjet, nedokáže obsloužit. Vydá se tedy TÁŽ čára 'zanoreni' jako
  // u polygonu, jen pod úhlem z pole „Úhel zanoření (°)" a bez protějšku
  // 'dojezd' (kulatá destička čelní hranu nemá).
  //
  // ČÁRY JSOU ZATÍM JEN HRANICE, NE ŘEZ. Do `buildMachinableContour` se
  // NEPOSÍLAJÍ: u polygonu most nahrazuje úsek, kam se hrot NEDOSTANE, ale
  // kulatý nos se na tutéž stěnu dostane — jen se k ní nesjede rampou.
  // Přemostit ji by znamenalo umazat z kontury materiál, který nástroj vzít
  // umí. Značka `plungeLimit` je i pro `guideStaysInStock` (dělení na úseky
  // v ops/long/regions.js), aby se dosah destičky neposuzoval podle čáry,
  // která o dosahu nic neříká.
  const plungeClearance = getPlungeGuardRange(prms);
  if (plungeClearance && prms.respectInsertGeometry) {
    const plungeSegs = [];
    rawContourForInterference.forEach(seg => {
      if (segInterferesWithTool(seg, plungeClearance) === 'tip') plungeSegs.push(seg);
    });
    if (plungeSegs.length > 0) {
      const pg = computeInterferenceGuides(plungeSegs, rawContourForInterference,
        plungeClearance, prms, worldPoints, stockWorldPoints, guideStockLoop);
      // Kotvu hledá KAŽDÝ segment sám, takže na jednom útvaru vznikne několik
      // rovnoběžek nad sebou. Ve stínu té nejvyšší už žádná nic neohraničuje —
      // zahodit je (týž filtr, jaký polygonu dělá buildMachinableContour).
      const dom = markDominatedGuides(pg, new Set());
      pg.forEach((g, i) => {
        if (dom.has(i)) return;
        g.plungeLimit = true;
        interferenceGuides.push(g);
      });
    }
  }


  // Kontura PŘED vložením mostů z hlídání destičky/držáku. Mostové čáry
  // (fromInsert) jsou POUZE HRANICE hlídání, ne obráběná plocha — po nich
  // se nesmí generovat dokončovací dráha (jela by vzduchem podél mezní
  // čáry). Dokončování proto sleduje TUTO skutečnou konturu a nedosažitelné
  // úseky přeskočí (segInterferesWithTool). Hrubování naopak jede po
  // machinable kontuře (mosty určují, kde má zastavit).
  const preBridgeContour = contourSegments.map(s => structuredClone(s));

  // Automatické profilování: při zapnutém Hlídání geometrie se nedosažitelné
  // úseky kontury nahradí mostovou úsečkou z geometrie destičky a tahle
  // obrobitelná kontura se použije pro offsety/dráhy/CNC.
  let machinableContour = null;
  if (clearance && prms.respectInsertGeometry && !profileModeActive && interferenceGuides.length > 0) {
    // Normální (non-profil) mód. Čáry končící na polotovaru (downOnStock)
    // řeší buildMachinableContour zvlášť: ČELNÍ čára kotvící u kraje kontury
    // zakončí konturu podél sebe (zahodí nedosažitelné čelo k ose), ostatní
    // downOnStock uvnitř kontury zůstanou jen vizualizace (dráhy se nemění).
    const bridgeGuides = interferenceGuides.filter(g => !g._dominated);
    machinableContour = buildMachinableContour(contourSegments, bridgeGuides);
    contourSegments = machinableContour;
    interferenceGuides = interferenceGuides.filter(g =>
      !g._dominated && (
        g.downOnStock || g.downClipped ||
        (_locateOnContour(machinableContour, { x: g.x1, z: g.z1 }) &&
         _locateOnContour(machinableContour, { x: g.x2, z: g.z2 }))));
  } else if (clearance && prms.respectInsertGeometry && profileModeActive) {
    // Profil mód: vypočítat interference PŘÍMO Z OUTER PROFILU (ne z rawContourForInterference).
    // Tím guides odpovídají segmentům outer profilu a buildMachinableContour
    // správně přemostí nedosažitelné části (oblouk) bez přepsání celé kontury.
    const profileInterferenceSegs = [];
    contourSegments.forEach(seg => {
      const itype = segInterferesWithTool(seg, clearance);
      if (itype === 'tip') profileInterferenceSegs.push(seg);
    });
    if (profileInterferenceSegs.length > 0) {
      const profileGuides = computeInterferenceGuides(
        profileInterferenceSegs, contourSegments.map(s => structuredClone(s)),
        clearance, prms, worldPoints, stockWorldPoints, guideStockLoop
      );
      if (profileGuides.length > 0) {
        const bridgeProfileGuides = profileGuides.filter(g => !g._dominated);
        machinableContour = buildMachinableContour(contourSegments, bridgeProfileGuides);
        contourSegments = machinableContour;
        // Táž podmínka jako u větve bez profilu: čára, jejíž dolní konec sedí
        // na POLOTOVARU (downOnStock / downClipped), na kontuře z definice
        // neleží — a přesto platí. Dřív ji profilová větev zahodila, takže
        // u kontur s VĚTVENÍM (a jen ty sem chodí) zmizelo hlídání všude, kde
        // čára končí až na hraně materiálu: u čela vlevo nezůstala ani jedna
        // mezní čára, ačkoli se tam destička zavalí.
        interferenceGuides = profileGuides.filter(g =>
          !g._dominated && (
            g.downOnStock || g.downClipped ||
            (_locateOnContour(machinableContour, { x: g.x1, z: g.z1 }) &&
             _locateOnContour(machinableContour, { x: g.x2, z: g.z2 }))));
      }
    }
  }

  // Mezní čára zanoření jako kontura materiálu — viz `plungeContourBridge.js`
  // (vlastní soubor, protože pravidlo platí JEN pro plátek, který ho má
  // v `inserts/*.js`; dvakrát se takový zásah rozlil do ostatních tvarů).
  {
    const br = bridgePlungeGuidesIntoContour(
      prms, plungeClearance, machinableContour, contourSegments, interferenceGuides);
    if (br) ({ machinableContour, contourSegments, interferenceGuides } = br);
  }

  // 1. raw offsets — per-axis pro lines (alX v X, alZ v Z), uniformní pro arcs
  const rough = buildRawOffsets(contourSegments, tipR, allowanceX, allowanceZ, finishAllowance);
  let incompleteMachiningCount = rough.incompleteCount;

  // 2. trimming + loop removal (shared helper handles all segment combos)
  let offsetPath = dropTinyArcs(trimAndRemoveLoops(rough.rawOffsets));
  // Kontura končí na spodním konci polotovaru → hrubování nesmí pod dílem
  // (pruh siluety rozšířené o R) jezdit vzduchem (offsetStockEnd.js).
  extendRoughOffsetBelowStockEnd(offsetPath, contourSegments, stockPathSegments,
    tipR + Math.max(allowanceX, allowanceZ) + finishAllowance);

  // ── Referenční HOTOVNÍ offset (jen rádius plátku, bez přídavků) ──
  // Čistě GEOMETRICKÁ čára „kam dojede střed plátku na hotovo" — kreslí se
  // v náhledu tečkovaně kolem celé kontury, stejně jako u mezních čar
  // hlídání destičky (ty svoje dva offsety měly vždycky). Nezávisí na
  // zapnutém Dokončování: `finishOffsetPath` je skutečná DRÁHA (ořezaná
  // podle dosažitelnosti destičky/držáku, gouge-clamp, Z-limity) a bez
  // zaškrtnutého „Dokončování" vůbec nevzniká — tahle čára je jen
  // reference, do G-kódu nevstupuje.
  let finishRefPath = (tipR > 0 && (allowanceX > 1e-9 || allowanceZ > 1e-9 || finishAllowance > 1e-9))
    ? dropTinyArcs(trimAndRemoveLoops(buildRawOffsets(contourSegments, tipR, 0, 0, 0).rawOffsets))
    : [];

  // Offset BEZ mezních čar zanoření — cik cak (ops/zigzagReverse.js) dojede
  // ke stěně za hrbolem vodorovně ze vzduchu, čára zanoření pro něj neplatí.
  const offsetPathNoGuide = offsetPath;

  // ── NAPOJENÍ OFFSETU NA MEZNÍ ČÁRU ZANOŘENÍ ────────────────────────────
  // Offsetová čára nesmí u strmé stěny kopírovat povrch — pod daným úhlem
  // zanoření tam plátek nesjede. Řetěz se proto ořízne offsetem mezní čáry
  // (viz `guideOffsetJoin.js`). Kontura se NEMĚNÍ, jen dráha středu plátku.
  {
    const ins = getInsert(prms);
    const pgs = ins.plungeGuideJoinsOffset
      ? interferenceGuides.filter(g => g.plungeLimit && !g._dominated)
      : [];
    const endBeyondChain = getRoughingOperations(S)
      .some(op => !!(ROUGHING_STRATEGIES[op.kind] || {}).guideEndBeyondChain);
    if (pgs.length > 0 && tipR > 0) {
      // KOLMO U STRMÉ STĚNY (kulatá, `wallPlungeOn`, pravidlo 6 — uživatel
      // 11. 11. 2026): hrubování sjede po stěně kolmo (ops/long/rule7Layers.js),
      // takže jeho offset čáru zanoření NEKOPÍRUJE — jinak u stěny zůstal klín
      // (karusel: až 63 mm). Hotovní čára (níž) se napojuje dál: dokončování
      // strměji než úhel zanoření nesjíždí (pravidlo 15).
      const rk = roughingKey(S), wallRough = wallPlungeOn(prms) && (rk === 'longitudinal' || rk === 'backside');   // jen podélně (rule7); cik cak a čelně beze změny
      if (!wallRough) offsetPath = joinPlungeGuideOffsets(offsetPath, pgs,
        tipR + allowanceX + finishAllowance, tipR + allowanceZ + finishAllowance,
        'offRough', contourSegments, { endBeyondChain });
      // Cik cak (uživatel 1. 11. 2026): vrstvy za hrbolem jdou ze vzduchu ke
      // stěně (ops/zigzagReverse.js) — hotovní čára po čáře zanoření nevede.
      if (finishRefPath.length > 0 && roughingKey(S) !== 'zigzag')
        finishRefPath = joinPlungeGuideOffsets(finishRefPath, pgs, tipR, tipR,
          'offFinish', contourSegments, { endBeyondChain });
    }
  }

  // ── Fáze 3a/3b (Clipper2): obálka držáku ──────────────────────
  // Zakázaná oblast špičky = silueta offsetu ⊕ (−obrys držáku)
  // (Minkowski). Hrubování: scanIntervals průchody zkrátí, aby držák
  // nikdy nevjel do materiálu, který po hrubování zůstává (silueta =
  // minimum toho, co v okamžiku průchodu stojí → bezpečně konzervativní
  // vůči guides; nikdy neprodlužuje, jen zkracuje). Dokončování (3b):
  // úseky se špičkou v zakázané oblasti se přeskočí (isForbidden).
  // Jen se zapnutým „Hlídat geometrii" a definovaným držákem.
  let holderClampZEnd = null;
  if (prms.respectInsertGeometry && !globalThis.__DISABLE_HOLDER_CLAMP__) {
    try {
      holderClampZEnd = makeHolderClamp(prms, offsetPath, { backside: false, stockPathSegments });
    } catch (err) {
      console.warn('CAM: obálku držáku se nepodařilo sestavit:', err);
    }
  }

  // Dokončovací dráha — celá operace v ops/finish.js. Zápich v díře a vnitřní
  // závit (nástroj obrácený radiálně, toolRadialFlip.js) vnější obrys
  // nedokončují — tyč by se na něm jen falešně hlásila jako kolize držáku.
  // …a čelní zápich (natočená destička, vlastní program — ops/grooveFace.js).
  const grooveInnerOp = radialFlip(prms) || (!!prms.partOffFace && prms.partOffZ != null && isFinite(parseFloat(prms.partOffZ)));
  if ((prms.doFinishing || prms.finishOnly) && !grooveInnerOp) {
    finishOffsetPath = buildFinishPath({
      prms, clearance, contourSegments, preBridgeContour, machinableContour,
      rawContourForInterference, stockPathSegments, tipR,
      finishUnreachablePath, foundErrors,
      zigzagWalls: roughingKey(S) === 'zigzag',   // druh operace určuje rozcestník
    });
  }

  // Protáhnout obě offsetové čáry až k ose, když kontura začíná na X0
  // (čelo do středu). Korekce R jinak nechá u osy neobrobený zbytek.
  if (worldPoints.length > 0 && Math.abs(worldPoints[0].xReal) < 1e-3) {
    extendOffsetStartToAxis(offsetPath);
    extendOffsetStartToAxis(finishOffsetPath);
    extendOffsetStartToAxis(finishRefPath);
  }

  if (incompleteMachiningCount > 0)
    foundErrors.push({ type: 'warning', msg: `POZNÁMKA: V ${incompleteMachiningCount} místech nedojde ke kompletnímu obrobení.` });

  if (interferenceSegments.length > 0)
    // `zones` (rozsah Z úseků) — kontrola pravidel podle nich označí zbytek, který
    // destička tvarem nevezme (scripts/cam_rules_check.mjs, značka „tvar destičky“).
    foundErrors.push({ type: 'warning', msg: `Tvar destičky (vrchol ${prms.toolTipAngle}°, natočení ${prms.toolAngle}°) nedosáhne na ${interferenceSegments.length} úsek(ů) kontury (viz zvýrazněná místa na výkrese).`,
      zones: interferenceSegments.map(g => zoneOf(g.p1.z, g.p2.z, null)) });
  if (flankSegments.length > 0)
    foundErrors.push({ type: 'warning', msg: `Hřbet destičky (α=${prms.toolClearanceAngle}°): ${flankSegments.length} úsek(ů) je dostupných jen díky vůli hřbetu — hřbet bude v kontaktu s materiálem, riziko otěru (viz oranžové zvýraznění).` });

  // Passes
  const passes = [];
  const step = parseFloat(prms.depthOfCut) || 1;
  const sRad = (parseFloat(prms.stockDiameter) || 100) / 2;
  const stockFace = parseFloat(prms.stockFace) || 0;

  // Rozsah obrábění Z (📐) — aktivní jen když uživatel zaškrtne políčko.
  const rS = zLimits.rangeStart, rE = zLimits.rangeEnd;
  let machiningRange = (zLimits.rangeActive && typeof rS === 'number' && isFinite(rS)
    && typeof rE === 'number' && isFinite(rE))
    ? { zLo: Math.min(rS, rE), zHi: Math.max(rS, rE) } : null;
  // Rozsah obrábění X (📐) — každá mez má vlastní přepínač a platí i sama
  // (cam/rangeX.js). Do 30. 9. 2026 se rozsah zapnul jen s OBĚMA mezemi, takže
  // samotné „X max" se tiše ignorovalo, ačkoli čip i čára hlásily, že platí.
  const machiningRangeX = resolveRangeX(S.xLimits);
  // PRAVIDLO 12 — nad X max se neobrábí a materiálu, který nad ním stojí, se
  // nástroj nedotkne. Obrábí se jen od volného konce po místo, kde polotovar
  // vyleze nad X max; tam začíná rozsah Z (ořez, hlídání hranice i dokončení
  // pak obstará jeho stávající logika — pro podélné, čelní i zleva stejně).
  let xMaxNothing = false;
  // `depthCap` (krok „pod dnem údolí", ops/sections/humpFirst.js): X max je jen
  // strop hloubek vrstev — nad ním už obráběly předchozí kroky, stěna se nehledá.
  if (machiningRangeX && isFinite(machiningRangeX.xHi) && !(S.xLimits && S.xLimits.depthCap)) {
    const w = xMaxWallZ(prms, sRad, stockPathSegments, machiningRangeX.xHi,
      machiningRange ? machiningRange.zLo : -Infinity, machiningRange ? machiningRange.zHi : Infinity);
    const zShow = (z) => (mirZ ? -z : z).toFixed(2);
    if (w && w.empty) {
      xMaxNothing = true;
      foundErrors.push({ type: 'warning', msg: `Rozsah X max ${machiningRangeX.xHi}: polotovar sahá nad X max už na začátku obrábění — nad čarou se neobrábí a pod ten materiál se nepodjíždí, dráhy nebyly generovány.` });
    } else if (w) {
      // Stěna je konec rozsahu Z — a ten platí pro OBRYS DESTIČKY (`zLoCut` níž),
      // takže se jí nedotkne ani nos (pravidlo 12).
      const zLo0 = machiningRange ? machiningRange.zLo : -Infinity;
      machiningRange = { zLo: Math.max(w.zWall, zLo0), zHi: machiningRange ? machiningRange.zHi : 1e4, xMaxWall: w.zWall >= zLo0 };
      foundErrors.push({ type: 'warning', msg: `Rozsah X max ${machiningRangeX.xHi}: od Z ${zShow(w.zWall)} stojí polotovar nad X max — obrábí se jen po tuto hranici, dál by se muselo pod materiál nad čarou.` });
    }
  }
  // Čelisti (levý konec v upínači) — backside nesmí řezat pod chuck.
  const chuckZ = (zLimits.chuckActive && typeof zLimits.chuck === 'number' && isFinite(zLimits.chuck))
    ? zLimits.chuck : null;
  // Koník (pravý konec) — čelní průchod za ním se zahodí (ořez níž), takže ho
  // čelní hrubování potřebuje znát už při dělení prvních vrstev.
  const tailZ = (zLimits.tailActive && typeof zLimits.tail === 'number' && isFinite(zLimits.tail))
    ? zLimits.tail : null;

  // ── Sdílené helpery pro offsetPath (čelní i podélné hrubování) ──
  // Geometrické dotazy žijí v cam/passHelpers.js — hrubování zleva si z téže
  // továrny staví sadu nad ZRCADLENÝM offsetem (viz genBacksidePasses).
  const { offsetXAt, traceOffsetPath, findPocketExitZ, findLeadOutEndZ } = makePassHelpers(offsetPath);

  // Úseky podélného hrubování (pravidla 1 a 8) — simulátor je kreslí jako
  // čáry na díle, aby šlo dělení zkontrolovat před drahami (sectionPlan.js).
  let sectionPlan = null;
  if (roughingKey(S) !== 'face') {
    try {
      const guides = sectionGuides({ prms, interferenceGuides });
      // Hranice na údolí polotovaru: karusel vždy, soustruh jen Cik cak (zprava
      // i zleva, uživatel 5. 11. 2026) — u ostatních strategií přidávala úseky
      // navíc a zleva kolize. Zleva: bez ní vrstva přeskočila rychloposuvem
      // nad kusem do další oblasti (díl (8), N380 G0 Z19 → Z103).
      // + soustruh podélně s volbou „Nepřejíždět mezi hrby" (ops/sections/humpFirst.js;
      // táž podmínka jako sim/humpFirstOption.js `humpFirstOn`).
      const humpFirst = prms.humpFirst === true && prms.machineStructure !== 'carousel'
        && (roughingKey(S) === 'longitudinal' || roughingKey(S) === 'backside');
      const stockValleys = !!prms.xzSwapped || roughingKey(S) === 'zigzag' || humpFirst;
      sectionPlan = planSections({ prms, guides, stockPathSegments, planLoop: guideStockLoop, worldPoints, stockValleys });
    } catch (err) {
      console.warn('CAM: plán úseků se nepodařilo sestavit:', err);
    }
  }

  // ── KONEC ROZSAHU Z PRO OBRYS DESTIČKY (uživatel 12. 10. 2026) ─────────
  // Průchody i dokončování končí STŘEDEM nosu; plátek sahá o `insertExtent().zNeg`
  // dál. Ruční konec rozsahu 📐 UVNITŘ úseku a stěna pod X max (pravidlo 12)
  // proto končí o ten přesah dřív — za mez nesmí žádná část plátku.
  // Na HRANICI ÚSEKU (rozsah do 0,5 mm od ní) se nic neposouvá: tam platí
  // schválená pravidla 11 a 14 (řetěz zanoření smí pokračovat do dalšího úseku)
  // a 15 (rovný průměr dojede, dokud z materiálu nevyjede).
  // Mez za KONCEM POLOTOVARU se neposouvá — za ní je vzduch, není co chránit
  // (kulatá zleva by jinak končila 10 mm před koncem a nechala tam klín).
  // ZAČÁTEK rozsahu se neposouvá: sousedí s tím, co se obrábělo dřív, a co
  // tam sousední rozsah nechal, nejde odhadnout (posun o přesah protáhl
  // dokončování zpět do hotového úseku — posuv vzduchem). Navazující ruční
  // rozsahy uvnitř úseku se proto musí překrývat aspoň o přesah plátku.
  if (machiningRange) {
    const ext0 = insertExtent(prms);
    const secZ = sectionPlan && Array.isArray(sectionPlan.sections)
      ? sectionPlan.sections.flatMap(s => [s.zLo, s.zHi]).filter(Number.isFinite) : [];
    const onEdge = (z) => secZ.some(e => Math.abs(e - z) <= 0.5);
    let stZLo = -Infinity;
    try {
      const st = buildStockLoopRaw(prms, stockPathSegments);
      if (st && st.length > 2) stZLo = Math.min(...st.map(p => p.z));
    } catch {
      // bez obrysu: posouvat (bezpečnější strana)
    }
    const loInside = machiningRange.zLo > stZLo + 0.05;
    machiningRange = {
      ...machiningRange,
      zLoCut: machiningRange.zLo + ((machiningRange.xMaxWall || (loInside && !onEdge(machiningRange.zLo))) ? ext0.zNeg : 0),
    };
  }

  // Dokončování upichovákem po obálce plátku — viz ops/finish.js.
  finishOffsetPath = finishPartingEnvelope(prms, finishOffsetPath, offsetPath);

  // ── ČELISTI / KONÍK PRO PODÉLNÉ HRUBOVÁNÍ: plánuje se rovnou v pásu ────
  // Ořez Z-limity níž zkracuje a zahazuje průchody až PO vygenerování — další
  // vrstvy přitom počítaly s těmi, které ořez pak zahodil (part-11 zleva:
  // rampa vzala 5,6 mm při ap 5, 12. 10. 2026). Podélné hrubování proto dostane
  // pás, kam smí CELÝ plátek (insertExtent), rovnou jako rozsah. Jen když pás
  // opravdu zasahuje do polotovaru — jinak se nemění nic. Čelní si koník řeší
  // samo (první vrstva na mezi, roughFace.js) a jeho průchody na sobě nestojí.
  let rangeForPasses = machiningRange;
  if (roughingKey(S) !== 'face' && (chuckZ !== null || tailZ !== null)) {
    const e = insertExtent(prms);
    let stZLo = -Infinity, stZHi = Infinity;
    try {
      const st = buildStockLoopRaw(prms, stockPathSegments);
      if (st && st.length > 2) { stZLo = Math.min(...st.map(p => p.z)); stZHi = Math.max(...st.map(p => p.z)); }
    } catch {
      // bez obrysu polotovaru: pás se nepředává (ořez níž platí dál)
    }
    const bLo = chuckZ !== null ? chuckZ + e.zNeg : -Infinity;
    const bHi = tailZ !== null ? tailZ - e.zPos : Infinity;
    // Platí jen tam, kde pás zasahuje DOVNITŘ obráběného (polotovar ∩ rozsah).
    const r0 = machiningRange || { zLo: stZLo - 1e3, zHi: stZHi + 1e3 };
    const effLo = Math.max(stZLo, r0.zLo), effHi = Math.min(stZHi, r0.zHi);
    const cutLo = bLo > effLo + 0.05, cutHi = bHi < effHi - 0.05;
    if (Number.isFinite(stZLo) && Number.isFinite(stZHi) && (cutLo || cutHi)) {
      rangeForPasses = {
        ...r0,
        zLo: Math.max(r0.zLo, bLo), zHi: Math.min(r0.zHi, bHi),
        zLoCut: Math.max(Number.isFinite(r0.zLoCut) ? r0.zLoCut : r0.zLo, bLo),
      };
      const zShowL = (z) => (mirZ ? -z : z).toFixed(2);
      const msgs = [];
      if (cutLo) msgs.push(`${mirZ ? 'koníku' : 'čelistí'} (střed nosu nejdál Z ${zShowL(bLo)})`);
      if (cutHi) msgs.push(`${mirZ ? 'čelistí' : 'koníku'} (střed nosu nejdál Z ${zShowL(bHi)})`);
      foundErrors.push({ type: 'warning', msg: `Z-limity: plátek sahá ${e.zNeg.toFixed(1)} mm před a ${e.zPos.toFixed(1)} mm za střed nosu — u ${msgs.join(' a u ')} se neobrábí, aby do nich nevjel. Zbytek tam zůstane.` });
    }
  }

  // ── Strategie hrubování (cam/roughingStrategies.js) ──
  // passCtx = sdílený kontext: data + pass-helpery z calculate().
  const passCtx = {
    prms, sRad, stockFace, step, offsetPath, offsetPathNoGuide, stockPathSegments,
    stockWorldPoints, worldPoints, passes, foundErrors, contourSegments,
    offsetXAt, traceOffsetPath, findPocketExitZ,
    findLeadOutEndZ, hIntersect, machiningRange: rangeForPasses, machiningRangeX, chuckZ, tailZ,
    holderClampZEnd, interferenceGuides,
    // Úsek nad údolím polotovaru (✂ Po úsecích): vlevo od prvního hrbu ne pod tuto výšku.
    valleyFloor: S.xLimits && Number.isFinite(S.xLimits.valleyFloor) ? S.xLimits.valleyFloor : null,
    // Úsek začíná na hranici údolí polotovaru: spodek až ke stěně hrbu za hranicí.
    valleyStart: !!(S.xLimits && S.xLimits.valleyStart),
    // Před úsekem se obráběl jiný úsek (ops/zigzagBeyondStart.js, zigzagReverse.js).
    afterPrev: !!(S.xLimits && S.xLimits.afterPrev),
    // Kotva mřížky hloubek (ops/sections/humpFirst.js): kroky rozdělené podle dna
    // údolí jedou v mřížce spojených úseků, ne každý od svého vrchu.
    gridTopX: S.xLimits && Number.isFinite(S.xLimits.gridTop) ? S.xLimits.gridTop : null,
    // Kopírovací hrubování (pravidlo 23): hrubovací offset o `extra` dál od dílu.
    copyOffset: (extra) => buildCopyOffset({ contourSegments, stockPathSegments, guides: interferenceGuides,
      prms, tipR, allowanceX, allowanceZ, finishAllowance,
      toAxis: worldPoints.length > 0 && Math.abs(worldPoints[0].xReal) < 1e-3 }, extra),
  };
  // operations[] model: seznam operací hrubování, každá naplní passes
  // přes svou strategii z registru. Zatím odvozeno z prms.roughingStrategy
  // (= 1 operace); persistentní seznam + UI přijdou s druhou stranou.
  // Jen dokončení („Hot."): hrubovací průchody se negenerují — passes zůstane
  // prázdné a objede se jen dokončovací offset (finishOffsetPath).
  //
  // `skipRoughing` dělá totéž dočasně: geometrie (kontura, offsety, mezní
  // čáry) stojí 51 ms, samé hrubování 740 (měřeno na part-11), takže dokud
  // uživatel dráhy nepřepočítá, počítá panel jen tu levnou část.
  // Zápich v díře / vnitřní závit (grooveInnerOp výš) vnější obrys nehrubuje.
  if (!prms.finishOnly && !skipRoughing && !xMaxNothing && !grooveInnerOp) {
    const operations = getRoughingOperations(S);
    const runOps = () => {
      for (const op of operations) {
        const strategy = ROUGHING_STRATEGIES[op.kind] || ROUGHING_STRATEGIES.longitudinal;
        strategy.genPasses(passCtx, op);
      }
    };
    runOps();
    // Pravidlo 16: pás svahu, kam kulatá destička kvůli X min nedosáhne, se nahlásí.
    noteXMinNoseShadow({ prms, offsetPath, stockPathSegments, machiningRangeX, machiningRange, foundErrors });
    // Pravidlo 11: klín u začátku rozsahu, kam destička bez dotyku polotovaru za hranicí nedosáhne.
    noteBoundaryWedge({ prms, offsetPath, stockPathSegments, machiningRange, machiningRangeX, foundErrors });
    // Pravidlo 16: klín u konce rozsahu, kam destička kvůli přesahu před nos nesmí.
    noteRangeEndWedge({ prms, offsetPath, stockPathSegments, machiningRange, machiningRangeX, foundErrors });
    // Pravidlo 12: dojezd po obrysu nevyjede nad X max (strop dráhy = X max + zdvih nosu).
    capLeadOutsAtXMax(passes, machiningRangeX, getInsert(prms).noseLiftX || 0, foundErrors); dropEntriesOverXMax(passes, { machiningRangeX, noseLift: getInsert(prms).noseLiftX || 0, stockPathSegments, foundErrors });   // nájezd přes zbytek nad X max → upozornění (xMaxEntry.js)
    // Pás pod X max za vrškem nad X max, kam žádná vrstva nevznikla → upozornění (xMaxCrest.js).
    noteBehindXMaxCrest({ offsetPath, stockPathSegments, machiningRange, machiningRangeX, noseLift: getInsert(prms).noseLiftX || 0, passes, foundErrors });
    // Úseky dělí jen pravidlo 1 (ops/long/sectionFeet.js) a plánuje se jednou.
    // Do 24. 9. 2026 se tu díl s hrbem plánoval dvakrát (s dělením uprostřed
    // hrbu a bez něj) a `planQuality` vybírala — obojí zrušeno s dělením
    // uprostřed hrbu.
  }


  // Pásový ořez dokončovací dráhy (rozsah 📐 i čelisti/koník) — ops/finish.js.

  if (xMaxNothing) finishOffsetPath = [];   // pravidlo 12: není co obrábět
  if ((machiningRange || machiningRangeX) && finishOffsetPath.length > 0) {
    // Dokončovací dráha je dráha STŘEDU nosu; meze platí pro OBRYS DESTIČKY
    // (insertExtent): X min/X max o to, kam plátek sahá pod střed, konec
    // rozsahu Z o to, kam sahá před něj (`zLoCut` výš). Kulatá R 10
    // s X min 15 jinak dokončovala až do X 5 a s X max 22 sáhla do stěny nad
    // stropem (12. 10. 2026).
    const extF = insertExtent(prms);
    const res = clipFinishBand(finishOffsetPath, {
      zLo: machiningRange ? machiningRange.zLoCut : -Infinity,
      // (Cik cak: dokončení až ke stěně, kam dojel spodek — ops/zigzagFloor.js)
      zHi: machiningRange ? floorFinishZHi(passes, machiningRange.zHi, allowanceZ + finishAllowance) : Infinity,
      // (X min pod osou: pod ní žádný materiál není — přesah se nepřičítá)
      xLo: machiningRangeX ? machiningRangeX.xLo + (machiningRangeX.xLo > 0 ? extF.down : 0) : -Infinity,
      // X max: nad ním je v zóně vzduch — jen rádius kulaté (pomocné X max
      // vyvrtávání = dno díry se nehýbe)
      xHi: machiningRangeX ? machiningRangeX.xHi + (getInsert(prms).noseLiftX || 0) : Infinity,
    });
    if (res.trimmed > 0 || res.dropped > 0) {
      finishOffsetPath = machiningRange ? floorFinishFace(res.path, passes, machiningRange.zHi, contourSegments, tipR, allowanceZ + finishAllowance) : res.path;
      foundErrors.push({
        type: 'warning',
        msg: `Rozsah obrábění (📐): dokončování ořezáno na zadaný úsek — ${res.trimmed} úsek(ů) zkráceno, ${res.dropped} vynecháno. Zbytek kontury dodělá operace pro sousední úsek.`,
      });
    }
  }

  // ── Z-limity (čelisti / koník): ořez drah aby nezasáhly do zóny ──
  // Pravidla: cut (G1) musí zůstat uvnitř [chuck, tail]:
  //   long:    zEnd >= chuck (nejet pod čelisti), zStart <= tail (nejet za koník)
  //   face:    pass.z musí být v [chuck, tail], jinak průchod vyhodíme
  //   finish:  finishOffsetPath se ořízne na lineární clip / drop arc
  // Pokud po ořezu nezbude smysluplný řez, segment se zahodí celý.
  // Clamping je aktivní jen když uživatel zobrazí čelisti/koník (fixtures
  // nebo both). 'off' a 'range' chuck/tail ignorují, takže lze přepínat
  // chování bez mazání čísel v parametrech.
  const chuckLim = (zLimits.chuckActive && typeof zLimits.chuck === 'number' && isFinite(zLimits.chuck)) ? zLimits.chuck : null;
  const tailLim  = (zLimits.tailActive  && typeof zLimits.tail  === 'number' && isFinite(zLimits.tail))  ? zLimits.tail  : null;
  if (chuckLim !== null || tailLim !== null) {
    const EPS = 0.05;
    let droppedCount = 0;
    let clampedCount = 0;
    const clamped = [];
    // MEZE PRO STŘED NOSU: do čelistí ani do koníku nesmí žádná část PLÁTKU
    // (uživatel 12. 10. 2026: „ať nehrozí, že ve skutečnosti do něčeho vjede
    // plátek"). Střed se proto drží o přesah obrysu (insertExtent) před nimi —
    // u kulaté R 10 o 10 mm; dřív končil přesně na mezi a nos jel o R dál.
    const extL = insertExtent(prms);
    const cLo = chuckLim !== null ? chuckLim + extL.zNeg : null;
    const cHi = tailLim !== null ? tailLim - extL.zPos : null;
    // Pás [čelisti, koník] pro trasované nájezdy/dojezdy (Z i vrcholy oblouků).
    const bandLo = cLo ?? -Infinity, bandHi = cHi ?? Infinity;
    const inBand = (z) => z >= bandLo - 1e-6 && z <= bandHi + 1e-6;
    // Trasa (nájezd/dojezd po kontuře) uťatá tam, kde opustí pás; oblouk, který
    // ho opouští, se nebere celý.
    const trimToBand = (segs) => {
      const keep = [];
      for (const s of segs) {
        if (segZs(s).every(inBand)) { keep.push(s); continue; }
        if (s.type === 'line' && inBand(s.z1) && Math.abs(s.z2 - s.z1) > 1e-9) {
          const zc = s.z2 < bandLo ? bandLo : bandHi;
          const t = (zc - s.z1) / (s.z2 - s.z1);
          if (t > 1e-6) keep.push({ ...s, x2: s.x1 + (s.x2 - s.x1) * t, z2: zc });
        }
        break;
      }
      return keep;
    };
    const segZs = (s) => {
      if (s.type !== 'arc' || !Number.isFinite(s.cz)) return [s.z1, s.z2];
      let a0 = s.startAngle, a1 = s.endAngle;
      if (s.dir === 'G2' && a1 > a0) a1 -= 2 * Math.PI;
      if (s.dir === 'G3' && a1 < a0) a1 += 2 * Math.PI;
      const zs = [s.z1, s.z2];
      for (let k = Math.ceil(Math.min(a0, a1) / Math.PI); k * Math.PI <= Math.max(a0, a1); k++) zs.push(s.cz + Math.cos(k * Math.PI) * s.r);
      return zs;
    };
    for (const pass of passes) {
      if (pass.type === 'long') {
        let zS = pass.zStart, zE = pass.zEnd;
        const origZS = zS, origZE = zE;
        // TĚLO CELÉ ZA MEZÍ, nebo NÁJEZD PO KONTUŘE mimo pás → vynechat. Dřív
        // se takový průchod „zkrátil" naruby (zStart < zEnd) a nájezd po kontuře
        // jel čelistmi (díl uživatele 12. 10. 2026, čelisti Z10: kapsa po
        // kontuře `G1 X30.200 Z-4.225` → `X28 Z-6.425` a zpět `G1 Z10`).
        if ((cLo !== null && Math.max(zS, zE) < cLo - EPS)
          || (cHi !== null && Math.min(zS, zE) > cHi + EPS)
          || (pass.contourLeadIn && !pass.contourLeadIn.every(sg => segZs(sg).every(inBand)))) {
          droppedCount++;
          continue;
        }
        if (cLo !== null && zE < cLo) zE = cLo;
        if (cHi !== null && zS > cHi) zS = cHi;
        if (pass.ramp) {
          // Zanořovací průchod (sledování kontury + rampa) nelze zkrátit
          // zprava — limit by rozbil návaznost na konturu. Pokud limity
          // stahují zStart, nebo vršek sledování kontury/rampy leží za
          // tailLim, celý vynech.
          const leadInTopZ = (pass.contourLeadIn && pass.contourLeadIn.length > 0) ? pass.contourLeadIn[0].z1 : pass.ramp.z0;
          if (zS !== origZS || (cHi !== null && leadInTopZ > cHi)) { droppedCount++; continue; }
          // Floor může mít nulovou šířku (čistá rampa bez floor-u) — to
          // je v pořádku, zahodit jen pokud limit ořezal zEnd až za
          // začátek rampy (zS).
          if (zS - zE < -EPS) { droppedCount++; continue; }
          zE = Math.min(zE, zS);
        } else if (zS - zE < EPS) {
          // Dokončovací průchod kapsy (pocketClean) i jiné „lead-only" pasy
          // mají nulovou šířku zStart→zEnd — jejich řez je v contourLeadIn/Out
          // (sledování offsetu kolem kapsy). Nezahazovat kvůli nulové šířce,
          // jinak zmizí dobrání schodků v kapse (leady sledují konturu uvnitř
          // dílu, tj. v mezích čelistí/koníku). Bez leadů = opravdu prázdný.
          if (!pass.contourLeadIn && !pass.contourLeadOut) { droppedCount++; continue; }
        }
        if (zS !== origZS || zE !== origZE) clampedCount++;
        const out = { ...pass, zStart: zS, zEnd: zE };
        // DOJEZD „bez schodků" jede po kontuře dál než tělo průchodu — a ořez
        // výš zkracoval jen tělo. Dojezd tak projel čelistmi (díl uživatele
        // 12. 10. 2026, čelisti Z10: `G1 Z-4.955` po válci, 69 mm² za čelistmi).
        // Utne se tam, kde opustí pás; po zkrácení konce těla k němu nevede.
        if (pass.contourLeadOut) {
          const keep = zE === origZE ? trimToBand(pass.contourLeadOut) : [];
          if (keep.length !== pass.contourLeadOut.length || zE !== origZE) {
            if (keep.length > 0) out.contourLeadOut = keep; else delete out.contourLeadOut;
            clampedCount++;
          }
        }
        clamped.push(out);
      } else if (pass.type === 'face') {
        if (cLo !== null && pass.z < cLo - 1e-6) { droppedCount++; continue; }
        if (cHi !== null && pass.z > cHi + 1e-6) { droppedCount++; continue; }
        // Čelní dojezd „bez schodků" jede k obrobené straně — u koníku přímo
        // k němu. Utne se na mezi jako u podélného.
        if (pass.contourLeadOut) {
          const keep = trimToBand(pass.contourLeadOut);
          if (keep.length !== pass.contourLeadOut.length || (keep.length && keep[keep.length - 1] !== pass.contourLeadOut[keep.length - 1])) {
            const out = { ...pass };
            if (keep.length > 0) out.contourLeadOut = keep; else delete out.contourLeadOut;
            clamped.push(out);
            clampedCount++;
            continue;
          }
        }
        clamped.push(pass);
      } else {
        clamped.push(pass);
      }
    }
    passes.length = 0;
    for (const p of clamped) passes.push(p);

    // Ořez finishOffsetPath na dovolený PÁS [chuck, tail] — týž ořez jako
    // u rozsahu obrábění (clipFinishBand výš). Tady byla vada, kterou opravuje
    // právě přechod na pásový ořez:
    //
    // Dřív se na PRVNÍM ořezaném segmentu zvedl příznak „pastLimit" a všechno
    // za ním se zahodilo, ať byl na vině kterýkoli z limitů. To dává smysl jen
    // pro limit na KONCI jízdy: dokončování jede od velkého Z k malému, takže
    // ČELISTI (levý konec) potká naposled — a ty se ořezávaly správně. KONÍK
    // (pravý konec) ale dráha potká hned na začátku, takže se zahodila CELÁ.
    // Změřeno na part-15 (dokončování Z −1,3…235,0):
    //   koník Z200        → 0 úseků  (správně 5, zkrácené na Z ≤ 200)
    //   čelisti Z100      → 5 úseků, Z 125,5…235,0  ✓
    //   čelisti 100 + koník 200 → 0 úseků
    // Uživatel přitom dostal jen obecné „dokončování ořezáno", takže zmizení
    // celé operace vypadalo jako normální ořez.
    //
    // Pásový ořez pojem „za hranicí" vůbec nezná — ptá se jen „uvnitř, nebo
    // venku?" — takže na pořadí limitů ani na směru jízdy nezáleží. Navíc
    // oblouk na hranici TRIMUJE místo zahození (dřív padl celý, i když z něj
    // uvnitř zůstávala většina).
    const finLim = clipFinishBand(finishOffsetPath, {
      zLo: cLo !== null ? cLo : -Infinity,
      zHi: cHi !== null ? cHi : Infinity,
    });
    const finishClipped = finLim.trimmed;
    const finishDropped = finLim.dropped;
    if (finishClipped > 0 || finishDropped > 0) finishOffsetPath = finLim.path;
    if (droppedCount > 0 || clampedCount > 0 || finishDropped > 0 || finishClipped > 0) {
      const parts = [];
      if (clampedCount > 0) parts.push(`${clampedCount} hrubovacích zkráceno`);
      if (droppedCount > 0) parts.push(`${droppedCount} hrubovacích vynecháno`);
      if (finishClipped > 0) parts.push(`dokončování ořezáno`);
      if (finishDropped > 0) parts.push(`${finishDropped} dokončovacích segmentů vynecháno`);
      foundErrors.push({
        type: 'warning',
        msg: `Z-limity (čelisti/koník): ${parts.join(', ')}.`
      });
    }
  }

  // ── OSIŘELÝ KROK ZANOŘOVACÍHO ŘETĚZU ───────────────────────────────────
  // Krok `pocketReposition` slibuje emisi, že nástroj stojí na konci
  // předchozího kroku téhož řetězu; emise podle toho vydá přesun v aktuální
  // hloubce BEZ výjezdu nad konturu. Když předchůdce v poli není, udělá
  // `emitFeedToDepth` z toho přesunu jednu dlouhou rampu plným materiálem —
  // na dílu uživatele 21 mm hloubky a 269 mm² v jediné třísce při ap 2,5
  // (nález 17. 9. 2026: „tady mně to zanořuje naráz… taky chybí dodržení ap").
  //
  // POŘADÍ JE PODSTATNÉ: běží to AŽ TADY, nad HOTOVÝM polem. Uvnitř
  // `genLongPasses` je řetěz ještě celý a navázaný (změřeno — tam to hlásí
  // nula osiřelých); osiří ho až přeskupení, kterým pole prochází potom
  // (dělení na úseky, doběhy, přeplánování bez hrbů).
  // A MUSÍ TO BÝT MIMO BLOK Z-LIMITŮ. Když to běželo uvnitř, spustilo se jen
  // s aktivními čelistmi/koníkem — a `tests/cam-finish-limits` ukázal, co to
  // znamená: limity daleko MIMO díl pak měnily G-kód, ačkoli se ničeho
  // nedotýkají.
  {
    const nRelink = relinkOrphanChainSteps(passes, {
      step,
      plungeTan: Math.tan(getEffectivePlungeAngle(prms) * Math.PI / 180),
      surfaceXAtZ: (z) => {
        const loop = stockPlanLoop(prms, stockPathSegments);
        return loop ? topXOnLoop(loop, z) : null;
      },
      isParting: getInsert(prms).cutsFullWidth,
    });
    if (nRelink > 0) foundErrors.push({ type: 'warning',
      msg: `POZNÁMKA: ${nRelink} zanořovacích kroků nemělo na co navázat — vjíždějí samostatně, nejvýš o Hloubku záběru.` });
  }
  // Totéž pro zkrácený mezikrok sjezdu (`emitZEnd` → `emitChainFrom`): vazba
  // na souseda, kterou mohlo roztrhnout čištění pole — viz `unpairOrphanChainSplits`.
  unpairOrphanChainSplits(passes);

  // ── RAMPA VYČIŠTĚNÝM PROSTOREM ─────────────────────────────────────────
  // Kotva rampy sedí na povrchu polotovaru; u hlubší vrstvy je ale nad ní
  // dávno vyhrubováno, takže rampa jela desítky mm posuvem a neodebrala nic
  // (na dílu uživatele `N1670 … ; Rampa 45.0°`: 15 mm hloubky, 0,00 mm²).
  // Zkrátit na nejvýš jednu Hloubku záběru — jen tam, kde je nad rampou
  // opravdu vyčištěno (viz `capRampsThroughAir`).
  {
    const nCap = capRampsThroughAir(passes, {
      step, plungeTan: Math.tan(getEffectivePlungeAngle(prms) * Math.PI / 180),
    });
    if (nCap > 0) foundErrors.push({ type: 'warning',
      msg: `POZNÁMKA: ${nCap} ramp zkráceno — vedly vyhrubovaným prostorem.` });
  }

  // Sim path
  // Simulační dráha se vždy počítá z (ručně editovatelného) G-kódu —
  // viz [[feedback_flip-axis-gcode]] a tlačítko "🔄 Autorefresh drah",
  // které přepíše S.manualGCode čerstvě vygenerovaným kódem z kontury/parametrů.
  // Čas i délka ze skutečných rychlostí pohybu (rychloposuv z parametrů,
  // řezný posuv F × otáčky v daném průměru) — stejný výpočet pohání
  // přehrávání simulace v reálném čase, viz cam/feedRates.js.
  const { simPath, estimatedTimeSeconds, totalPathLength } = computeSimPath(S, prms);
  // Cykly stroje v ručně nahraném programu (W_OTVHO1(…)…) simulace neumí —
  // říct to, ať prázdné místo v dráze nevypadá jako chyba (3. 12. 2026).
  if (simPath.unsimulated && simPath.unsimulated.length) {
    const names = [...new Set(simPath.unsimulated.map(u => u.name))];
    foundErrors.push({ type: 'warning', msg: `Simulace: ${simPath.unsimulated.length} řádek/řádků s cyklem stroje se nesimuluje (${names.slice(0, 4).join(', ')}${names.length > 4 ? '…' : ''}) — dráha cyklu v náhledu chybí.` });
  }
  // Interpret Sinumeriku (R-parametry, podprogramy, skoky): co nešlo projet.
  for (const w of simPath.ncWarnings || []) {
    foundErrors.push({ type: 'warning', msg: `Simulace${w.line >= 0 ? ` (řádek ${w.line + 1})` : ''}: ${w.msg}` });
  }

  // Vrch polotovaru v X (pro bezpečné rapid přejezdy nad materiálem).
  let stockTopX = sRad;
  if (prms.stockMode === 'casting' && stockWorldPoints.length > 0) {
    stockTopX = -9999;
    stockWorldPoints.forEach(p => { if (p.xReal > stockTopX) stockTopX = p.xReal; });
  }

  // Upichnutí hlouběji, než čepel sahá (partOffReach.js).
  const reachWarn = partOffReachWarning(prms, stockTopX);
  if (reachWarn) foundErrors.push({ type: 'warning', msg: reachWarn });

  S.errors = mirZ ? unmirrorErrorZones(foundErrors) : foundErrors;   // zóny varování zpátky z zrcadla (ops/long/skipZones.js)
  // Vyvrtávání: program je díra (ops/bore.js) — varování vnějšího obrysu
  // (dokončení, tvar destičky, hrubování) by v panelu mátla (uživatel 7. 12.
  // 2026: „skryj je“). Hlášky díry jdou zvlášť přes genNotes („Vyvrtávání:“),
  // textové chyby (kolize kontury, rozbitá kontura) zůstávají.
  if (prms.boreActive) S.errors = S.errors.filter((e) => !(e && e.type === 'warning'));
  // profileModeActive = výpočet drah/hlídání běží po vyřešeném profilu (vždy).
  // profileViewActive = VYKRESLENÍ vyřešeného profilu (ztlumená originál kontura
  //   + zvýrazněný číslovaný profil) — ovládá tlačítko „Auto profil". Bez něj
  //   se ukáže normální kontura se všemi body, dráhy ale jedou po profilu.
  const profileViewActive = profileModeActive && (prms.autoProfile !== false);
  const calcOut = { worldPoints, stockWorldPoints, contourSegments, machinableContour, offsetPath, offsetPathNoGuide: roughingKey(S) === 'zigzag' ? offsetPathNoGuide : null, finishOffsetPath, finishRefPath, finishUnreachablePath, stockPathSegments, passes, simPath, retractDist, totalPathLength, estimatedTimeSeconds, interferenceSegments, flankSegments, interferenceGuides, sectionPlan, partSegments: rawContourForInterference, stockTopX, profileModeActive, profileViewActive, rawContourForProfile: profileViewActive ? rawContourForProfile : null,
    // Konec rozsahu Z (ruční 📐 i stěna nad X max, pravidlo 12) — emise
    // dokončování za něj nepustí plátek ani „Rovným průměrem" (finishEmit.js
    // `finRunOut`). null = rozsah neplatí.
    rangeEndZ: (machiningRange && machiningRange.zLoCut !== machiningRange.zLo) ? machiningRange.zLo : null };
  // Zpět do reálného světa (simPath se nezrcadlí — je z reálného G-kódu).
  return mirZ ? mirrorCalcZ(calcOut) : calcOut;
}

// ── G-Code Editor Content ────────────────────────────────────
// G-kód editor je vždy ručně editovatelný (viz "🔄 Autorefresh drah").
