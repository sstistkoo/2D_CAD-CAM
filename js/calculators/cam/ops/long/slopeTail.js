// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – tenká poslední vrstva po svahu pod úhlem zanoření        ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Audit CAM 29. 11. 2026 (pravidla 3 a 14: „poslední, tenčí vrstva se udělá
// vždy", „řetěz pokračuje pod úhlem zanoření až dolů a vezme i zbytek").
// Svah kontury skloněný nejvýš pod úhlem zanoření (kužel na volném konci,
// stoupající dno) pod poslední vrstvou: další hloubka žebříku o ap níž tam
// už nemá materiál (začala by za koncem polotovaru nebo za stěnou), takže
// klín mezi poslední vrstvou a offsetem dílu — tenčí než ap — zůstal stát
// bez varování:
//  - part-13-zleva-flange Z474–482 (až 1,7 mm): kužel 15° na volném konci,
//    řetěz ramp X95,9 → 55,9 končí, X50,9 by začínala za polotovarem Z483;
//  - part-10-zapich-casting Z59–67 (až 1,9 mm): dno stoupá pod 15°.
// Uzavírací krok řetězu v roughLong (`finalPass`) tyhle případy nezná —
// běží jen u řetězu od hranice rozsahu (`entryRampAnchor`).
//
// Za takovou vrstvu se vloží uzavírací krok: rampa z její hladiny po offsetu
// dílu dolů (vjezd po stěně od mělčí vrstvy, pravidlo 10/1 — nad začátkem je
// vybráno), na hloubce konce rampy pak průchod do konce rozsahu vrstvy, kam
// offset dovolí. Bere nejvýš jednu vrstvu (pravidlo 3; hlubší klín vezme
// další krok pod tímhle), ne strměji než úhel
// zanoření (pravidlo 6), rampa ani průchod nesmí pod offset (`clearOf`)
// a musí projít držák (`holderBad`, pravidlo 2). Pokrytý klín (hlubší průchod
// přes většinu jeho rozsahu) se nechá být. Upichovák ne (široké tělo plátku
// tu nikdo nehlídá — viz `bodyZ` v pocketPass.js); volá se jen mimo něj.

import { segAt } from './leadOutHead.js';

const H = 0.25;

/**
 * @param {object} o
 * @param {Array<object>} o.passes        průchody (mění se na místě — vloží se za vrstvu)
 * @param {number} [o.from]               první index, který se prochází
 * @param {number} o.step                 ap
 * @param {number} o.plungeTan            tan(úhel zanoření)
 * @param {(z:number) => number|null} o.offsetXAt  offset dílu (hloubka v soustavě průchodů)
 * @param {((z:number) => number|null)|null} [o.stockTopAt]  offsetová čára polotovaru (pravidlo 9)
 * @param {(x0:number,z0:number,x1:number,z1:number) => boolean} o.clearOf  přímka mimo konturu
 * @param {(p:object) => boolean} o.holderBad   držák se nevejde (vjezd i průchod)
 * @param {Array<{zLo:number,zHi:number,x:number}>} [o.avoidZones]  dna, kam se držák nevejde
 *   (`pocketHolder` z pocketPass.js) — tam se uzavírací krok nevkládá
 * @param {boolean} [o.leadOut]  bez schodků: krok, který skončí o stoupající offset,
 *   dojede po něm nahoru na hladinu vrstvy (`wallLeadOut`)
 * @param {number} [o.minX]  dno pásu 📐 X min v soustavě průchodů (mez + plátek pod dráhou):
 *   krok pod ním se nevkládá (u4-CL, ap 5: krok X 28,821 pod dnem 29,499)
 * @returns {number} počet vložených průchodů
 */
