// ╔════════════════════════════════════╗
// ║  KAPSA za bossem kontury — zanoření rampou      ║
// ╚════════════════════════════════════╝
// Vyňato z hloubkové smyčky `ops/roughLong.js` (plán §3.A). Druhá ze dvou
// větví `intervals.forEach` — ta pro interval, do kterého se zprava vjet
// NEDÁ (stojí před ním boss kontury). Vede se k němu sledováním kontury
// a rampou pod úhlem zanoření; bez zapnutého „Zanořování" se vynechá.
//
// POČÍTADLA jdou dovnitř v objektu `cnt` (`partingNarrowPockets`,
// `plungeShallowed`, `pocketHolderSkips`) — tělo obsahuje dvanáct `return;`,
// takže vracet je návratovou hodnotou by znamenalo ošetřit dvanáct míst.

import { depthKey, mergeCollinearSegs, subdivideLineSegs, segAt } from './segUtils.js';
import { HOLDER_FIT_TOL, clipLeadOutToDepth } from '../shared.js';
import { RESIDUAL_FIT_TOL } from '../../residualHolder.js';
import { getInsert } from '../../inserts/index.js';
import { plungeDisabled } from '../../camMath.js';
import { leadInTail } from './humpOrder.js';
import { wallEntryLeadIn } from './wallEntry.js';
import { pocketCornerBuried, pocketPathBuried, dropBuriedEntryPrefix } from './pocketCornerBuried.js';
import { dropCutLeadInPrefix } from './leadInCutPrefix.js';

// Zákrok kapsy (nájezd po kontuře + rampa + dno + dojezd) skoro nic neubere:
// méně než 0,01 mm² na mm dráhy — týž práh jako vzduch v kontrole pravidel.
const AIR_CUT_PER_MM = 0.01;
function plungeIsAir(p, newCutArea, step) {
  if (typeof newCutArea !== 'function') return false;
  const segs = [...(p.contourLeadIn || [])];
  if (p.ramp) segs.push({ type: 'line', x1: p.ramp.x0, z1: p.ramp.z0, x2: p.x, z2: p.zStart });
  segs.push({ type: 'line', x1: p.x, z1: p.zStart, x2: p.x, z2: p.zEnd });
  // Dojezd jen po vrstvu výš — dál ho emise nevede (dojezd končí nad mělčí vrstvou).
  for (const q of p.contourLeadOut || []) { segs.push(q); if (Math.max(q.x1, q.x2) >= p.x + step - 0.05) break; }
  const len = segs.reduce((a, s) => a + Math.hypot(s.x2 - s.x1, s.z2 - s.z1), 0);
  return len > 3 && newCutArea(segs) < AIR_CUT_PER_MM * len;
}

// Jak daleko za stěnu smí `entryPastWall` hledat místo, kam obálka pustí tělo.
const PAST_WALL_REACH = 40;

