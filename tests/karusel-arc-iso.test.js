// Karusel: G2/G3 podle normy (uživatel 29. 11. 2026). V rovině Z–X (Z vodorovně,
// X svisle) je G3 proti směru hodin; výkres karuselu (X vodorovně, Z svisle) je
// vůči ní zrcadlo → oblouk proti směru hodin ve výkresu karuselu = G2.
import { describe, it, expect, beforeEach } from 'vitest';
import { state } from '../js/state.js';
import { cadArcSwap, cadArcCode } from '../js/arcSense.js';
import { arcCode } from '../js/calculators/corner.js';
import { vkArcInWorld } from '../js/calculators/vkContour.js';

const set = (machineType, flipX = false, flipZ = false) => Object.assign(state, { machineType, flipX, flipZ, xDisplayMode: 'radius' });

describe('G2/G3 na karuselu podle normy', () => {
  beforeEach(() => set('soustruh'));

  it('soustruh beze změny: proti směru hodin ve výkresu = G3', () => {
    expect(cadArcSwap()).toBe(false);
    expect(cadArcCode(true, true)).toBe('G03');
  });

  it('karusel: proti směru hodin ve výkresu = G2; zrcadlení jedné osy to vrátí', () => {
    set('karusel');
    expect(cadArcCode(true)).toBe('G2');
    set('karusel', true, false);
    expect(cadArcCode(true)).toBe('G3');
    set('karusel', true, true);
    expect(cadArcCode(true)).toBe('G2');
  });

  it('kalkulačka rohu: proti směru hodin v rovině Z–X = G03 na obou strojích', () => {
    expect(arcCode(true)).toBe('G03');
    set('karusel');
    expect(arcCode(true)).toBe('G03');
  });

  it('VK na karuselu: G2 z X400 Z300 do X600 Z400 (R100) jde nejdřív ven, pak nahoru', () => {
    set('karusel');
    // VK body: x = X (poloměr v režimu poloměr), z = Z; výkres karuselu: wx = X, wy = Z
    const a = vkArcInWorld({ x: 200, z: 300 }, { x: 300, z: 400 }, 100, 'G2');
    expect(a.cx).toBeCloseTo(200, 6);    // střed vlevo nahoře → oblouk vyboulený dolů a ven
    expect(a.cy).toBeCloseTo(400, 6);
    const b = vkArcInWorld({ x: 200, z: 300 }, { x: 300, z: 400 }, 100, 'G3');
    expect(b.cx).toBeCloseTo(300, 6);    // G3: nejdřív nahoru, pak ven
    expect(b.cy).toBeCloseTo(300, 6);
  });
});
