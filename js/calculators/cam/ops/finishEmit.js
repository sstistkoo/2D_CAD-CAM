// ╔═══════════════════════════════════╗
// ║  OPERACE: EMISE DOKONČOVÁNÍ            ║
// ╚═══════════════════════════════════╝
// Vyňato z `cam/gcodeEmit.js` (rozdělení podle OPERACÍ, plán §3.A).
// Dokončovací PRŮCHOD po hotovní kontuře — běží AŽ ZA hrubováním, v témže
// programu a od téže polohy nástroje.
//
// PROČ JEDEN PARAMETR `E` A NE DVACET: emise je jedna souvislá procedura.
// Dokončování sdílí s hrubováním živou polohu nástroje (`cur`/`setPos`),
// číslování bloků (`addN`), model zbytkového polotovaru (`rapidStock`)
// i počítadlo simulačních bodů. Kdyby se to rozpadlo na samostatné
// parametry, byla by z toho dvacetiprvková signatura, která stejně jen
// maskuje, že ta vazba existuje. `E` je tedy sdílené EMISNÍ PROSTŘEDÍ,
// ne náhodný pytel.
//
// `cur` je objekt mutovaný `setPos()` — předává se referencí. `simCounter`
// se bere jako VSTUPNÍ hodnota (musí navazovat na hrubování) a zpět se
// nevrací: za dokončováním už ho nikdo nečte.

import { StockModel, polyArea, polyDifference, polyIntersect, polyOffset, toolSweep } from '../../../geom/geomCore.js';
import { makeFinCap22 } from './finishCap22.js';
import { planMulti22, MULTI22_MAX_PASSES } from './finishMulti22.js';
import { segEndPoint, segStartPoint, stockClearances } from '../camMath.js';
import { getInsert } from '../inserts/index.js';
import { holderWorldLoop } from '../collisionValidator.js';
import { insertExtent } from '../materialRemoval.js';
import { offsetSilhouetteLoop, makeFinishTipGuard } from '../toolEnvelope.js';
import { mirrorsWorldZ } from '../calculatePipeline.js';
import { makeArcFeedWriter, arcFeedFactor, ARC_FEED_MAX_FACTOR } from '../arcFeedComp.js';
import { finishFeedFromRa, finishBaseFeed, cornerFeedFactor, innerCornerFlags, splitLineAtCorners } from '../finishFeed.js';
import { arcSignedR } from '../arcSign.js';
import { toolCallWord } from '../toolCall.js';
import { retractAxes } from '../controlDialect.js';

/**
 * @param E  sdílené emisní prostředí z `generateAutoGCode()`
 */
