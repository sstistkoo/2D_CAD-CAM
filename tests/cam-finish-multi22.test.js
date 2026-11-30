// Pravidlo 22 — dokončení na víc drah (30. 11. 2026): kde by dokončení vzalo
// víc než 2× přídavek, jede napřed po kontuře posunuté od dílu a pak na hotovo.
import { describe, it, expect } from 'vitest';
import { offsetFinSeg, planMulti22 } from '../js/calculators/cam/ops/finishMulti22.js';
import { makeFinCap22 } from '../js/calculators/cam/ops/finishCap22.js';
import { StockModel, polyArea, polyIntersect, toolSweep } from '../js/geom/geomCore.js';

const R = 1;
const circle = Array.from({ length: 48 }, (_, k) => ({ x: R * Math.cos(2 * Math.PI * k / 48), z: R * Math.sin(2 * Math.PI * k / 48) }));
// Díl: válec X ≤ 20 mezi Z 0 a 100 (střed nosu jede po X 21).
const part = [{ x: -1, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 100 }, { x: -1, z: 100 }];
const line = (x1, z1, x2, z2) => ({ type: 'line', p1: { x: x1, z: z1 }, p2: { x: x2, z: z2 } });
const samples = (s) => {
  const n = Math.max(2, Math.ceil(Math.hypot(s.p2.x - s.p1.x, s.p2.z - s.p1.z) / 0.5));
  return Array.from({ length: n + 1 }, (_, k) => ({ x: s.p1.x + (s.p2.x - s.p1.x) * k / n, z: s.p1.z + (s.p2.z - s.p1.z) * k / n }));
};
const partHit = (pts) => Math.abs(polyArea(polyIntersect([part], toolSweep(circle, pts)))) > 0.02;
const okPts = (pts) => pts.every(p => p.x > 1);

describe('offsetFinSeg', () => {
  it('úsečku posune OD dílu', () => {
    const s = offsetFinSeg(line(21, 80, 21, 20), 0.5, R, part);
    expect(s.p1.x).toBeCloseTo(21.5, 6);
    expect(s.p2.x).toBeCloseTo(21.5, 6);
  });
  it('oblouk posune soustředně (díl uvnitř → větší poloměr)', () => {
    const arc = { type: 'arc', cx: 0, cz: 50, r: 21, startAngle: Math.PI / 2 - 0.2, endAngle: Math.PI / 2 + 0.2, dir: 'G3' };   // G3 = úhel roste
    const s = offsetFinSeg(arc, 0.5, R, part);
    expect(s.r).toBeCloseTo(21.5, 6);
  });
});

describe('planMulti22', () => {
  // Po hrubování: přídavek 0,2 (X 20,2) a mezi Z 30–70 navíc do X 21 (1 mm nad dílem).
  const stockLoops = () => [[
    { x: -1, z: -10 }, { x: 20.2, z: -10 }, { x: 20.2, z: 30 }, { x: 21, z: 30 },
    { x: 21, z: 70 }, { x: 20.2, z: 70 }, { x: 20.2, z: 110 }, { x: -1, z: 110 },
  ]];
  const cap = Math.max(2 * 0.2, 0.5) + 0.2;   // 0,7
  it('zbytek 1 mm vezme dráha navíc a pak úsek na hotovo — každá ≤ strop', () => {
    const cap22 = makeFinCap22({ rapidStock: new StockModel(stockLoops()), rapidFoot: circle, partLoop: part, cap });
    const seg = line(21, 80, 21, 20);
    expect(cap22.over(samples(seg))).toBe(true);
    const plan = planMulti22({ seg, samples, cap22, step: cap - 0.2, tipR: R, partLoop: part, okPts, partHit });
    expect(plan).not.toBeNull();
    expect(plan.groups.length).toBeGreaterThanOrEqual(2);
    // Dráha navíc začíná tečným vjezdem ve vzduchu (nad Z 70).
    const first = plan.groups[0];
    expect(first[0].multiLead).toBe(true);
    expect(first[0].p1.z).toBeGreaterThan(70);
    // Poslední skupina je úsek na hotovo.
    const last = plan.groups[plan.groups.length - 1];
    expect(last[last.length - 1].p1.x).toBeCloseTo(21, 6);
  });
  it('když to nejde (zbytek moc tlustý), vrátí null a model nechá beze změny', () => {
    const thick = [[
      { x: -1, z: -10 }, { x: 20.2, z: -10 }, { x: 20.2, z: 30 }, { x: 30, z: 30 },
      { x: 30, z: 70 }, { x: 20.2, z: 70 }, { x: 20.2, z: 110 }, { x: -1, z: 110 },
    ]];
    const cap22 = makeFinCap22({ rapidStock: new StockModel(thick), rapidFoot: circle, partLoop: part, cap });
    const before = JSON.stringify(cap22.save());
    const plan = planMulti22({ seg: line(21, 80, 21, 20), samples, cap22, step: cap - 0.2, tipR: R, partLoop: part, okPts, partHit });
    expect(plan).toBeNull();
    expect(JSON.stringify(cap22.save())).toBe(before);
  });
});
