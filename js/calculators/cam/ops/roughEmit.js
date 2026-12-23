// ╔═══════════════════════════════╗
// ║  OPERACE: EMISE HRUBOVÁNÍ           ║
// ╚═══════════════════════════════╝
// Vyňato z `cam/gcodeEmit.js` (rozdělení podle OPERACÍ, plán §3.A).
// Projde `calc.passes` a vydá z nich G-kód; končí odjezdem na bezpečnou
// polohu. Dokončování (`ops/finishEmit.js`) na to navazuje.
//
// PROČ JEDEN PARAMETR `E`: stejný důvod jako u `finishEmit`. Emise je jedna
// souvislá procedura nad sdíleným prostředím — poloha nástroje (`cur`),
// číslování bloků, DVA modely materiálu (`rapidStock` = skutečný zbytek,
// plánovací obrys) a jejich dotazy. Rozepsat to na čtyřicet parametrů by tu
// vazbu jen zamaskovalo; `E` ji přiznává.
//
// VRACÍ dvě hodnoty, které musí přetéct do dokončování:
//   • `simCounter`          — číslování simulačních bodů pokračuje,
//   • `holderShallowBodies` — počítadlo pro závěrečnou poznámku.
// Všechno ostatní se mutuje na místě (`cur` je objekt, modely materiálu taky).

import { segmentHitsPath } from '../contourBuild.js';
import { polyArea, toolSweep } from '../../../geom/geomCore.js';
import { toolFootprintVisual, toolFootprint } from '../materialRemoval.js';
import { getInsert } from '../inserts/index.js';
import { rapidFeedGap } from '../camMath.js';
import { makeFaceTransitGuard } from '../faceTransitGuard.js';
import { emitZigzagPass } from './zigzagEmit.js';
import { arcFeedFactor } from '../arcFeedComp.js';
import { arcSignedR } from '../arcSign.js';
import { passDepth, chipThinActive, chipRatio, chipMargin } from '../feedTuning.js';
import { shiftApproachOffFlank } from './approachFlank.js';

/**
 * @param E  sdílené emisní prostředí z `generateAutoGCode()`
 * @returns  — { simCounter, holderShallowBodies }
 */
