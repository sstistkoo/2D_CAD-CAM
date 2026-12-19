// ╔══════════════════════════════════════════════════════════════╗
// ║  CIK CAK — údolí pod čarou zanoření uvnitř úseku               ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Uživatel 4. 11. 2026 (karusel po X, údolí mezi hrby): „cik cak metoda pro
// kulatý plátek by měla jet, že přijede ke konci a zanoří se pod úhlem 45°
// a jede na druhou stranu, kde zas zanořuje pod 45°. A dojíždí se ke konci,
// i když se tam bude na chvilku překračovat."
//
// Podélné hrubování bere údolí za hrbem, jehož čára zanoření skončí na
// kontuře (hranice úseku tam nevznikne), řetězem vrstev: každá vjede rampou
// po čáře zanoření a jede jen doleva. U strmé stěny hrbu tak zůstane klín
// mezi čarou zanoření a stěnou. Tady se takový řetěz nahradí stejným
// průchodem cik cak jako spodek u hranice úseku (ops/zigzagFloor.js):
// vrstva od stěny ke stěně (vpravo až ke skutečné stěně, přes čáru
// zanoření), na konci rampa pod úhlem zanoření o ap níž, další vrstva
// opačným směrem. Jen strategie Cik cak (ops/zigzagRough.js).

import { wallFinders, zigzagFromLayers, buildZigzag, sidePocket } from './zigzagFloor.js';
import { maxXAt } from '../passHelpers.js';

const EPS = 0.05;

// Začátek vjezdu u předchozí vrstvy: X přesně, podél vrstvy do 1 mm (rampa
// řetězu začíná kousek vedle začátku mělčí vrstvy).
const near = (x1, z1, x2, z2) => Math.abs(x1 - x2) < EPS && Math.abs(z1 - z2) < 1;

/** Vjezd vrstvy: vjezd po stěně jednou přímkou, nebo rampa (`ramp`). */
function leadInSeg(p) {
  const li = p && p.contourLeadIn;
  if (Array.isArray(li) && li.length === 1 && li[0] && li[0].type === 'line') return li[0];
  if (p && p.ramp && Number.isFinite(p.ramp.x0) && Number.isFinite(p.ramp.z0) && !p.contourLeadIn) {
    return { type: 'line', x1: p.ramp.x0, z1: p.ramp.z0, x2: p.x, z2: p.zStart };
  }
  return null;
}

/** Vjezd vrstvy jednou přímkou dolů pod úhlem zanoření (rampa po čáře zanoření). */
function plungeLeadIn(p, tanA) {
  if (!p || p.type !== 'long' || !Number.isFinite(p.x) || !(p.zStart > p.zEnd + 0.5)) return null;
  const s = leadInSeg(p);
  if (!s) return null;
  // Rampa ke stěně (zigzagWallStart.js `towardWall`): vrstva začíná na stěně.
  if (p.wallToward && s.x1 - s.x2 > EPS) return s;
  const dx = s.x1 - s.x2, dz = s.z1 - s.z2;
  if (!(dx > EPS) || !(dz > EPS)) return null;
  return Math.abs(dx / dz - tanA) <= 0.02 * Math.max(tanA, 1) ? s : null;
}

/** Zvedne se offset za stěnou `b` (do `reach`) nad výšku `xLim`? */
/**
 * Klín nad pásmem u pravé stěny: vrstva těsně nad řetězem (do 3 ap nad jeho
 * začátkem `xTop`) začíná vlevo od stěny `b` a mezi jejím začátkem (rampa
 * nebo vjezd) a stěnou na její výšce stojí materiál. Vrstvy, které stěnu
 * přejely (začínají za ní), se nepočítají — nad nimi je ubráno.
 * Se známým polotovarem (`mat`) je klín jen tam, kde nad výškou vrstvy
 * opravdu stojí materiál a nevzal ho cik cak (obrácené vrstvy): soustruh
 * 6. 11. 2026, celý program — v kapse odlitku S15–S18 byl „klín" vzduch
 * a cik cak skončil na čáře zanoření, pod ní zůstalo 8 mm.
 */
