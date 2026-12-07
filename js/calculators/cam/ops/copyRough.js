// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – kopírovací hrubování (odlitky) — PRAVIDLO 23            ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Uživatel 7. 12. 2026: „udělej kopírovací hrubování pro odlitky“. Odlitek
// má přídavek zhruba stejně tlustý všude kolem dílu — podélné vrstvy by
// většinu dráhy jely vzduchem nebo odebíraly tenké proužky. Kopírovací
// průchody jedou souběžně s konturou:
//
//   průchod k = hrubovací offset (dráha na přídavek) posunutý od dílu o k × ap,
//   k = N … 1, 0 — zvenku dovnitř; k = 0 je dráha na přídavek.
//
// Posun se staví TÍMŽ aparátem jako hrubovací offset (buildRawOffsets →
// trimAndRemoveLoops → mezní čáry zanoření), jen s přídavkem o k × ap větším.
// Kde kontura klesá k ose strměji než úhel zanoření, jede tedy i kopie po
// (posunuté) mezní čáře — materiál pod ní zůstane a nahlásí se.
//
// Posuvem se jede jen tam, kde se nos dotkne PLÁNOVACÍHO polotovaru
// (polotovar až po offsetovou čáru, pravidlo 9); úseky dráhy ve vzduchu se
// nevydají — z každého souvislého kusu v materiálu je samostatný průchod
// (typ 'zigzag' = hotová řada pohybů, emise ops/zigzagEmit.js: příjezd
// rychloposuvem nad zbytek, výjezd v X). Průchod, který nikde nic neubere,
// nevznikne vůbec.

import { buildRawOffsets } from '../toolOffset.js';
import { trimAndRemoveLoops, extendOffsetStartToAxis } from '../contourBuild.js';
import { dropTinyArcs, getEffectivePlungeAngle, plungeDisabled } from '../camMath.js';
import { joinPlungeGuideOffsets } from '../guideOffsetJoin.js';
import { extendRoughOffsetBelowStockEnd } from '../offsetStockEnd.js';
import { getInsert } from '../inserts/index.js';
import { insertExtent, stockPlanLoop, toolFootprint, toolFootprintVisual } from '../materialRemoval.js';
import { holderWorldLoop } from '../collisionValidator.js';
import { pointInLoop, polyOffset, polyDifference, polyIntersect, polyArea, toolSweep } from '../../../geom/geomCore.js';
import { LoopIndex, polyBox } from './copyRoughIndex.js';
import { splitThickChip } from './copyRoughChip.js';

/** Nejvíc kopírovacích průchodů (pojistka proti tyči místo odlitku). */
export const COPY_MAX_PASSES = 200;
/** Krok vzorkování dráhy při hledání materiálu [mm]. */
const SAMPLE = 0.5;
/** Nos se musí zanořit aspoň o tolik, aby to byl řez [mm]. */
const MIN_CHIP = 0.05;
/** Mezera ve vzduchu kratší než tohle se projede posuvem (žádný výjezd) [mm]. */
const BRIDGE_GAP = 3;
/** Odchylka tětivy od oblouku / sloučení skoro přímých bodů [mm]. */
const CHORD_TOL = 0.01;

/** Mezní čáry zanoření, které se napojují na offset (jako v calculatePipeline). */
function plungeGuides(prms, guides) {
  return getInsert(prms).plungeGuideJoinsOffset
    ? (guides || []).filter((g) => g.plungeLimit && !g._dominated) : [];
}

/**
 * Hrubovací offset posunutý od dílu o `extra` navíc — stejné kroky jako
 * hrubovací offset v calculatePipeline.js (bez `wallRough`, ten patří podélnému).
 * @param {object} g { contourSegments, stockPathSegments, guides, prms, tipR, allowanceX, allowanceZ, finishAllowance, toAxis }
 * @param {number} extra posun navíc [mm]
 * @returns {any[]} řetěz úseků
 */
export function buildCopyOffset(g, extra) {
  const { contourSegments, stockPathSegments, prms, tipR, allowanceX, allowanceZ, finishAllowance } = g;
  const aX = allowanceX + extra, aZ = allowanceZ + extra;
  const rough = buildRawOffsets(contourSegments, tipR, aX, aZ, finishAllowance);
  let path = dropTinyArcs(trimAndRemoveLoops(rough.rawOffsets));
  extendRoughOffsetBelowStockEnd(path, contourSegments, stockPathSegments,
    tipR + Math.max(aX, aZ) + finishAllowance);
  const pgs = plungeGuides(prms, g.guides);
  if (pgs.length > 0 && tipR > 0) {
    path = joinPlungeGuideOffsets(path, pgs, tipR + aX + finishAllowance, tipR + aZ + finishAllowance,
      'offCopy', contourSegments, {});
  }
  // Kontura začíná na ose (čelo do středu) → i kopie až k ose.
  if (g.toAxis) extendOffsetStartToAxis(path);
  return path;
}

// ── Geometrie ────────────────────────────────────────────────────────