export function emitRoughing(E) {
  const {
    calc, prms, addCmt, addN, note, arcR, flipArc, xDia,
    cur, setPos, clipZGc, clipFaceRetractZ, safeRapidTo,
    emitDescendX, emitBodyX, emitLiftX, emitLeadOutLine, emitOverCutRapid, airSplitAxial,
    offsetExitZ, gcOffsetXAt, planTopXAtZ, travelTopXAtZ, trimLeadOutToStock,
    rapidStock, rapidStockPlan, rapidBlockers, rapidHitsStock, rapidHitsPlan, rapidCutArea, rapidTopX,
    rapidStopX, rapidStopZ, rapidClrZGc, rapidStopXAt, noseFrontClear,
    holderHitsStock, holderPlanAreaAt,
    noteCutMove, noteCutArc, noteCutPass, residualTopXAtZ,
    entryAngleDegGc, stepGc, tipRGc, rDist, rDistZ, feedTrack,
  } = E;
  // Konstantní posuv na oblouku (cam/feedTuning.js): poměr k dalšímu bloku.
  const arcFeed = (seg) => { if (feedTrack && prms.arcFeedComp) feedTrack.arcK = arcFeedFactor(seg, tipRGc); };
  if (feedTrack) feedTrack.cur = cur;   // řádky hrubování si nesou odkud/kam (tag = průchod níž)
  const chipOn = !!feedTrack && chipThinActive(prms);   // konst. tloušťka třísky (feedTuning.js)
  const insGc = getInsert(prms);
  const isPartingGc = !!insGc.cutsFullWidth;
  // ── KONCOVÝ VZDUCH DOJEZDU SE NEJEDE (audit 22. 11. 2026, pravidlo 5) ──
  // Dojezd „bez schodků" po šikmé stěně nahoru na vršek schodu: klínek mezi
  // koncem vrstvy a stěnou ubrala už hlavní hrana polygonu během vrstvy,
  // takže úsek po stěně jel posuvem vzduchem (part-15 `N330 G1 X50.583
  // Z236.194` 5,2 mm, part-21 3,3 mm na každé vrstvě). Koncové ŠIKMÉ úsečky,
  // které celou destičkou z plánovacího zbytku neuberou nic (práh kontroly
  // P5: 0,01 mm²/mm), se zahodí — odskok odjede rovnou od konce vrstvy.
  // I koncové VODOROVNÉ úsečky (part-1: svislý dojezd po čele 14,5 mm a za ním
  // 0,05 mm vodorovně — ten kousek jinak zastavil celé zahození). Oblouky zůstávají.
  // KULATÁ (audit 24. 11. 2026): dojezdem po stěně řeže kružnicí nosu, kterou
  // plánovací zbytek nevidí celou (round-r10-left-full-steps: s prahem
  // 0,01 zahozený dojezd nechal 0,2 mm na Z220,8) — proto přísnější práh
  // 0,002 mm²/mm. Posuv vzduchem kulaté −9, bez nového zbytku.
  // Plánovací zbytek se ubírá celou destičkou (noteCutPts), takže zná i to,
  // co z klínku u stěny vzala hlavní hrana. Ubere úsečka víc než perMm mm²/mm?
  let visFoot = null;
  // Plocha (mm²), kterou úsečka ubere z plánovacího zbytku; null = nelze změřit.
  const planCutArea = (x1, z1, x2, z2) => {
    if (!rapidStockPlan) return null;
    try {
      visFoot = visFoot || toolFootprintVisual(prms);
      return Math.abs(polyArea(rapidStockPlan.collide(toolSweep(visFoot, [{ x: x1, z: z1 }, { x: x2, z: z2 }]))));
    } catch { return null; }
  };
  const realCutArea = (x1, z1, x2, z2) => {   // totéž proti skutečnému zbytku; null = nelze změřit → Infinity
    if (!rapidStock) return Infinity;
    try { visFoot = visFoot || toolFootprintVisual(prms); return Math.abs(polyArea(rapidStock.collide(toolSweep(visFoot, [{ x: x1, z: z1 }, { x: x2, z: z2 }])))); } catch { return Infinity; }
  };
  const planCutsAlong = (x1, z1, x2, z2, perMm) => {
    const a = planCutArea(x1, z1, x2, z2);
    return a === null || a >= perMm * Math.hypot(x2 - x1, z2 - z1);   // nelze změřit = řez (dojezd zůstane)
  };
  // Pojistka: zbytek zná tělo průchodu z PLÁNU (`noteCutPass` až po
  // `pass.zEnd`). Když emise tělo ukončila jinde, mohl by být optimistický —
  // pak se nic nezahazuje.
  // PRVNÍ ÚSEK SE MĚŘÍ ODKUD SE OPRAVDU JEDE (audit 25. 11. 2026): dojezd
  // začíná na obrysu, často kousek POD koncem vrstvy (part-13 X75,766 proti
  // vrstvě X75,922, polygon-ramp-exit-nose o 0,015 mm). Emise jede z konce
  // vrstvy rovnou na konec úsečky (výš jen radiálně, `leadOutClimb`), ale
  // měřila se úsečka od obrysu — ta ukousla roh materiálu, kam program
  // nikdy nesjede (part-13 `N600`: 0,40 mm² místo 0,07), a dojezd zůstal
  // jako posuv vzduchem. Jen polygon: u kulaté plán nevidí celý řez kružnicí
  // nosu a dojezd zahozený takhle nechal schodek u stěny
  // (cam-round-left-full-steps, Z194,5).
  const dropAirTail = (segs, pass) => {
    if (!segs) return segs;
    if (!pass || Math.abs(cur.z - pass.zEnd) > 0.05) return segs;
    let n = segs.length;
    while (n > 0) {
      const s = segs[n - 1];
      if (s.type !== 'line') break;
      const first = n === 1 && insGc.shape === 'polygon' && Math.abs(s.z1 - cur.z) <= LEADOUT_CLIMB_DZ;
      const x1 = first ? Math.max(s.x1, cur.x) : s.x1, z1 = first ? cur.z : s.z1;
      if (planCutsAlong(x1, z1, s.x2, s.z2, insGc.shape === 'polygon' ? 0.01 : 0.002)) break;
      n--;
    }
    return n === segs.length ? segs : segs.slice(0, n);
  };
  // KONEC DOJEZDU VZDUCHEM, MĚŘENO ZA EMISÍ (audit CAM 25. 11. 2026,
  // pravidlo 5): `dropAirTail` měří předem, kdy plánovací zbytek ještě nezná
  // úseky dojezdu před koncem — výstup od stěny pak „ubírá" to, co vezme už
  // úsek po Z těsně před ním (part-13 `N680` 7,2 mm, ubráno 0,0095 mm²).
  // Před úsekem k ≥ 1: jsou-li zbylé úseky jen úsečky a z aktuálního
  // plánovacího zbytku (od skutečné polohy) neuberou nic, nejedou se.
  // „Nic" = práh pravidla 5 (0,01 mm²/mm) i u kulaté: přísný práh 0,002
  // patří k `dropAirTail` (stěna, kterou plán vidí jen předem); tady zbytek
  // zná i úsek před ním (u2 nR3 ap 2,5: výstup po stěně 3,1 mm ubral 0,02 mm²
  // u konce — cíp po nosu R3 předchozí vrstvy, kontrola: posuv vzduchem).
  const leadOutRestInAir = (segs, k) => {
    if (k === 0) return false;
    let px = cur.x, pz = cur.z;
    for (let q = k; q < segs.length; q++) {
      const s = segs[q];
      if (s.type !== 'line' || planCutsAlong(px, pz, s.x2, s.z2, 0.01)) return false;
      px = s.x2; pz = s.z2;
    }
    return true;
  };
  // ÚVODNÍ VZDUCH DOJEZDU (audit CAM 25. 11. 2026, pravidlo 5): dojezd
  // nejdřív vystoupá po stěně, kterou už hlavní hrana ubrala, a teprve další
  // úsek řeže (lathe-zigzag-v-insert-size `N1750` 4,6 mm, ubráno 0; hned za
  // ním 121 mm²). Úvodní úsečka ven od osy, která z plánovacího zbytku nic
  // neubere, se jede rychloposuvem JEN V X (ne dvouosý G0 — Fanuc ho nejede
  // po přímce) o 0,5 mm pod její konec; zbytek posuvem (pravidlo „rychloposuv
  // končí 0,5 nad materiálem"). Jen když rychloposuv nenarazí ani do zbytku,
  // ani do plánovacího zbytku a sám nic neubere. Vrací true = vydáno.
  // Dojezd z JEDINÉ úsečky jen nad 3 mm (výstup kulaté po stěně o vrstvu výš —
  // round-r10-chain-beyond-section `N890` 4 mm, ubráno 0; audit 26. 11. 2026):
  // zbytek 0,5 mm jede posuvem, „dojezd vždy" zůstane. Krátký výstup na schod
  // (2,5 mm, cam-round-left-full-steps) zahlazuje schodek jedním posuvem.
  const longHead = (seg) => Math.hypot(seg.x2 - cur.x, seg.z2 - cur.z) > 3;
  const emitLeadOutHeadRapid = (seg) => {
    if (seg.type !== 'line') return false;
    const xs = seg.x2 - 0.5;
    if (xs < cur.x + 0.5) return false;
    const perMm = insGc.shape === 'polygon' ? 0.01 : 0.002;
    // Úsečka smí ubrat i víc než přísný práh kulaté, když to, co náhradní
    // dráha (rychloposuv v X + posuv posledních 0,5 mm) nevezme, je v průměru
    // tenčí než 0,01 mm (práh pravidla 5) — úsečka se tu nezahazuje, jen se její začátek jede
    // rychloposuvem. Karusel R5 ap 6 `N1060` (audit 25. 11. 2026): výstup
    // 4,4 mm po stěně se v Z stáčí o 0,15 mm ke stěně a škrtne o ni
    // 0,014 mm² (tloušťka 0,003 mm).
    const len = Math.hypot(seg.x2 - cur.x, seg.z2 - cur.z);
    const aSeg = planCutArea(cur.x, cur.z, seg.x2, seg.z2);
    if (aSeg === null) return false;
    if (aSeg >= perMm * len) {
      const aTail = planCutArea(xs, cur.z, seg.x2, seg.z2);
      if (aTail === null || aSeg - aTail > 0.01 * len) return false;   // práh pravidla 5 (ap 6 u2-RD: 0,039 mm² na 6 mm, 22. 12. 2026)
    }
    if (rapidHitsStock(cur.x, cur.z, xs, cur.z) || rapidHitsPlan(cur.x, cur.z, xs, cur.z)) return false;
    if (planCutsAlong(cur.x, cur.z, xs, cur.z, perMm)) return false;
    simCounter += 1; addN(`G0 X${xDia(xs)}`, simCounter); setPos(xs, cur.z);
    const fx = cur.x, fz = cur.z;
    simCounter += 1; addN(`G1 X${xDia(seg.x2)} Z${seg.z2.toFixed(3)} F${prms.feed}`, simCounter); setPos(seg.x2, seg.z2);
    noteCutMove(fx, fz, seg.x2, seg.z2);
    return true;
  };
  // SJEZD NA ZAČÁTEK RAMPY BOKEM DO KLÍNU (audit CAM 25. 11. 2026, pravidlo 6):
  // začátek rampy leží nad zbytkem jen pod NOSEM — plán i emise měří stopou
  // nosu. Spodní hrana polygonu sahá za špičkou proti směru řezu a při svislém
  // sjezdu zabere do klínu odlitku u stěny (pocket-wall-at-plunge-angle
  // `N2440`: vrstva X16,978, sjezd na Z209,927, klín odlitku Z214–219,
  // 4,32 mm² proti syrovému odlitku, pod nosem nic). Celá rampa se proto
  // posune po směru řezu (po 0,25 mm), až sjezd (4 mm nad začátek rampy) celou
  // destičkou z plánovacího zbytku neubere víc než 0,1 mm²; dosednutí musí
  // zůstat aspoň 1 mm před koncem těla. Klín, ke kterému se nesmí, zůstane
  // stát (jako stín čáry zanoření). Jen polygon. Vrací true = posunuto.
  const shiftedTips = [];   // posunuté rampy: na jejich špičku navazuje další krok řetězu (rampFeedFrom níž)
  const shiftRampOffWedge = (pass, zDir) => {
    if (insGc.shape !== 'polygon' || !rapidStockPlan) return false;
    const r = pass.ramp;
    if (!r || !Number.isFinite(r.x0) || !Number.isFinite(r.z0)) return false;
    // Jen to, co ubere destička MIMO stopu nosu (nos sjíždí na začátek rampy
    // podle plánu — i do pásu přídavku polotovaru, pravidlo 9).
    let noseFoot = null;
    const hit = (z) => {
      const a = planCutArea(r.x0 + 4, z, r.x0, z);
      if (a === null) return null;
      try {
        noseFoot = noseFoot || toolFootprint(prms);
        return a - Math.abs(polyArea(rapidStockPlan.collide(toolSweep(noseFoot, [{ x: r.x0 + 4, z }, { x: r.x0, z }]))));
      } catch { return null; }
    };
    // Záběr mimo nos klesá, jak se sjezd vzdaluje od klínu; posune se tam,
    // kde už neklesá (zbyde jen stálý dotek pásu přídavku, pocket-wall 0,83),
    // a jen když tím klesne aspoň o 0,5 mm² (tolerance doteku bokem, P6).
    const a0 = hit(r.z0);
    if (a0 === null || a0 <= 0.5) return false;
    let prev = a0;
    for (let k = 1; k <= 200; k++) {
      const dz = -zDir * 0.25 * k;   // po směru řezu (zprava: −Z)
      const zl = pass.zStart - dz;
      if (zDir * (zl - pass.zEnd) > -1) return false;
      const a = hit(r.z0 - dz);
      if (a === null) return false;
      if (prev - a < 0.01) {
        if (a0 - a < 0.5) return false;
        pass.ramp = { ...r, z0: r.z0 - dz };
        shiftedTips.push({ x: pass.x, z0: pass.zStart, z1: zl });
        pass.zStart = zl;
        return true;
      }
      prev = a;
    }
    return false;
  };
  // ÚVODNÍ VZDUCH ČELNÍHO DOJEZDU POLYGONU (audit CAM 25. 11. 2026, pravidlo 5):
  // hlavní hrana natočené destičky (PSKNR −15°) vezme při čelním řezu schod
  // u stěny rovnoběžné s ní celý — dojezd po té stěně o vrstvu nahoru pak jede
  // posuvem vzduchem (part-25 `N1360`, face-psknr `N1320`,
  // lathe-face-casting-axial `N740`, ~3 mm, ubráno 0). Tělo vrstvy se do
  // plánovacího zbytku zapíše až na konci průchodu → měří se až po zápisu těla.
  // Úvodní úsečka, která nic neubere, se objede: `G0 Z` (jen jedna osa) o 0,5
  // před její konec a zbytek posuvem. Jen polygon — kulatá drží „dojezd vždy"
  // (uživatel 13. 10. 2026, `faceLeadOutInAir`). Vrací true = vydáno.
  const emitFaceLeadOutHeadRapid = (seg, pass, xBody0) => {
    if (insGc.shape !== 'polygon' || seg.type !== 'line') return false;
    const dirZ = pass.faceLeft ? -1 : 1;
    const zs = seg.z2 - dirZ * 0.5;
    if (dirZ * (zs - cur.z) < 0.5) return false;
    if (xBody0 - cur.x > 1e-6) noteCutMove(xBody0, cur.z, cur.x, cur.z);
    if (planCutsAlong(cur.x, cur.z, seg.x2, seg.z2, airPerMm)) return false;
    // Stěna stoupá od osy (ap 6 čelně u1-SB `N1480`, kužel SB): G0 Z v X konce řezu
    // vjede do dílu → nejdřív G0 X po vybrané vrstvě na X konce úsečky, pak G0 Z.
    // Klín pod kuželem vzala hlavní hrana, plánovací zbytek ho nezná (ubírá
    // stadionem nosu) → oba zbytky se měří rozdílově obrysem destičky níž.
    const xFirst = seg.x2 > cur.x + 0.05 && rapidHitsPlan(cur.x, cur.z, cur.x, zs) && !planCutsAlong(cur.x, cur.z, seg.x2, cur.z, airPerMm);
    const xr = xFirst ? seg.x2 : cur.x;
    if ((!xFirst && rapidHitsPlan(cur.x, cur.z, cur.x, zs)) || planCutsAlong(xr, cur.z, xr, zs, airPerMm)) return false;
    // Syrový zbytek se ubírá jen stadionem kolem nosu (`toolFootprint`) — klín,
    // který vzala hlavní hrana, v něm stojí dál a `rapidHitsStock` by tu hlásil
    // dotyk vždy (0,8 mm²/mm pásem pod nosem). Rychloposuv je proto bezpečný,
    // když skutečný obrys destičky (`toolFootprintVisual`) při něm do syrového
    // zbytku nezabere NIC NAVÍC proti tomu, kde destička po řezu už stojí.
    if (!rapidStock) return false;
    try {
      visFoot = visFoot || toolFootprintVisual(prms);
      const p0 = { x: cur.x, z: cur.z }, path = [p0, ...(xFirst ? [{ x: xr, z: cur.z }] : []), { x: xr, z: zs }];
      const extra = (st) => Math.abs(polyArea(st.collide(toolSweep(visFoot, path)))) - Math.abs(polyArea(st.collide(toolSweep(visFoot, [p0, { x: cur.x, z: cur.z + dirZ * 1e-3 }]))));
      if (extra(rapidStock) > 0.05 || (xFirst && rapidStockPlan && extra(rapidStockPlan) > 0.05)) return false;
    } catch { return false; }
    if (xFirst) { simCounter += 1; addN(`G0 X${xDia(xr)}`, simCounter); setPos(xr, cur.z); }
    simCounter += 1; addN(`G0 Z${zs.toFixed(3)}`, simCounter); setPos(cur.x, zs);
    const fx = cur.x, fz = cur.z;
    simCounter += 1; addN(`G1 X${xDia(seg.x2)} Z${seg.z2.toFixed(3)} F${prms.feed}`, simCounter); setPos(seg.x2, seg.z2);
    noteCutMove(fx, fz, seg.x2, seg.z2);
    return true;
  };
  // ÚVODNÍ VZDUCH NÁJEZDU PO KONTUŘE (audit CAM 25. 11. 2026, pravidlo 5):
  // nájezd začíná nad obrobenou stěnou a první úsečka sjíždí posuvem
  // vzduchem (lathe-zigzag-stock-valley `N2700` 45° 4 mm, ubráno 0). Když
  // z plánovacího zbytku nic neubere, jede se po osách: `G0 Z` na její
  // konec, `G0 X` na 0,5 nad něj a posledních 0,5 posuvem. Jen když nad
  // koncem v tom Z není zbytek blíž než Stop rychloposuvu (`rapidStopXAt`) —
  // jinak by posuv sjížděl svisle do materiálu (pravidlo 6) — a obě rychlé
  // dráhy nenarazí ani nic neuberou. Vrací true = vydáno.
  const airPerMm = insGc.shape === 'polygon' ? 0.01 : 0.002;
  // Po osách vzduchem k bodu (xT, zT): `G0 Z`, `G0 X` na 0,5 nad něj a
  // posledních 0,5 posuvem. Vrací false (nic nevydáno), když by rychlé
  // dráhy narazily nebo něco ubraly, nebo by posuv sjížděl svisle přes zbytek.
  const rapidAxesTo = (xT, zT) => {
    // Kulatá: zastavení podle kružnice nosu bývá nad cílem víc než 0,5
    // (stock-valley R 10: 0,86) — posuv pak dojede zbytek, nejvýš 2 mm.
    const stop = rapidStopXAt(zT);
    const xs = Math.max(xT + 0.5, stop ?? -Infinity);
    if (xs > xT + 2 + 1e-6 || xs > cur.x - 0.5) return false;
    const clear = (x1, z1, x2, z2) => !rapidHitsStock(x1, z1, x2, z2) && !rapidHitsPlan(x1, z1, x2, z2) && !planCutsAlong(x1, z1, x2, z2, airPerMm);
    const moveZ = Math.abs(zT - cur.z) > 1e-6;
    if (moveZ && !clear(cur.x, cur.z, cur.x, zT)) return false;
    if (!clear(cur.x, zT, xs, zT)) return false;
    if (moveZ) { simCounter += 1; addN(`G0 Z${zT.toFixed(3)}`, simCounter); setPos(cur.x, zT); }
    simCounter += 1; addN(`G0 X${xDia(xs)}`, simCounter); setPos(xs, cur.z);
    simCounter += 1; addN(`G1 X${xDia(xT)} F${prms.feed}`, simCounter); setPos(xT, zT);
    noteCutMove(xs, zT, xT, zT);
    return true;
  };
  const emitLeadInHeadRapid = (seg) => {
    if (seg.type !== 'line' || typeof rapidStopXAt !== 'function') return false;
    if (planCutsAlong(cur.x, cur.z, seg.x2, seg.z2, airPerMm)) return false;
    return rapidAxesTo(seg.x2, seg.z2);
  };
  // ÚVODNÍ VZDUCH RAMPY (audit CAM 25. 11. 2026, pravidlo 5): vzduch rampy
  // se pozná jen podle obrysu polotovaru (`planTopXAtZ`), ne podle toho, co
  // už ubraly předchozí vrstvy. Rampa poslední vrstvy hump-first `N4970`
  // leží přesně na rampě vrstvy před ní — 15,5 mm posuvem, ubráno 0. Úvodní
  // kus rampy, který z plánovacího zbytku nic neubere (po 1 mm), se objede
  // po osách (`rapidAxesTo`) do bodu na rampě; dál rampa jede jako dřív.
  // Poslední milimetr zůstává rampou vždy. Jen kus delší než 3 mm (mez P5).
  const emitRampHeadRapid = (x1, z1) => {
    if (typeof rapidStopXAt !== 'function') return;
    const x0 = cur.x, z0 = cur.z, len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.ceil(len - 1e-9);
    if (n < 4) return;
    const at = (t) => ({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t });
    // Měří se SOUHRN od začátku rampy (jako P5: průměr přes pohyb), ne každý
    // milimetr zvlášť: plánovací model nese fantomové proužky ~0,01 mm² podle
    // polohy dílu (karusel zrcadlem u2-VJ, 18. 12. 2026: 4. mm 0,009 proti
    // prahu 0,0085 → rampa jela 4 mm posuvem vzduchem, zprava ne). Milimetr,
    // který opravdu řeže (5× práh), hledání zastaví vždy.
    let k = 0, sum = 0;
    const segLen = len / n;
    for (; k < n - 1; k++) {
      const a = at(k / n), b = at((k + 1) / n);
      const aSeg = planCutArea(a.x, a.z, b.x, b.z);
      if (aSeg === null || aSeg >= 5 * airPerMm * segLen || sum + aSeg >= airPerMm * segLen * (k + 1)) break;
      sum += aSeg;
    }
    const p = at(k / n);
    if (Math.hypot(p.x - x0, p.z - z0) < 3) return;
    if (planCutsAlong(x0, z0, p.x, p.z, airPerMm)) return;
    rapidAxesTo(p.x, p.z);
  };
  // PRÁZDNÝ ČELNÍ PRŮCHOD (audit CAM 25. 11. 2026, pravidlo 5): poslední
  // vrstva čelně za koncem polotovaru (round-r10-face-small-fillet Z−14,783:
  // zápich 14,8 mm + dojezd 4,7 mm, ubráno 0, plánovací zbytek 0,009 mm²).
  // Ubere-li zápich s dojezdem dohromady z plánovacího zbytku méně než mez
  // vzduchu na mm, průchod se nevydá vůbec. Dojezd s obloukem → měří se dál
  // po staru (průchod zůstane). Nejde o vynechání dojezdu (to drží
  // `faceLeadOutInAir`, „dojezd vždy"), ale celého průchodu bez řezu.
  const facePassInAir = (pass) => {
    if (pass.type !== 'face' || !Number.isFinite(pass.xStart) || !Number.isFinite(pass.xEnd)) return false;
    const pts = [{ x: pass.xStart, z: pass.z }, { x: pass.xEnd, z: pass.z }];
    for (const sg of pass.contourLeadOut || []) {
      if (sg.type !== 'line') return false;
      pts.push({ x: sg.x2, z: sg.z2 });
    }
    let a = 0, len = 0;
    for (let k = 1; k < pts.length; k++) {
      const c = planCutArea(pts[k - 1].x, pts[k - 1].z, pts[k].x, pts[k].z);
      if (c === null) return false;
      a += c; len += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
    }
    return len > 0 && a < airPerMm * len;
  };
  let simCounter = E.simCounter;
  let holderShallowBodies = E.holderShallowBodies;
  // PŘEJEZD VZDUCHEM SE DOTÝKÁ JEN MÍSTY (24. 9. 2026). Mezera ve vzduchu
  // se dřív jela CELÁ posuvem, jakmile rychloposuv kdekoli narazil do
  // zbytku — typicky jen u vůlí nafouknutých rohů polotovaru na jejích
  // koncích. Nález 24. 9. 2026 (upichovák, vrstva přes stěnu podle
  // pravidla 1): 50 mm vzduchu posuvem (pravidlo 5). Přejezd se teď dělí po
  // 1 mm a posuvem jedou jen úseky, kde rychloposuv naráží (táž dvojice
  // modelů jako dřív); krátké mezery mezi nimi (< 2 mm) se jedou posuvem.
  // První blok vydá s aktuálním čítačem, další si čítač posunou samy.
  const emitAirZ = (X, zTo) => {
    const z0 = cur.z;
    const n = Math.max(1, Math.ceil(Math.abs(zTo - z0) - 1e-9));
    const runs = [];
    // Blok 16 mm se ptá NAJEDNOU: stopa kousku je podmnožinou stopy bloku,
    // takže když nenarazí blok, nenarazí žádný jeho milimetr (výsledek je
    // týž, polygonových operací desetkrát méně — dlouhé přejezdy vzduchem).
    const zk = (k) => z0 + (zTo - z0) * k / n;
    const hits = (a, b) => rapidHitsStock(X, zk(a), X, zk(b)) || rapidHitsPlan(X, zk(a), X, zk(b));
    const free = new Uint8Array(n);
    for (let a = 0; a < n; a += 16) { const b = Math.min(n, a + 16); if (b - a > 1 && !hits(a, b)) free.fill(1, a, b); }
    for (let k = 0; k < n; k++) {
      const za = zk(k), zb = zk(k + 1);
      const hit = free[k] ? false : hits(k, k + 1);
      const last = runs[runs.length - 1];
      if (last && last.hit === hit) last.z = zb; else runs.push({ hit, z: zb, z0: za });
    }
    for (let k = 1; k < runs.length - 1; k++) if (!runs[k].hit && Math.abs(runs[k].z - runs[k].z0) < 2) runs[k].hit = true;
    const merged = [];
    for (const r of runs) {
      const last = merged[merged.length - 1];
      if (last && last.hit === r.hit) last.z = r.z; else merged.push({ ...r });
    }
    merged.forEach((r, k) => {
      if (k > 0) simCounter += 1;
      addN(r.hit ? `G1 Z${r.z.toFixed(3)} F${prms.feed}${note('', 'Přejezd materiálem posuvem')}` : `G0 Z${r.z.toFixed(3)}`, simCounter);
      setPos(X, r.z);
    });
  };
  // KONTINUITA DOJEZDU. Řetěz „bez schodků" začíná NA OBRYSU, ale průchod
  // končí na SVÉ hloubce — a `emitLeadOutLine` (i větev oblouku) jede
  // z aktuální polohy rovnou na KONEC úseku. Když tedy první stopa řetězu
  // leží nad nástrojem na TÉMŽ Z, vznikne DIAGONÁLA, která ten roh uřízne.
  // Stává se to na SVISLÉ STĚNĚ (čelo dílu): trasa obrysu se v ní nedá
  // vyjádřit jako funkce Z, takže sledování začíná až na jejím VRŠKU.
  // Nález na dílu uživatele (podélně zleva, průchody X 28,5/25,5/22,5
  // dobírající odřezek před čelem): `G1 X31.766 Z13.180` z X28,545 —
  // dráha protla rameno Z 0…13 a šla 3–9 mm pod hotovní konturu.
  //
  // Řešení je totéž, co by udělal soustružník: k místu, kde sledování
  // začíná, VYJET PO TÉ STĚNĚ (radiálně, konstantní Z). Jen ven z materiálu
  // (x1 nad aktuální hloubkou) — sjezd dolů je zanoření a to má vlastní
  // pravidla (rampa/zápich), sem nepatří.
  //
  // TOLERANCE, NE `1e-6` (11. 9. 2026). Konec průchodu vychází ze SKENU
  // (`refineEngageZ` po `dzScan`), kdežto začátek dojezdu z ANALYTICKÉHO
  // offsetu — na svislém čele se ty dvě hodnoty liší o setiny: `part-1`
  // konec 257,524 proti začátku dojezdu 257,514, tedy **0,010 mm**. Přesná
  // podmínka radiální výjezd zahodila a emise místo něj nakreslila přesně tu
  // DIAGONÁLU, které má tenhle helper bránit: `G1 X31.440 Z238.641`
  // z X 28,940 — **14,4 mm² do hotové kontury** (r 29,94, `part-1`/`part-2`).
  //
  // Vyjet se smí jen tam, kde konec průchodu leží ve SMĚRU ŘEZU PŘED
  // začátkem dojezdu (`zDir`): pak je ten kousek Z na už obrobené / volné
  // straně a výjezd po stěně jde vzduchem. Opačně by se tolerancí vjelo
  // o ty setiny DO stěny.
  const LEADOUT_CLIMB_DZ = 0.05;
  const leadOutClimb = (segs, zDir) => {
    const s0 = segs && segs[0];
    if (!s0 || !Number.isFinite(s0.x1) || !Number.isFinite(s0.z1)) return;
    if (Math.abs(s0.z1 - cur.z) > LEADOUT_CLIMB_DZ) return;   // mezera není radiální
    if (zDir * (s0.z1 - cur.z) < -1e-9) return;               // a to na bezpečné straně
    if (s0.x1 <= cur.x + 1e-6) return;               // řetěz začíná v hloubce průchodu
    const fx = cur.x, fz = cur.z;
    simCounter += 1; addN(`G1 X${xDia(s0.x1)} F${prms.feed}`, simCounter); setPos(s0.x1, fz);
    noteCutMove(fx, fz, s0.x1, fz);
  };
  // ── ZAJEL BY ODSKOK POD 45° DO KONTURY? ────────────────────────────────
  // Odskok jde ŠIKMO: na Z-posun `dz` připadá X-zdvih `dz·(rDist/rDistZ)`.
  // Míří na už obrobenou stranu, takže tam obvykle nic není — ale ne vždy.
  // Nález uživatele 1. 9. 2026 (podélně ZLEVA): `N2040 G1 X33.545 Z143.293`
  // a `N3030 G1 X21.545 Z80.919` zajely **4,85 mm POD hotovní konturu**,
  // protože odskok couvl do pásu, kde leží MEZNÍ ČÁRA plátku (stín břitu,
  // který tam vložil `buildMachinableContour` místo nedosažitelného rohu) —
  // a tam kontura vystoupá na r 38,2, kdežto průchod stojí na r 31,5.
  // Průchod sám je čistý; vadí až couvnutí za jeho začátek.
  //
  // Čelní strategie tenhle test má odjakživa (viz `retractGouges` níž);
  // podélná ho NEMĚLA. `tests/cam-gouge-invariants` přitom podélné fixtures
  // hlídá všechny včetně „zleva" — jen žádná z nich tuhle geometrii neměla
  // (mezní čára plátku těsně nad koncem kapsového průchodu). Proto je díl
  // uživatele v sadě jako `part-21-zleva-insert-shadow.camprog`.
  //
  // Náprava stojí NULA materiálu: hloubka i délka řezu zůstávají, jen se
  // místo diagonály vyjede SVISLE v X — tedy zpátky do vlastní, právě
  // vyříznuté stopy. Na sadě −11,0 mm² u náhradního držáku; to jsou přesně
  // ty odřezky, které diagonála brala z hotové kontury.
  const retractHitsContour = (x, z, dirZ) => {
    if (!(rDistZ > 1e-9)) return false;        // 90° odskok je svislý sám
    const rTan = rDist / rDistZ;
    for (let i = 1; i <= 8; i++) {
      const dz = rDistZ * i / 8;
      const ox = gcOffsetXAt(z + dirZ * dz);
      // +1e-6: stěna pod úhlem odskoku a průchod přesně 0,02 nad offsetem
      // (karusel zrcadlem, úsek 2 RD, 18. 12. 2026) — rovnost rozhodoval šum
      // zaokrouhlení, zprava šikmo, zleva svisle. Rovnost = nezajede.
      if (ox !== null && ox > x + dz * rTan - 0.02 + 1e-6) return true;
    }
    return false;
  };
  // ČELNÍ DOJEZD, KTERÝ NIC NEUBERE (pravidlo 5) — jen s klíčem plátku
  // `faceLayerNoseLead` (kulatá). První vrstvy u čela jsou u ní blíž než ap
  // a vrstva, která před nimi jela až k ose, už vybrala i schod, který má
  // dojezd sloupnout (díl uživatele 12. 10. 2026: `N270` 3,6 mm posuvem
  // vzduchem). Měří se proti ZBYTKU: co průchod s dojezdem ubere navíc proti
  // průchodu bez něj — zápich průchodu se do modelu zapíše až na jeho konci.
  // Mez = mez kontroly P5 (scripts/cam_rules_check.mjs): 0,01 mm² na mm.
  //
  // MĚŘENÍ SAMO NESTAČÍ (13. 10. 2026): schod mezi vrstvami kulaté R10 má na
  // rovině i oblouku setiny mm, a to je pod přesností modelu (nos jako
  // 12úhelník, průhyb 0,086 mm). Dojezd se pak střídal — jeden průchod ho měl,
  // další ne (part-23 / díl uživatele u S11–S13). Uživatel: „dojezd vždy".
  // Vynechá se proto jen dojezd, který je ve vzduchu i GEOMETRICKY: vrstva,
  // ke které stoupá, jela hlouběji než jeho nejnižší bod (k ose), takže schod
  // nevznikl. Jinak dojezd jede, i když model naměří šum kolem nuly.
  const faceLeadOutInAir = (pass) => {
    const lo = pass.contourLeadOut;
    const zTo = lo[lo.length - 1].z2;
    const prev = calc.passes.find(q => q.type === 'face' && Math.abs(q.z - zTo) < 1e-3);
    if (!prev) return false;                       // vrstva vypadla → stojí tam polotovar
    let minX = pass.xEnd;
    for (const sg of lo) minX = Math.min(minX, sg.x1, sg.x2);
    return !prev.blocked || prev.xEnd < minX - 0.05;
  };
  const faceLeadOutCuts = (pass) => {
    if (!insGc.faceLayerNoseLead || !rapidCutArea) return true;
    if (!faceLeadOutInAir(pass)) return true;
    const body = [{ x: Math.max(pass.xStart, pass.xEnd), z: pass.z }, { x: pass.xEnd, z: pass.z }];
    const pts = body.slice();
    let len = 0;
    const add = (x, z) => {
      const l = pts[pts.length - 1];
      const d = Math.hypot(x - l.x, z - l.z);
      if (d > 1e-6) { pts.push({ x, z }); len += d; }
    };
    for (const seg of pass.contourLeadOut) {
      if (seg.type === 'arc' && Number.isFinite(seg.cx) && Number.isFinite(seg.startAngle) && Number.isFinite(seg.endAngle)) {
        let a0 = seg.startAngle, a1 = seg.endAngle;
        if (seg.dir === 'G2' && a1 > a0) a1 -= 2 * Math.PI;
        if (seg.dir === 'G3' && a1 < a0) a1 += 2 * Math.PI;
        const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) * seg.r / 0.2 - 1e-9));
        for (let k = 1; k <= n; k++) {
          const a = a0 + (a1 - a0) * k / n;
          add(seg.cx + Math.sin(a) * seg.r, seg.cz + Math.cos(a) * seg.r);
        }
      } else add(seg.x2, seg.z2);
    }
    if (len < 1e-6) return true;
    const aBody = rapidCutArea(body), aAll = rapidCutArea(pts);
    if (aBody === null || aAll === null) return true;
    return aAll - aBody >= 0.01 * len;
  };
  // ČELNÍ DOJEZD POD ROVNÝM DNEM PLÁTKU (`flatSpanZ`, upichovák / závitový):
  // dojezd jede po rovině v hloubce zápichu a celý leží pod rovnou částí
  // spodní hrany, kterou zápich právě vyřízl (leží za špičkou na obrobené
  // straně, viz `bodySpanZ` níž) → schod nevznikl, dojezd by jel vzduchem.
  // Uživatel 31. 10. 2026 (upichovák 5 mm, ap 2): `G1 X10.117 Z320.932`
  // po rovině za každým zápichem zbytečně.
  const faceLeadOutUnderFlat = (pass) => {
    const flat = insGc.flatSpanZ || 0;
    if (!(flat > 0)) return false;
    const dirZ = pass.faceLeft ? -1 : 1;
    // 0,02: mírný kužel pod dnem (part-20 `N1210` X28,256 → 28,241 na 3 mm,
    // úběr 0,019 mm²) schod nedělá — pod dnem zůstane nejvýš 0,02 mm klín
    // pro dokončení (pravidlo 5, 30. 11. 2026).
    return pass.contourLeadOut.every(sg => sg.type === 'line'
      && Math.abs(sg.x1 - pass.xEnd) < 0.02 && Math.abs(sg.x2 - pass.xEnd) < 0.02
      && [sg.z1, sg.z2].every(z => dirZ * (z - pass.z) > -1e-3 && dirZ * (z - pass.z) < flat + 1e-3));
  };