function wedgeAbove(passes, W, xTop, step, zMin, b, reach, mat = null) {
  for (const q of passes) {
    if (!q || q.type !== 'long' || !Number.isFinite(q.x)) continue;
    if (!(q.x > xTop + EPS) || q.x > xTop + 3 * step + EPS) continue;
    const li = Array.isArray(q.contourLeadIn) && q.contourLeadIn[0];
    const zs = Math.max(q.zStart, q.ramp && Number.isFinite(q.ramp.z0) ? q.ramp.z0 : -Infinity,
      li && Number.isFinite(li.z1) ? li.z1 : -Infinity);
    if (!(zs < b - EPS) || zs < zMin) continue;
    const w = W.wallRight(q.x, zs, zs + reach + 50);
    if (w !== null && w - zs > 1 && (!mat || mat(q.x, zs, w))) return true;
  }
  return false;
}

/** Další člen řetězu: vrstva o nejvýš ~ap níž, vjezd začíná na začátku nebo konci předchozí. */
function nextMember(passes, from, prev, step) {
  for (let i = from; i < passes.length; i++) {
    const q = passes[i];
    if (!q || q.type !== 'long' || !Number.isFinite(q.x)) continue;
    const dx = prev.x - q.x;
    if (dx < EPS || dx > 1.6 * step) continue;
    const li = (Array.isArray(q.contourLeadIn) && q.contourLeadIn[0]) || leadInSeg(q);
    if (!li || !Number.isFinite(li.x1)) continue;
    if (near(li.x1, li.z1, prev.x, prev.zStart) || near(li.x1, li.z1, prev.x, prev.zEnd)) return i;
    // Vjezd posunutý ke stěně (zigzagWallStart.js): rampa začíná u stěny na
    // výšce předchozí vrstvy, kousek za jejím začátkem (šikmá stěna).
    if (q.wallStart && Math.abs(li.x1 - prev.x) < EPS && li.z1 >= prev.zStart - 1 && li.z1 - prev.zStart <= 2 * step) return i;
    // Rampa ke stěně začíná v záběru předchozí vrstvy (šikmá stěna strmější než zanoření).
    if (q.wallToward && Math.abs(li.x1 - prev.x) < EPS && li.z1 <= prev.zStart + 1 && li.z1 >= prev.zEnd - 1) return i;
    // Rampa z čáry zanoření uvnitř záběru předchozí vrstvy (karusel Od středu,
    // díl (11), kapsa 14–13: vrstvy od Z116 vjížděly z X172, X178… a jely jen
    // doprava — levá část u čela 15–14 zůstala neobrobená, N1520).
    if (Math.abs(li.x1 - prev.x) < EPS && li.z1 < prev.zStart - 1 && li.z1 > prev.zEnd + 1) return i;
  }
  return -1;
}

/**
 * Nahradí řetězy vrstev zanořených po čáře zanoření průchody cik cak.
 * @param {object} o { passes, start, raw, step, tanA, zHi, noSteps }
 *   raw — offset bez čar zanoření; zHi — konec rozsahu na straně začátku
 *   obrábění (stěna vpravo se za ním nehledá)
 * @returns {number} počet nahrazených vrstev
 */