export function emitPocketInterval(D) {
  const {
    prms, passes, step, dzScan, currentX, idx, intervals, effZMin,
    effPlungeTanL, traceFloorL, maxStockX, isParting, partingNoDress, w2RL,
    cornerAlreadyRampedOut, findPlungeCorner, findPocketExitZ,
    holderBlockedDepths, holderClampZEnd, holderDroppedZones, holderFitArea,
    holderSpanClamp, holderTrimLeadIn, holderTrimLeadOut, linkToPrev,
    notePlungeRun, offsetXAt, ownCutOf, pocketBestX, pocketDoneRanges,
    residEntryArea, scan, stockEntryRamp, traceOffsetPath, cnt, entryZ,
    newCutArea, pocketLeadOut, gapAtSectionEdge, noseLiftX = 0,
    pendingRampCompletions, findRampOutTarget, buriedCutArea,
  } = D;
  // `iv` se v těle PŘEPISUJE (postup do další kapsy) — proto let, ne const.
  let iv = D.iv;
  const insKeys = getInsert(prms);
  // NAVÁZÁNÍ NA KONEC RAMPY MĚLČÍ VRSTVY (25. 9. 2026). Kapsa bez rampy
  // z povrchu (brala by víc než vrstvu) a bez nájezdu po kontuře se dřív
  // zahodila. Leží-li ale v jejím intervalu konec rampy vrstvy o jednu výš,
  // dá se z něj pokračovat rampou o vrstvu níž — týž řetěz, jaký dělá
  // dobírání kapsy (`pocketReposition`). Bez toho výsledek závisel na pár
  // desetinách meze rozsahu: zleva úsek 4 uživatele s mezí Z 265,761 jel
  // 6 vrstev, s mezí 265,373 (hranice úseku) jen 2 — řetěz se přetrhl.
  const chainFromPrev = (X, ivq) => {
    const hi = Math.max(ivq.zStart, ivq.zEnd), lo = Math.min(ivq.zStart, ivq.zEnd);
    const dir = ivq.zStart > ivq.zEnd ? -1 : 1;
    let best = null;
    for (const q of passes) {
      if (!q || q.type !== 'long' || !Number.isFinite(q.x) || !Number.isFinite(q.zStart)) continue;
      if (!(q.x > X + 0.05 && q.x - X <= step + 0.05)) continue;
      // Rozhoduje, kde rampa DOSEDNE (uvnitř intervalu), ne kde začíná.
      let z0 = q.zStart;
      let zC = z0 + dir * (q.x - X) / effPlungeTanL;
      // Dosedla by kousek PŘED začátkem intervalu (do kontury) → rampa začne
      // dál po podlaze mělčího průchodu, aby dosedla přesně na začátek.
      // Zleva úsek 4, pravý konec: o 0,06 mm, a vrstva X 7,78 za čarou
      // zanoření vypadla celá („chybí tam nějaké vrstvy").
      if (dir < 0 ? zC > hi : zC < lo) {
        const zS0 = ivq.zStart - dir * (q.x - X) / effPlungeTanL;
        const qLo = Math.min(q.zStart, q.zEnd ?? q.zStart), qHi = Math.max(q.zStart, q.zEnd ?? q.zStart);
        if (zS0 >= qLo - 1e-6 && zS0 <= qHi + 1e-6) { z0 = zS0; zC = ivq.zStart; }
      }
      if (!(zC <= hi + 1e-6 && zC >= lo - 1e-6)) continue;
      if (dir < 0 ? !(zC > ivq.zEnd + 0.05) : !(zC < ivq.zEnd - 0.05)) continue;
      if (!best || q.x < best.ramp.x0) best = { zStart: zC, ramp: { x0: q.x, z0 } };
    }
    if (!best) return null;
    const cand = { type: 'long', x: X, zStart: best.zStart, zEnd: ivq.zEnd, ramp: best.ramp };
    if (holderFitArea(best.zStart, X, 0, ownCutOf(cand)) > HOLDER_FIT_TOL) return null;
    // Držák PODÉL rampy přísně („ani o kousek") — týž dotaz jako
    // `holderFitAreaAlong` v openPass (tam RAMP_FIT_TOL 0,05 mm²).
    const r = best.ramp, len = Math.hypot(best.zStart - r.z0, X - r.x0);
    const n = Math.max(1, Math.min(64, Math.ceil(len - 1e-9)));
    for (let k = 0; k <= n; k++) {
      const t = k / n, zi = r.z0 + (best.zStart - r.z0) * t, xi = r.x0 + (X - r.x0) * t;
      const own = k > 0 ? [{ z1: r.z0, x1: r.x0, z2: zi, x2: xi }] : [];
      if (holderFitArea(zi, xi, 0, own) > 0.05) return null;
    }
    if (residEntryArea && residEntryArea(cand, [], Infinity) > 0.05) return null;
    return best;
  };
  // ── KULATÁ: RAMPA Z POVRCHU MĚŘENÁ CELÝM NOSEM (26. 9. 2026) ───────────
  // Kapsa bez nájezdu po kontuře se dřív buď zahodila, nebo navázala na
  // začátek mělčí vrstvy (`chainFromPrev`) — a ten u kulaté destičky leží
  // o `ap` dál vlevo na každé vrstvě, takže řetěz narazil na stěnu dřív,
  // než došel na dno (drážka úseku 2 dílu uživatele 26. 9. 2026: R 10,
  // vrstvy X 26,9 → 21,9 začínaly Z 153,6 / 151,1 / 148,6 a X 19,4 už se
  // nevešla). Polygon tam zanořuje z povrchu polotovaru napravo. Tady
  // totéž: rampa z povrchu (`stockEntryRamp` s `noseAware` — začíná tam,
  // kde je celá kružnice nosu nad zbytkem) na nejpravějším místě intervalu,
  // odkud to jde. Rampa smí vzít nejvýš jednu vrstvu a držák se musí vejít
  // podél celé rampy — jinak se vrací null a platí řetěz jako dřív.
  const noseEntryRamp = (X, ivq) => {
    if (!(noseLiftX > 0)) return null;
    const reach = 2 * noseLiftX + 5;
    for (let d = 0; d <= reach; d += 0.5) {
      const zE = ivq.zStart - d;
      if (zE <= ivq.zEnd + dzScan) break;
      const er = stockEntryRamp(X, zE, { noseAware: true });
      if (!er) continue;
      if ((er.surfX ?? er.x0) - X > step + 0.05) continue;
      const cand = { type: 'long', x: X, zStart: zE, zEnd: ivq.zEnd, ramp: { x0: er.x0, z0: er.z0 } };
      const len = Math.hypot(zE - er.z0, X - er.x0);
      const n = Math.max(1, Math.min(64, Math.ceil(len - 1e-9)));
      let bad = false;
      for (let k = 0; k <= n && !bad; k++) {
        const t = k / n, zi = er.z0 + (zE - er.z0) * t, xi = er.x0 + (X - er.x0) * t;
        const own = k > 0 ? [{ z1: er.z0, x1: er.x0, z2: zi, x2: xi }] : [];
        if (holderFitArea(zi, xi, 0, own) > 0.05) bad = true;
      }
      if (bad) continue;
      if (residEntryArea && residEntryArea(cand, [], Infinity) > 0.05) continue;
      return { zStart: zE, ramp: { x0: er.x0, z0: er.z0 } };
    }
    return null;
  };
  // ── VJEZD U STĚNY, KDE STATICKÁ OBÁLKA ZAKÁZALA ZAČÁTEK (24. 11. 2026) ──
  // Otevřené pokračování (kus nad kuželem za osazením) začíná na stěně a
  // statická obálka tam držák nepustí: silueta offsetu je nafouknutá o rádius
  // a přídavek a plochý spodek držáku hned za špičkou se o ni opře, kdykoli
  // stěna za špičkou stoupá. Dřív se proto zahodil CELÝ interval (part-13:
  // pravý kužel Z 306…482 neobrobený, 47 mm; validátor bez obálky kolizi
  // neviděl). Obálka teď hlídá jen TĚLO vrstvy — od prvního místa, kam ho
  // pustí (`zFree`). Vjezd mezi stěnou a tím místem rozhoduje PŘESNÝ model:
  // držák podél celé rampy proti skutečnému zbytku (`holderFitArea`,
  // `residEntryArea`) — podmínka (a) z komentáře u `nz === null` níž. Vjezd:
  // navázat na mělčí vrstvu (`chainFromPrev`), jinak rampa z povrchu nejvýš
  // o jednu vrstvu (pravidlo 3). Vrací { zStart, ramp, nz } nebo null.
  const rampFromSurface = (X, zE, ivq) => {
    const er = stockEntryRamp(X, zE);
    // Rampa celá nejvýš o jednu vrstvu — měří se od jejího ZAČÁTKU, ne od
    // povrchu (part-11: povrch X50,6, rampa z X51,259 → tříska 5,71 při ap 5).
    if (!er || Math.max(er.x0, er.surfX ?? er.x0) - X > step + 0.05) return null;
    const n = Math.max(1, Math.min(64, Math.ceil(Math.hypot(zE - er.z0, X - er.x0) - 1e-9)));
    for (let k = 0; k <= n; k++) {
      const t = k / n, zi = er.z0 + (zE - er.z0) * t, xi = er.x0 + (X - er.x0) * t;
      const own = k > 0 ? [{ z1: er.z0, x1: er.x0, z2: zi, x2: xi }] : [];
      if (holderFitArea(zi, xi, 0, own) > 0.05) return null;
    }
    const cand = { type: 'long', x: X, zStart: zE, zEnd: ivq.zEnd, ramp: { x0: er.x0, z0: er.z0 } };
    if (residEntryArea(cand, [], Infinity) > 0.05) return null;
    return { zStart: zE, ramp: { x0: er.x0, z0: er.z0 } };
  };
  const entryPastWall = (X, ivq) => {
    if (!residEntryArea) return null;   // bez přesného modelu platí obálka
    // Kus na téže hloubce už dobere čekající uzavírací rampa (roughLong.js,
    // `pendingRampCompletions`) — jinak by jel dvakrát, podruhé vzduchem
    // (part-11: P5 `G1 Z264.084` 7,5 mm).
    const zHiI = Math.max(ivq.zStart, ivq.zEnd), zLoI = Math.min(ivq.zStart, ivq.zEnd);
    if ((pendingRampCompletions || []).some((c) => X < c.resumeX - 1e-6 && X >= c.targetX - 0.05
        && [1, -1].some((s) => { const z = c.resumeZ + s * (c.resumeX - X) / effPlungeTanL; return z >= zLoI - 0.5 && z <= zHiI + 0.5; })))
      return null;
    const zLim = Math.max(ivq.zEnd + dzScan, ivq.zStart - PAST_WALL_REACH);
    let zFree = null, nzFree = null;
    for (let zE = ivq.zStart - 0.5; zE > zLim; zE -= 0.5) {
      nzFree = holderClampZEnd(X, zE, ivq.zEnd, {});
      if (nzFree !== null) { zFree = zE; break; }
    }
    if (zFree === null) return null;
    const ch = chainFromPrev(X, ivq);
    if (ch && ch.zStart >= zFree) return { ...ch, nz: nzFree };
    if (ch) { const nzc = holderClampZEnd(X, ch.zStart, ivq.zEnd, {}); if (nzc !== null) return { ...ch, nz: nzc }; }
    for (let zE = ivq.zStart; zE > zLim; zE -= 0.5) {
      const r = rampFromSurface(X, zE, ivq);
      if (!r) continue;
      const nz = zE >= zFree ? nzFree : holderClampZEnd(X, zE, ivq.zEnd, {});
      if (nz !== null) return { ...r, nz };
    }
    return null;
  };
  // Nájezd po kontuře se OŘEŽE na to, co neleží pod hloubkou průchodu.
  //
  // `traceOffsetPath` vrací větev kontury mezi dvěma Z — u kapsy/zápichu jich
  // ale na tomtéž Z leží víc a trasa může skočit na jinou. Na `part-9` z toho
  // vznikl nájezd, který od r 27,98 sjel PŘÍMO NA OSU (`G1 X0.000`) a hned
  // zpátky na r 32,14; validátor to hlásil jako pět kolizí držáku na Z 258,2.
  //
  // OŘEZÁVÁ SE, NEZAHAZUJE. Pravidlo „celý, nebo vůbec“ patří DOKONČOVÁNÍ
  // (rozhodnutí uživatele 11. 8. 2026, viz ops/finish.js) — tam by zkrácený
  // úsek nechal schod uprostřed hotové plochy. U hrubování takový důvod není:
  // co se nedojede tady, vezme jiná vrstva.
  //
  // Bere se POSLEDNÍ souvislý úsek trasy — nájezd musí končit v rohu, odkud
  // se rampuje. Prefix, který se propadl pod hloubku, se zahodí a nástroj
  // najede rychloposuvem rovnou na začátek toho zbytku.
  const clipLeadInToDepth = (segs, X) => {
    let k = segs.length;
    while (k > 0 && Math.min(segs[k - 1].x1, segs[k - 1].x2) >= X - 0.02) k--;
    const out = k === 0 ? segs : segs.slice(k);
    // ── NÁJEZD, KTERÝ SKONČÍ VÍC NEŽ `ap` NAD VRSTVOU, NENÍ NÁJEZD ───────
    // Nájezd po kontuře smí skončit VÝŠ než vrstva (kontura tam prostě je
    // výš) a zbytek dojede `emitDescendX`. Jenže ten zbytek je RADIÁLNÍ ŘEZ
    // a nikdo mu nehlídal hloubku: při R 1,3 z toho na dílu uživatele vyšlo
    // `N2070 G1 X32.045` — **6,822 mm kolmo** (3,18 mm do materiálu, tedy
    // nad `ap` 2,5) a k tomu tvrdá kolize. Celý ten nájezd navíc doslova
    // znovu projel dojezd jiného průchodu a 40 mm posuvu neubralo nic.
    //
    // Když se zbytek nevejde do JEDNÉ Hloubky (ap), nájezd se zahodí celý:
    // průchod se pak najede normálně (`safeRapidTo` s dotykem), tedy ŠIKMO
    // pod úhlem zanoření. Materiál, který by ten nájezd sebral, si vezme
    // jiná vrstva nebo dokončování — `ap` je podmínka, úběr kritérium není.
    if (out.length > 0) {
      const endX = out[out.length - 1].x2;
      if (Number.isFinite(endX) && endX - X > step + 0.05) return [];
    }
    return out;
  };

  // ── KDYŽ ZAČÁTEK INTERVALU POSUNUL DOJEZD, NÁJEZD KONČÍ DŘÍV ──────────
  // `iv.zStart` normálně leží tam, kde kontura klesá pod hloubku vrstvy —
  // nájezd po kontuře tedy dojede přesně na hloubku a odtud pokračuje tělo.
  // Když ale kus intervalu shora obrobil DOJEZD mělčího průchodu, posune
  // `openPass.js` začátek dolů (`q.zStart = coverLo`, značka
  // `leadOutCoveredTo`) — a to už je bod, kde je kontura POD vrstvou.
  // `traceOffsetPath(zGapHi, iv.zStart)` pak vede pod hloubku a
  // `clipLeadInToDepth` z něj nenechá NIC, takže se vrstva zahodila celá
  // jako „bez vjezdu“.
  //
  // Nález uživatele 8. 9. 2026 (kulatá R 5): vrstva r 32,045 v pásu
  // Z 45,5…19,8 nevzala nic a materiál po ní sebrala až r 29,545 —
  // JEDNOU TŘÍSKOU 5,00 mm, tedy 2× ap. Vrstva se proto nezahazuje: trasa
  // se zkrátí na poslední Z, kde kontura ještě na hloubce vrstvy je,
  // nástroj po ní sjede na hloubku a tělo pokračuje odtud dolů — přesně
  // týmž tvarem, jakým o vrstvu níž jede r 29,545.
  //
  // Jen pro takto POSUNUTÉ intervaly: jinde je prázdný nájezd skutečně
  // „není kudy“ a vrstva se má vynechat (§3.1 pravidel drah). Změřeno —
  // bez té podmínky se pravidlo chytlo i na `part-20-zleva-parting-taper`,
  // kde přidalo dva průchody a přišlo o 395,7 mm² úběru.
  //
  // A NIKDY U UPICHOVÁKU. `contourTouchZ` hledá bod, kde je na hloubce
  // vrstvy ŠPIČKA — jenže upichovák řeže celou spodní hranou šířky `b`,
  // takže jeho tělo v tu chvíli ještě leží ve stěně. Sken si kvůli tomu
  // odsouvá začátek intervalu o `partingBodyZ` (`clampPartingBody`
  // v `intervalScan.js`) a zkrácený nájezd by ten odsun obešel. Změřeno
  // 9. 9. 2026: na `part-20-zleva-parting-taper` obrys plátku zajel
  // 0,153 mm² do HOTOVÉHO dílu na X 40,545 Z 133,426 (práh 0,05,
  // `tests/cam-parting-body-gouge`). U upichováku tedy platí dál pravidlo
  // „prázdný nájezd = vynechat vrstvu“.
  // ── PRŮCHOD, KTERÝ NIC NOVÉHO NEUŘÍZNE, SE NEVYDÁ (23. 9. 2026) ─────────
  // „Kapsa po kontuře" se k intervalu dostává nájezdem po obrysu — i když
  // interval i celý nájezd leží v už vyříznutém. Nález uživatele (kulatá
  // R 10): vrstva X 39,566 svým dojezdem sjela po 45° až na X 37,347
  // Z −7,997 a nos tím vybral celý výběh Z −8 … −9; zbytek intervalu se
  // přesto vydal jako samostatný průchod a znovu objel plošinu Z 9,5 … −4,4.
  // Ptá se na CELOU dráhu (nájezd + tělo) a jen na průchody bez rampy:
  // rampa si bere materiál sama a její kotvu hlídají jiná pravidla.
  // Práh je týž jako u rychloposuvu po projeté dráze v emisi (0,01 mm²) —
  // tady jde o „nic", ne o „málo": na `part-8` bere nájezd kapsy 1,7 mm²
  // a na dílu uživatele X 37,066 1,6 mm², plochou se od sebe nedají odlišit.
  const cutsNothingNew = (pass) => {
    if (!pass.contourLeadIn || pass.ramp || typeof newCutArea !== 'function') return false;
    const body = { type: 'line', x1: pass.x, z1: pass.zStart, x2: pass.x, z2: pass.zEnd };
    return newCutArea(pass.contourLeadIn.concat([body])) <= 0.01;
  };
  // ── KAPSA TAKY DOJEDE SVŮJ SCHOD (klíč plátku `pocketLeadOutNoStep`) ────
  // Otevřený průchod, který narazí na stěnu, dojíždí „bez schodků" po obrysu
  // nahoru k předchozí vrstvě (`openPass.js`). Kapsový průchod to dosud
  // neuměl: skončil u stěny a odskočil, takže na boku údolí zůstaly schody
  // po celé výšce `ap`. Nález uživatele 23. 9. 2026 (kulatá R 10, levý bok
  // údolí Z 16…27): `G1 Z24.407` a `G1 Z27.203` bez dojezdu — *„špatně
  // dojíždění schodku, takže to nemám na konci dojeté"*. Tvar dojezdu je
  // týž jako u otevřeného průchodu: po offsetové dráze od konce těla po
  // `findLeadOutEndZ` (sousední hloubky), bez úvodního kousku pod vrstvou
  // a oříznutý na předchozí hloubku (`clipLeadOutToDepth`).
  const attachStepLeadOut = (pass) => {
    if (!pocketLeadOut || !iv.blocked || pass.contourLeadOut) return;
    // První hloubka oblasti (bez vrstvy nad sebou i bez 📐 X max): dojezd po strop
    // o ap výš — tam by ležela vrstva nad ní (ap 6 u9-DN: zbytek 3,25 mm na stěně údolí).
    const { nextX, findLeadOutEndZ } = pocketLeadOut, prevX = Number.isFinite(pocketLeadOut.prevX) ? pocketLeadOut.prevX : currentX + step;
    if (typeof findLeadOutEndZ !== 'function') return;
    const zOut = findLeadOutEndZ(pass.zEnd, prevX, nextX, traceFloorL);
    if (!Number.isFinite(zOut) || zOut >= pass.zEnd - 1e-6) return;
    const lo = holderTrimLeadOut(traceOffsetPath(pass.zEnd, zOut), true);
    // Úvodní kousek „pod vrstvou" se zahazuje jen KRÁTKÝ. Leží-li vrstva
    // o setiny pod rovným dnem (žebřík ap padl těsně pod offset dna), je
    // tím „kouskem" celé dno — a po jeho zahození emise spojila konec
    // vrstvy s dojezdem na stěně JEDNOU ŠIKMOU čarou přes celé dno. Nález
    // uživatele 26. 9. 2026 („✂ Po úsecích", úsek 2, R 10): vrstva X 19,230
    // nad dnem X 19,243 skončila na schodu Z 168,29 a `G1 X23.388 Z148.391`
    // jela 20 mm „do kuželu". Dlouhý úsek dna zůstane — vrstva po něm
    // dojede rovně ke stěně (je na offsetové čáře, pod ni nesjede).
    while (lo.length > 0 && lo[0].x2 <= currentX + 0.02
           && Math.hypot(lo[0].x2 - lo[0].x1, lo[0].z2 - lo[0].z1) < 1) lo.shift();
    clipLeadOutToDepth(lo, prevX);
    if (lo.length > 0) pass.contourLeadOut = lo;
  };
  const contourTouchZ = (zHi, zLo, X) => {
    if (typeof offsetXAt !== 'function' || !(zHi > zLo + 1e-9)) return null;
    const above = (z) => { const v = offsetXAt(z); return v !== null && v >= X - 0.02; };
    if (!above(zHi)) return null;          // kontura je pod hloubkou hned na startu
    const step = Math.max(dzScan, 0.05);
    let zAbove = zHi;
    for (let z = zHi - step; ; z -= step) {
      const zc = Math.max(z, zLo);
      if (above(zc)) { zAbove = zc; if (zc <= zLo + 1e-9) return null; continue; }
      let lo = zc, hi = zAbove;            // hi je nad hloubkou, lo pod ní
      for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (above(m)) hi = m; else lo = m; }
      return hi;
    }
  };
  /** Nájezd po kontuře; u intervalu posunutého dojezdem zkrácený na hloubku. */
  const traceLeadInTo = (zHi, iv2, X) => {
    const li = clipLeadInToDepth(holderTrimLeadIn(traceOffsetPath(zHi, iv2.zStart)), X);
    if (li.length > 0 || isParting || !Number.isFinite(iv2.leadOutCoveredTo)) return li;
    const zT = contourTouchZ(zHi, iv2.zStart, X);
    if (!Number.isFinite(zT) || zT <= iv2.zStart + 1e-6) return li;
    return clipLeadInToDepth(holderTrimLeadIn(traceOffsetPath(zHi, zT)), X);
  };
  /** Vjezd po stěně od podlahy mělčí vrstvy (pravidlo 10, bod 1), nebo null. */
  const wallEntryOpen = (X, ivq) => {
    // Podlahu dává jen OBYČEJNÁ vrstva: články řetězu ramp a odložené vjezdy
    // se vydávají až později (na konci úseku), sloupec pod nimi by tedy
    // v době vjezdu ještě stál.
    const above = (q) => q && q.type === 'long' && Number.isFinite(q.x)
      && Number.isFinite(q.zStart) && Number.isFinite(q.zEnd)
      && !q.__deferEntry && !q.entryRangeRamp && !q.rampCompletion
      && !q.pocketReposition && !q.emitChainFrom;
    const floors = [...new Set(passes.filter(q => above(q) && q.x > X + 0.05 && q.x <= X + step + 0.05)
      .map(q => q.x))].sort((a, b) => a - b);
    if (floors.length === 0) return null;
    return wallEntryLeadIn({
      li: traceLeadInTo(zGapHi, ivq, X), X, step, plungeTan: effPlungeTanL, floors,
      covers: (xTop, z) => passes.some(q => above(q) && Math.abs(q.x - xTop) < 1e-6
        && z >= Math.min(q.zStart, q.zEnd) - 0.05 && z <= Math.max(q.zStart, q.zEnd) + 0.05),
    });
  };
  // Končí-li vjezd po stěně na PŘÍMCE ZANOŘENÍ (stěnu strmější, než smí
  // spodní hrana, nahradila čára pod úhlem zanoření), pokračuje ta přímka pod
  // vrstvou až ven z polotovaru — stejný klín jako u ořízlé rampy dojezdu
  // v openPass.js. Dobere ho uzavírací rampa po skončení úseku (roughLong.js,
  // `pendingRampCompletions`). „Po úsecích" ho u hrbu úseku 2 mělo
  // (X 38,485), celý program ne.
  const queueWallRampOut = (li) => {
    if (!prms.noStepRoughing || !pendingRampCompletions || typeof findRampOutTarget !== 'function') return;
    const s = li[li.length - 1];
    if (!s || s.type !== 'line' || !(s.x1 > s.x2 + 0.05)) return;
    const dz = Math.abs(s.z2 - s.z1);
    if (!(dz > 1e-6) || (s.x1 - s.x2) / dz < effPlungeTanL * (1 - 1e-3)) return;
    const raw = findRampOutTarget(s.x1, s.z1);
    if (!raw || !(raw.x < currentX - 0.05)) return;
    pendingRampCompletions.push({ resumeX: currentX, resumeZ: s.z2, targetX: raw.x, targetZ: raw.z });
  };