export function addSlopeTails({ passes, from = 0, step, plungeTan, offsetXAt, stockTopAt = null, clearOf, holderBad, avoidZones = [], leadOut = false, minX = -Infinity }) {
  if (!(step > 0) || !(plungeTan > 0) || typeof offsetXAt !== 'function') return 0;
  // Tolerance sklonu: svah přesně pod úhlem zanoření (kužel 15° při 15°).
  const tanMax = Math.tan(Math.atan(plungeTan) + 0.25 * Math.PI / 180);
  let added = 0;
  wallLeadIns({ passes, from, step, tanMax, offsetXAt, stockTopAt, clearOf, holderBad });
  // Dvě kola. Druhé (`beyond`) zkouší pod VLOŽENÝMI kroky i cíle dál po dně
  // (`tailTargets`) — až po prvním, aby `takenBefore` viděl všechny kroky
  // prvního kola (jinak by krok pod krokem zdvojil pozdější krok na dno a ten
  // jel vzduchem — lathe-left-neutral-holder-front-dn, P5 23 mm).
  for (const beyond of [false, true]) {
    for (let i = from; i < passes.length; i++) {
      const p = passes[i];
      if (!p || p.type !== 'long' || !Number.isFinite(p.x)
          || !Number.isFinite(p.zStart) || !Number.isFinite(p.zEnd)) continue;
      if (beyond && !p.slopeTail) continue;
      // Úseky na hladině vrstvy: tělo a vodorovné kusy dojezdu po kontuře
      // (dojezd oříznutý na hloubku vrstvy — part-10 Z69,4 → 60).
      const runs = [{ zS: p.zStart, zE: p.zEnd }];
      for (const s of p.contourLeadOut || []) {
        if (s && s.type === 'line' && Math.abs(s.x1 - p.x) < 1e-3 && Math.abs(s.x2 - p.x) < 1e-3 && Math.abs(s.z2 - s.z1) > 0.5)
          runs.push({ zS: s.z1, zE: s.z2 });
      }
      const add = [];
      for (const run of runs) {
        const c = tailCandidate(p.x, run, { passes, step, plungeTan, tanMax, offsetXAt, stockTopAt, clearOf, beyond, leadOut });
        if (c && !holderBad(c) && !inAvoid(c, avoidZones, step) && !layerBetween(c, p, passes) && !(c.x < minX - 0.005)) add.push(c);
      }
      if (add.length === 0) continue;
      // KROK POD KROKEM (11. 12. 2026): vložený krok, pod jehož tělem vznikl
      // další krok, který dojede až na konec téhož těla, skončí tam, kde ten
      // další začíná rampou, a naváže bez odjezdu (vloží se hned za něj).
      // Jinak by tělo nad dnem zůstalo tenkou vrstvou uprostřed (pravidlo 3:
      // tenčí jen poslední) — úsek 6 zleva: X9,763 nad dnem X7,764 Z167…204.
      // Konec smí být kratší nejvýš o hloubku kroku pod krokem (schod u šikmé
      // meze, 20. 12. 2026): ap 2,5 úsek 6 DN — X10,245 do Z190,584 nad krokem
      // X8,264 do Z189,584 zůstal tenkou vrstvou 0,47 mm.
      const c0 = add[0];
      const chain = p.slopeTail && add.length === 1 && !p.noRetract && Math.abs(c0.zEnd - p.zEnd) < Math.max(H, p.x - c0.x + H)
        && Math.abs(c0.ramp.x0 - p.x) < 1e-6 && (c0.ramp.z0 - p.zStart) * (p.zEnd - c0.ramp.z0) >= 0;
      // Vložené kroky se procházejí taky: klín hlubší než ap vezme další
      // uzavírací krok pod tímhle (každý nejvýš o ap, pravidlo 3).
      // Za navazující řetěz (další průchod počítá s nástrojem na konci tohohle:
      // bez odjezdu, přejezd v kapse, dočištění) — jinak sjede kolmo a vzduchem.
      let j = i + 1;
      if (chain) { p.zEnd = c0.ramp.z0; p.noRetract = true; } else {
        while (j < passes.length && passes[j] && (passes[j - 1].noRetract || passes[j].pocketReposition
            || passes[j].pocketClean || passes[j].rampFeedFrom || passes[j].cleanApproach)) j++;
      }
      passes.splice(j, 0, ...add);
      added += add.length;
    }
  }
  if (added > 0) { dropStepsBeforeLayer(passes, from); dropSameDepthLayers(passes, from); }
  return added;
}

/**
 * Mezi vrstvou a krokem pod ní leží jiná vrstva (ne krok po svahu), která
 * projede většinu rozsahu kroku (ap 5 + přídavek X 0,1, u4-CL, 24. 12. 2026:
 * krok X 29,716 → 29,016 po svahu Z 21…17 a za ním vrstva X 29,499 u 📐 X min
 * Z 28,8…16,3 jela 0,14 mm nad vybraným — tenká vrstva uprostřed, pravidlo 3).
 * Klín mezi vrstvami vezme ta vrstva, zbytek pod ní krok pod ní.
 */