function segPoints(s, out) {
  if (!s || s.isDegenerate) return;
  if (s.type === 'arc' && Number.isFinite(s.cx) && Number.isFinite(s.r)) {
    let a0 = s.startAngle, a1 = s.endAngle;
    if (s.dir === 'G2' && a1 > a0) a1 -= 2 * Math.PI;
    if (s.dir === 'G3' && a1 < a0) a1 += 2 * Math.PI;
    const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) * s.r / SAMPLE));
    for (let k = 0; k <= n; k++) {
      const a = a0 + (a1 - a0) * k / n;
      out.push({ x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r });
    }
    return;
  }
  const p1 = s.p1 || { x: s.x1, z: s.z1 }, p2 = s.p2 || { x: s.x2, z: s.z2 };
  if (!p1 || !p2 || !Number.isFinite(p1.x) || !Number.isFinite(p2.x)) return;
  const n = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / SAMPLE));
  for (let k = 0; k <= n; k++) out.push({ x: p1.x + (p2.x - p1.x) * k / n, z: p1.z + (p2.z - p1.z) * k / n });
}

/**
 * Řetěz úseků → body po ≤ SAMPLE. Zlom řetězu (mezera > 0,05 mm, např.
 * u svislé stěny, kam nástroj nedosáhne) se překlene spojnicí; její body
 * nesou `conn: true` — jak se po ní jede, rozhodne sjezd (shadowSteep)
 * a kontrola dílu (genCopyPasses). Dráha jede od volného konce (velké Z)
 * k čelistem.
 * @returns {{x:number,z:number,conn?:boolean}[]}
 */
export function samplePath(path) {
  const pieces = [];
  let cur = [];
  for (const s of path || []) {
    const pts = [];
    segPoints(s, pts);
    if (pts.length < 2) continue;
    const last = cur[cur.length - 1];
    if (last && Math.hypot(pts[0].x - last.x, pts[0].z - last.z) > 0.05) { pieces.push(cur); cur = []; }
    for (const p of pts) {
      const q = cur[cur.length - 1];
      if (!q || Math.hypot(p.x - q.x, p.z - q.z) > 1e-6) cur.push(p);
    }
  }
  if (cur.length) pieces.push(cur);
  const ok = pieces.filter((p) => p.length >= 2);
  if (!ok.length) return [];
  // Směr: od velkého Z k malému (pravá strana nejdřív, jako podélně).
  const lastP = ok[ok.length - 1];
  if (ok[0][0].z < lastP[lastP.length - 1].z - 1e-6) {
    ok.reverse();
    for (const p of ok) p.reverse();
  }
  const out = [...ok[0]];
  for (let k = 1; k < ok.length; k++) {
    const a = out[out.length - 1], b = ok[k][0];
    const m = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / SAMPLE));
    for (let j = 1; j < m; j++) out.push({ x: a.x + (b.x - a.x) * j / m, z: a.z + (b.z - a.z) * j / m, conn: true });
    out.push(...ok[k]);
  }
  return dropFoldBacks(out);
}

/**
 * Bodec ekvidistanty: dráha sjede po přímce a po téže přímce se vrátí
 * (smyčka nulové plochy u kolineárního bodu kontury v drážce, kterou
 * trimAndRemoveLoops nepozná). Průchod by po něm jel vzduchem a výjezd
 * z jeho špičky narazil do schodu (✂ Po úsecích, polygon). Vrácená část
 * se odstraní, dráha pokračuje z místa, kde se bodec odpojil.
 * @param {{x:number,z:number,conn?:boolean}[]} pts
 */
export function dropFoldBacks(pts) {
  const st = [];
  for (const q of pts) {
    for (;;) {
      if (st.length < 2) { st.push(q); break; }
      const a = st[st.length - 2], b = st[st.length - 1];
      const ux = b.x - a.x, uz = b.z - a.z, vx = q.x - b.x, vz = q.z - b.z;
      const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
      if (lv < 1e-9) break;
      const back = ux * vx + uz * vz < 0 && Math.abs(ux * vz - uz * vx) < 0.02 * lu * lv;
      if (!back) { st.push(q); break; }
      // Návrat po přímce: dokud nedojde za bod a, ubírej; jinak nahraď b.
      if (lv < lu - 1e-9) { st[st.length - 1] = q; break; }
      st.pop();
      if (lv - lu < 1e-9) break;
    }
  }
  return st;
}

export function distToLoop(p, loop) {
  let best = Infinity;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz;
    let t = L2 > 0 ? ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Test „obrys `foot` se středem nosu v c zasáhne zbytek aspoň o `shrink`“
 * (zbytek zúžený o shrink, dotaz přes mřížku hran — ops/copyRoughIndex.js).
 * @param {{x:number,z:number}[][]} residual zbytek polotovaru
 * @param {{x:number,z:number}[]} foot obrys (stopa / držák) vůči středu nosu
 * @param {number} [shrink]
 * @returns {(c:{x:number,z:number}) => boolean}
 */
export function makeTouch(residual, foot, shrink = MIN_CHIP) {
  const idx = new LoopIndex(polyOffset(residual, -shrink).filter((l) => l.length >= 3));
  const box = polyBox(foot);
  return (c) => idx.hits(foot, c, box);
}

/** Zjednodušení řady bodů: vynechá body, které od tětivy neodbočí o víc než tol. */
export function simplifyPts(pts, tol = CHORD_TOL) {
  if (pts.length <= 2) return pts.slice();
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let j = i + 1;
    for (let k = i + 2; k < pts.length; k++) {
      const a = pts[i], b = pts[k];
      const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
      let ok = L > 1e-9;
      for (let m = i + 1; ok && m < k; m++) {
        const d = Math.abs((pts[m].x - a.x) * dz - (pts[m].z - a.z) * dx) / L;
        if (d > tol) ok = false;
      }
      if (!ok) break;
      j = k;
    }
    out.push(pts[j]);
    i = j;
  }
  return out;
}

