// Headless full-pipeline runner pro CAM: naloaduje camSimulator.js s DOM-stuby,
// zachytí vnitřní S + calculate + generateAutoGCode přes injektovaný early-return
// a umožní pustit CELÝ pipeline (kontura → obrobitelná kontura → offsety →
// hrubovací/dokončovací dráhy → G-kód) nad libovolným .camprog objektem.
//
// Slouží jako REGRESNÍ základ: `runCamProg(prog)` vrátí { calc, gcode } z REÁLNÉHO
// kódu (ne z reimplementace), takže snapshot G-kódu chytí jakoukoli regresi
// v logice hrubování. Odvozeno z scripts/cam_gcode_repro.mjs (ten od 14. 10. 2026
// naopak jede přes tenhle helper).
import { appendFileSync, readFileSync, writeFileSync, unlinkSync, readdirSync, mkdirSync, renameSync, rmSync, existsSync } from 'fs';
import { createHash } from 'crypto';
import v8 from 'v8';
import { isDeepStrictEqual } from 'util';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { _defaultCamParams } from '../../js/calculators/cam/camDefaults.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..', '..');

// ── Fake DOM (Proxy vrací sebe pro cokoliv) ──
const noop = () => {};
function fakeEl() {
  const t = function () {};
  return new Proxy(t, {
    get(_t, k) {
      if (k === 'style') return new Proxy({}, { get: () => '', set: () => true });
      if (k === 'classList') return { add: noop, remove: noop, toggle: noop, contains: () => false };
      if (k === 'dataset') return {};
      if (k === Symbol.toPrimitive || k === 'toString') return () => '';
      if (k === 'querySelectorAll' || k === 'getElementsByClassName' || k === 'getElementsByTagName') return () => [];
      if (k === 'children' || k === 'childNodes') return [];
      if (k === 'appendChild' || k === 'append' || k === 'insertBefore' || k === 'removeChild' ||
          k === 'prepend' || k === 'cloneNode' || k === 'querySelector' || k === 'getElementById' ||
          k === 'closest' || k === 'getContext' || k === 'createElement') return () => fakeEl();
      if (k === 'getBoundingClientRect') return () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 });
      if (k === 'addEventListener' || k === 'removeEventListener' || k === 'setAttribute' ||
          k === 'removeAttribute' || k === 'remove' || k === 'focus' || k === 'blur' ||
          k === 'observe' || k === 'disconnect' || k === 'dispatchEvent' || k === 'scrollIntoView' ||
          k === 'setPointerCapture' || k === 'releasePointerCapture') return noop;
      if (k === 'contains') return () => false;
      if (k === 'getAttribute') return () => null;
      if (k === 'offsetWidth' || k === 'offsetHeight' || k === 'clientWidth' || k === 'clientHeight') return 100;
      if (k === 'innerHTML' || k === 'textContent' || k === 'value' || k === 'className' || k === 'id') return '';
      return fakeEl();
    },
    apply() { return fakeEl(); },
    set() { return true; },
  });
}

function installDomStubs() {
  if (globalThis.__CAM_DOM_STUBS__) return;
  const documentStub = new Proxy({}, {
    get(_t, k) {
      if (k === 'createElement' || k === 'createElementNS' || k === 'createTextNode' ||
          k === 'getElementById' || k === 'querySelector') return () => fakeEl();
      if (k === 'querySelectorAll' || k === 'getElementsByClassName' || k === 'getElementsByTagName') return () => [];
      if (k === 'addEventListener' || k === 'removeEventListener') return noop;
      if (k === 'body' || k === 'head' || k === 'documentElement') return fakeEl();
      return fakeEl();
    },
  });
  globalThis.document = documentStub;
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  globalThis.window = { addEventListener: noop, removeEventListener: noop, devicePixelRatio: 1,
    requestAnimationFrame: noop, cancelAnimationFrame: noop, matchMedia: () => ({ matches: false, addEventListener: noop }) };
  globalThis.localStorage = { getItem: () => null, setItem: noop, removeItem: noop };
  try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', clipboard: { writeText: async () => {} } }, configurable: true }); } catch { /* už existuje */ }
  globalThis.__CAM_DOM_STUBS__ = true;
}