function layerBetween(c, p, passes) {
  const cLo = Math.min(c.zStart, c.zEnd), cHi = Math.max(c.zStart, c.zEnd), len = cHi - cLo;
  if (!(len > 1e-6)) return false;
  return passes.some(q => q && q !== p && q.type === 'long' && !q.slopeTail && Number.isFinite(q.x)
    && Number.isFinite(q.zStart) && Number.isFinite(q.zEnd)
    && q.x > c.x + 0.1 && q.x < p.x - 0.05   // vrstva o ≤ 0,1 výš = táž hloubka (ap 1, u9 DN: 0,05)
    && Math.min(cHi, Math.max(q.zStart, q.zEnd)) - Math.max(cLo, Math.min(q.zStart, q.zEnd)) >= 0.5 * len);
}

/**
 * Běžná vrstva, kterou na TÉŽE hloubce už celou projel dřív vložený
 * uzavírací krok (20. 12. 2026, pravidlo 5; ap 2,5 + přídavek 0,5, úsek 8 VJ:
 * krok X 12,239 → 9,739 po svahu Z 88…103 a za ním vrstva X 9,739 Z 87,7…103
 * jela totéž vzduchem, 15 mm). Krok se nechá — pod ním navazuje další krok
 * do klínu (bez něj by klín zůstal) — a vrstva se vynechá. Jen samostatná
 * vrstva (nic na ni nenavazuje ani ona na nic) s rozsahem uvnitř kroku
 * ± 0,5 mm a stejným směrem.
 */
function dropSameDepthLayers(passes, from) {
  for (let i = passes.length - 1; i > from; i--) {
    const q = passes[i];
    if (!q || q.type !== 'long' || q.slopeTail || !Number.isFinite(q.x) || q.noRetract
        || q.pocketReposition || q.pocketClean || q.rampFeedFrom || q.cleanApproach || q.contourLeadIn) continue;
    if (passes[i - 1] && passes[i - 1].noRetract) continue;
    const next = passes[i + 1];
    if (next && (next.pocketReposition || next.pocketClean || next.rampFeedFrom || next.cleanApproach)) continue;
    const dq = Math.sign(q.zEnd - q.zStart);
    if (dq === 0) continue;
    const qLo = Math.min(q.zStart, q.zEnd), qHi = Math.max(q.zStart, q.zEnd);
    const cover = passes.slice(0, i).some(c => c && c.slopeTail && Math.abs(c.x - q.x) < 1e-3
      && Math.sign(c.zEnd - c.zStart) === dq
      && Math.min(c.zStart, c.zEnd) <= qLo + 0.5 && Math.max(c.zStart, c.zEnd) >= qHi - 0.5);
    if (cover || coveredByUnion(passes.slice(0, i), q, qLo, qHi)) passes.splice(i, 1);
  }
}

/**
 * Opačně: vložený krok, po němž jede běžná vrstva na TÉŽE hloubce s nájezdem
 * po stěně, který leží na rampě kroku nebo pod ní (25. 12. 2026, pravidlo 5;
 * ap 1,5 + přídavek 0,2, úsek 6 DN: krok X 9,714 → 8,214 rampou 37° a za ním
 * vrstva X 8,214 s nájezdem 45° jela celé dno vzduchem, 23,6 mm). Vrstva
 * vezme klín celý, krok se vynechá — jen samostatný, na nějž nic nenavazuje.
 */
