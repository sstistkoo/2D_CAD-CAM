// Čelně: dojezd „bez schodků“, který nic neodebere, se odstřihne (pravidlo 5,
// 30. 11. 2026). part-18 `N2380`: průchod skončil o 4,8 mm dál než předchozí,
// schod vzal už nos kulaté R8 předchozího průchodu a dojezd jel posuvem vzduchem.
import { describe, it, expect } from 'vitest';
import { trimIdleLeadOuts } from '../js/calculators/cam/ops/face/leadOutIdle.js';

const R = 8;
const circle = Array.from({ length: 48 }, (_, k) => ({ x: R * Math.cos(2 * Math.PI * k / 48), z: R * Math.sin(2 * Math.PI * k / 48) }));
const line = (x1, z1, x2, z2) => ({ type: 'line', x1, z1, x2, z2 });

describe('trimIdleLeadOuts', () => {
  it('dojezd uvnitř stopy předchozího průchodu zahodí (part-18 Z239,932)', () => {
    const prev = { type: 'face', z: 242.932, xStart: 74.5, xEnd: 53.708 };
    const p = { type: 'face', z: 239.932, xStart: 74.5, xEnd: 58.481,
      contourLeadOut: [line(58.481, 239.932, 58.481, 241.984), line(58.481, 241.984, 53.708, 242.932)] };
    const n = trimIdleLeadOuts({ passes: [prev, p], foot: circle, faceLeft: false, step: 3 });
    expect(n).toBe(1);
    expect(p.contourLeadOut).toBeUndefined();
  });

  it('dojezd, který sloupne schod, nechá celý', () => {
    // Předchozí průchod skončil o 15 mm dál od osy — schod mezi nimi stojí.
    const prev = { type: 'face', z: 245.932, xStart: 74.5, xEnd: 38.6 };
    const p = { type: 'face', z: 242.932, xStart: 74.5, xEnd: 23.5,
      contourLeadOut: [line(23.5, 242.932, 38.6, 245.932)] };
    const lo = p.contourLeadOut;
    expect(trimIdleLeadOuts({ passes: [prev, p], foot: circle, faceLeft: false, step: 3 })).toBe(0);
    expect(p.contourLeadOut).toBe(lo);
  });

  it('odstřihne jen nečinný konec, krátký přesah za rohem nechá s úsekem před ním', () => {
    const prev = { type: 'face', z: 245.932, xStart: 74.5, xEnd: 38.6 };
    const p = { type: 'face', z: 242.932, xStart: 74.5, xEnd: 23.5,
      contourLeadOut: [line(23.5, 242.932, 38.6, 245.932), line(38.6, 245.932, 38.6, 246.332)] };
    trimIdleLeadOuts({ passes: [prev, p], foot: circle, faceLeft: false, step: 3 });
    expect(p.contourLeadOut).toHaveLength(2);
  });
});