let _captured = null;
async function loadCam() {
  if (_captured) return _captured;
  installDomStubs();
  globalThis.__CAM_CAPTURE__ = true;

  let src = readFileSync(join(root, 'js/calculators/camSimulator.js'), 'utf8');
  src = src.replace(/^import\s[^\n]*$/gm, '');
  const camMathUrl = pathToFileURL(join(root, 'js/calculators/cam/camMath.js')).href;
  const strategiesUrl = pathToFileURL(join(root, 'js/calculators/cam/roughingStrategies.js')).href;
  // POZOR: prelude musí zrcadlit reálné importy camSimulator.js z čistých
  // modulů (cam/*, geom/*, threadData) — jinak nové symboly v headless
  // běhu tiše chybí (ReferenceError až za běhu, try/catch je spolkne).
  const materialRemovalUrl = pathToFileURL(join(root, 'js/calculators/cam/materialRemoval.js')).href;
  const collisionValidatorUrl = pathToFileURL(join(root, 'js/calculators/cam/collisionValidator.js')).href;
  const toolEnvelopeUrl = pathToFileURL(join(root, 'js/calculators/cam/toolEnvelope.js')).href;
  const interferenceGuidesUrl = pathToFileURL(join(root, 'js/calculators/cam/interferenceGuides.js')).href;
  const geomCoreUrl = pathToFileURL(join(root, 'js/geom/geomCore.js')).href;
  const threadDataUrl = pathToFileURL(join(root, 'js/calculators/threadData.js')).href;
  const camDefaultsUrl = pathToFileURL(join(root, 'js/calculators/cam/camDefaults.js')).href;
  const threadHelpersUrl = pathToFileURL(join(root, 'js/calculators/cam/threadHelpers.js')).href;
  const gcodeParserUrl = pathToFileURL(join(root, 'js/calculators/cam/gcodeParser.js')).href;
  const feedRatesUrl = pathToFileURL(join(root, 'js/calculators/cam/feedRates.js')).href;
  const contourBuildUrl = pathToFileURL(join(root, 'js/calculators/cam/contourBuild.js')).href;
  const insertPreviewUrl = pathToFileURL(join(root, 'js/calculators/cam/insertPreview.js')).href;
  const camToolPickerUrl = pathToFileURL(join(root, 'js/calculators/cam/camToolPicker.js')).href;
  const calculatePipelineUrl = pathToFileURL(join(root, 'js/calculators/cam/calculatePipeline.js')).href;
  const gcodeEmitUrl = pathToFileURL(join(root, 'js/calculators/cam/gcodeEmit.js')).href;
  const gcodeSyncUrl = pathToFileURL(join(root, 'js/calculators/cam/gcodeSync.js')).href;
  const boreUrl = pathToFileURL(join(root, 'js/calculators/cam/ops/bore.js')).href;
  const boreContourUrl = pathToFileURL(join(root, 'js/calculators/cam/boreContour.js')).href;
  const borePreDrillUrl = pathToFileURL(join(root, 'js/calculators/cam/ops/borePreDrill.js')).href;
  const boreRealUrl = pathToFileURL(join(root, 'js/calculators/cam/boreRealCollision.js')).href;
  const startCheckUrl = pathToFileURL(join(root, 'js/calculators/cam/startCheck.js')).href;
  const boreFloorUrl = pathToFileURL(join(root, 'js/calculators/cam/ops/boreFloor.js')).href;
  const demoPartUrl = pathToFileURL(join(root, 'js/calculators/cam/sim/demoPart.js')).href;
  const pointIdsUrl = pathToFileURL(join(root, 'js/calculators/cam/sim/pointIds.js')).href;
  const prelude = `
import { getEffectivePlungeAngle, isAngleBetween, intersectVerticalLineSegment, intersectVerticalLineArc, samplePartingEnvelope, fitArcsToPolyline, stockClearances, stockOuterXAtZ, getNormal, vecAngle, normalizeAngle, getArcParams, intersectLineCircle, intersectHorizontalLineSegment, _locateOnContour, arcSteps, intersectLines, intersectLinesInfinite, intersectCircleCircle, segPairIntersections, getSegEnd, getSegStart, intersectHorizontalLineArc, intersectSegAtZ, findSegIntersection, setSegEnd, setSegStart, isOnSegBounds, isWithinSegStrict, segEndPoint, segStartPoint, syncArcEndpoints, reverseSeg, dropTinyArcs, pointOnSegInterior, TRIM_TOL, LOOP_INTERIOR_MIN } from ${JSON.stringify(camMathUrl)};
import { _defaultCamParams } from ${JSON.stringify(camDefaultsUrl)};
import { threadProfileDepth, computeThreadPassCuts, partOffGeom } from ${JSON.stringify(threadHelpersUrl)};
import { parseManualGCodeToPath, buildStockPointsFromCanvas, _parseGCodeRange, parseContourGCode, parseContourAndStockGCode } from ${JSON.stringify(gcodeParserUrl)};
import { advanceAlongPath, spindleRpmAt, moveRateMmMin, buildTimeProfile, elapsedAtProgress, fmtClock, fmtDuration } from ${JSON.stringify(feedRatesUrl)};
import { getToolClearanceRange, segInterferesWithTool, segmentHitsPath, mergePocketGuides, markDominatedGuides, bridgeBetweenContourPoints, bridgeFromContourToStock, buildMachinableContour, normalizeContourDirection, spliceBridgeSegments, resolveOuterProfile, removeContourSelfIntersections, trimAndRemoveLoops, extendOffsetStartToAxis, resolvePointsToAbsolute, foldContourToMachiningSide } from ${JSON.stringify(contourBuildUrl)};
import { drawInsertAndHolderPreview, getInsertAnchorPoints, holderRectProfile, drawHolderProfileLocal, holderBottomHandles, translateHolderProfile, holderProfileSegCount, holderShapeInfoHTML, chamferProfileCorner, _polarAngleFieldHTML, wireAngleCompass, wireAllAngleCompasses, _renderInsertShapeFieldsHTML } from ${JSON.stringify(insertPreviewUrl)};
import { CAM_TOOL_KEYS, _pickCamTool, getCamToolGeometry, applyCamToolGeometry, setActiveCamParams, setSavedCamTool, getSavedCamTool, DEFAULT_TOOL_MAGAZINE } from ${JSON.stringify(camToolPickerUrl)};
import { ROUGHING_STRATEGIES } from ${JSON.stringify(strategiesUrl)};
import { MaterialRemoval, buildStockLoopRaw, offsetStockLoop, toolFootprint } from ${JSON.stringify(materialRemovalUrl)};
import { validateToolpath } from ${JSON.stringify(collisionValidatorUrl)};
import { makeHolderClamp } from ${JSON.stringify(toolEnvelopeUrl)};
import { computeInterferenceGuides, camRayIntersection, guidePolyPoints, guideBridgePts, mkBridgeSegs } from ${JSON.stringify(interferenceGuidesUrl)};
import { StockModel, toolSweep, polyArea, polySimplify, polyOffset, polyDifference, polyUnion } from ${JSON.stringify(geomCoreUrl)};
import { boreGeom, boreMirrorSim, boreRemovedLoops, boreHoleLoop } from ${JSON.stringify(boreUrl)};
import { preDrillPlan, preDrillParams, preDrillSplitIndex, catalogDrillFor } from ${JSON.stringify(borePreDrillUrl)};
import { boreFloorSim, boreFloorSplitIndex } from ${JSON.stringify(boreFloorUrl)};
import { boreRealCollisions, partLoopOf } from ${JSON.stringify(boreRealUrl)};
import { startInMaterial } from ${JSON.stringify(startCheckUrl)};
import { boreChainFromState } from ${JSON.stringify(boreContourUrl)};
import { demoContour, demoStock, isDemoContour, DEMO_MODE } from ${JSON.stringify(demoPartUrl)};
import { newPointId, dedupePointIds } from ${JSON.stringify(pointIdsUrl)};
import { mCoarse, mFine, gThreads, trThreads, uncThreads, unfThreads, bswThreads, nptThreads, acmeThreads, bsptThreads } from ${JSON.stringify(threadDataUrl)};
import { computeCalculation, roughingKey as _roughingKey } from ${JSON.stringify(calculatePipelineUrl)};
import { generateAutoGCode as _generateAutoGCode, generateGCode as _generateGCode, convertGCodeControlSystem as _convertGCodeControlSystem } from ${JSON.stringify(gcodeEmitUrl)};
import { pathInputsKey as _pathInputsKey, markGCodeGenerated as _markGCodeGenerated, markGCodeEdited as _markGCodeEdited, gcodeStale as _gcodeStale, decideChange } from ${JSON.stringify(gcodeSyncUrl)};
const state = { flipX: false, flipZ: false };
const makeOverlay = () => globalThis.document.body;
const openCamEditor = () => {}, pushUndo = () => {}, showToast = () => {};
const renderAll = () => {}, autoCenterView = () => {}, calculateAllIntersections = () => {}, updateObjectList = () => {}, persistSettings = () => {};
const bulgeToArc = () => {}, showToolLibraryDialog = () => {}, openInsertCalc = () => {};
const camConfirm = () => {}, camCloseConfirm = () => {}, camOffsetDialog = () => {}, camAddMoveDialog = () => {};
const injectCSS = () => {};
`;
  const anchor = "const STORAGE_KEY = 'skica-cam-simulator';";
  if (!src.includes(anchor)) throw new Error('camHeadless: anchor pro capture nenalezen v camSimulator.js');
  src = src.replace(anchor,
    "if (globalThis.__CAM_CAPTURE__) { globalThis.__CAM_RESULT__ = { S, calculate, generateAutoGCode }; return; }\n  " + anchor);

  // Temp modul do OS temp dir (ne do repa) — prelude nahrazuje relativní
  // importy absolutními file:// URL, takže na umístění nezáleží; přerušený běh
  // pak nezanechá smetí ve scripts/.
  const tmpPath = join(tmpdir(), `_cam_headless_${process.pid}_${Date.now()}.mjs`);
  writeFileSync(tmpPath, prelude + src);
  try {
    const H = await import(pathToFileURL(tmpPath).href);
    H.openCamSimulator();
  } finally {
    try { unlinkSync(tmpPath); } catch { /* nevadí */ }
  }
  _captured = globalThis.__CAM_RESULT__;
  if (!_captured) throw new Error('camHeadless: capture selhal (__CAM_RESULT__ prázdné)');
  return _captured;
}