function dropStepsBeforeLayer(passes, from) {
  for (let i = passes.length - 2; i >= from; i--) {
    const c = passes[i], next = passes[i + 1];
    if (!c || !c.slopeTail || !c.ramp || c.noRetract || (i > 0 && passes[i - 1] && passes[i - 1].noRetract)) continue;
    if (next && (next.pocketReposition || next.pocketClean || next.rampFeedFrom || next.cleanApproach)) continue;
    const dir = Math.sign(c.zEnd - c.zStart);
    if (dir === 0) continue;
    const loEnd = (p) => (p.contourLeadOut && p.contourLeadOut.length ? p.contourLeadOut[p.contourLeadOut.length - 1] : null);
    const cLo = loEnd(c);
    const covers = (q) => {
      if (!q || q.type !== 'long' || q.slopeTail || Math.abs(q.x - c.x) >= 1e-3 || !Array.isArray(q.contourLeadIn) || q.contourLeadIn.length === 0
          || Math.sign(q.zEnd - q.zStart) !== dir || (q.zEnd - c.zEnd) * dir < -0.05) return false;
      // Dojezd kroku musí mít i vrstva, aspoň stejně vysoko a daleko.
      const qLo = loEnd(q);
      if (cLo && !(qLo && qLo.x2 >= cLo.x2 - 0.05 && (qLo.z2 - cLo.z2) * dir >= -0.05)) return false;
      const li = q.contourLeadIn, a = li[0];
      if (li.some(s => s.type !== 'line') || (a.z1 - c.ramp.z0) * dir > 0.1 || a.x1 < c.ramp.x0 - 0.1) return false;
      // Nájezd nikde nad rampou kroku (stačí jeho vrcholy: rampa je přímá).
      const rampX = (z) => ((z - c.zStart) * dir >= 0 ? c.x : c.ramp.x0 + (c.x - c.ramp.x0) * (z - c.ramp.z0) / (c.zStart - c.ramp.z0 || 1));
      return li.every(s => (s.z2 - c.ramp.z0) * dir < 0 || s.x2 <= rampX(s.z2) + 1e-3);
    };
    if (passes.slice(i + 1).some(covers)) passes.splice(i, 1);
  }
}

/**
 * Vrstvu projel krok po svahu SPOLU s dřívějším průchodem téže hloubky
 * (± 0,1 mm, ne hlubším — tam by zůstal schod): ap 1, úsek 9, DN 23. 12. 2026 —
 * krok X 20,640 Z 35,0…39,3 a uzavírací krok X 20,690 Z 31,0…39,7, za nimi
 * vrstva X 20,640 Z 30,7…39,5 posuvem vzduchem 8,8 mm. Sjednocení jejich
 * rozsahů musí pokrýt vrstvu (± 0,5 mm) a aspoň jeden je krok po svahu.
 */
function coveredByUnion(prev, q, qLo, qHi) {
  const cs = prev.filter(c => c && c.type === 'long' && Number.isFinite(c.x) && c.x >= q.x - 1e-3 && c.x - q.x <= 0.1
    && Number.isFinite(c.zStart) && Number.isFinite(c.zEnd));
  if (!cs.some(c => c.slopeTail)) return false;
  const iv = cs.map(c => [Math.min(c.zStart, c.zEnd), Math.max(c.zStart, c.zEnd)]).sort((a, b) => a[0] - b[0]);
  let reach = qLo + 0.5;
  for (const [lo, hi] of iv) { if (lo > reach) break; reach = Math.max(reach, hi); }
  return reach >= qHi - 0.5;
}

/**
 * Uzavírací krok pod úsekem `run` hladiny `x` (nebo null): klín tenčí než ap,
 * nepokrytý hlubším průchodem, rampa nejvýš pod úhlem zanoření.
 */
