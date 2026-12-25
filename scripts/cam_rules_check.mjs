// ╔══════════════════════════════════════════════════════════════╗
// ║  KONTROLA PROGRAMU PODLE PRAVIDEL (docs/cam-pravidla.md)       ║
// ╚══════════════════════════════════════════════════════════════╝
// Vezme projekt `.camprog`, vygeneruje dráhy TÍMŽ kódem jako aplikace
// a vypíše porušení pravidel s čísly řádků G-kódu (N…). Hotovo = 0.
//
//   node scripts/cam_rules_check.mjs soubor.camprog [další.camprog …]
//   node scripts/cam_rules_check.mjs soubor.camprog --all      (vypsat všechny řádky)
//   … --jobs=N   víc dílů paralelně v N podprocesech (výchozí = počet jader,
//                nebo CAM_RULES_JOBS); --jobs=1 po jednom. --times = nejpomalejší díly.
//
// Co se měří (materiál = model úběru ze skutečně vydané dráhy, jako simulátor):
//   P2  kolize nástroje/držáku (validátor)
//   P3  tříska > ap          — v každém bodě posuvu: materiál nad břitem PŘED
//                              pohybem (povrch − břit) > ap; jednou za řádek,
//                              bez dokončování, výjezd v X od osy = úběr ÷ délka,
//                              kolmé zanoření upichováku se nepočítá
//   P3  zbytek na dně        — po celém programu: materiál nad dílem víc než
//                              Přídavek X (poslední vrstva chybí)
//   P3  tenká vrstva uprostřed — průchod v Z ubral nejvýš ap − 0,3 mm, a přesto
//                              na tomtéž místě později jela ještě hlubší vrstva
//   P5  posuv vzduchem       — G1 delší než 3 mm, který skoro nic neubere
//   P6  zanoření strměji než dovoleno — posuv k ose, který řeže, strmější než
//                              „Úhel zanoření"; polygon navíc nikdy strměji než
//                              spodní hrana (neřezat dvěma stranami). Upichovák smí.
//   P7  přejezd přes hrb dřív, než je pravá strana hotová   (scripts/lib/camRuleOrder.mjs)
//   P8  úsek hlouběji než vrch nehotového úseku vpravo       (scripts/lib/camRuleOrder.mjs)
//   P4  vrstva končí uprostřed materiálu — hned za koncem průchodu
//                              stojí materiál téže vrstvy a nebrání tomu díl
//   P22 dokončení bere víc než 2× přídavek — úběr ÷ (délka + šířka stopy) dokončovacího pohybu
// P1 (úseky) se z G-kódu ověřit nedá — hlídá ho test `cam-region-guide-split`.
//
// Parametry se berou jako v aplikaci (bez klíčů, které vlastní kód — Bp X500
// Z500). Karusel po X (pravidlo 21) se měří v PROHOZENÝCH osách, kde dráhy
// vznikají: „X" = výška nad stolem, „Z" = poloměr, držák svisle.
//
// BASELINE (audit 21. 11. 2026) — počty porušení na díl a pravidlo
// v `scripts/cam-rules-baseline.json`; test `cam-rules-baseline` pustí
// `--fixtures --check-baseline` a selže, když kterékoli číslo VZROSTE:
//   node scripts/cam_rules_check.mjs --fixtures --check-baseline  (jen kontrola)
//   node scripts/cam_rules_check.mjs --fixtures --save-baseline   (po zlepšení)
// `--fixtures` = všechny tests/fixtures/{cam,cam-cases,cam-xrange}/*.camprog.
// Baseline se smí přepsat jen POKLESEM; růst je regrese (nebo vědomá změna
// pravidla, kterou schvaluje uživatel).

import { readFileSync, readdirSync, writeFileSync } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join, basename } from 'path';
import { spawn } from 'child_process';
import { availableParallelism } from 'os';

const PLUNGE_MIN_CUT = 0.5;   // mm² — P6: dotek bokem bez materiálu pod nosem (tolerance validátoru)
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const imp = (p) => import(pathToFileURL(join(root, p)).href);
const { runCamProg } = await imp('tests/helpers/camHeadless.mjs');
const { MaterialRemoval, toolFootprint, toolFootprintVisual, insertExtent, insertWorldLoop } = await imp('js/calculators/cam/materialRemoval.js');
const { validateToolpath, holderWorldLoop } = await imp('js/calculators/cam/collisionValidator.js');
const { offsetSilhouetteLoop } = await imp('js/calculators/cam/toolEnvelope.js');
const { getEffectivePlungeAngle, plungeDisabled, wallPlungeOn, topXOnLoop } = await imp('js/calculators/cam/camMath.js');
const { getInsert } = await imp('js/calculators/cam/inserts/index.js');
const { stripCodeOwnedParams } = await imp('js/calculators/cam/camDefaults.js');
const { makePassHelpers } = await imp('js/calculators/cam/passHelpers.js');
const { polyOffset, pointInLoop, polyUnion, polyArea, polyIntersect, polyDifference } = await imp('js/geom/geomCore.js');
const { makeOrderChecks } = await imp('scripts/lib/camRuleOrder.mjs');
const { chipThickness } = await imp('js/calculators/cam/ops/finishCap22.js');
const { checkHumpContinuity } = await imp('scripts/lib/camRuleHump.mjs');
const { boreMirrorProg, hasBoreFloor } = await imp('scripts/lib/camRuleBore.mjs');
const { makeAirMarker, AIR_MARK_LABEL } = await imp('scripts/lib/camRuleAirMarks.mjs');
const { isInnerOp, innerOpCheck } = await imp('scripts/lib/camRuleInner.mjs');
const { partCount, partProg, floorInXRange } = await imp('scripts/lib/camRuleParts.mjs');
const rangeX = await imp('js/calculators/cam/rangeX.js');
const { makeXMaxCheck } = await imp('scripts/lib/camRuleXMax.mjs');

// ── Tolerance (jedna místo, ať je vidět, s čím se měří) ──────────────
const TOL_AP = 0.05;        // mm nad ap, než je to porušení
const TOL_FLOOR = 0.1;      // mm nad Přídavkem X, než je to „zbytek na dně"
const THIN = 0.3;           // o kolik méně než ap = „tenká vrstva"
const AIR_MIN_LEN = 3;     // kratší posuvy (odskok 2,8 mm) se za vzduch nepočítají
const AIR_CUT_PER_MM = 0.01; // mm² na mm dráhy = „nic neubral"
const SAMPLE = 0.5;         // krok vzorkování podél pohybu [mm]

// ── Kopírovací hrubování (pravidlo 23): tříska kolmo k pohybu ─────────
/** Délka úsečky P0→P1 uvnitř smyček (sudá–lichá). */
function lenInLoops(loops, P0, P1) {
  const ts = [0, 1];
  const dx = P1.x - P0.x, dz = P1.z - P0.z;
  const bx0 = Math.min(P0.x, P1.x), bx1 = Math.max(P0.x, P1.x), bz0 = Math.min(P0.z, P1.z), bz1 = Math.max(P0.z, P1.z);
  for (const l of loops) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i], b = l[(i + 1) % l.length];
      if (Math.max(a.x, b.x) < bx0 || Math.min(a.x, b.x) > bx1 || Math.max(a.z, b.z) < bz0 || Math.min(a.z, b.z) > bz1) continue;
      const ex = b.x - a.x, ez = b.z - a.z, den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((a.x - P0.x) * ez - (a.z - P0.z) * ex) / den;
      const u = ((a.x - P0.x) * dz - (a.z - P0.z) * dx) / den;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
    }
  }
  ts.sort((p, q) => p - q);
  const L = Math.hypot(dx, dz);
  let len = 0;
  for (let k = 1; k < ts.length; k++) {
    const t0 = ts[k - 1], t1 = ts[k];
    if (t1 - t0 < 1e-9) continue;
    const m = { x: P0.x + dx * (t0 + t1) / 2, z: P0.z + dz * (t0 + t1) / 2 };
    let n = 0;
    for (const l of loops) if (pointInLoop(m, l) === 'inside') n++;
    if (n & 1) len += (t1 - t0) * L;
  }
  return len;
}
/**
 * Tříska kopírovacího průchodu: ubraná délka materiálu na kolmici k pohybu
 * (před − po), po 0,5 mm; konce pohybu (do rádiusu + 0,3) se nepočítají —
 * tam bere i čepička stopy do všech stran. Nejhorší hodnota, která vydrží
 * aspoň přes 3 vzorky (jako sloupce u podélného).
 */
function perpChip(a, b, before, after, half) {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (len < 1) return 0;
  const nx = -(b.z - a.z) / len, nz = (b.x - a.x) / len;
  const skip = Math.min(len / 2, 1.1);
  const vals = [];
  for (let d = skip; d <= len - skip + 1e-9; d += 0.5) {
    const c = { x: a.x + (b.x - a.x) * d / len, z: a.z + (b.z - a.z) * d / len };
    const P0 = { x: c.x - nx * half, z: c.z - nz * half }, P1 = { x: c.x + nx * half, z: c.z + nz * half };
    vals.push(lenInLoops(before, P0, P1) - lenInLoops(after, P0, P1));
  }
  let m = 0;
  for (let k = 0; k + 3 <= vals.length; k++) m = Math.max(m, Math.min(vals[k], vals[k + 1], vals[k + 2]));
  if (vals.length && vals.length < 3) m = Math.max(m, Math.min(...vals));
  return m;
}

/**
 * Pohyb a→b ubral materiál jen na straně volného konce (+Z·dir) od své
 * dráhy: na druhé straně (dál než `off`) úběr pod PLUNGE_MIN_CUT.
 */
function faceSideOnly(a, b, before, after, dir, off) {
  const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
  if (L < 1e-9) return false;
  let nx = -dz / L, nz = dx / L;
  if (nz * dir > 0) { nx = -nx; nz = -nz; }   // n míří od volného konce
  const ux = dx / L, uz = dz / L, F = 1000;
  const p1 = { x: a.x - ux * F + nx * off, z: a.z - uz * F + nz * off };
  const p2 = { x: b.x + ux * F + nx * off, z: b.z + uz * F + nz * off };
  const half = [p1, p2, { x: p2.x + nx * F, z: p2.z + nz * F }, { x: p1.x + nx * F, z: p1.z + nz * F }];
  try {
    const removed = polyDifference(before, after);
    if (!removed.length) return true;
    return Math.abs(polyArea(polyIntersect(removed, [half]))) < PLUNGE_MIN_CUT;
  } catch { return false; }
}

const args = process.argv.slice(2);
// cam-bore: vyvrtávání (měří se v zrcadle díry, scripts/lib/camRuleBore.mjs).
// cam-parts: projekty rozdělené na úseky — měří se každý úsek (`#usekN`, scripts/lib/camRuleParts.mjs).
const FIXTURE_DIRS = ['tests/fixtures/cam', 'tests/fixtures/cam-cases', 'tests/fixtures/cam-xrange', 'tests/fixtures/cam-bore', 'tests/fixtures/cam-parts'];
const BASELINE = join(root, 'scripts', 'cam-rules-baseline.json');
const saveBaseline = args.includes('--save-baseline');
const checkBaseline = args.includes('--check-baseline');
const quiet = checkBaseline && !args.includes('--verbose');
const files = args.filter(a => !a.startsWith('--'));
if (args.includes('--fixtures')) {
  for (const d of FIXTURE_DIRS) {
    for (const f of readdirSync(join(root, d)).filter(n => n.endsWith('.camprog')).sort()) {
      const pj = JSON.parse(readFileSync(join(root, d, f), 'utf8'));
      if (d.endsWith('cam-parts')) { for (let n = 1; n <= partCount(pj); n++) files.push(join(root, d, f) + '#usek' + n); continue; }
      files.push(join(root, d, f));
      // Vyvrtávání s čelním dobráním dna: fáze dna jako vlastní položka (camRuleBore.mjs).
      if (pj.params && pj.params.boreActive && await hasBoreFloor(root, pj)) files.push(join(root, d, f) + '#dno');
    }
  }
}
const showAll = args.includes('--all');
if (files.length === 0) {
  console.log('Použití: node scripts/cam_rules_check.mjs soubor.camprog [--all] | --fixtures [--check-baseline | --save-baseline]');
  process.exit(1);
}
const log = quiet ? () => {} : (...a) => console.log(...a);

const topAt = (loops, z) => {
  let top = null;
  for (const l of loops) { const t = topXOnLoop(l, z); if (t !== null && (top === null || t > top)) top = t; }
  return top;
};

// MATERIÁL V PÁSU VRSTVY (P4, audit 27. 11. 2026): úseky materiálu na svislici
// z (sudo-liché pravidlo přes všechny smyčky); vrátí horní konec nejnižšího
// úseku, který zasahuje do pásu (x0, x1), nebo null. `topAt` bere vrch CELÉHO
// sloupce — čelně (prohozené osy) u dílu s převisem je to materiál nebo díl
// o stovky mm dál (part-19: konec vrstvy Z71,9, „vrch" sloupce Z256,9)
// a uměle zkrácená vrstva tak prošla jako „díl tam leží pod břitem".
const slabTopAt = (loops, z, x0, x1) => {
  const xs = [];
  for (const l of loops) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i], b = l[(i + 1) % l.length];
      if ((a.z <= z && b.z > z) || (b.z <= z && a.z > z)) xs.push(a.x + (b.x - a.x) * ((z - a.z) / (b.z - a.z)));
    }
  }
  xs.sort((p, q) => p - q);
  for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] > x0 && xs[k] < x1) return xs[k + 1];
  return null;
};

// Spodní hrana materiálu na souřadnici z (nejnižší průsečík se smyčkami).
// Délka materiálu ve sloupci z (součet úseků uvnitř, sudo-liché pravidlo).
const colLen = (loops, z) => {
  const xs = [];
  for (const l of loops) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i], b = l[(i + 1) % l.length];
      if ((a.z - z) * (b.z - z) > 0 || a.z === b.z) continue;
      if (Math.min(a.z, b.z) === z && Math.max(a.z, b.z) !== z && b.z === z) continue;
      xs.push(a.x + (b.x - a.x) * (z - a.z) / (b.z - a.z));
    }
  }
  xs.sort((p, q) => p - q);
  let s = 0;
  for (let k = 0; k + 1 < xs.length; k += 2) s += xs[k + 1] - xs[k];
  return s;
};

const bottomAt = (loops, z) => {
  let lo = null;
  for (const l of loops) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i], b = l[(i + 1) % l.length];
      if ((a.z <= z && b.z > z) || (b.z <= z && a.z > z)) {
        const x = a.x + (b.x - a.x) * ((z - a.z) / (b.z - a.z));
        if (lo === null || x < lo) lo = x;
      }
    }
  }
  return lo ?? 0;
};

// Nejmenší vzdálenost bodu od lomených čar `polys` ([[{x,z}…]…]).
const distToPoly = (polys, x, z) => {
  let best = Infinity;
  for (const pl of polys) for (let i = 1; i < pl.length; i++) {
    const a = pl[i - 1], b = pl[i], vx = b.x - a.x, vz = b.z - a.z, L2 = vx * vx + vz * vz;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / L2)) : 0;
    const d = Math.hypot(x - (a.x + vx * t), z - (a.z + vz * t));
    if (d < best) best = d;
  }
  return best;
};