/**
 * Spustí CELÝ CAM pipeline nad .camprog objektem (parsed JSON).
 * Vrací { calc, gcode } z reálného calculate()/generateAutoGCode().
 */
let _limits0 = null;   // výchozí rozsahy singletonu S (před prvním během)
async function runCamProgFresh(prog) {
  const { S, calculate, generateAutoGCode } = await loadCam();
  // reset relevantního stavu (S je singleton napříč voláními)
  S.manualGCode = '';
  // RESET NA VÝCHOZÍ, TEPRVE POTOM FIXTURE. `S` je singleton sdílený napříč
  // voláními, takže bez resetu fixture ZDĚDÍ každý klíč, který sama neuvádí,
  // od té předchozí — a protože se soubory berou abecedně, závisel výsledek
  // na pořadí. Konkrétně: `part-19-face-tilted-insert` nastaví nakreslený
  // `holderProfile` a `part-2/4/6/8` ho pak zdědily, ačkoli v `.camprog`
  // žádný držák nemají. Aplikace se takhle nikdy nechová (tam je vždy plná
  // sada), takže testy měřily stav, který uživatel nemá jak vyrobit.
  // Dřív se takhle bodově izoloval jen `booleanRoughing`; tohle je totéž
  // pravidlo pro VŠECHNY klíče.
  // Klíče, které ve výchozích ani ve fixture nejsou (liveOps, toolInternal,
  // holderAutoComplete…), dřív PŘEŽILY z předchozího .camprog – výsledek pak
  // závisel na pořadí (odhalila to kontrola mezipaměti 2. 12. 2026). Proto
  // nejdřív vyprázdnit, pak výchozí + fixture.
  for (const k of Object.keys(S.params)) delete S.params[k];
  Object.assign(S.params, _defaultCamParams(), prog.params);
  // Izolace experimentálních příznaků, které některé testy přepínají: fixtures
  // je v params nemají, takže by v singletonu S prosákla hodnota z předchozího
  // .camprog v témž workeru (booleanRoughing → jiná hrubovací cesta → falešný
  // snapshot drift). Vynutit defaultní false, pokud prog vlastní hodnotu neurčí.
  S.params.booleanRoughing = !!prog.params.booleanRoughing;
  S.contourPoints = prog.contourPoints;
  S.stockPoints = prog.stockPoints;
  // Díra nakreslená jako samostatný řetěz (sekce DIRA přenosu, cam/boreContour.js).
  S.borePoints = Array.isArray(prog.borePoints) ? prog.borePoints : [];
  S.flipX = !!prog.flipX;
  S.flipZ = !!prog.flipZ;
  S.guideLines = Array.isArray(prog.guideLines) ? prog.guideLines : [];
  // Zásobník nástrojů (výměna dokončovacího nástroje) — reset na každé volání,
  // ať singleton S neprosakuje magazín mezi testy.
  S.toolMagazine = Array.isArray(prog.toolMagazine) ? prog.toolMagazine : [];
  // Rozsahy taky od výchozího stavu (stejné pravidlo jako u params): ✂ Po
  // úsecích nastaví v Ú1 `valleyFloor` a Ú3 ho přes Object.assign zdědil —
  // vrstvy pod dnem údolí se zahodily a Ú3 byl prázdný. Aplikace rozsahy
  // úseku nahrazuje celé (camSimulator.js `sectionStepLimits`).
  if (!_limits0) _limits0 = { z: JSON.parse(JSON.stringify(S.zLimits)), x: JSON.parse(JSON.stringify(S.xLimits)) };
  S.zLimits = { ...JSON.parse(JSON.stringify(_limits0.z)), ...(prog.zLimits || {}) };
  S.xLimits = { ...JSON.parse(JSON.stringify(_limits0.x)), ...(prog.xLimits || {}) };
  const calc = calculate();
  // Hlášení pro ⚠ panel NEJSOU na `calc` — computeCalculation je ukládá do
  // `S.errors` (a druhý průchod níž je přepíše). Kdo je chce z generujícího
  // průchodu, musí si je vyzvednout TADY. Testy je dřív hledaly jako
  // `calc.foundErrors`, což je vlastnost, která nikdy neexistovala → kontrola
  // hard errors v obou regresních sadách byla roky prázdná.
  const errors = (S.errors || []).slice();
  const gc = generateAutoGCode(calc);
  const gcode = Array.isArray(gc) ? gc.map(l => l.text).join('\n') : String(gc);
  // Druhý průchod jako v aplikaci (Autorefresh): vygenerovaný kód →
  // manualGCode → calculate() z něj postaví simPath (dráhu simulace).
  // calcSim.simPath je potřeba pro validátor kolizí — calc.simPath z
  // prvního průchodu je prázdný (manualGCode byl při něm prázdný).
  S.manualGCode = gcode;
  const calcSim = calculate();
  const errorsSim = (S.errors || []).slice();
  S.manualGCode = '';
  // PARAMETRY, SE KTERÝMI SE OPRAVDU GENEROVALO. Fixture nemusí uvádět
  // všechny klíče — `Object.assign(S.params, prog.params)` výš je slévá do
  // sdíleného `S`, takže chybějící doplní VÝCHOZÍ hodnoty (držák 20 × 200 mm,
  // vůle, …). Kdo pak dráhy kontroluje, musí použít tuhle sadu, ne
  // `prog.params`: s neúplnou sadou vidí jiný nástroj, než jakým se řezalo.
  // Konkrétně `holderProfileLoop` vrátí bez `holderWidth`/`holderLength`
  // rovnou `null` a kontrola držáku pak tiše nedělá NIC — 9 z 24 fixtures
  // takhle jelo bez hlídání držáku (nález 25. 8. 2026).
  // Kopie, ne odkaz: `S` je singleton a další volání `runCamProg` ho přepíše.
  const params = { ...S.params };
  return { calc, calcSim, gcode, errors, errorsSim, params, S };
}