if (!prms.plungeRoughing || plungeDisabled(prms)) return;   // 0° = bez zanořování (camMath.js)
// Když je úplně první interval blokovaný (idx===0, !firstOpen),
// neexistuje předchozí interval → horní hranice mezery = okraj
// polotovaru (sz.zMax). Bez fallbacku by intervals[-1] spadlo.
const zGapHi = idx > 0 ? intervals[idx - 1].zEnd : entryZ;
// Dobrat kapsu najednou: tuhle kapsu už vykopal dřívější blok →
// hlavní smyčka ji na hlubších hloubkách znovu nezpracovává.
if (iv.blocked && prms.pocketFinishAtOnce) {
  const midZ = (iv.zStart + iv.zEnd) / 2;
  if (pocketDoneRanges.some(r => midZ <= r.zHi + 0.1 && midZ >= r.zLo - 0.1)) return;
}
// Víc oddělených kapes za sebou na TÉŽE hloubce (idx>1): dobrání
// najednou pro tu DRUHOU (a další) je order-dependent kolize držáku —
// boss NAD ní ještě není doobrobený (na to dojde až hlavní smyčka
// hloubek, pokračující po tomhle bloku), takže se tam držák při
// zanoření do hloubky opře o materiál, který teprve zmizí. Ověřeno
// validátorem kolizí na reálném díle (holder-kolize přesně v místě
// dojezdu druhé kapsy). První (idx===1) kapsa dobrání najednou
// bezpečně snese (leží hned za právě dokončeným bossem). Zbytek
// (další kapsy) zůstává pro pozdější restrukturalizaci pořadí
// (dokončit celý boss/čelo, teprve pak kapsy) — POTLAČIT jen EMISI
// (passes.push níž), ne celý blok: pocketDoneRanges se MUSÍ
// zaregistrovat i tak (níž, beze změny), jinak by tuhle „nedobranou"
// kapsu hlavní smyčka na KAŽDÉ další (mělčí) hloubce zkoušela znovu
// — a kolidovala by tam taky (ověřeno: bez téhle poznámky se kolize
// jen přesunula o pár hloubek dál, misto aby zmizela).
let skipRiskyPocketEmit = iv.blocked && prms.pocketFinishAtOnce && idx > 1;
// Obálka držáku pro kapsový span (viz holderSpanClamp výš). Bez tohohle
// ořezu dělá zapnutá kapsová větev na range-chain fixtures 11 kolizí
// držáku / 500–670 mm² tam, kde bylo čisto.
if (iv.blocked) {
  const clamped = holderSpanClamp(currentX, iv);
  if (!clamped) {
    holderBlockedDepths.add(depthKey(currentX), iv);
    holderDroppedZones.push({ zHi: iv.zStart, zLo: iv.zEnd, x: currentX });
    return;
  }
  iv = clamped;
}
if (!iv.blocked) {
  // Poslední interval bez protistěny (konec polotovaru) — žádná
  // kapsa s druhou stěnou, takže žádná rampa. Jen se sleduje
  // kontura z konce předchozího průchodu na currentX.
  // Obálka držáku (Fáze 3a): tenhle interval je OTEVŘENÝ pokračující
  // řez (jednostranně, bez protistěny) — stejná situace jako hlavní
  // vjezd (idx===0), ale scanIntervals ho neořezává (komentář výše
  // „KAPSY obálka NEOŘEZÁVÁ" platí pro SPAN mezi dvěma stěnami u
  // kapes, ne pro jednostranně otevřené pokračování). Bez ořezu tu
  // rovný záběr může projet držákem mimo dosah tipu, typicky dlouhý
  // přejezd v ose Z hlouběji v odlitku (reálný nález: kolize držáku
  // u „kapsa po kontuře" mezi regiony, dosud nekryté).
  let zEndEff = iv.zEnd;
  let pastWall = null;   // vjezd za stěnou (`entryPastWall` výš)
  if (holderClampZEnd) {
    let nz = holderClampZEnd(currentX, iv.zStart, iv.zEnd, {});
    if (nz === null && !isParting) {
      pastWall = entryPastWall(currentX, iv);
      if (pastWall) nz = pastWall.nz;
    }
    // Celý interval zakázaný. POČÍTAT: tohle byl hlavní zdroj TICHÉHO
    // zahazování — na `part-13-zleva-flange` tudy zmizelo 17 průchodů
    // celé pravé strany (držák 20 mm radiálně by musel přes přírubu
    // Ø199,7) a v ⚠ panelu nebylo ani slovo, takže to vypadalo jako
    // chyba geometrie.
    // POZOR: „posunout vjezd dál do úseku, kde už držák místo má" se
    // 10. 8. 2026 zkoušelo TŘEMI způsoby; nejlépe vypadající varianta
    // (nechat interval propadnout do KAPSOVÉ větve) dělá na dílu
    // uživatele 0 → 10 kolizí držáku / 1034 mm² — měřeno
    // `validateToolpath` se SPRÁVNÝM příznakem `backside`. Kapsová větev
    // totiž předpokládá kapsu mezi DVĚMA stěnami. NEZKOUŠET znovu bez
    // toho, že (a) vjezd i celá jeho rampa se prověří tou samou
    // Minkowského obálkou, kterou počítá validátor, a (b) kapsová větev
    // umí jednostranně otevřený interval.
    // 24. 11. 2026: `entryPastWall` výš splňuje (a) a zůstává v TÉHLE větvi
    // (b odpadá): vjezd + rampu měří přesný model, tělo dál statická obálka.
    // part-13 i 29 fixtures: validátor beze změny (0 nových kolizí).
    if (nz === null) {
      holderBlockedDepths.add(depthKey(currentX), iv);
      holderDroppedZones.push({ zHi: iv.zStart, zLo: iv.zEnd, x: currentX });
      return;
    }
    if (nz > iv.zEnd + 1e-9) zEndEff = nz;
  }
  if ((pastWall ? pastWall.zStart : iv.zStart) - zEndEff < dzScan) {
    // obálka ho zkrátila až pod řezný krok
    if (zEndEff > iv.zEnd + 1e-9) holderBlockedDepths.add(depthKey(currentX), iv);
    holderDroppedZones.push({ zHi: iv.zStart, zLo: iv.zEnd, x: currentX });
    return;
  }
  const holderClampedOpen = zEndEff > iv.zEnd + 1e-9;
  const passOpen = { type: 'long', x: currentX, zStart: iv.zStart, zEnd: zEndEff, blocked: iv.blocked };
  if (holderClampedOpen) passOpen.holderClamped = true;
  const erOpen = stockEntryRamp(currentX, iv.zStart);
  // Rampa z povrchu nesmí vzít víc než jednu vrstvu (pravidlo 3) — když
  // mělčí vrstvy tady nejely, kapsa se vynechá (part-17: 7,8 mm při ap 3).
  const openTooDeep = erOpen && (erOpen.surfX ?? erOpen.x0) - currentX > step + 0.05;
  // Pravidlo 10: napřed PO STĚNĚ od mělčí vrstvy, rampa až když to nejde
  // (ops/long/wallEntry.js — za hrbem stěna klesá mírněji než rampa a mezi
  // nimi zůstával klín).
  const wallOpen = erOpen && !isParting && !pastWall ? wallEntryOpen(currentX, iv) : null;
  let chainOpen = pastWall || (openTooDeep && !wallOpen ? chainFromPrev(currentX, iv) : null);
  if (openTooDeep && !chainOpen && !wallOpen) { cnt.noEntrySkips++; cnt.skipZones?.push({ kind: 'noEntry', zLo: iv.zStart, zHi: iv.zEnd, x: currentX }); return; }
  if (wallOpen) {
    passOpen.contourLeadIn = wallOpen;
    passOpen.wallEntry = true;
    queueWallRampOut(wallOpen);
  } else if (chainOpen) {
    passOpen.zStart = chainOpen.zStart;
    passOpen.ramp = chainOpen.ramp;
  } else if (erOpen) {
    // Vstup leží v kůře odlitku → rampa od tečkované hranice
    // (sledování kontury by vedlo kůrou — vynechá se).
    passOpen.ramp = erOpen;
  } else if (!partingNoDress) {
    const liOpen = traceLeadInTo(zGapHi, iv, currentX);
    linkToPrev(liOpen);   // bez zbytečného odskoku+návratu (všechny tvary)
    // PRÁZDNÝ NÁJEZD NENÍ NÁJEZD — podrobně u `passFlat` níž.
    // Upichovák se zanořuje KOLMO (jeho normální vjezd, pravidlo 6) — když
    // nájezd po kontuře vyjde prázdný (hrb jen o setiny nad vrstvou), vjede
    // na začátek kusu shora, místo aby se kus zahodil. Bez toho zůstal bok
    // za hrbem neobrobený a dobírání dna do něj vjelo držákem
    // (part-20-zleva-parting-taper, 24. 9. 2026: 4 kolize, 12,5 mm²).
    if (liOpen.length === 0 && !isParting) {
      chainOpen = chainFromPrev(currentX, iv);
      if (!chainOpen) { cnt.noEntrySkips++; cnt.skipZones?.push({ kind: 'noEntry', zLo: iv.zStart, zHi: iv.zEnd, x: currentX }); return; }
      passOpen.zStart = chainOpen.zStart;
      passOpen.ramp = chainOpen.ramp;
    }
    if (liOpen.length > 0) passOpen.contourLeadIn = liOpen;
  }
  // TUHLE PŘÍMKU ZANOŘENÍ UŽ NIKDO SJÍŽDĚT NEMUSÍ. Otevřené pokračování
  // s rampou sjíždí TÝŽ klín jako dokončení ořízlé rampy
  // (`pendingRampCompletions` v roughLong.js) — roh strmé stěny je pro obě
  // týž bod. Zapsané kapsy to hlásily odjakživa (`notePlungeRun` níž), tahle
  // větev ne, takže se týž řez vydal DVAKRÁT: „Průchod 8" (rampa do údolí)
  // a hned za ním „Průchod 9" se stejným cílem (nález uživatele 1. 9. 2026).
  if (passOpen.ramp) notePlungeRun(passOpen.ramp.x0, passOpen.ramp.z0, passOpen.ramp.x0, passOpen.x);
  // Pravidlo 2: nájezd po stěně / po kontuře musí projít DRŽÁKEM proti zbytku
  // se znalostí pořadí (jako kapsové zákroky výš). Karusel Od středu 11. 11. 2026:
  // sjezd k rohu S13 (X842) po mezní čáře, držák zavadil o klín pod rampami
  // nad plochou S12–S13 (4 × 5,5 mm²). Nevejde-li se, průchod se nevydá.
  if (passOpen.contourLeadIn && residEntryArea
      && residEntryArea(passOpen, passOpen.contourLeadIn, RESIDUAL_FIT_TOL) > RESIDUAL_FIT_TOL) {
    holderBlockedDepths.add(depthKey(currentX), iv);
    cnt.leadInHolderSkips = (cnt.leadInHolderSkips || 0) + 1;
    return;
  }
  if (cutsNothingNew(passOpen)) return;
  attachStepLeadOut(passOpen);
  passes.push(passOpen);
  if (holderClampZEnd && holderClampZEnd.noteMainEnd) {
    holderClampZEnd.noteMainEnd(currentX, currentX + step, zEndEff, passOpen.zStart ?? iv.zStart, !!holderClampedOpen);
  }
  return;
}
// Upichovák: svislý zápich — roh = pravý okraj kapsy − (w−2r), druhý
// rádius plátku lícuje pravou stěnu. Užší kapsa než plátek se přeskočí.
let corner;
if (isParting) {
  const cz = iv.zStart - w2RL;
  if (cz <= iv.zEnd + 0.05) { cnt.partingNarrowPockets++; return; }
  corner = { x: Math.min(maxStockX, currentX + step), z: cz };
} else if (idx === 0 && gapAtSectionEdge) {
  // MEZERA ZAČÍNÁ NA HRANICI ÚSEKU (pravidlo 1), ne za bossem. Vpravo od
  // ní stojí jen nedosažitelný materiál pod čarou zanoření — žádný roh,
  // od kterého by se dalo rampovat. `findPlungeCorner` by za roh vzal
  // patu té čáry a rampa by jela po ní, nedojela a zbytek by se táhl po
  // kontuře (nález uživatele 24. 9. 2026: X 14,6, kapsa Z 76…86, rampa
  // z Z 107,2, pak sjezd 71° a posuv vzduchem až na Z −8). Vjezd patří
  // rampě z POVRCHU polotovaru nad kapsou (větev bez rohu níž).
  corner = null;
} else {
  corner = findPlungeCorner(zGapHi, iv.zStart);
}
// Tenhle roh (strmá stěna) už jednou sešel rampou dolů dojezd „bez
// schodků" otevřeného vjezdu na MĚLČÍ hloubce (viz rampedOutCorners
// výš) — kapsa za bossem by ho sledováním kontury (leadIn) i rampou
// jen zopakovala, doslovně stejný úsek G-kódu podruhé (reálný nález
// na díle uživatele). Emisi potlačit stejně jako u druhé+ kapsy
// (skipRiskyPocketEmit) — pocketDoneRanges se zaregistruje dál beze
// změny, aby to hlubší hloubky nezkoušely znovu.
if (!isParting && corner && cornerAlreadyRampedOut(corner.x, corner.z, currentX)) skipRiskyPocketEmit = true;
if (!corner) {
  // Sklon kontury nikdy nedosáhne úhlu zanoření — celá mezera se
  // projede po kontuře na currentX, žádná rampa.
  const passFlat = { type: 'long', x: currentX, zStart: iv.zStart, zEnd: iv.zEnd, blocked: iv.blocked };
  const erFlat = stockEntryRamp(currentX, iv.zStart);
  // Rampa z povrchu nesmí vzít víc než jednu vrstvu (pravidlo 3) — když
  // mělčí vrstvy tady nejely, kapsa se vynechá (part-17: 7,8 mm při ap 3).
  const flatTooDeep = erFlat && (erFlat.surfX ?? erFlat.x0) - currentX > step + 0.05;
  let chainFlat = flatTooDeep ? chainFromPrev(currentX, iv) : null;
  if (flatTooDeep && !chainFlat) { cnt.noEntrySkips++; cnt.skipZones?.push({ kind: 'noEntry', zLo: iv.zStart, zHi: iv.zEnd, x: currentX }); return; }
  if (chainFlat) {
    passFlat.zStart = chainFlat.zStart;
    passFlat.ramp = chainFlat.ramp;
  } else if (erFlat) {
    // Vstup leží v kůře odlitku → rampa od tečkované hranice.
    passFlat.ramp = erFlat;
  } else if (!partingNoDress) {
    const liFlat = traceLeadInTo(zGapHi, iv, currentX);
    // ── ZAČÁTEK NÁJEZDU ZASYPANÝ MATERIÁLEM (klíč plátku `leadInStartNoPlunge`)
    // Nájezd po kontuře začíná tam, kam se musí DOJET. Leží-li jeho začátek
    // pod mezí zanoření (pod řetězem ramp mělčích vrstev), stojí nad ním klín
    // materiálu a sjezd k němu je kolmý zápich (pravidlo 6). Nález uživatele
    // 28. 9. 2026 (kulatá R 10, zleva, úsek 2): `G0 Z168.293 / G1 X19.243`
    // — 3,35 mm kolmo pod řetězem ramp X 25,595 → 20,595. Když se do vrstvy
    // dá vjet jinak (řetěz z konce rampy mělčí vrstvy nebo rampa z povrchu —
    // větev „prázdný nájezd" níž), nájezd se zahodí; klín pod mezí zůstane,
    // jako všude jinde pod čarou zanoření.
    if (liFlat.length > 0 && insKeys.leadInStartNoPlunge && typeof newCutArea === 'function') {
      const s0 = liFlat[0];
      const drop = { type: 'line', x1: s0.x1 + step, z1: s0.z1, x2: s0.x1, z2: s0.z1 };
      if (newCutArea([drop]) > 0.05 && (chainFromPrev(currentX, iv) || noseEntryRamp(currentX, iv)))
        liFlat.length = 0;
    }
    linkToPrev(liFlat);   // bez zbytečného odskoku+návratu (všechny tvary)
    // ── PRÁZDNÝ NÁJEZD NENÍ NÁJEZD ────────────────────────────────────────
    // `traceOffsetPath` (nebo ořez držákem) může vrátit PRÁZDNÉ pole. Dosud
    // se přiřadilo stejně — a `[]` je v JS pravdivé, takže průchod dál
    // vypadal jako „kapsa po kontuře": emise vzala větev s nájezdem, ta
    // nenašla žádný segment, spadla na `{ x: pass.x, z: pass.zStart }`
    // a sjela na hloubku RADIÁLNĚ. Vznikl tak průchod bez rampy i bez
    // nájezdu — přesně to, co je u plátku s úhlem < 90° zakázané.
    //
    // Nález uživatele 1. 9. 2026 (podélně zleva): `N2020 G1 X31.545 F0.25`
    // (6,4 mm radiálně, aby se uříznul pás 1,45 mm) a `N3010 G1 X19.545
    // F0.25` (4,2 mm radiálně na pás 0,66 mm) — *„ty dráhy tu vůbec nemají
    // co dělat, jsou to chyby"*. Obě navíc odskokem zajížděly pod konturu,
    // dokud to nezachytil `retractHitsContour` (ops/roughEmit.js).
    //
    // Vrstva se proto vynechá — táž volba jako u vjezdu bez rampy
    // (docs/cam-pravidla-drah.md §3.1) — a nahlásí se.
    if (liFlat.length === 0) {
      // Kulatá: rampa z povrchu (`noseEntryRamp` výš) i navázání na mělčí
      // vrstvu — platí ten vjezd, který začne víc vpravo (vezme víc vrstvy).
      const viaNose = noseEntryRamp(currentX, iv), viaChain = chainFromPrev(currentX, iv);
      chainFlat = (viaNose && (!viaChain || viaNose.zStart > viaChain.zStart)) ? viaNose : viaChain;
      if (!chainFlat) { cnt.noEntrySkips++; cnt.skipZones?.push({ kind: 'noEntry', zLo: iv.zStart, zHi: iv.zEnd, x: currentX }); return; }
      passFlat.zStart = chainFlat.zStart;
      passFlat.ramp = chainFlat.ramp;
      // Začátek rampy je nad zbytkem celou kružnicí nosu (rampa z povrchu),
      // nebo je to začátek mělčí vrstvy, kudy nos už projel — emise k němu
      // smí sjet rychloposuvem až na odstup nad plánovacím zbytkem.
      if (noseLiftX > 0) passFlat.rampEntryClear = true;
    } else passFlat.contourLeadIn = liFlat;
  }
  // Táž evidence jako u `passOpen` výš — přímka je sjetá, ať ji sjel
  // kterýkoli z těch dvou vjezdů.
  if (passFlat.ramp) notePlungeRun(passFlat.ramp.x0, passFlat.ramp.z0, passFlat.ramp.x0, passFlat.x);
  if (cutsNothingNew(passFlat)) return;
  attachStepLeadOut(passFlat);
  passes.push(passFlat);
  return;
}
// Sledování kontury (G1/G2/G3) z (currentX, zGapHi) do "rohu"
// (corner) a odtud rampa pod úhlem zanoření na currentX. Pokud se
// rampa do plné cílové hloubky nevejde do dostupné šířky kapsy,
// sjede aspoň tak hluboko, jak to jde (částečně), a zbytek
// dorampuje až příští hloubka (nebo, s pocketFinishAtOnce, hned v
// dalším kroku bursteu níže).
// withLeadIn: false vynechá sledování kontury od gapHi (kus stěny
// PŘED kapsou, např. kužel) — používá se pro druhý a další zákrok
// bursteu (dobrat kapsu najednou), kde tahle stěna je už hotová z
// prvního zákroku a opakovat ji znovu by bylo zbytečné jezdění po
// už obrobeném povrchu. withLeadOut: false vynechá sledování druhé
// stěny kapsy ven (findPocketExitZ) — dráha tak zůstane omezená
// jen na samotnou kapsu, místo aby zajížděla za ni do navazujícího
// úseku kontury.
const buildPocketPass = (X, gapHi, ivLocal, cornerLocal, withLeadIn, withLeadOut) => {
  const leadIn0 = withLeadIn
    ? clipLeadInToDepth(holderTrimLeadIn(traceOffsetPath(gapHi, cornerLocal.z)), X) : [];
  // ZAČÁTEK NÁJEZDU V MATERIÁLU (12. 12. 2026, pravidlo 6). Nájezd po kontuře
  // navazuje na konec předchozího intervalu téže hloubky. Když ten interval
  // průchod nevydal (vynechaný vjezd), nad začátkem nájezdu stojí materiál
  // a sjezd k němu je kolmý zápich — odlitek uživatele, úsek 5 nožem PCLNR:
  // `G1 X27.566` na Z69,714, 17 mm². Kapsa pak vjede rampou z povrchu přes
  // roh (stockEntryRamp níž), nájezd se zahodí.
  const leadInBuried = leadIn0.length > 0 && typeof buriedCutArea === 'function'
    && buriedCutArea([{ type: 'line', x1: leadIn0[0].x1 + step, z1: leadIn0[0].z1, x2: leadIn0[0].x1, z2: leadIn0[0].z1 }]) > 0.05
    && !!stockEntryRamp(cornerLocal.x, cornerLocal.z);
  const leadIn = leadInBuried ? [] : leadIn0;
  const dzRampFull = (cornerLocal.x - X) / effPlungeTanL;
  const availWidth = cornerLocal.z - ivLocal.zEnd;
  const dzRamp = Math.min(dzRampFull, availWidth);
  const xReached = cornerLocal.x - dzRamp * effPlungeTanL;
  if (xReached > X + 0.001) cnt.plungeShallowed++;
  // Rampa nesmí přejet hranici kapsy na dosažené hloubce: u KONKÁVNÍ
  // stěny (údolí), která se pod rohem pokládá pod úhel zanoření, by
  // sdílená přímka rampy podjela offset a dno by řezalo skrz stěnu.
  //
  // KOLIK se přímka pod plným úhlem zanoření smí dostat pod offsetovou
  // (hrubovací) čáru: offset = hotovní kontura + PŘÍDAVEK, takže mělké
  // zajetí do přídavku dílu NEUBLÍŽÍ — zůstane tam jen o něco tenčí
  // slupka pro dokončování. Práh je proto POLOVINA přídavku (na hotovní
  // konturu se tím nedá dojet), ne pevných 0,05 mm.
  // PROČ: leží-li stěna údolí sama TĚSNĚ pod úhlem zanoření (na dílu
  // uživatele 14,6° proti nastaveným 15°), zajede přímka pod offset
  // o ~0,12 mm — s pevnou tolerancí se rampa zploštila na začátek vrstvy
  // a jela 13,6° místo 15°. S nulovým přídavkem vyjde práh 0,05 → jako
  // dřív.
  const rampDipTol = Math.max(0.05, 0.5 * Math.min(
    parseFloat(prms.allowanceX) || 0, parseFloat(prms.allowanceZ) || 0));
  // Max zajetí tětivy (roh → dosažená hloubka) pod offset.
  const rampDip = (zCand) => {
    let worst = 0;
    for (let t = 0.1; t < 0.999; t += 0.09) {
      const z = cornerLocal.z + (zCand - cornerLocal.z) * t;
      const xl = cornerLocal.x + (xReached - cornerLocal.x) * t;
      const off = offsetXAt(z);
      if (off !== null && off - xl > worst) worst = off - xl;
    }
    return worst;
  };
  let zS = cornerLocal.z - dzRamp;
  // Zploštit (protáhnout na začátek vrstvy) JEN když plný úhel opravdu
  // zajede do přídavku hlouběji, než je bezpečné.
  if (zS > ivLocal.zStart + 1e-6 && rampDip(zS) > rampDipTol) zS = ivLocal.zStart;
  // Tětiva rampy (roh → začátek dna) proti offsetu: když i tak někde
  // podjede (konvexní vyboulení stěny), rampa se nahradí sledováním
  // kontury po stěně dolů — přesné, bez zajetí.
  const rampPierces = rampDip(zS) > rampDipTol;
  const pocketPass = {
    type: 'long', x: xReached,
    zStart: zS, zEnd: ivLocal.zEnd, blocked: ivLocal.blocked,
  };
  let leadInFinal = leadIn;
  if (rampPierces) {
    const wallTrace = traceOffsetPath(cornerLocal.z, zS);
    leadInFinal = holderTrimLeadIn(leadIn.concat(wallTrace));
    if (leadInFinal.length === 0) {
      // Sledování stěny padlo celé za ořez (držák/kůra) → vstup by
      // zůstal holý kolmý sjezd. Vstup v kůře odlitku dostane rampu
      // od tečkované hranice polotovaru (táž přímka zanoření).
      const erP = stockEntryRamp(X, zS);
      if (erP) pocketPass.ramp = erP;
    }
  } else {
    // Vjezd rampou od hranice polotovaru (odlitek): roh kotví na
    // kontuře POD kůrou — kotva se zvedne po TÉŽE rampové přímce nad
    // polotovar + vůli X, takže posuv začíná na tečkované hranici a
    // kůra se řeže pod úhlem zanoření (ne kolmým vjezdem).
    // stockEntryRamp zvedání zastaví i na HOTOVNÍ KONTUŘE: u kapsy za
    // bossem vede přímka zanoření od rohu k povrchu skrz ten boss
    // (reálný nález: zajezd 15,3 mm pod konturu). Nejde-li to, kotva
    // zůstane v rohu a hloubku dobere až řetěz vrstev.
    const anchorUp = stockEntryRamp(cornerLocal.x, cornerLocal.z);
    pocketPass.ramp = anchorUp || { x0: cornerLocal.x, z0: cornerLocal.z };
  }
  // Jeden průchod nesmí sebrat víc než Hloubka (ap). Kotva zvednutá až
  // na kůru polotovaru leží u kapsy za bossem klidně 2× ap nad dosaženou
  // hloubkou (roh kotví hluboko pod povrchem) — rampa by pak jedním
  // záběrem projela celý ten rozdíl (naměřeno 9,8 mm při ap 5 na
  // range-chain-insert-shadow). Kotva se proto po TÉŽE rampové přímce
  // spustí zpátky na ap nad dno průchodu; materiál nad ní vzala mělčí
  // vrstva (hloubková smyčka jde odshora dolů) nebo ho vezme další krok
  // řetězu. Hlídá tests/cam-leadout-step.test.js.
  if (pocketPass.ramp && pocketPass.ramp.x0 > pocketPass.x + step + 1e-6) {
    const dx = pocketPass.ramp.x0 - (pocketPass.x + step);
    pocketPass.ramp = { x0: pocketPass.x + step, z0: pocketPass.ramp.z0 - dx / effPlungeTanL };
  }
  // Kapsový roh se zanořoval BEZ hlídání držáku — `holderFitsAt` se ptaly
  // jen kotvy řetězu (holderEntryCapZ / holderEntryReachZ). Rampa proto
  // sjela na hloubku, vedle které stojí materiál vyšší, než kam sahá
  // spodní hrana držáku. Naměřeno na dílu uživatele: zanoření na
  // Z 41,218 → X 25,545 dalo 9,3 mm² vnoření. Ptát se musí na CÍL rampy,
  // ne na roh — mezi nimi je právě ta vrstva, kvůli které se to stane.
  // BEZ bezpečnostní vůle (gap 0): tohle není výběr z více kotev, ale
  // TVRDÉ zamítnutí, které kapsu zahodí celou. Vůle 2 mm (přání
  // uživatele „ať je držák tak 2 mm od té čáry") je preference pro
  // volbu vjezdu — jako důvod k zahození materiálu je moc přísná:
  // na part-13-zleva-flange padly na 0,63 mm průniku (méně než ta vůle)
  // dva zákroky a s nimi 29 % úběru, přitom přesný polygonový model
  // (HolderGouge) tam nehlásí ANI mm² vnoření.
  // Kritérium je PLOCHA, ne hloubka. Sken po DZ_CAP umí vyrobit tenký
  // proužek hned za koncem destičky (spodní hrana držáku tam ještě
  // nestihla vystoupat) — na part-13-zleva-flange 0,63 mm hluboký, ale
  // tak úzký, že přesný polygonový model (HolderGouge) v něm nenajde
  // ANI mm². Zahodit kvůli němu kapsu stálo 29 % úběru. Práh 0,5 mm² je
  // týž, jaký používá validátor i `rapidHitsStock`/`holderHitsStock`.
  // Bez bezpečnostní vůle (gap 0): tohle není výběr z více kotev, ale
  // tvrdé zamítnutí, které kapsu zahodí celou.
  {
    const _a = holderFitArea(pocketPass.zStart, pocketPass.x, 0, ownCutOf(pocketPass, leadInFinal));
    if (_a > HOLDER_FIT_TOL) pocketPass.holderUnsafe = true;
    // ORDER-AWARE (příznak): TÝŽ dotaz, ale polygonově proti ZBYTKU
    // a podél CELÉHO vjezdu, ne jen v cíli rampy. Sken výš čte výškové
    // pole, které neumí tunel — a přesně tudy dnes prochází zbylá
    // vada na `part-8` (#23, `pocketEntry`, r 17,65, rampa na Z 184,5):
    // sken ji pustí, polygonový zbytek v ní najde 30,1 mm² vnoření
    // držáku. Práh je `RESIDUAL_FIT_TOL` (0,5 mm²) jako u validátoru —
    // `HOLDER_FIT_TOL` (2,0) je kompenzace hrubosti TOHO skenu, ne
    // vlastnost jevu.
    if (!pocketPass.holderUnsafe
        && residEntryArea(pocketPass, leadInFinal, RESIDUAL_FIT_TOL) > RESIDUAL_FIT_TOL) {
      pocketPass.holderUnsafe = true;
    }
  }
  if (leadInFinal.length > 0) pocketPass.contourLeadIn = leadInFinal;
  if (withLeadOut && prms.noStepRoughing && !ivLocal.holderClamped) {
    // Bez schodků: po dně kapsy se dál sleduje kontura (G1/G2/G3)
    // až na hloubku dalšího průchodu (nebo až na konec kontury)
    // místo okamžitého odskoku — druhá stěna kapsy se obrobí přímo.
    // (holderClamped: konec zkrácen obálkou držáku — pokračovat po
    // stěně by znamenalo vjet držákem do materiálu.)
    const zExitOut = findPocketExitZ(ivLocal.zEnd, X, traceFloorL);
    const leadOut = holderTrimLeadOut(traceOffsetPath(ivLocal.zEnd, zExitOut), true);
    if (leadOut.length > 0) pocketPass.contourLeadOut = leadOut;
  }
  return { pocketPass, leadIn };
};
if (!prms.pocketFinishAtOnce) {
  const { pocketPass, leadIn } = buildPocketPass(currentX, zGapHi, iv, corner, !partingNoDress, true);
  // Nulový progres proti dřívější vrstvě u TÉHOŽ rohu → duplicitní
  // zákrok po stejné rampě, nic neodebere — vynech.
  if (pocketPass.holderUnsafe) {
    holderBlockedDepths.add(depthKey(currentX), iv);
    holderDroppedZones.push({ zHi: iv.zStart, zLo: iv.zEnd, x: currentX });
    return;
  }
  const pbKey = `${corner.x.toFixed(1)},${corner.z.toFixed(1)}`;
  const pbBest = pocketBestX.get(pbKey);
  if (pbBest !== undefined && pocketPass.x >= pbBest - 0.05) return;
  pocketBestX.set(pbKey, pocketPass.x);
  linkToPrev(leadIn);   // navázání nezávisí na „bez schodků"
  passes.push(pocketPass);
  if (pocketPass.ramp) notePlungeRun(corner.x, corner.z, pocketPass.ramp.x0, pocketPass.x);
  return;
}