// DOSAH DESTIČKY (P3 zbytek na dně): nejnižší X, kam sáhne stopa destičky
// (tvar plátku, `toolFootprintVisual`), když střed nosu jede po kontuře
// (`paths` = offset dílu o rádius nosu — do drážky užší než nos nevjede),
// + přídavek. Mřížka z = z0 + k·dz.
// `T` (čelně): stopa i dráhy jsou v prohozených osách (x' = Z stroje,
// z' = X stroje) — „za osou" je pak z' < 0, ne x' < 0.
function toolReach(P, paths, allow, z0, dz, n, czLim = [-Infinity, Infinity], T = null) {
  if (!paths || !(n > 0)) return null;
  const fp0 = toolFootprintVisual(P) || toolFootprint(P);
  const fp = T && fp0 ? fp0.map(T) : fp0;
  if (!fp || fp.length < 3) return null;
  let fzLo = Infinity, fzHi = -Infinity;
  for (const p of fp) { fzLo = Math.min(fzLo, p.z); fzHi = Math.max(fzHi, p.z); }
  const prof = [];   // spodní hrana stopy po 0,05 mm v z
  const st = 0.05, m = Math.ceil((fzHi - fzLo) / st);
  for (let j = 0; j <= m; j++) {
    const zz = Math.min(fzLo + j * st, fzHi - 1e-9);
    let lo = Infinity;
    for (let i = 0; i < fp.length; i++) {
      const a = fp[i], b = fp[(i + 1) % fp.length];
      if ((a.z <= zz && b.z > zz) || (b.z <= zz && a.z > zz)) lo = Math.min(lo, a.x + (b.x - a.x) * ((zz - a.z) / (b.z - a.z)));
    }
    prof.push(lo);
  }
  const out = new Array(n).fill(Infinity);
  const stamp = (cx, cz) => {
    const k0 = Math.max(0, Math.ceil((cz + fzLo - z0) / dz)), k1 = Math.min(n - 1, Math.floor((cz + fzHi - z0) / dz));
    for (let k = k0; k <= k1; k++) {
      const lo = prof[Math.round((z0 + k * dz - cz - fzLo) / st)];
      if (lo !== undefined && cx + lo + allow < out[k]) out[k] = cx + lo + allow;
    }
  };
  const pts = [];
  for (const pl of paths) for (let i = 1; i < pl.length; i++) {
    const a = pl[i - 1], b = pl[i], dz = b.z - a.z;
    // Úsečka se ořízne na mez středu nosu `czLim` a krajní bod leží PŘESNĚ na
    // ní (12. 12. 2026). Dřív se body po 0,1 mm jen filtrovaly: poslední ležel
    // až 0,1 mm před mezí a podle toho, od kterého konce úsečky se vzorkovalo,
    // dosah pokryl, nebo nepokryl poslední vzorek u hranice rozsahu — úsek 2
    // odlitku nožem PCLNR zleva hlásil u hranice Z107,24 zbytek 21,5 mm, zprava
    // tentýž program nic.
    let t0 = 0, t1 = 1;
    if (Math.abs(dz) > 1e-12) {
      const u = (czLim[0] - a.z) / dz, v = (czLim[1] - a.z) / dz;
      t0 = Math.max(0, Math.min(u, v)); t1 = Math.min(1, Math.max(u, v));
    } else if (a.z < czLim[0] || a.z > czLim[1]) continue;
    if (!(t1 >= t0)) continue;
    const L = Math.hypot(b.x - a.x, dz) * (t1 - t0), s = Math.max(1, Math.ceil(L / 0.1));
    // Střed nosu za osou nejede nikdy (offset uzavírací čáry po ose X−R).
    for (let j = 0; j <= s; j++) {
      const t = t0 + (t1 - t0) * j / s;
      const cx = a.x + (b.x - a.x) * t, cz = a.z + dz * t;
      if (T ? cz >= 0 : cx >= 0) pts.push([cx, cz]);
    }
  }
  // Čelně jen HORNÍ obálka dráhy (z obrobené strany): uzavřená dráha nosu
  // obsahuje i čelo u čelistí (Z0 − R), které je „pod" vším a dosah by
  // stáhlo na −R — podélně tuhle roli hraje osa (vyloučená `cx ≥ 0`).
  let topOf = null;
  if (T) {
    topOf = new Map();
    for (const [cx, cz] of pts) { const k = Math.round(cz / 0.1); if (!(topOf.get(k) >= cx)) topOf.set(k, cx); }
  }
  // Horní obálka i ze SOUSEDNÍCH pásů 0,1 mm: vzorky dráhy po 0,1 mm padnou
  // podle směru jinam (zrcadlo čelně, 21. 12. 2026: horní bod u osy z′ 0,065 v pásu 1,
  // v pásu 0 zbyl jen bod čela u čelistí x′ −10,5 a jeho stopa stáhla dosah
  // na poloměrech 0…17 — zleva „zbytek 0,20 mm“ u rohu, zprava nic).
  const topNear = (cz) => { const k = Math.round(cz / 0.1); return Math.max(topOf.get(k - 1) ?? -Infinity, topOf.get(k), topOf.get(k + 1) ?? -Infinity); };
  for (const [cx, cz] of pts) if (!topOf || cx >= topNear(cz) - 0.05) stamp(cx, cz);
  return out;
}