// ── Mezipaměť výsledků pipeline (2. 12. 2026) ─────────────────────────────
// 50 testových souborů prohání stejných 32 fixtures celou pipeline nezávisle
// na sobě (~1600 výpočtů po ~2 s, 95 % času `npm test`). Výpočet je
// deterministický a výsledek i stav `S` projde v8.serialize beze ztráty
// (ověřeno: isDeepStrictEqual s prototypy), takže stačí spočítat každý vstup
// JEDNOU za stav kódu a ostatní soubory ho načtou z disku (~2 ms).
//   klíč   = hash(prog) v adresáři hash(obsah js/** + tohoto helperu),
//            tj. po jakékoli změně kódu se všechno počítá znovu;
//   uloží se výsledek i všechny klíče `S` v JEDNOM grafu (zachová vazby);
//   CAM_CACHE=0        → mezipaměť vypnutá (vždy čerstvý výpočet),
//   CAM_CACHE_VERIFY=1 → při zásahu spočítá i čerstvě a při rozdílu vyhodí
//                        chybu (odhalí test závislý na skrytém stavu).
const CACHE_ON = process.env.CAM_CACHE !== '0';
const CACHE_VERIFY = process.env.CAM_CACHE_VERIFY === '1';
let _cacheDir = null;
/** Globální přepínače, které kód v js/ čte (globalThis.__DISABLE_HOLDER_CLAMP__…) – sbírá hashTree. */
const _codeFlags = new Set();

