// ╔══════════════════════════════════════════════════════════════╗
// ║  setSegStart / setSegEnd: oblouk posune i p1 / p2              ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Audit CAM 28. 11. 2026: napojení offsetu na čáru zanoření
// (guideOffsetJoin.js) zkrátí oblouk přes úhel, ale `p1` zůstal z doby
// před oříznutím — v `calc.offsetPath` round-r10-recess-left ležel pod
// čarou zanoření a kontrola pravidel z něj vzorkovala kus oblouku, který
// v dráze už není (dosah kulaté o 2,6 mm hlouběji, zbytek Z72–92 zleva
// vypadal jako chybějící vrstva).
import { describe, it, expect } from 'vitest';
import { setSegStart, setSegEnd } from '../js/calculators/cam/camMath.js';

const arc = () => ({
  type: 'arc', cx: 0, cz: 0, r: 10, dir: 'G3',
  startAngle: 0, endAngle: Math.PI / 2,
  p1: { x: 0, z: 10 }, p2: { x: 10, z: 0 },
});

describe('setSegStart / setSegEnd u oblouku', () => {
  it('začátek: úhel i p1 na novém bodě', () => {
    const s = arc();
    const a = Math.PI / 4;
    setSegStart(s, { x: Math.sin(a) * 10, z: Math.cos(a) * 10 });
    expect(s.startAngle).toBeCloseTo(a, 9);
    expect(s.p1.x).toBeCloseTo(Math.sin(a) * 10, 9);
    expect(s.p1.z).toBeCloseTo(Math.cos(a) * 10, 9);
    expect(s.p2).toEqual({ x: 10, z: 0 });
  });

  it('konec: úhel i p2; bod mimo kružnici se promítne na ni', () => {
    const s = arc();
    setSegEnd(s, { x: 3, z: 3 });           // směr 45°, mimo kružnici
    expect(s.endAngle).toBeCloseTo(Math.PI / 4, 9);
    expect(Math.hypot(s.p2.x, s.p2.z)).toBeCloseTo(10, 9);
  });

  it('oblouk bez p1/p2 je nezíská', () => {
    const s = { type: 'arc', cx: 0, cz: 0, r: 10, startAngle: 0, endAngle: 1 };
    setSegStart(s, { x: 1, z: 1 });
    expect('p1' in s).toBe(false);
  });
});