export function valleyZigzag({ passes, start = 0, raw, step, tanA, zLo = -Infinity, zHi = Infinity, noSteps = false, stock = null, noseR = 0 }) {
  if (!Array.isArray(passes) || !raw || !(step > 0) || !(tanA > 0)) return 0;
  const W = wallFinders(raw);
  const mat = Array.isArray(stock) && stock.length ? standingMaterial(passes, stock, noseR, step) : null;
  const reach = 4 * step / Math.max(tanA, 0.2) + 2;
  let total = 0;
  for (let i0 = start; i0 < passes.length; i0++) {
    const s0 = plungeLeadIn(passes[i0], tanA);
    if (!s0) continue;
    const grp = [i0];
    for (let j = nextMember(passes, i0 + 1, passes[i0], step); j >= 0; j = nextMember(passes, j + 1, passes[j], step)) grp.push(j);
    if (grp.length < 2) continue;
    // Vrstvy mezi stěnami: vlevo musí stát stěna (údolí — s volnem vlevo
    // se bere obrácená vrstva, ops/zigzagReverse.js), vpravo stěna hrbu
    // v rozsahu. Tenký zbytek u dna (< 1 mm mezi stěnami) zůstane, jak byl.
    const layers = [], used = [];
    let wedged = false;   // klín nad vrstvou leží i nad všemi hlubšími
    for (const j of grp) {
      const p = passes[j];
      // Vrstva končící na dolní mezi rozsahu (hranice úseku, ✂ Po úsecích):
      // vlevo stojí materiál dalšího úseku — konec je ta mez (pravidlo 11),
      // rampa od ní jde do materiálu tohoto úseku.
      const a = W.wallLeft(p.x, p.zEnd + 0.5, p.zEnd - reach) ?? (Math.abs(p.zEnd - zLo) < 0.6 ? p.zEnd : null);
      // Stěna vpravo smí ležet i za hranicí úseku (spodek u hranice, pravidlo
      // 20 — výjimka z pravidla 11), nanejvýš jako u floorZigzag (zHi + reach + 50).
      // Stěna vpravo nejdál ke stěně mělčí vrstvy (rampa uvnitř jejího záběru).
      const prevB = layers.length ? layers[layers.length - 1].b + reach : -Infinity;
      let b = W.wallRight(p.x, p.zStart, Math.min(Math.max(p.zStart + reach + 50, prevB), zHi + reach + 50));
      // Nad pásmem mezi čarou zanoření a stěnou stojí klín (vrstvy nad
      // řetězem vjížděly rampou a ke stěně nedojely): přes čáru zanoření se
      // nejede — držák by jel pod klínem a začátek by se zanořil svisle
      // skrz něj (karusel Od středu 5. 11. 2026: šikmá stěna S12–S13,
      // 11 kolizí držáku). Stěna hrbu, nad kterou je ubráno, jako dřív.
      let underWedge = false;
      if (b !== null && b > p.zStart + EPS
        && (wedged || wedgeAbove(passes, W, s0.x1, step, p.zStart - reach, b, reach, mat))) { b = p.zStart; underWedge = wedged = true; }
      if (a === null || b === null || b - a < 1) break;
      layers.push(underWedge ? { X: p.x, a, b, underWedge } : { X: p.x, a, b });
      used.push(j);
    }
    // Vedle užší další vrstvy zůstává kapsa, kterou nic nebere (karusel celý
    // program 6. 11. 2026: údolí šlo po Z71 do hluboké kapsy a zářez V vedle
    // vzala jízda po stěně skrz materiál) — cik cak končí na předchozí vrstvě,
    // kapsy pod ní vezme pocketsBelowZigzag (zigzagFloor.js `sidePocket`).
    // Kapsa vedle se počítá i s vlastními průchody: ty jedou až po jízdě po
    // stěně cik caku, která by k nejnižší vrstvě sjela přes ni.
    for (let k = layers.length - 1; k >= 1; k--) {
      if (sidePocket(W, layers[k - 1], layers[k], [], 2 * step)) { layers.length = k; used.length = k; break; }
    }
    // Rampa mezi vrstvami nesmí projet pod offset (stupeň dna: další vrstva
    // leží jinde než konec předchozí) — spodní vrstvy se odeberou, zůstanou
    // původní průchody.
    while (used.length >= 2) {
      const tmp = passes.slice();
      zigzagFromLayers({ passes: tmp, grp: used, layers, xTop: s0.x1, tanA, reach, noSteps, W });
      if (!gouges(tmp[used[0]].moves, W.fR)) break;
      used.pop(); layers.pop();
    }
    if (used.length < 2) continue;
    total += zigzagFromLayers({ passes, grp: used, layers, xTop: s0.x1, tanA, reach, noSteps, W });
  }
  return total;
}

/**
 * mat(h, z0, z1): stojí mezi z0 a z1 nad výškou h (prostor středu nosu)
 * polotovar, který nevzal žádný průchod cik cak nejvýš o ap výš (pás tenčí
 * než ap je schod u stěny, ne klín), aspoň 1 mm v kuse?
 */
function standingMaterial(passes, stock, noseR, step) {
  const segs = [];
  for (const p of passes) {
    if (!p || p.type !== 'zigzag' || !Array.isArray(p.moves)) continue;
    for (let k = 1; k < p.moves.length; k++) {
      const a = p.moves[k - 1], c = p.moves[k];
      if (c.g === 'G1') segs.push({ x: Math.max(a.x, c.x), z0: Math.min(a.z, c.z), z1: Math.max(a.z, c.z) });
    }
  }
  return (h, z0, z1) => {
    let run = 0;
    for (let z = z0 + 0.25; z < z1; z += 0.25) {
      const t = maxXAt(stock, z);
      const open = t !== null && t + noseR > h + 0.5
        && !segs.some((s) => s.x <= h + step + 0.05 && z >= s.z0 - 0.05 && z <= s.z1 + 0.05);
      run = open ? run + 0.25 : 0;
      if (run >= 1) return true;
    }
    return false;
  };
}