// ── Dobrat kapsu najednou ──
// Kapsa se vykope CELÁ hned, ve dvou fázích:
//   1) Rampované zanořovací zákroky (odběr bulku) — krok po kroku
//      ap. První zákrok najede po kontuře (leadIn, navázaný na
//      předchozí otevřený řez). Další zákroky se jen ODSKOČÍ a
//      PŘEJEDOU V KAPSE na pozici dalšího zanoření (žádný výjezd nad
//      polotovar) a zarampují hlouběji. Každý zákrok = rampa + dno,
//      bez sledování kontury kolem (to dělá až fáze 2).
//   2) Dokončovací průchod po kontuře — objede schodky obou stěn a
//      dojede až NA DNO (sleduje offset, takže dosáhne i tam, kam se
//      rampa pod úhlem zanoření kvůli šířce nedostala) a vyjede ven
//      druhou stěnou (G2/G3 → úsečka).
// Celá Z-zóna kapsy se zapíše do pocketDoneRanges — hlavní smyčka ji
// na dalších hloubkách X přeskočí (a otevřené řezy do ní nezajedou).

// Dno kapsy = minimum offsetu uvnitř Z-rozsahu kapsy.
let pocketBottomX = Infinity, pocketBottomZ = (iv.zStart + iv.zEnd) / 2;
for (let z = zGapHi; z >= iv.zEnd - 0.3; z -= 0.1) {
  const ox = offsetXAt(z);
  if (ox !== null && ox < pocketBottomX) { pocketBottomX = ox; pocketBottomZ = z; }
}

