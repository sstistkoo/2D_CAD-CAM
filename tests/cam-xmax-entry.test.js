// Nájezd přes zbytek polotovaru nad 📐 X max (js/calculators/cam/ops/long/xMaxEntry.js).
import { describe, it, expect } from 'vitest';
import { dropEntriesOverXMax, entryCutOverXMax } from '../js/calculators/cam/ops/long/xMaxEntry.js';

const L = (x1, z1, x2, z2) => ({ type: 'line', p1: { x: x1, z: z1 }, p2: { x: x2, z: z2 } });
// Odlitek, úsek 5: límec X30,82 v Z9,5…0 nad X max 28,702, pak svah k čelu Z−8,2.
const collar = [L(30.82, 9.46, 30.82, 0), L(30.82, 0, 28.6, -8.2), L(28.6, -8.2, 0, -8.2)];
const skin = [L(28.8, 79, 28.8, 15)];
const range = { xHi: 28.702 };
const passes = () => [
  { type: 'long', x: 27.566, zStart: -2.7, zEnd: -9.2, ramp: { x0: 31.7, z0: -0.5 } },
  { type: 'long', x: 23.566, zStart: -4.8, zEnd: -9.2, ramp: { x0: 27.566, z0: -2.7 } },   // navazuje rampou
  { type: 'long', x: 27.566, zStart: 50, zEnd: 20 },
];

describe('nájezd přes zbytek nad X max', () => {
  it('vrstva pod límcem i navazující se nevydají, upozornění nabídne zvednutí X max', () => {
    const p = passes(), err = [];
    expect(dropEntriesOverXMax(p, { machiningRangeX: range, stockPathSegments: collar, foundErrors: err })).toBe(2);
    expect(p.map(q => q.zStart)).toEqual([50]);
    expect(err.length).toBe(1);
    // Vršek zbytku tam, kde nájezd řeže (svah límce pod rampou), ne celý límec.
    expect(err[0].raiseXMax).toBeGreaterThan(30.3);
    expect(err[0].raiseXMax).toBeLessThanOrEqual(30.82);
    expect(err[0].msg).toMatch(/^📐 X max \(pravidlo 12\)/);
    expect(err[0].msg).toContain(`Zvednout X max na ${err[0].raiseXMax.toFixed(2)}?`);
    expect(err[0].zones.length).toBe(2);
  });
  it('kůže do 0,2 mm nad X max nevadí', () => {
    const p = [{ type: 'long', x: 27.566, zStart: 49.5, zEnd: 20, ramp: { x0: 29.777, z0: 75 } }];
    expect(entryCutOverXMax(p[0], skin, 28.702)).toBeNull();
    expect(dropEntriesOverXMax(p, { machiningRangeX: range, stockPathSegments: skin })).toBe(0);
  });
  it('kulatá: bok nosu v límci se počítá, i když spodek je pod X max', () => {
    const p = { type: 'long', x: 26.82, zStart: -8.71, zEnd: -8.71, ramp: { x0: 30.82, z0: -4.71 } };
    expect(entryCutOverXMax(p, collar, 28.702, 3)).not.toBeNull();
  });
  it('bez X max nic', () => {
    const p = passes();
    expect(dropEntriesOverXMax(p, { machiningRangeX: { xHi: Infinity }, stockPathSegments: collar })).toBe(0);
    expect(p.length).toBe(3);
  });
});
