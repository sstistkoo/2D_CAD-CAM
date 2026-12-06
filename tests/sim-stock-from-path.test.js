// „🎯 Auto-rozměr“ z dráhy programu (cam/sim/stockFromPath.js) – program ze stroje
// bez nakresleného dílu nebo s obrysem, který k němu nepatří.
import { describe, it, expect } from 'vitest';
import { toolpathExtent, contourFitsPath, stockFromExtent } from '../js/calculators/cam/sim/stockFromPath.js';

const P = { mode: 'RADIUS', safeX: 500, safeZ: 300, controlSystem: 'sinumerik' };

describe('polotovar z dráhy programu', () => {
  it('obalí pracovní pohyby (i oblouky a G91); rychloposuvy a polohování G1 F100 (mm/ot) ne', () => {
    const code = ['G0 X500 Z300', 'G0 X400 Z180', 'G1 X400 Z154 F0.5', 'X308', 'G91 G0 Z2', 'G90 X400',
      'G1 X390 Z151', 'G91 G2 X2 Z-17 CR=95', 'G90 G1 F100 Z280', 'X600', 'M30'].join('\n');
    const e = toolpathExtent(code, P);
    expect(e).toEqual({ maxR: 400, minZ: 134, maxZ: 180 });
    expect(stockFromExtent(e)).toEqual({ stockDiameter: 802, stockLength: 0, stockFace: 180 });
  });

  it('program bez řezu nic nedá; obrys nepatří k programu, když je dráha 1,5× dál nebo mimo Z', () => {
    expect(toolpathExtent('G0 X100 Z5\nG0 X200\nM30', P)).toBeNull();
    expect(toolpathExtent('', P)).toBeNull();
    const stock = { maxR: 45, minZ: -65, maxZ: 2 };
    expect(contourFitsPath(stock, { maxR: 44, minZ: -60, maxZ: 1 })).toBe(true);
    expect(contourFitsPath(stock, { maxR: 400, minZ: -60, maxZ: 1 })).toBe(false);
    expect(contourFitsPath(stock, { maxR: 40, minZ: 100, maxZ: 160 })).toBe(false);
  });

  it('podélná dráha pod Z0 dá délku polotovaru', () => {
    const e = toolpathExtent('G0 X42 Z2\nG1 Z-40.3 F0.2\nX45\nM30', { ...P, mode: 'DIAMON', safeX: 100, safeZ: 10 });
    expect(stockFromExtent(e)).toEqual({ stockDiameter: 47, stockLength: 41, stockFace: 2 });
  });
});
