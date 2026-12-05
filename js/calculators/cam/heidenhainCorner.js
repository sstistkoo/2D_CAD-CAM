// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Geometrie rohů Heidenhain Klartext (RND, CHF, CT)   ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Pro interpret heidenhainKlartext.js: zaoblení rohu RND R, sražení CHF L
// a tečný oblouk CT. Body jsou ve skutečných souřadnicích {x, z}
// (x = poloměr, tj. zapsané X × xScale). Rovina: Z vodorovně, X svisle;
// ccw = proti směru hodin v této rovině = G3 (tak čte G3 gcodeParser.js).
//
// Prvek: { type: 'line', p, e } nebo { type: 'arc', p, e, c, ccw }.

/** @typedef {{ x: number, z: number }} Pt */
/** @typedef {{ type: 'line' | 'arc', p: Pt, e: Pt, c?: Pt, ccw?: boolean }} El */

const EPS = 1e-7;
const TWO_PI = 2 * Math.PI;
/** @param {Pt} a @param {Pt} b */
const sub = (a, b) => ({ x: a.x - b.x, z: a.z - b.z });
/** @param {Pt} a @param {Pt} b */
const add = (a, b) => ({ x: a.x + b.x, z: a.z + b.z });
/** @param {Pt} a @param {number} k */
const mul = (a, k) => ({ x: a.x * k, z: a.z * k });
/** @param {Pt} a */
const len = (a) => Math.hypot(a.x, a.z);
/** @param {Pt} a @param {Pt} b */
const dot = (a, b) => a.x * b.x + a.z * b.z;
/** Kladné = b leží proti směru hodin od a (rovina Z→, X↑). @param {Pt} a @param {Pt} b */
const cross = (a, b) => a.z * b.x - a.x * b.z;
/** Levá normála směru (otočení o +90°). @param {Pt} d */
const left = (d) => ({ x: d.z, z: -d.x });
/** @param {Pt} a */
const unit = (a) => { const l = len(a); return l < EPS ? null : mul(a, 1 / l); };
/** Úhel bodu q kolem středu c (měřeno od +Z k +X). @param {Pt} c @param {Pt} q */
const ang = (c, q) => Math.atan2(q.x - c.x, q.z - c.z);

/**
 * Střed oblouku CR zadaného poloměrem (R < 0 = přes 180°).
 * @param {Pt} p @param {Pt} e @param {number} r @param {boolean} ccw
 * @returns {Pt | null}
 */
export function arcCenter(p, e, r, ccw) {
  const ch = sub(e, p), d = len(ch);
  if (d < EPS || Math.abs(r) < d / 2 - 1e-6) return null;
  const h = Math.sqrt(Math.max(0, r * r - d * d / 4));
  const side = (ccw ? 1 : -1) * (r > 0 ? 1 : -1);
  return add(mul(add(p, e), 0.5), mul(left(ch), side * h / d));
}

/** Tečna oblouku v bodě q (jednotková, ve směru pohybu). @param {El} el @param {Pt} q */
function arcTangentAt(el, q) {
  const r = sub(q, /** @type {Pt} */ (el.c));
  return unit(el.ccw ? left(r) : mul(left(r), -1));
}

/** Směr pohybu na konci prvku. @param {El} el @returns {Pt | null} */
export function endTangent(el) {
  return el.type === 'line' ? unit(sub(el.e, el.p)) : arcTangentAt(el, el.e);
}

/** Směr pohybu na začátku prvku. @param {El} el @returns {Pt | null} */
function startTangent(el) {
  return el.type === 'line' ? unit(sub(el.e, el.p)) : arcTangentAt(el, el.p);
}

/**
 * Tečný oblouk CT: z p se směrem d do e (rovnoběžné → přímka).
 * @param {Pt} p @param {Pt} d @param {Pt} e
 * @returns {El}
 */
export function tangentArc(p, d, e) {
  const v = sub(e, p), n = left(d), nv = dot(n, v);
  if (Math.abs(nv) < 1e-9 * Math.max(1, len(v))) return { type: 'line', p, e };
  const s = dot(v, v) / (2 * nv);
  return { type: 'arc', p, e, c: add(p, mul(n, s)), ccw: s > 0 };
}

/** Úhel oblouku od a do b ve směru oblouku (0..2π). */
function sweep(ccw, a, b) {
  return ((((ccw ? b - a : a - b)) % TWO_PI) + TWO_PI) % TWO_PI;
}

/** Leží q na prvku (mezi začátkem a koncem)? @param {El} el @param {Pt} q */
function onEl(el, q) {
  if (el.type === 'line') {
    const v = sub(el.e, el.p), l2 = dot(v, v);
    if (l2 < EPS) return false;
    const t = dot(sub(q, el.p), v) / l2;
    return t >= -1e-6 && t <= 1 + 1e-6;
  }
  const c = /** @type {Pt} */ (el.c), ccw = !!el.ccw;
  const a0 = ang(c, el.p);
  let tot = sweep(ccw, a0, ang(c, el.e));
  if (tot < 1e-9) tot = TWO_PI;
  const s = sweep(ccw, a0, ang(c, q));
  return s <= tot + 1e-6 || s >= TWO_PI - 1e-6;
}