/** Některý posuv vede pod offsetem (střed nosu pod hrubovací čarou). */
export function gouges(moves, fR) {
  for (let i = 1; i < moves.length; i++) {
    const p = moves[i - 1], q = moves[i];
    const n = Math.max(2, Math.ceil(Math.abs(q.z - p.z) / 0.25 - 1e-9));
    for (let k = 1; k < n; k++) {
      const t = k / n;
      if (p.x + (q.x - p.x) * t < fR(p.z + (q.z - p.z) * t) - 0.01) return true;
    }
  }
  return false;
}

// ── KAPSY POD SPODKEM CIK CAK ─────────────────────────────────────
// Uživatel 4. 11. 2026 (karusel, Ú2 od S7): pod spodkem údolí zůstal
// zářez do V (bod 10) a nižší dno (bod 6) — „napřed pravou … zářez do tvaru
// V, pak bod 6 a naposled údolí s bodem 2". Materiál pod poslední vrstvou
// spodku se rozloží na kapsy: vrstva po ap (nebo na plošinu dna), dokud
// zůstává jedna kapsa; kde se rozdělí, napřed pravá (blíž začátku
// obrábění), pak levá. Každá kapsa cik cak jako spodek.

const DS = 0.25;

/** Úseky [a, b] v rozsahu [zA, zB], kde offset leží pod hloubkou X (šířka ≥ 1 mm), zprava doleva. */
function pocketRuns(W, X, zA, zB, zLo) {
  const runs = [];
  let s = null;
  for (let z = zA; z <= zB + 1e-9; z += DS) {
    // Bez offsetu (za koncem kontury) kapsa není — rozklad by klesal donekonečna.
    const v = W.fR(z);
    if (Number.isFinite(v) && v < X - 1e-6) { if (s === null) s = z; }
    else if (s !== null) { runs.push([s, z - DS]); s = null; }
  }
  if (s !== null) runs.push([s, zB]);
  const out = [];
  for (const [s0, s1] of runs) {
    const seed = (s0 + s1) / 2;
    const wl = W.wallLeft(X, seed, zA - 50) ?? s0;
    const a = Math.max(wl, zLo, zA), b = Math.min(W.wallRight(X, seed, zB + 50) ?? s1, zB);
    // Vlevo jen hranice úseku (stěna až za ní): kapsa patří dalšímu úseku.
    if (b - a >= 1) out.push({ a, b, cut: wl < zLo - 0.5 });
  }
  return out.sort((p, q) => q.b - p.b);
}

/** Nejvyšší plošina dna (offset vodorovně ≥ 2 mm) mezi hloubkami lo a hi. */
function plateauIn(W, a, b, lo, hi) {
  let best = null, run = 0, v0 = null;
  for (let z = a; z <= b + 1e-9; z += DS) {
    const v = W.fR(z);
    if (v0 !== null && Math.abs(v - v0) < 0.03) run += DS; else { v0 = v; run = 0; }
    if (run >= 2 && v0 > lo && v0 < hi && (best === null || v0 > best)) best = v0;
  }
  return best;
}

/** Leží v kapse [a, b] pod hloubkou X už nějaký průchod (vrstva nebo cik cak)? */
function covered(passes, X, a, b) {
  return passes.some((p) => {
    if (!p) return false;
    if (p.type === 'long' && Number.isFinite(p.x) && p.x < X - 0.3) {
      const lo = Math.min(p.zStart, p.zEnd), hi = Math.max(p.zStart, p.zEnd);
      return Math.min(hi, b) - Math.max(lo, a) > 1;
    }
    return p.type === 'zigzag' && !p.wallClean && p.moves.some((m) => m.x < X - 0.3 && m.z > a + 0.5 && m.z < b - 0.5);
  });
}

