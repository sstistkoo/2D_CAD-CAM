// „🎯 Auto-rozměr“ z dráhy programu (cam/sim/stockFromPath.js) – program ze stroje
// bez nakresleného dílu nebo s obrysem, který k němu nepatří.
import { describe, it, expect } from 'vitest';
import { toolpathExtent, contourFitsPath, stockFromExtent } from '../js/calculators/cam/sim/stockFromPath.js';
import { boreStockArgs } from '../js/calculators/cam/sim/stockBore.js';
import { MaterialRemoval } from '../js/calculators/cam/materialRemoval.js';
import { polyArea } from '../js/geom/geomCore.js';

const P = { mode: 'RADIUS', safeX: 500, safeZ: 300, controlSystem: 'sinumerik' };

describe('polotovar z dráhy programu', () => {
  it('obalí pracovní pohyby (i oblouky a G91); rychloposuvy a polohování G1 F100 (mm/ot) ne', () => {
    const code = ['G0 X500 Z300', 'G0 X400 Z180', 'G1 X400 Z154 F0.5', 'X308', 'G91 G0 Z2', 'G90 X400',
      'G1 X390 Z151', 'G91 G2 X2 Z-17 CR=95', 'G90 G1 F100 Z280', 'X600', 'M30'].join('\n');
    const e = toolpathExtent(code, P);
    expect(e).toEqual({ maxR: 400, minZ: 134, maxZ: 180, boreR: 0 });
    expect(stockFromExtent(e)).toEqual({ stockDiameter: 802, stockLength: 0, stockFace: 180, stockBore: 0 });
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
    expect(stockFromExtent(e)).toEqual({ stockDiameter: 47, stockLength: 41, stockFace: 2, stockBore: 0 });
  });

  // Vyvrtávání: po třísce odskok k ose (vnitřní nůž) → otvor o 1 mm menší než 1. tříska
  const BORE = ['G0 X40 Z2', 'G1 Z-30 F0.2', 'G0 X38', 'G0 Z2', 'G0 X44', 'G1 Z-30', 'G0 X42', 'G0 Z2',
    'G0 X82 Z2', 'G1 Z-30 F0.3', 'G0 X84', 'G0 Z5'];
  const D = { ...P, mode: 'DIAMON', safeX: 100, safeZ: 10 };

  it('vnitřní nůž (odskok k ose) → otvor; jen vnějšek nebo řez u osy → plný', () => {
    expect(stockFromExtent(toolpathExtent(BORE.join('\n'), D))).toEqual({ stockDiameter: 84, stockLength: 30, stockFace: 2, stockBore: 38 });
    expect(toolpathExtent(BORE.slice(8).join('\n'), D).boreR).toBe(0);                        // jen vnější soustružení
    expect(toolpathExtent(['G0 X0 Z2', 'G1 Z-20 F0.1', 'G0 Z2', ...BORE].join('\n'), D).boreR).toBe(0);   // předvrtání v ose
  });

  it('válec s otvorem pro simulaci: úběr začíná s mezikružím, bez otvoru nic', () => {
    const prms = { mode: 'DIAMON', stockMode: 'cylinder', stockDiameter: 84, stockLength: 30, stockFace: 2, stockBore: 38 };
    const m = new MaterialRemoval(...boreStockArgs(prms));
    expect(Math.abs(polyArea(m.model.loops))).toBeCloseTo((42 - 19) * 32, 3);
    expect(boreStockArgs({ ...prms, stockBore: 0 })).toBeNull();
    expect(boreStockArgs({ ...prms, stockMode: 'casting' })).toBeNull();
  });
});
