// Vrstvu na dně zastíní další vrstva i v místě rampy, když rampa dna je přesně
// začátek rampy další vrstvy (audit 29. 11. 2026, projekt_2026-10-08 N2020:
// tenká vrstva 3,15 mm mezi X22,409 a X18,409 přes prohlubeň dna).
import { describe, it, expect } from 'vitest';
import { floorShadowedByLayer } from '../js/calculators/cam/ops/long/rule7FloorJoin.js';

// Hodnoty z dílu: dno X19,263 Z173,708–148,494, další vrstva X18,409 + dojezd po dně X19,243.
const floor = () => [{
  type: 'long', x: 19.263, zStart: 173.708, zEnd: 148.494,
  ramp: { x0: 22.409, z0: 176.853 },
  contourLeadOut: [{ x1: 19.263, z1: 148.494, x2: 22.409, z2: 148.415 }],
}];
const next = (ramp = { x0: 22.409, z0: 176.853 }) => [{
  type: 'long', x: 18.409, zStart: 172.853, zEnd: 169.118, ramp,
  contourLeadOut: [
    { x1: 18.408, z1: 169.128, x2: 19.243, z2: 168.293 },
    { x1: 19.243, z1: 168.293, x2: 19.243, z2: 148.494 },
    { x1: 19.243, z1: 148.494, x2: 22.409, z2: 148.415 },
  ],
}];

describe('floorShadowedByLayer × rampa', () => {
  it('rampa dna = začátek rampy další vrstvy → dno vypadne', () => {
    expect(floorShadowedByLayer(floor(), next())).toBe(true);
  });
  it('rampa další vrstvy odjinud → dno zůstane (nájezdy se můžou přestavět)', () => {
    expect(floorShadowedByLayer(floor(), next({ x0: 22.409, z0: 178 }))).toBe(false);
    expect(floorShadowedByLayer(floor(), next(null))).toBe(false);
  });
  it('další vrstva nejede po celém dně → dno zůstane', () => {
    const n = next();
    n[0].contourLeadOut = n[0].contourLeadOut.slice(0, 1);
    expect(floorShadowedByLayer(floor(), n)).toBe(false);
  });
});