async function check(file) {
  // `soubor.camprog#dno` = fáze čelního dobrání dna díry (camRuleBore.mjs).
  // `soubor.camprog#usekN` = N-tý úsek projektu (camRuleParts.mjs).
  const [path, phase] = file.split('#');
  let prog = JSON.parse(readFileSync(path, 'utf8'));
  const partN = /^usek(\d+)$/.exec(phase || '');
  if (partN) {
    prog = partProg(prog, +partN[1]);
    if (!prog) throw new Error(`${basename(file)}: úsek ${partN[1]} v projektu není`);
  }
  // Parametry JAKO APLIKACE při načtení: klíče, které vlastní kód (bezpečná
  // poloha X500 Z500, …), se ze souboru neberou (camDefaults.js). Se starým
  // Bp X150 Z5 ze souboru kontrola hlásila přejezd do polohy, kterou
  // aplikace nikdy nejede (karusel: `G1 Z5` dolů ke stolu, 11. 11. 2026).
  if (prog.params) prog.params = stripCodeOwnedParams(prog.params);
  // VYVRTÁVÁNÍ (pravidlo 13): měří se zrcadlový svět díry (scripts/lib/camRuleBore.mjs).
  const bore = await boreMirrorProg(root, prog, partN ? null : (phase || null));
  if (bore && 'fail' in bore) return { name: basename(file), boreFail: bore.fail };
  let r = await runCamProg(bore ? bore.prog : prog);
  // ZÁPICH V DÍŘE / VNITŘNÍ ZÁVIT (pravidlo 13): skutečný svět, nástroj
  // otočený radiálně — vlastní měření (scripts/lib/camRuleInner.mjs).
  if (!bore && r.S && await isInnerOp(root, r.S.params)) return { name: basename(file), inner: await innerOpCheck(root, r) };
  // KARUSEL PO X (pravidlo 21): dráhy se počítají podélným algoritmem
  // v prohozených osách a všechna pravidla platí TAM („k ose" = dolů ke
  // stolu, svislý držák). Ve skutečných osách kontrola měřila nesmysly
  // (P2 = 200 kolizí vodorovného držáku i s výchozím úhlem). Měří se tedy
  // prohozený výpočet; řádky programu se prohozením nemění → N… sedí.
  const xz = r.calcSim && r.calcSim._xz;
  const carouselXZ = !!(xz && r.calc && r.calc._xz);
  if (carouselXZ) r = { ...r, params: { ...xz.S.params }, calc: r.calc._xz.calc, calcSim: xz.calc };
  // Meze téhož výpočtu: u karuselu prohozené (rozsah X stroje = rozsah „Z"
  // měření = poloměr). Z původních `prog.zLimits` se hlásil zbytek i mimo
  // rozsah X (u3-beyond poloměr 69…526 při rozsahu 705,9…901; audit 24. 11. 2026).
  const zLim = (carouselXZ ? xz.S.zLimits : prog.zLimits) || {};
  // Totéž pro meze X: u karuselu rozsah výšky stroje = X min / X max měření.
  const xLimM = (carouselXZ ? xz.S.xLimits : prog.xLimits) || {};
  const P = r.params;
  const ap = parseFloat(P.depthOfCut);
  // ČELNÍ HRUBOVÁNÍ: vrstva má hloubku v Z a průchod jede v X. Měří se stejným
  // kódem v prohozených osách — „X" měření = Z stroje (zleva zrcadlo), „Z"
  // měření = X stroje. Model úběru dál běží ve skutečných souřadnicích.
  const face = P.roughingStrategy === 'face';
  // KOPÍROVACÍ (pravidlo 23): průchody souběžně s konturou — tříska se měří
  // KOLMO k pohybu (`perpChip`), pravidla o vrstvách (P3 tenká vrstva / dno,
  // P4, P7, P8, souvislost přes hrb) se na ně nevztahují.
  const copy = P.roughingStrategy === 'copy';
  // Varování „Koník/Čelisti Z …: první čelní vrstva vezme B mm" (roughFace.js) → výjimka P3 níž.
  const limitBite = (() => {
    for (const e of r.errors || []) {
      const m = typeof e === 'object' && e && /první čelní vrstva vezme ([\d.]+) mm/.exec(e.msg || '');
      if (m) return parseFloat(m[1]);
    }
    return null;
  })();
  // Z meze z téhož varování („Koník Z 79.37: …") — značka zbytku u meze níž.
  const limitAt = (() => {
    for (const e of r.errors || []) {
      const m = typeof e === 'object' && e && /^(?:Koník|Čelisti) Z (-?[\d.]+): první čelní vrstva/.exec(e.msg || '');
      if (m) return parseFloat(m[1]);
    }
    return null;
  })();
  const faceZ0 = face ? ((r.calc.passes || []).find(q => q.type === 'face')?.z ?? null) : null;
  const sF = P.roughingSide === 'left' ? -1 : 1;
  const T = face ? (p) => ({ ...p, x: sF * p.z, z: p.x }) : (p) => p;
  const TL = face ? (loops) => loops.map(l => l.map(T)) : (loops) => loops;
  // Břit = nejnižší bod stopy nástroje pod programovaným bodem (kulatá R, polygon rádius nosu).
  const lift = Math.max(0, -Math.min(...toolFootprint(P).map(q => T(q).x)));
  const ins = getInsert(P);
  const airLeadMin = Math.max(AIR_MIN_LEN, (parseFloat(P.retractDistance) || 2) + 4);
  const airFp = (() => { try { const f = toolFootprint(P); return f && f.length > 2 ? f : null; } catch { return null; } })();
  // Čelně s předstihem hrany (polygon `faceLayerEdgeLead`, DN 62,5°): plánovací
  // stopa nezná hranu, která sahá až 7 mm pod nos — první vrstvy nad čelem
  // řežou jen jí a úvod se měřil celý jako vzduch. Dotyk se bere i obrysem destičky.
  const airFpEdge = (() => {
    if (!face || !ins.faceLayerEdgeLead) return null;
    try { const f = insertWorldLoop(P, P.roughingSide === 'left'); return f && f.length > 2 ? f : null; } catch { return null; }
  })();
  // Břit ve SKUTEČNÝCH osách (lift výš je čelně v prohozených).
  const liftR = Math.max(0, -Math.min(...toolFootprint(P).map(q => q.x)));
  const partingOk = !!ins.cutsFullWidth;
  // P6: dovolený úhel posuvu k ose. Polygon nikdy strměji než spodní hrana.
  // Čelně: úhel zanoření (pravidlo 6, „Čelně"); spodní hrana podélného plátku tu neplatí.
  // 0° = bez zanořování platí pro HRUBOVÁNÍ (pravidlo 6 je pravidlo
  // hrubovacích drah); nájezd dokončování jede dál pod úhlem plátku.
  const plungeLimitFinish = partingOk ? 90
    : (P.toolShape === 'polygon' && !face ? Math.min(getEffectivePlungeAngle(P), ins.autoPlungeAngleDeg) : getEffectivePlungeAngle(P));
  const plungeLimit = !partingOk && !face && plungeDisabled(P) ? 0 : plungeLimitFinish;
  const allowX = parseFloat(P.allowanceX) || 0;
  const spR = r.calcSim.simPath;
  const sp = face ? spR.map(T) : spR;
  const lines = r.gcode.split('\n');
  const finishFromLine = lines.findIndex(l => /^[;(]\s*---\s*DOKON/.test(l));
  const N = (i) => { const t = (lines[sp[i].originalLineIdx] || '').trim(); const m = /^N\d+/.exec(t); return m ? m[0] : `#${i}`; };
  const txt = (i) => (lines[sp[i].originalLineIdx] || '').trim();

  const rm = new MaterialRemoval(P, r.calcSim.stockPathSegments, {});
  // Tenká vrstva se měří proti OFFSETOVÉ čáře polotovaru (pravidlo 9: ta čára
  // je materiál, vrstvy jsou kotvené na ní) — proti nakreslenému odlitku by
  // první vrstva vyšla o Přídavek X polotovaru tenčí, ačkoli bere přesně ap.
  const rmPlan = new MaterialRemoval(P, r.calcSim.stockPathSegments, { planningOutline: true });
  let partR = offsetSilhouetteLoop(r.calc.contourSegments);
  // KARUSEL: „X0" v prohozených osách je spodní plocha dílu, ne osa — pod ni se
  // neobrábí ani za vnějším průměrem (prstenec polotovaru, zigzagRough.js
  // `floorLayerX`). Dno tam = spodní plocha + přídavek a roh u paty stěny je
  // dosah nosu (audit 24. 11. 2026, karusel od středu r 842–896).
  if (carouselXZ && partR && partR.length > 2) {
    let zA = Infinity, zB = -Infinity;
    for (const s of r.calcSim.stockPathSegments || []) for (const p of [s.p1, s.p2]) if (p) { zA = Math.min(zA, p.z); zB = Math.max(zB, p.z); }
    for (const p of partR) { zA = Math.min(zA, p.z); zB = Math.max(zB, p.z); }
    const slab = [{ x: -1, z: zA - 50 }, { x: 0, z: zA - 50 }, { x: 0, z: zB + 50 }, { x: -1, z: zB + 50 }];
    try { const u = polyUnion([partR], [slab]); if (u && u[0]) partR = u.sort((a, b) => Math.abs(polyArea([b])) - Math.abs(polyArea([a])))[0]; } catch { /* beze změny */ }
  }
  // Přídavek se měří KOLMO od dílu (jako offset), ne svisle — na šikmé
  // stěně je svislá vzdálenost k přídavkové čáře mnohem větší než Přídavek X.
  // + Přídavek na hotovo: hrubování ho nechává vždy (calculatePipeline), a kde
  // dokončení nejede (rozsah úseku, nedosažitelný kus), zůstane stát.
  const allow = Math.max(allowX, parseFloat(P.allowanceZ) || 0) + (parseFloat(P.finishAllowance) || 0);
  let allowLoopR = partR;
  try { const o = polyOffset([partR], allow); if (o && o[0]) allowLoopR = o.sort((u, v) => v.length - u.length)[0]; } catch { /* bez offsetu */ }
  const part = TL([partR])[0], allowLoop = TL([allowLoopR])[0];
  // Kam až smí dráha (střed nosu) dojet — offsetová dráha i s přídavky.
  // Čelně se offsetová dráha (segmenty v osách stroje) neotáčí; mez dává
  // přídavková čára + zdvih břitu.
  const offsetXAt = face
    ? (z) => { const t = topXOnLoop(allowLoop, z); return t === null ? null : t + lift; }
    : makePassHelpers(r.calc.offsetPath || []).offsetXAt;
  const dir = P.roughingSide === 'left' ? -1 : 1;
  // Hrubovací offset stěny jako lomená čára (oblouky po 16 bodech) — P6 „po
  // stěně". Bere se dráha nosu po HOTOVÉ kontuře (`finishRefPath`) a „po
  // stěně" = ve vzdálenosti přídavku (`allow`) od ní: cik cak jede jízdu po
  // stěně „po hrubovacím offsetu s přídavkem na hotovo" (pravidlo 20) —
  // lathe-zigzag-left-10 přesně 0,20 mm = přídavek; `calc.offsetPath` je
  // u cik caku jinde (23–59 mm).
  const offsetPoly = face ? null : (() => {
    const out = [];
    for (const s of r.calc.finishRefPath || []) {
      if (!s || s.isDegenerate) continue;
      if (s.type === 'arc' && Number.isFinite(s.startAngle) && Number.isFinite(s.endAngle)) {
        let a0 = s.startAngle, a1 = s.endAngle;
        if (s.dir === 'G2' && a1 > a0) a1 -= 2 * Math.PI;
        if (s.dir !== 'G2' && a1 < a0) a1 += 2 * Math.PI;
        const seg = [];
        for (let k = 0; k <= 16; k++) { const ang = a0 + (a1 - a0) * k / 16; seg.push({ x: s.cx + Math.sin(ang) * s.r, z: s.cz + Math.cos(ang) * s.r }); }
        out.push(seg);
      } else if (s.p1 && s.p2) out.push([s.p1, s.p2]);
    }
    return out.length ? out : null;
  })();
  // P7/P8 (hrb, pořadí úseků) jsou v pravidlech jen podélně — čelně se nehodnotí.
  // Co po CELÉM programu zůstane stát: „nehotová pravá strana" se měří jen
  // z materiálu, který program později opravdu odebere. Zbytek, který tam
  // zůstane navždy (klín u strmé stěny, kam hrubování při úhlu zanoření
  // nedosáhne — hlásí ho P3), pořadí neporuší: dodělat se nedá nikdy
  // (karusel: P7 „vpravo ještě 50,63 mm" = přesně klín v drážce, 11. 11. 2026).
  let finalLoops = null;
  if (!face) {
    const rmEnd = new MaterialRemoval(P, r.calcSim.stockPathSegments, {});
    rmEnd.advanceTo(spR, spR.length - 1);
    finalLoops = rmEnd.model ? rmEnd.model.loops : null;
  }
  let holderStep = 0;
  if (!face && P.respectInsertGeometry) {
    try { const h = holderWorldLoop(P, false); if (h && h.length) holderStep = -Math.min(...h.map(p => p.z)) + 0.1; } catch { /* bez držáku */ }
  }
  const order = face ? { onPassStart: () => {}, found: { hump: [], order: [] } }
    : makeOrderChecks({ ap, part, allowLoop, stockLoop: rm.baseLoop, guides: r.calc.interferenceGuides,
      cutsFullWidth: partingOk, offsetXAt, dir, topAt, topXOnLoop, pointInLoop, finalLoops, sp,
      zigzag: P.roughingStrategy === 'zigzag', noseR: parseFloat(P.toolRadius) || 0 });
  let afterRapid = true;
  const found = { chip: [], air: [], plunge: [], endMid: [], thin: [], fin22: [] };
  const thinCand = [];
  const pendingEnd = [];
  const layerEnds = [];   // konce vrstev (P4 schod podle úhlu zanoření)
  // Upichovák s ČELNÍM výstupem (zápichy vedle sebe, pravidlo 17) — strategie
  // v parametrech může zůstat „podélně", program je ale radiální. Zápich končí
  // na dně, ne uprostřed vrstvy (uživatel 22. 11. 2026: jede kolmo celou
  // šířkou); P4 tu měřil celou hloubku zápichu (range-parting-plunge 40–64 mm).
  const partingPlungeOut = partingOk && /HRUBOVANI \(CELNI/.test(r.gcode);
  // HRANICE ROZSAHU Z (pravidla 4, 11, 12): vrstva smí skončit, kde by o 1 mm
  // dál OBRYS DESTIČKY přejel konec rozsahu — stěnu pod X max (`rangeEndZ`)
  // nebo ruční rozsah 📐. Meze platí pro obrys destičky, ne pro střed nosu
  // (xmax-wall: stěna Z269,63, konce vrstev Z272,927 = stěna + přesah 3,3).
  // Jen podélně (čelně jsou osy měření prohozené).
  const extR = insertExtent(P);
  const zlR = zLim;
  const rangeZ = (zlR.rangeActive && Number.isFinite(zlR.rangeStart) && Number.isFinite(zlR.rangeEnd))
    ? [Math.min(zlR.rangeStart, zlR.rangeEnd), Math.max(zlR.rangeStart, zlR.rangeEnd)] : [-Infinity, Infinity];
  if (Number.isFinite(r.calc.rangeEndZ)) {
    // Zleva se jede k +Z (konec rozsahu nahoře), zprava k −Z (dole).
    if (P.roughingSide === 'left') rangeZ[1] = Math.min(rangeZ[1], r.calc.rangeEndZ);
    else rangeZ[0] = Math.max(rangeZ[0], r.calc.rangeEndZ);
  }
  // SCHOD OD MATERIÁLU NAD VRSTVOU (pravidlo 6 „Čelně", audit 26. 11. 2026):
  // první schod na přechodu z mezní čáry nemá nad sebou konec mělčí vrstvy —
  // mělčí vrstvy tam nejsou, protože pod mezní čarou nic nebraly (face-psknr
  // `N950`: vrstvy Z272,9–292,9 vynechané, nad koncem stojí válec odlitku X21,8).
  // Konec je fyzikální, když by OBRYS DESTIČKY o 1 mm dál zajel do materiálu
  // výš než horní hrana téže vrstvy (edge + ap) — ten vrstva brát nemá.
  // Tolerance ±0,15 jako u schodu podle úhlu: generátor (face/insertGuard.js)
  // měří mez od konců mělčích vrstev, ne od skutečného materiálu, a končí
  // 0,35–1,1 mm před dotykem (face-psknr `N950` 1,10, casting-axial `N2080` 1,05).
  const insLoopT = (() => {
    try {
      const l = insertWorldLoop(P, P.roughingSide === 'left');
      if (!l || l.length < 3) return null;
      const out = [];
      for (let k = 0; k < l.length; k++) {
        const a = T(l[k]), b = T(l[(k + 1) % l.length]);
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.25));
        for (let j = 0; j < n; j++) out.push({ x: a.x + (b.x - a.x) * j / n, z: a.z + (b.z - a.z) * j / n });
      }
      return out;
    } catch { return null; }
  })();
  const blockedAbove = (q, loops) => {
    if (!insLoopT) return false;
    const zN = q.e + q.dir * 1.15, top = q.edge + ap + TOL_AP;
    for (const p of insLoopT) {
      const pt = { x: q.d + p.x, z: zN + p.z };
      if (pt.x <= top) continue;
      for (const l of loops) if (pointInLoop(pt, l) === 'inside') return true;
    }
    return false;
  };
  // Čelně jede vrstva po poloměru k ose (řádek = X): konec na 📐 X min (+ přesah
  // nosu pod střed) je konec rozsahu, ne konec uprostřed materiálu (průchod nožů
  // čelně 14. 12. 2026, úsek „do Ø“ s X min 28,7).
  const xMinFace = face ? rangeX.xBoundValue(xLimM, 'min') : null;
  const xBelowFace = face ? Math.max(0, -Math.min(...toolFootprint(P).map(q => q.x))) : 0;
  const pastRange = (q) => (face
    ? q.dir < 0 && xMinFace !== null && q.e - 1 - xBelowFace < xMinFace - 0.05
    : (q.dir < 0
      ? q.e - 1 - extR.zNeg < rangeZ[0] - 0.05
      : q.e + 1 + extR.zPos > rangeZ[1] + 0.05));

  const hRuns = [];
  let hRun = null;
  // P12: řez nad 📐 X max (scripts/lib/camRuleXMax.mjs), jen podélně.
  const xMaxChk = makeXMaxCheck({ xMax: face ? null : rangeX.xBoundValue(xLimM, 'max'), noseLift: ins.noseLiftX || 0 });
  // Vysvětlené posuvy vzduchem (scripts/lib/camRuleAirMarks.mjs): zbytek před
  // předchozím pohybem a úběr každého pohybu.
  let lastLoopsR = null;
  let loopsAtPass = null;
  const cutAt = [];
  for (let i = 1; i < sp.length; i++) {
    const a = sp[i - 1], b = sp[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-9) { rm.advanceTo(spR, i); continue; }
    const before = Math.abs(rm.model.area());
    const loopsBefore = TL(rm.model.loops);
    if (sp[i - 1].type === 'G0' || !loopsAtPass) loopsAtPass = loopsBefore;   // stav před průchodem (od rychloposuvu)
    const loopsBeforeR = rm.model.loops;   // skutečné osy (P6 nájezd dokončování)
    const prevR = lastLoopsR; lastLoopsR = loopsBeforeR;
    const loopsBeforePlanR = rmPlan.model ? rmPlan.model.loops : null;
    if (b.type !== 'G0') {
      xMaxChk.note(i, a, b, a.type, sp[i + 1] ? sp[i + 1].type : null, finishFromLine >= 0 && sp[i].originalLineIdx > finishFromLine, (z) => topAt(loopsBefore, z));
      // Pohyb jede po hrubovacím offsetu stěny (P3/P6 — viz `offsetPoly`).
      const onWall = () => {
        if (!offsetPoly) return false;
        for (let k = 0; k <= 8; k++) {
          const t = k / 8;
          if (Math.abs(distToPoly(offsetPoly, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) - allow) > 0.15) return false;
        }
        return true;
      };
      // CIK CAK — „u stěny pod trojúhelníkem rampy se krátce bere víc než ap"
      // (pravidlo 20, schváleno): u vodorovné vrstvy cik caku se do třísky
      // nepočítají sloupce do délky rampy (ap / tan úhlu zanoření) + R od
      // jejích konců (lathe-zigzag-left-10 `N1470` 10,6 mm při ap 8 na konci
      // u stěny). Jízda po stěně cik caku sbírá schody mezi vrstvami — to
      // není vrstva, tříska se jí neměří (`N1690` po offsetu stěny).
      const zz = P.roughingStrategy === 'zigzag' && !face;
      // Vrstva cik caku po dně spodku stoupá/klesá mírně se dnem (carousel-
      // zigzag-po-x `N4450` Z108,201 → 108,609 na 9,5 mm) — pořád je to vrstva
      // a pod trojúhelníkem rampy vrstvy nad ní platí totéž (audit 26. 11. 2026).
      const zzLayer = zz && Math.abs(b.x - a.x) <= 0.1 * Math.abs(b.z - a.z) && len > 1;
      const zzZone = ap / Math.tan(Math.max(1, Math.min(plungeLimit, 89)) * Math.PI / 180) + lift;
      const inZzEnd = (z) => zzLayer && Math.min(Math.abs(z - a.z), Math.abs(z - b.z)) < zzZone;
      let worstChip = 0;
      // P3 — tříska: materiál nad břitem v každém bodě pohybu (stav PŘED ním).
      // Čelně jen podle ÚBĚRU (níž): vrstva končí o strmé zúžení a řádek pod
      // středem nosu tam vede tělem DÍLU za stěnou — „materiál nad břitem"
      // by započítal celý díl (part-16 N2690: 23 mm, reálně ubráno 3,0 mm).
      let worst = 0;
      // TŘÍSKA = tloušťka, která vydrží aspoň na 0,5 mm šířky (minimum v okně
      // podél Z). Proužek užší než to (konce sousedních vrstev o 0,1 mm jinde —
      // part-1 `N540`: vrstvy končí na Z257,468 / 257,614 / 257,506, proužek
      // 0,1 mm široký přes dvě vrstvy hlášen „5,68 mm") třískou ap není.
      const winMax = (vals, w) => {
        let m = 0;
        for (let k = 0; k + w <= vals.length; k++) { let lo = Infinity; for (let j = k; j < k + w; j++) lo = Math.min(lo, vals[j]); if (lo > m) m = lo; }
        if (vals.length < w && vals.length) m = Math.max(m, Math.min(...vals));
        return m;
      };
      const n = face ? -1 : Math.max(1, Math.ceil(len / SAMPLE));
      const chipPts = [];
      for (let k = 0; k <= n; k++) {
        const t = k / n, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
        const top = topAt(loopsBefore, z);
        if (top !== null && top - (x - lift) > worst) worst = top - (x - lift);
        chipPts.push(top !== null && !inZzEnd(z) ? top - (x - lift) : 0);
      }
      worstChip = Math.max(worstChip, winMax(chipPts, 2));
      let worstPlan = 0, cutPlan = 0;
      if (rmPlan.model) {
        const beforePlan = Math.abs(rmPlan.model.area());
        const lp = TL(rmPlan.model.loops);
        for (let k = 0; k <= Math.max(n, 1); k++) {
          const t = n > 0 ? k / n : 0, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
          const top = topAt(lp, z);
          if (top !== null && top - (x - lift) > worstPlan) worstPlan = top - (x - lift);
        }
        rmPlan.advanceTo(spR, i);
        cutPlan = beforePlan - Math.abs(rmPlan.model.area());
      }
      rm.advanceTo(spR, i);
      const cut = before - Math.abs(rm.model.area());
      cutAt[i] = cut;
      // P3 — TŘÍSKA PODLE ÚBĚRU (29. 9. 2026): tloušťka, kterou pohyb v některém
      // sloupci Z OPRAVDU ubral (povrch zbytku před × po). Sloupec pod středem
      // nestačí: materiál PŘED nosem (stěna, na kterou kružnice nosu narazí dřív
      // než spodek) tam není vidět — vrstva u stěny údolí tak brala dvě vrstvy
      // naráz a kontrola hlásila 0.
      if (cut > 0.05) {
        const loopsAfter = TL(rm.model.loops);
        const zA = Math.min(a.z, b.z) - lift - 0.25, zB = Math.max(a.z, b.z) + lift + 0.25;
        // Sloupec se měří TĚSNĚ VEDLE mřížky z obou stran: padne-li Z přesně
        // na svislou hranu, topXOnLoop vrátí před řezem horní a po něm dolní
        // konec téže stěny → falešná tříska výšky celé stěny (part-22 N160:
        // schod odlitku Z 196,278 X 64,4→16,7 = „47,6 mm", reálně 1,3 mm).
        const chipCols = [];
        for (let zg = zA; zg <= zB + 1e-9; zg += 0.25) { let dCol = 0; for (const z of [zg - 1e-4, zg + 1e-4]) {
          const t0 = topAt(loopsBefore, z);
          if (t0 === null) continue;
          const t1 = topAt(loopsAfter, z);
          // Sloupec vybraný celý: až ke SPODKU materiálu ve sloupci (čelně je
          // osa měření Z stroje; podélně ne vždy osa — odlitek s šikmým spodkem,
          // part-13 Z −1…0 klín X107…109,9 vybraný celý hlášen „109,92 mm").
          // Odlitek s dutinami (čelně lathe-face-casting-axial: sloupec přes
          // oddělené kusy, „vrchol − spodek" hlásil 587 mm) → úbytek DÉLKY
          // materiálu ve sloupci, ne rozdíl výšek.
          const d = Math.min(t0 - (t1 !== null ? t1 : bottomAt(loopsBefore, z)),
            colLen(loopsBefore, z) - colLen(loopsAfter, z));
          if (d > worst) worst = d;
          if (!inZzEnd(z) && d > dCol) dCol = d;
        } chipCols.push(dCol); }
        worstChip = Math.max(worstChip, winMax(chipCols, 3));
      }
      // P3 — CO SE ZA TŘÍSKU NEPOČÍTÁ (audit 21.–22. 11. 2026, roztřídění P3):
      //  • DOKONČOVÁNÍ: pravidlo 3 je o vrstvách hrubování; dokončení jede po
      //    přídavku a sloupec materiálu pod ním je výška stěny dílu (part-1
      //    `G1 X31.140 Z257.214` hlášeno 30 mm).
      //  • ČISTÝ VÝJEZD V X OD OSY (po stěně/čele): sloupec v Z = výška stěny,
      //    kterou pohyb jen ošlehne (49 řádků). Tloušťka třísky je tu v Z —
      //    úběr ÷ délka pohybu. Zanoření K OSE se dál měří sloupcem. Jen
      //    podélně: čelně je to pohyb v Z stroje a u krátkého pohybu s velkou
      //    kulatou by úběr ÷ délka započítal celý kruh nosu (part-23 R10
      //    `N2610` „4,21 mm"); čelně se tříska měří úběrem po sloupcích výš.
      const finishLine = finishFromLine >= 0 && sp[i].originalLineIdx > finishFromLine;
      // Skoro radiální (Z nejvýš desetina délky — výjezd po čele `X18.140
      // Z257.514` z Z257,518) a aspoň 1 mm: u kratičkého pohybu (0,002 mm,
      // part-1 `G1 X36.180`) by úběr ÷ délka vyletěl na desítky mm.
      const dxOut = b.x - a.x;
      const outwardX = !face && dxOut > 1 && Math.abs(b.z - a.z) <= 0.1 * dxOut;
      // Cik cak — SJEZD RAMPOU u stěny (pravidlo 20: „u stěny pod trojúhelníkem
      // rampy se krátce bere víc než ap"): šikmý pohyb dolů nejvýš o ap
      // (lathe-zigzag-left-valley `N5810` 3,26 mm, carousel-zigzag-po-x `N4470`).
      const zzRamp = zz && b.x < a.x - 0.05 && Math.abs(b.z - a.z) > 0.05 && a.x - b.x <= ap + 0.05;
      const chipV = outwardX ? cut / dxOut : (zz && (onWall() || zzRamp) ? 0 : worstChip);
      //  • UPICHOVÁK ZANOŘUJE KOLMO CELOU ŠÍŘKOU (uživatel 22. 11. 2026: „tak má
      //    jet kolmo a celou stranou plátku, jinak to ani nejde"). Radiální
      //    zanoření k ose není vrstva — sloupec tu byl celá hloubka zápichu
      //    (part-20 `G1 X31.766` „98,7 mm"). Krok vedle sebe hlídá pravidlo 17.
      // Ve SKUTEČNÝCH osách stroje (`spR`) — čelně jsou `a`/`b` prohozené.
      const ra = spR[i - 1], rb = spR[i];
      const partingPlunge = partingOk && rb.x < ra.x && Math.abs(rb.z - ra.z) <= 0.1 * (ra.x - rb.x);
      // Tolerance pravidla 3 (uživatel 23. 11. 2026): polygon — první vrstva
      // pod NEDOTČENÝM polotovarem smí vzít až ap + rádius nosu (mřížka počítá
      // se středem nosu; part-4 `N160` 2,7 mm při ap 2,5 a R 1,2).
      const polyFirst = () => {
        if (P.toolShape !== 'polygon' || !(chipV <= ap + liftR + TOL_AP)) return false;
        const SL = TL([rm.baseLoop || []]);
        // Stav PŘED PRŮCHODEM: co na šikmém dojezdu první vrstvy o kus dřív ubrala
        // táž vrstva, z ní „druhou" nedělá (25. 12. 2026, ap 1,5, u5 SB `N200` 1,97 mm).
        const zm = (a.z + b.z) / 2, tb = topAt(loopsAtPass, zm), ts = topAt(SL, zm);
        return tb !== null && ts !== null && Math.abs(tb - ts) < 0.05;
      };
      // Výjimka pravidla 3 (uživatel 26. 11. 2026): kulatá čelně — první kroky
      // sestupu pod úhlem zanoření pod osazením. Krok vezme horní půlkou nosu
      // sloupec, který vrstvy nad ním kvůli osazení nechaly (part-23 R10 `N2180`
      // 9,2 mm při ap 4, part-18 R8 `N2770` 5,6 při ap 3); jemnější krok by musel
      // být ~0,2 mm. Smí nejvýš rádius nosu. Krok = konec o vrstvu (ap) mělčí
      // vrstvy minus tento konec, 0,01 … ap·tan(zanoření) + 0,15 směrem k ose.
      const roundDescent = () => {
        if (!face || !ins.faceDescentAtPlungeAngle || !(chipV <= (parseFloat(P.toolRadius) || 0) + TOL_AP)) return false;
        const dzT = b.z - a.z;
        if (!(Math.abs(b.x - a.x) < 1e-6 && Math.abs(dzT) > 1)) return false;
        const dirT = Math.sign(dzT), maxStep = ap * Math.tan(Math.min(89, plungeLimit) * Math.PI / 180) + 0.15;
        // Mělčí vrstva = NEJBLIŽŠÍ vrstva nad touto, nejvýš o ap (uživatel 16. 12.
        // 2026): vrstva u konce 📐 rozsahu leží blíž než ap (u1 RD: 3,654 mm) a
        // sestupuje i pod mezí DRŽÁKU, nejen pod osazením.
        let prev = null;
        for (const L of layerEnds) {
          const d = L.d - b.x;
          if (L.dir === dirT && d > 0.5 && d < ap + 0.1 && (!prev || d < prev.d - b.x)) prev = L;
        }
        return !!prev && (b.z - prev.e) * dirT > 0.01 && (b.z - prev.e) * dirT <= maxStep;   // i drobný sestup (ap 1 u1: RD 0,085 mm pod mezí držáku 1,14 mm, R5 0,049 mm pod stěnou 1,07 mm; obojí ≤ R)
      };
      // Výjimka pravidla 3 (uživatel 28. 11. 2026): čelně první vrstva u meze
      // koníku / čelistí. Plátek za mez nesmí a sahá za střed nosu, takže blíž
      // k čelu se vrstva postavit nedá — aplikace to hlásí varováním „první
      // čelní vrstva vezme … mm" (roughFace.js). Nehlásí se jen vrstva na Z
      // prvního čelního průchodu a jen do tloušťky z varování.
      const limitFirst = () => face && limitBite !== null && faceZ0 !== null
        && Math.abs(b.x - a.x) < 1e-6 && Math.abs(sF * b.x - faceZ0) < 1e-3 && chipV <= limitBite + TOL_AP;
      const chipC = copy && !finishLine && cut > 0.05 ? perpChip(a, b, loopsBefore, TL(rm.model.loops), lift + 3 * ap + 6) : 0;
      if (copy) { if (!finishLine && chipC > ap + TOL_AP) found.chip.push({ i, v: chipC, line: sp[i].originalLineIdx }); }
      else if (!finishLine && !partingPlunge && chipV > ap + TOL_AP && cut > 0.05 && !polyFirst() && !roundDescent() && !limitFirst()) found.chip.push({ i, v: chipV, line: sp[i].originalLineIdx });
      // Vrstva = navazující vodorovné řádky na tomtéž X (cik cak u stěny dojede
      // kus vrstvy jiným posuvem — v-insert-size `N2590 G1 Z583.210` +
      // `N2600 G1 Z593.410 F0.053`; ten kus sám by vyšel „tenký").
      if (Math.abs(b.x - a.x) < 1e-6) {
        if (hRun && hRun.last === i - 1 && Math.abs(hRun.x - b.x) < 1e-6) {
          hRun.worst = Math.max(hRun.worst, worst); hRun.worstPlan = Math.max(hRun.worstPlan, worstPlan);
          hRun.len += len; hRun.cut += cut; hRun.last = i;
          hRun.z0 = Math.min(hRun.z0, b.z); hRun.z1 = Math.max(hRun.z1, b.z);
          if (cut > 0.05 && len > hRun.bestLen) { hRun.i = i; hRun.z = (a.z + b.z) / 2; hRun.bestLen = len; }
        } else {
          hRun = { x: b.x, worst, worstPlan, len, cut, last: i, i, z: (a.z + b.z) / 2, bestLen: cut > 0.05 ? len : 0, edge: b.x - lift,
            z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z), finish: finishLine };
          hRuns.push(hRun);
        }
      }
      // P5 — posuv vzduchem. Vzduch = neubere nic ani z odlitku velkého až po
      // OFFSETOVOU čáru (pravidlo 9: ta čára JE materiál). Měřeno jen proti
      // nakreslenému odlitku se za vzduch počítal pás vůle, kterým emise
      // správně jede posuvem (karusel R5, vůle 1 mm: 19× „Přejezd materiálem
      // posuvem" 4 mm hlášeno jako vzduch, 11. 11. 2026).
      // Dokončení při NULOVÉM přídavku (přídavek X/Z + na hotovo < 0,05 mm)
      // po obrysu nic neubere ze své podstaty — je to nastavení, ne vzduch
      // dráhy (holder-* díly, audit 23. 11. 2026).
      const finishNoAllow = finishLine && allow < 0.05;
      if (len > AIR_MIN_LEN && Math.max(cut, cutPlan) < AIR_CUT_PER_MM * len && !finishNoAllow) found.air.push({ i, v: len, prevR, cut, fin: finishLine });
      // P22 — dokončování ubere nejvýš 2× přídavek (nejméně 0,5 mm) + 0,2
      // (uživatel 30. 11. 2026). Průměrná tloušťka = úběr ÷ (délka + šířka stopy
      // nástroje napříč pohybem) — `chipThickness` sdílený s generátorem
      // (cam/ops/finishCap22.js). Výjimka: roh čela u osy — pohyb, který jde k ose (X ≤ 1 mm
      // ve skutečných osách), dobírá roh, který hrubování u osy nechalo.
      if (finishLine && len > 1 && cut > 0.05) {
        const lim22 = Math.max(2 * allow, 0.5) + 0.2;
        const toAxis = Math.min(spR[i - 1].x, spR[i].x) <= 1;
        const th22 = chipThickness(cut, [spR[i - 1], spR[i]], airFp);
        if (th22 > lim22 && !toAxis) found.fin22.push({ i, v: th22, lim: lim22 });
      }
      // P5 — ÚVODNÍ POSUV VZDUCHEM (audit 27. 11. 2026): posuv hned po
      // rychloposuvu, který jede víc než 3 mm, než se stopa nástroje dotkne
      // materiálu (skutečného ani plánovacího). Průměr úběru na celý pohyb ho
      // neodhalí, když materiál stojí až na konci (karusel po-x: svislé
      // dosednutí 8,9 mm skoro celé vzduchem, `G1 Z108.132` z Z117,062).
      // Stejné měřítko, jakým emise úvodní vzduch nahrazuje rychloposuvem.
      else if (len > airLeadMin && !finishLine && sp[i - 1] && sp[i - 1].type === 'G0' && airFp) {
        const ra = spR[i - 1], rb = spR[i];
        const touches = (t) => {
          const cx = ra.x + (rb.x - ra.x) * t, cz = ra.z + (rb.z - ra.z) * t;
          for (const F of airFpEdge ? [airFp, airFpEdge] : [airFp]) {
            const fp = F.map(q => ({ x: q.x + cx, z: q.z + cz }));
            for (const L of [loopsBeforeR, loopsBeforePlanR]) {
              if (!L || !L.length) continue;
              try { const xs = polyIntersect([fp], L); if (xs && xs.length && Math.abs(polyArea(xs)) > 0.005) return true; } catch { /* dál */ }
            }
          }
          return false;
        };
        const stepT = 0.25 / len;
        let t = 0;
        while (t <= 1 && !touches(t)) t += stepT;
        const lead = Math.min(t, 1) * len;
        // Běžný nájezd (rychloposuv zastaví o Bezpečnou vzdálenost nad plánovacím
        // obrysem, nájezd šikmo / po nosu) má na fixtures 3–5 mm (327 z 361 při
        // vzdálenosti 2). Hlásí se jen to, co je jasně delší: vzdálenost + 4 mm.
        if (lead > airLeadMin) found.air.push({ i, v: lead, lead: true });
      }
      // P6 — kolmé zanoření (pohyb k ose strmější než úhel zanoření)
      const dx = b.x - a.x, dz = b.z - a.z;
      // DOTEK BOKEM ≠ ZANOŘENÍ: pod nosem (sloupec dráhy, `worst`) žádný materiál
      // a úběr do tolerance validátoru (0,5 mm²) = plátek jen škrtl bokem o
      // materiál vedle, do plného nezanořuje (pravidlo 6). Karusel od obvodu ap 10
      // (12. 11. 2026): sjezd posuvem na vrstvu vedle hrany odlitku škrtl šikmou
      // hlavní hranou PSBNR o roh 0,12 mm² NAD začátkem sjezdu (5× „90°").
      // Materiál pod nosem se počítá jako dřív od 0,1 mm². Jen polygon podélně
      // (šikmá hlavní hrana; u kulaté a čelně měří `worst` jinak).
      const sideTouch = P.toolShape === 'polygon' && !face && !(worst > 0.05) && cut <= PLUNGE_MIN_CUT;
      const roughing = !(finishFromLine >= 0 && sp[i].originalLineIdx > finishFromLine);
      // DOKONČOVÁNÍ PO ČELNÍM HRUBOVÁNÍ se měří ve SKUTEČNÝCH osách (audit
      // 22. 11. 2026): dokončení jede po obrysu jako vždy a pravidlo 15 je
      // o sjíždění k OSE. V prohozených osách čelního měření byl každý pohyb
      // podél průměru (`N5220 G1 X19.117 Z251.333`, čistě −Z) „zanoření 90°"
      // — part-23 54 hlášení.
      const pa = face && !roughing ? spR[i - 1] : a, pb = face && !roughing ? spR[i] : b;
      const pdx = pb.x - pa.x, pdz = pb.z - pa.z;
      if (!partingOk && pdx < -0.2 && cut > 0.1 && !sideTouch) {
        const deg = Math.abs(pdz) < 1e-9 ? 90 : Math.atan(Math.abs(pdx) / Math.abs(pdz)) * 180 / Math.PI;
        // Kolmo u strmé stěny (kulatá, pravidlo 6 — uživatel 11. 11. 2026) je
        // schválená výjimka PRO HRUBOVÁNÍ: sjezd po stěně = střed nosu jede po
        // hrubovacím offsetu dílu (emise ho navíc značí „Kolmo u stěny").
        // Po offsetu = KOLMÁ vzdálenost od offsetové dráhy (`onWall` výš; ne X
        // ve stejném Z — u strmé stěny dá malá odchylka v Z velkou v X a offset
        // má v jednom Z víc průsečíků, cik cak `N1690` 71° po stěně neprošel).
        // Cik cak (pravidlo 20, „Schody na stěnách spodku"): jízda po
        // hrubovacím offsetu šikmé stěny shora do rohu u dna, svislá stěna
        // svisle dolů — schválená výjimka; jen pohyb, který po offsetu
        // opravdu jede (lathe-zigzag-left-10 `N1690 G1 X66.220 Z115.732` 71°).
        const wall = roughing && (wallPlungeOn(P) || P.roughingStrategy === 'zigzag')
          && (/Kolmo u stěny/.test(lines[sp[i].originalLineIdx] || '') || onWall());
        const lim = wall ? 90 : roughing ? plungeLimit : plungeLimitFinish;
        // NÁJEZD DOKONČOVÁNÍ SVISLE (uživatel 22. 11. 2026: „nájezd do hloubky
        // na hotovo by mohl jít svisle dolů, když by materiál jen objížděl —
        // pokud by bral jen na hotovo a plátek by to dovolil"). První řezný
        // pohyb dokončení po rychloposuvu smí být strmější než úhel zanoření,
        // když jde do materiálu nejvýš o Přídavek na hotovo a úhel nepřesáhne
        // strop plátku (`plungeAngleMaxDeg`: kulatá 89° ≈ kolmo, polygon =
        // spodní hrana). Hloubka = materiál nad břitem na konci nájezdu.
        let finishApproachOk = false, depth = null;
        if (!roughing && spR[i - 1].type === 'G0') {
          const top = topAt(loopsBeforeR, pb.z);
          depth = top === null ? 0 : top - (pb.x - liftR);
          finishApproachOk = deg <= (ins.plungeAngleMaxDeg ?? 0) + 1
            && depth <= (parseFloat(P.finishAllowance) || 0) + TOL_AP;
        }
        // Cik cak — SVISLÉ DOJETÍ DO TROJÚHELNÍKU U STĚNY (pravidlo 20, výjimka
        // uživatele 24. 11. 2026): první posuv po rychloposuvu k začátku rampy
        // nebo jízdy po stěně smí jít svisle do zbytku pod rampou / schody vyšších
        // vrstev, nejvýš o ap pod nosem (stock-valley `N2940` 3 mm, left-10 `N1760`).
        const zzEntry = roughing && P.roughingStrategy === 'zigzag' && !face && deg >= 85
          && sp[i - 1] && sp[i - 1].type === 'G0' && worst <= ap + TOL_AP;
        // Cik cak — DOKONČENÍ PO VYHRUBOVANÉ STĚNĚ (pravidlo 20, výjimka
        // z pravidla 15: „strmý kus až po svislé čelo se dokončí, pokud nad
        // ním stojí nanejvýš přídavek"; `zigzagSteepLimit` v ops/zigzagFloor.js).
        // Pohyb bere v průměru nejvýš přídavek (úběr ÷ délka) — round-r10-face-
        // small-fillet s úzkým držákem: čelo za dílem X30 → X0 bere 0,14 mm.
        const zzFinWall = !roughing && P.roughingStrategy === 'zigzag' && !face
          && cut / Math.max(Math.hypot(pdx, pdz), 1e-6) <= allow + TOL_AP;
        // Kopírovací — STOUPAJÍCÍ ČELO SHORA DOLŮ (pravidlo 23, výjimka uživatele
        // 7. 12. 2026): sjezd po čele, které má na straně volného konce vzduch.
        // Pohyb smí brát jen materiál na té straně od své dráhy (dál než R + 0,3
        // na druhé straně nic) — to je čelní soustružení, ne zanoření.
        const copyFace = copy && roughing && deg > lim + 1 && faceSideOnly(a, b, loopsBeforeR, rm.model.loops,
          P.roughingSide === 'left' ? -1 : 1, (parseFloat(P.toolRadius) || 0) + 0.3);
        if (deg > lim + 1 && !finishApproachOk && !zzEntry && !zzFinWall && !copyFace) found.plunge.push({ i, v: deg, lim, depth, cut, under: worst, line: sp[i].originalLineIdx });
      }
      // P7/P8 — posuzuje se na první vrstvě (posuv v Z) po rychloposuvu.
      // Obrácená vrstva Cik cak (pravidlo 20) jede ze vzduchu za hrbem KE stěně
      // (proti směru obrábění) — přes hrb nepřejíždí, P7/P8 se na ni nevztahuje.
      const reversed = P.roughingStrategy === 'zigzag' && dz * dir > 0;
      if (afterRapid && Math.abs(dx) < 1e-6 && Math.abs(dz) > 1 && !reversed) {
        order.onPassStart(i, b.x, a.z, b.x - lift, loopsBefore);
        afterRapid = false;
      }
      // P4 (návrh) — konec vrstvy: posuv v Z, po něm rychloposuv nebo odjezd
      // nahoru, a hned za koncem (1 mm dál ve směru jízdy) stojí materiál
      // téže vrstvy, přičemž díl tam leží pod břitem.
      const next = sp[i + 1];
      const axial = Math.abs(dx) < 1e-6 && Math.abs(dz) > 1;
      // Konec vrstvy je i tam, kde za ní jede posuvem krátký VÝJEZD zpět po téže
      // ose (čelně „Výjezd v X (stěna)“ bez dojezdu — part-18 Z215,932): jinak
      // se konec nezapsal a sestup pod ním neměl s čím srovnat.
      const backOut = next && next.type !== 'G0' && Math.abs(next.x - b.x) < 1e-6
        && Math.sign(next.z - b.z) === -Math.sign(dz) && Math.abs(next.z - b.z) <= airLeadMin;
      // Čelně řeže vrstva vždy K OSE (řádek klesá); pohyb od osy je výjezd (`Výjezd v X
      // (stěna)`), ne konec vrstvy — „materiál za ním“ je díl (průchod nožů čelně 16. 12. 2026, PDNNN).
      if (axial && !(face && dz > 0) && next && (next.type === 'G0' || next.x > b.x + 0.5 || backOut))
        pendingEnd.push({ i, zN: b.z + Math.sign(dz) * 1, edge: b.x - lift, d: b.x, e: b.z, dir: Math.sign(dz) });
    } else {
      // Konec průchodu (včetně dojezdu) = první rychloposuv: teprve teď se
      // ptáme, jestli za koncem vrstvy zůstal stát její materiál.
      for (const q of pendingEnd) {
        // Materiál za koncem, a přitom by tam dráha na téže hloubce ještě mohla jet
        // (offsetová dráha tam leží pod ní) — tedy nebránila kontura ani přídavek.
        // Čelně se měří MÍSTNĚ (`slabTopAt`): materiál v pásu vrstvy a díl
        // (přídavková smyčka) přímo pod břitem 1 mm za koncem.
        const top = slabTopAt(TL(rm.model.loops), q.zN, q.edge + 0.05, q.edge + ap + TOL_AP);
        // Díl brání, když by nos (kružnice rádiusu kolem středu na téže hloubce
        // 1 mm dál) zajel do přídavkové smyčky — místně, ne vrch sloupce.
        const noseHits = (() => {
          const R = Math.max(lift, 0.05);
          for (let j = 0; j <= 12; j++) {
            const a = Math.PI * j / 12;
            const pt = { x: q.d - R * Math.sin(a) + 0.05, z: q.zN + R * Math.cos(a) };
            if (pointInLoop(pt, allowLoop) === 'inside') return true;
          }
          return false;
        })();
        const offX = noseHits ? Infinity : null;
        // SCHOD PODLE ÚHLU ZANOŘENÍ (audit 22. 11. 2026, pravidla 4 a 6): vrstva
        // smí skončit nejvýš o ap·tan(úhel zanoření) PŘED koncem vrstvy o ap
        // mělčí — dál by zadní roh / spodní hrana destičky řezala do schodu,
        // který ta mělčí vrstva nechala (pravidlo 6 „Čelně", schodiště PSKNR
        // −15° potvrzené uživatelem 12. 11. 2026 jako fyzikální). Materiál za
        // takovým koncem není „uprostřed vrstvy" — lathe-face-casting-axial
        // 70 hlášení, konce po 1,07 mm = 4 · tan 15°.
        // Schod musí být PRÁVĚ ap·tan(úhel) (± 0,15) — konce na stejném Z
        // (xmax-wall, stěna) schodem nejsou.
        // Úhel schodu dává nastavené zanoření, spodní hrana destičky
        // (`plungeAngleMaxDeg`) NEBO natočení destičky (`guideRotDeg` — zadní
        // roh níž než špička): face-cylinder ap 2 → 0,536 = 2·tan 15° při
        // zanoření 45° a natočení −15°.
        const stepNoms = [plungeLimit, ins.plungeAngleMaxDeg, Math.abs(ins.guideRotDeg || 0)]
          .filter(a => Number.isFinite(a) && a > 0 && a < 89)
          .map(a => ap * Math.tan(a * Math.PI / 180)).filter(s => s > 0.2);
        // SCHOD OD DRŽÁKU (pravidlo 2, audit 24. 11. 2026): hlubší vrstva smí
        // nejvýš o levou šířku držáku + rezervu 0,1 za konec mělčí vrstvy —
        // tam stojí schod, který mělčí vrstva kvůli držáku nechala
        // (toolEnvelope.js `mainStair`; long-pclnr-valley konce po 3,772 =
        // 3,672 + 0,1). Šířka z obdélníku kolem obrysu držáku jako v generátoru.
        // Generátor bere PŘESNÝ obrys držáku ve výškách schodu (toolEnvelope.js
        // `stairReach`), takže krok je nejvýš levá šířka držáku + rezerva —
        // konec mezi tím a koncem mělčí vrstvy, za kterým stojí jen výška
        // schodu (≤ ap), je schod od držáku.
        const holderStair = holderStep > 0.2 && layerEnds.some(L => L.dir === q.dir && Math.abs(L.d - (q.d + ap)) < 0.1
          && (L.e - q.e) * q.dir > 0.05 && (L.e - q.e) * q.dir <= holderStep + 0.15);
        // Upichovák (řeže celou šířkou, úhel 90°) žádný schod nemá.
        const stair = !partingOk && (layerEnds.some(L => L.dir === q.dir && Math.abs(L.d - (q.d + ap)) < 0.1
          && stepNoms.some(s => Math.abs((L.e - q.e) * q.dir - s) <= 0.15))
          || (holderStair && top !== null && top - q.edge <= ap + TOL_AP));
        if (top !== null && top > q.edge + 0.2 && (offX === null || offX < q.edge + lift - 0.2) && !stair && !partingPlungeOut && !pastRange(q)
          && !blockedAbove(q, TL(rm.model.loops)))
          found.endMid.push({ i: q.i, v: top - q.edge, e: q.e, d: q.d });
        layerEnds.push(q);
      }
      pendingEnd.length = 0;
      // Rychloposuv VZDUCHEM uvnitř vrstvy (stejná hloubka, jen v Z) průchod
      // nekončí — nový průchod začíná až po odjezdu/příjezdu v X.
      if (Math.abs(b.x - a.x) > 1e-6) afterRapid = true;
      rm.advanceTo(spR, i);
      if (rmPlan.model) rmPlan.advanceTo(spR, i);
    }
  }

  // P3 — tříska se hlásí JEDNOU za řádek G-kódu (nejhorší bod): oblouk nebo
  // dlouhý řádek má v simPath víc bodů a každý se dřív počítal zvlášť
  // (433 hlášení = 311 řádků).
  // Totéž P6 (oblouk dokončení part-23 `N5440` hlášen 46×).
  const onePerLine = (arr) => {
    const byLine = new Map();
    for (const q of arr) {
      const k = q.line ?? `#${q.i}`, prev = byLine.get(k);
      if (!prev || q.v > prev.v) byLine.set(k, q);
    }
    return [...byLine.values()].sort((u, v) => u.i - v.i);
  };
  found.chip = onePerLine(found.chip);
  found.plunge = onePerLine(found.plunge);

  // P7 — první vrstva pod vrcholem hrbu jede přes hrb vcelku (scripts/lib/camRuleHump.mjs).
  // Strop 📐 X max (pravidlo 12) posunutý o zdvih nosu jako v generátoru (roughLong `rxHi`).
  const humpXMax = rangeX.xBoundValue(xLimM, 'max');
  found.humpBreak = face ? [] : checkHumpContinuity(sp, offsetXAt, { zigzag: P.roughingStrategy === 'zigzag',
    xCap: humpXMax === null ? null : humpXMax + (ins.noseLiftX || 0) });

  for (const q of hRuns) {
    if (q.len > 1 && q.cut > 0.05 && q.worst > 0.05 && q.worst < ap - THIN && (!rmPlan.model || q.worstPlan < ap - THIN))
      thinCand.push({ i: q.i, v: q.worst, z: q.z, edge: q.edge, run: q });
  }
  // P3 — tenká vrstva uprostřed: později na tomtéž Z jelo ještě hlouběji —
  // a to další VRSTVOU (vodorovný průchod přes totéž Z, ≥ 0,5 mm níž). Jízda
  // po stěně nebo dojezd do dna V-drážky pod poslední vrstvou z ní „vrstvu
  // mezi dvěma plnými" nedělá (lathe-zigzag-left-10 `N2740` X45,08 a pod ní
  // jen dojezd po stěně V na X43,87).
  const stockLoops = TL([rm.baseLoop || []]);
  // Vrstva je (aspoň zčásti) PRVNÍ pod tenčím polotovarem: polotovar nad
  // jejím břitem je tu tenčí než ap a nad ní tu dřív nejela žádná vrstva.
  // Zbytek vrstvy smí jet pod vrstvou nad sebou (lathe-face-casting-axial
  // `N5680`: zčásti pod vrstvou Z220, zčásti pod šikmým odlitkem).
  // Hrana polotovaru NAD bodem (nejbližší průsečík nad břitem) — u čelního
  // odlitku je nejvyšší průsečík jiná část odlitku (lathe-face-casting-axial:
  // X476 v čelních osách), ne povrch přímo nad vrstvou.
  const stockAbove = (z, e) => {
    let best = null;
    for (const l of stockLoops) for (let k = 0; k < l.length; k++) {
      const a = l[k], b = l[(k + 1) % l.length];
      if ((a.z - z) * (b.z - z) > 0 || a.z === b.z) continue;
      const x = a.x + (b.x - a.x) * (z - a.z) / (b.z - a.z);
      if (x > e - 1e-6 && (best === null || x < best)) best = x;
    }
    return best;
  };
  const firstUnderThinStock = (q) => {
    const edge = q.run.x - lift, n = Math.max(2, Math.ceil((q.run.z1 - q.run.z0) / 0.5));
    const above = hRuns.filter((o) => o.last < q.run.i && o.x > q.run.x + 0.05 && o.cut > 0.05);
    let nS = 0, nT = 0;
    for (let k = 0; k <= n; k++) {
      const z = q.run.z0 + (q.run.z1 - q.run.z0) * k / n, t0 = stockAbove(z, edge);
      const t = t0 === null ? edge : t0;   // nad břitem žádný polotovar = tloušťka 0
      nS++;
      // Vrstva nad ní = mezi břitem a hranou polotovaru nad ním (ne vrstvy za
      // odlitkem na druhé straně dílu).
      if (t - edge < ap - 0.05 && !above.some((o) => o.x - lift < t + 0.05 && z >= o.z0 - 0.5 && z <= o.z1 + 0.5)) nT++;
    }
    return nS > 0 && nT >= 0.1 * nS;
  };
  // Čelně (pravidlo 3, výjimka): pás nad čelem mezi offsetovou čarou
  // polotovaru a první vrstvou mřížky se dělí ROVNOMĚRNĚ — druhá vrstva shora
  // leží pod první přesně o svou tloušťku (face-cylinder Z49,5 → 48 po 1,5).
  const faceSkimPair = (q) => {
    if (!face) return false;
    const over = hRuns.filter((o) => o.last < q.run.i && o.x > q.run.x + 0.05 && o.cut > 0.05
      && o.z0 < q.run.z1 && o.z1 > q.run.z0);
    if (!over.length) return false;
    // Řetěz (22. 12. 2026, ap 6 úsek 1 DN: pás 8,9 mm nad čelem na 2 × 4,45 pod
    // vrstvou na mezi koníku): vrstvy nad ní po téže rozteči, žádná mezi nimi.
    const xs = [...new Set(over.map((o) => Math.round(o.x * 1000) / 1000))].sort((u, v) => u - v);
    let prev = q.run.x;
    for (const x of xs) { if (Math.abs(x - prev - q.v) >= 0.2) return false; prev = x; }
    return true;
  };
  // Čelně v pásu „hustších vrstev“ (pravidlo 3, výjimka 16. 12. 2026): vrstvy
  // tam smí být tenčí — generátor je značí `edgeChipBand` (ops/roughFace.js).
  // ap 2,5 úsek 1 DN: skok hrany pod válcem a vrstvy po 2,08 až ke dnu pásu.
  const edgeBandZ = face ? (r.calc.passes || []).filter(p => p && p.type === 'face' && p.edgeChipBand).map(p => p.z) : [];
  for (const q of thinCand) {
    if (edgeBandZ.some(z => Math.abs(z - sF * q.run.x) < 0.01)) continue;
    const topEnd = topAt(TL(rm.model.loops), q.z);
    if (topEnd === null || topEnd >= q.edge - 0.5) continue;
    const zs = [q.run.z0, q.run.z1];
    // Vrstva přesně o ap pod předchozí vrstvou přes totéž Z má ap — tenká je
    // jen proto, že kulatý nos předchozí vrstvy u stěn zúžené drážky ubral
    // víc (v-insert-size R20 `N3060` X75,22 pod X83,22, ap 8).
    if (hRuns.some((o) => o.last < q.run.i && Math.abs(o.x - q.run.x - ap) < 0.15 && o.cut > 0.05 && o.z0 < zs[1] && o.z1 > zs[0])) continue;
    // Pravidlo 3, výjimky (uživatel 23. 11. 2026): první vrstva pod tenčím
    // polotovarem smí být tenčí (lathe-zigzag-left-10 `N240` 1 mm při ap 8);
    // čelně se pás nad čelem dělí rovnoměrně.
    if (firstUnderThinStock(q) || faceSkimPair(q)) continue;
    // Cik cak v ÚZKÉM V (pravidlo 3, výjimka uživatele 24. 11. 2026): vrstva
    // kratší než rampa o ap pod úhlem zanoření — mezivrstvy, aby se rampa
    // vešla (zigzagFloor.js `fitRampLayers`; lathe-zigzag-left-10 X49,657).
    // I mezivrstva nad takovou krátkou vrstvou (vznikla kvůli ní).
    const shortRun = ap / Math.tan(Math.max(1, Math.min(plungeLimit || 45, 89)) * Math.PI / 180) + 0.5;
    if (P.roughingStrategy === 'zigzag' && !face && (q.run.z1 - q.run.z0 < shortRun
      || hRuns.some((o) => o.last > q.run.last && o.x < q.run.x - 0.05 && o.x > q.run.x - ap - 0.05
        && o.z1 - o.z0 < shortRun && o.z0 < q.run.z1 && o.z1 > q.run.z0))) continue;
    // Hlubší vrstva musí jet POD ní (překryv v Z aspoň 0,5 mm) — dno údolí,
    // které u paty stěny sahá 0,2 mm pod plošinu, vrstvu pod ní nedělá
    // (left-valley `N5420` dojezd po plošině X35,356, dno údolí X11,744 do Z200,009).
    // Dokončení (jede po kontuře pod přídavkem) další vrstvou hrubování není:
    // hrubovací vrstva po čáře přídavku je poslední a tenčí být smí
    // (part-4 `N300` X32,14 po plošině, pod ní jen dokončení X31,14).
    if (hRuns.some((o) => !o.finish && o.last > q.run.last && o.x < q.run.x - 0.5 && o.cut > 0.05 && Math.min(o.z1, zs[1]) - Math.max(o.z0, zs[0]) > 0.5)) found.thin.push(q);
  }

  // P3 — zbytek na dně po celém programu (materiál nad díl + Přídavek X).
  // Měří se v rozsahu úseku (camprog úseku má rozsah 📐 zapnutý) a I ZA KONCEM
  // DÍLU: polotovar před čelem dílu (u osy nic není) je taky zbytek — nález
  // uživatele 29. 9. 2026, zleva: odlitek Z −8…0 před čelem zůstal celý stát
  // a kontrola ho neviděla, protože měřila jen nad Z-rozsahem dílu.
  const floors = [];
  let run = null;
  let zLo = Infinity, zHi = -Infinity;
  for (const p of part) { zLo = Math.min(zLo, p.z); zHi = Math.max(zHi, p.z); }
  let sLo = Infinity, sHi = -Infinity;
  for (const p of TL([rm.baseLoop || []])[0]) { sLo = Math.min(sLo, p.z); sHi = Math.max(sHi, p.z); }
  const zl = zLim;
  const rng = !face && zl.rangeActive && Number.isFinite(zl.rangeStart) && Number.isFinite(zl.rangeEnd)
    ? [Math.min(zl.rangeStart, zl.rangeEnd), Math.max(zl.rangeStart, zl.rangeEnd)] : null;
  let fLo = rng ? Math.max(rng[0], Math.min(zLo, sLo)) : Math.min(zLo, sLo);
  let fHi = rng ? Math.min(rng[1], Math.max(zHi, sHi)) : Math.max(zHi, sHi);
  // STĚNA POD X MAX (pravidlo 12, `rangeEndZ`): za stěnou se neobrábí vůbec
  // a u ní smí střed nosu jen tam, kde obrys destičky stěnu nepřejede — jako
  // u P4 (`pastRange`). Klín pod spodní hranou destičky mezi stěnou a koncem
  // vrstev (xmax-wall Z269,6…272,9, konce vrstev = stěna + přesah 3,3) je
  // dosah destičky, ne chybějící vrstva (audit 26. 11. 2026). `rangeEndZ` je
  // i konec ručního rozsahu, který úsek zkrátil (range-end-leadout Z61,1…64,6).
  // Totéž ruční rozsah 📐 (`rangeZ`, jako `pastRange` u P4; pravidlo 16 „meze
  // platí pro obrys plátku"): round-r10-finish-steep-arc u konce rozsahu
  // Z101,9 — Z102–116 je stín kulaté R10, střed nosu smí nejvýš na mez + přesah
  // (audit 27. 11. 2026; dřív vráceno jako „nečitelné", po rozboru oprávněné).
  let czLim = [-Infinity, Infinity];
  // Vzdálená mez (dno) se posune o přesah destičky k ní — meze platí pro obrys
  // destičky (pravidlo 16), jako `czLim` podélně: kulatá R6 smí středem nejvýš
  // o R před mez, pás za tím je dosah nástroje, ne chybějící vrstva.
  const hRange = face && (Number.isFinite(rangeZ[0]) || Number.isFinite(rangeZ[1]))
    ? [Math.min(sF * rangeZ[0], sF * rangeZ[1]) + (sF < 0 ? extR.zPos : extR.zNeg), Math.max(sF * rangeZ[0], sF * rangeZ[1])] : null;
  if (!face) {
    fLo = Math.max(fLo, rangeZ[0]); fHi = Math.min(fHi, rangeZ[1]);
    czLim = [rangeZ[0] + extR.zNeg, rangeZ[1] - extR.zPos];
  }
  // MŘÍŽKA NA NÁSOBCÍCH 0,25 mm (12. 12. 2026, průchod nožů zrcadlem): vzorky
  // Z = fLo + 0,25·(k+1) začínaly od kraje dílu, takže úsek a jeho zrcadlo
  // (zleva ↔ zprava, týž program) se měřily v jiných bodech. Na svahu
  // rovnoběžném s bokem destičky to stačilo k opačnému verdiktu (odlitek,
  // úsek 2 nožem PDNNN: Z107,5…115,2 zprava „pod hranicí", zleva neoznačeno).
  // Mřížka ukotvená na nule je v zrcadle táž.
  fLo = Math.floor(fLo / 0.25 + 1e-9) * 0.25;
  // Dráha středu nosu čistě GEOMETRICKY (offset dílu o rádius nosu, úzké
  // drážky offset sám zavře) — ne `finishRefPath`: ta je u podélného
  // napojená na čáru zanoření a schovala by klín pod ní, který P3 hlásí.
  // ČELNĚ totéž v prohozených osách (audit 28. 11. 2026): offset o přesah
  // stopy ve směru řezu (`lift`, Z stroje) a dosah přes `T`. Bez toho se
  // stín nosu ve vnitřním rohu čela (kulatá R8/R10 u stopky part-18/23,
  // small-fillet; rádius nosu u face-cylinder, upichovák) hlásil jako
  // chybějící vrstva.
  // Čelně se přídavek bere KOLMO (offset o přesah + přídavek, nástroj jede
  // po přídavkové čáře), ne svisle: u stěny stopky by svislý přídavek dal
  // kružnici o přídavek blíž ke stěně a zbytek 0,8 mm (part-18 X9,75).
  let nosePath = null;
  const offR = face ? lift + allow : liftR;
  if (offR > 0) {
    try { const o = polyOffset([partR], offR); if (o && o[0]) { const l = o.sort((u, v) => v.length - u.length)[0]; nosePath = TL([[...l, l[0]]]); } } catch { /* bez dosahu */ }
  }
  const reach = toolReach(P, nosePath, face ? 0 : allow, fLo + 0.25, 0.25, Math.ceil((fHi - fLo) / 0.25), czLim, face ? T : null);
  // TŘÍDĚNÍ (audit 27. 11. 2026, počty se nemění): dosah destičky po HRANICI
  // HRUBOVÁNÍ (`calc.offsetPath` = offset dílu napojený na čáry zanoření,
  // pravidlo 1). Zbytek, který vysvětlí celý, leží pod hranicí, ke které
  // vrstvy jedou — hlásí se dál (klín pod čarou zanoření má být vidět, viz
  // výš), jen se označí, ať vyniknou nevysvětlené (chybějící vrstvy).
  // `finishRefPath` vysvětlí míň (6 proti 84): dokončování jede jinudy.
  let reachPL = null;
  const plPaths = [r.calc.offsetPath].filter(a => Array.isArray(a) && a.length);
  if (!face && plPaths.length) {
    const reachOf = (path) => {
    const pl = [];
    for (const sg of path) {
      if (sg.type === 'line' && sg.p1 && sg.p2) { pl.push({ x: sg.p1.x, z: sg.p1.z }, { x: sg.p2.x, z: sg.p2.z }); continue; }
      if (sg.type === 'arc' && sg.p1 && sg.p2 && Number.isFinite(sg.cx)) {
        const a1 = Math.atan2(sg.p1.x - sg.cx, sg.p1.z - sg.cz);
        let a2 = Math.atan2(sg.p2.x - sg.cx, sg.p2.z - sg.cz);
        if (sg.dir === 'G2') { while (a2 > a1) a2 -= 2 * Math.PI; } else { while (a2 < a1) a2 += 2 * Math.PI; }
        for (let j = 0; j <= 16; j++) { const a = a1 + (a2 - a1) * j / 16; pl.push({ x: sg.cx + Math.sin(a) * sg.r, z: sg.cz + Math.cos(a) * sg.r }); }
      }
    }
    return pl.length > 1 ? toolReach(P, [pl], allow, fLo + 0.25, 0.25, Math.ceil((fHi - fLo) / 0.25), czLim) : null;
    };
    reachPL = reachOf(plPaths[0]);
    // STÍN ČÁRY ZANOŘENÍ ZA HRANOU POLOTOVARU (audit 28. 11. 2026, pravidla 6
    // a 14: „co leží pod mezní čarou hotové kontury, zůstává"). Generátor
    // čáru zanoření (`downClipped`) uřízne tam, kde vyjde z polotovaru do
    // vzduchu, a hranice hrubování odtud spadne svisle na dno — klín pod
    // čarou za tím bodem pak vypadal jako chybějící vrstva (karusel
    // carousel-rim-side-touch: odlitek v kapse r306–558 leží 2–4 mm pod
    // čarou 15° od hrany obvodu). Čára se tu prodlouží až k dílu, ALE jen kde
    // za ní program pod čarou NIC neubral — kde pod ni jede další úsek
    // (part-22), je zbytek chybějící vrstva a hlásí se dál.
    const finalTop = (z) => (finalLoops ? topAt(TL(finalLoops), z) : null);
    const stockTop = (z) => topAt(TL([rm.baseLoop || []]), z);
    const nK = Math.ceil((fHi - fLo) / 0.25), slack = Math.max(2, ap / 2);
    for (const g of r.calc.interferenceGuides || []) {
      if (!g || g.kind !== 'zanoreni' || !g.downClipped || !reachPL) continue;
      const lo = g.x1 <= g.x2 ? { x: g.x1, z: g.z1 } : { x: g.x2, z: g.z2 };
      const hi = g.x1 <= g.x2 ? { x: g.x2, z: g.z2 } : { x: g.x1, z: g.z1 };
      const dz = lo.z - hi.z;
      if (Math.abs(dz) < 1e-6) continue;
      const slope = (lo.x - hi.x) / dz, sz = Math.sign(dz);
      const lineX = (z) => lo.x + slope * (z - lo.z);
      // OFFSET ČÁRY UŘÍZNUTÝ PŘED JEJÍM KONCEM (12. 12. 2026): generátor
      // může offset čáry uříznout už na čele dílu, za kterým čára jde dál
      // vzduchem nad polotovarem (odlitek, úsek 5 kulatou R6: offset končí
      // na čele Z−6,2, čára 45° až na Z−9,19). Hranice hrubování tu nespadne
      // svisle — chybějící kus čáry se doplní jako dráha (posun o offset,
      // u kulaté střed nosu o R výš). Pás pod ním je druhé strany (pravidlo 1).
      const oR = g.offRough;
      if (oR && oR.p1 && oR.p2 && Number.isFinite(oR.p1.x) && Number.isFinite(oR.p2.x)) {
        const oLo = oR.p1.x <= oR.p2.x ? oR.p1 : oR.p2;
        const ux = hi.x - lo.x, uz = hi.z - lo.z, L2 = ux * ux + uz * uz;
        const t = ((oLo.x - lo.x) * ux + (oLo.z - lo.z) * uz) / L2;
        const dX = oLo.x - (lo.x + t * ux), dZ = oLo.z - (lo.z + t * uz);
        const end = { x: lo.x + dX, z: lo.z + dZ }, top = { x: hi.x + dX, z: hi.z + dZ };
        if (t > 0.02 && Math.abs(end.z - oLo.z) >= 0.5) {
          // Celá čára (i kus s offsetem): dosah tam jinak stahuje svislý pád
          // offsetu na čele, který vrstvy nejedou.
          const gap = toolReach(P, [[top, end]], allow, fLo + 0.25, 0.25, nK, czLim);
          const gA = Math.min(top.z, end.z, hi.z, lo.z), gB = Math.max(top.z, end.z, hi.z, lo.z);
          if (gap) for (let k = 0; k < reachPL.length; k++) {
            const z = fLo + 0.25 * (k + 1);
            if (z < gA || z > gB || !Number.isFinite(gap[k])) continue;
            reachPL[k] = Number.isFinite(reachPL[k]) ? Math.max(reachPL[k], gap[k]) : gap[k];
          }
        }
      }
      let zEnd = lo.z;
      for (let z = lo.z + sz * 0.25; sz > 0 ? z <= fHi : z >= fLo; z += sz * 0.25) {
        const lx = lineX(z), pa = topXOnLoop(allowLoop, z);
        if (lx < 0 || (pa !== null && pa >= lx)) break;
        zEnd = z;
      }
      if (Math.abs(zEnd - lo.z) < 0.5) continue;
      const ext = toolReach(P, [[lo, { x: lineX(zEnd), z: zEnd }]], allow, fLo + 0.25, 0.25, nK, czLim);
      if (!ext) continue;
      // Pod čarou nic neubráno = zbylý materiál nikde pod tím, kam sáhne
      // destička jedoucí po čáře (řetěz ramp po čáře, pravidlo 14, ubere
      // jen nad ní — jede po offsetu, tj. až 1,4 mm pod čarou: rezerva
      // půl ap, nejmíň 2 mm; vrstva dalšího úseku sahá o ap níž). Jinak tam
      // jel další úsek → nic se neprodlužuje. Počítá se aspoň 2 mm (8 bodů
      // mřížky), ne jednotlivé body u paty stěny.
      const zA = Math.min(lo.z, zEnd), zB = Math.max(lo.z, zEnd);
      let under = 0;
      for (let k = 0; k < nK; k++) {
        const z = fLo + 0.25 * (k + 1);
        if (z < zA || z > zB || !Number.isFinite(ext[k])) continue;
        const ft = finalTop(z), st = stockTop(z);
        if (ft !== null && st !== null && ft < st - 0.5 && ft < ext[k] - allow - slack) under++;
      }
      if (under >= 8) continue;
      // Hranice hrubování tu JE prodloužená čára (ne svislý pád za ní) — max,
      // jen nad rozsahem čáry (stopa za jejími konci by zvedla i sousedství).
      for (let k = 0; k < reachPL.length; k++) {
        const z = fLo + 0.25 * (k + 1);
        if (z < zA || z > zB || !Number.isFinite(ext[k])) continue;
        reachPL[k] = Number.isFinite(reachPL[k]) ? Math.max(reachPL[k], ext[k]) : ext[k];
      }
    }
    // STÍN RAMP PROGRAMU (audit 29. 11. 2026, pravidla 6 a 14): klín pod
    // rampou / řetězem ramp, pod který už nic nejede, zůstává — polygon by
    // ho bral spodní hranou. Údolí Z145–195 (part-15, range-*): vrstvy
    // začínají na konci řetězu ramp Z173 → 146, pás k bossu hlásí držák.
    // Rampa = řezný posuv k ose ne strměji než úhel zanoření. Platí stejná
    // podmínka jako u prodloužené čáry: zbylý materiál pod dosahem po rampě
    // (− přídavek − rezerva) na ≥ 2 mm = pod rampu jel další průchod → nic.
    // Bez meze ručního rozsahu (`czLim`): rampa je skutečný pohyb programu —
    // řetěz ramp z ruční meze (range-chain-insert-shadow: první rampa začíná
    // na Z330,35 za mezí rozsahu) by jinak klín Z319–330 nevysvětlil.
    // Kde generátor vrstvy pod rampou sám ohlásil jako vynechané pro vjezd
    // (pravidlo 10, zóna hlubší než rampa), nejde o stín, ale o ohlášené
    // vrstvy — značí je varování (range-end-leadout Z196–203 pod vjezdem
    // Z203,45 → 195,3: „rampa se k nim nedostane").
    const skipVjezd = [];
    for (const e of r.errors || []) {
      if (e && typeof e === 'object' && Array.isArray(e.zones) && !/držák/i.test(e.msg) && /rampa|vjezd|zanoř/i.test(e.msg)) {
        for (const q of e.zones) if (Number.isFinite(q.x)) skipVjezd.push(q);
      }
    }
    const tanLim = Math.tan(Math.min(89, plungeLimit + 1) * Math.PI / 180);
    for (let i = 1; i < spR.length && plungeLimit > 0; i++) {
      const a = spR[i - 1], b = spR[i];
      if (!a || !b || b.type === 'G0' || !(a.x - b.x > 0.3)) continue;
      const dzR = Math.abs(b.z - a.z);
      if (dzR < 0.5 || (a.x - b.x) / dzR > tanLim) continue;
      if (skipVjezd.some(q => q.x < b.x - 0.05
        && Math.min(q.zHi, Math.max(a.z, b.z)) - Math.max(q.zLo, Math.min(a.z, b.z)) >= 0.5 * dzR)) continue;
      const ext = toolReach(P, [[{ x: a.x, z: a.z }, { x: b.x, z: b.z }]], allow, fLo + 0.25, 0.25, nK);
      if (!ext) continue;
      const zA = Math.min(a.z, b.z), zB = Math.max(a.z, b.z);
      let under = 0;
      for (let k = 0; k < nK; k++) {
        const z = fLo + 0.25 * (k + 1);
        if (z < zA || z > zB || !Number.isFinite(ext[k])) continue;
        const ft = finalTop(z), st = stockTop(z);
        if (ft !== null && st !== null && ft < st - 0.5 && ft < ext[k] - allow - slack) under++;
      }
      if (under >= 8) continue;
      // Za DOLNÍM koncem rampy (konec řetězu u paty stěny) platí stopa nosu
      // ještě 1 mm — roh pod destičkou na konci rampy (range-chain-steep-face
      // Z145,6–146,1 u strmého čela, konec ramp Z146,13). Dál ne: celá stopa
      // by přeznačila i pásy u bossu, které hlásí držák (part-22).
      const eA = b.z < a.z ? zA - 1 : zA, eB = b.z > a.z ? zB + 1 : zB;
      for (let k = 0; k < reachPL.length; k++) {
        const z = fLo + 0.25 * (k + 1);
        if (z < eA || z > eB || !Number.isFinite(ext[k])) continue;
        reachPL[k] = Number.isFinite(reachPL[k]) ? Math.max(reachPL[k], ext[k]) : ext[k];
      }
    }
  }
  // Čelně s rozsahem: zbylý materiál se ořízne pásem rozsahu, ne jen jeho vršek.
  // Materiál ZA mezí na volné straně (šikmý polotovar sousedního úseku) by jinak
  // ořezem vršku „stál“ na mezi a vzduch pod ním se počítal jako zbytek (průchod
  // nožů čelně 14. 12. 2026: úsek Z 140…207 zleva, „Z 40,5: 66 mm“).
  const restIn = (() => {
    const L = TL(rm.model.loops);
    if (!hRange) return L;
    try { return polyIntersect(L, [[{ x: -1e6, z: -1e6 }, { x: hRange[1], z: -1e6 }, { x: hRange[1], z: 1e6 }, { x: -1e6, z: 1e6 }]]); } catch { return L; }
  })();
  for (let k = 0, z = fLo + 0.25; z < fHi; k++, z += 0.25) {
    const ptRaw = topXOnLoop(allowLoop, z);
    // Čelně: řádek nad průměrem dílu nemá přídavkovou čáru (podélně tam je osa = 0).
    // Kam destička nedosáhne ani po hotovní čáře (dno V-drážky užší než
    // kulatá R10 — lathe-zigzag-left-10 Z554…562), tam zbytek NENÍ chybějící
    // vrstva, ale tvar nástroje: mez je výš z přídavkové čáry a dosahu.
    let ptA = ptRaw ?? (face ? null : 0), top = topAt(restIn, z);
    // ČELNĚ A ROZSAH Z (14. 12. 2026): osy měření jsou prohozené (řádek =
    // poloměr, výška = sF·Z), takže ořez `fLo/fHi` rozsah nehlídá. Materiál
    // za mezí rozsahu na volné straně se nepočítá a dno neleží níž než
    // vzdálená mez (odlitek, kotouč před čelem čelně zleva v rozsahu
    // Z12…−13: „Z 30,8…50,3: 104 mm" = příruba dílu za rozsahem).
    if (hRange) {
      if (top !== null) top = Math.min(top, hRange[1]);
      if (ptA !== null) ptA = Math.max(ptA, hRange[0]);
    }
    // (+0,1 = tětivy oblouků a mřížka dosahu — jinak řada hlášení „0,11 mm".)
    // Úsek se vymezí proti přídavkové čáře (jako dřív) a vypustí se, jen když
    // ho dosah vysvětlí CELÝ — jinak by dosah jeden zbytek rozsekal na víc.
    const pt = ptA !== null && reach && Number.isFinite(reach[k]) ? Math.max(ptA, reach[k] + 0.1) : ptA;
    const overA = top !== null && ptA !== null ? top - ptA : 0;
    const over = top !== null && pt !== null ? top - pt : 0;
    const ptPL = ptA !== null && reachPL && Number.isFinite(reachPL[k]) ? Math.max(pt ?? ptA, reachPL[k] + 0.1) : pt;
    let rN = -Infinity;
    if (reachPL) for (const j of [k - 1, k + 1]) if (Number.isFinite(reachPL[j])) rN = Math.max(rN, reachPL[j]);
    const nearPL = top !== null && ptA !== null && Number.isFinite(rN) && top - Math.max(ptPL ?? ptA, rN + 0.1) <= TOL_FLOOR;
    const overPL = top !== null && ptPL !== null ? top - ptPL : over;
    if (overA > TOL_FLOOR) {
      if (!run) run = { z0: z, z1: z, max: over, maxPL: overPL, tLo: ptA, tHi: top, un: [], unNear: 0 }; else { run.z1 = z; run.max = Math.max(run.max, over); run.maxPL = Math.max(run.maxPL, overPL); run.tLo = Math.min(run.tLo, ptA); run.tHi = Math.max(run.tHi, top); }
      if (overPL > TOL_FLOOR) { run.un.push(z); if (nearPL) run.unNear++; }
    } else if (run) { if (run.max > TOL_FLOOR) floors.push(run); run = null; }
  }
  if (run && run.max > TOL_FLOOR) floors.push(run);
  // OSAMĚLÝ VZOREK U KRAJE HRANICE HRUBOVÁNÍ (audit 6. 12. 2026, počty se
  // nemění; značí se až níž, jen zbytek bez jiné značky): dosah po hranici
  // hrubování je v mřížce po 0,25 mm. Když hranice nevysvětlí jen JEDEN vzorek a vysvětlí ho sousední bod mřížky, je to kraj
  // dosahu mezi body mřížky, ne chybějící vrstva — round-r10-left-full-steps
  // Z −0,5 (vzorek přesně na svislé hraně čela, materiál nulové šířky),
  // part-10 Z59,0 (0,22 mm u začátku hranice), carousel-sections3 r345,95
  // (strmá stěna 1 : 9, svisle 0,19 mm = kolmo ~0,03 mm). Víc vzorků ne:
  // u svislého schodu sousední bod leží na schodu nad ním a schoval by
  // skutečný zbytek (schody čelní stěny, pásy držáku 1 mm).
  // TŘÍDĚNÍ 2 (audit 28. 11. 2026, počty se nemění): zbytek, který generátor
  // VĚDOMĚ nechal — varování nese zóny `zones: [{zLo, zHi, x}]`
  // (js/calculators/cam/ops/long/skipZones.js; držák, kapsa bez vjezdu).
  // Zbytek, jehož aspoň polovina délky leží v zóně (± 2 mm), dostane značku.
  // ČELNĚ (ops/face/faceZones.js) měří kontrola v prohozených osách: zbytek
  // běží po X stroje (`z0…z1`) a jeho výška (`tLo…tHi`) je Z stroje. Čelní
  // zóna proto nese rozsah X (`xLo/xHi`) — páruje se podle něj (sjednocení
  // zón, jejichž pás Z zasahuje do výšky zbytku), pás Z jen ověří polohu.
  const warnZones = [];
  // + hlášení z EMISE (dokončování, pravidlo 22) — leží v `S.genNotes`, ne v `errors`.
  for (const e of [...(r.errors || []), ...((r.S && r.S.genNotes) || [])]) {
    if (!e || typeof e !== 'object' || !Array.isArray(e.zones)) continue;
    const tag = /držák/i.test(e.msg) ? 'držák' : /^Hlídání (destičky|upichováku)/.test(e.msg) ? 'destička'
      : /^(Začátek 📐 rozsahu [XZ] \(pravidlo 11\)|Konec 📐 rozsahu Z \(pravidlo 16\))/.test(e.msg) ? 'hranice'
      : /^📐 [XZ] max \(pravidlo 12\)/.test(e.msg) ? 'za X max'
      : /^Tvar destičky/.test(e.msg) ? 'tvar destičky'
      : /rampa|vjezd|zanoř/i.test(e.msg) ? 'bez vjezdu' : /📐 X min/.test(e.msg) ? 'mez X min' : 'vynecháno';
    for (const z of e.zones) {
      if (face) {
        if (!Number.isFinite(z.xLo) || !Number.isFinite(z.xHi)) continue;
        const a = sF * z.zLo, b = sF * z.zHi;
        warnZones.push({ zLo: z.xLo - 2, zHi: z.xHi + 2, hLo: Math.min(a, b), hHi: Math.max(a, b), tag });
      } else if (!Number.isFinite(z.xLo)) warnZones.push({ zLo: z.zLo - 2, zHi: z.zHi + 2, tag });
    }
  }
  // „Tvar destičky“ pokrývá celé úseky kontury: při překryvu má přednost
  // přesnější značka (hranice, držák…), proto až na konec.
  warnZones.sort((a, b) => (a.tag === 'tvar destičky') - (b.tag === 'tvar destičky'));
  // KONEC VRSTVY ZKRÁCENÉ DRŽÁKEM (pravidlo 2, rozšířeno 11. 12. 2026 o přední
  // část držáku): „dráha skončí dřív a zbytek se nahlásí“ — konec uvnitř zóny
  // varování držáku je vědomý, ne chyba pravidla 4 (ops/long/frontHolderEnd.js).
  if (!face) for (const q of found.endMid) if (Number.isFinite(q.e) && warnZones.some(w => w.tag === 'držák' && q.e >= w.zLo && q.e <= w.zHi)) q.warn = 'držák';
  // Čelně (16. 12. 2026, průchod nožů čelně, neutrální PDNNN): konec vrstvy je
  // poloměr `e` a výška `d` (sF·Z) — páruje se s rozsahem X čelní zóny a jejím pásem Z.
  if (face) for (const q of found.endMid) if (Number.isFinite(q.e) && Number.isFinite(q.d) && warnZones.some(w => w.tag === 'držák' && w.hLo !== undefined
    && q.e >= w.zLo && q.e <= w.zHi && q.d >= w.hLo - 0.5 && q.d <= w.hHi + 0.5)) q.warn = 'držák';
  for (const f of floors) {
    if (f.maxPL <= TOL_FLOOR) continue;
    const len = Math.max(f.z1 - f.z0, 0.25);
    // ZBYTEK MIMO 📐 ROZSAH X (pravidlo 12, úseky „do Ø…"): volba uživatele.
    // Zbytek, který jen zčásti leží nad X min, se zúží na tu část (úsek 3
    // odlitku 9. 12.: pás Z 39…107 pod mezí + převis Z ~106 nad ní).
    const inX = !face ? floorInXRange(rangeX, xLimM, f,
      (z) => ({ top: topAt(TL(rm.model.loops), z), pt: topXOnLoop(allowLoop, z) ?? 0 }), TOL_FLOOR) : null;
    if (inX === 'outside') { f.xRange = true; continue; }
    // Víc kusů nad X min: každý je samostatný zbytek (páruje se s vlastním varováním).
    if (inX && inX.parts) {
      for (const q of inX.parts.slice(1)) floors.push({ ...f, z0: q.z0, z1: q.z1, max: Math.min(f.max, q.max), xNarrow: true, un: (f.un || []).filter(z => z >= q.z0 - 1e-9 && z <= q.z1 + 1e-9) });
      Object.assign(inX, inX.parts[0]);
    }
    if (inX && (inX.z0 > f.z0 || inX.z1 < f.z1)) {
      f.z0 = inX.z0; f.z1 = inX.z1; f.max = Math.min(f.max, inX.max); f.xNarrow = true;
      f.un = (f.un || []).filter(z => z >= inX.z0 - 1e-9 && z <= inX.z1 + 1e-9);
      // Dosah po hranici hrubování (`un` = vzorky, které nevysvětlí) platí
      // i pro zúženou část: nezbyl-li v ní žádný, je celá ve stínu.
      if (!f.un.length) { f.maxPL = TOL_FLOOR; continue; }
    }
    if (!face) {
      // Páruje se jen část, kterou hranice hrubování nevysvětlí (`un`) —
      // klín pod rampou + pás u stěny, který hlásí držák (part-15 Z145–195).
      const un = f.un && f.un.length ? f.un : null;
      const hit = un
        ? warnZones.find(w => un.filter(z => z >= w.zLo && z <= w.zHi).length >= 0.5 * un.length)
        : warnZones.find(w => Math.min(f.z1, w.zHi) - Math.max(f.z0, w.zLo) >= 0.5 * len);
      if (hit) f.warn = hit.tag;
      // SCHOD NA ČELNÍ STĚNĚ (audit 29. 11. 2026): „Hrub. bez schodků" bez
      // „i u čelního" (`noStepRoughingFace`) vynechá dojezd po stěně, která
      // stoupá víc do X než do Z (`isFaceLeadOut`, openPass.js) — vrstva
      // odskočí a schod nechá čelní operaci / dokončování. part-11/12 Z206–219:
      // se zapnutou volbou zbytky zmizí. Značí se zbytek na stěně strmější
      // než 45° (přídavková čára přes celý zbytek).
      if (!hit && P.noStepRoughing && !P.noStepRoughingFace) {
        const a0 = topXOnLoop(allowLoop, f.z0), a1 = topXOnLoop(allowLoop, f.z1);
        if (a0 !== null && a1 !== null && Math.abs(a1 - a0) > Math.max(f.z1 - f.z0, 0.25)) f.faceStair = true;
      }
      // ROH ČELA U OSY (audit 29. 11. 2026): čelo dílu sjíždí až do osy
      // (part-22, lathe-zigzag-wall-steps Z346,4) — proužek ≤ 1 mm podél čela
      // těsně u osy. Nejhlubší vrstva končí nad osou a dojezd po čele jede od
      // ní nahoru; střed čela dobírá dokončení do X0 / čelní operace. Zbytek
      // dosahuje osy (přídavková čára ≤ 0,05) a o 1 mm směrem do dílu stojí
      // čelo (přídavková čára aspoň o 1 mm výš).
      // Mez tloušťky: 1 mm (kulatá 1,25), u kulaté na skloněném čele R·sin α + 0,2 (α = odklon
      // čela od kolmice k ose): střed nosu nesjede pod osu, takže čelo od osy po
      // bod dotyku R·sin α nedosáhne (lathe-zigzag-v-insert-size R20, čelo
      // 39 : 4 → 1,36 mm u Z846; audit 30. 11. 2026). Kulatá 1 → 1,25 mm (uživatel
      // 25. 12. 2026): ap 1,5, úsek 1 R5 1,22 mm — další vrstva by ubrala jen 0,21 mm².
      const noseR = P.toolShape === 'round' ? (parseFloat(P.toolRadius) || 0) : 0;
      if (!hit && !f.faceStair) {
        // Obě orientace: čelo vlevo od zbytku (díl níž v Z) i vpravo.
        for (const [zEnd, zIn] of [[f.z1, f.z0 - 1], [f.z0, f.z1 + 1]]) {
          // Za koncem dílu přídavková čára chybí = osa (jako `ptA` níž).
          const aEnd = topXOnLoop(allowLoop, zEnd) ?? 0, aIn = topXOnLoop(allowLoop, zIn);
          const lim = Math.max(noseR > 0 ? 1.25 : 1, aIn !== null && aIn - aEnd > 0 ? noseR * Math.sin(Math.atan(1 / (aIn - aEnd))) + 0.2 : 0);
          if (aIn !== null && aEnd <= 0.05 && aIn - aEnd >= 1 && f.max <= lim) f.axisCorner = true;
        }
      }
      // Osamělý vzorek u kraje hranice hrubování (viz výš u `unNear`); široká zóna
      // „tvar destičky“ (celé úseky kontury) ho nepřebije.
      if ((!hit || hit.tag === 'tvar destičky') && !f.faceStair && !f.axisCorner && f.un.length === 1 && f.unNear === 1) f.maxPL = TOL_FLOOR;
      continue;
    }
    // Mez čelistí / koníku (pravidlo 16, výjimka pravidla 3 `limitFirst`):
    // střed nosu smí nejvýš na mez − přesah plátku, materiál za tím zůstane
    // (round-r10-face-small-fillet u koníku Z79,37, R10 → střed nejvýš 69,37).
    if (Number.isFinite(limitAt) && f.tHi > sF * (limitAt - sF * (sF > 0 ? extR.zPos : extR.zNeg)) - 0.5) { f.warn = 'mez'; continue; }
    const ws = warnZones.filter(w => w.hHi > f.tLo - 0.5 && w.hLo < f.tHi + 0.5 && w.zHi > f.z0 && w.zLo < f.z1);
    let inZ = 0;
    for (let zq = f.z0; zq <= f.z1 + 1e-9; zq += 0.25) if (ws.some(w => zq >= w.zLo && zq <= w.zHi)) inZ++;
    if (ws.length && inZ >= 0.5 * (Math.round((f.z1 - f.z0) / 0.25) + 1)) f.warn = ws[0].tag;
  }

  const coll = validateToolpath(spR, P, r.calcSim.stockPathSegments,
    { backside: P.roughingSide === 'left', maxIssues: 200 });

  if (copy) {
    found.thin = []; found.endMid = []; found.humpBreak = [];
    floors.length = 0; order.found.hump = []; order.found.order = [];
  }
  const airMark = await makeAirMarker(root, airFp, AIR_CUT_PER_MM);
  for (const q of found.air) {
    q.mark = airMark({ ra: spR[q.i - 1], rb: spR[q.i], prevLoopsR: q.prevR, finishLine: !!q.fin, prevG0: sp[q.i - 1].type === 'G0',
      nextType: sp[q.i + 1] ? sp[q.i + 1].type : null, nextCuts: (cutAt[q.i + 1] || 0) > 0.05, cut: q.cut || 0, airLeadMin });
    delete q.prevR;
  }
  found.xmax = xMaxChk.found;
  return { name: basename(file), P, ap, found, floors, coll, N, txt, order, carouselXZ, boreLabel: bore ? bore.label : null };
}