function hashTree(dir, h) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const f = join(dir, e.name);
    if (e.isDirectory()) hashTree(f, h);
    else if (e.name.endsWith('.js') || e.name.endsWith('.mjs')) {
      const buf = readFileSync(f);
      h.update(f.slice(root.length)); h.update(buf);
      for (const m of buf.toString('utf8').matchAll(/globalThis\.(__[A-Z0-9_]+__)/g)) _codeFlags.add(m[1]);
    }
  }
}

function cacheDir() {
  if (_cacheDir) return _cacheDir;
  const h = createHash('sha1');
  // Celé js/ VČETNĚ js/lib a kořenový lib/ (clipper2.min.js importuje
  // js/geom/geomCore.js) – dřív se lib/ vynechávalo a po aktualizaci knihovny
  // by testy dostaly staré výsledky z mezipaměti.
  hashTree(join(root, 'js'), h);
  hashTree(join(root, 'lib'), h);
  h.update(readFileSync(fileURLToPath(import.meta.url)));
  // Hlavička G-kódu nese dnešní datum („; Datum: 6. 12. 2026") – výsledek ze
  // včerejška se od čerstvého liší a testy porovnávající dva programy
  // (cam-finish-feed, cam-stock-zero-dimension) pak po půlnoci padaly.
  h.update(new Date().toLocaleDateString('cs-CZ'));
  const base = join(tmpdir(), 'skica-cam-cache');
  const code = h.digest('hex').slice(0, 16);
  _cacheDir = join(base, code);
  mkdirSync(_cacheDir, { recursive: true });
  // starší stavy kódu pryč (jiný hash = jiný kód; nikdo je už nenačte)
  try {
    for (const d of readdirSync(base)) if (d !== code) rmSync(join(base, d), { recursive: true, force: true });
  } catch { /* souběžný běh – nevadí */ }
  return _cacheDir;
}

