// Offset kontury u drážky užší než nos (uživatel 6. 12. 2026, narrowNotch.js).
// Drážka round-r10-face-small-fillet: X8,203 → drážka X3,936 (Z32,5–37,1, šířka
// 4,6) → X7,787; kulatá R10 + přídavek na hotovo 0,2. Dřív se offsety stěn
// drážky křížily daleko od dráhy: smyčka s bodem X −645 a čára X18,403 přes dno
// X17,987 vedle drážky. Teď oblouky kolem okrajů drážky do hrotu.
import { describe, it, expect } from 'vitest';
import { buildRawOffsets } from '../js/calculators/cam/toolOffset.js';
import { trimAndRemoveLoops } from '../js/calculators/cam/contourBuild.js';
import { bridgeNarrowNotches } from '../js/calculators/cam/narrowNotch.js';

const L = (x1, z1, x2, z2) => ({ type: 'line', p1: { x: x1, z: z1 }, p2: { x: x2, z: z2 } });
const groove = (zR, zL) => [
  L(8.203, 60, 8.203, zR), L(8.203, zR, 3.936, zR), L(3.936, zR, 3.936, zL),
  L(3.936, zL, 7.787, zL), L(7.787, zL, 7.787, 20),
];
const samples = (path) => {
  const out = [];
  for (const s of path) {
    if (s.type === 'line') { for (let k = 0; k <= 20; k++) out.push({ x: s.p1.x + (s.p2.x - s.p1.x) * k / 20, z: s.p1.z + (s.p2.z - s.p1.z) * k / 20 }); continue; }
    let sA = s.startAngle, eA = s.endAngle;
    if (s.dir === 'G2' && eA > sA) eA -= 2 * Math.PI;
    if (s.dir === 'G3' && eA < sA) eA += 2 * Math.PI;
    for (let k = 0; k <= 20; k++) { const a = sA + (eA - sA) * k / 20; out.push({ x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r }); }
  }
  return out;
};
const distToContour = (p, segs) => Math.min(...segs.map((s) => {
  const dx = s.p2.x - s.p1.x, dz = s.p2.z - s.p1.z, l2 = dx * dx + dz * dz;
  const t = Math.max(0, Math.min(1, ((p.x - s.p1.x) * dx + (p.z - s.p1.z) * dz) / l2));
  return Math.hypot(p.x - (s.p1.x + dx * t), p.z - (s.p1.z + dz * t));
}));

describe('offset u drážky užší než nos', () => {
  it('drážka 4,6 mm, R 10,2: oblouky kolem okrajů do hrotu, bez smyčky a bez zajetí', () => {
    const c = groove(37.096, 32.517);
    const path = trimAndRemoveLoops(buildRawOffsets(c, 10, 0, 0, 0.2).rawOffsets);
    const pts = samples(path);
    expect(Math.min(...pts.map((p) => p.x))).toBeGreaterThan(17.8);   // dřív X −645
    expect(Math.max(...pts.map((p) => p.x))).toBeLessThan(18.41);
    for (const p of pts) expect(distToContour(p, c)).toBeGreaterThan(10.2 - 1e-3);
    // hrot ve vzdálenosti 10,2 od obou okrajů a dno vedle drážky na X17,987
    const A = { x: 8.203, z: 37.096 }, B = { x: 7.787, z: 32.517 };
    const d = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
    expect(pts.some((p) => Math.abs(d(p, A) - 10.2) < 0.01 && Math.abs(d(p, B) - 10.2) < 0.01)).toBe(true);
    expect(pts.some((p) => Math.abs(p.x - 17.987) < 1e-6 && p.z < 32 && p.z > 20)).toBe(true);
  });

  it('drážka širší než nos se nemění (offset jako dřív)', () => {
    const c = groove(50, 25);
    expect(bridgeNarrowNotches(c, 10.2, 10.2)).toBe(c);
  });

  // Díl lathe-zigzag-wall-steps R20: „drážka" mezi rohy schodu, za okrajem B
  // ale stěna stoupá kolem hrotu → hrot není platná poloha nosu, nic se nemění
  // (dřív se přemostilo a dráha zajela 31× do přídavku).
  it('stěna za okrajem B blíž než nos k hrotu → beze změny', () => {
    const c = [
      L(8.203, 60, 8.203, 37.096), L(8.203, 37.096, 3.936, 37.096), L(3.936, 37.096, 3.936, 33),
      L(3.936, 33, 6, 33), L(6, 33, 20, 31), L(20, 31, 20, 20),
    ];
    expect(bridgeNarrowNotches(c, 10.2, 10.2)).toBe(c);
  });

  it('různý přídavek v X a Z: hrot na elipsách kolem obou okrajů', () => {
    const c = groove(37.096, 32.517);
    const path = trimAndRemoveLoops(buildRawOffsets(c, 10, 0.5, 0.3, 0).rawOffsets);
    const pts = samples(path);
    expect(Math.min(...pts.map((p) => p.x))).toBeGreaterThan(17);
    expect(Math.max(...pts.map((p) => p.x))).toBeLessThan(18.71);
    // v měřítku (x/10,5, z/10,3) žádný bod blíž než 1 k okraji drážky
    for (const p of pts) for (const q of [{ x: 8.203, z: 37.096 }, { x: 7.787, z: 32.517 }]) {
      expect(Math.hypot((p.x - q.x) / 10.5, (p.z - q.z) / 10.3)).toBeGreaterThan(1 - 1e-3);
    }
  });
});