/** Nejvyšší hloubka průchodu, který kapsu [a, b] pod X bere (`covered`), nebo null. */
function coverTop(passes, X, a, b) {
  let top = null;
  for (const p of passes) {
    if (!p) continue;
    if (p.type === 'long' && Number.isFinite(p.x) && p.x < X - 0.3) {
      const lo = Math.min(p.zStart, p.zEnd), hi = Math.max(p.zStart, p.zEnd);
      if (Math.min(hi, b) - Math.max(lo, a) > 1 && (top === null || p.x > top)) top = p.x;
    } else if (p.type === 'zigzag' && !p.wallClean) {
      for (const m of p.moves) if (m.x < X - 0.3 && m.z > a + 0.5 && m.z < b - 0.5 && (top === null || m.x > top)) top = m.x;
    }
  }
  return top;
}

/**
 * Kapsy pod hloubkou Xtop v [a0, b0] jako strom uzlů { layers, xTop, kids }:
 * vrstvy, dokud zůstává jedna kapsa; kde se rozdělí, podkapsy zprava doleva.
 */
function decompose(o, Xtop, a0, b0, depth = 0) {
  const { W, step, zLo, passes } = o;
  const out = [];
  if (depth > 20) return out;
  for (const iv of pocketRuns(W, Xtop - 0.3, a0, b0, zLo)) {
    if (iv.cut) continue;
    if (covered(passes, Xtop, iv.a, iv.b)) {
      // Kapsu bere jiný průchod jen zčásti: pod jeho hloubkou se rozpadne na
      // podkapsy a ty, které nic nebere, se rozloží samy (soustruh 6. 11. 2026,
      // díl (3) R10 celý program: levou kapsu braly podélné vrstvy, zářez V
      // vedle ní pod spodkem cik caku nic — zůstal celý).
      const xc = coverTop(passes, Xtop, iv.a, iv.b);
      if (xc !== null && xc < Xtop - 0.6) {
        for (const s of pocketRuns(W, xc - 0.3, iv.a, iv.b, zLo)) {
          if (s.cut || s.b - s.a > iv.b - iv.a - 0.5 || covered(passes, xc + 0.31, s.a, s.b)) continue;
          out.push(...decompose(o, Xtop, s.a, s.b, depth + 1));
        }
      }
      continue;
    }
    const layers = [];
    let X = Xtop, cur = iv;
    const kids = [];
    for (let guard = 0; guard < 500; guard++) {
      let minF = Infinity;
      for (let z = cur.a; z <= cur.b + 1e-9; z += DS) minF = Math.min(minF, W.fR(z));
      if (!(minF < X - 0.3)) break;
      const pl = plateauIn(W, cur.a, cur.b, X - step, X - 0.3);
      const bottom = pl === null && X - step <= minF + 0.02;
      const nx = pl !== null ? pl + 0.02 : Math.max(X - step, minF + 0.02);
      const subs = pocketRuns(W, nx, cur.a, cur.b, zLo);
      // DNO MÍRNĚ ŠIKMÉ (uživatel 5. 11. 2026, N4630: „mělo by se zanořit
      // a pokračovat vodorovně"): poslední vodorovná vrstva by vzala jen
      // nejnižší místo a rampa k ní vedla přes celé dno — místo ní jízda
      // po dně mezi stěnami (zigzagFloor.js `follow`).
      // Bez podkapsy (nejnižší místo užší než 1 mm — karusel 5. 11. 2026, dno
      // Z39→41 v kapse za hranicí údolí) taky po dně, jinak by dno zůstalo.
      if (bottom && (!subs.length || (subs.length === 1 && !subs[0].cut && subs[0].b - subs[0].a < 0.6 * (cur.b - cur.a)))) {
        layers.push({ X: nx, a: cur.a, b: cur.b, follow: true, top: X });
        break;
      }
      if (subs.length !== 1 || subs[0].cut) {
        // Jen užší podkapsy (jinak by se dělení točilo dokola).
        for (const s of subs) if (s.b - s.a < cur.b - cur.a - 0.01) kids.push(...decompose(o, X, s.a, s.b, depth + 1));
        break;
      }
      layers.push({ X: nx, a: subs[0].a, b: subs[0].b });
      X = nx; cur = subs[0];
    }
    out.push({ layers, xTop: Xtop, kids });
  }
  return out;
}

