// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – drážka užší než nos: offset přes hrot dvou oblouků      ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Uživatel 6. 12. 2026 (round-r10-face-small-fillet, drážka Z32,5–37,1 širší
// 4,6 mm, kulatá R10 + přídavek 0,2): offset kontury staví vypouklé rohy
// OSTŘE — offsety sousedních úseček se protáhnou do průsečíku. U drážky užší
// než 2 × (R + přídavek) se offsety jejích stěn kříží daleko od skutečné dráhy:
// úsek se protáhl do X −645, odstranění smyček tu smyčku nevzalo a čára X18,403
// přetekla přes dno vedle drážky (Z26,5) — dráha nosu pak „neviděla" dno
// X17,987 a cik cak zahodil platnou vrstvu.
//
// Do takové drážky nos nevjede (mezi okraji A a B se kružnice poloměru
// R + přídavek neprotáhne). Střed nosu jede kolem okraje A po oblouku, v hrotu K
// (bod ve vzdálenosti R + přídavek od A i od B) přejde na oblouk kolem okraje B.
// Úseky drážky se proto PRO OFFSET nahradí dvěma rohovými oblouky s nulovým
// poloměrem (střed A, resp. B) — `buildRawOffsets` z nich udělá oblouky
// poloměru R + přídavek, které na sousední offsety navazují tečně a potkají
// se v K. Kontura sama se nemění.
//
// Jen kde je to jednoznačné: okraje A a B jsou ostré vypouklé rohy mezi
// úsečkami, všechny body drážky leží pod spojnicí AB (na straně materiálu)
// a žádný není blíž ke K než R + přídavek (jinak by tvar drážky určoval dráhu
// sám). Jinde se nic nemění. Při různém přídavku v X a Z se počítá v měřítku
// (x / rx, z / rz), kde jsou rohové oblouky kružnice poloměru 1.

import { getNormal } from './camMath.js';

const ARC_N = 16;   // vzorků na oblouk drážky při kontrole

function segPoints(s, N = ARC_N) {
  if (s.type === 'line') return [s.p1, s.p2];
  if (!s.p1 || !s.p2 || !Number.isFinite(s.cx)) return [];
  const sA = Math.atan2(s.p1.x - s.cx, s.p1.z - s.cz);
  let eA = Math.atan2(s.p2.x - s.cx, s.p2.z - s.cz);
  if (s.dir === 'G2' && eA > sA) eA -= 2 * Math.PI;
  if (s.dir === 'G3' && eA < sA) eA += 2 * Math.PI;
  const out = [];
  for (let k = 0; k <= N; k++) {
    const a = sA + (eA - sA) * k / N;
    out.push({ x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r });
  }
  return out;
}

const unit = (x, z) => { const l = Math.hypot(x, z); return l > 1e-12 ? { x: x / l, z: z / l } : null; };

/** Ostrý vypouklý roh mezi úsečkami a → b (b zatáčí na stranu materiálu). */
function convexCorner(a, b) {
  if (a.type !== 'line' || b.type !== 'line') return false;
  const n = getNormal(a.p1, a.p2);
  const t = unit(b.p2.x - b.p1.x, b.p2.z - b.p1.z);
  return !!t && (n.x || n.z) && t.x * n.x + t.z * n.z < -0.05;
}

/** Leží některý bod kontury (v měřítku S) blíž než 1 k bodu K? */
function nearerThanOne(segs, S, K) {
  const lim = 1 - 1e-6;
  for (const s of segs) {
    if (s.type === 'line' && s.p1 && s.p2) {
      const a = S(s.p1), b = S(s.p2), dx = b.x - a.x, dz = b.z - a.z, L = dx * dx + dz * dz;
      const t = L > 0 ? Math.max(0, Math.min(1, ((K.x - a.x) * dx + (K.z - a.z) * dz) / L)) : 0;
      if (Math.hypot(a.x + dx * t - K.x, a.z + dz * t - K.z) < lim) return true;
    } else if (segPoints(s, 96).some((p) => { const q = S(p); return Math.hypot(q.x - K.x, q.z - K.z) < lim; })) return true;
  }
  return false;
}