function tailCandidate(x, run, { passes, step, plungeTan, tanMax, offsetXAt, stockTopAt, clearOf, beyond = false, leadOut = false }) {
  const dir = Math.sign(run.zE - run.zS);
  if (dir === 0) return null;
  const t = tailOf(x, run.zS, run.zE, dir, offsetXAt);
  // Hlubší zbytek (víc než 1,5 ap) není tenká poslední vrstva, ale věc
  // žebříku hloubek (lathe-left-hump-first Z865–896: 30 mm rampa vzduchem).
  if (!t || t.depth < 0.3 || t.depth > 1.5 * step + 0.05) return null;
  // Cíl rampy: co nejdál (nejhlouběji) po svahu, kam sklon i offset pustí.
  // Rampa nejvýš pod úhlem zanoření — začátek klínu leží kousek nad
  // offsetem (mřížka), tětiva k offsetu by vyšla strměji; pak cíl jen
  // o tan·délka pod hladinu (nad offsetem zůstane setina–desetina).
  // Cíle po svahu (od nejnižšího bodu zpět), pak DÁL PO DNĚ: rampa z hrany
  // sražení na začátek dna tětivou škrtne vypuklý roh nahoře (odlitek
  // uživatele 11. 12. 2026, úsek 6 zleva, MVJNR: krok X9,763 → 7,764 přes
  // sražení Z164,2…167,4 zamítnut, dno X7,744 Z167…204 zůstalo 2 mm nad
  // přídavkem). Delší rampa na dno za rohem je mírnější a roh mine.
  const targets = tailTargets(t, run, dir, offsetXAt, beyond);
  for (const zb of targets) {
    const ob = offsetXAt(zb);
    if (ob === null) continue;
    const xb = Math.max(ob + 0.02, x - plungeTan * Math.abs(zb - t.za), x - step);
    // Cíl za `zMin` (po dně) jen tam, kde rampa dosedne na dno nebo vezme
    // celé ap — jinak by vznikla tenká mezivrstva nad dnem (pravidlo 3).
    if (beyond && dir * (zb - t.zMin) > 0 && xb > Math.max(ob + 0.02, x - step) + 1e-9) continue;
    if (!(x - xb > 0.05) || (x - xb) / Math.abs(zb - t.za) > tanMax) continue;
    if (!clearOf(x, t.za, xb, zb)) continue;
    // Průchod na hloubce xb do konce úseku, kam offset dovolí.
    let ze = zb, wall = false;
    for (let z = zb + dir * H; dir * (run.zE - z) >= -1e-9; z += dir * H) {
      const o2 = offsetXAt(z);
      if (o2 !== null && o2 > xb + 1e-3) { wall = true; break; }
      ze = z;
    }
    // Zbytek mřížky do konce úseku jen tam, kde nestojí stěna (jinak by ji
    // `clearOf` zamítl a s ní celý krok).
    if (!wall && dir * (run.zE - ze) < H) ze = run.zE;
    if (!clearOf(xb, zb, xb, ze)) continue;
    const c = { type: 'long', x: xb, zStart: zb, zEnd: ze, blocked: true,
      ramp: { x0: x, z0: t.za }, entryRangeRamp: true, slopeTail: true };
    // Klín už vzal jiný pohyb (tělo, rampa, jízda po kontuře hlouběji než
    // tenhle krok) — vrstva, která nic neubere, se nevydá (pravidlo 9).
    // Ve druhém kole (`beyond`) bere klín i průchod na TÉŽE hloubce (krok na
    // dno pod jiným průchodem, lathe-left-neutral-holder-front-dn X7,764).
    // V prvním kole stačí průchod o 0,01 mm níž: krok leží o 0,02 nad offsetem
    // (`ob + 0.02`), dno kapsy přesně na něm — s rezervou 0,05 se nezapočetlo
    // a krok jel celé dno vzduchem (odlitek, úsek 6, VJ, ap 2,5: X8,264 nad X8,244).
    if (takenBefore(c, passes, beyond ? -0.05 : 0.01)) return null;
    // Nad dráhou kroku musí stát polotovar (offsetová čára polotovaru JE
    // materiál, pravidlo 9) — jinak by jel vzduchem.
    if (stockTopAt && !stockAbove(c, stockTopAt)) return null;
    if (leadOut && wall) {
      const lo = wallLeadOut(xb, ze, run.zE, dir, x, offsetXAt, clearOf);
      if (lo.length > 0) c.contourLeadOut = lo;
    }
    return c;
  }
  return null;
}

/** Cíle rampy: od `zMin` zpět ke svahu; s `beyond` potom dál po dně, dokud je na `minX`. */
function tailTargets(t, run, dir, offsetXAt, beyond) {
  const out = [];
  for (let zb = t.zMin; dir * (zb - t.za) > 0.5; zb -= dir * H) out.push(zb);
  if (!beyond) return out;
  const floor = offsetXAt(t.zMin);
  if (floor === null) return out;
  for (let zb = t.zMin + dir * H; dir * (run.zE - zb) >= H; zb += dir * H) {
    const o = offsetXAt(zb);
    if (o === null || o > floor + 0.05) break;
    out.push(zb);
  }
  return out;
}

/**
 * Dno, které generátor sám zamítl kvůli držáku (`pocketHolder` — „prohlubeň
 * se nedobírá, držák se nevejde"; part-13 kapsa Z153–175). Tvrdá obálka
 * `holderClampZEnd.isForbidden` tu rozlišovat neumí: počítá s polotovarem
 * před obráběním a zakáže i konec kužele, kde se držák vejde.
 */
