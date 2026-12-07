// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – tloušťka třísky kopírovacího průchodu (pravidlo 23)     ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Pravidlo 23: každý průchod ubere nejvýš ap měřeno kolmo ke kontuře.
// Kde předchozí (vnější) průchod materiál nevzal — držák tam nedosáhl,
// vjezd se nevešel —, stojí před dalším průchodem víc než ap a nůž by ho
// vzal celým tělem destičky. Tady se tloušťka měří na kolmici k pohybu
// v každém vzorku kusu (délka kolmice uvnitř zbytku v šířce stopy nástroje
// napříč pohybem) a kus se v místech s tlustší třískou přeruší. Měří se
// stejně jako kontrola pravidel (scripts/cam_rules_check.mjs, `perpChip`):
// nejhorší hodnota, která vydrží aspoň přes 3 vzorky.

import { pointInLoop } from '../../../geom/geomCore.js';

/** Tolerance nad ap [mm] (jako kontrola pravidel). */
const CHIP_TOL = 0.03;   // kontrola dovolí 0,05 — 0,02 rezerva na rozdíl modelů zbytku

/** Délka úsečky P0→P1 uvnitř smyček (sudá–lichá) [mm]. */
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

/** Vzorky po 0,5 mm uvnitř úsečky, konce (do 1,1 mm) vynechané. */
function samplesOf(a, b) {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const skip = Math.min(len / 2, 1.1), out = [];
  for (let d = skip; d <= len - skip + 1e-9; d += 0.5) out.push(d / len);
  return out;
}

/** Nejhorší hodnota, která vydrží aspoň přes 3 vzorky (jako kontrola). */
function winMin3(v) {
  if (!v.length) return 0;
  if (v.length < 3) return Math.min(...v);
  let m = 0;
  for (let k = 0; k + 3 <= v.length; k++) m = Math.max(m, Math.min(v[k], v[k + 1], v[k + 2]));
  return m;
}

/**
 * Rozdělí kus (body, jak se vydají) v místech, kde by tříska byla tlustší
 * než ap (+ tolerance). Tříska = ubraná délka na kolmici k pohybu (zbytek
 * před pohybem − po něm), stopa = obrys destičky s tělem (`footV`, jako
 * model úběru v kontrole). Napřed levný odhad (všechen zbytek v šířce
 * stopy), přesně jen podezřelé pohyby. Vrací kusy; jen první může začínat
 * tam, kde původní kus (`first`), ostatní potřebují vlastní vjezd.
 * @param {{x:number,z:number}[]} pts
 * @param {{x:number,z:number}[][]} res zbytek před kusem
 * @param {{x:number,z:number}[]} footV
 * @param {number} ap
 * @param {(l: any[][], p: any[]) => any[][]} sweepCut (zbytek, body) → zbytek po zametení
 * @returns {{pts: any[], first: boolean}[]}
 */
export function splitThickChip(pts, res, footV, ap, sweepCut) {
  const lim = ap + CHIP_TOL;
  const out = [];
  let cur = [pts[0]], first = true;
  const flush = () => {
    if (cur.length >= 2) out.push({ pts: cur, first });
    first = false;
  };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const ts = len >= 1 ? samplesOf(a, b) : [];
    if (!ts.length) { cur.push(b); continue; }
    const nx = -(b.z - a.z) / len, nz = (b.x - a.x) / len;
    let t0 = Infinity, t1 = -Infinity;
    for (const q of footV) { const t = q.x * nx + q.z * nz; if (t < t0) t0 = t; if (t > t1) t1 = t; }
    const at = (t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    const line = (c, u0, u1) => [{ x: c.x + nx * u0, z: c.z + nz * u0 }, { x: c.x + nx * u1, z: c.z + nz * u1 }];
    const rough = ts.map((t) => { const [P0, P1] = line(at(t), t0, t1); return lenInLoops(res, P0, P1); });
    if (winMin3(rough) <= lim) { cur.push(b); continue; }
    // Přesně: zbytek před pohybem (bez toho, co kus ubral do jeho začátku).
    const before = i > 0 ? sweepCut(res, pts.slice(0, i + 1)) : res;
    const after = sweepCut(before, [a, b]);
    const h = Math.max(Math.abs(t0), Math.abs(t1)) + 1;
    const v = ts.map((t) => { const [P0, P1] = line(at(t), -h, h); return lenInLoops(before, P0, P1) - lenInLoops(after, P0, P1); });
    if (winMin3(v) <= lim) { cur.push(b); continue; }
    const bad = v.map(() => false);
    if (v.length < 3) bad.fill(true);
    for (let k = 0; k + 3 <= v.length; k++) if (Math.min(v[k], v[k + 1], v[k + 2]) > lim) bad[k] = bad[k + 1] = bad[k + 2] = true;
    // Kus skončí před prvním tlustým vzorkem, další začne za posledním.
    let k = 0;
    while (k < v.length) {
      if (!bad[k]) { cur.push(at(ts[k])); k++; continue; }
      flush();
      while (k < v.length && bad[k]) k++;
      cur = k < v.length ? [at(ts[k])] : [b];
      if (k < v.length) k++;
    }
    if (cur[cur.length - 1] !== b) cur.push(b);
  }
  flush();
  return out;
}
