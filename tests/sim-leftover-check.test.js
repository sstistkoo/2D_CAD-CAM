// Kontrola programu ze stroje proti výkresu: zbytek materiálu mimo hotový díl
// (cam/sim/leftoverCheck.js).
import { describe, it, expect } from 'vitest';
import { leftoverRegions } from '../js/calculators/cam/sim/leftoverCheck.js';

const line = (a, b) => ({ type: 'line', p1: { x: a[0], z: a[1] }, p2: { x: b[0], z: b[1] } });
// Hotový díl: válec r20 od Z0 do Z-30
const CONTOUR = [line([0, 0], [20, 0]), line([20, 0], [20, -30]), line([20, -30], [0, -30])];
const BASE = [{ x: 0, z: 2 }, { x: 25, z: 2 }, { x: 25, z: -35 }, { x: 0, z: -35 }];
const pts = (a) => a.map(([x, z]) => ({ x, z }));

describe('zbytek materiálu mimo hotový díl', () => {
  it('nedojetý úsek se najde (tloušťka ~1,9 mm); materiál pod spodkem výkresu se nepočítá', () => {
    // Program obrobil na r20 jen Z0…Z-10, dál zůstalo r22; pod Z-30 polotovar (upnutí)
    const left = pts([[0, 0], [20, 0], [20, -10], [22, -10], [22, -30], [25, -30], [25, -35], [0, -35]]);
    const r = leftoverRegions(CONTOUR, [left], BASE);
    expect(r.loops.length).toBe(1);
    expect(r.area).toBeGreaterThan(35);
    expect(r.area).toBeLessThan(40);
    expect(r.thick).toBe(1);                               // dolní odhad: přes 1 mm (skutečně 1,9)
    const zs = r.loops[0].map((p) => p.z);
    expect(Math.min(...zs)).toBeGreaterThanOrEqual(-30 - 1e-6);
  });

  it('obrobeno na díl (jen stopa pod tolerancí) → nic; nic neubráno → výkres k programu nepatří', () => {
    const done = pts([[0, 0], [20.05, 0], [20.05, -30], [25, -30], [25, -35], [0, -35]]);
    expect(leftoverRegions(CONTOUR, [done], BASE).loops).toEqual([]);
    expect(leftoverRegions(CONTOUR, [BASE], BASE)).toEqual({ mismatch: true });
  });
});