/** Uzly rozkladu → průchody (cik cak + dojetí stěn), podkapsy za svou kapsou. */
function emitNodes(o, nodes) {
  const { W, tanA, reach, noSteps } = o;
  const out = [];
  for (const n of nodes) {
    const layers = n.layers.slice();
    while (layers.length >= 1) {
      const zz = buildZigzag({ layers, xTop: n.xTop, tanA, reach, noSteps, W });
      if (!gouges(zz[0].moves, W.fR)) { out.push(...zz); break; }
      layers.pop();
    }
    // Spodní vrstvy ubrané kvůli rampě pod offset (vrstva na plošině hrbu
    // končí za stěnou kapsy pod ní): kapsa pod poslední ponechanou vrstvou
    // jede samostatně od své stěny — jinak zůstala celá (soustruh 6. 11. 2026,
    // díl (3) R15 zleva Ú1: kapsa X309–447 pod X78,2, 2,9 cm²).
    const kept = layers[layers.length - 1];
    if (kept && layers.length < n.layers.length && !kept.follow) {
      out.push(...emitNodes(o, decompose(o, kept.X, kept.a, kept.b).filter((q) => q.layers.length && q.layers[0].b - q.layers[0].a >= 6)));
    }
    out.push(...emitNodes(o, n.kids));
  }
  return out;
}

/**
 * Za každý spodek cik cak (floorZigzag) vloží kapsy, které pod jeho poslední
 * vrstvou zůstaly a žádný průchod je nebere. Kapsa přímo pod celou šířkou
 * poslední vrstvy (vrstva na dně, N4160: dno 68,22 jako samostatná kapsa se
 * dvěma jízdami po stěnách) se přidá jako další vrstvy TÉHOŽ cik caku.
 * @returns {number} počet vložených průchodů
 */