// ── RAMPA PO KONKÁVNÍ STĚNĚ JEDE PO OFFSETU (klíč plátku `pocketRampAlongWall`)
// Další krok řetězu rampuje z konce minulé rampy na hloubku rovnou TĚTIVOU.
// Je-li stěna mezi nimi vydutá (oblouk kapsy), leží offset POD tětivou a mezi
// nimi zůstane srpek; dobrání kapsy ho pak bralo tak, že jelo tentýž kus
// stěny ještě jednou. Nález uživatele 28. 9. 2026 (kulatá R 10, kruhové
// vybrání R 24,5): `N1340 G1 X31.618 Z28.047 ; Rampa 38.7°` nad obloukem,
// pod ní `N1550 G3 X29.727 Z35.100` znovu po téže stěně — *„když je tam
// oblouk … projíždí to tam nějak nadvakrát"*.
// Rampa proto pojede PO OFFSETU (G1/G3), když (a) kotva leží na stěně,
// (b) stěna jde od kotvy monotónně dolů a nikde není strmější než úhel
// zanoření, (c) nikde nevyleze nad tětivu (tam je bezpečná tětiva) a
// (d) srpek je znatelný (> 0,05 mm) — jinak se nic nemění.
const rampAlongWall = (pass) => {
  const r = pass.ramp;
  if (!r || !Number.isFinite(r.x0) || !Number.isFinite(r.z0) || typeof offsetXAt !== 'function') return null;
  const dz = r.z0 - pass.zStart, dx = r.x0 - pass.x;
  if (!(dz > 0.05 && dx > 0.05)) return null;
  const w0 = offsetXAt(r.z0);
  if (w0 === null || Math.abs(w0 - r.x0) > 0.05) return null;
  const wall = traceOffsetPath(r.z0, pass.zStart);
  if (!Array.isArray(wall) || wall.length === 0) return null;
  const a = wall[0], b = wall[wall.length - 1];
  if (Math.hypot(a.x1 - r.x0, a.z1 - r.z0) > 0.05 || Math.hypot(b.x2 - pass.x, b.z2 - pass.zStart) > 0.05) return null;
  let sag = 0, prev = null;
  for (const s of wall) {
    const n = Math.max(2, Math.ceil(Math.hypot(s.x2 - s.x1, s.z2 - s.z1) / 0.1 - 1e-9));
    for (let k = 0; k <= n; k++) {
      const q = segAt(s, k / n);
      const xc = r.x0 - dx * (r.z0 - q.z) / dz;
      if (q.x > xc + 0.02) return null;
      sag = Math.max(sag, xc - q.x);
      if (prev) {
        const ddz = prev.z - q.z, ddx = prev.x - q.x;
        if (ddz < -1e-6 || ddx < -0.02) return null;
        if (ddx > effPlungeTanL * ddz * 1.001 + 1e-4) return null;
      }
      prev = q;
    }
  }
  return sag > 0.05 ? wall : null;
};