// Neenumerovatelné vlastnosti (`calc._xz` karuselu po X – xzSwap.js) v8.serialize
// vynechá; kontrola pravidel z nich čte prohozený výpočet. Ukládají se zvlášť.
const HIDDEN_ON = ['calc', 'calcSim'];
function hiddenOf(result) {
  const out = {};
  for (const name of HIDDEN_ON) {
    const o = result[name];
    if (!o || typeof o !== 'object') continue;
    for (const k of Object.getOwnPropertyNames(o)) {
      if (!Object.prototype.propertyIsEnumerable.call(o, k)) (out[name] ||= {})[k] = o[k];
    }
  }
  return out;
}
function restoreHidden(result, hidden) {
  for (const [name, props] of Object.entries(hidden || {})) {
    for (const [k, v] of Object.entries(props)) {
      if (result[name]) Object.defineProperty(result[name], k, { value: v, enumerable: false, writable: true, configurable: true });
    }
  }
}

/** Cesta k prvnímu rozdílu dvou grafů (pro hlášku ověřování). */
function firstDiff(a, b, p = '', depth = 0) {
  if (depth > 60 || Object.is(a, b)) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return `${p || '(kořen)'}: čerstvě ${JSON.stringify(a)?.slice(0, 60)} × mezipaměť ${JSON.stringify(b)?.slice(0, 60)}`;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = firstDiff(a[k], b[k], p + '.' + k, depth + 1);
    if (d) return d;
  }
  return null;
}