function inAvoid(c, zones, step) {
  const lo = Math.min(c.ramp.z0, c.zStart, c.zEnd), hi = Math.max(c.ramp.z0, c.zStart, c.zEnd);
  return zones.some(z => z && Math.min(z.zHi, hi) - Math.max(z.zLo, lo) > 0 && c.x < z.x + step);
}

/**
 * Klín pod úsekem hladiny `x` (zS → zE): od místa, kde offset klesne pod ni (`za`,
 * dopočteno lineárně), po nejnižší bod (`zMin`) před stěnou nebo koncem
 * úseku. `depth` = hladina − nejnižší offset.
 */
function tailOf(x, zS, zE, dir, offsetXAt) {
  let za = null, minX = Infinity, zMin = null, prevZ = zS, prevO = offsetXAt(zS);
  for (let z = zS + dir * H; dir * (zE - z) >= -1e-9; z += dir * H) {
    const o = offsetXAt(z);
    if (o === null) break;
    if (za === null) {
      if (o < x - 0.1) {
        // Začátek rampy 0,02 mm NAD offsetem (na něm by ho přímka „protínala").
        za = prevO !== null && prevO > o ? prevZ + (z - prevZ) * Math.min(1, Math.max(0, (prevO - (x - 0.02)) / (prevO - o))) : prevZ;
        minX = o; zMin = z;
      }
    } else {
      if (o < minX) { minX = o; zMin = z; } else if (o > minX + 0.05 || o >= x) break;
    }
    prevZ = z; prevO = o;
  }
  if (za === null) return null;
  return { za, zMin, depth: x - minX };
}

/**
 * Klín pod krokem `c` už ubral jiný pohyb: hlubší bod pohybu v klínu (± 0,5 mm),
 * nebo na většině (≥ 50 %) bodů rozsahu
 * kroku sjel některý průchod (tělo, rampa, nájezd/dojezd po kontuře — oblouk
 * jako tětiva) aspoň `below` (0,05 mm) pod dráhu kroku; záporné `below` = i na ní.
 */
function takenBefore(c, passes, below = 0.05) {
  // Dřív vložený uzavírací krok bere klín i na TÉŽE hloubce (19. 12. 2026,
  // ap 2,5 + přídavek 0,5, úsek 9 DN): kroky z vrstev X 21,64 a 21,128 vyšly
  // oba na X 20,747 a druhý jel totéž dno vzduchem (P5). Posun v X o
  // rozdíl rezerv ho počítá jako hlubší.
  const segs = [];
  for (const q of passes) {
    if (!q || q.type !== 'long' || !Number.isFinite(q.x)) continue;
    const dx = q.slopeTail && below > -0.05 ? -(below + 0.05) : 0;
    if (Number.isFinite(q.zStart) && Number.isFinite(q.zEnd)) segs.push([q.x + dx, q.zStart, q.x + dx, q.zEnd]);
    if (q.ramp && Number.isFinite(q.ramp.x0)) segs.push([q.ramp.x0, q.ramp.z0, q.x + dx, q.zStart]);
    // Oblouk po tětivách, ne jednou tětivou: dojezd po offsetu přes dno údolí
    // (G2 R 23 z X 21,6 na 22,1 přes dno X 20,75) tětivou dno minul a krok
    // na dno jel po jeho stopě vzduchem (ap 2,5, úsek 5 TG, 19. 12. 2026).
    for (const k of ['contourLeadIn', 'contourLeadOut'])
      for (const s of q[k] || []) {
        if (!s || !Number.isFinite(s.x1)) continue;
        if (s.type !== 'arc') { segs.push([s.x1 + dx, s.z1, s.x2 + dx, s.z2]); continue; }
        const n = 16;
        let a = { x: s.x1, z: s.z1 };
        for (let i = 1; i <= n; i++) {
          const b = i === n ? { x: s.x2, z: s.z2 } : segAt(s, i / n);
          segs.push([a.x + dx, a.z, b.x + dx, b.z]); a = b;
        }
      }
  }
  const pathX = (z) => {
    const { x0, z0 } = c.ramp;
    if ((z - z0) * (c.zStart - z0) >= 0 && Math.abs(z - z0) <= Math.abs(c.zStart - z0)) return x0 + (c.x - x0) * (z - z0) / (c.zStart - z0 || 1);
    return c.x;
  };
  const lo = Math.min(c.ramp.z0, c.zStart, c.zEnd), hi = Math.max(c.ramp.z0, c.zStart, c.zEnd);
  // Hlubší pohyb přímo v klínu nebo těsně u něj (dočištění kapsy na dně,
  // lathe-left-ramp-chain-valley X57,15 u Z571,2): klín patří jemu.
  if (segs.some(([x1, z1, x2, z2]) => [[x1, z1], [x2, z2]].some(([x, z]) => z > lo - 0.5 && z < hi + 0.5 && x < c.x - below))) return true;
  let n = 0, hit = 0;
  for (let z = lo + 0.25; z < hi; z += 0.5) {
    n++;
    const px = pathX(z);
    if (segs.some(([x1, z1, x2, z2]) => {
      if (z < Math.min(z1, z2) || z > Math.max(z1, z2)) return false;
      const xs = Math.abs(z2 - z1) < 1e-9 ? Math.min(x1, x2) : x1 + (x2 - x1) * (z - z1) / (z2 - z1);
      return xs < px - below;
    })) hit++;
  }
  return n > 0 && hit >= 0.5 * n;
}