// Fáze 1 — rampované zanořovací zákroky.
let localX = currentX, curGapHi = zGapHi, curIv = iv, curCorner = corner;
let firstPlunge = true, bestX = Infinity, safety = 0;
let prevRampEnd = null;   // konec rampy předchozího zákroku (na sdílené přímce rampy)
const CORNER_TOL = 1.5;
while (safety++ < 500) {
  // withLeadOut: dřív `false` — dojezd měla obstarat až fáze 2. Jenže ta
  // jede JEDINOU trasou po nejhlubší stěně, takže konce jednotlivých
  // kroků (druhá stěna kapsy, každý o ap jinde) zůstávaly nedojeté a
  // mezi nimi stály schodky (reálný nález na díle uživatele: `N420
  // G1 Z262.425` a další konce bez dojezdu). Se zapnutým „Hrub. bez
  // schodků" proto každý krok dojede svůj schod po kontuře sám —
  // stejně jako to dělá otevřený průchod.
  const { pocketPass, leadIn } = buildPocketPass(localX, curGapHi, curIv, curCorner, firstPlunge && !partingNoDress, true);
  // Monotonní progres: u zakřivené (zužující se) stěny dává rampa na
  // hlubší cíl s posunutým rohem někdy MĚLČÍ dosah — takový zákrok
  // zahoď a ukonči bulk, zbytek dna dořeže fáze 2 (sledování kontury).
  if (!firstPlunge && pocketPass.x >= bestX - 0.05) break;
  // Držák se do téhle hloubky nevejde — hlubší zákroky by na tom byly
  // hůř, takže bulk končí tady (stejné vyústění jako holderSpanClamp).
  if (pocketPass.holderUnsafe) {
    holderBlockedDepths.add(depthKey(localX), iv);
    holderDroppedZones.push({ zHi: curIv.zStart, zLo: curIv.zEnd, x: localX });
    break;
  }
  // PRVNÍ ZÁKROK POD MOSTEM, KTERÝ NIC NEUBERE (19. 12. 2026). Most přes
  // kapsu (contourBuild) jede na vrcholu oblouku offsetu, o pár tisícin nad
  // vrstvou; první zákrok kapsy na téže vrstvě pak jel celé dno posuvem
  // v plátku 0,008 mm (part-1 `N1860 G1 Z111.108`, 32 mm — pravidlo 5).
  // Takový zákrok se nevydá a kapsa začne až o vrstvu níž (týž nájezd).
  const airPlunge = firstPlunge && localX - step > pocketBottomX + 0.1 && plungeIsAir(pocketPass, buriedCutArea || newCutArea, step);
  if (!airPlunge) {
  // Zanořovací zákroky se NEODSKAKUJÍ 45° — řetězí se: nástroj zůstane
  // na dně zápichu a další zákrok ho rychloposuvem zvedne NAHORU PO
  // ZÁPICHU (po ose Z, ve vyříznutém vzduchu) ke konci rampy
  // předchozího zákroku a odtud ramuje jen nový úsek. Žádný výjezd nad
  // kapsu/roh (ten by jel skrz boss nad zápichem).
  pocketPass.noRetract = true;
  let wallAnchorX = null;
  if (firstPlunge) { pocketPass.pocketEntry = true; if (!dropCutLeadInPrefix(pocketPass, buriedCutArea || newCutArea)) linkToPrev(leadIn); }   // nájezd po vybrané dráze → rychloposuv (leadInCutPrefix.js)
  else {
    pocketPass.pocketReposition = true;
    if (insKeys.pocketRampAlongWall && !pocketPass.contourLeadIn) {
      const wall = rampAlongWall(pocketPass);
      if (wall) {
        wallAnchorX = pocketPass.ramp.x0;
        pocketPass.contourLeadIn = wall;
        delete pocketPass.ramp;
      }
    }
    // rampFeedFrom = vršek zápichu předchozího zákroku (konec jeho
    // rampy) na sdílené přímce rampy — sem se zvedne rychloposuvem.
    // Upichovák: přesun jde v úrovni PŘEDCHOZÍHO dna (vzduch vykopaný
    // minulým zákrokem) na NOVÉ zápichové Z a odtud svisle dolů — šikmý
    // přejezd po sdílené rampě by tělem hoblovat pravou stěnu.
    if (prevRampEnd && pocketPass.ramp && prevRampEnd.x > pocketPass.x + 0.01) {
      pocketPass.rampFeedFrom = isParting
        ? { x: prevRampEnd.x, z: pocketPass.zStart }
        : prevRampEnd;
    }
    // ── NÁJEZD PO STĚNĚ OD KONCE PŘEDCHOZÍHO KROKU (klíč `pocketRampAlongWall`)
    // Rampu, která by podjela offset (`rampPierces`), nahradí jízda po stěně
    // OD ROHU — a u dalšího kroku řetězu tak nájezd jel celou stěnu od rohu
    // znovu (rampa si to hlídá `rampFeedFrom` výš, nájezd ne). Údolí úseku 1
    // dílu uživatele 29. 9. 2026: vrstvy X 24,118 … 18,079 sjížděly pokaždé
    // od X 29,118 Z 82,41 — 5, 7,5, 10 a 11 mm po 45° čáře, kterou předchozí
    // krok právě projel. Nájezd začne tam, kde předchozí krok skončil (ocas
    // pod jeho hloubkou); emise k němu sjede jako k `rampFeedFrom`.
    // Polygon (klíč `pocketLeadInFromPrev`, 12. 11. 2026): tentýž ořez nájezdu
    // po 15° čáře zanoření — bez něj každá vrstva vyjela nad roh kapsy
    // (`G0 X135.98`) a jela celou čáru od X133 Z288 posuvem znovu.
    if ((insKeys.pocketRampAlongWall || insKeys.pocketLeadInFromPrev) && prevRampEnd && !pocketPass.ramp
        && Array.isArray(pocketPass.contourLeadIn) && prevRampEnd.x > pocketPass.x + 0.01) {
      const tail = leadInTail(pocketPass.contourLeadIn, prevRampEnd.x);
      if (tail && tail.length > 0
          && Math.hypot(tail[0].x1 - prevRampEnd.x, tail[0].z1 - prevRampEnd.z) < 0.05)
        pocketPass.contourLeadIn = tail;
      // Nájezd začíná na konci předchozího kroku — sloupec nad ním je
      // vybraný, takže emise k němu smí sjet rychloposuvem až na odstup nad
      // zbytkem (`rapidStopXAt`), ne pevně o Vůli + R (u R 10 to bylo 4,5 mm
      // svisle posuvem vzduchem před každým krokem).
      const s0 = pocketPass.contourLeadIn[0];
      if (s0 && Math.hypot(s0.x1 - prevRampEnd.x, s0.z1 - prevRampEnd.z) < 0.05) pocketPass.wallEntryClear = true;
    }
  }
  if (!firstPlunge && !pocketPass.rampFeedFrom && !pocketPass.wallEntryClear) dropCutLeadInPrefix(pocketPass, buriedCutArea || newCutArea);
  if (!skipRiskyPocketEmit) {
    passes.push(pocketPass);
    // Tenhle zákrok sjel po přímce zanoření od své KOTVY (ne od rohu —
    // kotva bývá o Hloubku ap níž) na pocketPass.x; dokončení ořízlé
    // rampy po témž ÚSEKU už tudy nemusí jezdit znovu (plungeLineRuns).
    if (pocketPass.ramp) notePlungeRun(curCorner.x, curCorner.z, pocketPass.ramp.x0, pocketPass.x);
    else if (wallAnchorX !== null) notePlungeRun(curCorner.x, curCorner.z, wallAnchorX, pocketPass.x);
  }
  prevRampEnd = { x: pocketPass.x, z: pocketPass.zStart };
  bestX = pocketPass.x;
  firstPlunge = false;

  if (pocketPass.x <= pocketBottomX + 0.1) break;   // dno (skoro) dosaženo
  }   // !airPlunge (tělo bloku záměrně neodsazené — menší rozdíl)

  localX = Math.max(pocketBottomX, localX - step);
  // Najdi tutéž kapsu na nové hloubce (roh se s hloubkou mírně posouvá).
  const rescan = scan(localX, entryZ, effZMin);
  let found = null;
  // Kapsa může být i PRVNÍ interval (`firstOpen === false`) — to je právě
  // hrubování zleva za přírubou u čela, kde vjezd zprava neexistuje.
  // Sken od j=1 takovou kapsu na nové hloubce NENAŠEL, burst hned skončil
  // a zbytek kapsy zůstal na jediném dokončovacím průchodu, který ji
  // projel diagonálou přes celé údolí (reálný nález na díle uživatele:
  // jeden `G1 X50.9 Z171.5` ze Ø171 dolů = 985 mm² kolize držáku).
  // S otevřeným vjezdem je interval 0 ten otevřený řez, ne kapsa → j=1.
  for (let j = rescan.firstOpen ? 1 : 0; j < rescan.intervals.length; j++) {
    // ── TÁŽ KAPSA = PŘEKRYV V Z S KAPSOU NA PRVNÍ HLOUBCE (28. 9. 2026) ──
    // Hlubší interval téže kapsy leží vždy UVNITŘ mělčího (kde je offset
    // pod hlubší vrstvou, je i pod mělčí). Shoda rohu níž to nehlídá: roh se
    // hledá od známého rohu dolů až k začátku intervalu, takže u intervalu
    // v JINÉM údolí za hrbem najde zase ten starý roh a „shoda" projde.
    // Nález uživatele (kulatá R 10, zleva, úsek 1): burst kruhového vybrání
    // Z 17–51 skočil na dně X 29,727 do údolí Z 82–104 (`N1470 G1 Z101.584
    // ; Přejezd materiálem posuvem`) — tam ještě stály vrstvy X 34,118
    // a 31,618, takže vzal tři vrstvy naráz a ty pak jely naprázdno.
    const rIv = rescan.intervals[j];
    if (!(Math.min(rIv.zStart, D.iv.zStart) - Math.max(rIv.zEnd, D.iv.zEnd) > 0.05)) continue;
    // Obálka držáku i tady (viz holderSpanClamp): burst si intervaly na
    // každé hloubce skenuje znovu, takže by jinak sjel ap po ap do kapsy,
    // do které se držák mezi stěny už nevejde.
    const cIv = holderSpanClamp(localX, rIv);
    if (!cIv || !cIv.blocked) continue;
    const cGapHi = j > 0 ? rescan.intervals[j - 1].zEnd : entryZ;
    // Upichovák: roh = pravý okraj − (w−2r); s hloubkou se posouvá po
    // pravé stěně, tolerance shody proto v Z povolí až step + 2 (šikmá
    // stěna posune okraj o step/tg(sklonu) na vrstvu), X se nesrovnává.
    //
    // Roh hledáme jen do curCorner.z + CORNER_TOL (ne od celého cGapHi):
    // je-li stěna kapsy přesně pod úhlem zanoření (typicky navazovací
    // čára z hlídání destičky), sken od vysokého cGapHi by chytil PRVNÍ
    // strmou stěnu nad kapsou (jiný útvar) a roh by „uskočil" o desítky
    // mm → shoda selže a burst skončí předčasně (zbytek klínu pak dobere
    // jeden hluboký nájezd). Omezení na okolí známého rohu drží sken na
    // TÉŽE stěně, takže rampované zákroky dojdou ap po ap až na dno.
    const cCorner = isParting
      ? (cIv.zStart - w2RL > cIv.zEnd + 0.05 ? { x: localX + step, z: cIv.zStart - w2RL } : null)
      : findPlungeCorner(Math.min(cGapHi, curCorner.z + CORNER_TOL), cIv.zStart);
    const zTol = isParting ? step + 2 : CORNER_TOL;
    if (cCorner && (isParting || Math.abs(cCorner.x - curCorner.x) < CORNER_TOL) && Math.abs(cCorner.z - curCorner.z) < zTol) {
      found = { iv: cIv, gapHi: cGapHi, corner: cCorner }; break;
    }
  }
  if (!found) break;
  curIv = found.iv; curGapHi = found.gapHi; curCorner = found.corner;
}