const fmtList = (arr, fmt) => (showAll ? arr : arr.slice(0, 8)).map(fmt).join('\n      ')
  + (!showAll && arr.length > 8 ? `\n      … a dalších ${arr.length - 8} (--all)` : '');

// Výpis a počty jednoho dílu (text se skládá, ať ho může vrátit i podproces).
function report(c) {
  const { found: F } = c;
  const lines = [];
  const log = (t) => lines.push(t);
  // Vyvrtávání, které se nevydá (boreGeom: tyč, předvrtání…) — není co měřit.
  if (c.boreFail) {
    log(`\n══ ${c.name}  (vyvrtávání se nevydá: ${c.boreFail})`);
    return { name: c.name, text: lines.join('\n'), cnt: {}, total: 0, shadow: 0, warned: 0, faceStair: 0, axisCorner: 0 };
  }
  if (c.inner) {
    log(`\n══ ${c.name}  (${c.inner.label})`);
    const cnt = {};
    let sum = 0;
    for (const row of c.inner.rows) {
      cnt[row.label] = row.items.length; sum += row.items.length;
      log(`  ${row.items.length === 0 ? '✓' : '✗'} ${row.label}: ${row.items.length}`);
      if (row.items.length) log('      ' + fmtList(row.items, (t) => t));
    }
    return { name: c.name, text: lines.join('\n'), cnt, total: sum, shadow: 0, warned: 0, faceStair: 0, axisCorner: 0 };
  }
  const where = c.boreLabel || `${c.P.roughingSide === 'left' ? 'zleva' : 'zprava'}${c.carouselXZ ? ', karusel po X — měřeno v prohozených osách, Z… v hlášení = poloměr' : ''}`;
  log(`\n══ ${c.name}  (${c.P.toolShape}, ap ${c.ap}, ${where})`);
  const cnt = {};
  const row = (label, arr, fmt) => {
    cnt[label] = arr.length;
    log(`  ${arr.length === 0 ? '✓' : '✗'} ${label}: ${arr.length}`);
    if (arr.length) log('      ' + fmtList(arr, fmt));
  };
  row('P2 kolize', c.coll, (q) => `${q.kind} ${q.area.toFixed(1)} mm² @X${q.x.toFixed(2)} Z${q.z.toFixed(2)}`);
  row('P3 tříska větší než ap', F.chip, (q) => `${c.N(q.i)}: ${q.v.toFixed(2)} mm   | ${c.txt(q.i)}`);
  row('P3 tenká vrstva uprostřed', F.thin, (q) => `${c.N(q.i)}: jen ${q.v.toFixed(2)} mm   | ${c.txt(q.i)}`);
  row('P3 zbytek na dně (chybí poslední vrstva)', c.floors, (q) => `Z ${q.z0.toFixed(1)}…${q.z1.toFixed(1)}: až ${q.max.toFixed(2)} mm nad ${q.xNarrow ? 'přídavkem i X min' : 'přídavkem'}${q.maxPL <= TOL_FLOOR ? '  [pod hranicí hrubování]' : q.xRange ? '  [mimo 📐 rozsah X — volba uživatele / další úsek]' : q.warn ? `  [varování: ${q.warn}]` : q.faceStair ? '  [schod čelní stěny — vypnuto „bez schodků i u čelního“]' : q.axisCorner ? '  [roh čela u osy — dokončení / čelní operace]' : ''}`);
  row('P5 posuv vzduchem', F.air, (q) => `${c.N(q.i)}: ${q.v.toFixed(1)} mm${q.lead ? ' (úvod)' : ''}${q.mark ? `  [${AIR_MARK_LABEL[q.mark]}]` : ''}   | ${c.txt(q.i)}`);
  row('P6 zanoření strměji než dovoleno', F.plunge, (q) => `${c.N(q.i)}: ${q.v.toFixed(0)}° (smí ${q.lim.toFixed(0)}°)${q.depth !== null && q.depth !== undefined ? `, nájezd dokončení do ${q.depth.toFixed(2)} mm` : ''}${showAll && Number.isFinite(q.cut) ? ` [úběr ${q.cut.toFixed(2)} mm², pod nosem ${q.under.toFixed(2)} mm]` : ''}   | ${c.txt(q.i)}`);
  row('P7 přes hrb dřív, než je pravá strana hotová', c.order.found.hump, (q) => `${c.N(q.i)}: za hrbem Z${q.zTop.toFixed(1)}, vpravo ještě ${q.v.toFixed(2)} mm   | ${c.txt(q.i)}`);
  row('P7 vrstva přes hrb vcelku až na konec', F.humpBreak, (q) => `${c.N(q.i)}: vrstva X${q.x.toFixed(3)} se na hrbu Z${Math.min(q.h0, q.h1).toFixed(1)}…${Math.max(q.h0, q.h1).toFixed(1)} (vrchol X${q.top.toFixed(2)}) přerušila   | ${c.txt(q.i)}`);
  row('P8 pořadí úseků', c.order.found.order, (q) => `${c.N(q.i)}: úsek Z${q.A.zLo.toFixed(1)}…${q.A.zHi.toFixed(1)} jde pod vrch úseku Z${q.B.zLo.toFixed(1)}…${q.B.zHi.toFixed(1)} (${q.B.top.toFixed(1)}), ten ještě není hotový   | ${c.txt(q.i)}`);
  row('P4 vrstva končí uprostřed materiálu', F.endMid, (q) => `${c.N(q.i)}: za koncem ${q.v.toFixed(2)} mm${q.warn ? `  [varování: ${q.warn}]` : ''}   | ${c.txt(q.i)}`);
  row('P12 řez nad X max', F.xmax || [], (q) => `${c.N(q.i)}: střed nosu ${q.v.toFixed(2)} mm nad stropem${q.fin ? ' (dokončení)' : ''}   | ${c.txt(q.i)}`);
  row('P22 dokončení bere víc než 2× přídavek', F.fin22, (q) => `${c.N(q.i)}: ⌀ ${q.v.toFixed(2)} mm (smí ${q.lim.toFixed(2)})   | ${c.txt(q.i)}`);
  const sum = c.coll.length + F.chip.length + F.thin.length + c.floors.length + F.air.length + F.plunge.length + F.endMid.length + c.order.found.hump.length + c.order.found.order.length + F.humpBreak.length + F.fin22.length + (F.xmax || []).length;
  return { name: c.name, text: lines.join('\n'), cnt, total: sum, shadow: c.floors.filter(q => q.maxPL <= TOL_FLOOR).length,
    xRange: c.floors.filter(q => q.maxPL > TOL_FLOOR && q.xRange).length,
    warned: c.floors.filter(q => q.maxPL > TOL_FLOOR && q.warn).length,
    faceStair: c.floors.filter(q => q.maxPL > TOL_FLOOR && !q.warn && q.faceStair).length,
    axisCorner: c.floors.filter(q => q.maxPL > TOL_FLOOR && !q.warn && !q.faceStair && q.axisCorner).length,
    airMarked: F.air.filter(q => q.mark).length, endWarned: F.endMid.filter(q => q.warn).length };
}