export function pocketsBelowZigzag({ passes, start = 0, raw, step, tanA, zLo = -Infinity, noSteps = false, belowLong = false, valleyFloor = null }) {
  if (!Array.isArray(passes) || !raw || !(step > 0) || !(tanA > 0)) return 0;
  const W = wallFinders(raw);
  const o = { W, step, tanA, reach: 4 * step / Math.max(tanA, 0.2) + 2, noSteps, zLo, passes };
  let added = 0;
  const done = new Set();
  // Úsek nad údolím polotovaru: vlevo od hrbu pod dno údolí nic (pravidlo 1,
  // `dropBelowValleyFloor`) — kapsy pod spodkem by tam vrstvy vrátily
  // (soustruh 6. 11. 2026, díl (4) R20: Ú1 jel cik cak mezi stěnou hrbu
  // a hranicí S7 až na X86, Ú2 pak od hranice doleva — údolí rozdělené na
  // dva kusy; uživatel: „úsek nemá dělit tu dráhu v polotovaru na dvě části").
  const hump = Number.isFinite(valleyFloor) && Number.isFinite(zLo) ? valleyHumpZ(W.fR, valleyFloor, zLo) : null;
  for (let i = start; i < passes.length; i++) {
    const zg = passes[i];
    // Pod podélnou vrstvou bez cik caku nad sebou (`belowLong`): karusel
    // zprava 6. 11. 2026, Ú2 — vrstvy od hranice úseku jely rovně ke stěně
    // (bez rampy, takže cik cak nevznikl) a kapsu pod poslední z nich
    // (údolí X309–447 pod Z79, 18 mm) nebralo nic. Kapsa pod vrstvou, kterou
    // bere jiný průchod, se přeskočí (`covered`).
    if (belowLong && zg && zg.type === 'long' && Number.isFinite(zg.x) && !done.has(zg)) {
      done.add(zg);
      const a = Math.min(zg.zStart, zg.zEnd);
      let b = Math.max(zg.zStart, zg.zEnd);
      // Vrstva vjíždí shora zpoza svého začátku (rampa od hranice úseku):
      // kapsa pod ní sahá až ke stěně tam — zářez V vedle hrbu, ke kterému
      // vrstva nedosáhla. S velkým plátkem (R20) leží jeho úzký offset celý
      // za začátkem vrstvy; dřív ho sjela jízda po stěně jedním tahem (14 mm)
      // a kousky zprava (soustruh 6. 11. 2026, díl (3), V u bodů 6–7: „má
      // to jet v celku z jedné strany na druhou").
      const zR = zg.ramp && Number.isFinite(zg.ramp.z0) ? zg.ramp.z0 : b;
      if (zR > b + 0.5) b = W.wallRight(zg.x - 0.3, b, zR + o.reach + 50) ?? b;
      if (b - a < 2) continue;
      // Jen kapsa, ve které se vejde odskok (úzká štěrbina ~3 mm, karusel Od
      // středu ap 3,6: odskok šikmo do protější stěny, držák drhl) — užší zůstane jako dřív.
      const wide = decompose(o, zg.x, a, b).filter((n) => n.layers.length && n.layers[0].b - n.layers[0].a >= 6);
      const ins = emitNodes(o, wide);
      passes.splice(i + 1, 0, ...ins);
      ins.forEach((p) => done.add(p));
      added += ins.length;
      i += ins.length;
      continue;
    }
    if (!zg || !zg.floorZigzag || done.has(zg)) continue;
    done.add(zg);
    const pl = zg._layers;
    if (pl && pl[pl.length - 1].follow) continue;
    let Xb, a, b;
    if (pl) ({ X: Xb, a, b } = pl[pl.length - 1]);
    else {
      Xb = Math.min(...zg.moves.map((m) => m.x));
      const zs = zg.moves.filter((m) => Math.abs(m.x - Xb) < 1e-6).map((m) => m.z);
      a = Math.min(...zs); b = Math.max(...zs);
    }
    let nodes = decompose(o, Xb, a, b);
    if (hump !== null) nodes = nodes.filter((n) => !(n.layers.length && n.layers[0].X < valleyFloor && n.layers[0].b <= hump + 1));
    if (!nodes.length) continue;
    let j = i + 1;
    while (j < passes.length && passes[j] && passes[j].wallClean) j++;
    if (pl && nodes.length === 1 && nodes[0].layers.length) {
      const merged = buildZigzag({ layers: [...pl, ...nodes[0].layers], xTop: zg._xTop, tanA, reach: o.reach, noSteps, W });
      if (!gouges(merged[0].moves, W.fR)) {
        passes.splice(i, j - i, ...merged);
        merged.forEach((p) => done.add(p));
        j = i + merged.length;
        nodes = nodes[0].kids;
      }
    }
    const ins = emitNodes(o, nodes);
    passes.splice(j, 0, ...ins);
    ins.forEach((p) => done.add(p));
    added += ins.length;
    i = j + ins.length - 1;
  }
  return added;
}

/**
 * ÚSEK NAD ÚDOLÍM POLOTOVARU (✂ Po úsecích, sectionPlan.js `orderSteps`):
 * úsek jede až na dno, jen vlevo od prvního hrbu u dolní hranice ne pod výšku
 * dna údolí — pod ní stojí materiál dalšího úseku, a ten ho vezme celý
 * (uživatel 5. 11. 2026: „z pravé strany nedělit a jet až dolů", u S7 „ne až
 * dolů"). Hrb = první místo od hranice, kde offset vystoupí nad tu výšku.
 * @returns {number} počet odebraných průchodů
 */
/** Hrb u dolní hranice úseku nad údolím: první z od zLo, kde offset dosáhne dna údolí. */
function valleyHumpZ(fR, floor, zLo) {
  for (let z = zLo; z <= zLo + 5000; z += DS) if (fR(z) >= floor) return z;
  return null;
}

export function dropBelowValleyFloor({ passes, start = 0, raw, floor, zLo }) {
  if (!Array.isArray(passes) || !raw || !Number.isFinite(floor) || !Number.isFinite(zLo)) return 0;
  const { fR } = wallFinders(raw);
  const h = valleyHumpZ(fR, floor, zLo);
  if (h === null) return 0;
  const zMax = (p) => {
    const zs = [p.zStart, p.zEnd];
    for (const s of [...(p.contourLeadIn || []), ...(p.contourLeadOut || [])]) zs.push(s.z1, s.z2);
    if (p.ramp) zs.push(p.ramp.z0);
    return Math.max(...zs.filter(Number.isFinite));
  };
  let n = 0;
  for (let i = passes.length - 1; i >= start; i--) {
    const p = passes[i];
    if (p && p.type === 'long' && Number.isFinite(p.x) && p.x < floor - 1e-6 && zMax(p) <= h + 1) { passes.splice(i, 1); n++; }
  }
  return n;
}