/** Délka řady bodů od indexu a do b. */
function runLen(pts, a, b) {
  let L = 0;
  for (let k = a + 1; k <= b; k++) L += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
  return L;
}

/**
 * Krok p → q nejde řezat posuvem: k ose strměji než úhel zanoření (sklon
 * `s` = tan úhlu, |ΔX| na mm Z), nebo zpátky (+Z) — tam by řezala zadní
 * strana plátku.
 */
function steepStep(p, q, s) {
  const dx = q.x - p.x, dz = q.z - p.z;
  if (dz > 1e-6) return true;
  return dx < -1e-6 && -dx > s * -dz + 1e-6;
}

/** Krok sjezdu po sklonu při hledání nejnižší přípustné cesty [mm Z]. */
const DZ = 0.25;

/**
 * STRMÉ SJEZDY (pravidlo 23): kde dráha klesá k ose strměji než úhel
 * zanoření a nástroj by přitom řezal, jede se nejníž, jak to jde: v
 * materiálu po sklonu `s` (mezní čára zanoření), ve vzduchu svisle dolů
 * (zanoření se týká materiálu), a jakmile se potká s dráhou, jede zase po
 * ní. Materiál pod sjezdem zůstane. Krok zpátky (+Z) v materiálu dostane
 * `cut: false` — průchod se tam přeruší (řezala by zadní strana plátku).
 * @returns {{x:number,z:number,cut:boolean,shadow?:boolean}[]}
 */
export function shadowSteep(pts, s, touch) {
  const n = pts.length;
  const out = [{ ...pts[0], cut: true }];
  let i = 1;
  while (i < n) {
    const c = out[out.length - 1], q = pts[i];
    if (!steepStep(c, q, s)) { out.push({ ...q, cut: q.cut !== false }); i++; continue; }
    const mid = { x: (c.x + q.x) / 2, z: (c.z + q.z) / 2 };
    if (!touch(q) && !touch(mid)) { out.push({ ...q, cut: q.cut !== false }); i++; continue; }
    // Zpátky (+Z) víc než dolů = zadní strana plátku → přerušit. Převážně
    // dolů s malým couvnutím (spojnice zlomu u svislé stěny) = sjezd.
    if (q.z - c.z > Math.max(1e-6, c.x - q.x)) { out.push({ ...q, cut: false }); i++; continue; }
    // Sjezd z c: po krocích DZ v Z; dráha v daném Z = úsek pts[j-1] → pts[j].
    let cur = { x: c.x, z: c.z }, j = i, prev = c, joined = false;
    for (let guard = 0; guard < 200000; guard++) {
      const zN = cur.z - DZ;
      while (j < n && pts[j].z > zN + 1e-9) { prev = pts[j]; j++; }
      if (j >= n) break;
      const a = prev, b = pts[j];
      const t = a.z - b.z > 1e-9 ? Math.max(0, Math.min(1, (a.z - zN) / (a.z - b.z))) : 1;
      const px = a.x + (b.x - a.x) * t;
      let nx = cur.x - s * DZ;
      if (nx <= px + 1e-6) { out.push({ x: px, z: zN, cut: true }); joined = true; break; }
      if (!touch({ x: nx, z: zN })) {
        // Vzduch: svisle dolů, dokud se nástroj nedotkne (nejníž na dráhu).
        while (nx - SAMPLE > px && !touch({ x: nx - SAMPLE, z: zN })) nx -= SAMPLE;
        if (nx - SAMPLE <= px && !touch({ x: px, z: zN })) { out.push({ x: nx, z: zN, cut: true, shadow: true }, { x: px, z: zN, cut: true }); joined = true; break; }
      }
      cur = { x: nx, z: zN, cut: true, shadow: true };
      out.push(cur);
    }
    if (!joined) break;   // dráha skončila pod sjezdem
    i = j;
  }
  return out;
}

/** Zhuštění řady bodů na krok ≤ SAMPLE (příznaky nese koncový bod úseku). */
export function densify(pts) {
  const out = [pts[0]];
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / SAMPLE));
    for (let m = 1; m <= n; m++) out.push({ ...b, x: a.x + (b.x - a.x) * m / n, z: a.z + (b.z - a.z) * m / n });
  }
  return out;
}

/**
 * Kusy dráhy, kde nos řeže: souvislé úseky dotyku, krátké mezery
 * (< BRIDGE_GAP) spojené, o jeden vzorek rozšířené do vzduchu (vjezd/výjezd).
 * @param {{x:number,z:number,cut?:boolean}[]} pts
 * @param {(p:any)=>boolean} touch
 * @param {(p:any)=>boolean} allowed  smí tu být střed nosu (meze)
 * @returns {{x:number,z:number}[][]}
 */