// ── PARALELNĚ (23. 11. 2026) ─────────────────────────────────────────
// Víc dílů = podprocesy téhož skriptu (`--worker`, jeden díl na proces;
// start ~0,3 s proti 10–30 s na díl), nejvýš `--jobs=N` / CAM_RULES_JOBS /
// počet jader najednou. Výsledky se vypíšou v původním pořadí dílů, takže
// výstup i baseline jsou stejné jako po jednom (`--jobs=1`).
const MARK = '@@CAMRULES@@';
const isWorker = args.includes('--worker');
const jobsArg = args.find(a => a.startsWith('--jobs='));
const jobs = Math.max(1, Math.min(files.length,
  parseInt(jobsArg ? jobsArg.slice(7) : process.env.CAM_RULES_JOBS, 10) || availableParallelism()));

const runWorker = (f) => new Promise((resolve) => {
  const pass = args.filter(a => a === '--all');
  const ch = spawn(process.execPath, [fileURLToPath(import.meta.url), f, '--worker', ...pass], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  ch.stdout.on('data', (d) => { out += d; });
  ch.stderr.on('data', (d) => { err += d; });
  ch.on('close', (code) => {
    const at = out.lastIndexOf(MARK);
    if (code === 0 && at >= 0) resolve(JSON.parse(out.slice(at + MARK.length)));
    else resolve({ error: `${basename(f)}: podproces skončil s kódem ${code}\n${err.split('\n').slice(-15).join('\n')}` });
  });
});

let total = 0;
const counts = {};   // díl → pravidlo → počet (baseline)
let shadowTotal = 0, xRangeTotal = 0, warnedTotal = 0, faceStairTotal = 0, axisCornerTotal = 0, airMarkedTotal = 0, endWarnedTotal = 0;
const take = (r) => { log(r.text); counts[r.name] = r.cnt; total += r.total; shadowTotal += r.shadow || 0; xRangeTotal += r.xRange || 0; warnedTotal += r.warned || 0; faceStairTotal += r.faceStair || 0; axisCornerTotal += r.axisCorner || 0; airMarkedTotal += r.airMarked || 0; endWarnedTotal += r.endWarned || 0; };
if (isWorker) {
  process.stdout.write(MARK + JSON.stringify(report(await check(files[0]))));
  process.exit(0);
} else if (jobs > 1) {
  const results = new Array(files.length);
  let next = 0, shown = 0;
  const flush = () => {
    while (shown < files.length && results[shown]) {
      const r = results[shown++];
      if (r.error) console.error(r.error); else take(r);
    }
  };
  const ms = new Array(files.length);
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (next < files.length) {
      const k = next++, t0 = Date.now();
      results[k] = await runWorker(files[k]); ms[k] = Date.now() - t0; flush();
    }
  }));
  if (args.includes('--times')) {
    console.error('Nejpomalejší díly:\n' + files.map((f, k) => [ms[k], basename(f)]).sort((a, b) => b[0] - a[0])
      .slice(0, 10).map(([t, n]) => `  ${(t / 1000).toFixed(1)} s  ${n}`).join('\n'));
  }
  if (results.some(r => r.error)) { console.error('Kontrola některých dílů selhala — výsledek neplatí.'); process.exit(1); }
} else {
  for (const f of files) take(report(await check(f)));
}
log(`\nCELKEM porušení: ${total}`);
log(`  z toho zbytek na dně pod hranicí hrubování (čára zanoření, pravidlo 1): ${shadowTotal}`);
log(`  z toho zbytek na dně mimo 📐 rozsah X (úsek „do Ø…“, pravidlo 12): ${xRangeTotal}`);
log(`  z toho zbytek na dně v zóně, kterou generátor ohlásil (varování se zónou): ${warnedTotal}`);
log(`  z toho schod na čelní stěně při vypnutém „bez schodků i u čelního“ (volba uživatele): ${faceStairTotal}`);
log(`  z toho roh čela u osy (dokončení do X0 / čelní operace): ${axisCornerTotal}`);
log(`  z toho posuv vzduchem vysvětlený (dokončení po předchozím pohybu / úvod v mezích / dojezd s odskokem): ${airMarkedTotal}`);
log(`  z toho konec vrstvy v zóně varování držáku (pravidlo 2): ${endWarnedTotal}`);
log('(Čísla N… jsou z programu, který TEĎ vygeneruje aktuální kód — ne z G-kódu uloženého v souboru.)');

