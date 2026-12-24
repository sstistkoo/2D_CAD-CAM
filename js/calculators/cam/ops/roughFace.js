// ČELNÍ HRUBOVÁNÍ (osa X od povrchu k ose/kontuře) — generátor průchodů.

import { getInsert } from '../inserts/index.js';
import { topXOnLoop, rapidFeedGap, quantizeUp, isAngleBetween, intersectVerticalLineSegment, intersectVerticalLineArc, samplePartingEnvelope, stockClearances, stockClearanceIsZero } from '../camMath.js';
import { offsetStockLoop, stockPlanLoop, insertBodyZ, insertExtent, toolFootprint, toolFootprintVisual } from '../materialRemoval.js';
import { insertReachZ } from '../toolEnvelope.js';
import { SKIM_MIN_LAYER } from './shared.js';
import { guardInsertFace } from './face/insertGuard.js';
import { makeEnforceLayerDepth } from './face/layerDepth.js';
import { makeRegionRunOut } from './face/regionRunOut.js';
import { makeHolderGuardFace } from './face/holderGuard.js';
import { makeFaceDescentLimit } from './face/plungeDescent.js';
import { makeFaceZones } from './face/faceZones.js';
import { faceZs, dropLeadOutOverGap } from './face/leadOutOverGap.js';
import { trimIdleLeadOuts } from './face/leadOutIdle.js';
import { lowerFaceRapidStarts } from './face/rapidStartLower.js';
import { makeEdgeTouchAt } from './face/edgeTouch.js';
import { faceAxisOvertravel, faceAxisStubR, faceWallCovered, leadOutPastAxis } from './face/axisOvertravel.js';
import { marchEdgeSlope, edgeChipZones, regridZones, syncGrid } from './face/edgeChipLayers.js';
import { wallDescents, attachWallDescents } from './face/wallLayers.js';
import { warnRangeStartBite } from './face/rangeStartBite.js';
import { clipFaceLeadOutAtRangeStart } from './face/leadOutRangeStart.js';
import { roundShoulderZones } from './face/roundShoulderLayers.js';
import { roundConvexCorners } from './face/convexCorners.js';
import { makePassHelpers } from '../passHelpers.js';

export function genFacePasses(ctx) {
  // Vypuklé rohy offsetu obloukem (face/convexCorners.js, pravidla 1 a 3).
  const rounded = getInsert(ctx.prms).faceConvexCornerArc ? roundConvexCorners(ctx.offsetPath, ctx.contourSegments) : ctx.offsetPath;
  if (rounded !== ctx.offsetPath) {
    const h = makePassHelpers(rounded);
    ctx = { ...ctx, offsetPath: rounded, offsetXAt: h.offsetXAt, traceOffsetPath: h.traceOffsetPath };
  }
  // Hustší vrstvy podél hranice, která se blíží k ose (face/edgeChipLayers.js,
  // pravidlo 3): skloněná spodní hrana tam bere Δz + tan θ·Δx. Pásy se najdou
  // na hotových průchodech a výpočet se zopakuje s přepočtenou mřížkou —
  // jen když nějaký pás vyjde (jinak beze změny a bez druhého výpočtu).
  // Nová mřížka posune konce vrstev, takže se pásy hledají znovu (nejvýš 3×;
  // DN u1: poslední vrstva pásu skočila o 2 mm k ose → 4,74 mm).
  const p0 = ctx.passes.length, e0 = ctx.foundErrors.length;
  genFacePassesOnce(ctx);
  const insW = getInsert(ctx.prms);
  if (ctx.prms.roughingSide === 'left') return;
  // Kulatá pod osazením (face/roundShoulderLayers.js): tříska nad max(ap, R) → hustší pás.
  const shoulder = insW.faceShoulderChipLayers ? {
    rNose: Math.max(parseFloat(ctx.prms.toolRadius) || 0, 0),
    stockLoop: (ctx.stockWorldPoints || []).length > 2 ? ctx.stockWorldPoints.map(p => ({ x: p.xReal, z: p.zReal })) : null,
    partLoop: (ctx.worldPoints || []).length > 2 ? ctx.worldPoints.map(p => ({ x: p.xReal, z: p.zReal })) : null,
    foot: toolFootprint(ctx.prms),   // vršek řezu tělem nad nosem (jako model úběru)
  } : null;
  if (!insW.faceLayerEdgeLead && !shoulder) return;
  const slope = insW.faceLayerEdgeLead ? marchEdgeSlope(ctx.prms) : null;
  const regrids = [];
  for (let it = 0; it < 3; it++) {
    const zones = slope
      ? edgeChipZones({ passes: ctx.passes, from: p0, step: ctx.step, ...slope })
      : roundShoulderZones({ passes: ctx.passes, from: p0, step: ctx.step, ...shoulder, lim: Math.max(ctx.step, shoulder.rNose) });
    if (!zones.length) return;
    regrids.push(zones);
    ctx.passes.splice(p0);
    ctx.foundErrors.splice(e0);
    genFacePassesOnce({ ...ctx, faceRegrid: regrids });
  }
}

