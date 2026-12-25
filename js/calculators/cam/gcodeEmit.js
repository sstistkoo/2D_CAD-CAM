// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – emise G-kódu (auto-generace + převod řídicího systému)  ║
// ╚══════════════════════════════════════════════════════════════╝
// Vytaženo z camSimulator.js (Fáze B). generateAutoGCode(S, calc) je bývalé
// generateAutoGCode(calc); ctrlCmt/buildControl*/renumber/convert jsou sdílené
// pomocníky hlavičky/závěru a převodu mezi systémy. V camSimulator.js zůstávají
// tenké wrappery pod původními jmény.
// POZOR: ctrlCmt MUSÍ zůstat function declaration (ne const) — headless test
// harness ho zachytává přes hoisting (viz tests/helpers/camHeadless.mjs).

import { makeCopyLiftModel } from './copyLiftModel.js';
import { StockModel, polyArea, polyDifference, polyOffset, polySimplify, toolSweep } from '../../geom/geomCore.js';
import { getEffectivePlungeAngle, intersectVerticalLineArc, intersectVerticalLineSegment, isAngleBetween, quantizeUp, rapidFeedGap, stockClearances, topXOnLoop, topXOnLoopFn } from './camMath.js';
import { holderWorldLoop } from './collisionValidator.js';
import { segmentHitsPath } from './contourBuild.js';
import { buildStockLoopRaw, insertExtent, offsetStockLoop, toolFootprint, toolFootprintSlim, toolFootprintVisual } from './materialRemoval.js';
import { getInsert } from './inserts/index.js'; import { partingBodyOffsets } from './partingSide.js';
import { ROUGHING_STRATEGIES } from './roughingStrategies.js';
import { roughingKey, mirrorsWorldZ, computeCalculation } from './calculatePipeline.js';
import { mergeCollinearMoves } from './gcodeCollapse.js'; import { tuneFeeds, createFeedTrack } from './feedTuning.js';
import { swapsXZ, emitSwapped } from './xzSwap.js';
import { ctrlCmt, buildControlHeaderLines, buildControlTailLines,
  controlArcFormatter, renumberGCodeLines, convertGCodeControlSystem, fanucizeLines } from './controlDialect.js';
import { emitThread } from './ops/thread.js';
import { emitPartOff } from './ops/partOff.js';
import { emitGrooveInner } from './ops/grooveInner.js';
import { emitGrooveFace } from './ops/grooveFace.js';
import { emitDrill } from './ops/drill.js';
import { emitBore } from './ops/bore.js';
import { emitBorePreDrilled } from './ops/borePreDrill.js';
import { boreFloorBody } from './ops/boreFloor.js';
import { emitRoughing } from './ops/roughEmit.js';
import { emitFinish } from './ops/finishEmit.js'; import { activeToolNumber } from './toolCall.js';
import { makeFaceTransitGuard, rapidFloorX } from './faceTransitGuard.js'; import { lowestClearLift } from './rapidLift.js';

export function generateGCode(S, calc) {
  return S.manualGCode.split('\n').map((line, idx) => ({ text: line, simIdx: idx }));
}

// Dialekt (hlavička/závěr/převod, Fanuc tečky) — cam/controlDialect.js. Reexport:
// camSimulator.js i headless harness berou `convertGCodeControlSystem` odsud.
export { ctrlCmt, buildControlHeaderLines, buildControlTailLines,
  controlArcFormatter, renumberGCodeLines, convertGCodeControlSystem };