// Klíč = sha1 kanonického textu vstupu.
//  – NE v8.serialize: stejné číslo zapíše jednou jako int32, jindy jako double
//    (podle vnitřního stavu V8) → stejný vstup, jiný klíč, mezipaměť se netrefí.
//  – NE prostý JSON: z Infinity/NaN udělá null a undefined vynechá → dva různé
//    vstupy (rozsahy s ±Infinity) by sdílely výsledek. Proto značky \u0000….
//  – id z Date.now() (body polotovaru z machinedFor/autoStock, díly z opParts…)
//    jsou při každém běhu jiná → v klíči se nahradí pořadím podle velikosti
//    (zachová rovnost i uspořádání id); výsledek je kopíruje, takže se při zásahu
//    přemapují zpět na id volajícího (remapIds). Hlídá CAM_CACHE_VERIFY.
const TS_ID_MIN = 1e12; // ms od 1970 ≈ rok 2001; běžná čísla dílu jsou menší
function keyOf(prog) {
  const map = new Map();
  const num = (x) => (Number.isFinite(x) ? (Object.is(x, -0) ? '\u0000-0' : x) : '\u0000' + String(x));
  const walk = (v) => {
    if (v === undefined) return '\u0000undef';
    if (typeof v === 'number') return num(v);
    if (typeof v === 'bigint') return '\u0000n' + v;
    if (typeof v === 'function' || typeof v === 'symbol') throw new Error('neklíčovatelný vstup');
    if (Array.isArray(v)) return Array.from(v, walk); // díry → undef
    if (!v || typeof v !== 'object') return v;
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) {
      // Map/Set/typované pole… – vzácné; JSON by je slil v {}
      return ['\u0000' + (v.constructor?.name || '?'), Buffer.from(v8.serialize(v)).toString('base64')];
    }
    const o = {};
    for (const k of Object.keys(v)) {
      const x = v[k];
      if (k === 'id' && typeof x === 'number' && x >= TS_ID_MIN) {
        map.set(x, true);
        o[k] = x; // nahradí se níž pořadím
      } else o[k] = walk(x);
    }
    return o;
  };
  const tree = walk(prog);
  const ids = [...map.keys()].sort((a, b) => a - b);
  const rank = new Map(ids.map((v, i) => [v, '\u0000#' + i]));
  const key = JSON.stringify(tree, function (k, v) { return k === 'id' && rank.has(v) ? rank.get(v) : v; });
  return { key, ids };
}