/** Polotovar (offsetová čára) aspoň na 1 mm dráhy kroku nad ní o víc než 0,05 mm. */
function stockAbove(c, stockTopAt) {
  const segs = [[c.ramp.x0, c.ramp.z0, c.x, c.zStart], [c.x, c.zStart, c.x, c.zEnd]];
  let len = 0;
  for (const [x0, z0, x1, z1] of segs) {
    const n = Math.max(1, Math.ceil(Math.abs(z1 - z0) / 0.25 - 1e-9));
    for (let k = 1; k <= n; k++) {
      const z = z0 + (z1 - z0) * (k - 0.5) / n, xp = x0 + (x1 - x0) * (k - 0.5) / n, st = stockTopAt(z);
      if (st !== null && st > xp + 0.05) len += Math.abs(z1 - z0) / n;
    }
  }
  return len >= 1;
}

/**
 * DOJEZD KROKU PO STOUPAJÍCÍM DNĚ (12. 12. 2026, pravidlo 3). Krok skončí
 * tam, kde offset začne stoupat nad jeho hloubku — na zakřiveném dně drážky
 * je to hned za nejnižším bodem. Odlitek uživatele, úsek 5 (drážka R23,5,
 * PDNNN i PVJNR): krok X20,247 jel jen Z35,1…34,1 a pravá půlka dna až
 * k vrstvě X23,566 (Z23…34) zůstala až 3 mm nad přídavkem. Krok teď dojede
 * po offsetu nahoru na hladinu vrstvy `xTop` (jako dojezd bez schodků),
 * tětivami po 0,5 mm; tětiva, která by škrtla konturu (`clearOf`), dojezd
 * ukončí.
 * @returns {Array<object>} úsečky dojezdu (prázdné = žádný)
 */
function wallLeadOut(xb, ze, zLimit, dir, xTop, offsetXAt, clearOf) {
  const out = [];
  let px = xb, pz = ze;
  const DZL = 0.5;
  for (let z = ze + dir * DZL; dir * (zLimit - z) >= -1e-9; z += dir * DZL) {
    const o = offsetXAt(z);
    if (o === null || o < px - 1e-3) break;            // offset klesá: konec svahu
    let nz = z, nx = o;
    if (o >= xTop) {                                   // hladina vrstvy: dosednout přesně
      let a = pz, b = z;
      for (let k = 0; k < 30; k++) { const m = (a + b) / 2, om = offsetXAt(m); if (om !== null && om >= xTop) b = m; else a = m; }
      nz = b; nx = xTop;
    }
    if (!clearOf(px, pz, nx, nz)) break;
    out.push({ type: 'line', x1: px, z1: pz, x2: nx, z2: nz });
    px = nx; pz = nz;
    if (nx >= xTop - 1e-6) break;
  }
  return out;
}