/** Rohový oblouk s nulovým poloměrem kolem bodu c od úhlu a0 k a1 kratší cestou. */
function cornerArc(c, a0, a1) {
  let d = a1 - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return { type: 'arc', cornerArc: true, cx: c.x, cz: c.z, r: 0, dir: d > 0 ? 'G3' : 'G2', startAngle: a0, endAngle: a0 + d, p1: { ...c }, p2: { ...c } };
}

/**
 * Úseky drážek užších než nos nahradí rohovými oblouky (jen pro offset).
 * @param {Array} segs  segmenty kontury
 * @param {number} rx   offset v X (R + přídavek X + na hotovo)
 * @param {number} rz   offset v Z (R + přídavek Z + na hotovo)
 * @returns {Array} nové pole (beze změny = tytéž objekty)
 */
export function bridgeNarrowNotches(segs, rx, rz) {
  if (!Array.isArray(segs) || segs.length < 4 || !(rx > 0) || !(rz > 0)) return segs;
  const S = (p) => ({ x: p.x / rx, z: p.z / rz });          // do měřítka
  const out = [];
  let i = 0;
  while (i < segs.length) {
    let done = false;
    // Drážka = úseky i … j−1 mezi okrajem A (začátek i) a B (začátek j).
    if (i >= 1 && i + 2 < segs.length && convexCorner(segs[i - 1], segs[i]) && !segs[i].chainBreak) {
      const A = segs[i].p1, As = S(A);
      let best = null;
      for (let j = i + 2; j < segs.length; j++) {
        if (segs[j].chainBreak || segs[j - 1].chainBreak) break;
        const B = segs[j].p1, Bs = S(B);
        if (!B) break;
        const w = Math.hypot(Bs.x - As.x, Bs.z - As.z);
        if (w >= 2) continue;                              // nos se vejde → offset běžně
        if (!convexCorner(segs[j - 1], segs[j])) continue;
        // Body drážky pod spojnicí AB (strana materiálu, v měřítku)
        const n = getNormal(As, Bs);
        const pts = [];
        for (let k = i; k < j; k++) pts.push(...segPoints(segs[k]));
        const side = pts.map((p) => { const q = S(p); return (q.x - As.x) * n.x + (q.z - As.z) * n.z; });
        if (side.some((v) => v > 1e-6) || !side.some((v) => v < -0.01)) continue;
        // Hrot K: ve vzdálenosti 1 od A i B, na straně vzduchu
        const t = Math.sqrt(Math.max(0, 1 - (w / 2) ** 2));
        const K = { x: (As.x + Bs.x) / 2 + n.x * t, z: (As.z + Bs.z) / 2 + n.z * t };
        // Hrot musí být platná poloha středu nosu vůči CELÉ kontuře — i stěna
        // za okrajem B (díl lathe-zigzag-wall-steps R20: schod A X50 → B X30,
        // za B stěna kolem hrotu) nebo před okrajem A.
        if (nearerThanOne(segs, S, K)) continue;
        best = { j, K };
      }
      if (best) {
        const { j, K } = best;
        const B = segs[j].p1, Bs = S(B);
        // Úhly = parametr elipsy offsetu (bod = střed + (rx·sin a, rz·cos a)).
        // Offset úsečky končí v A + (rx·n.x, rz·n.z) se SKUTEČNOU normálou n
        // (buildRawOffsets) → oblouk začíná v úhlu atan2(n.x, n.z); hrot K je
        // v měřítku na jednotkové kružnici kolem A.
        const nA = getNormal(segs[i - 1].p1, segs[i - 1].p2);
        const nB = getNormal(segs[j].p1, segs[j].p2);
        const aK = Math.atan2(K.x - As.x, K.z - As.z), bK = Math.atan2(K.x - Bs.x, K.z - Bs.z);
        out.push(cornerArc(A, Math.atan2(nA.x, nA.z), aK), cornerArc(B, bK, Math.atan2(nB.x, nB.z)));
        i = j;
        done = true;
      }
    }
    if (!done) { out.push(segs[i]); i++; }
  }
  return out.length === segs.length && out.every((s, k) => s === segs[k]) ? segs : out;
}