export function cuttingRuns(pts, touch, allowed) {
  const ok = pts.map((p) => allowed(p) && p.cut !== false);
  const hit = pts.map((p, i) => ok[i] && touch(p));
  const runs = [];
  let i = 0;
  while (i < pts.length) {
    if (!hit[i]) { i++; continue; }
    let j = i;
    for (;;) {
      while (j + 1 < pts.length && hit[j + 1]) j++;
      // Krátká mezera vzduchu (v mezích) → pokračovat stejným průchodem.
      let k = j + 1;
      while (k < pts.length && ok[k] && !hit[k]) k++;
      if (k < pts.length && hit[k] && runLen(pts, j, k) < BRIDGE_GAP) { j = k; continue; }
      break;
    }
    const a = i > 0 && ok[i - 1] ? i - 1 : i;
    const b = j + 1 < pts.length && ok[j + 1] ? j + 1 : j;
    if (b > a) { const r = /** @type {any} */ (pts.slice(a, b + 1)); r.from = a; runs.push(r); }
    i = j + 1;
  }
  return runs;
}

/** Nejdál tolik se hledá vzduch pro vjezdovou rampu [mm]. */
const RAMP_MAX = 60;
/** Sjezd shora k začátku kusu, na kterém se měří tříska [mm]. */
const APPROACH_CHK = 3;
/** Vzduch před prvním dotykem rampy [mm]. */
const LEAD_AIR = 1;

/**
 * Kus, který začíná v materiálu (za přerušením, na mezi rozsahu), dostane
 * vjezd pod úhlem zanoření (sklon `s`):
 *  1. zpět nahoru a doprava z bodu, kde se nástroj materiálu nedotkne
 *     (přímo do začátku kusu — nic nezůstane), nebo
 *  2. shora: nad začátkem kusu na vrchu zbytku a po sklonu dolů, dokud
 *     rampa nepotká dráhu (klínek pod rampou zůstane).
 * Rampa nesmí do dílu (`clearOfPart`) ani mimo meze. Jinak null.
 */
function withEntryRamp(run, s, touch, allowed, clearOfPart, colFree) {
  const S0 = run[0];
  if (!touch(S0)) return run;
  if (!(s > 1e-6)) return null;   // 0° = bez zanořování
  const lineOk = (A, B) => {
    const n = Math.max(1, Math.ceil(Math.hypot(B.x - A.x, B.z - A.z) / SAMPLE));
    for (let m = 0; m <= n; m++) {
      const p = { x: A.x + (B.x - A.x) * m / n, z: A.z + (B.z - A.z) * m / n };
      if (!allowed(p) || !clearOfPart(p)) return false;
    }
    return true;
  };
  for (let d = SAMPLE; d <= RAMP_MAX + 1e-9; d += SAMPLE) {
    const E = { x: S0.x + s * d, z: S0.z + d };
    if (!allowed(E) || !clearOfPart(E)) break;
    if (!touch(E)) return lineOk(E, S0) && colFree(E) ? [E, ...run] : null;
  }
  // 2. Shora: vrch zbytku nad začátkem, rampa po sklonu k dráze.
  let A = null;
  for (let h = SAMPLE; h <= RAMP_MAX + 1e-9; h += SAMPLE) {
    const P = { x: S0.x + h, z: S0.z };
    if (!allowed(P)) return null;
    if (!touch(P)) { A = P; break; }
  }
  if (!A || !colFree(A)) return null;
  for (let j = 1; j < run.length; j++) {
    const q = run[j];
    if (q.z > A.z + 1e-6) continue;
    const xr = A.x - s * (A.z - q.z);
    if (q.x < xr - 1e-6) continue;
    // Průsečík rampy s úsekem run[j-1] → q.
    const p = run[j - 1];
    const fp = p.z > A.z ? -1 : p.x - (A.x - s * (A.z - p.z)), fq = q.x - xr;
    const t = fp < 0 && fq > fp ? -fp / (fq - fp) : 1;
    const I = { x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, cut: true };
    if (!lineOk(A, I)) return null;
    // Vrch zbytku nad začátkem nemusí být vrch po celé rampě (svah dolů
    // k ní): začátek rampy až kousek před prvním dotykem (pravidlo 5).
    const L = Math.hypot(I.x - A.x, I.z - A.z);
    let A2 = A;
    for (let d = SAMPLE; d < L - 1e-9; d += SAMPLE) {
      const c = { x: A.x + (I.x - A.x) * d / L, z: A.z + (I.z - A.z) * d / L };
      if (!touch(c)) continue;
      const b = Math.max(0, d - LEAD_AIR) / L;
      A2 = { x: A.x + (I.x - A.x) * b, z: A.z + (I.z - A.z) * b };
      break;
    }
    if (A2 !== A && !colFree(A2)) A2 = A;
    return [A2, I, ...run.slice(j)];
  }
  return null;
}

/** Nejdál tolik se začátek kusu posouvá zpět vzduchem k volnému sloupci [mm]. */
const BACK_MAX = 30;

/**
 * Začátek kusu pod převisem: zpět po zhuštěné dráze `sp` (body před kusem,
 * všechny ve vzduchu a v mezích), dokud nad bodem není volný sloupec.
 * @returns {any[] | null}
 */