/** Kolmý průmět bodu na (prodloužený) prvek. @param {El} el @param {Pt} q @returns {Pt} */
function project(el, q) {
  if (el.type === 'line') {
    const u = /** @type {Pt} */ (unit(sub(el.e, el.p)));
    return add(el.p, mul(u, dot(sub(q, el.p), u)));
  }
  const c = /** @type {Pt} */ (el.c), R = len(sub(el.p, c));
  return add(c, mul(sub(q, c), R / len(sub(q, c))));
}

/** Ekvidistanty prvku ve vzdálenosti r (obě strany). @param {El} el @param {number} r */
function offsets(el, r) {
  if (el.type === 'line') {
    const u = unit(sub(el.e, el.p));
    if (!u) return [];
    return [1, -1].map((s) => ({ kind: 'L', p: add(el.p, mul(left(u), s * r)), u }));
  }
  const c = /** @type {Pt} */ (el.c), R = len(sub(el.p, c));
  return [R + r, R - r].filter((q) => q > EPS).map((q) => ({ kind: 'C', c, R: q }));
}

/** Průsečíky dvou ekvidistant (přímka/kružnice). @returns {Pt[]} */
function intersect(a, b) {
  if (a.kind === 'L' && b.kind === 'L') {
    const den = cross(a.u, b.u);
    if (Math.abs(den) < 1e-12) return [];
    return [add(a.p, mul(a.u, cross(sub(b.p, a.p), b.u) / den))];
  }
  if (a.kind === 'C' && b.kind === 'L') return intersect(b, a);
  if (a.kind === 'L') {
    const f = sub(a.p, b.c), B = dot(f, a.u), C = dot(f, f) - b.R * b.R, D = B * B - C;
    if (D < -1e-9) return [];
    const q = Math.sqrt(Math.max(0, D));
    return [-B - q, -B + q].map((t) => add(a.p, mul(a.u, t)));
  }
  const dv = sub(b.c, a.c), d = len(dv);
  if (d < EPS || d > a.R + b.R + 1e-9 || d < Math.abs(a.R - b.R) - 1e-9) return [];
  const t = (a.R * a.R - b.R * b.R + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a.R * a.R - t * t));
  const m = add(a.c, mul(dv, t / d)), n = mul(left(dv), h / d);
  return [add(m, n), sub(m, n)];
}

/**
 * Zaoblení rohu RND R mezi el1 (končí v rohu) a el2 (začíná v rohu).
 * @param {El} el1 @param {El} el2 @param {number} r
 * @returns {{ el1: El, corner: El, el2: El } | null}  null = nejde (rovnoběžné, krátké prvky)
 */
export function cornerRound(el1, el2, r) {
  if (!(r > EPS)) return null;
  const k = el1.e;
  let best = null, bestScore = Infinity;
  for (const o1 of offsets(el1, r)) for (const o2 of offsets(el2, r)) for (const C of intersect(o1, o2)) {
    const T1 = project(el1, C), T2 = project(el2, C);
    if (!onEl(el1, T1) || !onEl(el2, T2)) continue;
    const a = { ...el1, e: T1 }, b = { ...el2, p: T2 };
    const d1 = endTangent(a) ?? startTangent(el1), d2 = startTangent(b) ?? endTangent(el2);
    if (!d1 || !d2) continue;
    const ccw = cross(d1, sub(C, T1)) > 0;
    const f = /** @type {El} */ ({ type: 'arc', p: T1, e: T2, c: C, ccw });
    const fe = arcTangentAt(f, T2), fs = arcTangentAt(f, T1);
    if (!fe || !fs || dot(fe, d2) < 1 - 1e-6 || dot(fs, d1) < 1 - 1e-6) continue;
    const score = len(sub(T1, k)) + len(sub(T2, k));
    if (score > 1e-6 && score < bestScore) { bestScore = score; best = { el1: a, corner: f, el2: b }; }
  }
  return best;
}

/**
 * Sražení rohu CHF L (délka strany sražení) mezi dvěma přímkami.
 * @param {El} el1 @param {El} el2 @param {number} l
 * @returns {{ el1: El, corner: El, el2: El } | null}
 */
export function cornerChamfer(el1, el2, l) {
  if (el1.type !== 'line' || el2.type !== 'line' || !(l > EPS)) return null;
  const u1 = unit(sub(el1.e, el1.p)), u2 = unit(sub(el2.e, el2.p));
  if (!u1 || !u2 || Math.abs(cross(u1, u2)) < 1e-9) return null;
  if (l > len(sub(el1.e, el1.p)) + 1e-6 || l > len(sub(el2.e, el2.p)) + 1e-6) return null;
  const T1 = sub(el1.e, mul(u1, l)), T2 = add(el2.p, mul(u2, l));
  return { el1: { ...el1, e: T1 }, corner: { type: 'line', p: T1, e: T2 }, el2: { ...el2, p: T2 } };
}