if (saveBaseline) {
  const sorted = Object.fromEntries(Object.keys(counts).sort().map(k => [k, counts[k]]));
  writeFileSync(BASELINE, JSON.stringify({ total, parts: sorted }, null, 2) + '\n');
  console.log(`Baseline uložena: ${BASELINE} (${Object.keys(counts).length} dílů, ${total} porušení)`);
}
if (checkBaseline) {
  const base = JSON.parse(readFileSync(BASELINE, 'utf8')).parts || {};
  const worse = [], better = [];
  for (const [part, rules] of Object.entries(counts)) {
    const b = base[part];
    if (!b) { worse.push(`${part}: díl chybí v baseline — přidej ho (--save-baseline)`); continue; }
    for (const [rule, n] of Object.entries(rules)) {
      const was = b[rule] ?? 0;
      if (n > was) worse.push(`${part} · ${rule}: ${was} → ${n}`);
      else if (n < was) better.push(`${part} · ${rule}: ${was} → ${n}`);
    }
  }
  if (better.length) console.log(`Zlepšení (${better.length}) — sniž baseline: node scripts/cam_rules_check.mjs --fixtures --save-baseline\n  ` + better.join('\n  '));
  if (worse.length) {
    console.log(`REGRESE pravidel CAM (${worse.length}) — podrobnosti: node scripts/cam_rules_check.mjs <díl> --all\n  ` + worse.join('\n  '));
    process.exit(1);
  }
  console.log(`Baseline OK: ${Object.keys(counts).length} dílů, ${total} porušení, nic nevzrostlo.`);
}