function backToFreeColumn(run, sp, touch, allowed, colFree) {
  const from = run.from;
  if (!Number.isInteger(from)) return null;
  let L = 0;
  for (let j = from - 1; j >= 0; j--) {
    const p = sp[j], q = sp[j + 1];
    L += Math.hypot(q.x - p.x, q.z - p.z);
    if (L > BACK_MAX || p.cut === false || !allowed(p) || touch(p)) return null;
    if (colFree(p)) return [...sp.slice(j, from), ...run];
  }
  return null;
}

/**
 * Kus, ke kterému se vjezd nenajde hned na začátku (pod převisem, za kolizí
 * držáku): začátek se posouvá po kusu dopředu, dokud `entry` neuspěje.
 * Přeskočený začátek zůstane (hlásí se jako ztracený materiál jen celý kus).
 * @returns {any[] | null}
 */
function slideEntry(run, entry) {
  const r0 = entry(run);
  if (r0) return r0;
  let L = 0;
  for (let j = 1; j < run.length - 1; j++) {
    const d = Math.hypot(run[j].x - run[j - 1].x, run[j].z - run[j - 1].z);
    L += d;
    if (L > SLIDE_MAX) return null;
    if (Math.floor(L / SLIDE_STEP) === Math.floor((L - d) / SLIDE_STEP)) continue;
    const r = entry(run.slice(j));
    if (r) return r;
  }
  return null;
}
/** Posun začátku kusu dopředu: nejdál, po kolika [mm]. */
const SLIDE_MAX = 30, SLIDE_STEP = 1;

/** Stoupající čelo: krok od osy strměji než tohle (tan 45°) [ΔX/ΔZ]. */
const FACE_SLOPE = 1;
/** Kratší stoupání (výška) se za čelo nepovažuje [mm]. */
const FACE_MIN_RISE = 1;

/**
 * Úseky zhuštěné dráhy, které stoupají od osy strměji než 45° (přední čelo,
 * osazení). Vrací dvojice indexů [pata, vrch].
 * @returns {[number, number][]}
 */
export function risingFaces(sp) {
  /** @type {[number, number][]} */
  const out = [];
  let i0 = -1;
  const rising = (i) => {
    const a = sp[i - 1], b = sp[i];
    const dx = b.x - a.x, dz = b.z - a.z;
    return a.cut !== false && b.cut !== false && dx > 1e-6 && dx >= FACE_SLOPE * Math.abs(dz);
  };
  for (let i = 1; i <= sp.length; i++) {
    const r = i < sp.length && rising(i);
    if (r && i0 < 0) i0 = i - 1;
    if (!r && i0 >= 0) {
      if (sp[i - 1].x - sp[i0].x >= FACE_MIN_RISE) out.push([i0, i - 1]);
      i0 = -1;
    }
  }
  return out;
}

/**
 * Vjezd kusu čela shora: začíná-li v materiálu, předřadí se bod na
 * prodloužení čela nahoru (po směru prvního pohybu zpět), kde je vzduch —
 * sjezd k začátku je čelní soustružení po tomtéž čele (svisle nad šikmým
 * čelem by bral materiál pod sebou). Nad vjezdem musí být volný sloupec.
 */
function faceEntry(run, env) {
  const S0 = run[0];
  if (!env.touch(S0)) return env.colFree(S0) ? run : null;
  const S1 = run.find((p) => Math.hypot(p.x - S0.x, p.z - S0.z) > 0.2);
  let ux = 0, uz = -1;   // zpět = nahoru
  if (S1) {
    const L = Math.hypot(S1.x - S0.x, S1.z - S0.z);
    ux = (S0.x - S1.x) / L; uz = (S0.z - S1.z) / L;
  }
  if (!(ux > 0.5)) { ux = 1; uz = 0; }   // „nahoru“ musí jít od osy
  for (let h = SAMPLE; S0.x + h * ux <= env.xTop + SAMPLE; h += SAMPLE) {
    const A = { x: S0.x + h * ux, z: S0.z + h * uz };
    if (!env.allowed(A)) return null;
    if (!env.touch(A)) return env.colFree(A) ? [A, ...run] : null;
  }
  return null;
}

/** Tolerance dotyku držáku se zbytkem [mm] (jako validátor kolizí). */
const HOLDER_TOL = 0.05;
const HOLDER_SWEEP = 0.25;
/** Průnik držáku se zbytkem menší než tohle se nepočítá [mm²]. */
const HOLDER_AREA = 0.05;

/**
 * Spojnice zlomu řetězu, která by vedla k dílu blíž než offset (přes roh,
 * dílem), se řezat nesmí: její body dostanou `cut: false`.
 */
function markConnectors(path, clearOfPart) {
  let a = -1;
  for (let i = 0; i <= path.length; i++) {
    const c = i < path.length && path[i].conn;
    if (c && a < 0) a = i;
    if (!c && a >= 0) {
      const seg = path.slice(a, i);
      if (seg.some((p) => !clearOfPart(p))) for (const p of seg) p.cut = false;
      a = -1;
    }
  }
}

// ── Generátor ────────────────────────────────────────────────────────

/**
 * Nejvzdálenější bod plánovacího polotovaru od dráhy na přídavek [mm] —
 * kolik kopií je potřeba nanejvýš.
 */
function maxStockDistance(loop, flat) {
  if (!flat.length) return 0;
  let worst = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2));
    for (let k = 0; k < n; k++) {
      const p = { x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n };
      let d = Infinity;
      for (const q of flat) { const e = Math.hypot(p.x - q.x, p.z - q.z); if (e < d) d = e; }
      if (d > worst) worst = d;
    }
  }
  return worst;
}

