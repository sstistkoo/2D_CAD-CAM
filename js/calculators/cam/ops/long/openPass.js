// ╔════════════════════════════════╗
// ║  OTEVŘENÝ vjezd zprava (první interval)      ║
// ╚════════════════════════════════╝
// Vyňato z hloubkové smyčky `ops/roughLong.js` (plán §3.A). První ze dvou
// větví `intervals.forEach` — klasický průchod od pravé hrany polotovaru,
// bez zanořování.
//
// `rampSt` nese stav kotvy rampy PŘES intervaly i hloubky (`anchor`,
// `closed`) — je to objekt, protože tělo má `return;` uprostřed.

import { isFaceLeadOut, startLeadOutAtDepth, traceIfContinuous } from './segUtils.js';
import { ENTRY_FIT_TOL, HOLDER_FIT_TOL, clipLeadOutToDepth, cutLeadOutAtDepth, segPeakX } from '../shared.js';
import { chainFromLayerAbove } from './chainFromLayerAbove.js';
import { entryApproachDz, plungeDisabled } from '../../camMath.js';
import { trimAirStart, airGapAfterWedge } from './airStart.js';
import { boundaryClearZ } from './boundaryAnchor.js';
import { fitFreshAnchorRamp } from './anchorRampFit.js';

export function emitOpenInterval(D) {
  const {
    prms, passes, step, dzScan, DZ_CAP, capTab, currentX, iv, intervals,
    entryZ, entryCapped, entryRampIsPlunge, effZMin, effPlungeTanL,
    traceFloorL, depthIdx, depths, _region, chainTipIs, findLeadOutEndZ,
    findRampOutTarget, findSteepCorner, holderClampZEnd, holderEntryReachZ,
    holderFitArea, holderFitAreaAlong, holderTrimLeadOut, offsetStockTopXAtZ,
    pendingRampCompletions, plungeHolderFitsAt, pocketDoneRanges,
    rampedOutCorners, residEntryArea, skipCounters, stockEntryRamp, stockTopTab,
    straightRunEndZ, traceOffsetPath, rampSt, noseLiftX, anchorLiftX = noseLiftX,
    blockedAt = null, leadOutPastRampWall = false, stockLoopFullL = null, rangeZHi = null, machiningRangeX = null,
  } = D;
  // Částečný krok řetězu (viz použití u zakázaného kolmého vjezdu níž).
  function partialChainStep() {
    if (!blockedAt) return null;
    const dir = iv.zStart > iv.zEnd ? -1 : 1;
    let q = null;
    for (const c of passes) {
      if (!c || c.type !== 'long' || !Number.isFinite(c.x) || !Number.isFinite(c.zStart)) continue;
      if (!(c.x > currentX + 0.05 && c.x - currentX <= step + 0.05)) continue;
      // Rampa z jeho začátku musí vjet do intervalu (ne skončit před ním).
      const zC = c.zStart + dir * (c.x - currentX) / effPlungeTanL;
      if (dir < 0 ? !(zC <= iv.zStart + 1e-6 && c.zStart > iv.zEnd + 0.05)
                  : !(zC >= iv.zStart - 1e-6 && c.zStart < iv.zEnd - 0.05)) continue;
      if (!q || c.x < q.x) q = c;
    }
    if (!q) return null;
    let xL = q.x, zL = q.zStart;
    const ds = 0.1;
    for (let k = 0; k < 2000; k++) {
      const zN = zL + dir * ds, xN = xL - ds * effPlungeTanL;
      if (xN <= currentX) { zL += dir * (xL - currentX) / effPlungeTanL; xL = currentX; break; }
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
    if (!(q.x - xL > 0.3)) return null;
    // Celá hloubka = úkol candC výš (i s hlídáním těla průchodu); tady jen
    // ČÁSTEČNÝ krok, jehož tělo je nulové.
    const full = xL <= currentX + 1e-6;
    if (full) return null;
    const cand = { type: 'long', x: xL, zStart: zL, zEnd: full ? iv.zEnd : zL, blocked: true,
      ramp: { x0: q.x, z0: q.zStart }, entryShifted: true, rampAllFeed: true };
    if (!full) {
      // Dobrat schodek po stěně nahoru na hloubku mělčí vrstvy, pak pryč.
      const lo = holderTrimLeadOut(traceIfContinuous(
        traceOffsetPath(zL, findLeadOutEndZ(zL, q.x, -Infinity, traceFloorL)),
        xL, zL), true);
      while (lo.length > 0 && lo[0].x2 <= xL + 0.02) lo.shift();
      clipLeadOutToDepth(lo, q.x, xL);
      if (lo.length > 0) cand.contourLeadOut = lo;
    }
    if (holderFitAreaAlong(cand) > 0.05) return null;
    if (residEntryArea && residEntryArea(cand, [], ENTRY_FIT_TOL) > ENTRY_FIT_TOL) return null;
    return cand;
  }
  // Otevřený vjezd zprava přes hranu polotovaru.
  const passObj = { type: 'long', x: currentX, zStart: iv.zStart, zEnd: iv.zEnd, blocked: iv.blocked };
  // ── Vjezd na hranici rozsahu Z rampou (Fáze 4) ──────
  // Když rozsah obrábění začíná UVNITŘ polotovaru (napravo od
  // hranice ještě stojí materiál), kolmý zápich na hloubku
  // nahrazuje rampa pod úhlem zanoření na OFFSETOVOU čáru
  // (offsetStockTopXAtZ — vůlí-posunutá silueta, stejná jako
  // planTopXAtZ v gcodeEmit.js). Kotva rampy se ŘETĚZÍ mezi
  // hloubkami (rampSt.anchor) — první hloubka najede z povrchu,
  // každá další jen odskočí a napojí se na konec rampy PŘEDCHOZÍ
  // hloubky (pocketReposition, stejný vzor jako dojezd strmé stěny
  // výš) — ne restart od povrchu pokaždé znovu (reálný nález na
  // díle uživatele: to zbytečně přejíždělo/dobíralo už hotovou
  // horní část rampy a po pár hloubkách se úplně vzdalo, zbytek
  // Z-rozsahu zůstal bez jakéhokoli dojezdu).
  // ORDER-AWARE svislé zanoření (docs/cam-order-aware-holder.md).
  // Upichovák zapichuje KOLMO — to je jeho normální provoz, ne vada
  // (rozhodnutí uživatele 26. 8. 2026). Zakázat mu to na každé umělé
  // hranici plošně je moc hrubé: nebezpečné je jen tam, kde do stojícího
  // materiálu vjede DRŽÁK. Statická obálka (`holderFitsAt`, výškové pole)
  // na to nestačí — neumí tunel a její tolerance 2 mm² je kompenzace
  // vlastní hrubosti. Ptáme se proto POLYGONOVÉHO zbytku, který zná
  // pořadí obrábění: kde držák podél svislého sjezdu projde, vjezd se
  // povolí a rampa není potřeba; kde ne, platí dál „rampa, nebo vrstvu
  // vynechat" (viz !rampOk níž).
  const plungeEntryOk = entryRampIsPlunge && plungeHolderFitsAt(currentX, iv.zStart, iv.zEnd);
  // ── VJEZD POSUNUTÝ OBÁLKOU DRŽÁKU MÁ TAKY DOSTAT RAMPU ────────────────
  // Brána bloku pod tímhle (`iv.zStart >= entryZ`) říká „vjezd sedí přesně
  // na umělé hranici". Jenže hlídání držáku posune `intervals[0].zStart`
  // DOLEVA (`iv0.zStart = zTry` v roughLong.js) ještě před `intervals
  // .forEach`, takže brána propadne — a průchod se zanoří KOLMO (90°),
  // přestože je Zanořování zapnuté a úhel je třeba 15°. Nález uživatele
  // 1. 9. 2026: `N3190 G0 X20.550 / N3200 G1 X13.545 F0.25` = 3 mm
  // radiálního zápichu polygonem natočeným o 15°.
  //
  // Kotva se hledá `stockEntryRamp` (přímka zanoření SKRZ skutečný vjezd),
  // ne `offsetStockTopXAtZ(entryZ)` jako v bloku níž: ta by mířila zpátky na
  // PŮVODNÍ hranici, tedy tam, odkud hlídání držáku vjezd právě odsunulo.
  // Protože kotva leží na téže přímce, `zStart` se nemění vůbec — mění se
  // jen JAK se na hloubku dojede.
  //
  // DVĚ VĚCI, KTERÉ SE TU DĚLAT NESMÍ (obě změřené 1. 9. 2026):
  //  1. Sáhnout na ŘETĚZ `rampSt`. Kotva odtud je čistě LOKÁLNÍ; puštěná do
  //     řetězu shodí hlubší (už neposunuté) vrstvy, které na ní ztroskotají
  //     — na sadě −255 až −291 mm² (`part-10-zapich` 38 → 35 průchodů).
  //  2. Vydat rampu bez kontroly DRŽÁKU PODÉL NÍ. Vjezd byl posunutý právě
  //     kvůli držáku, takže rampa míří do místa, které mu bylo zakázáno —
  //     bez ní to na `pocket-wall-at-plunge-angle` udělalo 4 nové nálezy
  //     (1,0–2,3 mm²) a přes odložené vjezdy sebralo další průchody. Bodový
  //     test nestačí: držák je v ose Z 20 mm dlouhý.
  //
  // Ptají se OBA modely, každý na svou polovinu:
  //   • `holderFitAreaAlong` = výškové pole (funguje i bez order-aware),
  //   • `residEntryArea` = POLYGONOVÝ zbytek se znalostí pořadí, TÝMŽ prahem
  //     `ENTRY_FIT_TOL`, jakým se posuzoval ten posun vjezdu. Výškové pole
  //     samo nestačí — o tunelech neví a na `pocket-wall-at-plunge-angle`
  //     rampu pustilo, načež ji validátor v OFFSETOVÉM standardu nahlásil
  //     (1,9 / 2,3 mm²). Rampa je vjezd, takže má projít testem vjezdu.
  //
  // NEPLATÍ PRO SVISLÉ ZANOŘENÍ (90°). Tam žádná rampa neexistuje — `plungeDirL`
  // má `uz = 0`, takže by `stockEntryRamp` vydal svislici označenou „Rampa" —
  // a hlavně: upichováku je kolmý zápich vlastní (rozhodnutí uživatele
  // 26. 8. 2026, viz `plungeEntryOk` výš). Ten se tedy řídí dál `plungeHolderFitsAt`.
  // POSUNUTÝ VJEZD VE VZDUCHU rampu nepotřebuje: nad břitem nic nestojí,
  // svislý sjezd není zanoření. Bez toho se zahodily celé vrstvy X 29,4…17,4
  // nad bossem part-17 (vjezd posunutý držákem na Z 194 nad krkem, polotovar
  // tam X 16,7) a hlubší vrstva pak vjela pod bok bossu — tříska 17,8 mm.
  const shiftedSurf = iv.entryShifted ? offsetStockTopXAtZ(iv.zStart) : null;
  const shiftedInAir = iv.entryShifted && shiftedSurf !== null
    && shiftedSurf + (anchorLiftX || 0) <= currentX + 0.05;
  // 0° = bez zanořování: vjezd, který hlídání držáku posunulo do materiálu,
  // by se sjel svisle (part-13-zleva-flange: `G1 X86.137` 5,8 mm) — vynechat.
  if (plungeDisabled(prms) && iv.entryShifted && !shiftedInAir) { skipCounters.plungeOff++; return; }
  if (entryCapped && !plungeEntryOk && !entryRampIsPlunge && !shiftedInAir
      && iv.entryShifted && iv.zStart < entryZ - 1e-6) {
    const er = stockEntryRamp(currentX, iv.zStart);
    const cand = { x: currentX, zStart: iv.zStart, zEnd: iv.zEnd, ramp: er };
    // RAMPA, KTERÁ NA POSUNUTÉM VJEZDU ZAČÍNÁ (24. 9. 2026). Rampa výš na
    // posunutém vjezdu KONČÍ, takže začíná o (povrch − X)/tan(úhel) víc
    // vpravo — tedy zpátky tam, odkud držák vjezd právě odsunul, a držák ji
    // tam znovu zamítne. Druhá možnost je sjet z povrchu NAD posunutým
    // vjezdem doleva: držák stojí na místě, které hlídání už pustilo, a
    // klesá od něj. Nález uživatele 24. 9. 2026 (polygon, úsek Z 107,2…195,3
    // podle pravidla 1): kapsa u krku Z 146…175 vypadla celá (4 vrstvy
    // jako kolmý vjezd), protože vjezd posunutý na Z 175,3 od zbytku za
    // hrbem dostal rampu začínající na Z 178,4.
    const surfS0 = offsetStockTopXAtZ(iv.zStart);
    // Spodek NOSU na offsetové čáře polotovaru, ne střed (`anchorLiftX` =
    // rádius nosu; uživatel 25. 9. 2026: „špička spodku rádiusu by měla dojet
    // k offsetové čáře, kde je začátek polotovaru, a tady se začít zanořovat").
    const surfS = surfS0 === null ? null : surfS0 + (anchorLiftX || 0);
    const zS = surfS === null ? NaN : iv.zStart - (surfS - currentX) / effPlungeTanL;
    // Rampa nesmí vzít víc než jednu vrstvu (pravidlo 3): z povrchu výš než
    // o ap by ubrala víc (part-17: 7,8 mm naráz při ap 3 a držák v materiálu).
    // Měří se MATERIÁL (offsetová čára + noseLiftX), ne výška středu nosu —
    // kus rampy nad čarou jede vzduchem (25. 9. 2026).
    const candS = surfS !== null && surfS > currentX + 0.05
      && surfS0 + (noseLiftX || 0) - currentX <= step + 0.05
      && zS > iv.zEnd + 0.05
      ? { x: currentX, zStart: zS, zEnd: iv.zEnd, ramp: { x0: surfS, z0: iv.zStart } } : null;
    // NAVÁZÁNÍ NA KONEC RAMPY PŘEDCHOZÍ VRSTVY (25. 9. 2026). Posunutý vjezd
    // (hlídání držáku podle pořadí) leží tam, kde nad vrstvou stojí celý
    // polotovar — rampa z povrchu by vzala víc vrstev naráz. Mělčí vrstva ale
    // v témž intervalu sjela rampou níž doleva a její konec je místo, odkud
    // tahle vrstva může pokračovat o jednu vrstvu níž (týž řetěz, jaký dělá
    // vjezd bez posunu). Bez toho se vrstva zahodila jako „kolmé zanoření":
    // údolí úseku 2 (polygon, Z 146…176) nedojelo dno — X 11,73 a 11,09 chyběly.
    let candC = null;
    for (const q of passes) {
      // Kotvou je začátek JAKÉHOKOLI průchodu o vrstvu výš (i bez rampy) —
      // nástroj tam na té hloubce už byl a materiál kolem vybral.
      if (!q || q.type !== 'long' || !Number.isFinite(q.x) || !Number.isFinite(q.zStart)) continue;
      if (!(q.x > currentX + 0.05 && q.x - currentX <= step + 0.05)) continue;
      // Rozhoduje, kde rampa DOSEDNE (uvnitř intervalu), ne kde začíná: konec
      // mělčí rampy smí ležet i kousek za posunutým vjezdem (zleva úsek 4:
      // o 1 mm) — držák se hlídá podél celé rampy níž.
      const zC = q.zStart - (q.x - currentX) / effPlungeTanL;
      if (!(q.zStart > iv.zEnd + 0.05 && zC <= iv.zStart + 1e-6 && zC > iv.zEnd + 0.05)) continue;
      if (!candC || q.x < candC.ramp.x0) candC = { x: currentX, zStart: zC, zEnd: iv.zEnd, ramp: { x0: q.x, z0: q.zStart }, src: q };
    }
    // DRŽÁK NA RAMPĚ POSUNUTÉHO VJEZDU PŘÍSNĚ (25. 9. 2026): „držák do
    // polotovaru ani o kousek". Obecná HOLDER_FIT_TOL (2 mm²) pustila rampu,
    // na které simulátor hlásil kolizi 2,17 mm² (zleva úsek 2, Z 94,15).
    // Nevejde-li se rampa z povrchu, posune se po průchodu dál (`candSh`).
    const RAMP_FIT_TOL = 0.05;
    let candSh = null;
    if (candS && holderFitAreaAlong(candS) > RAMP_FIT_TOL) {
      const dirR = iv.zStart > iv.zEnd ? -1 : 1;
      for (let d = 0.5; d < 40; d += 0.5) {
        const z0 = iv.zStart + dirR * d;
        if (dirR < 0 ? z0 <= iv.zEnd + dzScan : z0 >= iv.zEnd - dzScan) break;
        const top0 = offsetStockTopXAtZ(z0);
        if (top0 === null) continue;
        if (top0 + (noseLiftX || 0) - currentX > step + 0.05) break;
        const x0 = top0 + (anchorLiftX || 0);
        if (!(x0 > currentX + 0.05)) continue;
        const zR = z0 + dirR * (x0 - currentX) / effPlungeTanL;
        if (dirR < 0 ? zR <= iv.zEnd + 0.05 : zR >= iv.zEnd - 0.05) break;
        const c = { x: currentX, zStart: zR, zEnd: iv.zEnd, ramp: { x0, z0 } };
        if (holderFitAreaAlong(c) <= RAMP_FIT_TOL && residEntryArea(c, [], ENTRY_FIT_TOL) <= ENTRY_FIT_TOL) { candSh = c; break; }
      }
    }
    // Rampa od povrchu, která začíná pod podlahou vrstvy o patro výš (tolerance
    // povrchu zbytku 0,02), leží pod její rampou — rampy podél mezní čáry nejsou
    // na jedné přímce a k začátku se sjíždí svisle do klínu (ap 2 + přídavek 1,
    // u5-DN: 0,08 mm, 90°). Pak přednost navázání na začátek té vrstvy (candC).
    // Jen když start leží v Z pod tou vrstvou nebo její rampou (pocket-wall: start
    // od povrchu před ní je ve vzduchu nad ní).
    const inPassSpan = (q, z) => { const zs = [q.zStart, q.zEnd, q.ramp && q.ramp.z0].filter(Number.isFinite); return z >= Math.min(...zs) - 1e-6 && z <= Math.max(...zs) + 1e-6; };
    const erBuried = er && candC && er.x0 < candC.ramp.x0 - 0.005 && inPassSpan(candC.src, er.z0)
      && holderFitAreaAlong(candC) <= RAMP_FIT_TOL && residEntryArea(candC, [], ENTRY_FIT_TOL) <= ENTRY_FIT_TOL;
    if (er && !erBuried && er.x0 > currentX + 0.05 && (er.surfX ?? er.x0) - currentX <= step + 0.05
        && holderFitAreaAlong(cand) <= RAMP_FIT_TOL
        && residEntryArea(cand, [], ENTRY_FIT_TOL) <= ENTRY_FIT_TOL) {
      passObj.ramp = { x0: er.x0, z0: er.z0 };
      passObj.entryRangeRamp = true;
    } else if ((candS
        && holderFitAreaAlong(candS) <= RAMP_FIT_TOL
        && residEntryArea(candS, [], ENTRY_FIT_TOL) <= ENTRY_FIT_TOL) || candSh) {
      const cs = candSh || candS;
      passObj.ramp = { ...cs.ramp };
      passObj.zStart = cs.zStart;
      if (candSh) passObj.rampAllFeed = true;
      passObj.entryRangeRamp = true;
      // Řetěz pokračuje z KONCE této rampy. Stará kotva leží v klínu, který
      // tahle rampa nechala stát, a hlubší vrstva by k ní sjela kolmo
      // (part-11-zleva: `G1 X15.545` 90°).
      rampSt.anchor = { x: currentX, z: cs.zStart, first: false };
      rampSt.closed = false;
    } else if (candC
        && holderFitAreaAlong(candC) <= RAMP_FIT_TOL
        && residEntryArea(candC, [], ENTRY_FIT_TOL) <= ENTRY_FIT_TOL) {
      passObj.ramp = { ...candC.ramp };
      passObj.zStart = candC.zStart;
      passObj.entryRangeRamp = true;
      rampSt.anchor = { x: currentX, z: candC.zStart, first: false };
      rampSt.closed = false;
    } else {
      // KOLMÉ ZANOŘENÍ JE PRO TENHLE PLÁTEK ZAKÁZANÉ — vrstva se VYNECHÁ.
      // Vjezd je `entryCapped`, takže napravo od něj materiál stojí; bez
      // rampy by se na hloubku sjelo radiálně, tedy „jako upichovákem".
      // U plátku, jehož úhel zanoření je < 90° (`entryRampIsPlunge` false),
      // to zakázal uživatel 1. 9. 2026: *„ať to nezajíždí kolmo, to je
      // zakázané při takovém plátku; když tak ať to vynechá tu dráhu"* —
      // reálně `N3210 G1 X13.545 F0.25`, 3 mm radiálního záběru polygonem
      // natočeným o 15°.
      //
      // Je to TÁŽ větev, jakou má vjezd na hranici rozsahu níž
      // (`if (!rampOk) … return;`) — jen se dosud nevztahovala na vjezd
      // posunutý obálkou držáku, protože ten se do bloku vůbec nedostal.
      // CENA JE ZNÁMÁ a uživatel ji zvolil vědomě: co se nedá vzít rampou,
      // zůstane stát pro dokončování — na sadě **−183,8 / −200,5 mm²** úběru
      // (0,2 %) při NEZMĚNĚNÝCH kolizích (0/0 v obou standardech).
      //
      // A MUSÍ TO BÝT VIDĚT. Tiché zahazování průchodů je v tomhle generátoru
      // opakovaná past (`holderClampZEnd`: na `part-13-zleva-flange` takhle
      // zmizelo 17 průchodů celé pravé strany a v ⚠ panelu nebylo ani slovo,
      // takže to vypadalo jako chyba geometrie). Vrstva, která zmizí kvůli
      // pravidlu, se proto počítá a hlásí.
      //
      // ČÁSTEČNÝ KROK ŘETĚZU (25. 9. 2026) — dvojče větve v roughLong
      // (odložená zanoření). Rampa z konce mělčí vrstvy by dosedla až ZA
      // stěnou (candC výš), takže se sjede pod úhlem zanoření jen dokud
      // nenarazí na offset kontury, dobere se schodek po stěně nahoru a pryč.
      // Nástroj přijede kolmo nad začátek rampy vzduchem (vrstva nad ním je
      // vybraná). Nález uživatele 25. 9. 2026 (zleva, údolí úseku 2 u S16–S17):
      // „není problém aby to dojelo, jenom musí přijet kolmo nad to místo".
      const part = partialChainStep();
      if (part) { passes.push(part); rampSt.closed = true; return; }
      skipCounters.plungeForbidden++; skipCounters.zones?.push({ kind: 'plungeForbidden', zLo: Math.min(iv.zStart, iv.zEnd), zHi: Math.max(iv.zStart, iv.zEnd), x: currentX });
      return;
    }
  }
  // 0° = bez zanořování: vjezd na umělé hranici uprostřed materiálu by
  // potřeboval rampu — vrstva se vynechá a nahlásí.
  if (entryCapped && plungeDisabled(prms)) { skipCounters.plungeOff++; return; }
  if (entryCapped && !plungeEntryOk
      && iv.zStart >= entryZ - 1e-6) {
    // Kotva rampy = povrch nad vjezdem. Ještě NEPOUŽITÁ kotva (first)
    // z jiného Z se přepíše: vjezd se mezitím mohl posunout doleva na
    // místo, kde zanořování opravdu začíná (entryZ výš).
    // Kotva se při svislém zanoření (90°) NEZAKLÁDÁ vůbec — jinak by z ní
    // stavěly „rampu" i navazující kroky řetězu (dokončení zbytku pod
    // Hloubku ap bisekcí níž), a ta by byla zase jen zápich na hranici.
    if (!entryRampIsPlunge
        && (!rampSt.anchor
          || (rampSt.anchor.first && Math.abs(rampSt.anchor.z - entryZ) > 1e-6))) {
      // Kotvu posuň ZA hranici úseku, kam až pustí držák — jinak rampa
      // vjede doprostřed údolí a jeho druhá půlka zůstane stát
      // (holderEntryReachZ výš; strop = vzdálenější ústí údolí).
      const anchorZ = (_region.zHiValleyTop !== undefined && Math.abs(entryZ - _region.zHi) < 1e-6)
        ? holderEntryReachZ(currentX, entryZ, _region.zHiValleyTop, iv.zEnd)
        // Pravidlo 11: destička nesmí škrtnout materiál za hranicí (boundaryAnchor.js).
        : boundaryClearZ(entryZ, { prms, stockLoop: stockLoopFullL, zHi: rangeZHi, surfAt: offsetStockTopXAtZ, lift: anchorLiftX || 0 });
      // ── KOTVA JE V SOUŘADNICÍCH DRÁHY, NE POVRCHU (17. 9. 2026) ───────
      // `offsetStockTopXAtZ` vrací POVRCH offsetové čáry, `currentX` je
      // poloha DRÁHY (střed nosu) — u kulaté destičky se liší o `noseLiftX`
      // (rádius nosu). Bez toho test `surfX > currentX` zamítl kotvu
      // pokaždé, když povrch ležel MEZI břitem a středem nosu: nástroj do
      // materiálu sjíždí o R níž, takže rampovat JE do čeho.
      //
      // Reálný nález na díle uživatele 17. 9. 2026 (kulatá R 10, odlitek):
      // v úseku Z 127,6…172,5 skončil žebřík na X 49,118 (`N1930 G1
      // Z137.603`) a hloubky 26,618 / 24,118 / 21,618 se tiše zahodily
      // (`if (!rampOk) return` níž) — pod nimi zůstal stát celý průměr
      // Ø33,5. Práh se lámal přesně tam, kde povrch (17,743) míjel hloubku,
      // tedy o `noseLiftX` vedle. Viz docs/cam-pravidla-drah.md §3.1.
      const surfX0 = anchorZ === null ? null : offsetStockTopXAtZ(anchorZ);
      const surfX = surfX0 === null ? null : surfX0 + (anchorLiftX || 0);
      if (surfX !== null && surfX > currentX + 0.05) {
        rampSt.anchor = { x: surfX, z: anchorZ, first: true };
        // Jiné Z = jiný řetěz zanořování: uzavření toho předchozího
        // (dokončený zbytek pod Hloubku ap) se na nový nevztahuje.
        rampSt.closed = false;
      }
    }
    let rampOk = false;
    // Nový řetěz z POVRCHU smí vzít nejvýš jednu vrstvu (pravidlo 3). Když
    // mělčí vrstvy tady nejely (vypadly), rampa z povrchu by brala naráz
    // víc — part-17: X 17,7 → 9,9 při ap 3 a držák v materiálu. Vrstva se
    // pak vynechá jako každá, kam rampa nedosáhne.
    // Měří se MATERIÁL v TÉŽE soustavě jako hloubka (`candS` výš): kotva
    // z povrchu leží o `anchorLiftX` (rádius nosu) nad offsetovou čarou,
    // hloubka mřížky o `noseLiftX` — u polygonu 0,8 × 0. Porovnání středů
    // přímo dávalo o rádius nosu víc, než rampa ubere, a vrstva pod hranicí
    // rozsahu vypadla; uzavírací krok ji pak nahradil mělčí a další vrstva
    // vzala ap + rádius (part-11 zleva u čelistí: 5,8 mm při ap 5, 12. 10. 2026).
    const freshTooDeep = rampSt.anchor && rampSt.anchor.first
      && rampSt.anchor.x - (anchorLiftX || 0) + (noseLiftX || 0) - currentX > step + 0.05;
    // Rampu z čerstvé kotvy (z povrchu) hlídá držák stejně přísně jako
    // ostatní vjezdy, případně kotvu posune po řezu (anchorRampFit.js, pravidlo 2).
    const fresh = rampSt.anchor && rampSt.anchor.first && rampSt.anchor.x > currentX + 0.05 && !freshTooDeep
      ? fitFreshAnchorRamp({ anchor: rampSt.anchor, currentX, zEnd: iv.zEnd, step, effPlungeTanL,
        offsetStockTopXAtZ, anchorLiftX: anchorLiftX || 0, noseLiftX: noseLiftX || 0,
        holderFitAreaAlong, residEntryArea, entryTol: ENTRY_FIT_TOL })
      : undefined;
    if (fresh === null) {
      skipCounters.plungeForbidden++; skipCounters.zones?.push({ kind: 'plungeForbidden', zLo: Math.min(iv.zStart, iv.zEnd), zHi: Math.max(iv.zStart, iv.zEnd), x: currentX });
      return;
    }
    if (fresh && fresh.shifted) {
      rampSt.anchor = { x: fresh.x0, z: fresh.z0, first: true };
      passObj.rampAllFeed = true;
    }
    if (rampSt.anchor && rampSt.anchor.x > currentX + 0.05 && !freshTooDeep) {
      const zS = rampSt.anchor.z - (rampSt.anchor.x - currentX) / effPlungeTanL;
      if (zS > iv.zEnd + 0.05) {
        passObj.ramp = { x0: rampSt.anchor.x, z0: rampSt.anchor.z };
        passObj.entryRangeRamp = true;
        if (!rampSt.anchor.first && chainTipIs(rampSt.anchor)) {
          passObj.pocketReposition = true;
          passObj.rampFeedFrom = { x: rampSt.anchor.x, z: rampSt.anchor.z };
        }
        passObj.zStart = zS;
        rampSt.anchor = { x: currentX, z: zS, first: false };
        rampOk = true;
      }
    }
    // ŘETĚZ RAMP ZA VZDUCHEM NAD ÚDOLÍM (ap 1, úsek 5 odlitku, DN, 23. 12. 2026).
    // Rampa řetězu začíná až za vzduchem nad údolím polotovaru, na stěně
    // strmější než úhel zanoření — mezi stěnou a přímkou řetězu zůstává
    // klín, který s každou vrstvou roste, a první vrstva, která na stěnu
    // vjede vodorovně z údolí, ho vzala celý (`G1 Z76.321`, tříska 3,4 mm).
    // Do údolí se dá sjet svisle vzduchem: vrstva proto začne u stěny,
    // když tam svislý sjezd projde přísným hlídáním (táž míra jako níž).
    if (rampOk && passObj.ramp && !passObj.pocketReposition) {
      const zAirC = airGapAfterWedge({ x: currentX, zStart: iv.zStart, zEnd: iv.zEnd }, offsetStockTopXAtZ, noseLiftX || 0);
      const dirI = iv.zEnd > iv.zStart ? 1 : -1;
      const alt = zAirC === null ? null : { x: currentX, zStart: zAirC, zEnd: iv.zEnd };
      if (alt && (passObj.ramp.z0 - zAirC) * dirI > 0 && trimAirStart(alt, offsetStockTopXAtZ, noseLiftX || 0)
          && (passObj.zStart - alt.zStart) * dirI > 0.5) {
        const z0 = alt.zStart + entryApproachDz(prms), top = offsetStockTopXAtZ(z0 + 0.01);
        if (!(top !== null && top + (anchorLiftX || 0) > currentX + 0.01)
            && residEntryArea({ x: currentX, zStart: z0, zEnd: z0, ramp: { x0: currentX, z0 } }, [], Infinity) <= 0.01) {
          passObj.zStart = alt.zStart;
          delete passObj.ramp; delete passObj.entryRangeRamp;
        }
      }
    }
    if (!rampOk) {
      // Rampa (ani zřetězená, ani nová) se sem nevejde nebo se
      // nenašla — NEPOKRAČOVAT běžným vjezdem: ten by hledal
      // skutečnou hranu polotovaru napříč celou siluetou odlitku
      // (Standardní podélné hrubování v gcodeEmit.js), a ta u
      // odlitku s bosem/hrbolem sahá výš než Start rozsahu Z — vjezd
      // by tak řezal materiál NAD (mimo) aktivní rozsah, kudy
      // nástroj/držák nepočítá s kolizí (reálný nález na díle
      // uživatele: oranžová kolize držáku v polotovaru). Tahle
      // hloubka se raději úplně vynechá — dál se zanořuje jen po
      // vrstvách, kam rampa doopravdy dosáhne. Zbytek pod Hloubku
      // (ap) dokončí zákrok po skončení celého scanu níž (viz
      // rampSt.closed). Pravidlo 10: vynechaná vrstva se hlásí (ops/long/skipZones.js).
      // Za klínem u hranice ale může interval vést VZDUCHEM k dalšímu
      // materiálu: vynechá se jen klín a vrstva začne ve vzduchu (airStart.js).
      const zAir = airGapAfterWedge({ x: currentX, zStart: iv.zStart, zEnd: iv.zEnd }, offsetStockTopXAtZ, noseLiftX || 0);
      // Pojistka před vynecháním celé vrstvy: navázat na začátek průchodu o vrstvu výš (chainFromLayerAbove.js).
      const ch = zAir === null ? chainFromLayerAbove({ passes, currentX, iv, step, plungeTan: effPlungeTanL, holderAlong: holderFitAreaAlong, residEntry: residEntryArea, entryTol: ENTRY_FIT_TOL }) : null;
      if (ch) {
        passObj.ramp = ch.ramp; passObj.zStart = ch.zStart; passObj.entryRangeRamp = true;
        rampSt.anchor = { x: currentX, z: ch.zStart, first: false }; rampSt.closed = false;
      } else {
        skipCounters.zones?.push({ kind: 'noRamp', zLo: Math.min(zAir ?? iv.zEnd, iv.zStart), zHi: Math.max(zAir ?? iv.zEnd, iv.zStart), x: currentX });
        if (zAir === null) return;
        passObj.zStart = zAir;
      }
    }
  }
  // Otevřený řez VŽDY dojíždí svůj vlastní schod po obrysu (níž), i
  // když za bossem případně navazuje kapsa, kterou zvlášť dokope blok
  // „dobrat najednou" — otevřený řez se na to nespoléhá (nedetekuje,
  // co je za bossem, ani se tam nesnaží dojet předem) a nic tam
  // nepředstírá. Riziko doslovného duplicitního úseku G-kódu (kdyby
  // otevřený řez i navazující kapsa sešly stejnou rampou stejného
  // rohu) hlídá cornerAlreadyRampedOut (níž) — ten teď navíc ověřuje
  // dosaženou hloubku (reachedX), takže potlačí kapsu jen když ji
  // ramp opravdu vyřešil celou.
  // Roh sjetý rampou dojezdu se zapíše (`rampedOutCorners`) až s VYDANÝM
  // průchodem: vrstvu může ještě vynechat hlídání sjezdu níž a kapsa za
  // hrbem by pak svou emisi potlačila kvůli rampě, která nikdy nejela
  // (odlitek uživatele, úsek 5 nožem PCLNR: celý úsek bez průchodu, 12. 12. 2026).
  let rampedCorner = null;
  if (prms.noStepRoughing && iv.blocked) {
    // Bez schodků: místo odskoku se dál sleduje kontura (G1/G2/G3),
    // aby se obrobil schod vůči sousedním zaberum a nezůstal materiál.
    // iv.holderClamped (konec zkrácen obálkou držáku, ne skutečnou
    // stěnou) NEBLOKUJE celý dojezd — holderTrimLeadOut níž trasu
    // stejně ořízne na to, kam držák smí, takže dřívější plošné
    // potlačení jen zbytečně mazalo i bezpečnou část dojezdu.
    const nextX = (depthIdx + 1 < depths.length) ? depths[depthIdx + 1] : -Infinity;
    // První hloubka pod 📐 X max dojede schod po strop pásu (jako kapsa, roughLong `pocketLeadOut`).
    const prevX = depthIdx > 0 ? depths[depthIdx - 1]
      : machiningRangeX && Number.isFinite(machiningRangeX.xHi) ? Math.min(currentX + step, machiningRangeX.xHi + (noseLiftX || 0)) : null;
    // Dojezd je vždy KRÁTKÝ a LOKÁLNÍ: sleduje obrys jen do sousední
    // hloubky (nextX, dolů) nebo zpátky na vršek schodu (prevX,
    // nahoru) — nikdy nezajíždí hloub jen proto, že za stěnou čeká
    // kapsa (o tu se stará samostatně blok „dobrat najednou" níž).
    let zEndOut = findLeadOutEndZ(iv.zEnd, prevX, nextX, traceFloorL);
    // Nezávislé na pořadí zpracování kapes (na rozdíl od zEndOut níž) —
    // jen z prevX/nextX/obrysu, stejné ve scan i booleovské cestě.
    // Používá se pro spouštěcí podmínku a mez hledání rohu rampy, ať
    // stejná strmá stěna nespustí rampu v jednom režimu a v druhém ne
    // (rozjelo by materiál-paritu mezi režimy — ověřeno testem).
    const zEndOutRaw = zEndOut;
    // Dobrat kapsu najednou: neořezávat schod DO už vykopané kapsy —
    // zastav sledování na vršku potlačené zóny.
    for (const r of pocketDoneRanges) {
      if (r.zHi <= iv.zEnd + 1e-6 && r.zHi > zEndOut) zEndOut = r.zHi;
    }
    // Strmá skoro svislá stěna (bos): sledování PŘESNÉHO obrysu k
    // zEndOut by muselo kopírovat celou výšku stěny, než by X kleslo
    // na nextX (reálný nález na díle uživatele: schod jen pár mm v X,
    // ale zEndOut vyjde desítky mm hluboko). To se stává jen PRVNÍMU
    // (nejmělčímu) průchodu, který na stěnu narazí — jeho prevX leží
    // NAD stěnou (žádný mělčí soused ji ještě neuřízl), takže sken
    // nezastaví „vršek schodu" a musí čekat na pád k nextX. Hlubší
    // sousední průchody mají prevX už u/ve stěně → zEndOut vyjde
    // krátce, beze změny (viz podmínka níže). V tom vzácném případě
    // se místo dojezdu po obrysu jede od rohu (findSteepCorner) rampou
    // pod úhlem zanoření — stejný vzor jako kapsa za bossem — až tam,
    // kde ramp opustí vůlí-posunutou siluetu odlitku (findRampOutTarget
    // — offsetová čára, stejná jako v náhledu/simulátoru).
    const rampSpan = 2 * step + 10;
    // 0° = bez zanořování: za strmou stěnou se rampou nesjíždí.
    const corner = (!plungeDisabled(prms) && iv.zEnd - zEndOutRaw > rampSpan) ? findSteepCorner(iv.zEnd, zEndOutRaw) : null;
    const rampTargetRaw = corner ? findRampOutTarget(corner.x, corner.z) : null;
    // Rampa nesmí sjet POD aktuální hloubku průchodu (currentX) — víc
    // materiálu, než odpovídá nastavené Hloubce (ap), by se odebralo
    // po úhlu zanoření v jednom záběru (reálný nález na díle
    // uživatele). Ořízni cíl na TÉŽE přímce zanoření přesně na
    // X=currentX a odtud pokračuj ROVNĚ (jako běžný řez vrstvy) až
    // tam, kam původně mířila celá rampa (rampTargetRaw.z) — dojezd
    // tak pokryje STEJNÝ Z-rozsah (žádný schod), jen ho pod currentX
    // dohoní až následující (hlubší) průchod svým vlastním dojezdem.
    // ── ROH POD HLOUBKOU VRSTVY (audit 22. 11. 2026, pravidlo 7) ──────────
    // Sledování obrysu k rohu sjede pod currentX, když roh leží níž než
    // vrstva (part-21 zleva: roh X39,740, vrstva 40,118). Ořez výš pak
    // počítal cíl z rohu po přímce zanoření — z rohu POD vrstvou vyšel
    // o 1,41 mm ZPÁTKY a nahoru: dráha sjela pod vrstvu, vrátila se šikmo
    // proti směru jízdy a teprve pak jela dál. Správně: utnout obrys, kde
    // sestoupí na currentX, a jet rovně; rampu z rohu (pod vrstvou) dodělá
    // dokončení ořízlých ramp, obnovené přímo v rohu.
    const headCut = (rampTargetRaw && corner.x < currentX - 0.02)
      ? cutLeadOutAtDepth(traceOffsetPath(iv.zEnd, corner.z)
          .filter(s => s.type !== 'line' || Math.abs(s.z1 - s.z2) > 1e-6), currentX)
      : null;
    const headCutOk = headCut && headCut.length > 0;
    const rampTarget = headCutOk
      ? { x: currentX, z: headCut[headCut.length - 1].z2 }
      : (rampTargetRaw && rampTargetRaw.x < currentX)
        ? { x: currentX, z: corner.z - (corner.x - currentX) / effPlungeTanL }
        : rampTargetRaw;
    // Rovné pokračování na hloubce currentX vede až tam, kde vrstvu
    // zastaví STĚNA KONTURY (nebo dno okna) — ne jen k Z, kam mířila
    // rampa. Rampa je jen VJEZD do vrstvy; po dosednutí má dojezd dobrat
    // schodek přes celé údolí na druhou stranu a teprve pak odjet
    // (reálný nález na díle uživatele: dojezd končil hned po dosednutí
    // rampy a materiál za údolím zůstal stát).
    const straightContinueZ = (rampTarget && rampTarget !== rampTargetRaw)
      ? straightRunEndZ(currentX, rampTarget.z, effZMin)
      : null;
    // Roh pod vrstvou: rampa z něj ještě nejela (reachedX = roh, níž nic).
    if (rampTarget) rampedCorner = { x: corner.x, z: corner.z, reachedX: headCutOk ? corner.x : rampTarget.x };
    // Ořízlá rampa nechala pod currentX klín materiálu, který žádná
    // hlubší vrstva sama nenajde (leží mimo její vlastní Z-interval) —
    // dokončí se až po skončení hloubkové smyčky tohoto regionu.
    if (straightContinueZ !== null) {
      if (headCutOk) {
        if (rampTargetRaw.x < corner.x - 1e-6) pendingRampCompletions.push({ resumeX: corner.x, resumeZ: corner.z, targetX: rampTargetRaw.x, targetZ: rampTargetRaw.z });
      } else {
        pendingRampCompletions.push({ resumeX: rampTarget.x, resumeZ: rampTarget.z, targetX: rampTargetRaw.x, targetZ: rampTargetRaw.z });
      }
    }
    // Konec rovného pokračování je STEJNÁ situace jako konec běžného
    // zablokovaného průchodu: vrstva dosedla na stěnu kontury a schod
    // vůči MĚLČÍMU sousedovi se dobírá sledováním obrysu. Bez tohohle
    // dojezdu končila vrstva v údolí nasucho a mezi ní a hotovní konturou
    // zůstal stát klín (reálný nález na díle uživatele — dvě vrstvy
    // v údolí „nedojeté").
    // ── RAMPA DOSEDLA NA PROTĚJŠÍ STĚNU (8. 10. 2026) ────────────────────
    // Rampa z rohu končí buď ve VZDUCHU (opustila siluetu polotovaru — pod
    // ní je kapsa, kterou dobere blok „dobrat najednou"), nebo na STĚNĚ
    // KONTURY: přejela celé údolí, kam destička nedosáhne (zápich), a
    // dosedla na jeho protější stěnu. Za tou stěnou pokračuje kontura (zase
    // plošina), na kterou hlubší vrstva nedojede — vede k ní jen tahle
    // rampa. Dojezd proto pokračuje po obrysu dál stejně jako každý dojezd
    // „bez schodků" (do hlubší vrstvy nebo na vršek schodu). Bez toho na
    // plošině za zápichem zůstala poslední vrstva (0,3 mm nad přídavkem,
    // pravidlo 3) — nález 8. 10. 2026 (CCMT, ⌀30, zápich ⌀24 × 6, „bez
    // schodků"). Klíč plátku `leadOutPastRampWall`.
    const onWall = leadOutPastRampWall && rampTarget && rampTarget === rampTargetRaw
      && blockedAt && blockedAt(rampTarget.x, rampTarget.z - dzScan);
    const tailTrace = (straightContinueZ !== null && straightContinueZ > effZMin + 1e-6)
      ? traceIfContinuous(
          traceOffsetPath(straightContinueZ,
            findLeadOutEndZ(straightContinueZ, prevX, nextX, traceFloorL)),
          rampTarget.x, straightContinueZ)
      : onWall
        ? traceIfContinuous(
            traceOffsetPath(rampTarget.z,
              findLeadOutEndZ(rampTarget.z, prevX, nextX, traceFloorL)),
            rampTarget.x, rampTarget.z)
        : [];
    const leadOut = rampTarget
      ? holderTrimLeadOut((headCutOk ? headCut : traceOffsetPath(iv.zEnd, corner.z)
          .filter(s => s.type !== 'line' || Math.abs(s.z1 - s.z2) > 1e-6)
          .concat([{ type: 'line', x1: corner.x, z1: corner.z, x2: rampTarget.x, z2: rampTarget.z }]))
          .concat(straightContinueZ !== null && rampTarget.z - straightContinueZ > 1e-6
            ? [{ type: 'line', x1: rampTarget.x, z1: rampTarget.z, x2: rampTarget.x, z2: straightContinueZ }]
            : [])
          .concat(tailTrace), true)
      : holderTrimLeadOut(startLeadOutAtDepth(traceOffsetPath(iv.zEnd, zEndOut), currentX), true);
    // Zahoď úvodní úseky pod aktuální hloubkou: kvůli diskretizaci /
    // zaoblenému rohu může trasa hned na začátku klesnout pod
    // currentX (krátký "dip"). Průchod nesmí řezat pod svou hloubku —
    // sledování kontury začne až tam, kde se zvedne na currentX.
    // OBLOUK SE MĚŘÍ CELÝ, ne jen koncem (audit 22. 11. 2026, pravidlo 7):
    // oblouk přes nízký hrb začne i skončí skoro na currentX a nad ním je jen
    // vrchol — part-1 vrstva X34,978, oblouk 34,979 → 34,986 s vrcholem
    // 35,059. Podle konce se vzal za „dip", zahodil se a s ním celý dojezd;
    // vrstva skončila u hrbu a za hrb se vrátila až o 9 průchodů později
    // (P7 „vrstva přes hrb vcelku"). Úsečka se dál měří koncem (`segPeakX`).
    // DNO nad mezí `blockedAt` (0,01) dip není: vrstva o něj skončila a dojezd
    // je jediné, co ho vezme (ap 3 + přídavek X 0,5, u2-VJ: krček X 10,243 pod
    // vrstvou 10,230 — dojezd vypadl celý a vrstva skončila v materiálu).
    const blockedFloor = (g) => g.type === 'line' && Math.abs(g.x1 - g.x2) < 1e-6
      && Math.abs(g.z1 - g.z2) > dzScan && g.x1 > currentX + 0.01;
    while (leadOut.length > 0 && segPeakX(leadOut[0]) <= currentX + 0.02 && !blockedFloor(leadOut[0])) leadOut.shift();
    // ── DOJEZD ODTRŽENÝ OD KONCE TĚLA (audit 21. 11. 2026) ─────────────
    // Tělo zkrácené držákem (`holderClamped`) končí uprostřed kuželu NAD
    // konturou; kontura pod ním leží pod hloubkou vrstvy, takže smyčka výš
    // zahodí celou trasu až tam, kde kontura zase stoupne — klidně o desítky
    // mm dál. Emise pak spojí konec těla s tím bodem rovným G1 skrz materiál,
    // který vrstvy nad ním kvůli držáku nechaly stát (`long-pclnr-valley`:
    // průchod 22 `G1 X13.140 Z246.234` z Z285, tříska 24 mm, držák 80 mm²).
    // Pravidlo 2: kde se držák nevejde, dráha skončí dřív — dojezd se vynechá.
    // Krátký „dip" (zaoblený roh, diskretizace) do jedné hloubky záběru zůstává.
    if (leadOut.length > 0 && Math.abs(leadOut[0].z1 - iv.zEnd) > step + 1e-6) leadOut.length = 0;
    // „Bez schodků" smí obrobit schod jen k SOUSEDNÍ (mělčí) hloubce
    // (prevX) — dál (X > prevX) je materiál už obroben mělčím průchodem.
    // U šikmé kontury to řeší findLeadOutEndZ (v ose Z), ale VODOROVNÉ
    // čelo (konstantní Z) vydá traceOffsetPath celé až k bossu → oříznout
    // na prevX (jinak dojezd zbytečně přejede celé čelo ven až na buben).
    clipLeadOutToDepth(leadOut, (prevX !== null && Number.isFinite(prevX)) ? prevX : Infinity, currentX);
    // „i u čelního" (viz isFaceLeadOut výš): bez zaškrtnutí se dojezd
    // po čelní/radiální stěně vynechá — průchod skončí u stěny a
    // odskočí, schod dobere čelní operace.
    if (!prms.noStepRoughingFace && isFaceLeadOut(leadOut)) leadOut.length = 0;
    // ── DODĚLAT VRSTVU (zadání uživatele 21. 8. 2026) ──────────────────
    // `findLeadOutEndZ` zastaví dojezd, jakmile offset klesne na hloubku
    // DALŠÍHO průchodu — s tím, že ten si zbytek vezme. Na STRMÉM BOKU
    // ale offset propadne pod `nextX` hned na prvním milimetru a žádná
    // hlubší vrstva se tam nedostane: kapsová větev ten interval zahodí,
    // protože na jeho ZAČÁTKU (těsně za hrbem) se držák nevejde, a
    // `holderClampZEnd` umí zkrátit jen KONEC, ne posunout začátek.
    // Vrstva pak končí uprostřed úseku materiálu (na dílu uživatele
    // 7,5 mm z 11,8 mm dlouhého úseku).
    //
    // Tohle není nový vjezd — nástroj na hloubce UŽ JE a stojí za hrbem,
    // takže se jen dojede ROVNĚ doleva, dokud na téhle hloubce materiál
    // sahá. Právě proto je to bezpečné tam, kde posouvání vjezdu není
    // (to se 10. 8. 2026 třikrát nepovedlo, viz holderClampZEnd níž).
    // Vrací úseky, které se mají za dojezd `lo` přidat, nebo null.
    // `ivTol` = tolerance, s jakou konec dojezdu padne do následujícího
    // intervalu (utnutý dojezd končí na průsečíku s currentX, který se od
    // hranice intervalu liší o vzorkování).
    const finishLayerRun = (lo, ivTol) => {
      const last = lo[lo.length - 1];
      const xT = last.x2, zT = last.z2;
      // Vrstva se dobírá na HLOUBCE VRSTVY, ne na X, kde zrovna skončilo
      // sledování kontury. Dojezd sjede po obrysu klidně pod currentX
      // (tady 37,5 proti vrstvě 40,5) a jet doleva tam dole by znamenalo
      // brát dvojnásobný záběr — a hlavně by se tam nevešel držák
      // (změřeno: na 37,5 drhne o hrb 0,5 mm, na 40,5 je čistý).
      const xRun = Math.max(xT, currentX);
      if (Number.isFinite(xT) && Number.isFinite(zT)) {
        // Dobrat se smí jen ÚSEK, do kterého dojezd zajel — ne celá
        // hloubka napříč dílem. Bez tohohle omezení dojezd na X 25,5
        // dojel až na Z −9 (přes celý díl) a bral práci jiným vrstvám
        // i regionům: dojezdy narostly z 1–3 na 10–13 segmentů.
        const ivTail = intervals.find(q => q !== iv
          && zT <= q.zStart + ivTol && zT >= q.zEnd - 1e-6);
        // Kam až v tom úseku na téhle hloubce materiál sahá. Měří se
        // proti PLÁNOVACÍMU obrysu (offsetová čára) jako všechno
        // ostatní — co z toho je vzduch, rozdělí až emise
        // (airSplitAxial).
        const zStop = ivTail ? Math.max(ivTail.zEnd, effZMin) : zT;
        let zTo = zT;
        for (let z = zT - DZ_CAP; z > zStop - 1e-9; z -= DZ_CAP) {
          const t = stockTopTab(z);
          if (t === null || t <= xRun + 0.05) break;
          zTo = z;
        }
        if (ivTail && zTo - DZ_CAP <= zStop && (stockTopTab(zStop) ?? -Infinity) > xRun + 0.05) zTo = zStop;
        if (zT - zTo >= dzScan) {
          // Vejde se držák po CELÉ té jízdě? Vlastním řezem je tělo
          // průchodu, celý dojezd a ta část jízdy, kterou má nástroj
          // v daném bodě za sebou — destička si cestu řeže sama.
          const own = [{ z1: passObj.zStart, x1: currentX, z2: passObj.zEnd, x2: currentX }]
            .concat(lo.map(s => ({ z1: s.z1, x1: s.x1, z2: s.z2, x2: s.x2 })));
          let ok = true;
          const n = Math.max(1, Math.min(64, Math.ceil(zT - zTo - 1e-9)));
          for (let k = 1; k <= n && ok; k++) {
            const z = zT + (zTo - zT) * (k / n);
            if (holderFitArea(z, xRun, 0, own.concat([{ z1: zT, x1: xRun, z2: z, x2: xRun }])) > HOLDER_FIT_TOL) ok = false;
          }
          if (ok) {
            const add = [];
            if (xRun > xT + 1e-6) add.push({ type: 'line', x1: xT, z1: zT, x2: xRun, z2: zT });
            add.push({ type: 'line', x1: xRun, z1: zT, x2: xRun, z2: zTo });
            return add;
          }
        }
      }
      return null;
    };
    if (leadOut.length > 0 && capTab) {
      // ── NEJDŘÍV VRSTVA, DO SVAHU AŽ POTOM (audit 21. 11. 2026, pravidla 3 a 7) ──
      // Dojezd přes malý hrb sjel po svahu za ním až na hloubku DALŠÍ vrstvy
      // a „dodělat vrstvu" se pak vracel nahoru na currentX. Jenže nad tím
      // svahem stál ještě materiál téhle vrstvy (mělčí průchod tam jel rovně),
      // takže sjezd bral dvě vrstvy naráz: part-4 `N1600 G1 X32.971 Z133.125`
      // z X35,657, tříska ~5 mm při ap 2,5. Pravidlo 7 bod 5: vrstva hrb
      // kopíruje a jede na SVÉ hloubce až na konec; svah pod ní začíná další
      // vrstva tam, kde tahle sjela. Dojezd se proto utne, kde po hrbu
      // naposledy sestoupí na currentX, a vrstva se dojede rovně odtud.
      // Platí jen tehdy, když ta rovná jízda opravdu něco dobere (jinak pod
      // svahem materiál vrstvy není a sjezd k další hloubce je běžný dojezd).
      const cut = leadOut[leadOut.length - 1].x2 < currentX - 0.02
        ? cutLeadOutAtDepth(leadOut, currentX) : null;
      const runCut = cut && cut.length > 0 ? finishLayerRun(cut, 0.05) : null;
      if (runCut) {
        leadOut.length = 0;
        leadOut.push(...cut, ...runCut);
      } else {
        const run = finishLayerRun(leadOut, 1e-6);
        if (run) leadOut.push(...run);
      }
      // DOJETÍ VRSTVY KONČÍ U PATY STĚNY → vyjet po ní na předchozí hloubku
      // (pravidlo 3, „bez schodků"). Dojezd přes hrb + dojetí vrstvy po
      // polotovaru skončilo na stěně bez výjezdu — odlitek uživatele, úsek 5:
      // vrstva X27,566 přes hrb Z67…55 až na Z18,01, pod límcem zůstal klín
      // 1,3 mm (VNMG). Výjezd = týž dojezd po obrysu jako na konci těla.
      if (Number.isFinite(prevX) && leadOut.length > 0) {
        const last = leadOut[leadOut.length - 1];
        if (Math.abs(last.x2 - currentX) < 0.02) {
          const zc = findLeadOutEndZ(last.z2, prevX, nextX, traceFloorL);
          if (Number.isFinite(zc) && zc < last.z2 - 1e-6) {
            const up = holderTrimLeadOut(startLeadOutAtDepth(traceOffsetPath(last.z2, zc), currentX), true);
            while (up.length > 0 && segPeakX(up[0]) <= currentX + 0.02 && Math.hypot(up[0].x2 - up[0].x1, up[0].z2 - up[0].z1) < 1) up.shift();
            clipLeadOutToDepth(up, prevX, currentX);
            if (up.length > 0 && Math.hypot(up[0].x1 - last.x2, up[0].z1 - last.z2) < 0.05 && segPeakX(up[up.length - 1]) > currentX + 0.05) leadOut.push(...up);
          }
        }
      }
    }
    // ── CO DOJEZD UŽ DOBRAL, SE NEVYDÁ PODRUHÉ ────────────────────────────
    // Dojezd „bez schodků" nekončí na `iv.zEnd`: dorampování strmé stěny
    // (`straightContinueZ`) i „dodělat vrstvu" (`ivTail` výš) ho vědomě
    // protáhnou ROVNĚ na hloubce vrstvy dál doleva — tedy skrz NÁSLEDUJÍCÍ
    // interval téže hloubky. Ten se ale o pár řádků dál (`intervals.forEach`)
    // vydal ještě jednou jako vlastní průchod: doslovná kopie právě
    // provedeného řezu. A protože takový interval končí ve vzduchu
    // (`blocked === false`), sháněl si vjezd přes `stockEntryRamp`, tedy
    // rampu kotvenou na SYROVÉ siluetě odlitku desítky mm nad vrstvou, kterou
    // mělčí průchody dávno odebraly.
    //
    // Reálný nález uživatele 1. 9. 2026 — tři případy na jednom díle:
    //   „Průchod 7"  X49,545 Z214,472→196,278 = konec dojezdu „Průchodu 6",
    //                najížděný 44mm rampou pod 15° z Z258,4,
    //   „Průchod 31" X40,545 Z121,117→110,790 = konec dojezdu „Průchodu 30",
    //   „Průchod 49" X31,545 Z−1,009→−8,000  = konec dojezdu „Průchodu 48".
    // Odebráno tím 3 průchody a úběr se NEHNUL ani o setinu mm² (7 645,6).
    //
    // Ořezává se jen podle KONCOVÝCH úseků dojezdu na hloubce vrstvy
    // (`currentX`): co dojezd projel po kontuře výš, vrstvu nedobralo a
    // interval si to má vzít sám.
    //
    // DOBRANÉ JE I TO, KUDY DOJEZD PROJEL POD HLOUBKOU VRSTVY (2. 9. 2026).
    // Původně se braly jen segmenty PŘESNĚ na `currentX` a chůze zpět se
    // zastavila na prvním, který na ní neležel. Dojezd ale běžně sjede po
    // obrysu do prohlubně POD hloubku vrstvy a zase vyleze (`humpMerge`) —
    // materiál vrstvy tam odebral, jen ne na kótě `currentX`. Guard takový
    // úsek přehlédl a interval, který v prohlubni začínal, vydal celý znovu.
    //
    // Reálný nález uživatele 2. 9. 2026, hloubka r 40,545:
    //   dojezd  …41,32/−128,98 → 39,74/−137,81 → 39,73/−137,85
    //           → 40,55/−134,82 → 40,55/−172,50
    //   cover   [−172,50 … −134,815]   (jen poslední rovný úsek)
    //   iv2     zS −133,314 → −172,50  ⇒ −133,314 > −134,815+0,2 ⇒ NEOŘEZÁN
    // Přitom dojezd protne hloubku vrstvy přesně na −133,314 (hranice
    // intervalu JE místo, kde offset kříží `currentX`), takže interval
    // dobral celý. Vydal se podruhé jako „Průchod 27" — 24,9 mm posuvu
    // po vlastní čerstvé dráze.
    //
    // Zpětná chůze proto pokračuje přes VŠECHNY segmenty na hloubce vrstvy
    // nebo pod ní a končí až na tom, který stoupl nad ni; ten se započítá
    // jen po průsečík s `currentX`.
    // Z, ve kterém segment protne hloubku vrstvy `X`. U OBLOUKU se hledá
    // půlením PO ÚHLU, ne přes průsečík kružnice s vodorovnou čarou: kružnice
    // má na jedné hloubce dvě řešení a obě můžou padnout do Z-rozsahu výseku
    // (oblouk delší než čtvrtkruh). Vzít „první v rozsahu" znamená u poloviny
    // takových oblouků vzít TU DRUHOU STRANU a nahlásit pokrytí, které tam
    // není — a to je směr, který stojí materiál. Segment sem chodí jen
    // PŘEKLENUJÍCÍ (jeden konec nad hloubkou, druhý pod), takže půlení je
    // jednoznačné.
    const zAtDepth = (s, X) => {
      const zLo = Math.min(s.z1, s.z2), zHi = Math.max(s.z1, s.z2);
      const clamp = (z) => Math.max(zLo, Math.min(zHi, z));
      if (s.type === 'arc' && Number.isFinite(s.startAngle) && Number.isFinite(s.endAngle)) {
        const at = (t) => {
          const a = s.startAngle + (s.endAngle - s.startAngle) * t;
          return { x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r };
        };
        let lo = 0, hi = 1;
        const above0 = at(0).x > X;
        if (above0 === (at(1).x > X)) return null;      // neprotíná
        for (let i = 0; i < 32; i++) {
          const m = (lo + hi) / 2;
          if ((at(m).x > X) === above0) lo = m; else hi = m;
        }
        return clamp(at((lo + hi) / 2).z);
      }
      const dx = s.x2 - s.x1;
      if (Math.abs(dx) < 1e-9) return null;
      return clamp(s.z1 + (X - s.x1) / dx * (s.z2 - s.z1));
    };
    let coverLo = null, coverHi = null;
    for (let k = leadOut.length - 1; k >= 0; k--) {
      const s = leadOut[k];
      const above1 = s.x1 > currentX + 0.02, above2 = s.x2 > currentX + 0.02;
      if (above1 && above2) break;                 // celý nad vrstvou — nic nedobral
      let lo, hi;
      if (!above1 && !above2) {
        lo = Math.min(s.z1, s.z2); hi = Math.max(s.z1, s.z2);
      } else {
        const zc = zAtDepth(s, currentX);
        if (zc === null) break;
        const zIn = above1 ? s.z2 : s.z1;          // konec, který leží na hloubce/pod ní
        lo = Math.min(zc, zIn); hi = Math.max(zc, zIn);
      }
      coverLo = coverLo === null ? lo : Math.min(coverLo, lo);
      coverHi = coverHi === null ? hi : Math.max(coverHi, hi);
      if (above1 || above2) break;                 // za průsečíkem už dojezd vrstvu nedobral
    }
    if (coverLo !== null) {
      for (const q of intervals) {
        // Tolerance je `dzScan`, ne epsilon: začátek intervalu a konec rampy
        // dojezdu vznikají KAŽDÝ JINOU cestou (sken × `findRampOutTarget`,
        // v booleovské větvi navíc z polygonu zbytku), takže na téže hraně
        // sedí o mikrometry vedle — na `part-8` o 1,2 µm, a scan-line větev
        // duplicitu zahodila, kdežto booleovská ne. Zbytek nad dojezdem je
        // kratší než krok skenu, takže by stejně nikdy nebyl vlastním
        // intervalem; dobere ho dojezd hlubší vrstvy jako každý jiný schod.
        if (q === iv || q.zStart > coverHi + dzScan || q.zStart <= coverLo + 1e-6) continue;
        // Zbytek pod dojezdem zůstává intervalu; dobraný celý → `zStart`
        // dosedne na `zEnd` a smyčka ho vynechá (filtr `< dzScan`).
        q.zStart = coverLo <= q.zEnd + dzScan ? q.zEnd : coverLo;
        // ZAČÁTEK UŽ NELEŽÍ NA KONTUŘE. Posunul ho DOJEZD, ne geometrie —
        // kontura v novém `zStart` může být dávno POD hloubkou vrstvy
        // (tady byla o 4,3 mm). Nájezd po kontuře do takového bodu vede pod
        // vrstvu a `clipLeadInToDepth` z něj nenechá nic; značka dovolí
        // `pocketPass.js` zkrátit trasu tam, kde kontura hloubku opouští,
        // místo aby se vrstva zahodila (viz tam).
        q.leadOutCoveredTo = coverLo;
      }
    }
    if (leadOut.length > 0) passObj.contourLeadOut = leadOut;
  }
  // ── SVISLÝ SJEZD ZE VZDUCHU: ZASTAVIT VYSOKO, PAK RAMPA (25. 9. 2026) ─────
  // Vjezd bez rampy i bez nájezdu po kontuře sjíždí na hloubku SVISLE. Pravidla
  // uživatele: offsetová čára polotovaru JE začátek polotovaru (spodek nosu
  // pod ni svisle nesmí) a držák nesmí vjet do polotovaru ANI O KOUSEK —
  // `ENTRY_FIT_TOL` (0,5 mm²) tu pouštěl 0,36 mm² do šikminy vpravo (úsek 3,
  // `G1 X17.166`, v simulaci červeně). Sjezd se proto zastaví tam, kde je držák
  // volný a spodek nosu nad čarou, a na hloubku se jde rampou pod úhlem
  // zanoření doleva. Nevejde-li se (víc než vrstva, stěna, držák na rampě),
  // vrstva se vynechá — menší úběr je v pořádku, kolize ne.
  if (!passObj.ramp && !passObj.contourLeadIn && !entryRampIsPlunge) {
    // ZAČÁTEK VE VZDUCHU (9. 12. 2026, pravidlo 5): interval plánovací
    // siluety může začínat daleko před materiálem téže hloubky (kapsa odlitku
    // zleva: vrstva X26,529 od levé stěny kapsy Z~160, materiál až od Z196).
    // Nájezd se pak hlídal u levé stěny, držák vynutil šikmou rampu vzduchem
    // (`N370` 4,7 mm posuvem) a zbytek vzduchu přejela emise rychloposuvem.
    // Kde se nos offsetové čáry polotovaru aspoň 3 mm nedotkne, vrstva začne
    // až u prvního dotyku — jako vrstva pravidla 7 (rule7Layers.js `floorMat`).
    trimAirStart(passObj, offsetStockTopXAtZ, noseLiftX || 0);
    const STRICT = 0.01;
    // Sjíždí se o NÁJEZD vpravo od začátku průchodu (Vůle Z + R, viz
    // rapidStopZ v gcodeEmit.js) a k materiálu se přijede posuvem — tam
    // stojí držák, tam se tedy hlídá.
    // Kulatá (klíč `approachFromNoseContact`): jen Vůle Z, R už je v zStart.
    const approachDz = entryApproachDz(prms);
    const z0 = passObj.zStart + approachDz, R = anchorLiftX || 0;
    const top = offsetStockTopXAtZ(z0 + 0.01);
    const bandTop = top !== null ? top + R : -Infinity;
    const areaAt = (x) => residEntryArea({ x, zStart: z0, zEnd: z0, ramp: { x0: x, z0 } }, [], Infinity);
    const inBand = bandTop > currentX + 0.01;
    const holderHit = areaAt(currentX) > STRICT;
    if (inBand || holderHit) {
      let xFree = currentX;
      if (holderHit) {
        let lo = currentX, hi = currentX + step;
        if (areaAt(hi) > STRICT) { skipCounters.plungeForbidden++; skipCounters.zones?.push({ kind: 'plungeForbidden', zLo: Math.min(iv.zStart, iv.zEnd), zHi: Math.max(iv.zStart, iv.zEnd), x: currentX }); return; }
        for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (areaAt(m) > STRICT) lo = m; else hi = m; }
        xFree = hi;
      }
      const x0 = Math.max(xFree, bandTop);
      const zS = z0 - (x0 - currentX) / effPlungeTanL;
      const cand = { x: currentX, zStart: zS, zEnd: passObj.zEnd, ramp: { x0, z0 } };
      const matTop = top !== null ? top + (noseLiftX || 0) : x0;   // materiál, ne vzduch nad ním
      if (matTop - currentX > step + 0.05 || !(zS > passObj.zEnd + 0.05)
          || residEntryArea(cand, [], Infinity) > STRICT
          || holderFitAreaAlong(cand) > HOLDER_FIT_TOL) {
        skipCounters.plungeForbidden++; skipCounters.zones?.push({ kind: 'plungeForbidden', zLo: Math.min(iv.zStart, iv.zEnd), zHi: Math.max(iv.zStart, iv.zEnd), x: currentX });
        return;
      }
      passObj.ramp = { x0, z0 };
      passObj.zStart = zS;
      passObj.entryRangeRamp = true;
      passObj.rampAllFeed = true;
    }
  }
  if (rampedCorner) rampedOutCorners.push(rampedCorner);
  passes.push(passObj);
  // Schodová evidence (Fáze 3a): JEN ZKRÁCENÉ konce. Nezkrácený
  // průchod končí na stěně offsetu — ta už je v siluetě zakázané
  // oblasti a evidovat ji znovu by přes bbox držáku falešně škrtala
  // vzdálené intervaly (např. pásy u čela). Zkrácený konec ale nechal
  // stát materiál NAD siluetou — hlubší průchody podle něj drží
  // levou hranu držáku před schodem.
  // Nezkrácený průchod schod nezakládá (konec na stěně offsetu už je v siluetě),
  // ale klíny mělčích vrstev nad sebou ubírá (toolEnvelope.js, 3. 12. 2026).
  if (holderClampZEnd && holderClampZEnd.noteMainEnd) {
    holderClampZEnd.noteMainEnd(currentX, currentX + step, iv.zEnd, passObj.zStart ?? iv.zStart, !!iv.holderClamped);
  }
  return;
}
