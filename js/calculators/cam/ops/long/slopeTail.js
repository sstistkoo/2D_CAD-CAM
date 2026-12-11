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
 * @returns {number} počet vložených průchodů
 */
export function addSlopeTails({ passes, from = 0, step, plungeTan, offsetXAt, stockTopAt = null, clearOf, holderBad, avoidZones = [] }) {
  if (!(step > 0) || !(plungeTan > 0) || typeof offsetXAt !== 'function') return 0;
  // Tolerance sklonu: svah přesně pod úhlem zanoření (kužel 15° při 15°).
  const tanMax = Math.tan(Math.atan(plungeTan) + 0.25 * Math.PI / 180);
  let added = 0;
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
        const c = tailCandidate(p.x, run, { passes, step, plungeTan, tanMax, offsetXAt, stockTopAt, clearOf, beyond });
        if (c && !holderBad(c) && !inAvoid(c, avoidZones, step)) add.push(c);
      }
      if (add.length === 0) continue;
      // KROK POD KROKEM (11. 12. 2026): vložený krok, pod jehož tělem vznikl
      // další krok, který dojede až na konec téhož těla, skončí tam, kde ten
      // další začíná rampou, a naváže bez odjezdu (vloží se hned za něj).
      // Jinak by tělo nad dnem zůstalo tenkou vrstvou uprostřed (pravidlo 3:
      // tenčí jen poslední) — úsek 6 zleva: X9,763 nad dnem X7,764 Z167…204.
      const c0 = add[0];
      const chain = p.slopeTail && add.length === 1 && !p.noRetract && Math.abs(c0.zEnd - p.zEnd) < H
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
  return added;
}

/**
 * Uzavírací krok pod úsekem `run` hladiny `x` (nebo null): klín tenčí než ap,
 * nepokrytý hlubším průchodem, rampa nejvýš pod úhlem zanoření.
 */
function tailCandidate(x, run, { passes, step, plungeTan, tanMax, offsetXAt, stockTopAt, clearOf, beyond = false }) {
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
    if (takenBefore(c, passes, beyond ? -0.05 : 0.05)) return null;
    // Nad dráhou kroku musí stát polotovar (offsetová čára polotovaru JE
    // materiál, pravidlo 9) — jinak by jel vzduchem.
    if (stockTopAt && !stockAbove(c, stockTopAt)) return null;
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
  const segs = [];
  for (const q of passes) {
    if (!q || q.type !== 'long' || !Number.isFinite(q.x)) continue;
    if (Number.isFinite(q.zStart) && Number.isFinite(q.zEnd)) segs.push([q.x, q.zStart, q.x, q.zEnd]);
    if (q.ramp && Number.isFinite(q.ramp.x0)) segs.push([q.ramp.x0, q.ramp.z0, q.x, q.zStart]);
    for (const k of ['contourLeadIn', 'contourLeadOut'])
      for (const s of q[k] || []) if (s && Number.isFinite(s.x1)) segs.push([s.x1, s.z1, s.x2, s.z2]);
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
    const n = Math.max(1, Math.ceil(Math.abs(z1 - z0) / 0.25));
    for (let k = 1; k <= n; k++) {
      const z = z0 + (z1 - z0) * (k - 0.5) / n, xp = x0 + (x1 - x0) * (k - 0.5) / n, st = stockTopAt(z);
      if (st !== null && st > xp + 0.05) len += Math.abs(z1 - z0) / n;
    }
  }
  return len >= 1;
}