// Fáze 2 — dokončovací průchod po kontuře (objede schodky + dojede na
// dno + ven druhou stěnou). leadIn = blízká stěna z rohu DOLŮ na dno;
// leadOut = druhá stěna ze dna VEN (G2/G3 → úsečka) — sleduje konturu,
// dokud se po druhé stěně nevrátí na vstupní hloubku (u kapsy
// uprostřed), případně až ke konci kontury (u kapsy na konci dílu).
const exitZ = findPocketExitZ(pocketBottomZ, currentX, traceFloorL);
// Zahoď degenerované mikro-úseky (< 0,05 mm) — vznikají na švu
// můstku a oblouku machinable kontury; jinak by se v G-kódu objevil
// nulový oblouk (např. CR=8.5 přes 0,02 mm) a simulace by na něm
// „zamrzla".
const dropMicro = (segs) => segs.filter(s => Math.hypot(s.x2 - s.x1, s.z2 - s.z1) > 0.05);
// Horní část blízké stěny už obrobily zanořovací rampy (jedou po ní pod
// úhlem zanoření). Dokončovací průchod proto NEmusí sledovat stěnu od
// rohu (corner.z) — začne až tam, kam dosáhla poslední rampa
// (prevRampEnd), jen ODSKOČÍ ode dna a přisune se k tomu bodu, místo
// výjezdu nad boss a přejezdu přes už obrobenou stěnu. POJISTKA: jen
// když poslední rampa opravdu dosedla na stěnu (offset v tom Z ≈ dosažené
// X) — jinak by nad ní zůstal materiál a čistí se celá stěna od rohu.
// Bez „Hrub. bez schodků": žádné dokončení kapsy — zůstávají schodky
// (dojíždění tvaru patří jen k „bez schodků"; platí pro všechny tvary).
let cleanStartZ = corner.z;
let cleanApproach = null;
// Vede přisunutí UVNITŘ kapsy (odskok 45° → přejezd v Z → sjezd) celou
// dobu vzduchem? Přejezd jde v úrovni ODSKOKU nad koncem posledního
// průchodu, takže kdekoli mezi ním a bodem přisunutí smí offset sahat
// nejvýš tam. V údolí s vyšší protistěnou (u dílu uživatele kontura Ø27
// na Z 55–68 proti přejezdu na Ø26,5) by rychloposuv projel HOTOVNÍ
// KONTUROU — v takovém případě se přisunutí nepoužije a dokončení kapsy
// najede klasicky výjezdem nad konturu.
const approachTraverseFree = (zTo) => {
  const lastP = passes[passes.length - 1];
  if (!lastP || lastP.zEnd === undefined) return false;
  let endX = lastP.x, endZ = lastP.zEnd;
  const lo = lastP.contourLeadOut;
  if (lo && lo.length) { endX = lo[lo.length - 1].x2; endZ = lo[lo.length - 1].z2; }
  // Kulatá (klíč `pocketRampAlongWall`): dojezd posledního kroku vede v tuhle
  // chvíli ještě přes hrb (rozdělí ho až pocketHumpSplit.js) — nástroj ale
  // odskočí tam, kde dojezd vystoupá o ap ke mělčí vrstvě. Údolí úseku 1
  // (29. 9. 2026): dojezd končil na Z 145 za hrbem X 50,6, přejezd „přes hrb"
  // zamítl navázání a dobrání sjelo celou rampu od rohu znovu.
  if (lo && lo.length && insKeys.pocketRampAlongWall) {
    const top = lastP.x + step;
    for (const s of lo) {
      if (!(s.x2 >= top - 1e-6)) continue;
      const t = s.type === 'line' && s.x2 > s.x1 + 1e-9 ? Math.max(0, Math.min(1, (top - s.x1) / (s.x2 - s.x1))) : 1;
      endX = s.x1 + (s.x2 - s.x1) * t; endZ = s.z1 + (s.z2 - s.z1) * t;
      break;
    }
  }
  const travX = endX + (parseFloat(prms.retractDistance) || 0);
  const zA = Math.min(endZ, zTo), zB = Math.max(endZ, zTo);
  for (let z = zA; z <= zB + 1e-9; z += dzScan) {
    const o = offsetXAt(z);
    if (o !== null && o > travX - 0.05) return false;
  }
  return true;
};
// Poslední krok řetězu smí dosednout i kousek ZA dno (klíč plátku
// `pocketRampAlongWall`): nájezd po stěně končí, kde stěna protne hloubku
// dna, a vrstva začíná až za ním (údolí úseku 1 dílu uživatele 29. 9. 2026:
// krok X 18,079 na Z 93,6, dno Z 93,5). S tolerancí 0,05 mm pak dobrání
// začalo od rohu a znovu sjelo celou rampu (15,6 mm posuvem po projetém).
// Dosáhl-li krok hloubky dna, navazuje se na dno (`startCand` níž).
const reachedBottom = insKeys.pocketRampAlongWall && prevRampEnd
  && prevRampEnd.x <= pocketBottomX + 0.05;