/**
 * VJEZD PO MÍRNÉ STĚNĚ MÍSTO RAMPY Z POVRCHU (12. 12. 2026, pravidla 3 a 10).
 * Vrstva, která vjíždí rampou z povrchu polotovaru (`ramp.surfX`), nechá nad
 * stěnou za sebou klín: rampa jde pod úhlem zanoření, stěna mírněji, a mezi
 * nimi stojí polotovar tenčí než ap. Odlitek uživatele, úsek 5 (drážka
 * R23,5, levý svah ~33°): vrstva X23,566 sjela z povrchu Z49,2 a klín
 * Z47,8…52,8 zůstal až 2,3 mm nad přídavkem (PDNNN; PVJNR 1,6 mm). Kde je
 * stěna mírnější než úhel zanoření a od místa, kde se jí dotkne povrch
 * polotovaru, ji lze sjet tětivami po 0,5 mm mimo konturu (`clearOf`) a
 * nejvýš o ap (pravidlo 3), vrstva vjede po stěně (pravidlo 10, bod 1) a
 * klín vezme. Držák musí projít (`holderBad`, pravidlo 2).
 */
function wallLeadIns({ passes, from, step, tanMax, offsetXAt, stockTopAt, clearOf, holderBad }) {
  if (typeof stockTopAt !== 'function') return;
  for (let i = from; i < passes.length; i++) {
    const p = passes[i];
    if (!p || p.type !== 'long' || !p.ramp || !Number.isFinite(p.ramp.surfX) || p.contourLeadIn
        || p.pocketReposition || p.rampFeedFrom || p.emitChainFrom || p.noRetract
        || !Number.isFinite(p.x) || !Number.isFinite(p.zStart) || !Number.isFinite(p.zEnd)) continue;
    const dir = Math.sign(p.zEnd - p.zStart);
    if (dir === 0) continue;
    const r = p.ramp;
    // Kde offset dosedne na hloubku vrstvy (začátek těla po stěně).
    const o0 = offsetXAt(p.zStart);
    if (o0 === null || Math.abs(o0 - p.x) > 0.3) continue;
    // Zpět po stěně (proti směru řezu) až tam, kde se jí dotkne materiál nad
    // ní: polotovar, nejvýš hladina mělčí vrstvy, ze které rampa začíná (`r.x0`).
    const pts = [{ x: Math.max(o0, p.x), z: p.zStart }];
    let gap = 0, ok = false;
    for (let z = p.zStart - dir * 0.5, k = 0; k < 80; z -= dir * 0.5, k++) {
      const o = offsetXAt(z), st0 = stockTopAt(z);
      if (o === null || st0 === null) break;
      const st = Math.min(st0, r.x0);
      if (o < pts[pts.length - 1].x - 1e-3) break;            // stěna nestoupá
      if (st <= o + 0.05) {                                     // materiál končí na stěně
        const prev = pts[pts.length - 1];
        let a = prev.z, b = z;                                  // dosednout přesně na hladinu
        for (let n = 0; n < 30; n++) {
          const m = (a + b) / 2, om = offsetXAt(m), sm = stockTopAt(m);
          if (om !== null && sm !== null && om >= Math.min(sm, r.x0) - 0.05) b = m; else a = m;
        }
        const ob = offsetXAt(b);
        if (ob === null || ob - p.x > step + 0.05) break;       // víc než ap
        pts.push({ x: ob, z: b });
        ok = true; break;
      }
      if (o - p.x > step + 0.05) break;                         // víc než ap
      pts.push({ x: o, z });
      gap = Math.max(gap, st - o);
    }
    if (!ok || gap < 0.3 || pts.length < 3) continue;
    const top = pts[pts.length - 1];
    // Jen když rampa klín opravdu nechá: povrch na stěně leží za jejím začátkem.
    if (dir * (r.z0 - top.z) < 0.5) continue;
    pts.reverse();
    const li = [];
    let bad = false;
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      if (Math.abs(a.x - b.x) / Math.abs(a.z - b.z) > tanMax || !clearOf(a.x, a.z, b.x, b.z)) { bad = true; break; }
      li.push({ type: 'line', x1: a.x, z1: a.z, x2: b.x, z2: b.z });
    }
    if (bad || li.length === 0) continue;
    const last = li[li.length - 1];
    last.x2 = p.x;
    const c = { ...p, contourLeadIn: li };
    delete c.ramp; delete c.rampAllFeed; delete c.entryRangeRamp;
    if (holderBad(c)) continue;
    p.contourLeadIn = li;
    p.wallLeadIn = true;
    delete p.ramp; delete p.rampAllFeed; delete p.entryRangeRamp;
  }
}