// Čelní přejezd v Z: DRŽÁK (a celá destička) proti offsetové čáře — viz
// faceTransitGuard.js. Jednou pro celou emisi (obrysy těl se staví jen jednou).
const transitHitsPlan = makeFaceTransitGuard(prms, rapidStockPlan);
calc.passes.forEach((pass, i) => {
  if (facePassInAir(pass)) return;
  // Dojezd „bez schodků" tohoto průchodu (čelní, který nic neubere, odpadne).
  const leadOutNow = (pass.type === 'face' && pass.contourLeadOut
    && (!faceLeadOutCuts(pass) || faceLeadOutUnderFlat(pass)))
    ? null : pass.contourLeadOut;
  addCmt(`Průchod ${i + 1}${pass.pocketClean ? ' (kapsa bez schodků)' : pass.pocketReposition ? ' (zanoření v kapse)' : pass.ramp ? ` (oblouk ${flipArc('G3')})` : pass.contourLeadIn ? ' (kapsa po kontuře)' : leadOutNow ? ' (bez schodků)' : ''}`);
  // Směr řezu v ose Z: −1 = standard (zprava doleva), +1 = druhá strana
  // (zleva doprava, `backside`). Nájezd před řez a odskok po řezu jdou
  // vždy PROTI směru řezu (−zDir), dojezd „do vzduchu" za koncem po směru.
  const zDir = pass.backside ? 1 : -1;
  if (typeof E.setPartingSide === 'function') E.setPartingSide(zDir);   // tělo upichováku v rapidStopXAt jen na skutečné straně
  // Osa a směr HLOUBKY průchodu pro „Posuv při zanoření“ (cam/feedTuning.js):
  // podélně / cik cak do hloubky = k ose (−X), čelně = −Z (zleva zrcadlově +Z).
  if (feedTrack) feedTrack.tag = pass.type === 'face' ? { axis: 'z', sign: pass.faceLeft ? 1 : -1 } : { axis: 'x', sign: -1 };
  // Konstantní tloušťka třísky: F průchodu podle jeho skutečného ap (cik cak po hladinách v ops/zigzagFeed.js).
  if (chipOn && pass.type !== 'zigzag') {
    const ap = passDepth(pass, { topAt: residualTopXAtZ, tipR: tipRGc, step: stepGc, margin: chipMargin(prms), marginZ: chipMargin(prms, 'z') });
    feedTrack.tag.chipK = chipRatio(prms, ap) || undefined;
  }
  // Cik cak: hotová řada pohybů, směr se střídá (ops/zigzagEmit.js).
  if (pass.type === 'zigzag') { simCounter = emitZigzagPass(pass, { addN, xDia, cur, setPos, safeRapidTo, noteCutMove, prms, rDist, rDistZ, residualTopXAtZ, liftHitsStock: E.liftHitsStock, liftTopXAtZ: E.liftTopXAtZ, liftClear: E.liftClear, rapidStopXAt, rapidStopX, rapidHitsStock, rapidHitsPlan, planCutsAlong, airPerMm: insGc.shape === 'polygon' ? 0.01 : 0.002 }, simCounter); return; }
  if (pass.type === 'long' && (pass.contourLeadIn || pass.ramp || pass.pocketClean)) {
    // Kapsa za bossem kontury: namísto odskoku a rychloposuvu přes
    // vršek polotovaru se kopíruje samotná kontura (G1/G2/G3) až k
    // bodu, kde její sklon dosáhne úhlu zanoření, odtud rampa pod
    // tímto úhlem na aktuální zaběr, dno kapsy a odskok.
    const li = pass.contourLeadIn || [];
    const entry = li.length > 0
      ? { x: li[0].x1, z: li[0].z1 }
      : (pass.ramp ? { x: pass.ramp.x0, z: pass.ramp.z0 } : { x: pass.x, z: pass.zStart });
    // `emitChainFrom`: predchozi pruchod byl MEZIKROK sjezdu do TEHLE vrstvy
    // (jedno `ap`, dve zanoreni) a skoncil presne tam, odkud ma rampa
    // pokracovat - nuz tam stoji, takze zadny najezd. Ciste emisni znacka,
    // plan ji nezna (viz roughLong.js, uzaviraci krok).
    if (pass.emitChainFrom) { entry.x = cur.x; entry.z = cur.z; }
    // Krok řetězu za průchodem, jehož rampu emise posunula z klínu
    // (`shiftRampOffWedge`), navazuje na NOVOU špičku — ke staré by sjel kolmo
    // nevybraným klínem (ap 1, úsek 8, VJ: `G1 X8.739` 90°, tříska 3,9 mm).
    const tipMoved = pass.rampFeedFrom && pass.ramp && shiftedTips.find(t => Math.abs(t.x - pass.rampFeedFrom.x) < 1e-3 && Math.abs(t.z0 - pass.rampFeedFrom.z) < 1e-3);
    if (tipMoved && zDir * (pass.zEnd - pass.zStart - (tipMoved.z1 - tipMoved.z0)) > 1) {
      const d = tipMoved.z1 - tipMoved.z0;
      pass.rampFeedFrom = { ...pass.rampFeedFrom, z: tipMoved.z1 }; pass.ramp = { ...pass.ramp, z0: pass.ramp.z0 + d }; pass.zStart += d; entry.z += d;
    }
    if (pass.pocketReposition) {
      // Dobrat kapsu najednou — návrat v kapse na pokračování rampy:
      //   1) ODSKOK pod 45° pryč od kontury o vzdálenost Odskok (stejně
      //      jako mimo kapsu) — zvednutí z řezu do už vyříznutého vzduchu,
      //   2) přejezd v ose Z NAD bod, kde má rampa pokračovat
      //      (rampFeedFrom = vršek minulého zápichu / konec minulé rampy),
      //   3) přísun v ose X na ten bod
      // a odtud pracovní rampa řeže jen nový úsek pod ním. Žádný výjezd
      // nad polotovar ani na roh (ten by jel skrz boss nad zápichem).
      const tgt = pass.rampFeedFrom || entry;
      if (Math.hypot(cur.x - tgt.x, cur.z - tgt.z) > 1e-3) {   // stojí-li nástroj na pokračování (dno kroku vynecháno níž), nikam se nejede
      const odskokZ = clipZGc(cur.z - zDir * rDistZ);
      simCounter += 1; addN(`G1 X${xDia(cur.x + rDist)} Z${odskokZ.toFixed(3)}`, simCounter); setPos(cur.x + rDist, odskokZ);
      // Odskok o „Odskok" (rDist) NEMUSÍ nástroj dostat nad materiál: při
      // Hloubce (ap) větší než Odskok zůstane pod úrovní předchozí vrstvy
      // a přejezd v Z by projel stojícím materiálem (reálný nález na díle
      // uživatele: ap 5 mm, Odskok 2 mm → `G0 Z` skrz odlitek). Zvedni se
      // proto po ÚROVNÍCH PŘEDCHOZÍCH VRSTEV (krok = Hloubka ap), dokud
      // přejezd nevede volně — tam už nad nástrojem materiál není, protože
      // tu vrstvu vzal dřívější průchod. Strop je výjezd nad konturu.
      if (rapidStock && Math.abs(cur.z - tgt.z) > 1e-6) {
        const capX = rapidTopX + rapidStopX;
        let travX = cur.x;
        while (travX < capX - 1e-6 && rapidHitsStock(travX, cur.z, travX, tgt.z)) {
          travX = Math.min(capX, travX + Math.max(stepGc, rDist));
        }
        // Smyčka výš hledá, jak VYSOKO se zvednout, aby byl volný PŘEJEZD
        // V Z. Sám ZDVIH na tu výšku se ale netestoval, a to je vlastní
        // stěna kapsy: nástroj po odskoku pořád stojí v ní. Změřeno na
        // `part-4` s ap 1 mm — `N2590 G0 X39.977` hned po odskoku
        // `G1 X33.977 Z42.434` jel 1,8 mm² skrz stěnu (a s ap 2 ne, takže
        // to vypadalo jako čisté). Zdvih proto přes `emitLiftX`, stejně
        // jako výjezd nad konturu v `safeRapidTo`.
        emitLiftX(cur.x, travX, cur.z);
        if (travX > cur.x + 1e-6) setPos(travX, cur.z);
      }
      if (Math.abs(cur.z - tgt.z) > 1e-6) { simCounter += 1; addN(`G0 Z${tgt.z.toFixed(3)}`, simCounter); setPos(cur.x, tgt.z); }
      // Sjezd zpátky na pokračování rampy: poslední kousek (Vůle nad
      // materiálem) pracovním posuvem, ne rychloposuvem až na materiál.
      // `wallEntryClear` (kulatá, nájezd po stěně od konce předchozího kroku,
      // ops/long/pocketPass.js): rychloposuv se zastaví podle kružnice nad
      // zbytkem, jako u `rampEntryClear` výš — ne o Vůli + R nad cílem.
      const wStop = pass.wallEntryClear && typeof rapidStopXAt === 'function' ? rapidStopXAt(tgt.z) : null;
      emitDescendX(cur.x, tgt.x, tgt.z, true,
        wStop === null ? rapidStopX : Math.min(rapidStopX, Math.max(wStop - tgt.x, 0)));
      setPos(tgt.x, tgt.z);
      }
    } else if (pass.pocketClean) {
      const needMove = Math.abs(cur.x - entry.x) > 1e-6 || Math.abs(cur.z - entry.z) > 1e-6;
      if (pass.cleanApproach && needMove) {
        // Dokončení navazuje na poslední zanořovací zákrok: horní stěnu už
        // obrobily rampy, takže se jen ODSKOČÍ ode dna, přejede v Z nad
        // začátek nedobraného zbytku a přisune se k němu — žádný výjezd nad
        // boss ani přejezd přes už obrobenou stěnu.
        const odskokZ = clipZGc(cur.z - zDir * rDistZ);
        simCounter += 1; addN(`G1 X${xDia(cur.x + rDist)} Z${odskokZ.toFixed(3)}`, simCounter); setPos(cur.x + rDist, odskokZ);
        if (Math.abs(cur.z - entry.z) > 1e-6) { simCounter += 1; addN(`G0 Z${entry.z.toFixed(3)}`, simCounter); setPos(cur.x, entry.z); }
        if (Math.abs(cur.x - entry.x) > 1e-6) { simCounter += 1; addN(`G0 X${xDia(entry.x)}`, simCounter); setPos(entry.x, entry.z); }
      } else if (needMove) {
        // Dokončení kapsy bez navázání: nájezd na začátek kontury (roh u
        // náběhu) musí jít BEZPEČNĚ NAD bossem — z dna kapsy přímo nahoru
        // by se řezalo skrz materiál. safeRapidTo zvedne v X nad konturu,
        // přejede v Z a teprve pak sjede k rohu.
        // Předchozí průchod skončil BEZ ODSKOKU (`noRetract`, navazoval na
        // tenhle) a stojí na stěně, kterou právě zahladil. Bez odskoku jel
        // `safeRapidTo` rychloposuvem rovnou podél ní (zleva úsek 1,
        // 25. 9. 2026: `N1130 G0 Z38.860` 0,3 mm nad obrobenou plochou —
        // *„nemá odskok, ale odjíždí po zahlazení rychloposuvem"*). Nejdřív
        // proto odskok pod úhlem odskoku, jako za každým průchodem.
        const prevP = i > 0 ? calc.passes[i - 1] : null;
        if (prevP && prevP.noRetract) {
          const odskokZ = clipZGc(cur.z - zDir * rDistZ);
          simCounter += 1; addN(`G1 X${xDia(cur.x + rDist)} Z${odskokZ.toFixed(3)}`, simCounter); setPos(cur.x + rDist, odskokZ);
        }
        safeRapidTo(entry.x, entry.z, true);
      }
    } else if (Math.abs(cur.x - entry.x) > 1e-6 || Math.abs(cur.z - entry.z) > 1e-6) {
      // Sem se dostaneme jen když cur ≠ entry, tj. NEJDE o plynulé navázání
      // na předchozí otevřený řez (u toho by cur == entry a podmínka výše je
      // nepravdivá). Je to skok z odjezdu předchozího průchodu → nájezd musí
      // jít BEZPEČNĚ NAD konturou (safeRapidTo), ne řezným G1 přímo na entry —
      // ten by protnul konturu („kapsa po kontuře" projíždí konturou).
      // `rampEntryClear` (kulatá, rampa do kapsy z povrchu / z mělčí vrstvy,
      // ops/long/pocketPass.js): začátek rampy leží tam, kde je celá kružnice
      // nosu nad zbytkem. Rychloposuv se proto zastaví podle KRUŽNICE nad
      // plánovacím zbytkem (`rapidStopXAt`, + Stop rychloposuvu), ne pevně
      // o Vůli + R nad cílem — u R 10 to bylo 11 mm, takže se ke každé rampě
      // sjíždělo 4–6 mm posuvem vzduchem (pravidlo 5, díl uživatele
      // 26. 9. 2026, drážka úseku 2).
      // Totéž u nájezdu po kontuře zkráceného na ocas pod mělčí vrstvou
      // (`leadInTrimmed`, ops/long/humpOrder.js): nad jeho začátkem je
      // obrobeno, sjíždět k němu 4,5 mm posuvem by byl posuv vzduchem.
      // A u nájezdu prodlouženého dozadu do vzduchu (`leadInExtended`,
      // ops/long/leadInChain.js): začíná tam, kam celá kružnice nosu
      // na polotovar nedosáhne (úsek 1 dílu 29. 9. 2026: 5 mm posuvem na Z −20).
      if (li.length === 0 && pass.ramp && !pass.emitChainFrom && shiftRampOffWedge(pass, zDir)) { entry.x = pass.ramp.x0; entry.z = pass.ramp.z0; }
      let stop = ((pass.rampEntryClear && pass.ramp) || pass.leadInTrimmed || pass.leadInExtended) && typeof rapidStopXAt === 'function'
        ? rapidStopXAt(entry.z) : null;
      // Pod kružnicí nosu není vůbec nic (celá leží za polotovarem) — sjede
      // se rychloposuvem až na Stop rychloposuvu nad cílem.
      if (stop === null && pass.leadInExtended) stop = entry.x + rapidFeedGap(prms);
      safeRapidTo(entry.x, entry.z, true, false, true,
        stop === null ? null : Math.min(rapidStopX, Math.max(stop - entry.x, 0)));
    }
    for (const [k, seg] of li.entries()) {
      if (k === 0 && li.length > 1 && !pass.wallPlunge && emitLeadInHeadRapid(seg)) continue;
      const fx = cur.x, fz = cur.z;
      // Úsek nájezdu po už projeté dráze (`overCut`, viz roughLong.js) =
      // rychloposuv, stejně jako u dojezdu. Kulatá R 10 na dílu uživatele
      // tak znovu objížděla plošinu Z 9,5 … −4,4 posuvem jen proto, aby
      // se dostala k proužku za ní (23. 9. 2026).
      if (seg.type === 'line' && emitOverCutRapid(seg)) continue;
      // Sjezd po strmé stěně (kulatá, rule7Layers `wallPlunge`, pravidlo 6):
      // poznámku čte i kontrola pravidel — kolmo u stěny je tu dovoleno.
      const wallCmt = pass.wallPlunge && seg.x2 < fx - 0.05 ? note('', 'Kolmo u stěny') : '';
      if (seg.type === 'line') {
        simCounter += 1; addN(`G1 X${xDia(seg.x2)} Z${seg.z2.toFixed(3)} F${prms.feed}${wallCmt}`, simCounter); setPos(seg.x2, seg.z2);
        noteCutMove(fx, fz, seg.x2, seg.z2);
      } else {
        simCounter += 1; arcFeed(seg); addN(`${flipArc(seg.dir)} X${xDia(seg.x2)} Z${seg.z2.toFixed(3)} ${arcR(arcSignedR(seg, fx, fz))} F${prms.feed}${wallCmt}`, simCounter); setPos(seg.x2, seg.z2);
        noteCutArc(seg, fx, fz);
      }
    }
    if (pass.ramp) {
      // Rampa je DIAGONÁLNÍ feed (X i Z zároveň) pod úhlem zanoření — na
      // rozdíl od svislého řezu výše ji silueta odlitku může křížit VÍCKRÁT
      // podél délky (materiál-vzduch-materiál u odlitku s údolím pod rampou).
      // Vzorkuje se po ~0,2 mm (konvence dzScan) podél přímky (x0,z0)→(pass.x,
      // pass.zStart), segmenty stejného druhu (rapid/posuv) se slévají →
      // diagonální G0/G1 (stejný vzor jako safeRapidTo). Bez křížení siluety
      // (rampa celá v materiálu) vydá PŘESNĚ původní jeden `G1 X.. Z..`.
      if (!pass.rampAllFeed) emitRampHeadRapid(pass.x, pass.zStart);
      const x0 = cur.x, z0 = cur.z, x1 = pass.x, z1 = pass.zStart;
      // Musí rampa DOLETĚT přesně na (pass.x, pass.zStart)? Jen když na ni
      // navazuje tělový řez (zStart≠zEnd) nebo leadOut — ty čtou `cur` a
      // potřebují přesnou polohu. Landing-only rampa (degenerovaná, žádný
      // leadOut, noRetract) nemá NIC, co by na přesném doletu záviselo —
      // příští průchod si stejně najede vlastním safeRapidTo odjinud
      // (jiná kapsa), takže dojíždět zbytek diagonály VZDUCHEM nad
      // drážkou je zbytečné: zkrátit na konec posledního řezného úseku.
      const needsExactLanding = Math.abs(pass.zStart - pass.zEnd) > 1e-6 || !!pass.contourLeadOut;
      // Popisek musí říkat SKUTEČNÝ sklon vydané přímky, ne nastavený úhel
      // zanoření. Rampa se totiž smí ZPLOŠTIT: leží-li stěna údolí sama
      // těsně pod úhlem zanoření, přímka pod plným úhlem by podjela
      // offsetovou čáru (řezala by do přídavku), takže se protáhne až tam,
      // kde vrstva opravdu začíná (viz zS v buildPocketPass). Dokud tu stál
      // pevně nastavený úhel, výstup tvrdil „Rampa 15,0°" u dráhy, která
      // jela 13,6° — reálná stížnost uživatele („tahle dráha je vypočítaná
      // špatně"), přitom čísla byla správná a lhal jen komentář.
      const rampDeg = Math.abs(Math.atan2(Math.abs(x1 - x0), Math.abs(z1 - z0)) * 180 / Math.PI);
      const rampNote = `Rampa ${(Math.abs(rampDeg - entryAngleDegGc) < 0.05 ? entryAngleDegGc : rampDeg).toFixed(1)}°`;
      if (Math.abs(z1 - z0) < 1e-6) {
        simCounter += 1; addN(`G1 X${xDia(x1)} Z${z1.toFixed(3)}${note('', `Rampa ${entryAngleDegGc.toFixed(1)}°`)}`, simCounter);
        noteCutMove(x0, z0, x1, z1); setPos(x1, z1);
      } else {
        // −1e-9: rampa přesně na násobku kroku (4,0 mm) dostala podle posledního
        // bitu 20 nebo 21 vzorků; středy vzorků pak padly jinam a jeden vyšel
        // jako vzduch → rampa „s mezerou" jen v jedné poloze dílu (test posunu,
        // zleva u5 nR3, 19. 12. 2026).
        const steps = Math.max(4, Math.ceil(Math.abs(z1 - z0) / 0.2 - 1e-9));
        const pts = [];
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          pts.push({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t });
        }
        let segs = [];
        for (let s = 1; s < pts.length; s++) {
          const midX = (pts[s - 1].x + pts[s].x) / 2, midZ = (pts[s - 1].z + pts[s].z) / 2;
          // Hranice pro touch = PLÁNOVACÍ obrys (silueta posunutá o Vůli X/Z,
          // tečkovaná hranice z náhledu), ne holá kůra odlitku — diagonální
          // posuv sahá až k vůli-zóně kolem materiálu (souhlasí s tím, kde končí
          // rychloposuv jinde: descendTo/safeRapidTo, exit-split u increment 1).
          const ct = planTopXAtZ(midZ);
          // Kulatá (klíč `approachFromNoseContact`): vzduch jen tam, kde je
          // celá kružnice nosu Vůli od plánovacího obrysu — bokem nosu se
          // materiálu dotkne dřív než spodkem (rychloposuv po rampě u stěny
          // zajel 3 mm² do vůle polotovaru, 29. 9. 2026).
          // Materiál pod spodkem nosu se nepromíjí až po KONEC rampy —
          // sjíždí se na něj.
          const rampFloor = Math.min(x0, x1) - tipRGc;
          const air = insGc.approachFromNoseContact && tipRGc > 0 && typeof noseFrontClear === 'function'
            ? noseFrontClear(midX, midZ, zDir, rapidClrZGc, rampFloor) && noseFrontClear(midX, midZ, -zDir, rapidClrZGc, rampFloor)
            : !(ct !== null && (midX - tipRGc) <= ct + 1e-4);
          // `rampAllFeed` (openPass: sjezd zastavený nad polotovarem kvůli
          // držáku) — rampa jde těsně u polotovaru, ve vůli; rychloposuv
          // tam validátor hlásí jako kolizi. Celá jede posuvem.
          const kind = (air && !pass.rampAllFeed) ? 'G0' : 'G1';
          if (segs.length && segs[segs.length - 1].kind === kind) segs[segs.length - 1].pt = pts[s];
          else segs.push({ kind, pt: pts[s] });
        }
        const g1RunCount = segs.filter(s => s.kind === 'G1').length;
        if (needsExactLanding && g1RunCount > 1) {
          // Reálná mezera v odlitku (materiál-vzduch-materiál), ne jen
          // vzorkovací šum na konci — diagonální rapid mezerou by vedl přes
          // 3D geometrii, kterou per-Z obálka (planTopXAtZ) nevidí.
          // Dojet k PRVNÍMU dotyku, pak vyjet nad konturu (stejný vzor jako
          // jinde — „Výjezd nad konturu") a bezpečně najet na cíl (x1,z1)
          // přes safeRapidTo — místo hádání zbytku diagonály. Tahle větev
          // běží JEN když opravdu něco navazujícího čte přesnou polohu
          // (tělový řez/leadOut) — landing-only rampa (viz níž) nikdy dál
          // nejede, natož skáče jinam.
          const firstG1Idx = segs.findIndex(s => s.kind === 'G1');
          const headSegs = segs.slice(0, firstG1Idx + 1);
          headSegs.forEach((s, idx) => {
            simCounter += 1;
            const cmt = idx === firstG1Idx ? note('', rampNote) : '';
            addN(s.kind === 'G0'
              ? `G0 X${xDia(s.pt.x)} Z${s.pt.z.toFixed(3)}${cmt}`
              : `G1 X${xDia(s.pt.x)} Z${s.pt.z.toFixed(3)}${cmt}`, simCounter);
            if (s.kind === 'G1') noteCutMove(cur.x, cur.z, s.pt.x, s.pt.z);
            setPos(s.pt.x, s.pt.z);
          });
          safeRapidTo(x1, z1, true, true);
        } else {
          if (!needsExactLanding) {
            // Landing-only rampa (žádný tělový řez, žádný leadOut,
            // noRetract) — nic dál nepotřebuje přesnou polohu (x1,z1).
            // Zkrátit VŽDY na konec PRVNÍHO řezného úseku (ne posledního a
            // NIKDY jízdou/rychloposuvem přes safeRapidTo jinam) —
            // pokračovat dál diagonálou (nebo přeskočit na vzdálený cíl
            // x1/z1) by porušilo jednotné odebírání po vrstvách a
            // přejíždělo/dobíralo materiál, který patří JINÉMU, pozdějšímu
            // průchodu (reálný nález na díle uživatele — nechtěný skok na
            // vzdálenou kapsu uprostřed hrubování čela, navíc s kolizním
            // „upichovacím" doletem).
            const firstG1Idx = segs.findIndex(s => s.kind === 'G1');
            segs = firstG1Idx >= 0 ? segs.slice(0, firstG1Idx + 1) : [];
          } else if (segs.length && segs[segs.length - 1].kind === 'G0') {
            // Musí doletět přesně: poslední VZOREK (~0,2 mm krok z `pts`) vždy
            // posuv (touch), i vyjde-li vzduch — pass.x/zStart je cíl z PROFILU
            // dílu (offsetXAt), ne ze siluety odlitku, může padnout do „díry" v
            // odlitku. Navazující tělový řez/leadOut (vždy G1) by jinak splynul
            // přes hranici run s TÍMTO rapidem v jeden „dip". Cena je jen
            // poslední vzorkovací krok — pracuje se přímo s `pts`, ne se
            // smergovaným segmentem (ten může sahat přes víc kroků vzduchu).
            const lastPt = segs[segs.length - 1].pt; // == pts[pts.length - 1]
            const preLandPt = pts[pts.length - 2];
            const segStart = segs.length > 1 ? segs[segs.length - 2].pt : pts[0];
            const canShorten = Math.abs(segStart.x - preLandPt.x) > 1e-9 || Math.abs(segStart.z - preLandPt.z) > 1e-9;
            if (canShorten) {
              segs[segs.length - 1].pt = preLandPt;
              segs.push({ kind: 'G1', pt: lastPt });
            } else {
              segs[segs.length - 1].kind = 'G1';
            }
          }
          // Komentář „Rampa" patří na první ŘEZNÝ (G1) úsek, ne na vedoucí
          // rapid — jinak by na rapid řádku matoucně naznačoval řezání.
          const labelIdx = segs.findIndex(s => s.kind === 'G1');
          segs.forEach((s, idx) => {
            simCounter += 1;
            const cmt = idx === (labelIdx >= 0 ? labelIdx : segs.length - 1) ? note('', rampNote) : '';
            addN(s.kind === 'G0'
              ? `G0 X${xDia(s.pt.x)} Z${s.pt.z.toFixed(3)}${cmt}`
              : `G1 X${xDia(s.pt.x)} Z${s.pt.z.toFixed(3)}${cmt}`, simCounter);
            // VYDANÝ řez rampy do zbytkového modelu. Z plánu (`noteCutPass`) se
            // rampa zapisuje jen u průchodu s dnem — rampa průchodu s nulovým
            // dnem v modelu chyběla celá a dokončování pak v jejím koridoru
            // „vidělo" materiál: nájezdovou rampu zahodilo a sjelo kolmo
            // (nález uživatele 30. 10. 2026, Ú2 zleva `G1 X14.489`).
            if (s.kind === 'G1') noteCutMove(cur.x, cur.z, s.pt.x, s.pt.z);
            setPos(s.pt.x, s.pt.z);
          });
        }
      }
    }
    if (Math.abs(pass.zStart - pass.zEnd) > 1e-6) {
      // Trasovaný nájezd po kontuře NEMUSÍ dojet až na hloubku vrstvy:
      // `traceOffsetPath` sleduje konturu, a leží-li ta v místě vjezdu výš
      // než plánovaná vrstva, lead skončí NAD ní. Tělo se přitom emituje
      // jako `G1 Z…` BEZ X (modálně), takže se projelo o ten rozdíl
      // mělčeji — a `setPos(pass.x, …)` níž přitom tvrdil, že nástroj na
      // hloubce JE. Naměřeno na part-8: lead končí na X26,974, průchod
      // plánuje X24,478 (přesně o jedno ap) → vrstva zůstala neodebraná,
      // ale model zbytku si ji odečetl (3,3 mm rozdíl proti realitě, tedy
      // na nebezpečnou stranu — podle modelu se pouští rychloposuvy).
      // Sjezd jde přes `emitDescendX`, takže platí totéž pravidlo jako
      // všude jinde: rychloposuv končí nad povrchem zbytku a poslední kus
      // se dojede posuvem.
      // Sjezd se ale nesmí udělat naslepo: na part-8 se do té hloubky
      // nevejde DRŽÁK (změřeno — vynucený sjezd tam vyrobil 2 kolize).
      // Testuje se týmž zeštíhleným obrysem a proti témuž zbytku jako ve
      // validátoru. Když se nevejde, zůstane se na hloubce leadu a tělo
      // pojede TAM — a hlavně se to tak i zapíše do modelu (`emitBodyX`),
      // takže si zbytek nepřipíše vrstvu, která se neodebrala.
      let bodyX = pass.x;
      if (cur.x - pass.x > 1e-6) {
        const deep = [{ x: pass.x, z: pass.zStart }, { x: pass.x, z: pass.zEnd }];
        if (holderHitsStock(deep)) {
          bodyX = cur.x;
          holderShallowBodies += 1;
        } else {
          emitDescendX(cur.x, pass.x, cur.z, true);
          setPos(pass.x, cur.z);
        }
        emitBodyX.set(pass, bodyX);
      }
      // Rovné dno za rampou — stejně jako tělo otevřeného průchodu se seká
      // na rychloposuv(vzduch)/posuv(materiál) podle siluety odlitku: krok
      // řetězu dorampování běží až na stěnu kontury a po cestě může přejet
      // celé údolí, kde nástroj nemá co řezat.
      // `emitZEnd`: mezikrok sjezdu nedojizdi na konec vrstvy - dojede jen
      // tam, odkud se dozanoruje na plne `ap` (viz emitChainFrom vys).
      const rampEndZ = Number.isFinite(pass.emitZEnd) ? pass.emitZEnd : pass.zEnd;
      // Kulatá (klíč `approachFromNoseContact`): vedoucí vzduch dna tady žádný
      // nájezd neohlídá — rychloposuv by jel až k prahu nárazu a zastavil
      // 0,36 mm od stěny (`G0 Z95.286`, 29. 9. 2026). Rozsekne ho tedy tatáž
      // kontrola kružnicí nosu s odstupem Vůle Z jako vzduch uvnitř řezu.
      const rampBody = airSplitAxial(bodyX, pass.zStart, rampEndZ, Math.sign(rampEndZ - pass.zStart) || zDir,
        !insGc.approachFromNoseContact);
      // KONCOVÝ vzduch se nejezdí (stejně jako u otevřeného průchodu níž):
      // za posledním řezem už polotovar nesahá a cíl kroku může ležet
      // desítky mm v prázdnu (reálný nález na díle uživatele: `G0 Z349`
      // až na čelo polotovaru). Krok končí na hraně materiálu — přesněji
      // na vůlí-posunuté siluetě, kam ho dotáhne airSplitAxial.
      while (rampBody.length > 1 && rampBody[rampBody.length - 1].kind === 'G0') rampBody.pop();
      // Dno kroku dokončení rampy, které už vzaly vrstvy výš (ap 1, úsek 2, CB:
      // X 39,091 pod vrstvou X 39,230 — 7,6 mm posuvem vzduchem): navazuje-li
      // další krok z jeho špičky, nástroj na ní zůstane a dno se nejede.
      const nextP = calc.passes[i + 1], lenB = Math.abs(rampEndZ - cur.z);
      if (pass.rampCompletion && !pass.contourLeadOut && nextP && nextP.rampFeedFrom && lenB > 0.05
          && Math.abs(nextP.rampFeedFrom.x - bodyX) < 1e-3 && Math.abs(nextP.rampFeedFrom.z - cur.z) < 1e-3
          && (planCutArea(bodyX, cur.z, bodyX, rampEndZ) ?? Infinity) < 0.01 * lenB && realCutArea(bodyX, cur.z, bodyX, rampEndZ) - realCutArea(bodyX, rampEndZ, bodyX, rampEndZ + 1e-4) < 0.01 * lenB) rampBody.length = 0;   // dotyk stěny na konci vezme další krok
      for (const s of rampBody) {
        simCounter += 1;
        // Táž pojistka jako u těla otevřeného průchodu níž: „vzduch" podle
        // statické siluety nemusí být vzduch proti AKTUÁLNÍMU zbytku
        // (po zanoření do kapsy tu stojí materiál, který silueta nezná).
        // Ptá se OBOU zbytků — syrového i PLÁNOVACÍHO (vůlí-posunutého):
        // polotovar končí až na offsetové čáře, takže `G0` pod ní je na
        // nadměrném kuse náraz.
        if (s.kind === 'G0') { emitAirZ(bodyX, s.z); continue; }
        const hitsStock = s.kind === 'G0'
          && (rapidHitsStock(bodyX, cur.z, bodyX, s.z) || rapidHitsPlan(bodyX, cur.z, bodyX, s.z));
        const zFrom = cur.z;
        addN(s.kind === 'G0' && !hitsStock
          ? `G0 Z${s.z.toFixed(3)}`
          : `G1 Z${s.z.toFixed(3)} F${prms.feed}${hitsStock ? note('', 'Přejezd materiálem posuvem') : ''}`, simCounter);
        setPos(bodyX, s.z);
        // Řez hned do modelu zbytku — jako u těla otevřeného průchodu níž
        // (fantomový zbytek vlastního řezu před mezerou, 11. 11. 2026).
        noteCutMove(bodyX, zFrom, bodyX, s.z);
      }
    }
    // Mezikrok sjezdu (`emitZEnd`) na konec vrstvy nedojede, takže ani jeho
    // dojezd po kontuře se nevydá: z bodu dozanoření by vedl šikmo přes celou
    // vrstvu (ap 1, u6-DN: G1 o 29 mm, držák v materiálu). Konec vrstvy
    // i s dojezdem obrobí vrstva pod ním.
    if (pass.contourLeadOut && !Number.isFinite(pass.emitZEnd)) {
      // Bez schodků / dobrání kapsy: po dně dál po kontuře (G1/G2/G3)
      // místo odskoku — druhá stěna se obrobí přímo po obrysu. Ořez na
      // hranu materiálu (`trimLeadOutToStock`) je tu ze stejného důvodu
      // jako u otevřeného průchodu níž: dojezd kroku dorampování může po
      // kontuře dojet až tam, kde nad nástrojem polotovar dávno nesahá.
      const loSegs = dropAirTail(trimLeadOutToStock(pass.contourLeadOut, tipRGc), pass);
      leadOutClimb(loSegs, zDir);
      for (const [k, seg] of loSegs.entries()) {
        if (leadOutRestInAir(loSegs, k)) break;
        if (seg.type === 'line') {
          if (k === 0 && (loSegs.length > 1 || longHead(seg)) && emitLeadOutHeadRapid(seg)) continue;
          emitLeadOutLine(seg);
        } else {
          const fx = cur.x, fz = cur.z;
          simCounter += 1; arcFeed(seg); addN(`${flipArc(seg.dir)} X${xDia(seg.x2)} Z${seg.z2.toFixed(3)} ${arcR(arcSignedR(seg, fx, fz))} F${prms.feed}`, simCounter); setPos(seg.x2, seg.z2);
          noteCutArc(seg, fx, fz);
        }
      }
    }
    if (!pass.noRetract) {
      const zRetractVal = clipZGc(cur.z - zDir * rDistZ);
      // Šikmý odskok by couvl pod konturu (viz `retractHitsContour` výš) →
      // ven svisle v X, zpátky do vlastní stopy. Totéž chce řetěz zanoření
      // za hranicí úseku (`retractRadial`, ops/long/rule7Layers.js, pravidlo 14).
      if (Math.abs(zRetractVal - cur.z) > 1e-6 && (pass.retractRadial || retractHitsContour(cur.x, cur.z, -zDir))) {
        simCounter += 1; addN(`G1 X${xDia(cur.x + rDist)}${note('', 'Výjezd v X (stěna)')}`, simCounter); setPos(cur.x + rDist, cur.z);
      } else {
        simCounter += 1; addN(`G1 X${xDia(cur.x + rDist)} Z${zRetractVal.toFixed(3)}`, simCounter); setPos(cur.x + rDist, zRetractVal);
      }
    }
  } else if (pass.type === 'long') {
    // Otevřený podélný průchod (standardně vpravo → vlevo, u druhé strany
    // zrcadlově vlevo → vpravo — směr drží zDir). Přijezd (sjezd v X) jde na
    // ZAČÁTEK POLOTOVARU — na Z, kde silueta odlitku reálně dosáhne hloubky
    // pass.x — NE na pass.zStart, který může ležet uprostřed drážky (intervaly
    // z obdélníkového obalu ignorují siluetu odlitku). Nad drážkou by se jinak
    // sjíždělo do vzduchu a teprve pak najíždělo k materiálu.
    //   G0 Z<hrana polotovaru + clearance>  ; rapid v Z nad ZAČÁTEK polotovaru
    //   G0 X<hloubka>                         ; sjezd k průměru U POLOTOVARU
    //   G1 Z<hrana> ; ... ; G1 Z<zEnd>        ; bezpečný dotek + řez (segmentovaný)
    //   G1 X<hloubka+odskok> Z<zEnd+odskok>   ; retract pod 45°
    // Řez zStart→zEnd navíc rozseká vnitřní drážky odlitku na rapid(vzduch)/
    // posuv(materiál). Bez drážek (řez celý v materiálu) = PŘESNĚ původní
    // `G1 Z zStart` + `G1 Z zEnd` → snapshoty bez drážek beze změny.
    const dir = zDir;
    const segs = airSplitAxial(pass.x, pass.zStart, pass.zEnd, dir, true);
    // Vedoucí vzduch (segs[0]=='G0') se NEřeže ani nepřejíždí uprostřed drážky —
    // přijede se rovnou na jeho konec = HRANA POLOTOVARU. Bez vedoucího vzduchu
    // je hrana = pass.zStart (původní chování, snapshoty beze změny).
    const leadAir = segs.length > 0 && segs[0].kind === 'G0';
    const firstCutZ = leadAir ? segs[0].z : pass.zStart;
    const emitSegs = leadAir ? segs.slice(1) : segs;
    // KONCOVÝ vzduch se stejně tak nejezdí: za posledním řezem už polotovar
    // nesahá a interval sám o sobě může končit až na hranici okna (regionu /
    // rozsahu 📐) desítky mm v prázdnu. Průchod tedy končí na HRANĚ MATERIÁLU
    // a odtud ho dojezd níž (offsetExitZ) posune na vůlí-posunutou siluetu —
    // „tečkovanou" čáru z náhledu. Bez toho vznikl po řezu rychloposuv přes
    // celý vzduch, tam ještě posuv o Vůli Z a teprve pak odskok, takže
    // nástroj odjížděl desítky mm za dílem (reálný nález na díle uživatele).
    while (emitSegs.length > 0 && emitSegs[emitSegs.length - 1].kind === 'G0') emitSegs.pop();
    const bodyEndZ = emitSegs.length > 0 ? emitSegs[emitSegs.length - 1].z : firstCutZ;
    let zApproachVal = clipZGc(firstCutZ - zDir * rapidStopZ);
    // ── KULATÁ: NÁJEZD OD DOTEKU KRUŽNICE NOSU (klíč `approachFromNoseContact`)
    // `rapidStopZ` = Vůle Z + R počítá s tím, že hrana materiálu se hledá
    // spodkem nosu. Začátek vrstvy kulaté ale leží už tam, kde se offsetové
    // čáry dotkne celá KRUŽNICE nosu (sken siluetou rozšířenou o R), takže
    // R vyšlo dvakrát: nález uživatele 29. 9. 2026 `G0 Z101.617 / G1 Z143.003`
    // — 11 mm posuvem vzduchem před šikminou odlitku. Rychloposuv se zastaví
    // Vůli Z před místem, kde se přední půlka kružnice nosu dotkne plánovacího
    // obrysu (týž odstup jako konec rychloposuvu uvnitř řezu) — nikdy dál od
    // materiálu než dosud.
    if (insGc.approachFromNoseContact && tipRGc > 0 && typeof noseFrontClear === 'function') {
      // Poslední místo před materiálem, kde je kružnice nosu Vůli Z (měřeno
      // vzdáleností) od plánovacího obrysu; nikdy dál než dosavadní odstup.
      const zOld = firstCutZ - zDir * rapidStopZ;
      const n = Math.max(1, Math.ceil(Math.abs(firstCutZ - zOld) / 0.05 - 1e-9));
      let zNew = zOld;
      for (let k = 0; k <= n; k++) {
        const z = zOld + (firstCutZ - zOld) * k / n;
        if (!noseFrontClear(pass.x, z, zDir, rapidClrZGc)) break;
        zNew = z;
      }
      zApproachVal = clipZGc(zNew);
    }
    // ODSTUP V Z POSOUVÁ I DRŽÁK. Rychloposuv se zastaví `rapidStopZ` před
    // hranou materiálu, aby sjezd v X proběhl ve vzduchu — jenže tím se
    // o tentýž kus posune na NEOBROBENOU stranu celý držák, a ten je v Z
    // přes 20 mm dlouhý. Průchod, který se svou vlastní polohou vejde, tak
    // může na odstupu narazit tělem o 20 mm dál: změřeno na
    // `range-end-leadout` při ap 2,5 — sjezd `G0 X16.881` na Z 85,268 dal
    // 2,48 mm² držáku v materiálu na Z 103,8–105,2, kdežto na vlastním
    // `firstCutZ` 83,468 je čistý.
    //
    // ZDVIH NAD KONTURU TOMU NEPOMŮŽE: kolize je POLOHOVÁ, ne trasová —
    // držák drží týchž 2,47 mm² i staticky na cíli, ať se k němu přijede
    // odkudkoli. `safeRapidTo` ji sice pozná (`holderHitsRapid`), ale
    // odpoví jediným, co umí: zdvihem. Vznikne zbytečná dvojice „nahoru na
    // X68 a hned zpátky dolů" a následný sjezd do ní vjede stejně
    // (`emitDescendX` držák netestuje — a testovat by ho tam nemělo smysl,
    // protože kolizi držáku nejde vyřešit tím, že se pojede pomaleji).
    //
    // Odstup se proto ZKRÁTÍ tak daleko, aby se držák vešel — nejvýš na
    // `firstCutZ`, tedy tam, kde stejně bude tělo průchodu. Nájezd tím
    // nikdy nepostaví držák nikam, kam průchod sám nejde. Když ani na
    // `firstCutZ` místo není, nemá zkracování co získat a odstup zůstává.
    // TOTÉŽ PRO TĚLO UPICHOVÁKU (24. 9. 2026). Plátek je `toolLength` široký
    // a sahá od programového bodu na NEOBROBENOU stranu; offsetová dráha
    // hlídá jen špičku (tělo řeší `clampPartingBody` na začátku průchodu).
    // Odstup posunul svislý zápich o 1,8 mm ke stěně a tělo do ní vjelo
    // (`part-18-parting-90-ramp`: 0,16 mm² v díle u stěny Z 205). Odstup se
    // zkrátí tak, aby celé tělo stálo tam, kam průchod pustí špičku.
    // Odstup nesmí stát v KONTUŘE: začíná-li řez u stěny (kapsa za hrbem po
    // přeřazení, pravidlo 7), leží „o rapidStopZ před materiálem" už v boku
    // hrbu. Zkrátí se na místo, kde je dráha nad offsetem.
    if (Math.abs(zApproachVal - firstCutZ) > 1e-6) {
      const inWall = (z) => { const ox = gcOffsetXAt(z); return ox !== null && ox > pass.x + 1e-3; };
      if (inWall(zApproachVal)) {
        let lo = 0, hi = 1;
        for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (inWall(firstCutZ + (zApproachVal - firstCutZ) * m)) hi = m; else lo = m; }
        zApproachVal = clipZGc(firstCutZ + (zApproachVal - firstCutZ) * lo);
      }
      // Ani ve ZBYTKU, který vrstvy výš nechaly stát (stín držáku; ap 1, úsek 6,
      // nR3: `G1 X15.852` 8 mm svisle do zbytku Z 140–150, tříska 3,8 mm).
      const inResid = (z) => { try { visFoot = visFoot || toolFootprintVisual(prms); return !!rapidStock && Math.abs(polyArea(rapidStock.collide(toolSweep(visFoot, [{ x: Math.max(cur.x, pass.x + 1), z }, { x: pass.x, z }])))) > 0.05; } catch { return false; } };
      if (inResid(zApproachVal) && !inResid(firstCutZ)) {
        let lo = 0, hi = 1;
        for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (inResid(firstCutZ + (zApproachVal - firstCutZ) * m)) hi = m; else lo = m; }
        zApproachVal = clipZGc(firstCutZ + (zApproachVal - firstCutZ) * lo);
      }
    }
    if (isPartingGc && Math.abs(zApproachVal - firstCutZ) > 1e-6) {
      // Rozpětí těla plátku kolem špičky (vnitřní +Z = neobrobená strana,
      // ve světě −zDir) — týž klíč plátku jako v humpMerge.js.
      const bLo = insGc.bodyZ ? insGc.bodyZ.lo : 0, bHi = insGc.bodyZ ? insGc.bodyZ.hi : 0;
      const bodyHits = (z) => {
        for (let d = bLo; d <= bHi + 1e-9; d += 0.25) {
          const ox = gcOffsetXAt(z - zDir * d);
          if (ox !== null && ox > pass.x + 1e-3) return true;
        }
        return false;
      };
      if (bodyHits(zApproachVal)) {
        let lo = 0, hi = 1;                  // podíl odstupu: lo = volno
        for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (bodyHits(firstCutZ + (zApproachVal - firstCutZ) * m)) hi = m; else lo = m; }
        zApproachVal = clipZGc(firstCutZ + (zApproachVal - firstCutZ) * lo);
      }
    }
    if (cur.x - pass.x > 1e-6 && Math.abs(zApproachVal - firstCutZ) > 1e-6) {
      const holderAt = (z) => holderHitsStock([{ x: cur.x, z }, { x: pass.x, z }]);
      if (holderAt(zApproachVal) && !holderAt(firstCutZ)) {
        const full = zApproachVal - firstCutZ;
        let shortened = firstCutZ;
        for (let k = 3; k >= 1; k--) {
          const zTry = clipZGc(firstCutZ + full * k / 4);
          if (!holderAt(zTry)) { shortened = zTry; break; }
        }
        zApproachVal = shortened;
      }
    }
    // Svislý sjezd vedle čela nesmí bokem destičky řezat (pravidlo 6, approachFlank.js).
    if (entryAngleDegGc < 89.5 && !isPartingGc) zApproachVal = shiftApproachOffFlank({ zApproach: zApproachVal, zDir, xFrom: cur.x, xTo: pass.x, clip: clipZGc,
      cutArea: (pts) => { if (!rapidStock) return null; try { visFoot = visFoot || toolFootprintVisual(prms); return Math.abs(polyArea(rapidStock.collide(toolSweep(visFoot, pts)))); } catch { return null; } },   // skutečná destička × skutečný zbytek (jako kontrola P6)
      ok: (z) => { const ox = gcOffsetXAt(z); return !(ox !== null && ox > pass.x + 1e-3) && !(cur.x - pass.x > 1e-6 && holderHitsStock([{ x: cur.x, z }, { x: pass.x, z }])); } });
    // Přejezd v Z nad začátek polotovaru + sjezd v X (s kontrolou kolize —
    // po zanoření do kapsy může nástroj stát hluboko, přímý přejezd by řízl stěnu).
    safeRapidTo(cur.x, zApproachVal);
    safeRapidTo(pass.x, zApproachVal);
    // ÚVODNÍ VZDUCH (audit CAM 27. 11. 2026, pravidlo 5): `firstCutZ` (a tělo
    // za ním) se měří ze STATICKÉHO plánovacího obrysu, jenže materiál před
    // vrstvou mohly vzít vrstvy výš — kulatá R10 bokem nosu (part-22 `N1510
    // G1 Z356.336` z Z380,35: 21 mm posuvem vzduchem). Rychloposuvem až na
    // Vůli Z před prvním dotykem stopy se zbytkem (skutečným i plánovacím),
    // nejdál na konec prvního řezného úseku; dál posuvem.
    // Totéž za vzduchovou mezerou uprostřed vrstvy: řezný úsek za `G0` začíná
    // podle statické siluety, ale materiál tam mohly vzít vrstvy výš
    // (lathe-zigzag-v-insert-size `N280 G1 Z-1.000` z Z105,76: 7,7 mm vzduchem).
    const rapidAhead = (zLim) => {
      const span = (zLim - cur.z) * zDir;
      if (span > 3 + rapidClrZGc) {
        const hitTo = (d) => rapidHitsStock(pass.x, cur.z, pass.x, cur.z + zDir * d) || rapidHitsPlan(pass.x, cur.z, pass.x, cur.z + zDir * d);
        let free;
        if (!hitTo(span)) free = span;
        else { let lo = 0, hi = span; for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (hitTo(m)) hi = m; else lo = m; } free = lo; }
        const dRapid = Math.min(free - rapidClrZGc, span);
        if (dRapid > 3) { const zR = cur.z + zDir * dRapid; simCounter += 1; addN(`G0 Z${zR.toFixed(3)}`, simCounter); setPos(pass.x, zR); }
      }
    };
    rapidAhead(emitSegs[0] && emitSegs[0].kind !== 'G0' ? emitSegs[0].z : firstCutZ);
    // Bezpečný dotek: sjezd přes clearance na hranu polotovaru pracovním posuvem.
    if ((firstCutZ - cur.z) * zDir > 1e-6) { simCounter += 1; addN(`G1 Z${firstCutZ.toFixed(3)} F${prms.feed}`, simCounter); setPos(pass.x, firstCutZ); }
    for (const [si, s] of emitSegs.entries()) {
      if (si > 0 && s.kind !== 'G0' && emitSegs[si - 1].kind === 'G0') rapidAhead(s.z);
      simCounter += 1;
      // „Vzduch" podle STATICKÉ siluety odlitku nemusí být vzduch doopravdy:
      // silueta nezná materiál, který v tom místě nechal stát dřívější
      // průchod, a práh `x − tipR` (dosah NOSU, viz airSplitAxial) navíc
      // nepočítá s tělem destičky za nosem. Když přejezd prokazatelně naráží
      // do AKTUÁLNÍHO zbytku, jede se posuvem — táž politika „safe-but-slow"
      // jako u descendTo a exit-splitu, stejný práh 0,5 mm².
      // Práh siluety se NEMĚNÍ (dosah nosu je zvolený vědomě kvůli materiálu
      // grazovanému nosem, +16 mm² na part-8) — tohle je jen pojistka navíc.
      // Ptá se OBOU zbytků — syrového i PLÁNOVACÍHO (vůlí-posunutého):
      // polotovar končí až na offsetové čáře, takže `G0` pod ní je na
      // nadměrném kuse náraz (změřeno: 17 takových přejezdů na 7 fixtures,
      // 12,1 mm² v offsetovém standardu; cena 29–84 mm posuvu navíc na díl).
      if (s.kind === 'G0') { emitAirZ(pass.x, s.z); continue; }
      const hitsStock = s.kind === 'G0'
        && (rapidHitsStock(pass.x, cur.z, pass.x, s.z) || rapidHitsPlan(pass.x, cur.z, pass.x, s.z));
      const zFrom = cur.z;
      addN(s.kind === 'G0' && !hitsStock
        ? `G0 Z${s.z.toFixed(3)}`
        : `G1 Z${s.z.toFixed(3)} F${prms.feed}${hitsStock ? note('', 'Přejezd materiálem posuvem') : ''}`, simCounter);
      setPos(pass.x, s.z);
      // Řez HNED do modelu zbytku (ne až `noteCutPass` na konci průchodu):
      // přejezd vzduchovou mezerou za ním (`emitAirZ`) by jinak narazil na
      // fantomový zbytek, který právě tenhle řez odebral, a jel by posuvem,
      // dokud z něj zadní půlka nosu nevyjede (karusel R5: 19× „Přejezd
      // materiálem posuvem" 4 mm, kontrola pravidel P5, 11. 11. 2026).
      // Týž důvod jako u výjezdu z řezu níž.
      noteCutMove(pass.x, zFrom, pass.x, s.z);
    }
    // Fáze 4: výjezd z materiálu do vzduchu — posuvem ještě o Vůli Z
    // za konec řezu, teprve pak odskok/rychloposuv. Jen u otevřeného
    // konce, za kterým skutečně NENÍ materiál (hrana polotovaru; stěnu
    // ani hranici rozsahu ověří test proti zbytkovému modelu).
    // Model se pro TENHLE test musí odříznout HNED (ne až generickým
    // noteCutPass na konci průchodu) — jinak `rapidStock` ještě obsahuje
    // materiál, který PRÁVĚ TENTO řez (výše) odebral, a kontrola kolize
    // narazí na fantomový zbytek vlastního (ještě „nenote'ovaného")
    // záběru, ne na skutečnou překážku (reálný nález na díle uživatele:
    // dojezd o Vůli Z se kvůli tomu zbytečně netiskl, i když za koncem
    // řezu byl prokazatelně vzduch).
    if (rapidStock) noteCutPass(pass);
    const leadOutSegs = pass.contourLeadOut ? dropAirTail(trimLeadOutToStock(pass.contourLeadOut, tipRGc), pass) : null;
    const hasLeadOut = !!(leadOutSegs && leadOutSegs.length > 0);
    if (!pass.blocked && !hasLeadOut && rapidStock) {
      // Dál ve směru řezu: buď o Vůli Z, nebo až na vůlí-posunutou siluetu —
      // co je dál (u druhé strany se „dál" počítá v +Z, proto max místo min).
      // Bez nalezené hrany zůstane jen odsazení o Vůli Z (neutrální prvek
      // pro min/max je opačný nekonečno než směr řezu).
      // STROP JE `pass.zEnd` — tam podle PLÁNU končí polotovar (dno průchodu
      // se od 11. 9. 2026 měří na vůlí-posunuté siluetě, viz stockZRangeAt
      // v ops/roughLong.js). Odsazení „ještě o Vůli Z" je jen náhradník pro
      // případ, že se hrana nenajde; bez stropu se přičetlo I TAM, kde
      // průchod na offsetové čáře už stojí, a výjezd ji přejel o celou Vůli Z
      // (naměřeno 1,000 mm na každém otevřeném konci dílu uživatele).
      const zExitEdge = offsetExitZ(pass.x, bodyEndZ, zDir) ?? -zDir * Infinity;
      const zExit = clipZGc(zDir < 0
        ? Math.max(pass.zEnd, Math.min(bodyEndZ - rapidClrZGc, zExitEdge))
        : Math.min(pass.zEnd, Math.max(bodyEndZ + rapidClrZGc, zExitEdge)));
      if (zDir * (zExit - bodyEndZ) > 1e-6 && !rapidHitsStock(pass.x, bodyEndZ, pass.x, zExit)) {
        simCounter += 1; addN(`G1 Z${zExit.toFixed(3)} F${prms.feed}`, simCounter); setPos(pass.x, zExit);
      }
    }
    if (hasLeadOut) {
      // Bez schodků: dál po kontuře (G1/G2/G3) až na hloubku dalšího
      // průchodu místo okamžitého odskoku — schod se obrobí přímo.
      leadOutClimb(leadOutSegs, zDir);
      for (const [k, seg] of leadOutSegs.entries()) {
        if (leadOutRestInAir(leadOutSegs, k)) break;
        if (seg.type === 'line') {
          if (k === 0 && (leadOutSegs.length > 1 || longHead(seg)) && emitLeadOutHeadRapid(seg)) continue;
          // AXIÁLNÍ úsek (konstantní hloubka — typicky rovné pokračování
          // vrstvy přes údolí za dosednutím rampy) se stejně jako tělo
          // průchodu rozseká na rychloposuv(vzduch)/posuv(materiál): nad
          // údolím odlitku, kam nástroj nedosáhne, není co řezat a posuv
          // by tam jel desítky mm naprázdno (reálný nález na díle
          // uživatele). Sledování KONTURY (šikmé úseky, oblouky) se nedělí
          // — to se drží dílu, tam žádný vzduch nepřipadá v úvahu.
          emitLeadOutLine(seg);
        } else {
          const fx = cur.x, fz = cur.z;
          simCounter += 1; arcFeed(seg); addN(`${flipArc(seg.dir)} X${xDia(seg.x2)} Z${seg.z2.toFixed(3)} ${arcR(arcSignedR(seg, fx, fz))} F${prms.feed}`, simCounter); setPos(seg.x2, seg.z2);
          noteCutArc(seg, fx, fz);
        }
      }
      // Dojezd končící AXIÁLNĚ (rovný úsek na hloubce průchodu, typicky
      // pokračování po dosednutí rampy) vyjíždí ven hranou polotovaru
      // stejně jako otevřený konec — dojede posuvem na vůlí-posunutou
      // siluetu. Šikmý/obloukový konec dojezdu leží na STĚNĚ KONTURY
      // (vršek schodu), tam by pokračování v −Z řezalo do dílu — proto
      // jen čistě axiální poslední úsek. Kontrolu, že za koncem je
      // opravdu vzduch, dělá rapidHitsStock (model už má odečtený
      // i tenhle průchod, viz noteCutPass výš).
      const lastSeg = leadOutSegs[leadOutSegs.length - 1];
      const axialEnd = lastSeg.type === 'line'
        && Math.abs(lastSeg.x2 - lastSeg.x1) < 0.01 && zDir * (lastSeg.z2 - lastSeg.z1) > 1e-6;
      const zOffExit = axialEnd && rapidStock ? offsetExitZ(lastSeg.x2, lastSeg.z2, zDir) : null;
      if (zOffExit !== null) {
        const zExitLo = clipZGc(zOffExit);
        if (zDir * (zExitLo - lastSeg.z2) > 1e-6 && !rapidHitsStock(lastSeg.x2, lastSeg.z2, lastSeg.x2, zExitLo)) {
          simCounter += 1; addN(`G1 Z${zExitLo.toFixed(3)} F${prms.feed}`, simCounter); setPos(lastSeg.x2, zExitLo);
        }
      }
    }
    if (!pass.noRetract) {
      const zRetractVal = clipZGc(cur.z - zDir * rDistZ);
      // Šikmý odskok by couvl pod konturu (viz `retractHitsContour` výš) →
      // ven svisle v X, zpátky do vlastní stopy.
      if (Math.abs(zRetractVal - cur.z) > 1e-6 && retractHitsContour(cur.x, cur.z, -zDir)) {
        simCounter += 1; addN(`G1 X${xDia(cur.x + rDist)}${note('', 'Výjezd v X (stěna)')}`, simCounter); setPos(cur.x + rDist, cur.z);
      } else {
        simCounter += 1; addN(`G1 X${xDia(cur.x + rDist)} Z${zRetractVal.toFixed(3)}`, simCounter); setPos(cur.x + rDist, zRetractVal);
      }
    }
  } else {
    // Čelní hrubování (vzor shodný se sim cestou). Per-Z hodnoty:
    //   xStart = lokální casting outer + rapidClr (rapid-safe v tomto Z)
    //   xSurface = lokální casting outer (povrch polotovaru tady)
    //   G0 X<xStart>           ; rapid za polotovar v X (per-Z clearance)
    //   G0 Z<z>                ; rapid na cílovou hloubku
    //   G1 X<xSurface>         ; sjezd přes clearance na povrch polotovaru
    //                            už pracovním posuvem (bezpečný dotek)
    //   G1 X<xEnd> F<f>        ; čelní řez −X k bloku kontury
    //   G1 X<xEnd+odskok> Z<z+odskok>  ; retract pod 45°
    // Přejezd na další průchod se emituje PŘÍMO (ne dvěma safeRapidTo):
    // výška přejezdu v Z se musí rozhodnout JEDNOU. `xStart` je totiž
    // rapid-safe jen nad CÍLOVÝM Z — když cesta v Z vede přes vyšší
    // materiál, dvojice „výjezd na xStart" + „přejezd v Z" se dohadovala
    // po řádcích: první ho zvedla na xStart, druhá hned nad konturu, a
    // u sameZ dokonce nahoru a zpátky po téže svislici (reálný nález
    // uživatele: `G0 X42.543` → `G0 X69.217`, resp. nahoru–dolů–nahoru).
    //
    // Strop zdvihu je LOKÁLNÍ povrch zbytku mezi výchozím a cílovým Z, ne
    // globální vršek kontury: u dílu s velkým osazením (Ø129 u čela)
    // by se nástroj zvedal přes celý polotovar, i když stačí přejet nad
    // Ø33 v místě přejezdu. Když ani lokální strop nestačí, jde se nad
    // konturu jako dřív.
    // feedThroughStock se tu neuplatní: čelní graze sousedního Z je
    // inherentní (šířka nosu), ne order-dependent — zůstává rychloposuv.
    {
      const zFrom = cur.z, zTo = pass.z;
      const travelBlocked = (x) => segmentHitsPath({ x, z: zFrom }, { x, z: zTo }, rapidBlockers)
        || rapidHitsStock(x, zFrom, x, zTo)
        || rapidHitsPlan(x, zFrom, x, zTo)
        || transitHitsPlan(x, zFrom, x, zTo);
      const capX = Math.max(rapidTopX + rapidStopX, pass.xStart);
      let xTrav = pass.xStart;
      // Přejezd v Z se ověřuje v SKUTEČNÉ výšce nástroje: pod `cur.x` se nesjíždí
      // (sjezd na xStart až po přejezdu), takže test v nižším xStart hlásil
      // blokádu, kterou ve výšce `cur.x` nikdo nemá, a zbytečně zvedl na strop
      // (nález uživatele 12. 10. 2026: `G0 X75.545 ; Výjezd nad konturu`).
      if (Math.abs(zTo - zFrom) > 1e-6 && travelBlocked(Math.max(xTrav, cur.x))) {
        let top = null;
        const n = 24;
        for (let i = 0; i <= n; i++) {
          const t = travelTopXAtZ(zFrom + (zTo - zFrom) * (i / n));
          if (t !== null && (top === null || t > top)) top = t;
        }
        xTrav = top !== null ? Math.min(capX, Math.max(pass.xStart, top + rapidStopX)) : capX;
        // Lokální strop měří jen svislici pod středem; nos R ale sahá o R do
        // stran a zavadí o roh, který leží těsně za cílovým Z (klín pod mezní
        // čarou u čela osazení, part-23 13. 10. 2026). Místo skoku až na strop
        // nad konturou se vezme nejnižší ověřeně volná výška mezi nimi.
        if (travelBlocked(Math.max(xTrav, cur.x))) {
          let free = capX;
          for (let x = xTrav + 0.5; x < capX; x += 0.5)
            if (!travelBlocked(Math.max(x, cur.x))) { free = x; break; }
          xTrav = free;
        }
      }
      if (xTrav > cur.x + 1e-6) {
        simCounter += 1;
        addN(`G0 X${xDia(xTrav)}${xTrav > pass.xStart + 1e-6 ? note('', 'Výjezd nad konturu') : ''}`, simCounter);
        setPos(xTrav, cur.z);
      }
      if (Math.abs(zTo - cur.z) > 1e-6) { simCounter += 1; addN(`G0 Z${zTo.toFixed(3)}`, simCounter); setPos(cur.x, zTo); }
      // Sjezd na rapid-safe hloubku nad povrchem (emitDescendX zastaví na
      // zbytku a poslední kousek dojede posuvem, když je pod ním materiál).
      // NIKDY POD KONEC ŘEZU: `xStart` se měří z povrchu v jediném Z, kdežto
      // `xEnd` mohlo hlídání zvednout nad něj (nos o materiál zavadí jen
      // bokem). Sjezd na `xStart` pak zajel POD mez, kterou hlídání určilo —
      // na part-18 zleva (kulatá R8) průchod Z148: sjezd na X29,65, mez
      // X40,03, držák 2× 56 mm² ve stěně (nález 30. 9. 2026).
      const xApp = Math.max(pass.xStart, pass.xEnd);
      // `xStart` je rapid-safe pro NOS; zadní roh natočené destičky leží níž
      // (part-25: 3,85 mm pod nosem) a sjezdem by dosedl pod offsetovou čáru
      // (`G0 X41.370` na Z−3,068). Rychloposuv skončí nejníž, kde je CELÁ
      // destička volná; zbytek do `xApp` dojede `emitDescendX` posuvem (i pod
      // úhlem zanoření, je-li tam materiál) — mez počítá sám (výchozí `minRapidX`).
      // ČELNÍ průchod řeže v −X: příjezd v X na začátek vrstvy je řez, ne zanoření
      // — rampa (couvnutí v Z do obrobeného a šikmo zpět) tu nemá smysl
      // (uživatel 12. 11. 2026: `G0 Z682.443` → `G1 X239.150 Z588.000 ; Zanoření`).
      // `rapidToStart` (ops/face/rapidStartLower.js): xStart je nad zbytkem po stopách celé destičky.
      E.setLiftClearLine(pass.rapidToStart && cur.x - xApp > 1e-6 ? { z: pass.z, xLo: xApp, xHi: cur.x } : null);
      if (cur.x - xApp > 1e-6 && pass.rapidToStart) { simCounter += 1; addN(`G0 X${xDia(xApp)}`, simCounter); setPos(xApp, pass.z); }
      else if (cur.x - xApp > 1e-6) { emitDescendX(cur.x, xApp, pass.z, false, undefined, undefined, true); setPos(xApp, pass.z); }
    }
    // Dotyk povrchu polotovaru posuvem — ale NIKDY hlouběji, než kam má
    // průchod dojet. Programovaný bod je STŘED nosu, materiál pod ním leží
    // o rádius níž: u odlitku odsazeného zhruba o rádius nosu vyjde cíl
    // (xEnd = offset kontury) NAD povrch polotovaru a sjezd „na povrch" by
    // nos zavezl o celý rádius hlouběji — až na hotovou konturu, tj. i
    // přes celý přídavek (reálný nález s R 8 mm).
    // ÚVODNÍ VZDUCH TĚLA (audit CAM 27. 11. 2026, pravidlo 5): `xStart` je
    // obrys POLOTOVARU + vůle, jenže materiál v tomto Z mohly vzít vrstvy výš
    // (kulatá R8/R10 bere bokem nosu ±R) — part-18 `N3060 G1 X45.807` z X74,37
    // jel 26,8 mm posuvem vzduchem, part-23 až 30,8 mm. Rychloposuvem až na
    // Stop nad zbytkem (`rapidStopXAt`, skutečný i plánovací, celá šířka nosu),
    // jen když tam rychloposuv do ničeho nenarazí; zbytek těla posuvem.
    // `rapidToStart`: start už je nejníž volný pro CELOU destičku; plánovací
    // stopa nezná hranu pod nosem (CB/DN čelně), níž by sjela do materiálu.
    if (typeof rapidStopXAt === 'function' && !pass.rapidToStart) {
      const stop = rapidStopXAt(pass.z);
      const tgt = stop === null ? null : Math.max(stop, pass.xEnd);
      if (tgt !== null && cur.x - tgt > 3
        && !rapidHitsStock(cur.x, pass.z, tgt, pass.z) && !rapidHitsPlan(cur.x, pass.z, tgt, pass.z)) {
        simCounter += 1; addN(`G0 X${xDia(tgt)}`, simCounter); setPos(tgt, pass.z);
      }
    }
    const xBody0 = cur.x;
    const xTouch = Math.max(pass.xSurface, pass.xEnd);
    if (cur.x - xTouch > 1e-6) { simCounter += 1; addN(`G1 X${xDia(xTouch)} F${prms.feed}`, simCounter); setPos(xTouch, pass.z); }
    if (Math.abs(cur.x - pass.xEnd) > 1e-6) { simCounter += 1; addN(`G1 X${xDia(pass.xEnd)} F${prms.feed}`, simCounter); setPos(pass.xEnd, pass.z); }
    if (leadOutNow) {
      // Bez schodků: dál po kontuře (G1/G2/G3) v pásu Z∈[z−ap, z]
      // místo okamžitého odskoku — schod se obrobí přímo po obrysu.
      for (const [k, seg] of leadOutNow.entries()) {
        const fx = cur.x, fz = cur.z;
        if (k === 0 && leadOutNow.length > 1 && emitFaceLeadOutHeadRapid(seg, pass, xBody0)) continue;
        if (seg.type === 'line') {
          simCounter += 1; addN(`G1 X${xDia(seg.x2)} Z${seg.z2.toFixed(3)} F${prms.feed}`, simCounter); setPos(seg.x2, seg.z2);
          noteCutMove(fx, fz, seg.x2, seg.z2);
        } else {
          simCounter += 1; arcFeed(seg); addN(`${flipArc(seg.dir)} X${xDia(seg.x2)} Z${seg.z2.toFixed(3)} ${arcR(arcSignedR(seg, fx, fz))} F${prms.feed}`, simCounter); setPos(seg.x2, seg.z2);
          noteCutArc(seg, fx, fz);
        }
      }
    }
    // Retract pod úhlem odskoku do už obrobené strany: zprava +Z,
    // zleva −Z (drží pass.faceLeft). Když by diagonála zajela do kontury
    // NEBO do materiálu, který sousední (mělčí/zkrácený) průchod nechal
    // stát (stěna kapsy, hlídání destičky) → vyjet svisle jen v X.
    const dirZR = pass.faceLeft ? -1 : 1;
    // Sklon diagonály: na Z-posun dz připadá X-zdvih dz·(rDist/rDistZ);
    // u 90° (rDistZ=0) je odskok svislý a kontrola bezpředmětná.
    const rTan = rDistZ > 1e-9 ? rDist / rDistZ : Infinity;
    // ROVNÉ DNO PLÁTKU (`flatSpanZ`, jen upichovák a závitový) leží za
    // špičkou na obrobené straně a jede diagonálou s ní — kontura pod ním
    // nesmí vystoupit nad jeho úroveň stejně jako pod špičkou. Dřív se
    // ptala jen špička: part-18 čelně upichovákem `N4410 G1 X26.103
    // Z109.932` zajel dnem 1,27 mm² do šikminy vpravo (25. 9. 2026, když se
    // upichovák přepnul z podélného na čelní hrubování).
    const bodySpanZ = insGc.flatSpanZ || 0;
    const maxOffsetUnder = (zc) => {
      let m = gcOffsetXAt(zc);
      const n = Math.ceil(bodySpanZ / 0.25 - 1e-9);
      for (let k = 1; k <= n; k++) {
        const o = gcOffsetXAt(zc + dirZR * bodySpanZ * k / n);
        if (o !== null && (m === null || o > m)) m = o;
      }
      return m;
    };
    let retractGouges = false;
    for (let i = 1; i <= 8 && rDistZ > 1e-9 && !retractGouges; i++) {
      const dz = rDistZ * i / 8;
      const ox = maxOffsetUnder(cur.z + dirZR * dz);
      if (ox !== null && ox > cur.x + dz * rTan - 0.02) retractGouges = true;
    }
    // Zbytek materiálu na sousedních čelních rovinách (xEnd > offset).
    if (!retractGouges && rDistZ > 1e-9) {
      for (const p2 of calc.passes) {
        if (p2.type !== 'face') continue;
        const dz = dirZR * (p2.z - cur.z);
        if (dz <= 1e-6 || dz > rDistZ + 1e-6) continue;
        if (p2.xEnd > cur.x + dz * rTan - 0.02) { retractGouges = true; break; }
      }
    }
    // …a po OBROBENÉ PLOŠE K DALŠÍ VRSTVĚ. Kontrola výš vidí sousední průchody
    // jen do rDistZ (2 mm), vrstvy jsou ale od sebe ap. Stoupá-li dno mezi
    // koncem tohoto průchodu a koncem vrstvy na straně odskoku stejně strmě
    // jako odskok, jel by odskok po obrobené ploše zpátky; strměji — zařízl by
    // se do ní (uživatel 13. 10. 2026: „odskok 45° i zanořování 45° … ať odjede
    // kolmo nahoru", „i když bude obrobené mít víc jak 45°, ať to vyjede
    // nahoru"). Typicky schodiště po zanoření (ops/face/plungeDescent.js).
    if (!retractGouges && rDistZ > 1e-9) {
      const apR = parseFloat(prms.depthOfCut) || 0;
      const prevLayer = calc.passes.find(p2 => p2.type === 'face' && Number.isFinite(p2.xEnd)
        && dirZR * (p2.z - cur.z) > 1e-6 && dirZR * (p2.z - cur.z) <= apR + 1e-3);
      if (prevLayer) {
        const rise = (prevLayer.xEnd - cur.x) / Math.abs(prevLayer.z - cur.z);
        if (rise >= rTan - 1e-3) retractGouges = true;
      }
    }
    // …a pod ROVNÝM DNEM plátku (`flatSpanZ`). Kontrola výš se ptá jen na
    // průchody do rDistZ od ŠPIČKY. Dno ale sahá o bodySpanZ dál k obrobené
    // straně a odskokem vjede o rDistZ do pásu, který dřív vybral jen MĚLČÍ
    // průchod — tělo tam bokem uřízne klín (díl uživatele 8. 10. 2026,
    // upichovák: `N4390 G1 X16.361 Z196.932` 0,69 mm², `N6670` 0,76 mm²).
    // Měří se proti dnům UŽ PROJETÝCH průchodů (pás, který žádný nepokryl,
    // se neposuzuje — tam rozhoduje kontura výš). Kde by řezal, ven svisle v X.
    if (!retractGouges && rDistZ > 1e-9 && bodySpanZ > 1e-6) {
      const done = calc.passes.slice(0, i).filter(p2 => p2.type === 'face' && Number.isFinite(p2.xEnd));
      const floorAt = (z) => {
        let f = null;
        for (const p2 of done) {
          const lo = dirZR > 0 ? p2.z : p2.z - bodySpanZ, hi = dirZR > 0 ? p2.z + bodySpanZ : p2.z;
          if (z >= lo - 1e-6 && z <= hi + 1e-6 && (f === null || p2.xEnd < f)) f = p2.xEnd;
        }
        return f;
      };
      for (let k = 1; k <= 8 && !retractGouges; k++) {
        const dz = rDistZ * k / 8;
        const f = floorAt(cur.z + dirZR * (bodySpanZ + dz));
        if (f !== null && f > cur.x + dz * rTan + 0.02) retractGouges = true;
      }
    }
    let zRetractVal = clipZGc(clipFaceRetractZ(cur.z + (pass.faceLeft ? -rDistZ : rDistZ), pass));
    // Dojezd skončil už ZA mezí odskoku (krajní vrstva pásu 📐): mez by odskok
    // OTOČILA zpět k neobrobené straně — `G1 X22.483 Z34.000` z Z31,612 jel
    // 3,1 mm vzduchem a posuvem zanoření (průchod nožů čelně 16. 12. 2026,
    // úsek 9 zleva). Svisle v X, do vlastní stopy.
    if ((zRetractVal - cur.z) * dirZR < 0) zRetractVal = cur.z;
    // …a nakonec DRŽÁK. Obě kontroly výš znají jen ŠPIČKU: hotovou konturu
    // pod diagonálou a zbytek na sousedních čelních rovinách do rDistZ
    // (tedy 2 mm). Držák je ale v Z přes 20 mm tlustý a radiálně sahá
    // stovky mm ven, takže stěna, o kterou jde, leží desítky mm daleko —
    // mimo dosah obojího.
    //
    // Mechanismus (nález uživatele 25. 8. 2026, `N4750 G1 X18.641 Z82.932`):
    // hlídání držáku sesadí hloubku průchodu tak, aby se držák VEŠEL NA
    // POLOZE PRŮCHODU. Odskok pod 45° pak posune celý držák o rDistZ dál na
    // obrobenou stranu a jen o rDist ven — u stěny strmější než úhel odskoku
    // (tady dx/dz ≈ 2,8) tím tu právě vyměřenou rezervu sní. Že to vystřelí,
    // závisí na tom, kolik rezervy hlídání zrovna nechalo, takže se to chová
    // nemonotónně: při Virt. zvětšení držáku 0 a 2 mm je to čisté, při 1 mm
    // se roh držáku otře o 0,09 mm².
    //
    // Náprava stojí NULA materiálu: hloubka průchodu zůstává, jen se místo
    // diagonály vyjede svisle v X — tedy zpátky do vlastní, právě vyříznuté
    // stopy. Vůči stěně na obrobené straně je svislý výjezd vždy alespoň
    // tak dobrý jako diagonála (roh držáku jde o rDist ven a v Z nikam).
    //
    // Ptá se na PŘÍRŮSTEK, ne na dotyk: kolik zbytku drží držák na konci
    // odskoku PROTI TOMU, kolik ho držel na poloze průchodu, kterou
    // hlídání schválilo. Absolutní dotyk je v plánovacím modelu běžný
    // (fantomy mezi vrstvami, viz `holderPlanAreaAt`), přírůstek ne.
    // Průchod je v obou souřadnicích monotónní a překážka leží na obrobené
    // straně, takže nejhorší bod je koncový — stačí porovnat konce.
    if (!retractGouges && Math.abs(zRetractVal - cur.z) > 1e-6) {
      const aNow = holderPlanAreaAt(cur.x, cur.z);
      const aEnd = aNow === null ? null : holderPlanAreaAt(cur.x + rDist, zRetractVal);
      if (aEnd !== null && aEnd > aNow + 0.02) retractGouges = true;
    }
    if (retractGouges) {
      simCounter += 1; addN(`G1 X${xDia(cur.x + rDist)}${note('', 'Výjezd v X (stěna)')}`, simCounter); setPos(cur.x + rDist, cur.z);
    } else {
      simCounter += 1;
      if (Math.abs(zRetractVal - cur.z) < 1e-6) {
        // Odskok by vyjel z pásu 📐 → svisle v X, zpátky do vlastní stopy.
        addN(`G1 X${xDia(cur.x + rDist)}${note('', 'Výjezd v X (hranice rozsahu)')}`, simCounter);
        setPos(cur.x + rDist, cur.z);
      } else {
        addN(`G1 X${xDia(cur.x + rDist)} Z${zRetractVal.toFixed(3)}`, simCounter);
        setPos(cur.x + rDist, zRetractVal);
      }
    }
  }
  // Fáze 4: průchod je odsimulovaný — odebrat jeho materiál z modelu,
  // ať další rychloposuvy počítají s aktuálním zbytkem polotovaru.
  noteCutPass(pass);
});

// Návrat na bezpečnou polohu VŽDY přes výjezd v ose X a teprve pak přejezd
// v Z (`forceUp`) — nikdy diagonálou. Kontrola kolize sice diagonálu pustí
// jen tam, kde v tu chvíli nic nestojí, ale odjezd z dílu je poslední pohyb
// programu a šikmý pohyb přes celý díl je zbytečné riziko (upnutí, zbytek
// po předchozí operaci, ruční zásah). Cena je jeden řádek navíc.
// Po čelní vrstvě jako přejezdy mezi nimi (níž): dotyk sousedního Z šířkou nosu není zbytek k posuvu (ap 1 čelně: `G1 X40.450` 8,7 mm vzduchem).
const lastFace = calc.passes.length > 0 && calc.passes[calc.passes.length - 1].type === 'face';
safeRapidTo((parseFloat(prms.safeX) || 0) / (prms.mode === 'DIAMON' ? 2 : 1),
  parseFloat(prms.safeZ) || 0, false, true, !lastFace);
  if (feedTrack) feedTrack.tag = null;   // dokončování a dál bez ladění zanoření
  return { simCounter, holderShallowBodies };
}