/**
 * Vrstva POD HRUBOVACÍM OFFSETEM (střed nosu níž než offset) = zajetí do
 * kontury. Karusel 5. 11. 2026 (bod 1 u osy): zbytek vrstvy X' 189,05 za
 * stěnou (Z' 73,9 → 69,0) jel pod obloukem offsetu v rohu (190,7–194,2)
 * a výjezdem po „čele" za osu (`G1 Z191.154 X-5.200`) do dílu. Takový
 * průchod se zahodí; mělčí vrstva, která na něj navazovala bez odskoku,
 * odskočí normálně.
 * @returns {number} počet odebraných průchodů
 */
export function dropUnderOffset({ passes, start = 0, raw }) {
  if (!Array.isArray(passes) || !raw) return 0;
  const { fR } = wallFinders(raw);
  let n = 0;
  for (let i = passes.length - 1; i >= start; i--) {
    const p = passes[i];
    if (!p || p.type !== 'long' || !Number.isFinite(p.x) || !Number.isFinite(p.zStart) || !Number.isFinite(p.zEnd)) continue;
    const lo = Math.min(p.zStart, p.zEnd), hi = Math.max(p.zStart, p.zEnd);
    const k = Math.max(2, Math.ceil((hi - lo) / DS - 1e-9));
    // Vrstva PŘÍMO NA VĚTVI OFFSETU pod ním není (uživatel 6. 12. 2026,
    // round-r10-face-small-fillet, úzký držák): offset úzké drážky (Z32,5–37,1,
    // užší než nos) rozhodí odstranění smyček a most X18,403 přeteče přes mělké
    // dno vedle drážky (X17,987, Z29,9–32,5). Podélná vrstva X18,007 po tom dně
    // (kapsa po kontuře) se zahodila jako „zajetí" a nad dnem zůstalo 1,75 mm.
    // Offset drážky opravuje narrowNotch.js; tohle zůstává jako pojistka pro
    // jiné tvary, kde offset přeteče.
    const onPath = (z) => raw.some((sg) => { const x = maxXAt([sg], z); return x !== null && Math.abs(x - p.x) <= 0.05; });
    let under = 0;
    for (let j = 0; j <= k; j++) {
      const z = lo + (hi - lo) * j / k;
      if (fR(z) > p.x + 0.05 && !onPath(z)) under++;
    }
    // Celá vrstva pod offsetem (ne jen dotek u stěny na konci).
    if (under < k) continue;
    // PŘEJEZD HRBU PO PLOŠINĚ (pravidlo 7): průchod bez těla, jehož nájezd
    // jede po plošině vršku a za ní sjede pod offset. Zahozením vypadla
    // i jízda po plošině (lathe-zigzag-v-insert-size: válec X189 na konci
    // dílu, dráha X209,2 Z83,5 → −8,4, zůstal 4,8 mm nad přídavkem; audit
    // 23. 11. 2026). Zbude jen ta jízda po plošině — vrstva na dně, navazuje
    // na dojezd předchozí vrstvy; sjezd za ní do vzduchu za čelem odpadne.
    const s0 = hi - lo < 0.5 && p.contourLeadIn && p.contourLeadIn[0];
    if (s0 && Math.abs(s0.x1 - s0.x2) < 1e-6 && Math.abs(s0.z1 - s0.z2) > 1 && s0.x1 > p.x + 0.05) {
      // Tvar průchodu zůstane (nájezd navazuje na dojezd předchozí vrstvy bez
      // odskoku), jen nájezd skončí na konci plošiny a tělo stojí tam.
      // (Jen průchod, který by se jinak zahodil; bez původní rampy a dojezdu —
      // ty navazovaly na tělo, které tu není.)
      const q = { ...p, x: s0.x2, zStart: s0.z2, zEnd: s0.z2, contourLeadIn: [s0], floorOfHump: true };
      delete q.ramp; delete q.rampEntryClear; delete q.contourLeadOut;
      passes[i] = q;
      continue;
    }
    passes.splice(i, 1);
    const prev = passes[i - 1];
    if (prev && prev.noRetract) delete prev.noRetract;
    n++;
  }
  return n;
}
