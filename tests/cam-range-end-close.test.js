// Uzavírací vrstva kapsy u konce rozsahu (ops/long/rangeEndClose.js) a utnutí
// dojezdu na X max (ops/long/leadOutHead.js) — jednotkově, bez pipeline.
import { describe, it, expect } from 'vitest';
import { closePocketsAtRangeEnd } from '../js/calculators/cam/ops/long/rangeEndClose.js';
import { capLeadOutRise } from '../js/calculators/cam/ops/long/leadOutHead.js';

// Hranice = čára zanoření 62,5° (ΔX/ΔZ = tan 62,5°) jako na odlitku, úsek 2.
const TAN = Math.tan(62.5 * Math.PI / 180);
const ZLO = 114.393;
const lineAt = (z) => 32.67 + (z - ZLO) * TAN;
const pocket = () => [{ type: 'long', x: 33.23, zStart: ZLO + (33.23 - 32.67) / TAN, zEnd: ZLO, blocked: false }];

describe('closePocketsAtRangeEnd', () => {
  it('za poslední vrstvu kapsy vloží uzavírací vrstvu nad hranicí s rampou po ní', () => {
    const passes = pocket();
    expect(closePocketsAtRangeEnd(passes, { zLo: ZLO, offsetXAt: lineAt, step: 4, plungeTan: TAN })).toBe(1);
    const c = passes[1];
    expect(c.zEnd).toBe(ZLO);
    expect(c.x).toBeCloseTo(lineAt(c.zStart), 6);
    expect(c.ramp).toEqual({ x0: 33.23, z0: passes[0].zStart });
  });

  it('hlubší vrstva už u konce rozsahu je → nic', () => {
    const passes = [...pocket(), { type: 'long', x: 32.8, zStart: ZLO + 0.07, zEnd: ZLO }];
    expect(closePocketsAtRangeEnd(passes, { zLo: ZLO, offsetXAt: lineAt, step: 4, plungeTan: TAN })).toBe(0);
  });

  it('rampa strmější než úhel zanoření → nic', () => {
    expect(closePocketsAtRangeEnd(pocket(), { zLo: ZLO, offsetXAt: lineAt, step: 4, plungeTan: TAN * 0.9 })).toBe(0);
  });

  it('hranice vypouklá nad přímku rampy → nic (rampa by ukrojila tvar)', () => {
    const p = pocket(), zS = p[0].zStart;
    const bulge = (z) => lineAt(z) + (z > ZLO + 0.07 && z < zS ? 0.2 * Math.sin(Math.PI * (z - ZLO) / (zS - ZLO)) : 0);
    expect(closePocketsAtRangeEnd(p, { zLo: ZLO, offsetXAt: bulge, step: 4, plungeTan: TAN })).toBe(0);
  });
});

describe('capLeadOutRise: oblouk přes ±π', () => {
  it('G3 z úhlu 2,8 na −3,0 (přes π) se strop nepřekročí', () => {
    // Střed (0, 0), r 10: x = 10·sin a; po kratší cestě přes π je x ≤ 3,35.
    const r = 10, a0 = 2.8, a1 = -3.0;
    const lo = [{ type: 'arc', dir: 'G3', cx: 0, cz: 0, r, startAngle: a0, endAngle: a1,
      x1: r * Math.sin(a0), z1: r * Math.cos(a0), x2: r * Math.sin(a1), z2: r * Math.cos(a1) }];
    expect(capLeadOutRise(lo, 4)).toBe(false);
    expect(lo).toHaveLength(1);
  });
});