export function emitFinish(E) {
  const {
    S, calc, prms, addCmt, addN: addNRaw, note, arcR, flipArc, xDia, clipZGc,
    safeRapidTo, setPos, cur, rapidStock, rapidFoot, residualTopXAtZ, planResidualTopXAtZ,
    maxXOnSegsAt, entryRadGc,
  } = E;
  let simCounter = E.simCounter;
// Dokončování: u druhé strany (zleva) se kontura trasuje OPAČNĚ —
// zleva doprava (zprava nelze, narazil by držák / geometrie destičky),
// stejně jako hrubování. Otočí se pořadí segmentů, u oblouků směr (G2↔G3)
// a krajní úhly; napojení (chainBreak) se přepočítá.
const finBackside = mirrorsWorldZ(S);
let finPath = calc.finishOffsetPath;
if (finBackside) {
  finPath = calc.finishOffsetPath.slice().reverse().map(s => s.type === 'line'
    ? { ...s, p1: s.p2, p2: s.p1, chainBreak: false }
    : { ...s, dir: s.dir === 'G2' ? 'G3' : 'G2', startAngle: s.endAngle, endAngle: s.startAngle, p1: s.p2, p2: s.p1, refP1: s.refP2, refP2: s.refP1, chainBreak: false });
  for (let i = 1; i < finPath.length; i++) {
    const prevEnd = segEndPoint(finPath[i - 1]);
    const curStart = segStartPoint(finPath[i]);
    finPath[i].chainBreak = Math.hypot(curStart.x - prevEnd.x, curStart.z - prevEnd.z) > 1e-4;
  }
}
// ── Držák vs. NEVYHRUBOVANÝ ZBYTEK polotovaru ─────────────────────
// Pipeline hlídá u dokončování držák proti FINÁLNÍ kontuře: geometrická
// dosažitelnost hotového tvaru, která nezná pořadí obrábění. Co po
// hrubování navíc zůstalo stát (klín za bossem, kam se destička
// nedostala; úseky mimo rozsah Z), ví až dynamický model `rapidStock`.
// Úseky, kde by držák jel v TOMHLE zbytku, se zahodí těsně před emisí —
// jinak je jako kolizi najde až validátor drah (⛔ panel) na hotovém
// programu.
//
// Testuje se JEN zbytek NAD hotovým tvarem (rapidStock − kontura
// rozšířená o přídavek), ne celý zbývající materiál. Obojí by se totiž
// překrývalo s kontrolou v pipeline a přidalo její falešné poplachy:
// u čelního obrábění k ose leží nakreslený držák těsně nad špičkou a
// s TĚLEM DÍLU se protíná principiálně (inherentní kolize modelu, viz
// hrubovací průchody u čela) — dokončování čela by tím zmizelo celé,
// přestože o zbytek polotovaru vůbec nejde.
//
// Model se v průběhu KLONU odebírá: dokončovací úsek sundá svůj materiál
// a další úsek řetězu ho tedy už nevidí. Skutečný `rapidStock` zůstává
// netknutý — rychloposuvy uvnitř dokončování tak dál plánují proti stavu
// po hrubování (konzervativní strana).
let finLeftoverHits = null;   // (pts) → držák v nevyhrubovaném zbytku? (viz finStraightOk)
if ((prms.doFinishing || prms.finishOnly) && prms.respectInsertGeometry && rapidStock) {
  const holderLoop = holderWorldLoop(prms, finBackside);
  const holderShrunk = holderLoop ? (polyOffset([holderLoop], -0.05)[0] || holderLoop) : null;
  const partLoop = offsetSilhouetteLoop(calc.contourSegments);
  if (holderShrunk && partLoop) {
    // Hotový tvar + přídavek = materiál, který tam po hrubování BÝT MÁ.
    const alw = Math.max(parseFloat(prms.allowanceX) || 0, parseFloat(prms.allowanceZ) || 0)
      + (parseFloat(prms.finishAllowance) || 0) + 0.05;
    let leftover = [];
    try {
      leftover = polyDifference(rapidStock.loops, polyOffset([partLoop], alw, 'miter'));
    } catch { leftover = []; }
    const finStock = new StockModel(leftover);
    const segPts = (s) => {
      if (s.type === 'line') return [{ x: s.p1.x, z: s.p1.z }, { x: s.p2.x, z: s.p2.z }];
      let sA = s.startAngle, eA = s.endAngle;
      if (s.dir === 'G2' && eA > sA) eA -= 2 * Math.PI;
      if (s.dir === 'G3' && eA < sA) eA += 2 * Math.PI;
      const n = Math.max(2, Math.min(48, Math.ceil(s.r * Math.abs(eA - sA) / 0.5 - 1e-9)));
      const pts = [];
      for (let k = 0; k <= n; k++) {
        const a = sA + (eA - sA) * (k / n);
        pts.push({ x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r });
      }
      return pts;
    };
    const kept = [];
    let breakNext = false, finStockDropped = 0;
    for (const seg of finPath) {
      if (seg.isDegenerate) continue;
      const pts = segPts(seg);
      let area = 0;
      try { area = Math.abs(polyArea(finStock.collide(toolSweep(holderShrunk, pts)))); } catch { area = 0; }
      if (area > 0.5) { breakNext = true; finStockDropped++; continue; }
      try { finStock.cut(toolSweep(rapidFoot, pts)); } catch { /* model je jen pro plánování */ }
      const out = { ...seg };
      if (breakNext) { out.chainBreak = true; breakNext = false; }
      kept.push(out);
    }
    if (finStockDropped > 0) {
      dropStubChains(kept, partLoop, prms);
      finPath = kept;
      // Hlášení z EMISE (ne z calculate) — fullUpdate() ho po přepočtu
      // připojí zpět do ⚠ panelu, viz S.genNotes v camSimulator.js.
      S.genNotes.push({ type: 'warning', msg: `Hlídání geometrie (držák): dokončování vynechá ${finStockDropped} úsek(ů) — vedou přes NEVYHRUBOVANÝ zbytek polotovaru (držák by do něj narazil). Vyhrubujte ho z druhé strany / jiným nástrojem.` });
    }
    finLeftoverHits = (pts) => {
      try { return Math.abs(polyArea(finStock.collide(toolSweep(holderShrunk, pts)))) > 0.5; } catch { return false; }
    };
  }
}
// ── Držák u ROVNÉHO PRŮMĚRU (pravidlo 2) ──────────────────────────
// Rovný průměr na konci a na začátku řetězu (finRunOut / finRunInZ níž) jede
// právě tam, kde dokončování úsek VYNECHALO — často proto, že se tam nevejde
// držák. Dřív se na držák neptal: na part-16 jel 15 mm po válci, který
// filtr výš vyřadil kvůli zbytku polotovaru (uživatel 8. 10. 2026: „oprav
// ten Rovný průměr, ať hlídá držák"). Hlídá se teď stejně jako dokončovací
// úsek: držák proti hotovému dílu (zakázaná oblast špičky — totéž hlídání
// jako v ops/finish.js) i proti nevyhrubovanému zbytku (`finLeftoverHits`).
// Celý, nebo vůbec — kde by narazil, rovný průměr nejede.
let finTipGuard = null;
if ((prms.doFinishing || prms.finishOnly) && prms.respectInsertGeometry && !globalThis.__DISABLE_HOLDER_CLAMP__) {
  try {
    finTipGuard = makeFinishTipGuard(prms, calc.contourSegments || [], { backside: finBackside, stockPathSegments: calc.stockPathSegments });
  } catch { finTipGuard = null; }
}
const finStraightOk = (x, z0, z1) => {
  if (finTipGuard) {
    const n = Math.max(1, Math.ceil(Math.abs(z1 - z0) / 0.5 - 1e-9));
    for (let k = 1; k <= n; k++) if (finTipGuard.isForbidden(x, z0 + (z1 - z0) * (k / n))) return false;
  }
  return !(finLeftoverHits && finLeftoverHits([{ x, z: z0 }, { x, z: z1 }]));
};
const firstGcFinSeg = finPath.find(s => !s.isDegenerate);
// Výměna nástroje pro dokončování — jen pokud je nastaven jiný nástroj ze zásobníku
const finSlotIdx = (prms.finishingSlot !== null && prms.finishingSlot !== undefined) ? prms.finishingSlot : null;
const finSlotData = (finSlotIdx !== null && S.toolMagazine[finSlotIdx]) ? S.toolMagazine[finSlotIdx] : null;
// F dokončení podle cílového Ra (finishFeed.js) — jinak nastavené F.
const finRa = finishFeedFromRa(prms, finSlotData);
const finFeedSet = finishBaseFeed(prms, finSlotData);
// Slot bez vc/f (starší nebo importovaný zásobník) → hodnoty z panelu; jinak
// vyšlo `G96 Sundefined` / `F undefined` (audit 21. 11. 2026).
const slotNum = (v) => (parseFloat(v) > 0 ? v : null);
const finFeed  = finRa ? finRa.f : ((finSlotData && slotNum(finSlotData.f)) || finFeedSet);
const finSpeed = (finSlotData && slotNum(finSlotData.vc)) || prms.speed;
const finTipRf = parseFloat(finSlotData ? finSlotData.radius : prms.toolRadius) || 0;
// Snížené F oblouků (arcFeedComp.js) a vnitřních rohů (finishFeed.js): blok
// dostane přepočtené F a další řezný blok se vrátí na finFeed.
const finCornerK = cornerFeedFactor(prms);
// Strop = 3 × NASTAVENÉ F dokončení (před Ra) — stejně jako u hrubování (feedTuning TOTAL_MAX).
const finFeedW = (prms.arcFeedComp || finCornerK)
  ? makeArcFeedWriter(addNRaw, finFeed, finFeedSet > 0 ? ARC_FEED_MAX_FACTOR * finFeedSet : Infinity) : null;
const addN = finFeedW ? finFeedW.write : addNRaw;
// Sjezd/výjezd materiálem ve sdílených přejezdech (safeRapidTo) jede F dokončení.
if (typeof E.setMotionFeed === 'function') E.setMotionFeed(finFeed);
if ((prms.doFinishing || prms.finishOnly) && firstGcFinSeg) {
  addCmt('--- DOKONCOVANI ---');
  if (finSlotData) {
    const ctrl = prms.controlSystem;
    // Vřeteno a chlazení stojí při výměně nože — stejně jako při spojování
    // částí (gcodeMerge.js: M5/M9 před odjezdem, M3/M8 po výměně).
    addN(`M5${note('', 'Vřeteno STOP')}`);
    addN(`M9${note('', 'Chlazení VYP')}`);
    // Bezpečná poloha před výměnou
    // Po osách, ne šikmo: karusel nejdřív Z (nahoru z obrobku), soustruh
    // nejdřív X (retractAxes, controlDialect.js; uživatel 3. 12. 2026).
    const [ra1, ra2] = retractAxes(prms);
    const safe = { X: prms.safeX, Z: prms.safeZ };
    addN(`G0 ${ra1}${safe[ra1]}${note('', 'Výjezd do bezpečné polohy')}`);
    addN(`G0 ${ra2}${safe[ra2]}`);
    // Výměna ve stejném místě jako na začátku programu (hlavička, controlDialect.js):
    // revolver se nesmí otáčet jen na bezpečné poloze blízko dílu (audit 21. 11. 2026).
    // Heidenhain hlavička bod výměny nemá — zůstává bezpečná poloha.
    if (ctrl === 'sinumerik') {
      addN(`G75 ${ra1}${safe[ra1]}${note('', 'Najetí na pevný bod stroje')}`);
      addN(`G75 ${ra2}${safe[ra2]}`);
    } else if (ctrl === 'fanuc') addN(`G28 U0 W0${note('', 'Referenční bod')}`);
    // Sinumerik: STOPRE před výměnou – předzpracování nesmí předběhnout fyzickou
    // výměnu (stejně jako spojování částí, gcodeMerge.js; kontrola 1. 12. 2026).
    if (ctrl === 'sinumerik') addN('STOPRE');
    // Volání nástroje jako v hlavičce (toolCall.js): Sinumerik jménem, ostatní číslem slotu.
    addN(`${toolCallWord(ctrl, { name: finSlotData.name, num: finSlotData.slot }, { l6: !!prms.toolChangeL6 })}${note('', `Výměna na dokončovací nástroj T${finSlotData.slot}`)}`);
    addN(`G96 S${finSpeed}${ctrl === 'sinumerik' ? ` ${prms.machineType}` : ''}${note('', 'Řezná rychlost – dokončování')}`);
    addN(`M3${note('', 'Vřeteno CW')}`);
    addN(`M8${note('', 'Chlazení ZAP')}`);
  }
  // Nájezd pod úhlem entryAngle (úhel spodní strany destičky) —
  // G0 na přibližovací bod 2 mm v X a rampDz v Z mimo konturu,
  // G1 posuvem do startovního bodu kontury (gentle dotek).
  const finishApproachDx = 2;
  // Poloměr, na který špička ŘEŽE, je o rádius destičky pod středem —
  // střed jede po offsetu (kontura + R), materiál se odebírá po X−R.
  const finTipR = Math.max(parseFloat(prms.toolRadius) || 0, 0);
  // Strop záběru ROVNÉHO PRŮMĚRU: ten materiál nad hotovým tvarem ubírat
  // MÁ (proto vzniká), ale nejvýš o jednu hloubku třísky — nad ní už to
  // není dokončování, ale hrubování do neobrobené oblasti, a ta patří
  // druhému upnutí/nástroji.
  const finApCut = Math.abs(parseFloat(prms.depthOfCut) || 0) || 1;
  // PRAVIDLO 22 (uživatel 30. 11. 2026, přepínač `finishCapAllowance`):
  // dokončování ubere v průměru nejvýš 2× přídavek (aspoň 0,5 mm; +0,2 jako
  // v kontrole P22). Měří se PLOCHOU (ops/finishCap22.js), ne sloupcem —
  // sloupec hlídá místní maximum a se stropem 0,7 mm vynechával úseky, které
  // pravidlo splňují (+19 zbytků na dílech cik cak). Sloupcový strop zůstává ap.
  const finAllow = Math.max(parseFloat(prms.allowanceX) || 0, parseFloat(prms.allowanceZ) || 0)
    + (parseFloat(prms.finishAllowance) || 0);
  const finCap22 = prms.finishCapAllowance ? Math.min(finApCut, Math.max(2 * finAllow, 0.5) + 0.2) : null;
  const finMaxCut = finApCut;
  // Strop záběru NÁJEZDOVÉ RAMPY je jiný: ta má do plochy jen jemně
  // dosednout, takže smí ukrojit pouze přídavkovou slupku, kterou
  // dokončování stejně sundává. Kdyby platil strop rovného průměru,
  // projede rampa klínem, který po sobě nechalo zanoření hrubování
  // (nález uživatele: N2460 „zajelo se mi to do materiálu" — přes 1,2 mm
  // třísky celou délkou rampy).
  const finRampCut = Math.max(parseFloat(prms.allowanceX) || 0, parseFloat(prms.allowanceZ) || 0)
    + (parseFloat(prms.finishAllowance) || 0) + 0.05;
  // Tolerance pro otázku „stojí tu ještě materiál?". Zbytkový model
  // (`rapidStock`) se plní z průchodů (`noteCutPass`), a u těch, které
  // sledují konturu, registruje řez, jako by nástroj jel po HOTOVNÍ čáře,
  // ne po hrubovací offsetové — povrch pak hlásí až o přídavek níž, než
  // po hrubování reálně zůstal (naměřeno 27,044 místo 27,441 na oblouku
  // R6 dílu uživatele, rozdíl = přesně přídavek X). Bez téhle tolerance
  // rovný průměr skončí (nebo vůbec nezačne) o kus dřív, než má.
  const finTopEps = finRampCut;
  // Směr řezu: u backsidu se trasuje doprava (+Z), jinak doleva (−Z).
  const finDirZ = finBackside ? 1 : -1;
  // Hotovní offset kontury (obrobitelný i nedosažitelný dohromady) = mez,
  // kam smí STŘED špičky při dokončování. Nájezdová rampa i rovný výjezd
  // se o ni musí zastavit, jinak zajedou do hotového dílu (kontura, která
  // se za koncem řetězu nebo před jeho začátkem zvedá).
  const finProfileXAt = (z) => maxXOnSegsAt(
    [...(calc.finishOffsetPath || []), ...(calc.finishUnreachablePath || [])], z);
  const finAlw = Math.max(parseFloat(prms.allowanceX) || 0, parseFloat(prms.allowanceZ) || 0)
    + (parseFloat(prms.finishAllowance) || 0);
  // Kolik smí stát na začátku řetězu (víc → začátek se posune, viz níž
  // „ŘETĚZ NEZAČÍNÁ VE ZBYTKU"); totéž smí vzít nájezdová rampa.
  const finStartCut = finAlw + 0.2;
  // „Stojí před nástrojem na téhle Z-souřadnici ještě materiál?"
  // Měřeno z HOTOVNÍ KONTURY + PŘÍDAVKU, tedy z toho, co tam po hrubování
  // být MÁ — ne ze zbytkového modelu. Ten se u průchodů sledujících
  // konturu mýlí o přídavek (viz finTopEps), takže rovný průměr podle něj
  // končil dřív, než materiál doopravdy končí (na oblouku R6 dílu
  // uživatele o 1,3 mm před jeho offsetovou čárou). Kde kontura není
  // (za čelem dílu, za koncem polotovaru), rozhoduje zbytkový model.
  const finHasStockAt = (z, xTool) => {
    const prof = finProfileXAt(z);
    if (prof !== null) return prof > xTool - finAlw;
    const top = residualTopXAtZ(z);
    return top !== null && top > xTool - finTipR - finTopEps;
  };
  // Koridor nájezdové rampy je volný? Rampa jde ŠIKMO shora do plochy —
  // kdyby v ní stál materiál (kraj nedosažitelné oblasti, nevyhrubovaný
  // klín), vjela by do něj plnou hloubkou; a kdyby zasahovala pod hotovní
  // offset, zajela by do už obrobené plochy.
  // POZOR na cílový bod (t = 1): ten LEŽÍ na kontuře, takže materiál v jeho
  // Z-rovině je z definice — u čela k ose dokonce celé tělo dílu. Testovat
  // ho nemá smysl a zablokovalo by to úplně každý nájezd na čelo.
  const finRampClear = (x0, z0, x1, z1, cut) => {
    if (!rapidStock) return false;
    const N = 16;
    for (let k = 0; k < N; k++) {
      const t = k / N;
      const xMid = x0 + (x1 - x0) * t, zMid = z0 + (z1 - z0) * t;
      const prof = finProfileXAt(zMid);
      if (prof !== null && prof > xMid + 0.02) return false;
      const top = residualTopXAtZ(zMid);
      if (top !== null && top > xMid - finTipR + cut) return false;
    }
    return true;
  };
  // ROVNÝ PRŮMĚR NA ZAČÁTKU ŘETĚZU (zrcadlo `finRunOut`). Řetěz začíná tam,
  // kde předchozí kus kontury nešel udělat celý; před ním ale často ještě
  // stojí materiál. Místo šikmé rampy do bodu startu se dráha natáhne PROTI
  // směru řezu na téže hloubce, dokud z materiálu nevyjede — nástroj pak do
  // dílu vjede jeho HRANOU a rovným průměrem, přesně jak se soustruží ručně.
  // Jen u VÁLCOVÉHO úseku (přímka rovnoběžná se Z): rovný průměr je
  // pokračování válce. U oblouku nebo čela by vznikl cizí válcový pahýl,
  // tam zůstává rampa. Vrací Z začátku, nebo null (nedá se).
  const finRunInZ = (seg, tx, tz) => {
    if (!rapidStock || seg.type !== 'line' || Math.abs(seg.p2.x - seg.p1.x) > 0.05) return null;
    const xCut = tx - finTipR;
    for (let d = 0.5; d <= 400; d += 0.5) {
      const zRaw = tz - finDirZ * d;
      const z = clipZGc(zRaw);
      if (Math.abs(z - zRaw) > 1e-6) return null;                // useknuto limitem
      const prof = finProfileXAt(z);
      if (prof !== null && prof > tx + 0.02) return null;         // kontura se zvedá
      const top = residualTopXAtZ(z);
      if (top !== null && top > xCut + finMaxCut) return null;    // moc velký záběr
      // Hrana materiálu = volné CELÉ okno nosu, ne jen sloupec pod středem
      // (pravidlo 15, nájezd svisle jen na hotovo — uživatel 22. 11. 2026):
      // kulatá R10 sjížděla svisle vedle hrany a bokem nosu brala 0,79 mm
      // (round-r10-finish-steep-arc `N910 G1 X18.743`, přídavek 0).
      const noseM = finMatX(z, finTipR);
      if (noseM !== null && noseM > tx + finAlw + 0.02) continue;
      if (!finHasStockAt(z, tx)) return d < 0.7 || !finStraightOk(tx, tz, z) ? null : z;   // hrana materiálu (a držák)
    }
    return null;
  };
  // NÁJEZD NA ZAČÁTEK ŘETĚZU. Svislý dosednutí v X (dřívější chování pro
  // navazující řetězy) končí bodovým dotykem na hotové ploše — v reálu tam
  // zůstane ryska. Najíždí se proto rampou ZE STRANY, ODKUD SE ŘEŽE (u
  // backsidu zleva), aby nástroj do materiálu vjel ve směru řezu. Když
  // koridor rampy volný není, zůstává svislý dojezd (bezpečnost > povrch).
  const finLeadIn = (seg, tx, tz, withFeed) => {
    const zIn = finRunInZ(seg, tx, tz);
    if (zIn !== null) {
      // Cíl leží ZA hranou materiálu (vzduch), takže se tam smí rychloposuv.
      safeRapidTo(tx, zIn, false, !withFeed);
      simCounter += 1;
      addN(`G1 X${xDia(tx)} Z${tz.toFixed(3)}${withFeed ? ` F${finFeed}` : ''}${note('', 'Rovný průměr (nájezd hranou materiálu)')}`, simCounter);
      setPos(tx, tz);
      return;
    }
    return finLeadInRamp(tx, tz, withFeed);
  };
  // ── RAMPA JEN TAM, KDE ŘEŽE (pravidlo 5, 9. 10. 2026) ──────────────────
  // Přibližovací bod rampy leží `finishApproachDx` (2 mm) nad cílem. Při
  // malém úhlu zanoření (polygon 5°) je rampa 22,9 mm dlouhá a jede skoro
  // celá vzduchem souběžně s materiálem — nájezd na střed čela z Z 23,26
  // a návrat za nedosažitelný zápich `G0 Z6.860` + `G1 X15.400 Z-16.000` nad
  // celou hotovou plošinou. Rampa proto začne v prvním bodě TÉŽE přímky
  // (od cíle zpět), kde má nos pod sebou celou Vůli X a v pásu Vůle Z před
  // sebou i za sebou nic výš (hotová kontura + přídavek, stojící zbytek) —
  // tam smí rychloposuv jako na přibližovací bod. Žádný svislý posuv navíc:
  // ten by skončil těsně nad materiálem a dosedl by svisle (ryska, test
  // `cam-finish-holder` — nález uživatele na part-14). Rampa zůstane aspoň
  // průměr nosu (min. 1 mm), ať se na hotovou plochu dosedá ze strany.
  // Zkrácená rampa leží uvnitř prověřené (`finRampClear`). Jen když to
  // ušetří aspoň 3 mm posuvu (mez kontroly P5) — u rampy 45° (2,8 mm) se
  // nic neušetří. Klíč plátku `finishRampFromContact`.
  const finIns = getInsert(prms);
  const finRampShort = finIns.finishRampFromContact;
  const finClr = stockClearances(prms);
  const finMatX = (z0, w) => {
    // Nejvyšší X středu nosu, kde se v Z-okně z0 ± w dotkne materiálu.
    let m = null;
    for (let k = -4; k <= 4; k++) {
      const z = z0 + w * k / 4;
      const prof = finProfileXAt(z);
      if (prof !== null && (m === null || prof + finAlw > m)) m = prof + finAlw;
      const top = residualTopXAtZ(z);
      if (top !== null && (m === null || top + finTipR > m)) m = top + finTipR;
    }
    return m;
  };
  const finRampStart = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const w = finTipR + finClr.z;
    for (let d = Math.max(1, 2 * finTipR); d < len - 0.5; d += 0.1) {
      const t = 1 - d / len;
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const m = finMatX(z, w);
      if (m === null || m + finClr.x < x - 1e-6) return len - d >= 3 ? { x, z } : null;
    }
    return null;
  };
  const finLeadInRamp = (tx, tz, withFeed) => {
    // PŘIBLIŽOVACÍ BOD VE VZDUCHU (pravidlo 15 — nájezd svisle jen na hotovo,
    // uživatel 22. 11. 2026). Rychloposuv k němu poslední kus dojede svisle
    // POSUVEM; stál-li nad ním materiál, šel ten sjezd do něj kolmo (part-24
    // polygon `N750 G1 X16.489` 0,34 mm při přídavku 0,2 a stropu plátku 15°).
    // Bod se proto posune dál po TÉŽE přímce rampy, dokud nos nemá materiál
    // pod sebou — do materiálu pak vjede rampa pod úhlem plátku.
    // Posunutý bod musí unést i DRŽÁK (pravidlo 2): na celé rampě se ptá
    // `finLeftoverHits` (držák ve zbytku) a `finTipGuard` (zakázaná poloha).
    // Bez toho kulatá R10 s bodem 8,5 mm nad cílem drhla držákem 0,6 mm²
    // (round-r10-finish-steep-arc). Nejde-li to, zůstává původní nájezd.
    // Svislý sjezd na (x, z) je v pořádku, když jde do materiálu (sloupec pod
    // nosem) nejvýš o Přídavek na hotovo a plátek kolmo smí (strop zanoření
    // ≥ 89°, kulatá); jinak (polygon) jen vzduchem. Jen tam se bod posouvá —
    // zbytečný posun stál kolizi držáku s offsetovou čarou
    // (holder-casting-slanted-face, 1,3 mm²).
    const finVertLim = (finIns.plungeAngleMaxDeg ?? 0) >= 89 ? finAlw : 0;
    const airAt = (x, z) => {
      const top = residualTopXAtZ(z);
      // 0,1 mm: setinový svislý dotek (holder-casting 0,066 mm) se nehlídá.
      return top === null || top - (x - finTipR) <= finVertLim + 0.1;
    };
    const zAt = (dx) => clipZGc(tz - finDirZ * dx / Math.tan(entryRadGc));
    const holderOkAt = (dx) => {
      const x0 = tx + dx, z0 = zAt(dx);
      if (finTipGuard && finTipGuard.isForbidden(x0, z0)) return false;
      return !(finLeftoverHits && finLeftoverHits([{ x: x0, z: z0 }, { x: tx, z: tz }]));
    };
    let appDx = finishApproachDx;
    // Svislý nájezd (upichovák 90°) je svislý celý — posun bodu by jen
    // prodloužil posuv vzduchem (part-16 `G0 X8.000` místo X3,534).
    const rampSlanted = entryRadGc < (89 * Math.PI) / 180;
    if (rampSlanted && !airAt(tx + appDx, zAt(appDx))) {
      let d = appDx + 0.5;
      while (d <= finishApproachDx + 8 && !airAt(tx + d, zAt(d))) d += 0.5;
      // …a delší rampa musí projít i koridorem níž (`finRampClear`) — jinak
      // by emise spadla do svislého dosednutí (lathe-zigzag-left-10 `N4620`).
      // Mez rozsahu Z (`clipZGc`) by z delší rampy udělala SVISLÝ sjezd
      // (part-16 čelo: `G0 X8.000` → `G1 X0.000 Z347.176`) — pak ne.
      const unclipped = Math.abs(zAt(d) - (tz - finDirZ * d / Math.tan(entryRadGc))) < 1e-6;
      if (d <= finishApproachDx + 8 && unclipped && holderOkAt(d)
        && finRampClear(tx + d, zAt(d), tx, tz, finStartCut)) appDx = d;
    }
    const zApp = zAt(appDx);
    const xApp = tx + appDx;
    // Náhradou za rampu je SVISLÝ sjezd do cíle, a ten smí vzít až
    // `finStartCut` (začátek řetězu se posouvá až nad tím). Rampa se proto
    // nezahazuje kvůli slupce, kterou by svislý sjezd vzal stejně — jen
    // kolmo (pravidlo 15). Nález uživatele 30. 10. 2026, Ú2 zleva:
    // hrubovací rampa 15° nechala v koridoru ~0,4 mm → `G1 X14.489` kolmo.
    if (finRampClear(xApp, zApp, tx, tz, finStartCut)) {
      // Nájezd na přibližovací bod s kontrolou kolize — přímá diagonála
      // z bezpečné polohy může u členité kontury proříznout offset.
      const p = finRampShort ? finRampStart(xApp, zApp, tx, tz) : null;
      safeRapidTo(p ? p.x : xApp, p ? p.z : zApp, false, !withFeed);
      simCounter += 1;
      addN(`G1 X${xDia(tx)} Z${tz.toFixed(3)}${withFeed ? ` F${finFeed}` : ''}`, simCounter);
      setPos(tx, tz);
      return;
    }
    // touch: cíl leží na kontuře — poslední vůli dojet posuvem.
    // forceUp: VŽDY výjezd nad polotovar + přejezd Z + najetí, nikdy
    // diagonála přes hlídanou zónu (rampa se zahodila právě proto, že
    // koridor k cíli není čistý).
    safeRapidTo(tx, tz, true, true);
    if (withFeed) { simCounter += 1; addN(`G1 X${xDia(tx)} Z${tz.toFixed(3)} F${finFeed}`, simCounter); setPos(tx, tz); }
  };
  // ROVNÝ PRŮMĚR NA KONCI ŘETĚZU. Řetěz končí tam, kde další kus kontury
  // není celý dosažitelný — a ten se podle pravidla „celý, nebo vůbec"
  // vynechává. Zbylý materiál před nástrojem se místo toho dobere přímým
  // pohybem v ose Z na téže hloubce: vznikne rovný průměr, ne pahýl
  // uprostřed rádiusu. Jede se, dokud před nástrojem stojí materiál a
  // dokud se pod dráhou nezvedá kontura (zajetí do hotového dílu).
  //
  // CELÝ, NEBO VŮBEC i tady: rovný průměr má smysl jen tehdy, když z
  // materiálu skutečně VYJEDE. Zastavení o strop záběru nebo o limit
  // rozsahu by po sobě nechalo pahýl uprostřed materiálu — horší než
  // neudělat nic. Proto se celá trasa nejdřív prověří a teprve pak emituje.
  const finRunOut = () => {
    if (!rapidStock || cur.x === null) return;
    const x = cur.x, xCut = cur.x - finTipR;
    // Konec rozsahu Z (ruční 📐 i stěna nad X max, pravidlo 12): střed nejdál
    // o to, kam plátek sahá ve směru jízdy, před ním — jinak by nos kulaté sáhl
    // do materiálu nad stropem (R 10, X max 22: X 24,8) nebo do sousední,
    // ještě neobrobené části.
    const extR = insertExtent(prms);
    const wallLimZ = Number.isFinite(calc.rangeEndZ)
      ? calc.rangeEndZ - finDirZ * (finDirZ < 0 ? extR.zNeg : extR.zPos) : null;
    // ZA ČELEM DÍLU (kontura tam není) rozhoduje o materiálu zbytkový model
    // s tolerancí `finTopEps` — a ten u upichováku řeže jen stopou rohu (±R
    // v Z), čepel je ale širší: mezi zanořeními v něm stojí fantomové plošky.
    // Rovný průměr pak jel 4,5 mm vzduchem (part-17 `N5680`, 18. 12. 2026,
    // průchod nožů čelně). Delší za čelem se proto vydá, jen když opravdu ubere —
    // aspoň 0,01 mm² na mm (míra P5 kontroly); výška z nižšího z obou modelů
    // (plánovací řeže celou destičkou, ale stojí o vůli výš), minus 0,1 mm
    // na nepřesnost modelů.
    let zEnd = null, cuts = false, area = 0;
    for (let d = 0.5; d <= 400; d += 0.5) {
      const zRaw = cur.z + finDirZ * d;
      const z = clipZGc(zRaw);
      if (Math.abs(z - zRaw) > 1e-6) return;                    // useknuto limitem
      if (wallLimZ !== null && finDirZ * (z - wallLimZ) > 1e-6) return;   // konec rozsahu Z
      const prof = finProfileXAt(z);
      if (prof !== null && prof > x + 0.02) return;             // kontura se zvedá
      const top = residualTopXAtZ(z);
      if (top !== null && top > xCut + finMaxCut) return;        // moc velký záběr
      if (!finHasStockAt(z, x)) { zEnd = z; break; }             // vyjel z materiálu
      const topP = planResidualTopXAtZ ? planResidualTopXAtZ(z) : null;
      const topM = top === null ? null : topP === null ? top : Math.min(top, topP);
      if (prof !== null) cuts = true;
      else if (topM !== null && topM > xCut + 0.1) area += (topM - xCut - 0.1) * 0.5;
    }
    if (zEnd === null || Math.abs(zEnd - cur.z) < 0.2) return;
    // Jen DELŠÍ než 3 mm (P5 kratší za vzduch nepočítá): krátký výjezd vyvádí
    // nos z hrany materiálu, kterou smyčka výš neměří (round-r10-finish-steep-arc:
    // bez 0,5 mm výjezdu následoval „Výjezd materiálem posuvem").
    if (!cuts && Math.abs(zEnd - cur.z) > 3 && area < 0.01 * Math.abs(zEnd - cur.z)) return;   // za čelem nic neubere
    if (!finStraightOk(x, cur.z, zEnd)) return;                  // držák (pravidlo 2)
    simCounter += 1;
    addN(`G1 X${xDia(x)} Z${zEnd.toFixed(3)}${note('', 'Rovný průměr (zbytek nejde dokončit celý)')}`, simCounter);
    setPos(x, zEnd);
  };
  // ── STROP HLOUBKY DOKONČOVACÍHO ŘEZU ──────────────────────────────
  // Dokončovací dráha jede po hotovní čáře a počítá s tím, že hrubování
  // před ní nechalo jen přídavek. Kde hrubování NEDOSÁHLO (konec průchodů
  // u nedosažitelné oblasti, klín mezi schody), stojí materiálu mnohem víc
  // a dokončovací úsek ho projede plnou hloubkou: na dílu uživatele
  // ubral jeden válec 68,6 mm² místo očekávaných ~40, z toho 29 mm² na
  // posledních 4 mm — tříska až 14 mm dokončovacím nožem. A odjezd z
  // takového konce pak musí ven skrz materiál posuvem.
  // Úsek se proto uřízne tam, kde materiál překročí hloubku třísky (ap):
  // dokončí se to, co je připravené, zbytek patří další operaci.
  const finSegSamples = (s) => {
    const pts = [], N = s.type === 'line'
      ? Math.max(2, Math.ceil(Math.hypot(s.p2.x - s.p1.x, s.p2.z - s.p1.z) / 0.5 - 1e-9))
      : 24;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      if (s.type === 'line') pts.push({ t, x: s.p1.x + (s.p2.x - s.p1.x) * t, z: s.p1.z + (s.p2.z - s.p1.z) * t });
      else {
        let sA = s.startAngle, eA = s.endAngle;
        if (s.dir === 'G2' && eA > sA) eA -= 2 * Math.PI;
        if (s.dir === 'G3' && eA < sA) eA += 2 * Math.PI;
        const a = sA + (eA - sA) * t;
        pts.push({ t, x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r });
      }
    }
    return pts;
  };
  const finDeepCut = (s) => {
    const pts = finSegSamples(s);
    for (const p of pts) {
      const top = residualTopXAtZ(p.z);
      if (top !== null && top > p.x - finTipR + finMaxCut) return p;
    }
    return null;
  };
  if (rapidStock) {
    const kept = [];
    let breakNext = false, finDeepTrimmed = 0;
    const finDeepZones = [];
    // Pravidlo 22: průměrná tloušťka úseku plochou (materiál před nosem), viz ops/finishCap22.js.
    const cap22 = finCap22 !== null
      ? makeFinCap22({ rapidStock, rapidFoot, partLoop: offsetSilhouetteLoop(calc.contourSegments), cap: finCap22 })
      : null;
    // Dokončení na víc drah (ops/finishMulti22.js): krok 2× přídavek, dráhy
    // jen tam, kudy smí jet nos (osa, meze Z, držák ve zbytku).
    const multiStep = finCap22 !== null ? finCap22 - 0.2 : 0;
    const multiOk = (pts) => pts.every(p => p.x > 1 && Math.abs(clipZGc(p.z) - p.z) < 1e-6)
      && !(finLeftoverHits && finLeftoverHits(pts));
    let multiCount = 0;
    const multiPartLoop = offsetSilhouetteLoop(calc.contourSegments);
    // Vjezd nesmí stopou nosu zajet do dílu (přídavek 0,02 na numeriku).
    const multiPartHit = (pts) => {
      if (!multiPartLoop || !rapidFoot) return true;
      try { return Math.abs(polyArea(polyIntersect([multiPartLoop], toolSweep(rapidFoot, pts)))) > 0.02; } catch { return true; }
    };
    for (const seg of finPath) {
      if (seg.isDegenerate) continue;
      let hit = finDeepCut(seg);
      let zone22 = null;
      if (!hit && cap22) {
        const pts = finSegSamples(seg);
        // Roh čela u osy (výjimka) se plochou neměří.
        const multi = pts.every(p => p.x > 1) && cap22.over(pts)
          ? planMulti22({ seg, samples: finSegSamples, cap22, step: multiStep, tipR: finTipR,
            partLoop: offsetSilhouetteLoop(calc.contourSegments), okPts: multiOk, partHit: multiPartHit })
          : null;
        if (multi) {
          // Posunuté dráhy = samostatné řetězce bez rovného průměru, pak úsek na
          // hotovo s vlastním nájezdem; další úsek na něj navazuje jako dřív.
          multi.groups.forEach((grp, gi) => {
            const last = gi === multi.groups.length - 1;
            grp.forEach((s, si) => kept.push({ ...s, chainBreak: si === 0, multi22: true, noRunOut: !last && si === grp.length - 1 }));
          });
          multiCount += multi.groups.length - 1;
          breakNext = false;
          continue;
        }
        if (pts.every(p => p.x > 1) && cap22.over(pts)) {
          hit = { ...pts[Math.floor(pts.length / 2)], t: 0 };
          // Zóna = celý vynechaný úsek (vynechá se celý, t = 0).
          const zs = pts.map(p => p.z), xs = pts.map(p => p.x);
          zone22 = { zLo: Math.min(...zs), zHi: Math.max(...zs), x: Math.min(...xs) - finTipR };
        } else cap22.take(pts);
      }
      const out = { ...seg };
      if (breakNext) { out.chainBreak = true; breakNext = false; }
      if (!hit) { kept.push(out); continue; }
      finDeepTrimmed++;
      breakNext = true;
      finDeepZones.push(zone22 || { zLo: hit.z - 1, zHi: hit.z + 1, x: hit.x - finTipR });
      // Oblouk se nepůlí (pravidlo „celý, nebo vůbec"), přímka se zkrátí
      // na poslední místo, kde je tříska ještě v mezích.
      if (seg.type !== 'line' || hit.t < 1e-6) continue;
      const t = Math.max(0, hit.t - 0.5 / Math.max(1, Math.hypot(seg.p2.x - seg.p1.x, seg.p2.z - seg.p1.z)));
      const p2 = { x: seg.p1.x + (seg.p2.x - seg.p1.x) * t, z: seg.p1.z + (seg.p2.z - seg.p1.z) * t };
      if (Math.hypot(p2.x - seg.p1.x, p2.z - seg.p1.z) < 0.2) continue;   // zbyl by pahýl
      out.p2 = p2;
      kept.push(out);
    }
    if (multiCount > 0) {
      finPath = kept;
      S.genNotes.push({ type: 'warning', msg: `Dokončování (pravidlo 22): ${multiCount} dráh(y) navíc — kde by dokončení vzalo víc než 2× přídavek, jede napřed po kontuře posunuté o ${multiStep.toFixed(2)} mm (nejvýš ${MULTI22_MAX_PASSES} dráhy) a pak na hotovo.` });
    }
    if (finDeepTrimmed > 0) {
      dropStubChains(kept, offsetSilhouetteLoop(calc.contourSegments), prms);
      finPath = kept;
      S.genNotes.push(finCap22 !== null
        ? { type: 'warning', zones: finDeepZones, msg: `Dokončování (pravidlo 22): ${finDeepTrimmed} úsek(ů) zkráceno/vynecháno — hrubování tam nechalo víc než 2× přídavek (strop ${finCap22.toFixed(2)} mm), nebo víc než hloubku třísky (ap ${finApCut} mm). Dohrubujte to (jiné upnutí/nástroj) a pusťte dokončování znovu.` }
        : { type: 'warning', msg: `Dokončování: ${finDeepTrimmed} úsek(ů) zkráceno/vynecháno — hrubování tam nechalo víc materiálu než hloubku třísky (ap ${finMaxCut} mm), dokončovací nůž by ho bral naráz. Dohrubujte to (jiné upnutí/nástroj) a pusťte dokončování znovu.` });
    }
  }
  // ── ŘETĚZ NEZAČÍNÁ VE ZBYTKU (30. 9. 2026) ─────────────────────────────
  // Nájezd na začátek řetězu hlídá zbytek jen v KORIDORU RAMPY (`finRampClear`).
  // Když rampa neprojde, sjede se svisle (`finLeadInRamp`, „bezpečnost >
  // povrch") — a to i tehdy, když v cílovém bodě stojí víc než přídavek:
  // dokončovací nůž se pak zanoří kolmo do klínu, který hrubování nechalo
  // u stěny, kam se nevejde držák.
  // Nález: `holder-casting-slanted-face` — pata kužele v údolí pod šikmým
  // čelem, `G1 X11.084` na Z 102,88 do zbytku 1,14 mm (přídavek 0); dřív
  // totéž v druhém údolí (`G1 X11.543`, 0,31 mm), hlídá `tests/cam-finish-holder`.
  // Začátek řetězu se proto posune po PŘÍMCE tam, kde zbytek klesne na
  // přídavek; oblouk se nepůlí (celý, nebo vůbec) — vynechá se a řetěz
  // začne dalším úsekem. Mez je přídavek + 0,2 mm — rozlišení modelu zbytku,
  // totéž, s čím měří test. Přísnější mez rampy (`finRampCut`, +0,05) tu
  // posouvala začátek i kvůli zbytku 0,12 mm (díl uživatele 2026-07-07 (3)).
  if (rapidStock) {
    const startCut = finStartCut;
    // Začátek nesmí ležet ani POD offsetem jiné části dílu (nedosažitelná
    // strmá stěna, tečkovaně): hotovní offset ji vynechá (pravidlo 15), takže
    // úsek po dně pokračuje až pod patu stěny a svislý nájezd na něj by do
    // stěny zajel. Dosud to krýl klín u stěny (zbytek posunul začátek), bez
    // něj karusel `G1 Z66` zajel 5,7 mm² do dílu (11. 11. 2026).
    // Měří se KRUŽNICE NOSU proti obrysu dílu (vzdálenost středu od kontury
    // < R − 0,05), ne výška offsetu v jednom Z: na čele (svislá plocha) je
    // offset v tom Z vrch čela a „pod offsetem" by byl každý bod čela —
    // dokončování by čelo k ose vynechalo (part-1: start X31 místo X0).
    const partLoopF = offsetSilhouetteLoop(calc.contourSegments);
    const noseInPart = (x, z) => {
      if (!partLoopF || partLoopF.length < 3 || !(finTipR > 0)) return false;
      const lim = finTipR - 0.05;
      for (let k = 0; k < partLoopF.length; k++) {
        const a = partLoopF[k], b = partLoopF[(k + 1) % partLoopF.length];
        const ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez;
        const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / L2)) : 0;
        if (Math.hypot(x - (a.x + ex * t), z - (a.z + ez * t)) < lim) return true;
      }
      return false;
    };
    // Pravidlo 22: nájezd na začátek řetězu bere i BOKEM nosu — zbytek, který
    // stojí hned vedle (vynechaný úsek), sloupec pod středem nevidí. Měří se
    // plochou svislý nájezd (ops/finishCap22.js) — od vršku zbytku nad tím
    // místem, nejméně z přibližovacího bodu (finishApproachDx). Nad sloupcem
    // zbytku sjíždí dokončení posuvem celou jeho výšku (karusel cik cak
    // `N5580 G1 Z196`: 52 mm, v průměru 1,58 mm při stropu 0,7).
    const cap22Start = finCap22 !== null
      ? makeFinCap22({ rapidStock, rapidFoot, partLoop: offsetSilhouetteLoop(calc.contourSegments), cap: finCap22 })
      : null;
    const approachL = finishApproachDx;
    const zones22 = [];
    const deepAt = (x, z) => {
      if (noseInPart(x, z)) return true;
      const top = residualTopXAtZ(z);
      if (top !== null && top > x - finTipR + startCut) return true;
      // Nájezd jede svisle nad přibližovacím bodem (o finishApproachDx proti
      // směru jízdy) a pak rampou do cíle — měří se ta dráha.
      const zA = z - finDirZ * approachL;
      const topR = cap22Start ? residualTopXAtZ(zA) : null;
      const xFrom = Math.max(x + approachL, topR !== null ? topR + finTipR + 1 : -Infinity);
      if (cap22Start && x > 1 && cap22Start.over([{ x: xFrom, z: zA }, { x: x + approachL, z: zA }, { x, z }])) {
        zones22.push({ zLo: z - 1, zHi: z + 1, x: x - finTipR });
        return true;
      }
      return false;
    };
    const kept = [];
    let atStart = true, finStartTrimmed = 0;
    for (const seg of finPath) {
      if (seg.isDegenerate) continue;
      if (seg.chainBreak) atStart = true;
      if (!atStart) { kept.push(seg); continue; }
      // Dráhy pravidla 22 na víc průchodů: začátek je spočítaný proti zbytku,
      // který odebraly dráhy před ním (model zbytku tady o nich neví).
      if (seg.multi22) { kept.push(seg); atStart = false; continue; }
      const sp = segStartPoint(seg);
      if (!deepAt(sp.x, sp.z)) { kept.push(kept.length > 0 ? { ...seg, chainBreak: true } : seg); atStart = false; continue; }
      finStartTrimmed++;
      if (seg.type === 'line') {
        const L = Math.hypot(seg.p2.x - seg.p1.x, seg.p2.z - seg.p1.z);
        const n = Math.max(2, Math.ceil(L / 0.25 - 1e-9));
        let t = null;
        for (let k = 1; k <= n; k++) {
          const u = k / n;
          if (!deepAt(seg.p1.x + (seg.p2.x - seg.p1.x) * u, seg.p1.z + (seg.p2.z - seg.p1.z) * u)) { t = u; break; }
        }
        if (t !== null && (1 - t) * L >= 0.2) {
          const p1 = { x: seg.p1.x + (seg.p2.x - seg.p1.x) * t, z: seg.p1.z + (seg.p2.z - seg.p1.z) * t };
          kept.push({ ...seg, p1, chainBreak: true });
          atStart = false;
          continue;
        }
      }
      // Úsek vypadl celý — řetěz začne až dalším (atStart zůstává).
    }
    if (finStartTrimmed > 0) {
      dropStubChains(kept, offsetSilhouetteLoop(calc.contourSegments), prms);
      finPath = kept;
      S.genNotes.push({ type: 'warning', msg: `Dokončování: ${finStartTrimmed} řetěz(ů) začíná dál — na původním začátku stojí po hrubování víc než přídavek (klín, kam se nevejde držák) a nájezd by se do něj zanořil kolmo.` });
      // deepAt se volá po 0,25 mm podél úseku — sousední zóny sloučit v jednu.
      const z22 = [];
      for (const zn of zones22.sort((p, q) => p.zLo - q.zLo)) {
        const lastZ = z22[z22.length - 1];
        if (lastZ && zn.zLo <= lastZ.zHi + 1e-6) { lastZ.zHi = Math.max(lastZ.zHi, zn.zHi); lastZ.x = Math.min(lastZ.x, zn.x); } else z22.push({ ...zn });
      }
      if (z22.length) S.genNotes.push({ type: 'warning', zones: z22, msg: `Dokončování (pravidlo 22): nájezd na začátek řetězu by vzal víc než 2× přídavek (strop ${finCap22.toFixed(2)} mm) — začátek posunut, zbytek vynechán. Dohrubujte ho a pusťte dokončování znovu.` });
    }
  }
  const finSegs = finPath.filter(s => !s.isDegenerate);
  const finCorners = finCornerK ? innerCornerFlags(finSegs, finTipRf, offsetSilhouetteLoop(calc.contourSegments)) : null;
  finSegs.forEach((seg, idx) => {
    // chainBreak = samostatný řetěz (mezi konturami nic nenavazuje) —
    // najet na jeho začátek místo řezného přejezdu mezerou.
    if (idx === 0 || seg.chainBreak) {
      const sp = segStartPoint(seg);
      finLeadIn(seg, sp.x, sp.z, idx === 0);
    }
    if (seg.type === 'line') {
      // Vnitřní roh: posledních / prvních rε sníženým F (finishFeed.js).
      const fc = finCorners && finCorners[idx];
      const pieces = fc ? splitLineAtCorners(seg, fc.before, fc.after, Math.max(finTipRf, 0.5)) : [{ ...seg.p2, slow: false }];
      for (const p of pieces) {
        const line = `G1 X${xDia(p.x)} Z${p.z.toFixed(3)}`;
        simCounter += 1;
        if (p.slow) finFeedW.writeArc(line, finCornerK, simCounter); else addN(line, simCounter);
        setPos(p.x, p.z);
      }
    } else {
      simCounter += 10;
      const eXv = seg.cx + Math.sin(seg.endAngle) * seg.r;
      const eZv = seg.cz + Math.cos(seg.endAngle) * seg.r;
      const arcLine = `${flipArc(seg.dir)} X${xDia(eXv)} Z${eZv.toFixed(3)} ${arcR(arcSignedR({ ...seg, x2: eXv, z2: eZv }))}`;
      if (finFeedW) finFeedW.writeArc(arcLine, prms.arcFeedComp ? arcFeedFactor(seg) : null, simCounter);
      else addN(arcLine, simCounter);
      setPos(eXv, eZv);
    }
    // Konec řetězu (další úsek je samostatný ostrov, nebo už žádný není).
    const next = finSegs[idx + 1];
    // Odskok od čela (`departure`, ops/finish.js) už je ve vzduchu — za ním nic.
    if ((!next || next.chainBreak) && !seg.departure && !seg.noRunOut) finRunOut();
  });
  // Odjezd z dílu VŽDY přes výjezd v X a teprve pak přejezd v Z (`forceUp`),
  // nikdy diagonálou — stejný důvod jako u konce hrubování: je to poslední
  // pohyb programu a šikmý pohyb přes celý díl je zbytečné riziko.
  safeRapidTo((parseFloat(prms.safeX) || 0) / (prms.mode === 'DIAMON' ? 2 : 1),
    parseFloat(prms.safeZ) || 0, false, true);
}
}