function genFacePassesOnce(ctx) {
  // Pravidla PLÁTKU (cam/inserts/*) — generátor se jich ptá místo toho, aby
  // sám věděl, co který tvar dělá. Změna pro jeden plátek pak nemůže sáhnout
  // na jiný (viz hlavička inserts/index.js).
  const ins = getInsert(ctx.prms);
  const { prms, sRad, stockFace, step, offsetPath, stockPathSegments, stockWorldPoints, worldPoints, passes, foundErrors, traceOffsetPath, offsetXAt, machiningRange, machiningRangeX, chuckZ = null, tailZ = null } = ctx;
  // ── ČELNÍ HRUBOVÁNÍ (od povrchu polotovaru −X k ose / kontuře) ──
  // Pro každou hloubku Z od (stockFace − step) po marchEndZ:
  //   1. xStart = stockOuter + rapidClr (= rapid-bezpečná X nad povrchem)
  //   2. xEnd = max X průsečíku offsetu se svislicí v currentZ (= místo,
  //      kde kontura blokuje řez jdoucí −X k ose). Pokud žádný blok,
  //      řezáme až k X=0.
  //
  // Nájezd: G0 X za polotovar → G0 Z na hloubku → G1 −X řez → G1 retract 45°.
  // 45° retract po čelním řezu jede do už odřezané zóny (slab nad
  // currentZ byl plně odebrán předchozími pasy + aktuálním), takže
  // bezpečné.
  // Vůle od HRANY nástroje: nos špičky (R) předbíhá střed — viz rapidStartXAt.
  // Helper: max X polotovaru (skutečná pravá hrana materiálu) na zadané Z.
  // Pro cylinder = konstantní sRad. Pro casting = max X všech průsečíků
  // svislice v Z s outline polotovaru → per-Z, takže rapid nemusí jezdit
  // až na globální sRad+clearance, ale jen těsně nad lokální povrch.
  // `…OrNull` verze vrací null tam, kde svislice obrys polotovaru MINE
  // (za čelem, za upnutým koncem) — „materiál neznámé výšky" a „žádný
  // materiál" jsou pro hlídání držáku dvě různé věci a fallback na sRad
  // by z prázdna udělal stěnu vysokou jako jmenovitý polotovar.
  const castingOuterOrNull = (z) => {
    if (prms.stockMode !== 'casting' || stockPathSegments.length === 0) return sRad;
    let maxX = -9999;
    stockPathSegments.forEach(seg => {
      if (seg.isDegenerate) return;
      if (seg.type === 'line') {
        const x = intersectVerticalLineSegment(z, seg.p1, seg.p2);
        if (x !== null && x > maxX) maxX = x;
      } else if (seg.type === 'arc') {
        const res = intersectVerticalLineArc(z, { x: seg.cx, z: seg.cz }, seg.r);
        res.forEach(x => {
          const angle = Math.atan2(x - seg.cx, z - seg.cz);
          if (isAngleBetween(angle, seg.startAngle, seg.endAngle, seg.dir === 'G2') && x > maxX) maxX = x;
        });
      }
    });
    return maxX > -9999 ? maxX : null;
  };
  // Rádius nosu + doběh kužele: musí být nad `castingOuterAtZ`, které je čte.
  const rTipFC = Math.max(parseFloat(prms.toolRadius) || 0, 0);
  // Předstih BŘITU před středem ve směru marche (kulatá: celý rádius, viz
  // `faceLayerNoseLead` v inserts/round.js). Mřížka vrstev je mřížka STŘEDŮ;
  // u prvních vrstev u čela polotovaru se proto počítá s tím, že břit řeže
  // o tenhle kus dřív — jinak první vrstva vezme ap + R.
  const noseLeadF = ins.faceLayerNoseLead ? rTipFC : 0;
  // Předstih HRANY (polygon): obrys destičky sahá ve směru marche dál než kruh
  // nosu (neutrální DN 62,5° o 7,2 mm) a ta hrana řeže sloupec POD vrstvou —
  // první vrstva u čela vzala ap + 6,4 mm (průchod nožů čelně, 16. 12. 2026).
  // Dělí se proto od místa, kde se čela dotkne hrana; kruh nosu (R) se nepočítá,
  // ten pokrývá tolerance první vrstvy polygonu (ap + R, pravidlo 3).
  const edgeLeadF = ins.faceLayerEdgeLead
    ? Math.max(0, insertExtent(prms)[prms.roughingSide === 'left' ? 'zPos' : 'zNeg'] - rTipFC) : 0;
  const layerLeadF = noseLeadF + edgeLeadF;
  const faceOffsetOut = rTipFC
    + Math.max(parseFloat(prms.allowanceX) || 0, parseFloat(prms.allowanceZ) || 0)
    + (parseFloat(prms.finishAllowance) || 0);
  // Doběh (NATOČENÁ destička nebo UPICHOVÁK). Spodní hrana se táhne dz·tan(natočení)
  // ZA nosem, takže poslední vrstva za sebou nechá 15° kužel. Když march skončí
  // dřív, než kužel vyjede nad offsetovou čáru polotovaru, zůstane na jeho konci
  // SCHODEK — a ten by ještě jedna vrstva vzala (nález uživatele 19. 8. 2026:
  // „nemusí to dobrat úplně doleva, jen ať tam nezůstane schodek"). Vrstvy
  // pokračují po kuželu (nikdy hlouběji, pravidlo „ne pod předchozí vrstvu"),
  // dokud řez nevyjede za offsetovou čáru polotovaru; dál ne — tam už je vzduch.
  // Platí pro NATOČENOU destičku (tam končí řez kuželem) i pro UPICHOVÁK: ten má
  // břit 5 mm široký a natočení 0°, takže žádný kužel netvoří — vrstva navíc smí
  // být ve STEJNÉ hloubce (`tanR` = 0) a přesto něco vezme: dojede tím dál v Z, kam
  // se při marchování po `ap` žádná mřížková vrstva nedostala.
  const faceRunOut = (prms.respectInsertGeometry
    && (ins.tiltedFlank || ins.cutsFullWidth)
    && insertReachZ(prms, prms.roughingSide === 'left') > 1e-6) ? faceOffsetOut : 0;

  // V zóně DOBĚHU (za koncem polotovaru, viz `faceRunOut`) svislice obrys MINE.
  // Jmenovitý `sRad` je tam nesmysl — u odlitku bývá úplně jinde než skutečná
  // hrana, takže rychloposuv i mez dotyku skáčou o desítky mm a poslední vrstva
  // pak jede dlouhý kus vzduchem. Vezme se povrch na nejbližším Z, kde polotovar
  // ještě JE (= hrana, o kterou se řez opře). Jen pro doběh: bez něj (kulatá /
  // nenatočená destička) se `sRad` chová přesně jako dřív.
  let stockZLo = null, stockZHi = null;
  if (prms.stockMode === 'casting' && stockWorldPoints.length > 0) {
    stockZLo = Math.min(...stockWorldPoints.map(p => p.zReal));
    stockZHi = Math.max(...stockWorldPoints.map(p => p.zReal));
  }
  // `null` = ZA KONCEM polotovaru (obrys tam mine a není ani doběh/čelo, kam se
  // povrch dotáhne) — žádný materiál. `castingOuterAtZ` z toho dělá jmenovité sRad.
  const castingOuterRealAt = (z) => {
    const v = castingOuterOrNull(z);
    if (v !== null) return v;
    // ZA ČELEM NA STRANĚ STARTU (jen s předstihem nosu): tam stojí střed prvních
    // vrstev, zatímco břit už řeže čelo. Povrchem je hrana čela, ne jmenovitý
    // `sRad` — s ním by rychloposuv u odlitku končil o desítky mm výš a průchod
    // by jel posuvem vzduchem.
    const pastStartFace = layerLeadF > 0 && stockZLo !== null
      && (prms.roughingSide === 'left' ? z < stockZLo : z > stockZHi);
    if (stockZLo !== null && (faceRunOut > 0 || pastStartFace)) {
      const zc = Math.min(stockZHi, Math.max(stockZLo, z));
      if (zc !== z) {
        const w = castingOuterOrNull(zc);
        if (w !== null) return w;
      }
    }
    return null;
  };
  const castingOuterAtZ = (z) => {
    const v = castingOuterRealAt(z);
    return v !== null ? v : sRad;
  };
  // Rapid-bezpečná X pro STŘED špičky na zadané Z. Nos je kruh rádiusu R:
  // ve vzdálenosti dz od středu sahá o √(R²−dz²) níž než střed, takže
  // „povrch v tomhle jediném Z + R" nestačí — nad stoupajícím sousedstvím
  // (kužel odlitku, stěna) vjede BOK nosu do materiálu dřív, než na něj
  // dosedne špička. Okno se bere jen do NEOBROBENÉ strany (proti směru
  // marche); na obrobené straně už syrový obrys neplatí a clearance nad ním
  // by hnala rychloposuv zbytečně vysoko.
  // U R 0,8 mm je okno neznatelné, u R 8 mm je to reálná kolize (rychloposuv
  // na xStart projel kuželem polotovaru).
  const clrXFC = stockClearances(prms).x;
  // Plánovací (vůlí-posunutá) silueta — táž „tečkovaná" čára, jakou kreslí náhled
  // a proti které plánuje emise. Odlitek může být až u ní, takže rychloposuv
  // nesmí končit V ní (uživatel 20. 8. 2026: „N2160 G0 X46.344 — příjezd
  // rychloposuvem končí již v té offsetové čáře“).
  const planLoopFC = (() => {
    try { return stockPlanLoop(prms, stockPathSegments); } catch { return null; }
  })();
  const feedGapFC = rapidFeedGap(prms);
  const rapidStartXAt = (z, xHere, dirUncut) => {
    let need = xHere + rTipFC;
    const n = 8;
    for (let i = 1; i <= n && rTipFC > 1e-6; i++) {
      const dz = rTipFC * (i / n);
      // Okno nosu za koncem polotovaru je vzduch: jmenovité sRad (Ø polotovaru)
      // by tam stavělo neexistující stěnu a poslední průchody u čela by
      // nahoru vyjížděly nad průměr a jely posuvem vzduchem (nález uživatele
      // 12. 10. 2026: `G0 X66.422` u Z−7 při polotovaru Ø77 u čela).
      const outerW = castingOuterRealAt(z + dirUncut * dz);
      if (outerW === null && stockZLo !== null) continue;
      const cand = (outerW !== null ? outerW : sRad) + Math.sqrt(Math.max(0, rTipFC * rTipFC - dz * dz));
      if (cand > need) need = cand;
    }
    need += clrXFC;
    // ODSTUP NAD OFFSETOVOU ČÁROU. `xHere` je SYROVÝ povrch a `clrXFC` se k němu
    // přičítá SVISLE — na šikmé stěně je ale offsetová čára v X výš (posouvá se
    // KOLMO), takže takhle spočtený start ležel POD ní. Měří se proto přímo
    // proti plánovací smyčce: střed nosu na `čára + R + gap`, a to i pro nos
    // vysunutý o R do stran (táž obalová geometrie jako výš).
    if (planLoopFC) {
      for (let i = 0; i <= n; i++) {
        const dz = rTipFC * (i / n);
        const pt = topXOnLoop(planLoopFC, z + dirUncut * dz);
        if (pt === null) continue;
        const cand = quantizeUp(pt + Math.sqrt(Math.max(0, rTipFC * rTipFC - dz * dz)) + feedGapFC);
        if (cand > need) need = cand;
      }
    }
    return need;
  };
  // Mez DOTYKU pro střed nosu: nad ní průchod v tomto Z už nic neodebere
  // (nos se nedotkne polotovaru ani bokem). Táž geometrie jako rapidStartXAt,
  // jen bez vůle a na obě strany. Programovaný bod je střed nosu, takže mez
  // leží o rádius NAD povrchem — porovnávat konec řezu se samotným povrchem
  // (natož s jmenovitým sRad) je záměna soustav.
  // Zóna za koncem polotovaru (zprava za nejnižším Z) — viz marchování níž.
  // Jen s předstihem nosu (kulatá) a jen u odlitku: u válce `castingOuterOrNull`
  // vrací všude jmenovitý poloměr a konec materiálu by nebyl poznat.
  const endZoneF = (noseLeadF > 0 && prms.roughingSide !== 'left' && stockZLo !== null) ? noseLeadF : 0;
  const inEndZone = (z) => endZoneF > 0 && z < stockZLo - 1e-6;
  // Dotyk nosu v zóně: jen proti polotovaru, který OPRAVDU je (za koncem nic
  // nestojí — jmenovité sRad by z prázdna udělalo stěnu).
  const endZoneTouchAt = (z) => {
    let m = -Infinity;
    for (let i = 0; i <= 16; i++) {
      const dz = rTipFC * (i / 8) - rTipFC;
      const v = castingOuterOrNull(z + dz);
      if (v === null) continue;
      m = Math.max(m, v + Math.sqrt(Math.max(0, rTipFC * rTipFC - dz * dz)));
    }
    return m;
  };
  const xTouchAt = (z) => {
    let m = castingOuterAtZ(z) + rTipFC;
    const n = 8;
    for (let i = 1; i <= n && rTipFC > 1e-6; i++) {
      const dz = rTipFC * (i / n);
      const bulge = Math.sqrt(Math.max(0, rTipFC * rTipFC - dz * dz));
      m = Math.max(m, castingOuterAtZ(z - dz) + bulge, castingOuterAtZ(z + dz) + bulge);
    }
    return m;
  };
  // Mez dotyku proti OFFSETOVÉ ČÁŘE (odlitek může být až u ní, uživatel
  // 20. 8. 2026). Pro vrstvy po KUŽELU (layerDepth): pokračují, dokud řez
  // nevyjede za offsetovou čáru (viz `faceRunOut` výš) — s `xTouchAt` (nakreslený
  // obrys) vypadla vrstva, která by kužel napojila, a zůstal schodek (uživatel
  // 31. 10. 2026, part-25: vrstva Z0,932 končí na kuželu X39,447 pod čarou 39,566).
  // Povrch OFFSETOVÉ ČÁRY na Z (null = tam obrys není) — pro hranu destičky nad
  // neobrobeným pásem (layerDepth).
  const planOuterOrNull = (z) => {
    if (planLoopFC) return topXOnLoop(planLoopFC, z);
    const v = castingOuterOrNull(z);
    return v === null ? null : v + clrXFC;
  };
  const planTouchAt = (z) => {
    let m = xTouchAt(z);
    if (!planLoopFC) return m;
    for (let i = -8; i <= 8; i++) {
      const dz = rTipFC * (i / 8);
      const pt = topXOnLoop(planLoopFC, z + dz);
      if (pt !== null) m = Math.max(m, pt + Math.sqrt(Math.max(0, rTipFC * rTipFC - dz * dz)));
    }
    return m;
  };
  // S předstihem hrany (polygon, viz `edgeLeadF`) řeže i hrana pod nosem —
  // mez dotyku podle OBRYSU destičky (face/edgeTouch.js). Hlídání níž podle
  // ní poznají, že vrstva nad čelem ještě řeže (jinak ji držák zahodil).
  const edgeTouchAt = edgeLeadF > 0 ? makeEdgeTouchAt({ prms, planLoop: planLoopFC }) : null;
  const planTouchAtE = edgeTouchAt ? (z) => Math.max(planTouchAt(z), edgeTouchAt(z)) : planTouchAt;
  const minZPart = worldPoints.length > 0 ? Math.min(...worldPoints.map(p => p.z)) : -1000;
  // Konec marche v Z: konec DÍLCE není konec MATERIÁLU. Polotovar za čelem
  // pokračuje (přídavek na čelo, upínací zbytek) a vrstvy tam mají jet dál —
  // dřív se marchovalo jen po `minZPart`, takže u dílu končícího na Z0 nad
  // polotovarem sahajícím na Z−8 zůstalo posledních 8 mm materiálu navždy
  // neobrobených (reálný nález uživatele: poslední vrstva Z2,932 a pod ní
  // plný průměr polotovaru). Marchuje se tedy po nejnižší Z POLOTOVARU.
  //
  // Co se v konkrétním Z opravdu ubere, rozhoduje až blokáda offsetem níž:
  // za koncem offsetu (`currentZ < minOZ`) se průchod přeskočí, takže se do
  // OSY v této zóně nezajíždí — obrobek by se uřízl.
  const minZStock = (prms.stockMode === 'casting' && stockWorldPoints.length > 0)
    ? Math.min(...stockWorldPoints.map(p => p.zReal))
    : -(parseFloat(prms.stockLength) || 0);
  const marchEndZ = Math.min(minZPart, minZStock);
  // Start na pravé hraně polotovaru: pro cylinder = stockFace, pro casting =
  // max(stockWorldPoints.zReal). Bez tohoto fixu casting s default stockFace=2
  // ihned vyletí ze smyčky (currentZ-step <= minZPart=0) a žádný pas se neemituje.
  let faceStartZ = stockFace;
  if (prms.stockMode === 'casting' && stockWorldPoints.length > 0) {
    faceStartZ = -9999;
    stockWorldPoints.forEach(p => { if (p.zReal > faceStartZ) faceStartZ = p.zReal; });
  }
  // Z-rozsah kontury (pro detekci „za konturou" – tam stop, jinak by
  // se cuty pouštěly i do chuck-stub oblasti).
  let maxOZ = -9999, minOZ = 9999;
  let minOZx = null;              // X offsetu na jeho LEVÉM konci
  offsetPath.forEach(p => {
    if (p.isDegenerate) return;
    const z1 = p.type === 'line' ? p.p1.z : p.cz + p.r;
    const z2 = p.type === 'line' ? p.p2.z : p.cz - p.r;
    // maxOZ = konec, odkud se postupuje: oblouk jen v SKUTEČNÉM rozsahu
    // (krajní body + vrchol kružnice, leží-li na oblouku). Celá kružnice
    // cz + r posunula konec offsetu dál, než je, a vrstvy v tom pásu spadly
    // do větve „uvnitř, pro jistotu přeskočit" (part-20 zleva: vrstva před
    // čelem z ops/face/wallLayers.js vypadla, roh vydal 1,836 místo 1,30).
    // minOZ (pahýl u čelistí) zůstává po staru — na něm stojí hloubka
    // průchodů za levým koncem kontury a ta je samostatná věc.
    if (p.type === 'line') maxOZ = Math.max(maxOZ, z1, z2);
    else {
      maxOZ = Math.max(maxOZ, p.p1.z, p.p2.z);
      if (isAngleBetween(0, p.startAngle, p.endAngle, p.dir === 'G2')) maxOZ = Math.max(maxOZ, z1);
    }
    if (Math.min(z1, z2) < minOZ) {
      minOZ = Math.min(z1, z2);
      if (p.type === 'line') minOZx = (p.p1.z <= p.p2.z) ? p.p1.x : p.p2.x;
      else minOZx = p.cx;
    }
  });
  // Směr marche (nabírání ap v Z) podle strany:
  //   zprava (right) = od pravého čela DOLEVA (−Z),
  //   zleva  (left)  = od levého konce DOPRAVA (+Z).
  // Dojíždění schodu (leadOut) jde VŽDY opačně než march = k už obrobené
  // straně (předchozí, mělčí průchod), aby se jen sloupl hřebínek a nezajelo
  // se do dosud neobrobeného polotovaru.
  // POZOR: z pipeline sem od 30. 9. 2026 chodí VŽDY 'right' — čelně zleva se
  // počítá v Z-zrcadle (`mirrorsWorldZ` v calculatePipeline.js), protože
  // hlídání geometrie destičky před strategií zná jen pravý nůž. Levé větve
  // `faceLeft` tu i v ops/face/*.js tedy dnes neběží.
  const faceLeft = (prms.roughingSide === 'left');
  // SKIM VRSTVA NAD NAKRESLENÝM ČELEM — táž oprava jako u hloubkové
  // posloupnosti podélného hrubování, jen v ose Z. March je kotvený na hraně
  // NAKRESLENÉHO polotovaru, jenže materiál může sahat až na offsetovou čáru,
  // takže první vrstva ukousla `ap + VůleZ` (změřeno: part-16 / part-18 /
  // part-19 při ap 3 → tříska 3,999, tedy o třetinu víc). Přičtení Vůle Z je
  // EXAKTNÍ ze stejného důvodu jako u `planTopX`: offset je Minkowského součet
  // s elipsou o poloose `clrZ` v Z, takže krajní Z roste přesně o `clrZ`.
  //
  // Vrstva se PŘIDÁVÁ, mřížka se NEPOSOUVÁ (posun celé posloupnosti je
  // měřitelně horší — viz `planTopX` v genLongPasses).
  //
  // MEZ: vrstvy, které by ležely až ZA nakresleným čelem (nastane jen při
  // Vůli Z > Hloubka záběru), se nepřidávají — `castingOuterAtZ` tam obrys
  // MINE a vrátil by jmenovitý `sRad`, který u odlitku bývá úplně jinde.
  const clrZPlanF = stockClearanceIsZero(prms) ? 0 : stockClearances(prms).z;
  const faceEdgeZ = faceLeft ? marchEndZ : faceStartZ;
  const planEdgeZ = faceEdgeZ + (faceLeft ? -clrZPlanF : clrZPlanF);
  //
  // Skim se ROZDĚLÍ ROVNOMĚRNĚ tak, aby dosedl PŘESNĚ na první vrstvu hlavní
  // mřížky — táž oprava, jakou dostala hloubková posloupnost podélného
  // hrubování 21. 8. 2026 (`planTopX` v genLongPasses). Dokud skim šel po `ap`
  // od plánovací hrany, obě mřížky se o Vůli Z rozešly a na jejich styku
  // zbyla tenká vrstva: part-16/18/19 při ap 3 → 369,932 → 366,932 (3,0)
  // → 365,932 (jen 1,0), pak už zase 3,0. Rovnoměrné dělení dá 2 × 2,0.
  //
  // POČET vrstev se tím nemění, jen se posunou: `nSkim` se zapíná na TÉŽE
  // hranici, na jaké se dřív zapínal ten jeden skim průchod. Zbytek tenčí než
  // `SKIM_MIN_LAYER` se NEODDĚLUJE a sebere ho první vrstva mřížky najednou —
  // vezme `ap + zbytek`, tedy nejvýš 1,1 × ap (viz `SKIM_MIN_LAYER`).
  const sgnF = faceLeft ? 1 : -1;          // směr marche v ose Z
  const firstMainZ = faceEdgeZ + sgnF * step;
  // PŘEDSTIH NOSU (`noseLeadF`, jen kulatá): dělí se od polohy STŘEDU, ve které
  // se plánovacího čela dotkne břit — o rádius za čelem. Dřív se dělilo od
  // čela samotného a první vrstva vzala ap + R (díl uživatele 12. 10. 2026,
  // R 10 / ap 4: `N160 G1 X13.101` na Z71,717 → 9,3 mm v ose Z).
  // KONÍK: průchod, jehož PLÁTEK by sahal za koník, se zahodí (ořez
  // v calculatePipeline — mez pro střed je koník minus to, kam obrys destičky
  // sahá za střed, `insertExtent`). Když by vrstvy začínaly až za touto mezí,
  // první vrstva sedne PŘESNĚ na ni a zbytek se rozdělí od ní; leží-li mez až
  // za první vrstvou mřížky, vrstvy před ní odpadnou. Platí pro každý plátek.
  const extF = insertExtent(prms);
  const lim0 = faceLeft ? chuckZ : tailZ;
  const startLimCut = lim0 === null ? null : lim0 + sgnF * (faceLeft ? extF.zNeg : extF.zPos);
  let skimEdgeZ = planEdgeZ - sgnF * layerLeadF;
  let skimAtLimit = false;
  if (startLimCut !== null && sgnF * (startLimCut - skimEdgeZ) > 0) {
    skimAtLimit = true;
    const bite = -sgnF * (faceEdgeZ - (startLimCut + sgnF * rTipFC));   // čelo − břit
    if (bite > step + 0.01)
      foundErrors.push({ type: 'warning', msg: `${faceLeft ? 'Čelisti' : 'Koník'} Z ${lim0}: první čelní vrstva vezme ${bite.toFixed(2)} mm (víc než ap ${step}) — plátek sahá ${(faceLeft ? extF.zNeg : extF.zPos).toFixed(1)} mm za střed nosu a za mez nesmí, takže blíž k čelu se vrstva postavit nedá.` });
    if (sgnF * (firstMainZ - startLimCut) > 0) skimEdgeZ = startLimCut;
  }
  const skimSpan = Math.abs(firstMainZ - skimEdgeZ);   // = ap + Vůle Z (+ předstih nosu)
  const nSkim = skimSpan > step * (1 + SKIM_MIN_LAYER)
    ? Math.ceil(skimSpan / step - 1e-9)
    : 1;
  const zListAll = [];
  if (skimAtLimit && skimEdgeZ === startLimCut) zListAll.push(skimEdgeZ);
  for (let k = 1; k < nSkim; k++) {
    const z = skimEdgeZ + sgnF * k * (skimSpan / nSkim);
    // MEZ: vrstva, která by ležela až ZA nakresleným čelem (nastane jen při
    // Vůli Z > Hloubka záběru), se nepřidává — `castingOuterAtZ` tam obrys
    // MINE a vrátil by jmenovitý `sRad`, který u odlitku bývá úplně jinde.
    // S předstihem nosu smí střed za čelo až o ten předstih (břit pořád řeže
    // čelo) a `castingOuterAtZ` tam vrací hranu čela.
    if (sgnF * (z - faceEdgeZ) >= -0.01 - layerLeadF) zListAll.push(z);
  }
  if (!faceLeft) {
    // ZA KONCEM POLOTOVARU (jen s předstihem nosu = kulatá): nos je kruh R
    // a bokem bere roh polotovaru ještě se středem až R za jeho koncem. Bez
    // téhle zóny vrstvy skončily na konci polotovaru a jeho roh nad mezní čarou
    // zanoření zůstal stát „od nože" (uživatel 13. 10. 2026, S25). Jestli
    // průchod v zóně opravdu něco ubere, rozhoduje dotyk nosu (`endZoneTouchAt`).
    const endZ = endZoneF > 0 ? Math.min(marchEndZ - faceRunOut, stockZLo - endZoneF) : marchEndZ - faceRunOut;
    for (let z = faceStartZ - step; z >= endZ - 0.01; z -= step) zListAll.push(z);
  } else {
    for (let z = marchEndZ + step; z <= faceStartZ + faceRunOut + 0.01; z += step) zListAll.push(z);
  }
  // Vrstva NA MEZI startu je první. Vrstvy před ní (mez leží až za první
  // vrstvou mřížky) by ořez stejně zahodil a vrstva těsně za ní by vzala jen
  // setiny (koník Z 79,37, R 10: 69,370 → 69,217) — obojí pryč; další vrstva
  // je až o víc než `SKIM_MIN_LAYER` dál (táž mez jako u skim vrstvy).
  if (skimAtLimit) {
    const rest = zListAll.filter(z => sgnF * (z - startLimCut) > SKIM_MIN_LAYER * step);
    zListAll.splice(0, zListAll.length, startLimCut, ...rest);
  }
  // ── Rozsah obrábění Z (📐) ─────────────────────────────────────────────
  // Marchovací osa čelního hrubování je Z, takže rozsah tady vybírá VRSTVY —
  // přesně tak, jak rozsah X vybírá hloubky v podélném hrubování. Díl se
  // obrábí po úsecích: co je mimo pás, dělá tahle operace vzduchem.
  //
  // DVĚ MŘÍŽKY: `zList` = co tahle operace obrábí, `zListAll` = celá marche
  // od kraje polotovaru. Dělba mezi nimi kopíruje pravidlo podélného
  // hrubování (docs/user-guide.md § Obrábění po úsecích) — rozsah ořezává
  // PLÁNOVÁNÍ, kolize se hlídají proti celému polotovaru:
  //   • generování průchodů a doběh úseků → `zList` (jen pás),
  //   • hlídání DRŽÁKU (`holderGuardFace`) → `zListAll`, protože za hranicí
  //     pásu stojí polotovar v plné výšce a spodek držáku do něj zajede
  //     úplně stejně jako do pásu bez průchodu.
  // `enforceLayerDepth` (hrana destičky nesmí pod předchozí vrstvu) čte
  // naopak `zList`: popisuje SCHODIŠTĚ, které vyrábí tahle operace, a se
  // syrovým povrchem za hranicí pásu jako „hotovou vrstvou" se pás
  // s natočenou destičkou skoro celý zahodil (změřeno: part-19 pás 300–360
  // → 0 průchodů, pás 250–320 → 7 místo 9; face-casting → 0 průchodů
  // v každém pásu). Že je to bezpečné, drží validátor: všech 25 měřených
  // kombinací dílu × pásu jede na nulu proti syrové siluetě i offsetové čáře.
  const zList = machiningRange
    ? zListAll.filter(z => z >= machiningRange.zLo - 0.005 && z <= machiningRange.zHi + 0.005)
    : zListAll;
  if (machiningRange && zList.length === 0 && zListAll.length > 0)
    foundErrors.push({ type: 'warning', msg: `Rozsah obrábění Z (${machiningRange.zLo}–${machiningRange.zHi} mm): žádná vrstva čelního hrubování neleží v zadaném intervalu — dráhy nebyly generovány.` });
  // ── HRANICE PÁSU SE MĚŘÍ NA ŘEZU, NE NA PROGRAMOVANÉM BODU ────────────
  // Dvě věci najednou, obě o tomtéž: kam až sahá OBROBENÁ PLOCHA.
  //
  // 1) DOJEZD. Mřížka vrstev je kotvená na kraji polotovaru, takže na hranici
  //    rozsahu skoro nikdy nesedí — mezi poslední vrstvou a hranicí zůstával
  //    stát neobrobený proužek až `ap` široký (face-cylinder, pás 25…45:
  //    marche končí na Z26, na Z25 stojí polotovar). Přidá se proto vrstva
  //    navíc; poslední tříska je tenčí než `ap`, takže nic nepřetěžuje.
  //
  // 2) ŠÍŘKA DESTIČKY. Řez sahá o rádius nosu PŘED programovaný bod a o tělo
  //    destičky ZA něj (`insertBodyZ`: u upichováku šířka plátku bez rádiusu,
  //    jinak `ap`) — přesně ta stopa, kterou ubírá `toolFootprint`, takže se
  //    plánování drží téhož modelu jako úběr a validátor. Průchod postavený
  //    přesně na hranici by tedy řezal ještě
  //    kus za ní, do sousedního úseku, který je buď hotový, nebo přijde na
  //    řadu s vlastním nastavením. Vrstvy se proto posadí tak, aby na hranici
  //    dosedl ŘEZ: na konci marche jeho čelo, na začátku jeho záď.
  //    Nález uživatele 26. 8. 2026 (upichovák 5 mm, pás od Z311,76): první
  //    průchod na Z308,932 řezal až na Z313,932, tedy 2,17 mm za startem.
  //
  // Obojí se nasadí, jen když pás v dané ose OPRAVDU ukrajuje: na konci když
  // za hranicí leží vrstva, kterou tahle operace nedělá, na začátku když
  // hranice leží uvnitř materiálu (před čelem polotovaru). Pás, který díl celý
  // obsáhne — typicky ten uložený s výkresem — tím pádem nemění nic; na tom
  // stojí stabilita čelních snapshotů (táž logika jako `faceRetractCapZ` níž).
  let rangeStartLimit = null;   // první vrstva slitá na mez startu rozsahu (face/rangeStartBite.js)
  let leadOutZLim = null;       // dojezd po stěně nesmí za start rozsahu (face/leadOutRangeStart.js)
  if (machiningRange && zList.length > 0) {
    const rNose = Math.max(parseFloat(prms.toolRadius) || 0.8, 0.05);
    const lead = Math.max(rNose, extF.zNeg);           // plátek před programovaným bodem
    const trail = Math.max(rNose, insertBodyZ(prms, rNose));   // řez za ním (tělo destičky)
    const bndStart = faceLeft ? machiningRange.zLo : machiningRange.zHi;
    const bndEnd = faceLeft ? machiningRange.zHi : machiningRange.zLo;
    const zStartLim = bndStart + sgnF * trail;   // blíž ke startu pásu už průchod nesmí
    const zEndLim = bndEnd - sgnF * lead;        // dál v marchi už průchod nesmí
    // Kraj polotovaru na straně STARTU marche je `faceEdgeZ` (zleva je to
    // druhý konec dílu, ne `faceStartZ` — na tom se dá snadno seknout).
    const startBites = sgnF * (bndStart - faceEdgeZ) > 1e-6;
    const endClips = zListAll.some(z => sgnF * (z - bndEnd) > 1e-6);
    // Pás užší než stopa destičky se dodržet NEDÁ — řez z něj přeteče tak jako
    // tak. Radši to řekni, než aby uživatel čekal, že hranice platí.
    if (startBites && endClips && (machiningRange.zHi - machiningRange.zLo) < lead + trail - 1e-6)
      foundErrors.push({ type: 'warning', msg: `Rozsah obrábění Z (${machiningRange.zLo}–${machiningRange.zHi} mm) je užší než stopa destičky (${(lead + trail).toFixed(2)} mm) — řez přesáhne za hranici pásu.` });
    if (startBites && zList.some(z => sgnF * (z - zStartLim) < 0)) rangeStartLimit = { z: zStartLim, bnd: bndStart };
    if (startBites) leadOutZLim = bndStart + sgnF * rNose;   // nos destičky nejvýš na mez
    const clamped = zList.map(z => {
      if (startBites && sgnF * (z - zStartLim) < 0) z = zStartLim;
      if (endClips && sgnF * (zEndLim - z) < 0) z = zEndLim;
      return z;
    });
    if (endClips) clamped.push(zEndLim);
    // Setřídit ve směru marche (klamp může vrstvu přesunout za sousední)
    // a slít ty, co po posunu splynuly.
    clamped.sort((a, b) => sgnF * (a - b));
    const eps = Math.max(0.02, step * 0.02);
    const out = [];
    for (const z of clamped) if (!out.length || Math.abs(out[out.length - 1] - z) >= eps) out.push(z);
    zList.splice(0, zList.length, ...out);
  }
  // MEZ ODSKOKU NA KRAJI PÁSU. Krajní vrstva odskakuje 45° k obrobené straně,
  // jenže za pásem tahle operace neobrábí — materiál tam stojí v plné výšce
  // a diagonála do něj zajede (změřeno na face-cylinder, pás Z 10…30: odskok
  // na Z32 a navazující výjezd 5,7 mm² skrz polotovar).
  //
  // Mez je KRAJNÍ VRSTVA, ne hranice pásu: mřížka na hranici většinou nesedí,
  // takže mezi poslední vrstvou a hranicí zůstává neobrobený proužek (pás
  // 25…45: vrstvy končí na Z44, na Z45 stojí polotovar — 2,8 mm²). Za krajní
  // vrstvu se odskok nesmí, protože dál nástroj v téhle operaci nebyl.
  //
  // Mez se nasadí JEN když rozsah opravdu ořízl mřížku na obrobené straně.
  // Rozsah, který díl celý obsáhne (typicky uložený s výkresem), tím pádem
  // nic nemění — jinak by se svislým výjezdem přepsal každý čelní snapshot.
  // Pásy přepočtené mřížky: vrstvy v nich smí být tenčí (pravidlo 3, výjimka
  // „hustší vrstvy“) — průchod nese `edgeChipBand`, kontrola pravidel ho čte.
  const edgeBands = [];
  for (const zones of ctx.faceRegrid || []) {
    const iv = regridZones(zList, zones, step - 0.2);
    syncGrid(zListAll, zList, iv);
    edgeBands.push(...iv);
  }
  let faceRetractCapZ = null;
  if (machiningRange && zList.length > 0) {
    let edge = zList[0];
    for (const z of zList) edge = faceLeft ? Math.min(edge, z) : Math.max(edge, z);
    const clippedOnCutSide = zListAll.some(z => faceLeft ? z < edge - 1e-6 : z > edge + 1e-6);
    if (clippedOnCutSide) faceRetractCapZ = edge;
  }
  // Marchování začíná na marchStartZ (reference pro clamp leadOutu — zachováno
  // pro L/R symetrii, ale clamp byl odstraněn: první průchod smí také dojíždět
  // po offsetu nahoru, jinak by jeho krok nad ním zůstal neobrobený).
  const marchStartZ = zList.length ? zList[0] : faceStartZ;
  const axisPastF = ins.facePastAxis ? faceAxisOvertravel(prms, step) : 0;
  // Čep u osy, který nechá strop přejezdu (face/axisOvertravel.js) → hlášení se zónou.
  const axisStubR = ins.facePastAxis ? faceAxisStubR(prms, step, axisPastF) : 0;
  const axisLayers = axisStubR > 0 ? zList.filter(z => z > maxOZ + 0.01) : [];
  const axisStubWarn = () => {
    if (!axisLayers.length) return;
    const zs = [maxOZ, ...axisLayers];
    foundErrors.push({ type: 'warning', msg: `Čep u osy: přejezd za osu je omezen na ${axisPastF.toFixed(2)} mm, destička tam s ap ${step} neobsáhne celou vrstvu — u osy zůstane čep do poloměru ${axisStubR.toFixed(2)} mm (Z ${Math.min(...zs).toFixed(1)}–${Math.max(...zs).toFixed(1)}).`,
      zones: [{ zLo: Math.min(...zs), zHi: Math.max(...zs), xLo: 0, xHi: axisStubR }] });
  };
  // Otočení trasy kontury (pro jízdu opačným směrem): obrátí pořadí, koncové
  // body i směr oblouku.
  const reverseTrace = (segs) => segs.slice().reverse().map(s => s.type === 'line'
    ? { type: 'line', x1: s.x2, z1: s.z2, x2: s.x1, z2: s.z1 }
    : { type: 'arc', cx: s.cx, cz: s.cz, r: s.r, dir: s.dir === 'G2' ? 'G3' : 'G2', startAngle: s.endAngle, endAngle: s.startAngle, x1: s.x2, z1: s.z2, x2: s.x1, z2: s.z1 });

  // NORMÁLNÍ CÍL průchodu na daném Z = největší průsečík offsetové kontury pod
  // mezí dotyku nosu (táž volba jako v hlavní smyčce níž). null = kontura tam
  // svislici neprotíná.
  const contourTargetAt = (z) => {
    const xs = [];
    for (const os of offsetPath) {
      if (os.isDegenerate) continue;
      if (os.type === 'line') {
        const x = intersectVerticalLineSegment(z, os.p1, os.p2);
        if (x !== null) xs.push(x);
      } else if (os.type === 'arc') {
        for (const x of intersectVerticalLineArc(z, { x: os.cx, z: os.cz }, os.r)) {
          const a = Math.atan2(x - os.cx, z - os.cz);
          if (isAngleBetween(a, os.startAngle, os.endAngle, os.dir === 'G2')) xs.push(x);
        }
      }
    }
    const valid = xs.filter(x => x < xTouchAt(z) + 1).sort((a, b) => a - b);
    return valid.length > 0 ? valid[valid.length - 1] : null;
  };

  for (const currentZ of zList) {
    let xsEnd = [];
    offsetPath.forEach(os => {
      if (os.isDegenerate) return;
      if (os.type === 'line') {
        const x = intersectVerticalLineSegment(currentZ, os.p1, os.p2);
        if (x !== null) xsEnd.push(x);
      } else if (os.type === 'arc') {
        const res = intersectVerticalLineArc(currentZ, { x: os.cx, z: os.cz }, os.r);
        res.forEach(x => {
          const angle = Math.atan2(x - os.cx, currentZ - os.cz);
          if (isAngleBetween(angle, os.startAngle, os.endAngle, os.dir === 'G2')) xsEnd.push(x);
        });
      }
    });
    xsEnd.sort((a, b) => a - b);
    // Per-Z casting outer (pro casting). Pro cylinder = sRad konstantní.
    const xSurface = inEndZone(currentZ) ? castingOuterAtZ(stockZLo) : castingOuterAtZ(currentZ);
    // Mez „řez vzduchem" k OFFSETOVÉ čáře (odlitek může být až u ní) — dřív
    // k nakreslenému obrysu (uživatel 31. 10. 2026: „ať to všude bere
    // k offsetové čáře, ne k polotovaru").
    const xTouch = inEndZone(currentZ) ? endZoneTouchAt(currentZ) : planTouchAt(currentZ);
    let xEnd;
    let xEndBlocked = false;
    if (xsEnd.length > 0) {
      // Kontura na tomto Z protíná svislici → vyber NEJVĚTŠÍ X (= outermost
      // kontura, ten první narazíme jdoucí −X od povrchu). Filtruj jen
      // průsečíky uvnitř polotovaru — mezí je LOKÁLNÍ dotyk nosu, ne
      // jmenovitý poloměr `sRad` (ten je u odlitku jen jmenovka a bývá
      // MENŠÍ než skutečný obrys: s velkým rádiusem nosu se offsetová čára
      // přes sRad přehoupne a celý úsek průchodů tiše vypadl — reálný nález,
      // 30 mm neobrobené stěny a kolize držáku v prvním průchodu pod ní).
      const validXs = xsEnd.filter(x => x < xTouch + 1);
      if (validXs.length === 0) continue; // všechny mimo polotovar
      xEnd = validXs[validXs.length - 1];
      xEndBlocked = true;
    } else {
      // Bez průsečíku:
      //   currentZ > maxOZ → jsme za pravým koncem kontury (face-stub
      //     nad konturou), řezáme až k ose
      //   currentZ < minOZ → jsme za levým koncem kontury (chuck-stub),
      //     skip (nesmíme řezat do držáku)
      //   uvnitř → unusual, skip pro safety
      if (currentZ > maxOZ + 0.01) xEnd = -axisPastF;   // nad vrškem dílu: k ose (a za ni, face/axisOvertravel.js)
      else if (currentZ < minOZ - 0.01 && minOZx !== null) {
        // ZA LEVÝM KONCEM KONTURY. Kontura tam končí, ale materiál ne —
        // polotovar pokračuje (přídavek na čelo, upínací zbytek) a uživatel
        // má nastavené rozsahy (čelisti / rozsah Z), které říkají, kam se smí.
        // Dřív se tahle zóna přeskakovala úplně, takže úplně vlevo zůstávaly
        // poslední vrstvy neobrobené (nález uživatele: „chybí dvě vrstvy").
        // Hloubka = POSLEDNÍ PRŮMĚR kontury: pahýl zůstane stejně silný jako
        // díl. K ose se tu nejede — tím by se obrobek uřízl.
        xEnd = minOZx;
        xEndBlocked = true;
      } else continue;
    }
    // ── Rozsah obrábění X (📐) ────────────────────────────────────────
    // Řezná osa čelního průchodu je X, takže rozsah tady ořezává HLOUBKU:
    // pod dolní mez se nejede, `xEnd` se zvedne na `xLo`. Zvednutí `xEnd` je
    // táž operace, jakou dělá hlídání držáku i destičky níž, takže se s nimi
    // skládá bez pořadové závislosti.
    //
    // HORNÍ MEZ SE ČELNĚ VYNUTIT NEDÁ a nepokoušíme se o to. Podélně jde
    // hloubku prostě přeskočit (řez jede v konstantním X), čelně ne — řez jde
    // RADIÁLNĚ od povrchu, takže materiál nad horní mezí nástroj projede tak
    // jako tak. Zkoušeno a ZAMÍTNUTO: vynechat vrstvy, jejichž řez celý leží
    // nad pásem (`xEnd >= xHi`), nechá uprostřed dílu stát neobrobené plátky
    // a nos je při nájezdu ořízne — na part-18 (R8) přesně 11,8 mm² kolize
    // rychloposuvu na `N2810 G0 X46.450`, kde bez toho byla nula.
    // Mez platí pro OBRYS DESTIČKY: `xEnd` je střed nosu a plátek sahá
    // o `extF.down` níž (kulatá R; natočený polygon i víc než rádius nosu) —
    // bez toho jela R 10 s X min 15 až na X 5 (12. 10. 2026).
    // (X min na ose či pod ní: pod ní žádný materiál není — přesah se nepřičítá)
    const xLoCut = machiningRangeX ? machiningRangeX.xLo + (machiningRangeX.xLo > 0 ? extF.down : 0) : -Infinity;
    let rangeXClamped = false;
    if (machiningRangeX && xEnd < xLoCut - 1e-9) {
      xEnd = xLoCut;
      xEndBlocked = true;
      rangeXClamped = true;
    }
    let xStartLocal = rapidStartXAt(currentZ, xSurface, faceLeft ? 1 : -1);
    // S předstihem hrany řeže i hrana pod nosem (vrstvy nad čelem) — dotyk
    // i start rychloposuvu podle OBRYSU destičky (face/edgeTouch.js).
    const xTouchEdge = edgeTouchAt ? Math.max(xTouch, edgeTouchAt(currentZ)) : xTouch;
    if (xEnd >= xTouchEdge - 0.01) continue;   // destička se polotovaru nedotkne = řez vzduchem
    if (edgeTouchAt) xStartLocal = Math.max(xStartLocal, quantizeUp(xTouchEdge + feedGapFC));
    const pass = { type: 'face', z: currentZ, xStart: xStartLocal, xSurface, xEnd, blocked: xEndBlocked };
    if (faceLeft) pass.faceLeft = true;
    if (edgeBands.some(v => currentZ > v.lo - 1e-6 && currentZ < v.hi + 1e-6)) pass.edgeChipBand = true;
    // Dotyk určuje HRANA: emise by sjížděla rychloposuvem podle plánovací stopy
    // (ta hranu pod nosem nezná) až k nosu — s hranou v materiálu (CB, 2,2 mm²).
    if (xTouchEdge > xTouch + 1e-6) pass.rapidToStart = true;
    if (faceRetractCapZ !== null) pass.retractCapZ = faceRetractCapZ;
    passes.push(pass);
    // Dojezd „bez schodků" jde po KONTUŘE, a ta leží pod dolní mezí rozsahu X —
    // u zkráceného průchodu by tedy sjel přesně tam, kam se nesmí. Vynechat.
    if (prms.noStepRoughing && prms.noStepRoughingFace && xEndBlocked && !rangeXClamped) {
      // Schod se dojíždí OPAČNĚ než march, k předchozímu (mělčímu) průchodu:
      //   zprava → DOPRAVA (+Z), zleva → DOLEVA (−Z). Ta strana je už obrobená,
      //   takže se jen sloupne hřebínek; opačně by se zajelo do polotovaru.
      // traceOffsetPath vrací úseky vysoké→nízké Z; pro jízdu doprava (+Z) je
      // otočíme, doleva (−Z) jdou v původním pořadí.
      // Dojezd končí na PŘEDCHOZÍ vrstvě. S předstihem nosu (kulatá) jsou první
      // vrstvy u čela blíž než ap — dojezd o ap by přejel konec předchozí vrstvy
      // a jel posuvem vzduchem (díl uživatele 12. 10. 2026: `N270`, 4,3 mm).
      const zi = zList.indexOf(currentZ);
      const leadSpan = (layerLeadF > 0 && zi > 0) ? Math.min(step, Math.abs(currentZ - zList[zi - 1])) : step;
      const leadOut = faceLeft
        ? traceOffsetPath(currentZ, currentZ - leadSpan)
        : reverseTrace(traceOffsetPath(currentZ + leadSpan, currentZ));
      // ZA OSOU není plocha dílu: kontura je uzavřená po ose (X 0) a offset té
      // hrany leží na X −R−přídavek. Trasa ho brala jako kus dojezdu a emise
      // jela z konce vrstvy šikmo na (−1, Z846) — přes roh hotové kontury
      // (uživatel 12. 11. 2026, `N690 G1 X-1.000 Z846.000`). Kus celý za osou pryč.
      for (let k = leadOut.length - 1; k >= 0; k--) {
        const sg = leadOut[k];
        if (Math.max(sg.x1, sg.x2) < -1e-6) leadOut.splice(k, 1);
      }
      // DNO ROZSAHU X platí i pro dojezd: kontura pod průchodem může klesat
      // pod X min (střed + `extF.down` = plátek na mezi) a dojezd by po ní
      // sjel tam, kam se nesmí. Utne se v místě, kde mez protne.
      if (machiningRangeX && isFinite(xLoCut)) {
        const keep = [];
        for (const sg of leadOut) {
          const minX = sg.type === 'line' ? Math.min(sg.x1, sg.x2) : Math.min(sg.x1, sg.x2, ...(isAngleBetween(-Math.PI / 2, sg.startAngle, sg.endAngle, sg.dir === 'G2') ? [sg.cx - sg.r] : []));
          if (minX >= xLoCut - 1e-6) { keep.push(sg); continue; }
          if (sg.type === 'line' && sg.x1 >= xLoCut - 1e-6 && Math.abs(sg.x2 - sg.x1) > 1e-9) {
            const t = (xLoCut - sg.x1) / (sg.x2 - sg.x1);
            if (t > 1e-6) keep.push({ ...sg, x2: xLoCut, z2: sg.z1 + (sg.z2 - sg.z1) * t });
          }
          break;
        }
        leadOut.splice(0, leadOut.length, ...keep);
      }
      if (leadOutZLim !== null) leadOut.splice(0, leadOut.length, ...clipFaceLeadOutAtRangeStart(leadOut, leadOutZLim, sgnF));
      if (leadOut.length > 0) pass.contourLeadOut = leadOut;
    }
  }

  // První vrstva na mezi startu rozsahu může vzít víc než ap — ohlásit (pravidlo 3, výjimka).
  warnRangeStartBite({ passes, limit: rangeStartLimit, stockLoop: stockWorldPoints.length > 2 ? stockWorldPoints.map(p => ({ x: p.xReal, z: p.zReal })) : null,
    sgnF, rNose: Math.max(parseFloat(prms.toolRadius) || 0, 0), step, foundErrors });
  const zsBeforeGuards = faceZs(passes);
  // Zóny zkrácených/vynechaných průchodů k varováním hlídání (ops/face/faceZones.js).
  const fz = makeFaceZones(passes, faceLeft, step, ins.shape === 'round' ? rTipFC : 0), errFrom = foundErrors.length;
  // Hlídání geometrie DESTIČKY (čelně) — viz ops/face/insertGuard.js.
  fz.watch('insert', () => guardInsertFace({
    prms, ins, passes, foundErrors, faceLeft, step, offsetXAt, xTouchAt, planTouchAt: planTouchAtE, castingOuterAtZ, rapidStartXAt }));
  // Sjezd po kolmé stěně (pravidlo 3) — ops/face/wallLayers.js. Až ZA hlídáním
  // destičky: to zvedne průchod v toleranci svislice stěny (Z 204,000 u 204,009)
  // na vršek stěny, a teprve takový sjezd potřebuje. Dno na zNew
  // = nejvyšší offset pod rovnou částí dna plátku na straně těla (upichovák;
  // jinde jen bod), za koncem kontury (čelo dílu) osa.
  if (typeof offsetXAt === 'function') {   // ladicí skripty ho nepředávají
    const spanW = ins.flatSpanZ || 0, dirW = faceLeft ? -1 : 1;
    const nW = Math.max(1, Math.ceil(spanW / 0.1 - 1e-9));
    attachWallDescents(passes, wallDescents(zList, offsetPath, offsetXAt, faceLeft ? 1 : -1, step), (z) => {
      let m = null;
      for (let k = 0; k <= (spanW > 0 ? nW : 0); k++) {
        const zq = z + dirW * spanW * k / nW;
        const x = offsetXAt(zq) ?? (zq > maxOZ + 0.01 ? 0 : null);
        if (x === null) return null;
        if (m === null || x > m) m = x;
      }
      return m;
    });
  }
  // Hloubka vrstev (nikdy hloub než předchozí) — viz ops/face/layerDepth.js.
  const enforceLayerDepth = makeEnforceLayerDepth({
    prms, ins, passes, foundErrors, faceLeft, step, zList, xTouchAt, planTouchAt: planTouchAtE,
    castingOuterAtZ, castingOuterOrNull, planOuterOrNull, rTipFC });
  // Doběh na konci úseku — viz ops/face/regionRunOut.js. Jeho vytvoření už
  // jednou pustí hlídání hloubky vrstev (zvedá dna → zóny „depth").
  const appendRegionRunOut = fz.watch('depth', () => makeRegionRunOut({
    prms, ins, passes, faceLeft, step, zList, xTouchAt, planTouchAt: planTouchAtE, castingOuterAtZ, planOuterOrNull,
    faceOffsetOut, faceRunOut, clrXFC, rTipFC, contourTargetAt,
    rapidStartXAt, enforceLayerDepth }));
  // Hlídání DRŽÁKU (čelně) — viz ops/face/holderGuard.js. Vytvoření ho
  // jednou pustí (před doběhem úseků) → zóny „holder".
  const holderGuardFace = fz.watch('holder', () => makeHolderGuardFace({
    prms, passes, foundErrors, faceLeft, step, zListAll, xTouchAt, planTouchAt: planTouchAtE,
    offsetXAt, castingOuterOrNull, clrXFC, planLoopFC }));
  // Doběh volá uvnitř i hlídání hloubky vrstev — zvednutá dna se počítají k němu.
  let runOutAdded = fz.watch('depth', () => appendRegionRunOut());
  const runOutMsg = () => `Doběh na konci úseku: ${runOutAdded} průchodů přidáno, aby na koncích úseků nezůstal schodek.`;
  const runOutWarn = runOutAdded > 0 ? { type: 'warning', msg: runOutMsg() } : null;
  if (runOutWarn) foundErrors.push(runOutWarn);
  // Zanoření do plného materiálu nejvýš o ap pod úhlem zanoření — viz
  // ops/face/plungeDescent.js. Před držákem i za ním: obě hlídání hloubku jen
  // zvedají a držák musí vidět konečná dna (schodiště), jinak by počítal
  // s hlubšími, než jaká po zvednutí zůstanou.
  const limitDescent = makeFaceDescentLimit({
    prms, ins, passes, foundErrors, zList, xTouchAt, planTouchAt: planTouchAtE, castingOuterOrNull, planOuterOrNull, rTipFC, faceOffsetOut });
  fz.watch('descent', () => limitDescent(false));
  fz.watch('holder', () => holderGuardFace(false));
  fz.watch('descent', () => limitDescent(true));
  fz.watch('holder', () => holderGuardFace(true));
  fz.watch('depth', () => enforceLayerDepth());
  // Poslední hlídání vrstev umí řetěz ještě ZVEDNOUT (neobrobený pás nad ním
  // se měří k offsetové čáře) a konec úseku tím ustoupí — doběh přidaný výš
  // pak chybí a pod nosem zůstane oblouk (uživatel 31. 10. 2026, part-25
  // Z4,932: „zůstane rádius od nože na polotovaru"). Doplnit znovu na NOVÉ
  // konce úseků a projít TATÁŽ hlídání (u destičky bez kuželu jde doběh na
  // cíl kontury, takže i omezení sjezdu).
  const runOutLate = fz.watch('depth', () => appendRegionRunOut());
  if (runOutLate > 0) {
    fz.watch('descent', () => limitDescent(true));
    fz.watch('holder', () => holderGuardFace(true));
    fz.watch('depth', () => enforceLayerDepth());
  }
  if (runOutLate > 0) {
    runOutAdded += runOutLate;
    if (runOutWarn) runOutWarn.msg = runOutMsg();
    else foundErrors.push({ type: 'warning', msg: runOutMsg() });
  }
  // Dojezd do mezery po vyhozeném průchodu by jel do neobrobeného materiálu.
  dropLeadOutOverGap({ passes, before: zsBeforeGuards, faceLeft, step });
  fz.attach(foundErrors, errFrom);

  // ── Dojezd se zastaví v ROHU (kde zahne do stěny rovnoběžné s osou) ──
  // Dojezd „bez schodků“ sleduje konturu k obrobené straně, aby sloupl schod
  // po předchozím průchodu. Jak ale kontura zahne do stěny ROVNOBĚŽNÉ S OSOU
  // (úsek s konstantním X, pohyb jen v Z), schod tam už žádný není — ten kus
  // už obrobil průchod v tom Z sám a nůž po něm jen tře bokem nosu. Dojezd se
  // proto v tom rohu utne (nález uživatele 19. 8. 2026).
  // Jen když vrstva stěnu nad sebou opravdu pokryje (klíč `facePastAxis`,
  // face/axisOvertravel.js `faceWallCovered`) — u CB/SB ne a hřebínek zůstal.
  if (!ins.facePastAxis || faceWallCovered(prms, step)) {
    let cornerTrim = 0;
    for (const p of passes) {
      if (p.type !== 'face' || !p.contourLeadOut) continue;
      const at = p.contourLeadOut.findIndex(sg => sg.type === 'line'
        && Math.abs(sg.x2 - sg.x1) < 0.01 && Math.abs(sg.z2 - sg.z1) > 0.01);
      // Jen ROH, tedy osový úsek AŽ ZA sloupnutím schodu. Dojezd, který je
      // osový už od začátku, je jiný případ: tam žádný schod není sloupnutý
      // a běh po plášti materiál ODEBÍRÁ (změřeno modelem úběru: zahození
      // všech = +75 mm² zbytku na part-16, včetně vyhozeného výjezdu po kuželu,
      // který na osový úsek na Z233,932 navazuje).
      if (at < 1) continue;
      // KULATÁ (klíč `faceCornerCusp`, 18. 12. 2026, průchod nožů čelně, u1 R3):
      // vrstva se pláště dotkne nosem jen v jednom bodě, takže mezi rohem a
      // koncem předchozí vrstvy zůstane hřebínek R − √(R² − (g/2)²). Nad
      // tolerancí kontroly (0,1 mm) se dojezd neutne (u1: g 2,78 → 0,34 mm).
      if (ins.faceCornerCusp) {
        const R0 = Math.max(parseFloat(prms.toolRadius) || 0, 0);
        const g = Math.abs(p.contourLeadOut[at].z2 - p.contourLeadOut[at].z1) - 0.4;
        const cusp = g >= 2 * R0 ? R0 : R0 - Math.sqrt(R0 * R0 - g * g / 4);
        if (cusp > 0.1) continue;
      }
      const keep = p.contourLeadOut.slice(0, at);
      // NEUTÍNAT PŘESNĚ V ROHU — nechá se PŘESAH 0,4 mm. Není to obráběcí
      // pravidlo, ale numerická rezerva pro dynamický model polotovaru
      // (`rapidStock` v gcodeEmit): když dráha skončí přesně na rohu offsetu,
      // stopy sousedních průchodů se jen DOTKNOU a v modelu zůstane JEHLA —
      // na part-16 vyskakuje zbytek na Z243,5 z 10,41 na 16,17 mm (sousedí
      // 11,06 a 9,67) a `finDeepCut` na ni zahodí CELÝ dokončovací úsek po
      // kuželu: 19 mm² neobrobeného a falešné ⚠. 0,4 mm = krok vzorkování
      // obálky (`samplePartingEnvelope`); náhodných 0,226 mm před opravou (b)
      // stačilo, takže je to rezerva s margínem, ne těsná hodnota. Rádius nosu
      // se na to NEHODÍ: u kulaté destičky R8 by přesah spolkl celý osový úsek
      // a ořez by na part-18 nikdy nenastal.
      const sg = p.contourLeadOut[at];
      const dz = Math.sign(sg.z2 - sg.z1) * Math.min(Math.abs(sg.z2 - sg.z1), 0.4);
      if (Math.abs(dz) > 0.05) keep.push({ ...sg, x2: sg.x1, z2: sg.z1 + dz });
      p.contourLeadOut = keep;
      cornerTrim++;
    }
    if (cornerTrim > 0)
      foundErrors.push({ type: 'warning', msg: `Dojezd bez schodků: ${cornerTrim} dojezdů zastaveno v rohu — dál kontura běží rovnoběžně s osou, kde žádný schod není a nůž by jen třel.` });
  }

  // ── Dojezd na VLASTNÍM kuželu destičky je zbytečný ──
  // Dojezd „bez schodků" sleduje konturu k obrobené straně, aby sloupl schod.
  // Kde ale kontura stoupá přesně pod úhlem natočení destičky, žádný schod
  // není: spodní hrana ten tvar udělala už samotným řezem, takže dojezd jen
  // tře po hotovém povrchu a nic neubere (nález uživatele 19. 8. 2026 —
  // „samotné nastavení úhlu plátku udělá spodní stranou požadovaný tvar").
  // Dojezd se proto zahodí, jen když je CELÝ na tomhle kuželu; jakmile v něm
  // je oblouk nebo úsek s jiným sklonem, schod tam zůstává a dojezd jede.
  if (prms.respectInsertGeometry && ins.hasFlankGeometry) {
    const phiL = -(parseFloat(prms.toolAngle) || 0);
    if (phiL > 0.01) {
      const tanL = Math.tan(Math.min(89.5, phiL) * Math.PI / 180);
      let idleLead = 0;
      for (const p of passes) {
        if (p.type !== 'face' || !p.contourLeadOut) continue;
        // Znaménko rozhoduje: kužel po destičce KLESÁ ve směru jízdy dojezdu
        // (x ubývá o tan φ). Úsek, který naopak stoupá, je schod, který hrana
        // NEUDĚLALA — ten se dojet musí, takže `Math.abs` na sklonu by byl
        // tichý omyl.
        const onCone = p.contourLeadOut.every(sg => sg.type === 'line'
          && Math.abs(sg.z2 - sg.z1) > 1e-9
          && Math.abs((sg.x2 - sg.x1) / Math.abs(sg.z2 - sg.z1) + tanL) < 0.01);
        if (onCone) { delete p.contourLeadOut; idleLead++; }
      }
      if (idleLead > 0)
        foundErrors.push({ type: 'warning', msg: `Dojezd bez schodků: ${idleLead} dojezdů vynecháno — kontura tam stoupá pod úhlem natočení destičky (${phiL.toFixed(0)}°), takže schod nevzniká a dojezd by jen třel po hotovém povrchu.` });
    }
  }
  // Konec dojezdu, který nic neodebere (schod vzal už nos předchozího průchodu) — pravidlo 5.
  trimIdleLeadOuts({ passes, foot: toolFootprintVisual(prms) || toolFootprint(prms), faceLeft, step, stockLoop: planLoopFC, bodyWide: !!ins.faceLeadIdleByFresh });   // skutečný tvar destičky (vedlejší břit CL 5° schod sebere)
  if (ins.faceRapidOverRest) lowerFaceRapidStarts({ passes, foot: toolFootprintVisual(prms), stockLoop: planLoopFC, gap: feedGapFC });   // nájezd nad zbylým polotovarem (pravidlo 5)
  // Dojezd, který i po úklidu končí na ose, přejede osu (face/axisOvertravel.js) — až tady:
  // nečinný konec po kuželu destičky (CB) se odstřihne a za osu se nejede.
  for (const p of passes) if (p.type === 'face' && p.contourLeadOut) leadOutPastAxis(p.contourLeadOut, axisPastF, faceLeft ? -1 : 1, rTipFC);
  axisStubWarn();   // čep u osy až za hlášeními držáku (kontrola páruje zónu s prvním hlášením)
}

// PODÉLNÉ HRUBOVÁNÍ (RIGHT → LEFT, standardní soustružení).