/**
 * Strategie „≈ Kopírovací“ (roughingStrategies.js, klíč 'copy').
 * @param {object} ctx passCtx z calculatePipeline.js (+ copyOffset)
 */
export function genCopyPasses(ctx) {
  const { prms, passes, foundErrors, offsetPath, stockPathSegments, step } = ctx;
  const ap = Math.max(0.1, step || 1);
  // Při vyvrtávání je program díra (ops/bore.js, hlášky z jejího zrcadla mají
  // předponu „Vyvrtávání:“) — varování vnějších drah by v panelu mátla.
  const warn = prms.boreActive ? () => {} : (e) => foundErrors.push(e);
  const R = parseFloat(prms.toolRadius) || 0;
  const plan = stockPlanLoop(prms, stockPathSegments);
  if (!plan || plan.length < 3 || typeof ctx.copyOffset !== 'function') return;
  const base = samplePath(offsetPath);
  if (base.length < 2) return;
  // Meze středu nosu: rozsah 📐 (už i s čelistmi/koníkem), čelisti/koník,
  // X min/max; na soustruhu nikdy pod osu.
  const ext = insertExtent(prms);
  const mr = ctx.machiningRange;
  let zLo = mr && Number.isFinite(mr.zLo) ? mr.zLo : -Infinity;
  let zHi = mr && Number.isFinite(mr.zHi) ? mr.zHi : Infinity;
  if (Number.isFinite(ctx.chuckZ)) zLo = Math.max(zLo, ctx.chuckZ + ext.zNeg);
  if (Number.isFinite(ctx.tailZ)) zHi = Math.min(zHi, ctx.tailZ - ext.zPos);
  const mx = ctx.machiningRangeX;
  const xLo = Math.max(prms.xzSwapped ? -Infinity : 0, mx && Number.isFinite(mx.xLo) ? mx.xLo + (mx.xLo > 0 ? ext.down || 0 : 0) : -Infinity);
  const xHi = mx && Number.isFinite(mx.xHi) ? mx.xHi + (getInsert(prms).noseLiftX || 0) : Infinity;
  const allowed = (p) => p.z >= zLo - 1e-6 && p.z <= zHi + 1e-6 && p.x >= xLo - 1e-6 && p.x <= xHi + 1e-6;
  const foot = toolFootprint(prms);
  if (!foot || foot.length < 3) return;
  const footV = toolFootprintVisual(prms) || foot;
  // Držák bez řezné části destičky (jako validátor kolizí).
  let holderCut = null;
  {
    const raw = holderWorldLoop(prms, prms.roughingSide === 'left');
    const vis = raw ? toolFootprintVisual(prms) : null;
    if (raw && raw.length >= 3) {
      try { holderCut = (vis && vis.length >= 3 ? polyDifference([raw], [vis])[0] : null) || raw; } catch { holderCut = raw; }
      // Zúžit o toleranci (jako validátor): odečtení destičky nechá nulově
      // široké výběžky, které by test křížení hran bral jako dotyk.
      const shr = polyOffset([holderCut], -HOLDER_TOL).filter((l) => l.length >= 3);
      holderCut = shr.length ? shr.reduce((m, l) => (l.length > m.length ? l : m)) : holderCut;
    }
  }
  // Střed nosu nesmí k dílu blíž než na R + přídavek (pojistka ramp).
  const partLoop = (ctx.worldPoints || []).map((p) => ({ x: p.x, z: p.z }));
  const minPart = R + Math.min(parseFloat(prms.allowanceX) || 0, parseFloat(prms.allowanceZ) || 0)
    + (parseFloat(prms.finishAllowance) || 0) - 0.05;
  const clearOfPart = partLoop.length < 3 ? () => true
    : (p) => pointInLoop(p, partLoop) === 'outside' && distToLoop(p, partLoop) >= minPart;

  const dist = maxStockDistance(plan, base);
  const kMax = Math.min(COPY_MAX_PASSES, Math.ceil(dist / ap) + 1);
  if (Math.ceil(dist / ap) + 1 > COPY_MAX_PASSES) {
    warn({ type: 'warning', msg: `Kopírovací hrubování: přídavek odlitku by potřeboval víc než ${COPY_MAX_PASSES} průchodů — vnější část polotovaru zůstane. Pro tyč použijte Podélně nebo Čelně.` });
  }
  // Sklon mezní čáry zanoření: |ΔX| na mm Z (0° = bez zanořování).
  const s = plungeDisabled(prms) ? 0 : Math.tan(Math.min(89.9, getEffectivePlungeAngle(prms)) * Math.PI / 180);
  // Zbytek PLÁNOVACÍHO polotovaru (pravidlo 9) — po každém průchodu se
  // odečte stopa nástroje, takže další průchod vidí, co opravdu zbylo.
  let residual = [plan];
  let count = 0, lost = 0;
  // Dotazy proti aktuálnímu zbytku: řez (stopa), meze + DRŽÁK (pravidlo 2),
  // volný sloupec nad bodem (příjezd shora).
  const makeEnv = (res) => {
    const touch = makeTouch(res, foot);
    // Vrch zbytku: nad ním je volno (sloupec nad bodem se testuje jen k němu).
    let xTop = -Infinity;
    for (const l of res) for (const p of l) if (p.x > xTop) xTop = p.x;
    xTop += R + SAMPLE;
    // Držák: rychlý test proti zbytku PŘED kusem (`holderQuick`); přesně až
    // v `trimHolder` po odečtení toho, co kus do daného bodu sám ubral.
    const holderQuick = holderCut ? makeTouch(res, holderCut, 0) : () => false;
    // Svislý příjezd k bodu: ani destička, ani držák cestou nic nezasáhnou.
    const colFree = (p) => {
      if (holderQuick(p)) return false;
      for (let x = p.x + SAMPLE; x <= xTop; x += SAMPLE) {
        const q = { x, z: p.z };
        if (touch(q) || holderQuick(q)) return false;
      }
      return true;
    };
    return { touch, colFree, allowed, xTop, holderQuick, res };
  };
  // DRŽÁK (pravidlo 2): kus se utne před prvním bodem, kde by držák vjel do
  // zbytku. Řezná část destičky je z obrysu vyjmutá (`holderCut`) a odečte se
  // i to, co kus do toho bodu už ubral (roh, který čelo shora samo sjede);
  // materiál, který kus teprve ubere, se počítá — držák přečnívá dopředu.
  // Poslední bod, po který držák (stopa bloku, bez řezné části) nejede
  // zbytkem víc než HOLDER_SWEEP — validátor hlásí od 0,5 mm².
  const holderSweepEnd = (pts, res) => {
    if (!holderCut) return pts.length - 1;
    for (let j = 1; j < pts.length; j++) {
      let hit = polyIntersect(toolSweep(holderCut, [pts[j - 1], pts[j]]), res);
      if (hit.length) hit = polyDifference(hit, toolSweep(footV, pts.slice(0, j + 1)));
      if (hit.length && Math.abs(polyArea(hit)) > HOLDER_SWEEP) return j - 1;
    }
    return pts.length - 1;
  };
  const trimHolder = (run, env, entry) => {
    const out = [];
    let start = 0;
    const close = (end) => {
      if (end - start < 1) return;
      const piece = run.slice(start, end + 1);
      const ok = start === 0 ? piece : entry(piece);
      if (ok && ok.length >= 2) out.push(ok);
    };
    for (let i = 0; i < run.length; i++) {
      if (!env.holderQuick(run[i])) continue;
      const H = holderCut.map((q) => ({ x: q.x + run[i].x, z: q.z + run[i].z }));
      let hit = polyIntersect([H], env.res);
      if (hit.length && i > 0) hit = polyDifference(hit, toolSweep(foot, simplifyPts(run.slice(0, i + 1))));
      if (!hit.length || Math.abs(polyArea(hit)) < HOLDER_AREA) continue;
      // Kolize v bodě i: kus do i−1, další kus až za kolizí (vlastní vjezd).
      close(i - 1);
      start = i + 1;
    }
    close(run.length - 1);
    return out;
  };

  // TŘÍSKA ≤ ap (pravidlo 23): kde vnější průchod materiál nevzal, kus se
  // přeruší; další kousek dostane vlastní vjezd, přeskočené zůstane.
  let thick = 0;
  const sweepCut = (l, pts) => polyDifference(l, toolSweep(footV, pts)).filter((q) => q.length >= 3);
  // Kousky za přerušením dostanou vjezd až těsně před vydáním (`lazy`), proti
  // zbytku po kouscích před nimi — jinak by vjezd jel vzduchem, který
  // předchozí kousek téhož průchodu vybral (karusel wall-steps, 81 mm posuvem).
  const lazy = (pc) => Object.assign(pc.slice(), { needEntry: true });
  const thinChip = (run, env) => {
    const parts = splitThickChip(simplifyPts(run), env.res, footV, ap, sweepCut);
    if (parts.length !== 1 || !parts[0].first) thick++;
    return parts.map(({ pts, first }) => (first && !run.needEntry ? pts : lazy(pts)));
  };
  // Sjezd shora k začátku kusu jede posuvem napříč tělem destičky: stojí-li
  // vedle něj tlustší vrstva, tělo by ji vzalo celou (kus odpadne).
  const steepIn = (p, env) => {
    const q = splitThickChip([{ x: p.x + APPROACH_CHK, z: p.z }, p], env.res, footV, ap, sweepCut);
    return !(q.length === 1 && q[0].first && q[0].pts.length === 2);
  };

  for (let k = kMax; k >= 0 && residual.length; k--) {
    const path = k === 0 ? base : samplePath(ctx.copyOffset(k * ap));
    if (path.length < 2) continue;
    markConnectors(path, clearOfPart);
    let env = makeEnv(residual);
    const sp = densify(shadowSteep(path, s, env.touch));
    const emit = (pts) => {
      const moves = pts.map((p, i) => (i === 0 ? { g: 'G0', x: p.x, z: p.z, exact: true } : { g: 'G1', x: p.x, z: p.z }));
      passes.push({ type: 'zigzag', moves, xSafe: Math.max(...pts.map((p) => p.x)), copyPass: true, copyIndex: k });
      residual = polyDifference(residual, toolSweep(footV, pts)).filter((l) => l.length >= 3);
      count++;
    };
    // Zbytek se po každém vydaném kusu změní: další kus téhož průchodu se
    // počítá proti aktuálnímu (vjezd druhého kusu by jinak jel vzduchem,
    // který první už vybral — karusel wall-steps, sjezd 81 mm posuvem).
    let envAt = count;
    const fresh = () => { if (envAt !== count) { env = makeEnv(residual); envAt = count; } return env; };
    // Vydat kousky kusu: odložený vjezd proti aktuálnímu zbytku, kontrola
    // sjezdu shora, emise (zbytek se tím změní).
    const emitPieces = (pieces, entryFn) => {
      for (const piece of pieces) {
        for (const part of thinChip(piece, fresh())) {
          const r = part.needEntry ? entryFn(part, fresh()) : part;
          if (!r || r.length < 2) { lost++; continue; }
          if (steepIn(r[0], fresh())) { thick++; continue; }
          const pts = simplifyPts(r);
          if (pts.length < 2) continue;
          // I vjezd (rampa, návrat po dráze) musí brát nejvýš ap.
          if (part.needEntry || r !== part) {
            const ok = splitThickChip(pts, env.res, footV, ap, sweepCut);
            if (!(ok.length === 1 && ok[0].first && ok[0].pts.length === pts.length)) { thick++; continue; }
          }
          // Držák znovu na VÝSLEDNÝ kus: trimHolder počítal s tím, že kus
          // před bodem materiál sám vezme — thinChip ale začátek mohl zahodit
          // (✂ Po úsecích, long-pclnr: držák 1,2 mm² na vjezdu do drážky).
          // Stopou po blocích jako validátor: roh držáku jedoucí podél hrany
          // zbytku má v každém bodě jen 0,04 mm², po 6,6 mm bloku 1,2 mm².
          const end = holderSweepEnd(pts, fresh().res);
          if (end < 1) { lost++; continue; }
          emit(end === pts.length - 1 ? pts : pts.slice(0, end + 1));
        }
      }
    };
    // A. STOUPAJÍCÍ ČELA shora dolů k ose (pravidlo 23, výjimka): napřed,
    // ať zbytek průchodu u paty čela nenarazí do vrstvy celou výškou.
    const faceIn = (pc, en) => faceEntry(pc, en);
    for (const [i0, i1] of risingFaces(sp)) {
      const down = sp.slice(i0, i1 + 1).reverse().map((p) => ({ ...p, cut: true }));
      for (const runA of cuttingRuns(down, fresh().touch, env.allowed)) {
        for (const run0 of cuttingRuns(runA, fresh().touch, env.allowed)) {
          const ent = faceEntry(run0, env);
          if (!ent) { lost++; continue; }
          emitPieces(trimHolder(ent, env, lazy), faceIn);
        }
      }
      for (let i = i0 + 1; i <= i1; i++) sp[i] = { ...sp[i], cut: false };
    }
    // B. Zbytek dráhy po kontuře.
    const rampIn = (pc, en) => slideEntry(pc, (q) => {
      const r = withEntryRamp(q, s, en.touch, en.allowed, clearOfPart, en.colFree);
      return r && en.colFree(r[0]) ? r : null;
    });
    for (const runB of cuttingRuns(sp, fresh().touch, env.allowed)) {
      for (const r of cuttingRuns(runB, fresh().touch, env.allowed)) {
        const run0 = /** @type {any} */ (r);
        run0.from = /** @type {any} */ (runB).from + /** @type {any} */ (r).from;
        const { touch, allowed: allowedK, colFree } = env;
        let run = withEntryRamp(run0, s, touch, allowedK, clearOfPart, colFree);
        // PŘÍJEZD SHORA: rychloposuv přijede nad začátek kusu svisle, takže
        // sloupec nad ním musí být volný. Pod převisem (zbytku nebo dílu) se
        // začátek posune zpět po dráze vzduchem, jinak kus odpadne.
        if (run && !colFree(run[0])) run = run === run0 ? backToFreeColumn(run0, sp, touch, allowedK, colFree) : null;
        if (!run) run = backToFreeColumn(run0, sp, touch, allowedK, colFree);
        if (!run) run = rampIn(run0, env);
        if (!run) { lost++; continue; }
        emitPieces(trimHolder(run, env, lazy), rampIn);
      }
    }
  }
  if (lost) warn({ type: 'warning', msg: `Kopírovací hrubování: ${lost} kus(ů) průchodu začíná v materiálu a rampa pod úhlem zanoření se k němu nevejde — materiál tam zůstane.` });
  if (thick) warn({ type: 'warning', msg: `Kopírovací hrubování: na ${thick} místech by tříska byla tlustší než ap (vnější průchod tam nedosáhl) — kus se přerušil, materiál tam zůstane.` });
  if (!count) return;
  // Materiál pod mezní čárou zanoření zůstane (pravidlo 23) — nahlásit.
  const under = plungeGuides(prms, ctx.interferenceGuides).filter((g) => g.offRough || g.offCopy);
  if (under.length) {
    warn({ type: 'warning', msg: `Kopírovací hrubování: u ${under.length === 1 ? 'strmé stěny jede' : `${under.length} strmých stěn jede`} po mezní čáře zanoření — materiál pod ní zůstane (dokončení nebo jiná operace).` });
  }
}