// PAHÝL ŘETĚZU: vyřazený úsek uprostřed řetězu (držák ve zbytku, tříska nad
// ap — oblouk „celý, nebo vůbec", začátek ve zbytku) nechá zbytek, který se
// hotového tvaru dotkne nanejvýš na 0,2 mm (nos dál než R + 0,02) — nic nedokončí,
// jen sloupne kus přídavku a vyjede posuvem vzduchem (part-17 po obálce
// upichováku 31. 10. 2026: `N5600 G1 X28.129` → `N5630 G1 X32.190`, 3,9 mm
// vzduchem). Takový řetěz odpadá celý. Mění `path` na místě.
function dropStubChains(path, partLoop, prms) {
  if (!partLoop || partLoop.length < 3 || path.length === 0) return;
  const rTip = Math.max(0, parseFloat(prms.toolRadius) || 0);
  // Upichovák dokončuje i ZADNÍM rádiusem (obálka, ops/finish.js): obrys dna
  // sahá od nosu o rovnou část `flatSpanZ` na stranu těla. Sražení u bodu 10
  // (`projekt_2026-10-31`) řeže jen zadní roh — nos je od kontury 0,9 mm.
  const span = getInsert(prms).flatSpanZ || 0;
  const bodyDir = prms.roughingSide === 'left' ? -1 : 1;
  const distToPart = (p) => {
    let m = Infinity;
    for (let i = 0; i < partLoop.length; i++) {
      const a = partLoop[i], b = partLoop[(i + 1) % partLoop.length];
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2)) : 0;
      m = Math.min(m, Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz));
    }
    return m;
  };
  // Délka, po kterou řetěz jede po hotovém tvaru (vzorky po ≤ 0,05 mm).
  // Dotyk v jediném bodě nestačí: pahýl končí tam, kde začínal vyřazený
  // oblouk, a ten na kontuře leží.
  const onPartLen = (s) => {
    const pts = [];
    if (s.type === 'line') {
      const n = Math.max(1, Math.ceil(Math.hypot(s.p2.x - s.p1.x, s.p2.z - s.p1.z) / 0.05 - 1e-9));
      for (let k = 0; k <= n; k++) pts.push({ x: s.p1.x + (s.p2.x - s.p1.x) * k / n, z: s.p1.z + (s.p2.z - s.p1.z) * k / n });
    } else {
      let sA = s.startAngle, eA = s.endAngle;
      if (s.dir === 'G2' && eA > sA) eA -= 2 * Math.PI;
      if (s.dir === 'G3' && eA < sA) eA += 2 * Math.PI;
      const n = Math.max(2, Math.min(400, Math.ceil(s.r * Math.abs(eA - sA) / 0.05 - 1e-9)));
      for (let k = 0; k <= n; k++) {
        const a = sA + (eA - sA) * (k / n);
        pts.push({ x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r });
      }
    }
    const nSpan = span > 0 ? Math.ceil(span / 0.1 - 1e-9) : 0;
    const on = (p) => {
      for (let j = 0; j <= nSpan; j++)
        if (distToPart({ x: p.x, z: p.z + bodyDir * (nSpan ? span * j / nSpan : 0) }) <= rTip + 0.02) return true;
      return false;
    };
    let len = 0, prev = on(pts[0]);
    for (let k = 1; k < pts.length; k++) {
      const cur = on(pts[k]);
      if (prev && cur) len += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
      if (len >= 0.2) return len;   // stačí na rozhodnutí
      prev = cur;
    }
    return len;
  };
  const chains = [];
  path.forEach((s, i) => { if (i === 0 || s.chainBreak) chains.push([]); chains[chains.length - 1].push(s); });
  const live = chains.filter(c => {
    // Dráha navíc pravidla 22 (ops/finishMulti22.js) jede posunutá od dílu
    // schválně — hotového tvaru se nedotkne, a přesto pahýl není.
    if (c.some(q => q.multi22 && q.noRunOut)) return true;
    let len = 0;
    for (const q of c) { len += onPartLen(q); if (len >= 0.2) return true; }
    return false;
  });
  if (live.length === chains.length) return;
  path.length = 0;
  live.forEach((c, i) => c.forEach((s, j) => path.push(j === 0 && i > 0 ? { ...s, chainBreak: true } : s)));
}
