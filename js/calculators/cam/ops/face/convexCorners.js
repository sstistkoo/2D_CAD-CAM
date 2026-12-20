// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – čelně: vypuklý roh offsetu obloukem, ne průsečíkem       ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Průchod nožů ap 2,5 + přídavek 0,5 (20. 12. 2026), úsek 1 čelně, všechny
// nože: offset dílu (`offsetPath`) napojuje úsečky ve VYPUKLÉM rohu kontury
// jejich průsečíkem. Podélně to nevadí (vrstva po válci dojede až do
// průsečíku a roh vezme), čelně ale vrstva na Z pod průsečíkem končí na
// offsetu válce a dojezd „bez schodků" jede po prodloužené přímce čela —
// nos pak míjí roh o (průsečík − oblouk): roh čela Z 345,4 / válce X 9,117
// zůstal 0,35 mm nad přídavkem (pravidlo 3, „zbytek na dně"), stejně roh
// svahu a válce X 50,081. Správná dráha středu nosu je oblouk kolem vrcholu
// kontury o vzdálenost offsetu (pravidlo 1: offsetová čára = přídavek + R).
//
// Jen dvojice úseček ROVNOBĚŽNÝCH s úsečkami kontury, které se ve vrcholu
// potkávají (ne mezní čára zanoření — ta je hranice, pod ní materiál zůstává,
// pravidlo 14; u nR5 bývá 45° čára k offsetové kružnici náhodou tečná),
// které od vrcholu leží stejně daleko (stejný přídavek v X i Z) a jejichž
// paty kolmic leží na úsečkách. Jinak se nic nemění.

const EPS = 0.02;

function foot(V, a, b) {
  const ux = b.x - a.x, uz = b.z - a.z, L2 = ux * ux + uz * uz;
  if (!(L2 > 1e-12)) return null;
  const t = ((V.x - a.x) * ux + (V.z - a.z) * uz) / L2;
  return { t, x: a.x + t * ux, z: a.z + t * uz };
}

/**
 * @param {Array<object>} offsetPath  offset dílu (úsečky p1→p2, oblouky cx/cz/r)
 * @param {Array<object>} contourSegments  kontura dílu (úsečky/oblouky s p1, p2)
 * @returns {Array<object>} nová cesta (původní, když není co zaoblit)
 */
export function roundConvexCorners(offsetPath, contourSegments) {
  if (!Array.isArray(offsetPath) || offsetPath.length < 2 || !Array.isArray(contourSegments)) return offsetPath;
  // Vrcholy kontury se směry úseček, které v nich začínají nebo končí.
  const verts = [];
  for (const s of contourSegments) {
    if (!s || s.type !== 'line' || !s.p1 || !s.p2) continue;
    const L = Math.hypot(s.p2.x - s.p1.x, s.p2.z - s.p1.z);
    if (!(L > 1e-9)) continue;
    const u = { x: (s.p2.x - s.p1.x) / L, z: (s.p2.z - s.p1.z) / L };
    for (const p of [s.p1, s.p2]) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
      let v = verts.find(q => Math.hypot(q.x - p.x, q.z - p.z) < 1e-6);
      if (!v) verts.push(v = { x: p.x, z: p.z, dirs: [] });
      v.dirs.push(u);
    }
  }
  const parallel = (seg, dirs) => {
    const L = Math.hypot(seg.p2.x - seg.p1.x, seg.p2.z - seg.p1.z);
    if (!(L > 1e-9)) return false;
    return dirs.some(u => Math.abs((seg.p2.x - seg.p1.x) * u.z - (seg.p2.z - seg.p1.z) * u.x) / L < 1e-3);
  };
  const out = offsetPath.map(s => s);
  let changed = false;
  for (let i = out.length - 2; i >= 0; i--) {
    const A = out[i], B = out[i + 1];
    if (!A || !B || A.type !== 'line' || B.type !== 'line' || A.isDegenerate || B.isDegenerate) continue;
    const J = A.p2;
    if (Math.hypot(J.x - B.p1.x, J.z - B.p1.z) > 1e-6) continue;
    let best = null;
    for (const V of verts) {
      if (V.dirs.length < 2 || !parallel(A, V.dirs) || !parallel(B, V.dirs)) continue;
      const fa = foot(V, A.p1, A.p2), fb = foot(V, B.p1, B.p2);
      if (!fa || !fb || !(fa.t > 1e-6 && fa.t < 1 - 1e-6) || !(fb.t > 1e-6 && fb.t < 1 - 1e-6)) continue;
      const da = Math.hypot(V.x - fa.x, V.z - fa.z), db = Math.hypot(V.x - fb.x, V.z - fb.z);
      if (!(da > 0.05) || Math.abs(da - db) > EPS) continue;
      // Vypuklý roh: průsečík leží dál od vrcholu než offset.
      const dj = Math.hypot(J.x - V.x, J.z - V.z);
      if (!(dj > Math.max(da, db) + EPS) || dj > 3 * da) continue;
      if (!best || dj < best.dj) best = { V, fa, fb, r: (da + db) / 2, dj };
    }
    if (!best) continue;
    const { V, fa, fb, r } = best;
    const a1 = Math.atan2(fa.x - V.x, fa.z - V.z), a2 = Math.atan2(fb.x - V.x, fb.z - V.z);
    let d = a2 - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.abs(d) < 1e-3) continue;
    const pa = { x: V.x + r * Math.sin(a1), z: V.z + r * Math.cos(a1) };
    const pb = { x: V.x + r * Math.sin(a2), z: V.z + r * Math.cos(a2) };
    const arc = { type: 'arc', cx: V.x, cz: V.z, r, dir: d > 0 ? 'G3' : 'G2',
      startAngle: a1, endAngle: a2, p1: pa, p2: pb, convexCorner: true };
    out.splice(i, 2, { ...A, p2: pa }, arc, { ...B, p1: pb });
    changed = true;
  }
  return changed ? out : offsetPath;
}