if (prms.noStepRoughing && prevRampEnd && prevRampEnd.z < corner.z - 0.05
    && (prevRampEnd.z >= pocketBottomZ - 0.05 || reachedBottom)) {
  // POZOR (změřeno 8. 8. 2026): zkoušelo se tuhle pevnou toleranci
  // nahradit kritériem „projely rampy celou stěnu?" (offset nikde
  // neklesne pod přímku rampového řetězu), aby dokončovací průchod
  // nezačínal od rohu a neopakoval už projetou stěnu. Na díle uživatele
  // to sice ubralo 0,6 mm² kolize a jeden dlouhý pohyb, ale NECHALO
  // STÁT 64 mm² materiálu navíc — ten dlouhý `G1` po stěně tedy NENÍ
  // duplicita, je to dokončovací řez, který bere ~0,5 mm, co po sobě
  // nechaly rampy krokované po ap. Vráceno; nesnažit se to „optimalizovat"
  // bez měření odebraného materiálu.
  const wallXThere = offsetXAt(prevRampEnd.z);
  const startCand = Math.max(prevRampEnd.z, pocketBottomZ);
  if (wallXThere !== null && Math.abs(wallXThere - prevRampEnd.x) < 0.2
      && approachTraverseFree(startCand)) {
    // Rampy dojely na stěnu — dokončení začne až u posledního zákroku
    // (nebo rovnou na dně, když ho poslední rampa dosáhla) a navazuje
    // odskokem, ne výjezdem nad boss.
    cleanStartZ = startCand;
    cleanApproach = { x: prevRampEnd.x, z: cleanStartZ };
  }
}
// DNO PROJEL UŽ POSLEDNÍ KROK (klíč plátku `pocketRampAlongWall`). Krok
// řetězu na hloubce dna jede dno celé; dobrání by ho po navázání jelo znovu
// (údolí úseku 1, 29. 9. 2026: 6 mm posuvem po dně X 18,079). Začne tedy až
// na konci těla toho kroku — dál po kontuře je tam jen stěna ven.
let cleanBottomZ = pocketBottomZ;
if (cleanApproach && reachedBottom) {
  const lastP = passes[passes.length - 1];
  if (lastP && lastP.type === 'long' && Math.abs(lastP.x - pocketBottomX) < 0.05
      && Number.isFinite(lastP.zEnd) && lastP.zStart <= pocketBottomZ + 0.2 && lastP.zEnd < pocketBottomZ - 0.05) {
    const w = offsetXAt(lastP.zEnd);
    if (w !== null && Math.abs(w - pocketBottomX) < 0.05) {
      cleanBottomZ = lastP.zEnd;
      cleanStartZ = cleanBottomZ;
      cleanApproach = { x: pocketBottomX, z: cleanBottomZ };
    }
  }
}
// POZOR NA POJMENOVÁNÍ (uživatel 8. 8.: „nemám danou dokončovací
// operaci, tohle by dělat nemělo"): `pocketClean` NENÍ dokončování.
// Visí na „Hrub. bez schodků" (`noStepRoughing` níž), ne na
// `doFinishing`, a to správně — změřeno, že jeho vypnutí nechá stát
// 64 mm², protože dobírá ~0,5 mm hřebínky, které po sobě nechaly rampy
// krokované po ap. Je to tedy HRUBOVACÍ dobrání schodku. Matoucí byl
// jen popisek v G-kódu („dokončení kapsy“) — přejmenován na „kapsa bez
// schodků“, ať je z výstupu poznat, ke kterému přepínači patří.
//
// Fáze 3b: dočišťovací trasy ořezat na OKNO kapsového intervalu —
// scanIntervals ho už zúžil komponentovým spanem obálky держáku
// (curIv.zStart/zEnd = kam se держák mezi stěny vejde). Úseky mimo
// okno (konce dna u stěn, kam держák nesmí) se vypustí; úzká kapsa
// bez okna nemá interval vůbec (burst sem ani nevejde).
const clipToHolderWindow = (segs) => {
  if (!holderClampZEnd || !curIv || !curIv.holderClamped) return segs;
  const zHi = curIv.zStart + 0.05, zLo = curIv.zEnd - 0.05;
  return segs.filter(s => Math.max(s.z1, s.z2) <= zHi && Math.min(s.z1, s.z2) >= zLo);
};
// Obálka držáku (měkká — dočišťovací trasa dna smí těsně drhnout o
// přídavkovou slupku, viz holderTrimLeadIn/Out výše): clipToHolderWindow
// ořízne jen na komponentové okno span (u kapes mezi dvěma stěnami,
// curIv.holderClamped), holderTrim navíc useřízne konec/začátek, kde by
// trasa dna sama vjela do zakázané oblasti (curIv bez span okna —
// typicky kapsa s jednou otevřenou stranou — by jinak zůstala bez
// jakékoli ochrany držáku).
// holderTrimLeadIn/Out ořezává po CELÝCH segmentech — dno kapsy je ale
// jedna dlouhá úsečka (od čisté oblasti u dna po zablokovanou stěnu),
// kterou by zahodilo celou. Před ořezem ji jemně rozdělíme (~0,4 mm),
// po ořezu kolineární kousky zase slijeme (jinak sekaný G-kód).
const _rawLeadIn = prms.noStepRoughing ? clipToHolderWindow(dropMicro(traceOffsetPath(cleanStartZ, cleanBottomZ))) : [];
const _rawLeadOut = prms.noStepRoughing ? clipToHolderWindow(dropMicro(traceOffsetPath(cleanBottomZ, exitZ))) : [];
const _liFine = holderTrimLeadIn(subdivideLineSegs(_rawLeadIn), true);
// Začátek nájezdu v plném materiálu → začne prvním volným bodem (pocketCornerBuried.js).
const _liFree = cleanApproach ? _liFine : dropBuriedEntryPrefix(_liFine, buriedCutArea || newCutArea, step);
const cleanLeadIn = mergeCollinearSegs(_liFree || []);
const cleanLeadOut = mergeCollinearSegs(holderTrimLeadOut(subdivideLineSegs(_rawLeadOut), true));
// ── DNO kapsy vs. TVRDÁ obálka držáku ──────────────────────────
// Trasy výš hlídá jen MĚKKÁ oblast (držák smí drhnout o přídavkovou
// slupku podél stěn — jinak by se dno široké kapsy stalo
// nedosažitelným). Samotné DNO je ale jiná otázka: leží-li ve TVRDÉ
// oblasti, nůž se do té prohlubně reálně nevejde a dokončování ji
// stejně přeskočí (`finishUnreachablePath` → přemostí ji rovným
// průměrem). Hrubovací dobrání tam pak jen zaveze držák do materiálu,
// aniž by na tom kdokoli vydělal.
// Reálný nález (díl uživatele, upichovák š. 3): vyduté údolí R24,5
// hluboké 8 mm — dobrání sjelo na dno (X20,43 = kontura + přídavek,
// tedy „správně"), ale držák drhnul o přídavek na protilehlé stěně,
// 40 mm² oranžové / 3 nálezy validátoru; dokončování tu prohlubeň
// přemosťovalo rovným průměrem X27,85.
// TĚLO UPICHOVÁKU NA DNĚ KAPSY (24. 9. 2026). Dno se hledá podle dráhy
// ŠPIČKY; plátek je ale `bodyZ` široký a na dně úzké kapsy by zajel do
// hotového dílu (part-20-zleva-parting-taper: 3,65 mm² u rohu krku, když
// společný žebřík úseků posunul hloubku). Kde by tělo stálo pod offsetem,
// dobírání dna se nevydá.
if (!skipRiskyPocketEmit && isParting) {
  const bz = getInsert(prms).bodyZ;
  if (bz) {
    for (let d = bz.lo; d <= bz.hi + 1e-9; d += 0.1) {
      const ox = offsetXAt(pocketBottomZ + d);
      if (ox !== null && ox > pocketBottomX + 0.01) { skipRiskyPocketEmit = true; cnt.partingNarrowPockets++; break; }
    }
  }
}
// Roh kapsy pod materiálem: dosavadní průchody (rampy jiné, vyšší mezní
// čáry) k rohu nedosáhly — dobrání od rohu by sjelo svisle do plného materiálu
// a jelo dno plnou hloubkou (pocketCornerBuried.js, karusel 11. 11. 2026).
const _cutFn = typeof buriedCutArea === 'function' ? buriedCutArea : typeof newCutArea === 'function' ? newCutArea : null;
if (_liFree === null && !skipRiskyPocketEmit) { skipRiskyPocketEmit = true; cnt.pocketBuriedCornerSkips = (cnt.pocketBuriedCornerSkips || 0) + 1; }
if (!skipRiskyPocketEmit && !cleanApproach && (pocketCornerBuried(passes, corner, step, _cutFn)
    || pocketPathBuried(passes, [...cleanLeadIn, ...cleanLeadOut], step, _cutFn))) {
  skipRiskyPocketEmit = true;
  cnt.pocketBuriedCornerSkips = (cnt.pocketBuriedCornerSkips || 0) + 1;
}
if (!skipRiskyPocketEmit && holderClampZEnd?.isForbidden?.(pocketBottomX, pocketBottomZ)) {
  skipRiskyPocketEmit = true;
  cnt.pocketHolderSkips++;
  // Zóna = dno kapsy, kam se nedojede (dobrání po kontuře), ne celý interval vrstvy.
  const pz = [pocketBottomZ, ...[...cleanLeadIn, ...cleanLeadOut].flatMap(sg => [sg.z1, sg.z2])].filter(Number.isFinite);
  cnt.skipZones?.push({ kind: 'pocketHolder', zLo: Math.min(...pz), zHi: Math.max(...pz), x: pocketBottomX });
}
if (cleanLeadIn.length > 0 || cleanLeadOut.length > 0) {
  const cleanPass = {
    type: 'long', pocketClean: true,
    x: pocketBottomX, zStart: cleanBottomZ, zEnd: cleanBottomZ, blocked: true,
  };
  if (cleanLeadIn.length > 0) cleanPass.contourLeadIn = cleanLeadIn;
  if (cleanLeadOut.length > 0) cleanPass.contourLeadOut = cleanLeadOut;
  if (cleanApproach) cleanPass.cleanApproach = cleanApproach;
  else if (cleanLeadOut.length > 0) dropCutLeadInPrefix(cleanPass, _cutFn, false);   // nájezd po vybrané čáře → rychloposuv
  if (!skipRiskyPocketEmit) {
    passes.push(cleanPass);
    // Dobrání schodku dojede po kontuře od konce POSLEDNÍ rampy až na
    // DNO kapsy — ten úsek přímky zanoření je tím pádem venku a
    // dokončení ořízlé rampy ho nemá opakovat (plungeLineRuns).
    if (prevRampEnd) notePlungeRun(corner.x, corner.z, prevRampEnd.x, pocketBottomX);
  }
}

// Potlačení: celou Z-zónu kapsy hlavní smyčka znovu nezpracuje.
pocketDoneRanges.push({ zHi: corner.z, zLo: exitZ });
return;
}