/** Id v uloženém výsledku (výpočet je kopíruje z prog) → id aktuálního volajícího. */
function remapIds(roots, from, to) {
  if (!from?.length || from.length !== to.length) return;
  const m = new Map();
  from.forEach((v, i) => { if (v !== to[i]) m.set(v, to[i]); });
  if (!m.size) return;
  const seen = new WeakSet();
  const walk = (o) => {
    if (!o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    if (ArrayBuffer.isView(o)) return;
    for (const k of Object.getOwnPropertyNames(o)) {
      const v = o[k];
      if (typeof v === 'number') { if (m.has(v)) o[k] = m.get(v); }
      else walk(v);
    }
  };
  roots.forEach(walk);
}

// CAM_CACHE_STATS=soubor → řádek na volání: druh (hit/miss/flag/off), testový soubor, ms.
const STATS = process.env.CAM_CACHE_STATS;
export async function runCamProg(prog) {
  const t0 = Date.now();
  const [kind, r] = await runCamProgCached(prog);
  if (STATS) {
    const m = (new Error().stack || '').match(/tests\/[^\s:)]*\.test\.[mc]?[jt]s/);
    appendFileSync(STATS, `${kind}\t${m ? m[0] : '?'}\t${Date.now() - t0}\n`);
  }
  return r;
}
/** @returns {Promise<[string, object]>} [druh pro statistiku, výsledek] */
async function runCamProgCached(prog) {
  if (!CACHE_ON) return ['off', await runCamProgFresh(prog)];
  const { S } = await loadCam();
  if (!_limits0) _limits0 = { z: JSON.parse(JSON.stringify(S.zLimits)), x: JSON.parse(JSON.stringify(S.xLimits)) };
  // Globální přepínače kódu (globalThis.__DISABLE_HOLDER_CLAMP__, __DEPTH__,
  // ladicí výpisy…) mění výpočet, ale v klíči nejsou → s kterýmkoli z nich
  // čerstvý výpočet a nic se neukládá.
  // Jen přepínače, které kód opravdu čte (sbírá hashTree) – vlastní příznaky
  // helperu (__CAM_DOM_STUBS__, __CAM_CAPTURE__…) mezipaměť obcházet nesmí.
  cacheDir();
  if ([..._codeFlags].some((k) => globalThis[k])) {
    return ['flag', await runCamProgFresh(prog)];
  }
  // Klíč: viz keyOf.
  let key, ids;
  try { const k = keyOf(prog); ids = k.ids; key = createHash('sha1').update(k.key).digest('hex'); } catch { return ['nokey', await runCamProgFresh(prog)]; }
  const file = join(cacheDir(), key + '.bin');
  if (existsSync(file)) {
    let snap = null;
    try { snap = v8.deserialize(readFileSync(file)); } catch { snap = null; }
    if (snap) {
      remapIds([snap.result, snap.hidden, snap.S], snap.ids, ids);
      if (CACHE_VERIFY) {
        const fresh = await runCamProgFresh(v8.deserialize(v8.serialize(prog)));
        const { S: _s, ...freshRes } = fresh;
        const freshRt = v8.deserialize(v8.serialize({ result: freshRes, hidden: hiddenOf(freshRes) }));
        const cached = { result: snap.result, hidden: snap.hidden || {} };
        if (!isDeepStrictEqual(freshRt, cached)) {
          throw new Error('camHeadless: výsledek z mezipaměti se liší od čerstvého výpočtu – ' + firstDiff(freshRt, cached));
        }
      }
      for (const k of Object.keys(snap.S)) S[k] = snap.S[k];
      restoreHidden(snap.result, snap.hidden);
      return ['hit', { ...snap.result, S }];
    }
  }
  const r = await runCamProgFresh(prog);
  try {
    const { S: _s, ...result } = r;
    const buf = v8.serialize({ result, hidden: hiddenOf(result), S: { ...S }, ids });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, buf);
    try { renameSync(tmp, file); } catch { try { unlinkSync(tmp); } catch { /* nevadí */ } }
  } catch { /* neuložitelné – jen se nebude sdílet */ }
  return ['miss', r];
}

/** Načte .camprog ze souboru a spustí pipeline. */
export async function runCamProgFile(path) {
  return runCamProg(JSON.parse(readFileSync(path, 'utf8')));
}