// ── Auto G-Code Generator (z aktuální kontury/parametrů) ─────
// Volá se jen z tlačítka "🔄 Autorefresh drah" — výsledek přepíše
// S.manualGCode (a tedy i editor a simulační dráhu).
export function generateAutoGCode(S, calc) { return fanucizeLines(S.params, generateAutoGCodeRaw(S, calc), S.flipX !== S.flipZ); }
function generateAutoGCodeRaw(S, calc) {
  if (swapsXZ(S)) return emitSwapped(S, calc, generateAutoGCode, computeCalculation, ctrlCmt(S.params.controlSystem));   // karusel po X (xzSwap.js)
  const prms = S.params;
  // Hlášení, na která se přijde až při EMISI (znají pořadí obrábění a
  // zbytkový polotovar, což calculate() ještě neví). S.errors sem psát
  // nelze — následný přepočet (fullUpdate → calculate) ho přepíše od nuly;
  // fullUpdate proto tenhle seznam po přepočtu do ⚠ panelu připojí.
  S.genNotes = [];
  // ── VYVRTÁVÁNÍ Z PLNÉHO ── vrtání vrtákem + vyvrtávání tyčí v jednom
  // programu (ops/borePreDrill.js); hlavičky a výměnu nástroje dělá slučování
  // částí programu, proto hned na začátku.
  // Jen dokončení v díře (Hot. + ◎ Vnitřní) předvrtání nevrtá — díra je vyhrubovaná.
  if (prms.boreActive && prms.borePreDrill && !prms.finishOnly) {
    const merged = emitBorePreDrilled({ S, calc, generateAutoGCode });
    if (merged) return merged;
  }
  const lines = [], feedTrack = createFeedTrack();   // ladění posuvu (cam/feedTuning.js)
  const add = (text, simIdx = null) => lines.push(feedTrack.mark({ text, simIdx }));
  const cmt = ctrlCmt(prms.controlSystem);
  const addCmt = (text) => add(cmt(text), null);
  let blockNum = 10;
  const N = () => { const s = `N${blockNum} `; blockNum += 10; return s; };
  const addN = (text, simIdx = null) => add(`${N()}${text}`, simIdx);
  const note = (cmd, text) => ` ${cmd}${cmt(text)}`;
  let arcR = controlArcFormatter(prms.controlSystem);
  // Při otočení svislé osy X (X+ dolů) je program psán pro nástroj zespodu –
  // smysl rotace se obrací, takže G02↔G03 ve výstupu prohazujeme.
  // Totéž platí pro flipZ; G2/G3 se prohazují při lichém počtu překlopení (XOR).
  const flipArc = (code) => {
    if (S.flipX === S.flipZ) return code;
    const c = String(code).trim().toUpperCase();
    if (c === 'G2' || c === 'G02') return code.includes('02') ? 'G03' : 'G3';
    if (c === 'G3' || c === 'G03') return code.includes('03') ? 'G02' : 'G2';
    return code;
  };

  buildControlHeaderLines(prms.controlSystem, prms, S.flipX, S.flipZ, { name: prms.toolName, num: activeToolNumber(S) }).forEach(line => {   // T = slot zásobníku (toolCall.js)
    if (line.startsWith(';') || line.startsWith('(')) add(line, null);
    else addN(line, null);
  });

  let simCounter = 0;
  addN(`G0 X${prms.safeX} Z${prms.safeZ}${note('', 'Rychloposuv')}`, 0);
  const rDist = calc.retractDist || 2.0;
  // Úhel odskoku (°): X-složka je vždy rDist, Z-složka = rDist/tan(úhel).
  // 45° = klasická diagonála (Z = rDist), 90° = svisle jen v X (Z = 0).
  const rAngDeg = Math.max(5, Math.min(90, parseFloat(prms.retractAngle) || 45));
  // zaokrouhlení na 1e-9 → tan(45°)=0.999…99 nerozhodí výstup (Z1.901 vs 1.902)
  const rDistZ = rAngDeg >= 89.95 ? 0 : Math.round(rDist / Math.tan(rAngDeg * Math.PI / 180) * 1e9) / 1e9;

  // ── ZÁVITOVÁNÍ (záložka Závit) ── samostatná operace, viz ops/thread.js.
  if (prms.threadActive)
    return emitThread({ S, calc, prms, lines, addCmt, addN, note, arcR, flipArc });

  // ── UPICHNUTÍ (part-off) ── samostatná operace, viz ops/partOff.js.
  const partOffActive = prms.partOffZ != null && isFinite(parseFloat(prms.partOffZ));
  // Upich + ⊚ Čelní = čelní zápich (pravidlo 19, ops/grooveFace.js).
  if (partOffActive && prms.partOffFace)
    return emitGrooveFace({ S, calc, prms, lines, addCmt, addN, note });
  // Upich + ◎ Vnitřní = zápich v díře (pravidlo 13, ops/grooveInner.js).
  if (partOffActive && prms.partOffInner)
    return emitGrooveInner({ S, calc, prms, lines, addCmt, addN, note });
  if (partOffActive)
    return emitPartOff({ S, calc, prms, lines, addCmt, addN, note, arcR, flipArc });

  // ── VRTÁNÍ (záložka Vrtání) ── samostatná operace, viz ops/drill.js.
  if (prms.drillActive)
    return emitDrill({ S, calc, prms, lines, addCmt, addN, note, arcR, flipArc });

  // ── VYVRTÁVÁNÍ (záložka Vyvrtávání) ── pravidlo 13: zrcadlo vnějšího
  // hrubování v X, viz ops/bore.js. Výpočet i tahle emise se mu předávají,
  // ať modul neimportuje emitor zpátky (žádný cyklus importů).
  if (prms.boreActive)
    return emitBore({ S, prms, lines, addCmt, addN, note, computeCalculation, generateAutoGCode, boreFloorBody });

  if (!prms.finishOnly)
    addCmt(`--- HRUBOVANI (${(ROUGHING_STRATEGIES[roughingKey(S)] || ROUGHING_STRATEGIES.longitudinal).label}) ---`);
  // Vůle nad polotovarem po osách + úhel nájezdové rampy (ladí s calculate()).
  const { x: rapidClrGc, z: rapidClrZGc } = stockClearances(prms);
  // Zastavení rychloposuvu: vůle se měří od HRANY nástroje — nos špičky
  // (rádius R) předbíhá střed, takže střed staví o R dál. Jinak by při
  // vůli < R nos při příjezdu „na vůli“ už škrtal o polotovar.
  const tipRGc = parseFloat(prms.toolRadius) || 0;
  const rapidStopX = rapidClrGc + tipRGc;
  const rapidStopZ = rapidClrZGc + tipRGc;
  // ODSTUP, ve kterém rychloposuv nad plánovací (offsetovou) čarou končí.
  // `rapidStopX` = Vůle + R znamená, že spodek nosu dosedne PŘESNĚ na tu čaru —
  // příjezd tedy končil V ní, ačkoli odlitek až u ní reálně být může (nález
  // uživatele 20. 8. 2026). Zbytek se dojede pracovním posuvem.
  const feedGapGc = rapidFeedGap(prms);
  // Hloubka záběru (ap) = rozteč vrstev — zvednutí „o úroveň výš" (viz
  // přesun v kapse níž) se měří v jejích krocích.
  const stepGc = Math.max(0.1, parseFloat(prms.depthOfCut) || 1);
  const entryAngleDegGc = getEffectivePlungeAngle(prms);
  const entryRadGc = entryAngleDegGc * Math.PI / 180;
  // Helper: ořezat Z na aktivní čelisti/koník limity (G-kód generace).
  // Mez platí pro OBRYS DESTIČKY, ne pro programovaný bod (insertExtent;
  // tady v SKUTEČNÉM světě, zleva zrcadlený): střed nosu zůstane o přesah
  // plátku před čelistmi i koníkem (uživatel 12. 10. 2026).
  const gcExt = insertExtent(prms);
  const gcChuckZ = (S.zLimits.chuckActive && typeof S.zLimits.chuck === 'number' && isFinite(S.zLimits.chuck)) ? S.zLimits.chuck + gcExt.zNeg : null;
  const gcTailZ  = (S.zLimits.tailActive  && typeof S.zLimits.tail  === 'number' && isFinite(S.zLimits.tail))  ? S.zLimits.tail - gcExt.zPos : null;
  const clipZGc = (z) => {
    let v = z;
    if (gcTailZ  !== null && v > gcTailZ)  v = gcTailZ;
    if (gcChuckZ !== null && v < gcChuckZ) v = gcChuckZ;
    return v;
  };
  // Mez pro ODSKOK čelního průchodu (`pass.retractCapZ`, viz genFacePasses).
  // Vrstva na kraji pásu 📐 odskakuje 45° k obrobené straně, jenže tam v téhle
  // operaci nikdo neobrábí — materiál stojí v plné výšce a diagonála do něj
  // zajede. Mez smí nastavit jen strategie: ta jediná ví, jestli rozsah
  // marchovací mřížku vůbec ořízl. Bez meze (mřížka celá) se nic nemění.
  const clipFaceRetractZ = (z, pass) => {
    const cap = pass.retractCapZ;
    if (typeof cap !== 'number' || !isFinite(cap)) return z;
    return pass.faceLeft ? Math.max(z, cap) : Math.min(z, cap);
  };

  // ── Bezpečné rychloposuvy ──
  // Sledujeme reálnou polohu nástroje (X = rádius) a každý přejezd G0
  // testujeme proti offsetové kontuře (hrubovací i dokončovací offset).
  // Pokud by přímý přejezd konturu protnul, nejdřív se vyjede v X nad
  // polotovar/konturu, přejede v Z a teprve pak sjede na cíl.
  const rapidBlockers = [...(calc.offsetPath || []), ...(calc.finishOffsetPath || []), ...(calc.finishUnreachablePath || [])].filter(s => !s.isDegenerate);
  let rapidTopX = calc.stockTopX || 0;
  rapidBlockers.forEach(s => {
    if (s.type === 'line') rapidTopX = Math.max(rapidTopX, s.p1.x, s.p2.x);
    else rapidTopX = Math.max(rapidTopX, s.cx + s.r);
  });
  // ── Fáze 4: dynamický zbytkový polotovar pro rychloposuvy ────────
  // Statické blockery (offsety) nevidí POŘADÍ obrábění: přejezd nad
  // místem, které se obrobí až později, vede skrz stojící materiál.
  // Model polotovaru se proto během emise průběžně „obrábí" (noteCutPass
  // po každém průchodu) a přímé rychloposuvy se testují stopou destičky
  // proti aktuálnímu zbytku — při kontaktu se jede nahoru přes polotovar
  // (stejný vzor jako u statických blockerů).
  let rapidStock = null;
  // Týž dynamický model, ale nad PLÁNOVACÍ (vůlí-posunutou) siluetou. Podle
  // něj se rozhoduje, jestli rychloposuv smí jít přímo — přídavek X/Z (polo.)
  // je v zadání právě proto, že odlitek MŮŽE být až u té čáry, takže přejezd
  // POD ní je na nadměrném kusu náraz (uživatel 20. 8. 2026: „udělej to, ať to
  // vyjede nad tu offsetovou čaru“). Syrový `rapidStock` zůstává pro všechno
  // ostatní — strop zdvihu, hloubka třísky u dokončování, EXIT-SPLIT — aby se
  // ty (na zbytek citlivé) věci nezměnily.
  let rapidStockPlan = null;
  let rapidFoot = null;
  let rapidFootSlim = null;
  let rapidStockCuts = 0;
  let stockLoop0Ref = null;   // syrová silueta odlitku — jen FALLBACK pro planLoopRef()
  let stockLoop0OffsetRef = null;   // silueta posunutá o Vůli X/Z (tečkovaná hranice v náhledu)
  try {
    const stockLoop0 = buildStockLoopRaw(prms, calc.stockPathSegments);
    if (stockLoop0) {
      stockLoop0Ref = stockLoop0;
      rapidStock = new StockModel([stockLoop0]);
      // PLNÝM obrysem se odebírá (noteCutPass), ZÚŽENÝM se testuje dotyk
      // (rapidHitsStock) — viz dělba u toolFootprintSlim v materialRemoval.js.
      rapidFoot = toolFootprint(prms);
      rapidFootSlim = toolFootprintSlim(prms);
      // Plánovací (vůlí-posunutá) silueta — sdílená implementace, viz
      // offsetStockLoop v materialRemoval.js.
      stockLoop0OffsetRef = offsetStockLoop(stockLoop0, prms);
      if (stockLoop0OffsetRef) rapidStockPlan = new StockModel([stockLoop0OffsetRef]);
    }
  } catch (err) {
    console.warn('CAM: dynamický model polotovaru pro rychloposuvy selhal:', err);
    rapidStock = null;
  }
  const rapidHitsStock = (x1, z1, x2, z2) => {
    if (!rapidStock) return false;
    try {
      const sweep = toolSweep(rapidFootSlim, [{ x: x1, z: z1 }, { x: x2, z: z2 }]);
      return Math.abs(polyArea(rapidStock.collide(sweep))) > 0.5;
    } catch { return true; }   // chyba výpočtu = bráno jako kolize (bezpečná strana)
  };
  // Totéž proti PLÁNOVACÍMU (vůlí-posunutému) zbytku. Používá se JEN
  // u čelního přejezdu v Z — tam uživatel viděl držák pod offsetovou čarou
  // (20. 8. 2026). Ostatní rozhodnutí (EXIT-SPLIT, výjezd posuvem, strop
  // zdvihu) zůstávají na syrovém zbytku: jsou na něj citlivé a přepnutí
  // všeho najednou přepsalo všech 24 fixtures.
  // Kolik by tah po bodech `pts` ubral ze ZBYTKU (plný obrys nástroje) [mm²];
  // null = model není. Čte ho jen čelní dojezd s klíčem `faceLayerNoseLead`.
  const rapidCutArea = (pts) => {
    if (!rapidStock || !rapidFoot) return null;
    try { return Math.abs(polyArea(rapidStock.collide(toolSweep(rapidFoot, pts)))); } catch { return null; }
  };
  const lift = makeCopyLiftModel(roughingKey(S) === 'copy', prms, stockLoop0Ref, (...a) => rapidHitsStock(...a), (z) => residualTopXAtZ(z), mirrorsWorldZ(S));
  const rapidHitsPlan = (x1, z1, x2, z2) => {
    if (!rapidStockPlan) return false;
    try {
      const sweep = toolSweep(rapidFootSlim, [{ x: x1, z: z1 }, { x: x2, z: z2 }]);
      return Math.abs(polyArea(rapidStockPlan.collide(sweep))) > 0.5;
    } catch { return true; }   // chyba výpočtu = bráno jako kolize (bezpečná strana)
  };
  // ── Dva modely „kde je materiál" a jejich dělba (ÚKLID 8. 8. 2026) ──────
  // 1) PLÁNOVACÍ (pesimistický) obrys = vůlí-posunutá silueta `planLoopRef`.
  //    Přídavek X/Z (polotovar) je v zadání právě proto, že odlitek MŮŽE být
  //    větší — materiál až k té čáře tedy reálně existovat může a dráhy se
  //    musí plánovat proti ní. Syrový obrys se pro plánování IGNORUJE
  //    (dřív se rozhodovalo o vzduchu proti němu, ale vyjíždělo se na
  //    offsetovou čáru → neshoda prahů, kterou musely látat pojistky).
  //    Při nulových přídavcích obě čáry splývají → degenerovaný případ beze změny.
  // 2) DYNAMICKÝ ZBYTEK `rapidStock` — co už je odebráno (pořadí obrábění).
  // Syrový obrys zůstává jen tam, kde se ptáme „narazil jsem FYZICKY?"
  // (validateToolpath) nebo „co je vidět" (MaterialRemoval) — tedy mimo tento
  // soubor. `stockLoop0Ref` proto slouží už jen jako fallback, když offset
  // (Clipper) selže.
  //
  // Z-souřadnice, kde smyčka protíná hloubku `x` (přechody vzduch↔materiál na
  // této hloubce), v otevřeném intervalu (zLo, zHi).
  const crossZOnLoop = (loop, x, zLo, zHi) => {
    if (!loop) return [];
    const zs = new Set();
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const a = loop[i], b = loop[(i + 1) % n];
      if ((a.x <= x && b.x > x) || (b.x <= x && a.x > x)) {
        const z = a.z + (b.z - a.z) * ((x - a.x) / (b.x - a.x));
        if (z > zLo + 1e-4 && z < zHi - 1e-4) zs.add(+z.toFixed(4));
      }
    }
    return [...zs];
  };
  // Horní hrana ZBYTKOVÉHO polotovaru — povrch, který nástroj při radiálním
  // sjezdu (klesající X) potká první. Mění se řezáním (pořadí obrábění).
  // Slouží k zastavení rychloposuvu na povrchu, když nájezdová vůle je
  // „vzduch" jen vůči kontuře, ne vůči plnému obalu odlitku (descendTo).
  const residualTopXAtZ = (z) => {
    if (!rapidStock) return null;
    let top = null;
    for (const loop of rapidStock.loops) {
      const t = topXOnLoop(loop, z);
      if (t !== null && (top === null || t > top)) top = t;
    }
    return top;
  };
  // Totéž nad PLÁNOVACÍM (vůlí-posunutým) zbytkem. Strop zdvihu se musí počítat
  // z něj: `travelBlocked` testuje i plánovací model, takže lokální strop
  // spočtený jen ze SYROVÉHO zbytku zůstal pod ním a přejezd padal až na
  // globální bezpečné X (nález uživatele 20. 8. 2026: „N5680 G0 X30.523 —
  // vyjíždí někde do bezpečné polohy v X, i když by to mělo brát normálně
  // nad polotovarem").
  const planResidualTopXAtZ = (z) => {
    if (!rapidStockPlan) return null;
    let top = null;
    for (const loop of rapidStockPlan.loops) {
      const t = topXOnLoop(loop, z);
      if (t !== null && (top === null || t > top)) top = t;
    }
    return top;
  };
  // Kde musí SJEZD zastavit rychloposuv. Dvě meze, bere se vyšší:
  //   syrový zbytek + Vůle + R   (dosavadní pravidlo)
  //   plánovací zbytek + R + gap  (odstup od offsetové čáry — exaktní i na šikmé
  //                                stěně, kde je čára v X výš než povrch + Vůle)
  let partingSideZDir = 0, _insRS;   // směr řezu průchodu hrubování pro tělo upichováku (setPartingSide z roughEmit), 0 = souměrně
  const rapidStopXAt = (z) => {
    const raw = residualTopXAtZ(z);
    let need = null;
    if (raw !== null) need = raw + rapidStopX;
    // CELÁ ŠÍŘKA NOSU, ne jen jeho osa (24. 9. 2026). Nos R zasahuje ±R
    // v Z; vedle na svahu polotovaru leží plánovací obrys výš než pod osou.
    // U polygonu (R < 1) je to jedno, u kulaté R 10 rychloposuv dolů těsně
    // vedle svahu najel 0,6 mm² do offsetové čáry (`part-22-round-r10`,
    // `G0 X27.580` na Z 94,3 — vjezd vrstvy u stěny kontury).
    const R = Math.max(tipRGc, 0);
    const n = Math.max(0, Math.ceil(R / 0.5 - 1e-9));
    for (let k = -n; k <= n; k++) {
      const dz = n > 0 ? R * k / n : 0;
      const pa = planResidualTopXAtZ(z + dz - 1e-4), pb = planResidualTopXAtZ(z + dz + 1e-4), plan = Math.abs(k) === n ? planResidualTopXAtZ(z + dz) : pa === null ? pb : pb === null ? pa : Math.max(pa, pb);   // vzorek na svislé stěně zbytku → vyšší strana (roh, zrcadlo u2 R6 čelně: 52,53 × 53,11); na kraji nosu jen dotyk bokem (lathe-zigzag-wall-steps)
      if (plan === null) continue;
      const cand = quantizeUp(plan + Math.sqrt(Math.max(R * R - dz * dz, 0)) + feedGapGc);
      if (need === null || cand > need) need = cand;
    }
    // TĚLO UPICHOVÁKU: rovné dno plátku je `bodyZ` široké, ne jen nos R — jen na straně
    // plátku (cam/partingSide.js). part-17: `G0 X17.381` u svahu polotovaru, 2,5 mm².
    for (const d of partingBodyOffsets(_insRS ??= getInsert(prms), partingSideZDir)) {
      const plan = planResidualTopXAtZ(z + d);
      if (plan === null) continue;
      const cand = quantizeUp(plan + feedGapGc);
      if (need === null || cand > need) need = cand;
    }
    return need;
  };
  // Vyšší z obou stropů — tak vysoko musí přejezd, aby prošel proti obojmu.
  const travelTopXAtZ = (z) => {
    const hi = (fn) => { const p = fn(z - 1e-4), q = fn(z + 1e-4); return p === null ? q : q === null ? p : Math.max(p, q); }, a = hi(residualTopXAtZ), b = hi(planResidualTopXAtZ);   // vzorek na svislé stěně → vyšší strana (posun −379, čelně u3 R3: 39,523 × 39,420)
    if (a === null) return b;
    if (b === null) return a;
    return Math.max(a, b);
  };
  // Plánovací obrys: vůlí-posunutá silueta („tečkovaná" čára z náhledu).
  const planLoopRef = () => stockLoop0OffsetRef || stockLoop0Ref;
  // Povrch plánovacího obrysu na axiální z. Na rozdíl od residualTopXAtZ se
  // řezáním NEMĚNÍ, takže označuje jen TRVALÝ vzduch (drážky, nižší místa
  // siluety), ne už obrobené oblasti. Slouží k rozsekání řezu na
  // rapid(vzduch)/posuv(materiál) i k dojezdům na hranu materiálu.
  // Smyčka je od sestavení výš neměnná → předpočtený dotaz (viz topXOnLoopFn).
  const planTopXAtZ = topXOnLoopFn(planLoopRef());
  // Přechody vzduch↔materiál na hloubce x podle plánovacího obrysu.
  const planCrossZ = (x, zLo, zHi) => crossZOnLoop(planLoopRef(), x, zLo, zHi);
  // Konec řezu do vzduchu: kam až dojet POSUVEM, než se odskočí. Cíl je
  // VŮLÍ-POSUNUTÁ silueta (tečkovaná čára v náhledu) — tam podle náhledu končí
  // materiál včetně přídavku, tam má dráha vyjet. Dřívější „zEnd − Vůle Z"
  // měřilo přídavek jen podél OSY Z, takže na šikmé/obloukové hraně polotovaru
  // (posun je KOLMO k hranici) dojezd systematicky nedosáhl na čáru — reálný
  // nález na díle uživatele: na oblouku R18 chybělo 0,6 mm, dráha viditelně
  // stála před tečkovanou čarou.
  // Vrací null, když silueta hloubku x pod zFrom v rozumném okně neprotne
  // (hranice skoro rovnoběžná s osou Z → „výjezd v Z" nedává smysl) —
  // volající pak zůstane u odsazení podél osy.
  // `zDir` = směr řezu (−1 zprava doleva = standard, +1 zleva doprava
  // = druhá strana); hledá se první hrana VE SMĚRU jízdy za zFrom.
  const offsetExitZ = (x, zFrom, zDir = -1) => {
    if (!stockLoop0OffsetRef) return null;
    // Okno hledání: přídavek je KOLMÁ vzdálenost, podél Z ho hrana natáhne
    // 1/sin(sklon). Strop 4× přídavek pokryje hrany až ~15° od osy Z.
    const zWin = zFrom + zDir * 4 * Math.max(rapidClrGc, rapidClrZGc);
    // Vlastní průchod smyčkou (ne crossZOnLoop): tady se hledá NEJBLIŽŠÍ hrana
    // ve směru jízdy a porovnává se na 1e-6 — zaokrouhlení crossZOnLoop na
    // 0,1 µm by u hrany ležící přesně na zFrom rozhodlo jinak.
    let best = null;
    const n = stockLoop0OffsetRef.length;
    for (let i = 0; i < n; i++) {
      const a = stockLoop0OffsetRef[i], b = stockLoop0OffsetRef[(i + 1) % n];
      if ((a.x <= x && b.x > x) || (b.x <= x && a.x > x)) {
        const z = a.z + (b.z - a.z) * ((x - a.x) / (b.x - a.x));
        if (zDir * (z - zFrom) > 1e-6 && zDir * (zWin - z) > 0
          && (best === null || zDir * (z - best) < 0)) best = z;
      }
    }
    return best;
  };
  // Ořez „bez schodků" dojezdu na HRANU MATERIÁLU: sledování kontury nemá kudy
  // pokračovat tam, kde nad nástrojem už polotovar není. Úseky celé ve vzduchu
  // se zahodí, ten, na kterém materiál končí, se zkrátí (u úseček přesně
  // interpolací, oblouk se nechá celý — leží těsně u dílu a krátí se stejně
  // jako dřív až navazujícím dojezdem na offsetovou čáru). Bez toho jel dojezd
  // po kontuře desítky mm prázdnem až na konec okna (reálný nález na díle
  // uživatele — za S17 dvě dráhy pokračovaly ve vzduchu).
  //
  // „Hrana materiálu" = PLÁNOVACÍ obrys (vůlí-posunutá silueta, tečkovaná čára
  // z náhledu), ne holá kůra odlitku: vůle je PŘÍDAVEK, který se má taky
  // obrobit, a všechny ostatní výjezdy (offsetExitZ, airSplitAxial,
  // findRampOutTarget) končí právě na ní. Se syrovou siluetou končil dojezd
  // o vůli dřív a proti sousedním drahám viditelně nedotažený (reálný nález
  // na díle uživatele).
  // Klíč plátku `leadOutTrimNoseCircle` (kulatá): materiál se hledá pod celou
  // KRUŽNICÍ nosu, ne jen ve sloupci pod středem — nos R 10 bere bokem
  // polotovar až R od středu. Zahlazení schodku na stěně (nos jede svisle
  // podél ní) se jinak ořízlo celé: pod středem ležel nízký polotovar, bok
  // nosu přitom bral vysoký za čelem (díl uživatele 30. 9. 2026 (10),
  // `N3500 G1 Z194.499` bez dojezdu nahoru).
  const insLeadOut = getInsert(prms);
  const trimLeadOutToStock = (segs, tipR) => {
    if (!segs || segs.length === 0 || !planLoopRef()) return segs;
    const circle = insLeadOut.leadOutTrimNoseCircle && tipR > 0;
    const solid = (x, z) => {
      if (circle) {
        for (let zc = z - tipR; zc <= z + tipR + 1e-9; zc += 0.1) {
          const t = planTopXAtZ(zc);
          const dz = zc - z;
          if (t !== null && x - Math.sqrt(Math.max(tipR * tipR - dz * dz, 0)) <= t + 1e-4) return true;
        }
        return false;
      }
      const ct = planTopXAtZ(z);
      return ct !== null && (x - tipR) <= ct + 1e-4;
    };
    const out = [];
    for (const seg of segs) {
      const endSolid = solid(seg.x2, seg.z2);
      if (endSolid) { out.push(seg); continue; }
      // Konec je ve vzduchu: začíná úsek v materiálu? Pak ho zkrátit.
      if (!solid(seg.x1, seg.z1)) break;            // celý ve vzduchu — sem už dojezd nepatří
      if (seg.type !== 'line') { out.push(seg); break; }
      let lo = 0, hi = 1;                            // lo = v materiálu, hi = ve vzduchu
      for (let i = 0; i < 24; i++) {
        const t = (lo + hi) / 2;
        if (solid(seg.x1 + (seg.x2 - seg.x1) * t, seg.z1 + (seg.z2 - seg.z1) * t)) lo = t; else hi = t;
      }
      if (lo > 1e-3) out.push({ ...seg, x2: seg.x1 + (seg.x2 - seg.x1) * lo, z2: seg.z1 + (seg.z2 - seg.z1) * lo });
      break;
    }
    return out;
  };
  // Rozsekání AXIÁLNÍHO řezu (konstantní hloubka x) na rapid(vzduch)/posuv
  // (materiál) podle PLÁNOVACÍHO OBRYSU. `x` = programovaná hloubka (práh je
  // dosah STOPY nástroje, tj. x − rádius nosu — nos sahá o R hlouběji, takže
  // řeže i když je střed kousek nad povrchem), `dir` = směr jízdy v Z. Vrací
  // `[{ kind:'G0'|'G1', z }]` — vždy aspoň jeden prvek (celý úsek jedním
  // druhem pohybu), takže bez drážek vyjde přesně původní jediný `G1`.
  // Rychloposuvem se bere jen VÝRAZNÝ vzduch ≥ 0,5 mm — drobné crossingy
  // z tesselovaných oblouků siluety se neřežou na kousíčky.
  const airSplitAxial = (x, zFrom, zTo, dir, leadingAsIs = false) => {
    const xReach = x - tipRGc;
    const zLo = Math.min(zFrom, zTo), zHi = Math.max(zFrom, zTo);
    const cross = planCrossZ(xReach, zLo, zHi).filter(z => z > zLo + 1e-6 && z < zHi - 1e-6);
    let pts = [zFrom, ...cross, zTo].sort((p, q) => dir * (p - q));
    pts = pts.filter((z, i) => i === 0 || Math.abs(z - pts[i - 1]) > 1e-3);
    const segs = [];
    for (let i = 1; i < pts.length; i++) {
      const ct = planTopXAtZ((pts[i - 1] + pts[i]) / 2);
      const air = !(ct !== null && xReach <= ct + 1e-4) && Math.abs(pts[i] - pts[i - 1]) >= 0.5;
      const kind = air ? 'G0' : 'G1';
      if (segs.length && segs[segs.length - 1].kind === kind) segs[segs.length - 1].z = pts[i];
      else segs.push({ kind, z: pts[i] });
    }
    // Přechod řez→vzduch je VÝJEZD Z MATERIÁLU — a ten podle konvence celého
    // emitoru končí až na VŮLÍ-POSUNUTÉ siluetě („tečkovaná" čára z náhledu),
    // ne na holé kůře odlitku (stejně jako konec průchodu přes offsetExitZ
    // níž). Bez toho by posuv končil o Vůli dřív a mezi ním a tečkovanou
    // čarou by zůstal proužek (hlídá tests/cam-leadout-step).
    // Prodloužení smí dojet AŽ NA konec navazujícího vzduchu (>=, ne >):
    // když průchod končí přesně na offsetové čáře (doběh dorampování ořezaný
    // na konec souvislého materiálu), je poslední vzduch přesně ten kousek
    // mezi kůrou a tečkovanou čarou — s ostrou nerovností by se prodloužení
    // zahodilo a řez by skončil o vůli dřív.
    for (let i = 0; i + 1 < segs.length; i++) {
      if (segs[i].kind !== 'G1' || segs[i + 1].kind !== 'G0') continue;
      const zOff = offsetExitZ(x, segs[i].z, dir);
      if (zOff !== null && dir * (zOff - segs[i].z) > 1e-6 && dir * (segs[i + 1].z - zOff) >= -1e-6) segs[i].z = zOff;
    }
    // Prodloužení mohlo navazující vzduch smrsknout na nulu — takový úsek
    // není pohyb, jen řádek navíc.
    const out = segs.filter((s, i) => Math.abs(s.z - (i === 0 ? zFrom : segs[i - 1].z)) > 1e-6);
    return insAirSplit.airSplitFullNose && tipRGc > 0 ? noseAirOnly(out, x, zFrom, dir, leadingAsIs) : out;
  };
  // ── VZDUCH CELÝM NOSEM, NE JEN JEHO SPODKEM (klíč plátku `airSplitFullNose`)
  // `airSplitAxial` posuzuje vzduch bodem pod středem (x − R). Kulatý nos
  // R 10 ale sahá ±R i v Z — přední částí oblouku narazí na stěnu polotovaru
  // dřív než spodkem. Nález uživatele 28. 9. 2026 (úsek 2, zleva):
  // `G0 X40.656 Z195.228` vjel rychloposuvem 0,7 mm² do kůry u stěny Z 205
  // (validátor). Rychloposuv proto zůstane jen tam, kde je volná CELÁ
  // kružnice nosu proti plánovacímu obrysu (týž vzorec jako `rapidStopXAt`);
  // zbytek jede posuvem, krátký vzduch (< 0,5 mm) taky.
  // `leadingAsIs`: VEDOUCÍ vzduch těla průchodu se nemění — podle něj emise
  // hledá hranu materiálu a nájezd od ní odstupuje o Vůli Z + R, rádius tedy
  // už započítává (jinak by nájezd začínal o další R dřív).
  // Jen PŘEDNÍ půlka nosu (ve směru jízdy): zadní leží v materiálu, který
  // průchod právě uřízl — plánovací obrys o tom neví, a konec řezu by se
  // jinak protáhl o R posuvem vzduchem.
  const insAirSplit = getInsert(prms);
  // Je PŘEDNÍ půlka kružnice nosu (ve směru jízdy `dir`) se středem (x, z)
  // volná proti plánovacímu obrysu? `gap` > 0 = volná i s odstupem `gap`
  // (kružnice o poloměru R + gap) — odstup se tak měří VZDÁLENOSTÍ od
  // materiálu, ne posunem v Z: materiál šikmo dole před nosem byl po
  // „o Vůli Z zpět" jen 0,36 mm od kružnice (29. 9. 2026, `G0 Z95.286`).
  // S odstupem se počítá jen materiál, na který nástroj NAJEDE (nad spodkem
  // nosu) — dno pod vrstvou (plánovací čára údolí 0,04 mm pod spodkem nosu)
  // by jinak zakázalo rychloposuv po celé délce. `floorX` = nejnižší spodek
  // nosu na pohybu (rampa sjíždí — materiál pod okamžitým spodkem nosu, ale
  // nad koncovým, na ni najede; klín u hrbu, díl (6) úsek 2, 29. 9. 2026).
  const noseFrontClear = (x, z, dir, gap = 0, floorX = null) => {
    const R = tipRGc + Math.max(gap, 0), n = Math.max(1, Math.ceil(R / 0.25 - 1e-9));
    const sgn = dir < 0 ? -1 : 1;
    const bottom = Number.isFinite(floorX) ? Math.min(floorX, x - tipRGc) : x - tipRGc;
    for (let k = 0; k <= n; k++) {
      const dz = sgn * R * k / n, top = planTopXAtZ(z + dz);
      if (top === null || (gap > 0 && top <= bottom + 1e-4)) continue;
      if (x - Math.sqrt(Math.max(R * R - dz * dz, 0)) <= top + 1e-4) return false;
    }
    return true;
  };
  const noseAirOnly = (segs, x, zFrom, dir, leadingAsIs) => {
    const clear = (z) => noseFrontClear(x, z, dir);
    const res = [];
    const push = (kind, z, from) => {
      const last = res[res.length - 1];
      if (last && last.kind === kind) last.z = z; else res.push({ kind, z, from });
    };
    let z0 = zFrom;
    for (const [si, s] of segs.entries()) {
      if (si === 0 && leadingAsIs && s.kind === 'G0') { res.push({ kind: 'G0', z: s.z, from: z0, keep: true }); z0 = s.z; continue; }
      if (s.kind !== 'G0') { push('G1', s.z, z0); z0 = s.z; continue; }
      const m = Math.max(1, Math.ceil(Math.abs(s.z - z0) / 0.1 - 1e-9));
      for (let i = 1; i <= m; i++) {
        const za = z0 + (s.z - z0) * (i - 1) / m, zb = z0 + (s.z - z0) * i / m;
        push(clear((za + zb) / 2) && clear(zb) ? 'G0' : 'G1', zb, za);
      }
      z0 = s.z;
    }
    // ODSTUP PŘED MATERIÁLEM (klíč plátku `approachFromNoseContact`, kulatá):
    // rychloposuv uvnitř řezu končil přesně tam, kde se kružnice nosu dotkne
    // offsetové čáry — nájezd na začátku vrstvy přitom jede posuvem od Vůle Z
    // před ní. Nález uživatele 29. 9. 2026: `G0 Z97.849 / G1 Z107.050`
    // *„rychloposuv se zastavuje těsně před polotovarem"*. Konec rychloposuvu
    // před materiálem se proto zkrátí tak, aby kružnice nosu zůstala Vůli Z
    // od plánovacího obrysu (měřeno vzdáleností, jako nájezd).
    if (insAirSplit.approachFromNoseContact && rapidClrZGc > 0) {
      for (let i = 0; i + 1 < res.length; i++) {
        const r = res[i];
        if (r.kind !== 'G0' || r.keep || res[i + 1].kind !== 'G1') continue;
        const len = r.z - r.from, m = Math.max(1, Math.ceil(Math.abs(len) / 0.05 - 1e-9));
        let zNew = r.from;
        for (let k = m; k >= 0; k--) {
          const z = r.from + len * k / m;
          if (noseFrontClear(x, z, dir, rapidClrZGc)) { zNew = z; break; }
        }
        if (Math.abs(zNew - r.from) < 1e-6) { r.kind = 'G1'; continue; }
        r.z = zNew;
        res[i + 1].from = zNew;
      }
    }
    // Krátký vzduch mezi posuvy není rychloposuv (týž práh jako výš).
    const fin = [];
    for (const r of res) {
      const kind = r.kind === 'G0' && !r.keep && Math.abs(r.z - r.from) < 0.5 ? 'G1' : r.kind;
      const last = fin[fin.length - 1];
      if (last && last.kind === kind) last.z = r.z; else fin.push({ kind, z: r.z });
    }
    return fin;
  };
  const noteCutPts = (pts) => {
    if (!rapidStock || pts.length < 2) return;
    try {
      const cut = toolSweep(rapidFoot, pts);
      rapidStock.cut(cut); lift.cut(pts);   // + model výjezdu ≈ Kopírovací (copyLiftModel.js)
      // Plánovací model se ubírá TÍMŽ ŘEZEM — jinak by zůstal stát celý
      // a po prvních průchodech by zablokoval každý přejezd.
      if (rapidStockPlan) rapidStockPlan.cut(toolSweep(noteCutPts.vis || (noteCutPts.vis = toolFootprintVisual(prms) || rapidFoot), pts));   // plán = CELÁ destička (jako validátor), jinak v něm stojí fantomové schody
      if (++rapidStockCuts % 24 === 0) {
        rapidStock.loops = polySimplify(rapidStock.loops, 0.002);
        if (rapidStockPlan) rapidStockPlan.loops = polySimplify(rapidStockPlan.loops, 0.002);
      }
    } catch { /* model je jen pro rychloposuvy — pokračovat bez řezu */ }
  };
  // Jeden SKUTEČNĚ VYDANÝ řezný pohyb (z aktuální polohy do cílové).
  // Volá se hned u emise, takže model dostane přesně to, co se pojede —
  // po ořezu i po rozsekání na rapid/posuv. Oblouk se registruje tětivou,
  // stejně jako ho registroval plán.
  const noteCutMove = (x1, z1, x2, z2) => {
    if (!rapidStock) return;
    if (Math.hypot(x2 - x1, z2 - z1) < 1e-6) return;
    noteCutPts([{ x: x1, z: z1 }, { x: x2, z: z2 }]);
  };
  // Oblouk se do modelu NESMÍ zapsat tětivou. Tětiva leží u vypuklého tvaru
  // hlouběji v materiálu než skutečná dráha, takže model „odebere" pásek
  // o výšce sagitty, který ve skutečnosti stojí — a to je nebezpečný směr
  // (podle modelu se pouští rychloposuvy). Změřeno na fixtures: právě tohle
  // dělalo 0,30–0,47 mm rozdílu proti realitě, ne domnělý přídavek.
  // Vzorkuje se po ~0,1 mm tětivy; bez středu/úhlů (cizí producent segmentu)
  // zůstane tětiva jako dřív.
  const noteCutArc = (seg, fx, fz) => {
    if (!rapidStock) return;
    if (!Number.isFinite(seg.cx) || !Number.isFinite(seg.cz) || !(seg.r > 0)
      || !Number.isFinite(seg.startAngle) || !Number.isFinite(seg.endAngle)) {
      noteCutMove(fx, fz, seg.x2, seg.z2);
      return;
    }
    // Řídicí systém jede oblouk z AKTUÁLNÍ polohy (fx, fz) do (x2, z2)
    // s poloměrem r — střed si dopočte sám. Když plán začíná jinde (tělo
    // průchodu skončilo o kousek dřív, booleovský interval je vzorkovaný),
    // je vydaný oblouk jiný než plánovaný a model musí dostat ten vydaný.
    // Změřeno 24. 9. 2026 na part-10: plánovaný start o 0,114 mm níž →
    // model o 0,085 mm níž než realita.
    let { cx, cz } = seg;
    const moved = Math.hypot(fx - seg.x1, fz - seg.z1) > 1e-6;
    if (moved) {
      const mx = (fx + seg.x2) / 2, mz = (fz + seg.z2) / 2;
      const dx = seg.x2 - fx, dz = seg.z2 - fz, d = Math.hypot(dx, dz);
      if (!(d > 1e-9) || d > 2 * seg.r) { noteCutMove(fx, fz, seg.x2, seg.z2); return; }
      const h = Math.sqrt(seg.r * seg.r - (d / 2) * (d / 2));
      const c1 = { x: mx - dz / d * h, z: mz + dx / d * h }, c2 = { x: mx + dz / d * h, z: mz - dx / d * h };
      // Ze dvou možných středů ten blíž plánovanému (liší se o zlomky mm).
      const pick = Math.hypot(c1.x - cx, c1.z - cz) <= Math.hypot(c2.x - cx, c2.z - cz) ? c1 : c2;
      cx = pick.x; cz = pick.z;
    }
    const a0 = moved ? Math.atan2(fx - cx, fz - cz) : seg.startAngle;
    let a1 = moved ? Math.atan2(seg.x2 - cx, seg.z2 - cz) : seg.endAngle;
    if (seg.dir === 'G2' && a1 > a0) a1 -= 2 * Math.PI;
    if (seg.dir === 'G3' && a1 < a0) a1 += 2 * Math.PI;
    const n = Math.max(2, Math.min(64, Math.ceil(Math.abs(a1 - a0) * seg.r / 0.1 - 1e-9)));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * (i / n);
      pts.push({ x: cx + Math.sin(a) * seg.r, z: cz + Math.cos(a) * seg.r });
    }
    noteCutPts(pts);
  };
  // Odebere z modelu materiál TĚLA průchodu (vjezd/rampa → dno).
  // Rychloposuvy a odskoky se nezapočítávají — falešný „řez" by model
  // podřezal a pustil rychloposuv skutečným materiálem.
  //
  // TRASOVANÉ NÁJEZDY A DOJEZDY (`contourLeadIn`/`contourLeadOut`) SE SEM
  // NEPOČÍTAJÍ (12. 8. 2026). Plánovaná podoba leadu není ta vydaná: před
  // emisí se ještě ořezává na hranu materiálu (`trimLeadOutToStock`,
  // `holderTrimLeadIn/Out`) a rozsekává na rychloposuv/posuv
  // (`airSplitAxial`), takže model „odebíral" i to, co se nikdy neprojelo.
  // Změřeno na fixtures: povrch v modelu ležel až o 0,30–0,47 mm níž, než
  // po hrubování reálně zůstal — a to je NEBEZPEČNÝ směr, protože podle
  // tohohle modelu se pouští rychloposuvy. Bez leadů spadla ta odchylka
  // pod 0,01 mm. Leady se proto registrují až v místě emise přes
  // `noteCutMove` (viz emitLeadOutLine a smyčky leadIn/leadOut níž).
  // Skutečná hloubka, na které se tělo průchodu projelo — liší se od
  // `pass.x` jen tam, kde trasovaný nájezd skončí nad vrstvou a držák
  // nepustí sjezd na ni (viz „kapsa po kontuře" v emisi níž). Model zbytku
  // pak MUSÍ odečíst tu skutečnou, ne plánovanou.
  const emitBodyX = new Map();
  let holderShallowBodies = 0;
  // Obrys držáku zeštíhlený o 0,05 mm — týž, jakým měří validátor (a blok
  // dokončování níž). Lazy, protože bez „Hlídat geometrii" se nepoužije.
  let holderShrunkRef;
  const holderShrunkLoop = () => {
    if (holderShrunkRef === undefined) {
      const hl = prms.respectInsertGeometry && !globalThis.__DISABLE_HOLDER_CLAMP__
        ? holderWorldLoop(prms, mirrorsWorldZ(S)) : null;
      holderShrunkRef = hl ? (polyOffset([hl], -0.05)[0] || hl) : null;
    }
    return holderShrunkRef;
  };
  // Narazí držák do zbytku, když nástroj projede úsek `pts`? (Stejný práh
  // 0,5 mm² jako u `rapidHitsStock` i ve validátoru.)
  const holderHitsStock = (pts) => {
    const h = holderShrunkLoop();
    if (!h || !rapidStock) return false;
    try {
      return Math.abs(polyArea(rapidStock.collide(toolSweep(h, pts)))) > 0.5;
    } catch { return true; }   // chyba výpočtu = bráno jako kolize (bezpečná strana)
  };
  // Táž otázka pro PŘEJEZD (dvěma body) — stejná signatura jako
  // `rapidHitsStock`, aby se daly v podmínce střídat.
  //
  // Proč to `rapidHitsStock` nestačí: ten testuje jen STOPU DESTIČKY. Držák
  // je ale v ose Z tlustý (±šířka/2) a radiálně sahá stovky mm ven, takže
  // přejezd, kterým špička projede vzduchem vyříznuté kapsy, může držákem
  // orat sousední stojící materiál. Validátor (`validateToolpath`) to hlásí
  // jako ⛔ „Rychloposuv materiálem" už od 16. 7. 2026, ale emise se řídila
  // pouze destičkou — aplikace tedy uměla kolizi NAJÍT, ale generátor ji
  // neuměl OBEJÍT. Naměřeno na holder-region-roughing: destička 0,0 mm²,
  // držák 135,3 mm² na dvou po sobě jdoucích G0.
  //
  // POZOR na záměnu s tím, co bylo 18. 7. 2026 zamítnuto: tehdy šlo o
  // PARALELNÍ detekci nad `passCutPts` (předemisní geometrie průchodu), která
  // se rozcházela se skutečně vydaným simPath → false positives. Tohle je
  // opak: ptáme se na KONKRÉTNÍ PRÁVĚ EMITOVANÝ pohyb proti živému
  // `rapidStock`, tedy na týž vstup, jaký uvidí validátor.
  const bodyHitsRapid = makeFaceTransitGuard(prms, () => rapidStockPlan);   // + celá destička × offsetová čára
  const holderHitsRapid = (x1, z1, x2, z2) =>
    holderHitsStock([{ x: x1, z: z1 }, { x: x2, z: z2 }]) || bodyHitsRapid(x1, z1, x2, z2);
  // Týž obrys, ale BEZ PROSTORU DESTIČKY — pro ŘEZNÉ pohyby. U hrotu se
  // držák s destičkou překrývá, jenže materiál, který tam je, ŘEŽE DESTIČKA;
  // hlásit ho jako náraz držáku je falešný poplach (táž dělba jako
  // `holderCutShrunk` ve validátoru). U čelního odskoku je to nutnost, ne
  // kosmetika: řezné pohyby průchodu se do modelu zapisují až `noteCutPass`
  // AŽ PO odskoku, takže bez odečtení destičky by test narazil do drážky,
  // kterou týž průchod právě vyřízl.
  let holderCutShrunkRef;
  const holderCutShrunkLoop = () => {
    if (holderCutShrunkRef === undefined) {
      const hl = prms.respectInsertGeometry && !globalThis.__DISABLE_HOLDER_CLAMP__
        ? holderWorldLoop(prms, mirrorsWorldZ(S)) : null;
      let cut = hl;
      if (hl) {
        const ins = toolFootprintVisual(prms);
        if (ins && ins.length >= 3) {
          try { cut = polyDifference([hl], [ins])[0] || hl; } catch { cut = hl; }
        }
      }
      holderCutShrunkRef = cut ? (polyOffset([cut], -0.05)[0] || cut) : null;
    }
    return holderCutShrunkRef;
  };
  // Kolik PLÁNOVACÍHO (vůlí-posunutého) zbytku drží držák pod sebou, když
  // špička stojí na (x, z)? Vrací plochu [mm²], null když se ptát nejde.
  //
  // ABSOLUTNÍ číslo z tohohle modelu NEMÁ SMYSL srovnávat s nulou. Plánovací
  // zbytek se ubírá `toolFootprint` (stadion pro plánování) po ÚSEČCE
  // průchodu, kdežto skutečně řeže celá destička po skutečné dráze — mezi
  // vrstvami tak v modelu zůstávají fantomové zbytky, kterých se držák
  // „dotýká" úplně běžně (zkusmo: práh 0,02 mm² proti nule překlopil na
  // svislý výjezd VŠECHNY čelní odskoky na pěti fixtures).
  //
  // Použitelný je ROZDÍL dvou poloh téhož obrysu nad týmž modelem: fantom je
  // v obou stejný a vykrátí se.
  const holderPlanAreaAt = (x, z) => {
    const h = holderCutShrunkLoop();
    if (!h || !rapidStockPlan) return null;
    try {
      return Math.abs(polyArea(rapidStockPlan.collide([h.map(p => ({ x: x + p.x, z: z + p.z }))])));
    } catch { return null; }
  };
  const noteCutPass = (pass) => {
    if (!rapidStock) return;
    const pts = [];
    const push = (x, z) => {
      const l = pts[pts.length - 1];
      if (Number.isFinite(x) && Number.isFinite(z)
        && (!l || Math.hypot(l.x - x, l.z - z) > 1e-6)) pts.push({ x, z });
    };
    if (pass.type === 'face') {
      // Emise nesjíždí pod konec řezu (viz sjezd v roughEmit.js).
      push(Math.max(pass.xStart, pass.xEnd), pass.z);
      push(pass.xEnd, pass.z);
    } else {
      const bodyX = emitBodyX.get(pass) ?? pass.x;
      // PRŮCHOD S NULOVÝM DNEM (zStart == zEnd) NEMÁ CO PŘEDPOVÍDAT. Zápis
      // z PLÁNU tu má smysl jen u průchodu, který opravdu jede rampu a za ní
      // dno: model pak zná odebraný pás dřív, než se rozhodne o navazujícím
      // rychloposuvu. U degenerovaného průchodu (dno nulové šířky — vzniká
      // dobráním zbytku menšího než ap) ale žádné dno není a EMISE k němu
      // najíždí úplně jinudy, než kudy vede plánovaná rampa: na `part-8`
      // plán tvrdil úsečku (20,12; 193,70) → (17,622; 184,37), kdežto program
      // přijel od Z 220 a zapíchl se radiálně až dole. Model tím „odebral"
      // klín, který ve skutečnosti stojí — na Z 189 o 6,13 mm víc, než kolik
      // dráha ubrala (`tests/cam-residual-model`, mez 0,05 mm).
      //
      // Nic se tím neztrácí: skutečně projeté řezy si model zapisuje sám
      // (`noteCutMove`/`noteCutArc` u každého emitovaného pohybu), takže
      // degenerovaný průchod je pokrytý tou cestou.
      const noFloor = Math.abs(pass.zStart - pass.zEnd) < 1e-6;
      // Krok řetězu zanoření za hranicí úseku (`chainBeyond`, rule7Layers.js)
      // má dno nulové, ale rampa se jede PŘESNĚ podle plánu (navazuje bez
      // odskoku na předchozí krok) — bez ní model nevěděl, že řetěz údolí
      // vybral, a výjezd ze dna jel celý posuvem „materiálem".
      if (!noFloor || pass.chainBeyond) {
        if (pass.rampFeedFrom) {
          push(pass.rampFeedFrom.x, pass.rampFeedFrom.z);
        } else if (pass.ramp) {
          push(pass.ramp.x0, pass.ramp.z0);
        }
      }
      push(bodyX, pass.zStart);
      push(bodyX, pass.zEnd);
    }
    noteCutPts(pts);
  };
  const xDia = (v) => prms.mode === 'DIAMON' ? (v * 2).toFixed(3) : v.toFixed(3);
  // Max X offsetových segmentů na svislici Z (null = tam žádný segment neleží).
  const maxXOnSegsAt = (segs, z) => {
    let m = null;
    for (const s of segs) {
      if (!s || s.isDegenerate) continue;
      if (s.type === 'line') {
        const x = intersectVerticalLineSegment(z, s.p1, s.p2);
        if (x !== null && (m === null || x > m)) m = x;
      } else {
        for (const x of intersectVerticalLineArc(z, { x: s.cx, z: s.cz }, s.r)) {
          const a = Math.atan2(x - s.cx, z - s.cz);
          if (isAngleBetween(a, s.startAngle, s.endAngle, s.dir === 'G2') && (m === null || x > m)) m = x;
        }
      }
    }
    return m;
  };
  // Max X hrubovacího offsetu na svislici Z (pro kontrolu odskoku u stěny).
  const gcOffsetXAt = (z) => {
    return maxXOnSegsAt(calc.offsetPath || [], z);
  };
  const cur = { x: null, z: null };
  const setPos = (x, z) => { cur.x = x; cur.z = z; feedTrack.moved(x, z); };
  // Jedna ÚSEČKA dojezdu „bez schodků". Šikmý úsek (mění se X = sledování
  // kontury) jde vždy posuvem. Čistě AXIÁLNÍ úsek (konstantní X = rovné
  // pokračování vrstvy) se rozseká na rychloposuv(vzduch)/posuv(materiál)
  // podle siluety odlitku — stejné pravidlo jako u těla průchodu
  // (`airSplitAxial` níž; definice až po planCrossZ, volá se ale jen
  // za běhu emise, takže na pořadí nezáleží).
  // ── ÚSEK DOJEZDU PO UŽ PROJETÉ DRÁZE = RYCHLOPOSUV ────────────────────
  // Dojezd „bez schodků" se drží kontury, takže kroky zanořovacího řetězu
  // v kapse přelezou TÝŽ hrb pokaždé znovu: na `part-1` vydá emise třikrát
  // `G1 X39.110 Z70.607`, tedy 3 × 34,4 mm posuvu, z něhož dva neuberou nic
  // (celá sada: 47 doslovných duplicit, 983 mm).
  //
  // GEOMETRIE SE NEMĚNÍ — tentýž bod A → tentýž bod B, mění se jen DRUH
  // pohybu. Nemůže tedy vzniknout žádná nová kolize (nástroj ani držák se
  // nedostanou nikam, kam by se při posuvu nedostaly); jediné riziko by bylo
  // řezat rychloposuvem, a právě na to se ptá DYNAMICKÝ zbytek PLNOU stopou
  // destičky (`rapidFoot`, ne zeštíhlená) s přísným prahem 0,01 mm² — řádově
  // pod 0,5 mm², se kterým pracuje `rapidHitsStock`.
  //
  // Jen JEDNOOSÝ pohyb: `G0 X… Z…` může na některých řídicích systémech jet
  // nelineárně (každá osa svou rychlostí), takže by se dráha mezi A a B
  // změnila — a tím padá celý argument výš. Zbytek programu to dodržuje taky
  // (`safeRapidTo` vydává `G0 X` a `G0 Z` zvlášť).
  const leadOutAlreadyCut = (x1, z1, x2, z2) => {
    if (!rapidStock) return false;
    try {
      const sweep = toolSweep(rapidFoot, [{ x: x1, z: z1 }, { x: x2, z: z2 }]);
      return Math.abs(polyArea(rapidStock.collide(sweep))) <= 0.01;
    } catch { return false; }
  };
  // Vydá úsek jako rychloposuv, když je označený `overCut` a zbytek to
  // potvrdí; jinak neudělá nic a vrátí false. Sdílí dojezd i NÁJEZD po
  // kontuře (`ops/roughEmit.js`) — obojí sleduje tutéž offsetovou dráhu.
  const emitOverCutRapid = (seg) => {
    if (!seg.overCut) return false;
    const dXc = Math.abs(seg.x2 - cur.x), dZc = Math.abs(seg.z2 - cur.z);
    const pureZ = dXc < 1e-6 && dZc > 1e-9;
    const pureX = dZc < 1e-6 && dXc > 1e-9;
    if (!(pureZ || pureX) || !leadOutAlreadyCut(cur.x, cur.z, seg.x2, seg.z2)) return false;
    simCounter += 1;
    addN(pureZ ? `G0 Z${seg.z2.toFixed(3)}${note('', 'Po už projeté dráze')}`
      : `G0 X${xDia(seg.x2)}${note('', 'Po už projeté dráze')}`, simCounter);
    setPos(seg.x2, seg.z2);
    return true;
  };
  const emitLeadOutLine = (seg) => {
    const axial = Math.abs(seg.x2 - seg.x1) < 1e-6;   // axiální úsek, který vybrala vyšší vrstva po kontuře → G0 (ap 6 u5-DN: 33,7 mm)
    if (emitOverCutRapid(axial && !seg.overCut ? { ...seg, overCut: true } : seg)) return;
    const segs = axial ? airSplitAxial(seg.x2, seg.z1, seg.z2, Math.sign(seg.z2 - seg.z1) || 1) : null;
    // KONCOVÝ vzduch se nejezdí vůbec: dojezd končí na hraně materiálu
    // (vůlí-posunuté siluetě) a odtud rovnou odjíždí odskok — rychloposuv
    // „doprostřed vzduchu" těsně před odskokem je jen zbytečný řádek.
    if (segs) while (segs.length > 1 && segs[segs.length - 1].kind === 'G0') segs.pop();
    // Bez rozdělení (celý úsek jedním druhem pohybu) zůstává původní jediný
    // posuv na konec úsečky — i když by vyšel „vzduch": ořez celého úseku
    // řeší trimLeadOutToStock výš, ne tenhle rozklad.
    if (!segs || segs.length === 0 || (segs.length === 1 && segs[0].kind === 'G0')) {
      const fx = cur.x, fz = cur.z;
      simCounter += 1; addN(`G1 X${xDia(seg.x2)} Z${seg.z2.toFixed(3)} F${prms.feed}`, simCounter); setPos(seg.x2, seg.z2);
      noteCutMove(fx, fz, seg.x2, seg.z2);
      return;
    }
    for (const s of segs) {
      const fx = cur.x, fz = cur.z;
      simCounter += 1;
      addN(s.kind === 'G0'
        ? `G0 X${xDia(seg.x2)} Z${s.z.toFixed(3)}`
        : `G1 X${xDia(seg.x2)} Z${s.z.toFixed(3)} F${prms.feed}`, simCounter);
      setPos(seg.x2, s.z);
      // Rychloposuvem vzduchem se nic neodebírá — do modelu jde jen posuv.
      if (s.kind !== 'G0') noteCutMove(fx, fz, seg.x2, s.z);
    }
  };
  // Výchozí poloha = bezpečná poloha z úvodního G0 (programované souř.).
  setPos((parseFloat(prms.safeX) || 0) / (prms.mode === 'DIAMON' ? 2 : 1), parseFloat(prms.safeZ) || 0);
  // Sjezd v ose X na hloubku `tx` (na Z = tz) z výšky `fromX`. Rychloposuv
  // NIKDY nedojede až na materiál: buď narazí na zbytek (pak zastaví na jeho
  // povrchu + Vůle a zbytek dojede posuvem — radiální zápich), nebo se
  // s `touch` zastaví o Vůli nad cílem a poslední kousek dojede posuvem.
  // Nájezdová vůle je „vzduch" jen vůči KONTUŘE — odlitkový obal tam může být
  // ještě plný, takže rychloposuv na cílovou hloubku by vjel do materiálu
  // (na part-10-zapich ~13 mm² grazing). Práh `rapidHitsStock` je stejný jako
  // jinde → skin-grazing pod ním se nechytá (part-1..9 beze změny).
  // Polohu si volající nastaví sám (setPos).
  // ── SJEZD NA HLOUBKU POD ÚHLEM ZANOŘENÍ ────────────────────────────────
  // Poslední kousek příjezdu se dojíždí POSUVEM. Dosud vždycky radiálně,
  // tedy 90° — a jeho délka je `Vůle + R`, takže u kulaté destičky R 5 to
  // je 6 mm svislého zápichu a u R 10 rovných 11. Plátek, který má úhel
  // zanoření < 90°, tohle dělat nemá (opakovaný nález uživatele:
  // `N4700 G1 X17.045` = 6 mm kolmo při nastavených 45°).
  //
  // Místo svislice se sjede ŠIKMO pod úhlem zanoření: nástroj nejdřív
  // couvne v Z o `dx/tg(úhel)` PROTI směru řezu (tam, odkud přijel, tedy
  // do už obrobeného prostoru) a odtud dojede diagonálou přesně na cíl.
  // Cíl se tím NEMĚNÍ — mění se jen, jak se k němu dojede.
  //
  // Couvnutí je RYCHLOPOSUV a testuje se proti zbytku i plánovacímu obrysu;
  // když na cokoli narazí, zůstane dnešní radiální sjezd. Zapnuté je jen
  // pro plátky s `rampedApproach` (kulatá) — ostatní mají ten kousek 1,8 mm
  // a dráhy jsou na něj odladěné.
  const insEmit = getInsert(prms);
  const rampedApproachOn = !!insEmit.rampedApproach && entryAngleDegGc < 89.5;
  const approachZDir = mirrorsWorldZ(S) ? -1 : 1;
  // ── SJEZD NA HLOUBKU POD ÚHLEM ZANOŘENÍ ────────────────────────────────
  // Poslední kousek příjezdu se dojíždí POSUVEM a je dlouhý `Vůle X + R` —
  // u kulaté destičky R 5 tedy 6 mm svislého zápichu, u R 10 rovných 11.
  // Plátek, který má úhel zanoření < 90°, tohle dělat nemá (opakovaný nález
  // uživatele). Místo svislice se sjede ŠIKMO: nástroj couvne v Z
  // o `dx/tg(úhel)` PROTI směru řezu (do už obrobeného) a odtud dojede
  // diagonálou přesně na cíl. Cíl se NEMĚNÍ, mění se jen cesta k němu.
  //
  // DRŽÁK SE COUVNUTÍM POSUNE TAKY, a je v Z přes 20 mm dlouhý — couvnutí
  // ho odsune na NEOBROBENOU stranu. Bez téhle podmínky přibyla na dílu
  // uživatele tvrdá kolize držáku (4 → 5). Testuje se jak samotné couvnutí,
  // tak diagonála z něj na cíl. Když neprojde, zůstane radiální sjezd.
  //
  // ZMĚŘENO A ZAMÍTNUTO 9. 9. 2026 — dvě varianty, jak sjet i tam, kde
  // couvnutí neprojde (u KONCE DÍLU tam stojí čelo):
  //   • couvnout na DRUHOU stranu (za konec dílu) a šikmo zpátky — nástroj
  //     přejede týž kousek třikrát a rampy stojí přímo pod sebou; reálná
  //     stížnost uživatele („vidíš to, že to je přímo pod sebou“).
  //   • rampovat DOPŘEDU, do řezu — hloubky se dosáhne o `dz` dál a za
  //     rampou zůstane klín. Ten pak vezme příští vrstva JEDNOU TŘÍSKOU
  //     3,9 mm (ap 2,5) a přibude tvrdá kolize rychloposuvu 2,3 mm².
  //     Nepomohlo ani rampovat jen ŘEZNOU část sjezdu (bez vzduchové vůle
  //     nahoře): tříska 3,16 mm, kolize 1,1 mm². `ap` je vyslovená podmínka
  //     uživatele a porušená podmínka opravu ruší.
  // Na konci dílu tedy zůstává radiální sjezd; průchod je tam kratší
  // (2,51 mm), než kolik rampa u R 5 potřebuje (3,495 mm).
  // ── PLÁN se počítá ZVLÁŠŤ od emise ────────────────────────────────────
  // Dokud si couvnutí emitovala `emitFeedToDepth` sama, vypadal příjezd takhle
  // (nález uživatele 10. 9. 2026, „šílené dráhy, co by tu vůbec neměly být"):
  //     G0 Z273.724   ← přejezd na CÍL
  //     G0 X25.110
  //     G0 Z291.107   ← a hned couvnutí ZPÁTKY, 17 mm okružní jízdy
  //     G1 X22.045 Z273.724 ; Zanoření 10.0°
  // Volající, který teprve přijíždí (`safeRapidTo`), přece může přejet rovnou
  // na začátek rampy. Proto se plán vydá dopředu (`planFeedToDepth`) a emise
  // ho jen provede; kdo hoistovat nemůže, dostane couvnutí jako dřív.
  //
  // `approachX` = odkud se bude sjíždět v X, když se přejezd hoistne (u
  // hoistu se totiž ten sjezd udělá až na `zBack`, ne na `tz` — a to je nová
  // dráha, kterou musí projít týmiž testy).
  // Couvnutí rampy navazuje na přejezd v Z, který udělal volající — dva
  // rychloposuvy jen v Z hned za sebou se proto SLOUČÍ do jednoho. Při
  // konstantním X projede a→b→c vždycky nadmnožinu toho, co a→c, takže je to
  // bezpečné; číslování bloků zůstane souvislé (přepisuje se text, nemaže
  // se řádek).
  const emitBackoffZ = (z) => {
    const last = lines[lines.length - 1];
    const m = last && /^(N\d+ G0 Z)(-?[\d.]+)$/.exec(last.text);
    if (m) { last.text = `${m[1]}${z.toFixed(3)}`; return; }
    simCounter += 1; addN(`G0 Z${z.toFixed(3)}`, simCounter);
  };
  const planFeedToDepth = (fromX2, tx, tz, approachX = null) => {
    const dx = fromX2 - tx;
    const tanA = Math.tan(entryRadGc);
    if (!(rampedApproachOn && dx > 0.05 && tanA > 1e-9)) return null;
    // RAMPUJE SE JEN TAM, KDE SE OPRAVDU ZANOŘUJE DO MATERIÁLU. Když sjezd
    // vede vzduchem (materiál nad vrstvou vzala mělčí vrstva), není co
    // rampovat — šikmá dráha by jen protáhla posuv o desítky milimetrů po
    // dráze, kterou už někdo projel. Nález uživatele 10. 9. 2026:
    // `N3060 G1 X24.545 Z30.897 ; Zanoření 10.0°` jelo 13,2 mm posuvem
    // a neubralo NIC („jede to přes projetou dráhu").
    if (!rapidHitsStock(fromX2, tz, tx, tz)) return null;
    const zBack = clipZGc(tz + approachZDir * (dx / tanA));
    if (!(Math.abs(zBack - tz) > 1e-6)) return null;
    if (rapidHitsStock(fromX2, tz, fromX2, zBack)) return null;
    if (rapidHitsPlan(fromX2, tz, fromX2, zBack)) return null;
    if (holderHitsRapid(fromX2, tz, fromX2, zBack)) return null;
    if (holderHitsStock([{ x: fromX2, z: zBack }, { x: tx, z: tz }])) return null;   // ŘEZNÁ rampa: jen držák (destička řeže)
    if (approachX !== null && approachX > fromX2 + 1e-6) {
      if (rapidHitsStock(approachX, zBack, fromX2, zBack)) return null;
      if (rapidHitsPlan(approachX, zBack, fromX2, zBack)) return null;
      if (holderHitsRapid(approachX, zBack, fromX2, zBack)) return null;
    }
    return { zBack };
  };
  // `plan` = předpočítaný plán (jinak se spočítá tady); `atZBack` = volající na začátku rampy STOJÍ (bez couvnutí).
  let motionFeed = null; // F sjezdu/výjezdu v safeRapidTo; null = F hrub., dokončení: setMotionFeed
  const emitFeedToDepth = (fromX2, tx, tz, plan = undefined, atZBack = false) => {
    const emit = (txt) => { simCounter += 1; addN(txt, simCounter); };
    const p = plan === undefined ? planFeedToDepth(fromX2, tx, tz) : plan;
    if (p) {
      if (!atZBack) emit(`G0 Z${p.zBack.toFixed(3)}`);
      emit(`G1 X${xDia(tx)} Z${tz.toFixed(3)} F${motionFeed ?? prms.feed}${note('', `Zanoření ${entryAngleDegGc.toFixed(1)}°`)}`); noteCutMove(fromX2, p.zBack, tx, tz);   // řez do modelu zbytku (ap 6 u8-nR5: sestup ubral roh, rampa za ním pak „řezala“ fantom)
      return;
    }
    emit(`G1 X${xDia(tx)} F${motionFeed ?? prms.feed}`); noteCutMove(fromX2, tz, tx, tz);
  };
  // `stopX` = odstup, na kterém se rychloposuv zastaví nad cílem (výchozí
  // Vůle + R). Volající, který VÍ, že celá kružnice nosu je u cíle ve
  // vzduchu (viz `rampEntryClear` v ops/roughEmit.js), smí poslat menší.
  // `minRapidX` = níž rychloposuvem ne (celá destička, faceTransitGuard.js); zbytek jde `descend`.
  const emitDescendX = (fromX, tx, tz, touch, stopX = rapidStopX, minRapidX = rapidFloorX(bodyHitsRapid, fromX, tx, tz), noRamp = false) => {   // noRamp: čelní průchod — sjezd v X je směr řezu, ne zanoření
    const emit = (txt) => { simCounter += 1; addN(txt, simCounter); };
    // COUVNUTÍ RAMPY PATŘÍ PŘED SJEZD V X. Dokud se emitovalo až za ním,
    // vypadal příjezd takhle (nález uživatele 10. 9. 2026, „šílené dráhy"):
    //     G0 Z273.724   ← volající přejel na CÍL
    //     G0 X25.110
    //     G0 Z291.107   ← a hned couvnutí ZPÁTKY, 17 mm okružní jízdy
    //     G1 X22.045 Z273.724 ; Zanoření 10.0°
    // Teď se couvnutí vydá první a `emitBackoffZ` ho slije s přejezdem
    // volajícího; sjezd v X se pak udělá až na `zBack` (proto ten bod
    // `planFeedToDepth` testuje zvlášť přes `approachX`).
    const descend = (startX) => {
      const plan = startX - tx > 1e-6 && !noRamp ? planFeedToDepth(startX, tx, tz, fromX) : null;
      if (plan) emitBackoffZ(plan.zBack);
      if (fromX - startX > 1e-6) emit(`G0 X${xDia(startX)}`);
      if (startX - tx > 1e-6) emitFeedToDepth(startX, tx, tz, plan, !!plan);
    };
    // ≈ Kopírovací: zbytek modelu nosu nevidí, co vzalo tělo destičky — sjezd testuje celou destičkou (copyLiftModel.js; karusel rim-side-touch `N2690` 29,8 mm posuvem vzduchem)
    if (fromX - tx > 1e-6 && ((lift.clear ? !lift.clear(fromX, tz, tx, tz) : rapidHitsStock(fromX, tz, tx, tz)) || rapidHitsPlan(fromX, tz, tx, tz))) {
      const surf = rapidStopXAt(tz);
      if (surf !== null) { descend(Math.min(fromX, Math.max(tx, surf, minRapidX))); return; }
    }
    if (touch && fromX - tx > 1e-6) {
      descend(Math.min(fromX, Math.max(fromX - tx > stopX + 1e-6 ? tx + stopX : fromX, minRapidX)));
    } else if (minRapidX > tx + 1e-6 && fromX - tx > 1e-6) {
      descend(Math.min(fromX, minRapidX));
    } else if (Math.abs(fromX - tx) > 1e-6) {
      emit(`G0 X${xDia(tx)}`);
    }
  };
  // ZDVIH v ose X z `fromX` na `toX` na Z = `z` — ZRCADLO `emitDescendX`.
  // U odlitku může vést stojící kůrou (materiál nad nástrojem se neobrobil). Když zdvih na zbytek naráží, jede se POSUVEM
  // až nad jeho povrch (+ vůle) a teprve zbytek rychloposuvem. Endpoint se
  // nemění — mění se jen JAK se k němu dojede.
  // `rapidNote` = popiska rychloposuvové varianty (prázdná = beze změny snapshotů); `feedThroughStock=false` = zdvih rychloposuvem i přes zbytek (čelní přejezdy, dotyk sousedního Z = šířka nosu).
  // `liftClearLine` = přímka, po které čelní vrstva přijela rychloposuvem (face/rapidStartLower.js): zbytek se testuje až za ní (ap 2,5, úsek 1 čelně DN: výjezd 15 mm posuvem vzduchem, P5).
  let liftClearLine = null;
  const emitLiftX = (fromX, toX, z, { feedThroughStock = true, rapidNote = '' } = {}) => {
    if (!(toX > fromX + 1e-6)) return;
    const emit = (txt) => { simCounter += 1; addN(txt, simCounter); };
    const hitFrom = liftClearLine && Math.abs(liftClearLine.z - z) < 1e-6 ? Math.max(fromX, liftClearLine.xHi) : fromX;
    const surf = feedThroughStock && rapidStock && toX > hitFrom + 1e-6 && lift.hits(hitFrom, z, toX, z) ? lift.top(z) : null; let dz;
    if (surf !== null && surf > fromX + 1e-6) {
      // Zaokrouhleno NAHORU na setiny jako výšky rychloposuvů (`quantizeUp`):
      // zbytek z Clipperu není pro zrcadlenou geometrii souměrný na µm a výjezd
      // zleva vycházel X26,153 proti X26,151 zprava (tests/cam-backside-mirror).
      const feedTop = Math.min(toX, quantizeUp(surf + rapidStopX));
      emit(`G1 X${xDia(feedTop)} F${motionFeed ?? prms.feed}${note('', 'Výjezd materiálem posuvem')}`);
      if (toX > feedTop + 1e-6) emit(`G0 X${xDia(toX)}${rapidNote ? note('', rapidNote) : ''}`);
    } else if (surf !== null && lift.side && (dz = lift.side(fromX, toX, z)) !== null) {   // ≈ Kopírovací: tělo destičky by bokem zachytilo kus zbytku — uhnout v Z (copyLiftModel.js)
      for (const w of [`Z${(z + dz).toFixed(3)}`, `X${xDia(toX)}`, `Z${z.toFixed(3)}`]) emit(`G0 ${w}`);
    } else if (surf !== null) {
      const top = ((t) => (toX - t < 1 || lift.hits(t, z, toX, z) ? toX : t))(lift.from ? lift.from(fromX, toX, z) : Math.min(toX, Math.max(fromX, rapidStopXAt(z) ?? toX)));   // zbytek pod středem: posuvem jen nad kružnici nosu, dál G0 (face-cylinder dřív 485 mm posuvem); zbytek < 1 mm dojede posuvem
      if (top > fromX + 1e-6) emit(`G1 X${xDia(top)} F${motionFeed ?? prms.feed}${note('', 'Výjezd materiálem posuvem')}`);
      if (toX > top + 1e-6) emit(`G0 X${xDia(toX)}${rapidNote ? note('', rapidNote) : ''}`);
    } else {
      emit(`G0 X${xDia(toX)}${rapidNote ? note('', rapidNote) : ''}`);
    }
  };
  // touch = true: cíl leží na kontuře/materiálu — poslední úsek sjezdu
  // (Vůle nad polotovarem) se jede pracovním posuvem, ne rychloposuvem.
  // forceUp = vždy vyjet NAD polotovar, přejet v Z a teprve najet (nikdy
  // diagonála mezi dvěma body kontury). Dokončování ho zapíná pro přejezd
  // mezi nedosažitelnými „ostrovy": rychloposuv podél čela je sice offsetově
  // 0,8 mm nad plochou (segmentHitsPath ho nevidí jako kolizi), ale vede
  // šikmo přes hlídanou zónu — dráha tam nesmí (jen kontura↔polotovar).
  // feedThroughStock: povolit exit-split (výjezd skrz stojící zbytek POSUVEM).
  // Default true pro order-dependent podélné retrakty (výjezd z hluboké kapsy/
  // zápichu skrz odlitkovou kůru). Čelní PŘEJEZDY ho vypínají (false) — tam je
  // dotyk se sousedním neobrobeným Z INHERENTNÍ šířkou nosu, ne order-dependent
  // kolize, a konverze na posuv by jen nafoukla čas (viz Fáze 4, face-casting).
  const safeRapidTo = (tx, tz, touch = false, forceUp = false, feedThroughStock = true, stopX = null) => {
    const sameX = Math.abs(tx - cur.x) < 1e-6;
    const sameZ = Math.abs(tz - cur.z) < 1e-6;
    if (sameX && sameZ) { setPos(tx, tz); return; }
    const emit = (txt) => { simCounter += 1; addN(txt, simCounter); };
    const rStop = stopX === null ? rapidStopX : stopX;
    // Sjezd v X na cíl: s touch zastaví rychloposuv o vůli výš a dojede G1.
    // Fáze 4: sjezd na hloubku v SOLIDNÍM odlitku posuvem, ne rychloposuvem
    // (sdíleno s přesunem v kapse — viz `emitDescendX` výš).
    const descendTo = (fromX) => emitDescendX(fromX, tx, tz, touch, rStop);
    // Rychloposuvová část cíle: s touch končí rapid o vůli výš (zbytek
    // sjede posuvem) — proti zbytkovému polotovaru se testuje jen ona.
    const rTx = touch ? tx + rStop : tx;
    // KDE RYCHLOPOSUV OPRAVDU SKONČÍ. `rTx` je jen „cíl + vůle"; sjezd v X ale
    // dojede `descendTo` → `emitDescendX`, a ten při náraze na zbytek zastaví
    // rychloposuv už na povrchu (+ Stop rychlop. před čarou) a zbytek dojede
    // POSUVEM. Guard, který testoval `rTx`, se tak ptal na bod, kam se nikdy
    // nejede — a kvůli „kolizi" v něm poslal nástroj na zbytečnou cestu nad
    // konturu a hned zpátky dolů.
    // Nález uživatele 27. 8. 2026 (`N2340 G0 X68.478 ; Výjezd nad konturu`):
    // vydaný rychloposuv končí na X 21,150 a je čistý (0,00 mm² proti oběma
    // obrysům), kdežto testovaný bod X 18,345 hlásil 1,27 mm².
    const surfStop = (cur.x - tx > 1e-6) ? rapidStopXAt(tz) : null;
    const rTxReal = surfStop === null ? rTx : Math.min(cur.x, Math.max(rTx, surfStop));
    // ČISTÝ SJEZD V X DOLŮ se nezvedá (24. 9. 2026; od 2. 11. ani kvůli držáku): po „Výjezdu
    // nad konturu" by následoval TENTÝŽ svislý sjezd, jen delší — zdvih nic nechrání.
    // `descendTo` si náraz do zbytku řeší sám (posuv). Nález uživatele:
    // `G0 X75.545 ; Výjezd nad konturu` a hned `G0 X46.909` na Z 113,829
    // (sjezd končil přesně na offsetu boku hrbu a dotyk se bral jako náraz).
    const pureDescent = sameZ && tx < cur.x - 1e-6;
    if (forceUp || (!pureDescent && (segmentHitsPath({ x: cur.x, z: cur.z }, { x: tx, z: tz }, rapidBlockers)
        // DESTIČKA: stačí testovat rychloposuvovou část — zbytek dojede
        // `descendTo` posuvem. DRŽÁK: testuje se CELÝ sjezd až na `tx`, protože
        // `emitDescendX` držák neřeší vůbec; bez toho zmizel zdvih, který na
        // `part-8` s náhradním držákem opravdu chránil (56,6 mm² rychloposuvu
        // + 121,9 mm² držáku v materiálu, změřeno cam_sweep).
        || rapidHitsStock(cur.x, cur.z, rTxReal, tz)
        // Přejezd v Z hlídá i PLÁNOVACÍ obrys (offsetovou čáru polotovaru) —
        // odlitek smí být až tak velký. Dřív se přejíždělo jen podle syrového
        // obrysu a výška odskoku vedla vůlí nafouknutým bokem bossu (díl
        // uživatele s upichovákem, 24. 9. 2026: `G0 Z176.125` na X 26,4, 9,5 mm²).
        || (!sameX ? false : rapidHitsPlan(cur.x, cur.z, rTxReal, tz))
        || holderHitsRapid(cur.x, cur.z, tx, tz)))) {
      // JAK VYSOKO. `rapidTopX` je vrch CELÉHO polotovaru, takže zdvih
      // „Výjezd nad konturu“ jezdil pokaydé až nad nejvyšší místo dílu, i když
      // přejezd v Z potřeboval překonat jen nízký schod (nález uživatele
      // 27. 8. 2026: „skoro pořád to vyjíždí až nahoru, i když nemusí“).
      // Stejný vzor jako u čelní strategie níž: navzorkovat strop podle
      // `travelTopXAtZ` PO CELÉM rozpětí přejezdu, zvednout jen tam — a
      // výsledek OVĚŘIT týmiž predikáty (destička, plánovací obrys, držák).
      // Když nižší zdvih neprojde, platí dál vrch polotovaru.
      const capUpX = Math.max(rapidTopX + rapidStopX, cur.x, tx);
      let xUp = capUpX;
      if (Math.abs(tz - cur.z) > 1e-6) {
        let top = null;
        const nTop = 24;
        for (let i = 0; i <= nTop; i++) {
          const t = travelTopXAtZ(cur.z + (tz - cur.z) * (i / nTop));
          if (t !== null && (top === null || t > top)) top = t;
        }
        if (top !== null) {
          // KVANTIZACE na 0,01 mm: `top` pochází z navzorkované offsetové smyčky,
          // a při zrcadlení (hrubování zleva) padnou vzorky na zrcadlená Z → výška
          // vyšla o 1 µm jinak a parita zrcadlení se rozesšla (X46.170 × X46.169).
          const cand = Math.min(capUpX, Math.max(cur.x, tx, quantizeUp(top + rapidStopX)));
          // Neprojde-li, zkouší se výš po 1 mm (cam/rapidLift.js), ne hned vrch polotovaru.
          xUp = lowestClearLift(cand, capUpX, (h) => !segmentHitsPath({ x: h, z: cur.z }, { x: h, z: tz }, rapidBlockers)
            && !rapidHitsStock(h, cur.z, h, tz) && !holderHitsRapid(h, cur.z, h, tz));
        }
      }
      // Diagnostický seam (guarded, v produkci no-op — stejný vzor jako
      // `__REGION_LOG__`): svislý zdvih „Výjezd nad konturu" v X předpokládá nad
      // nástrojem vzduch, ale u odlitku (kůra nad zápichem / sousední neobrobené
      // Z u čela) může vést stojícím materiálem. Nastav `globalThis.__RAPID_LIFT
      // _LOG__ = []` a spusť pipeline v IZOLOVANÉM procesu (per fixture — singleton
      // S kontaminuje!) → plocha každého zdvihu skrz `rapidStock`. Změřené baseliny
      // a metoda: docs/geometry-libs-migration.md (Fáze 4). part-10 ~16 mm² =
      // order-dependent cíl budoucího plánovače, face-casting ~267 = inherentní.
      if (globalThis.__RAPID_LIFT_LOG__ && rapidStock && xUp > cur.x + 1e-6) {
        try {
          const sweep = toolSweep(rapidFootSlim, [{ x: cur.x, z: cur.z }, { x: xUp, z: cur.z }]);
          const a = Math.abs(polyArea(rapidStock.collide(sweep)));
          if (a > 0.3) globalThis.__RAPID_LIFT_LOG__.push({ fromX: +cur.x.toFixed(2), toX: +xUp.toFixed(2), z: +cur.z.toFixed(2), area: +a.toFixed(1) });
        } catch { /* seam je jen pro měření — chybu spolknout */ }
      }
      // Fáze 4 — exit-split (zrcadlo `descendTo`): svislý zdvih „Výjezd nad
      // konturu" (radiálně ven) předpokládá nad nástrojem vzduch, ale u odlitku
      // může vést stojící kůrou nad zápichem (order-dependent — materiál nad
      // nástrojem se ještě neobrobil; viz seam výše). Když zdvih reálně naráží na
      // zbytek (STEJNÝ práh `rapidHitsStock` jako descendTo → skin-grazing pod
      // prahem se nechytá, cylindry/part-1..9 bez konfliktu beze změny), vyjeď
      // POSUVEM až nad povrch zbytku (+ vůle), teprve pak zbytek rychloposuvem
      // vzduchem. Endpoint (xUp) i následný přejezd v Z beze změny — mění se jen
      // JAK se k xUp dojede (posuv místo rapidu skrz materiál).
      emitLiftX(cur.x, xUp, cur.z, { feedThroughStock, rapidNote: 'Výjezd nad konturu' });
      if (Math.abs(tz - cur.z) > 1e-6) emit(`G0 Z${tz.toFixed(3)}`);
      // Fáze 4: čistě-Z přejezd, který se musel kvůli materiálu zvednout, se
      // NESMÍ sjet zpět na původní X — to X je přes tento Z právě to nebezpečné
      // (proto zvednutí), sjezd zpět by projel stojícím materiálem (odlitek za
      // zápichem) a hned by ho další nájezd zase zvedl. Nástroj zůstane nahoře;
      // navazující přejezd sjede rovnou na skutečnou hloubku (bod „nikdy
      // nejezdit dolů do materiálu, když se má jen přejet v Z“).
      if (sameX && xUp > tx + 1e-6) { setPos(xUp, tz); return; }
      descendTo(xUp);
    } else if (sameX) {
      emit(`G0 Z${tz.toFixed(3)}`);
    } else if (sameZ) {
      descendTo(cur.x);
    } else if (touch && cur.x - tx > 1e-6) {
      // Diagonální sjezd k materiálu: rychloposuvem jen na vůli nad cíl.
      // NEJDŘÍV Z, PAK X. Diagonála je bezpečná jen podle testu ÚSEČKY
      // (rapidHitsStock/holderHitsRapid výš), jenže mezi hloubkami umí projet
      // polotovarem — nález uživatele 21. 8. 2026 na `G0 X19.543 Z175.282`
      // („jede zešikma na další vrstvu a protne polotovar").
      // Rozdělení je VŽDYCKY bezpečnější, ne jen jiné: přejezd v Z se udělá
      // na PŮVODNÍ, tedy větší hloubce, takže leží celý nad diagonálou, a
      // teprve pak se sjíždí svisle na cílovém Z.
      // POSLEDNÍ KOUSEK JDE PŘES `emitFeedToDepth`, NE SYROVÝM `G1 X`.
      // Tahle větev si sjezd na hloubku emitovala SAMA, takže pravidlo
      // „sjezd pod úhlem zanoření“ (rampedApproach, viz emitFeedToDepth
      // výš) ji míjelo — a přitom sem padá většina vjezdů do kapsy.
      // Nález uživatele 9. 9. 2026 (kulatá R 5, úhel 45°): pět svislých
      // zápichů, z toho DVA po 6 mm (`N3340 G1 X22.388`, `N4730 G1
      // X19.911`) — přesně `Vůle X + R`. `emitFeedToDepth` má všechna
      // hlídání i fallback na dnešní radiální sjezd, takže tvary bez
      // `rampedApproach` se nehnou.
      if (cur.x - tx > rStop + 1e-6) {
        // Přejezd v Z rovnou na začátek rampy — tahle větev si sjezd emituje
        // sama, takže reorder z `emitDescendX` na ni nedosáhne.
        const startX = tx + rStop;
        const plan = planFeedToDepth(startX, tx, tz, cur.x);
        emit(`G0 Z${(plan ? plan.zBack : tz).toFixed(3)}`);
        emit(`G0 X${xDia(startX)}`);
        emitFeedToDepth(startX, tx, tz, plan, !!plan);
      } else {
        // ZBYTEK V X je kratší než vůle → ten opravdu patří posuvu. PŘEJEZD
        // V Z ale ne: „zbytek" se měří jen v X a v Z může jít o milimetry,
        // takže se celá diagonála vydávala pracovním posuvem. Reálný nález
        // uživatele 1. 9. 2026: `N3520 G1 X16.925 Z83.432 F0.25` — 1,79 mm
        // sjezdu v X (těsně pod vůlí 1,8) a k tomu 5,6 mm cesty v Z, celé
        // posuvem 0,25 mm/ot. a vzhledem k směru „dozadu" to na plátně
        // vypadá jako řez.
        // Rozdělení je i tady BEZPEČNĚJŠÍ, ne jen jiné (týž argument jako ve
        // větvi nad ní): přejezd v Z se udělá na PŮVODNÍ, tedy větší hloubce,
        // takže leží celý nad diagonálou, kterou guard výš prověřil.
        const plan = planFeedToDepth(cur.x, tx, tz, null);
        const zGo = plan ? plan.zBack : tz;
        if (Math.abs(zGo - cur.z) > 1e-6) emit(`G0 Z${zGo.toFixed(3)}`);
        emitFeedToDepth(cur.x, tx, tz, plan, !!plan);
      }
    } else if (cur.x - tx > 1e-6) {
      // Čistý rychloposuv DO menšího průměru — táž úvaha: napřed přejet v Z
      // nahoře, pak teprve sjet.
      emit(`G0 Z${tz.toFixed(3)}`);
      emit(`G0 X${xDia(tx)}`);
    } else {
      // Ven z materiálu: opačné pořadí — nejdřív se zvednout, pak přejet.
      emit(`G0 X${xDia(tx)}`);
      emit(`G0 Z${tz.toFixed(3)}`);
    }
    setPos(tx, tz);
  };

  // Emise HRUBOVÁNÍ — celá operace v ops/roughEmit.js. `E` je sdílené
  // emisní prostředí; z něj se vrací jen to, co musí přetéct do dokončování.
  const _E = {
    calc, prms, addCmt, addN, note, arcR, flipArc, xDia,
    cur, setPos, clipZGc, clipFaceRetractZ, safeRapidTo,
    emitDescendX, emitBodyX, emitLiftX, emitLeadOutLine, emitOverCutRapid, airSplitAxial,
    offsetExitZ, gcOffsetXAt, planTopXAtZ, travelTopXAtZ, trimLeadOutToStock,
    rapidStock, rapidStockPlan, rapidBlockers, rapidHitsStock, rapidHitsPlan, rapidCutArea, rapidTopX,
    rapidStopX, rapidStopZ, rapidClrZGc, rapidStopXAt, noseFrontClear,
    holderHitsStock, holderPlanAreaAt,
    noteCutMove, noteCutArc, noteCutPass, residualTopXAtZ, liftHitsStock: lift.hits, liftTopXAtZ: lift.top, liftClear: lift.clear,
    entryAngleDegGc, stepGc, tipRGc, rDist, rDistZ,
    genNotes: S.genNotes, simCounter, holderShallowBodies, feedTrack, setPartingSide: (d) => { partingSideZDir = d; }, setLiftClearLine: (v) => { liftClearLine = v; },
  };
  ({ simCounter, holderShallowBodies } = emitRoughing(_E)); partingSideZDir = 0;

  // Emise DOKONČOVÁNÍ — celá operace v ops/finishEmit.js.
  emitFinish({
    S, calc, prms, addCmt, addN, note, arcR, flipArc, xDia, clipZGc,
    safeRapidTo, setPos, cur, rapidStock, rapidFoot, residualTopXAtZ, planResidualTopXAtZ,
    maxXOnSegsAt, entryRadGc, simCounter, setMotionFeed: (f) => { motionFeed = f; },
  });

  buildControlTailLines(prms.controlSystem).forEach(line => addN(line));
  addCmt('--- KONTURA (Pro referenci) ---');
  S.contourPoints.forEach(p => {
    const cmd = (p.type === 'G2' || p.type === 'G3') ? flipArc(p.type) : p.type;
    let line = `${cmd} X${(parseFloat(p.x) || 0)} Z${(parseFloat(p.z) || 0)}`;
    if (p.type === 'G2' || p.type === 'G3') line += ` ${arcR(p.r)}`;
    addCmt(line);
  });
  // Vrstva, na kterou trasovaný nájezd nedojel a držák nepustil sjezd na ni,
  // se projede mělcéji — uživatel se to musí dozvědět (tiché zahazování
  // hloubek už jednou stálo dlouhé hledání, viz docs/geometry-libs-migration).
  if (holderShallowBodies > 0 && S.genNotes) {
    S.genNotes.push({ type: 'warning', msg: `Hlídání geometrie (držák): ${holderShallowBodies} průchod(ů) po kontuře zůstal(y) na hloubce nájezdu — sjezd na plnou hloubku vrstvy by zavezl držák do materiálu. Ten zbytek patří jinému upnutí/nástroji.` });
  }
  // Diagnostický seam (v produkci no-op, vzor `__REGION_LOG__`): model
  // zbytkového polotovaru, podle kterého se rozhodovaly rychloposuvy.
  // Test `cam-residual-model` ho porovnává s reálně projetou dráhou —
  // rozejít se smějí jen tam, kde je to změřené a přišpendlené.
  if (globalThis.__RAPID_STOCK_DUMP__ && rapidStock) {
    globalThis.__RAPID_STOCK_DUMP__.push(rapidStock.loops.map(l => l.map(q => ({ x: q.x, z: q.z }))));
  }
  // ── POJISTKA: program bez JEDINÉHO řezného pohybu ─────────────────────
  // Hlášení výš mluví o „N vynechaných úsecích", ale že jich bylo VŠECHNO
  // a na stroj by odjel program, který nic neobrobí, z nich poznat nejde:
  // hlavička, `--- DOKONCOVANI ---` i M30 se vypíšou úplně stejně.
  // Reálný nález 26. 8. 2026: „jen dokončení" (Hot.) nad NEOBROBENÝM odlitkem
  // vynechá všech 17 dokončovacích úseků (stojí tam víc materiálu než hloubka
  // třísky), takže vznikne prázdný program — a uživatel to pozná až na stroji.
  if (S.genNotes) {
    const cutMoves = lines.filter(l => /^N\d+\s+G0?[123]\b/.test(l.text || '')).length;
    if (cutMoves === 0) {
      S.genNotes.push({ type: 'warning', msg: prms.finishOnly
        ? 'Program NEOBSAHUJE ŽÁDNÝ ŘEZNÝ POHYB — všechny dokončovací úseky vypadly (viz hlášení výš). „Jen dokončovací operace" počítá s tím, že díl je už vyhrubovaný: nastavte polotovar na tvar PO hrubování (nebo použijte ➕ Operace), jinak není co dokončovat.'
        : 'Program NEOBSAHUJE ŽÁDNÝ ŘEZNÝ POHYB — všechny dráhy vypadly (viz hlášení výš). Zkontrolujte nástroj, polotovar a rozsah obrábění.' });
    }
  }
  // ── SLUČOVÁNÍ NAVAZUJÍCÍCH PŘÍMÝCH BLOKŮ (cam/gcodeCollapse.js) ────
  // AŽ ÚPLNĚ NAKONEC: hlášení výš počítají řezné pohyby a některá se vážou
  // na pořadí etap emise — sloučení je post-úprava textu, která na dráze
  // nemění vůbec nic (nájezd + řez + doběh po jedné přímce = jeden blok).
  const merged = mergeCollinearMoves(tuneFeeds(lines, prms));
  const renumbered = renumberGCodeLines(merged.map(l => l.text), 10, 10);
  return merged.map((l, i) => ({ ...l, text: renumbered[i] }));
}
