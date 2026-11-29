// Fanuc soustruh neumí R- (oblouk přes 180°) → I/K (uživatel 29. 11. 2026).
import { describe, it, expect } from 'vitest';
import { convertArcWords, fanucArcIK } from '../js/calculators/cam/fanucArcIK.js';
import { fanucizeLines, convertGCodeControlSystem } from '../js/calculators/cam/controlDialect.js';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';
import { swapGCodeText } from '../js/calculators/cam/xzSwap.js';
import { checkNcProgram } from '../js/calculators/ncCheck.js';

// Kružnice se středem (0,0), r = 10 v rovině CAM (x poloměr, z): G3 = úhel
// atan2(x, z) roste. Z (x0, z10) do (x-10, z0) přes x+10 = 270° → R-10.
const LONG = ['G0 X0 Z10', 'G3 X-10 Z0 R-10. F0.2'];

describe('Fanuc: oblouk přes 180° středem I/K', () => {
  it('R- → I/K od počátku oblouku', () => {
    const out = convertArcWords(LONG, { to: 'ik' });
    expect(out[1]).toBe('G3 X-10 Z0 I0.000 K-10.000 F0.2');
  });

  it('kratší oblouk (R kladné) zůstává', () => {
    expect(convertArcWords(['G0 X0 Z10', 'G3 X10 Z0 R10. F0.2'], { to: 'ik' })[1]).toBe('G3 X10 Z0 R10. F0.2');
  });

  it('průměrový zápis: X/U průměr, I v poloměru', () => {
    const out = convertArcWords(['G0 X0 Z10', 'G3 X-20 Z0 R-10. F0.2'], { to: 'ik', dia: true });
    expect(out[1]).toBe('G3 X-20 Z0 I0.000 K-10.000 F0.2');
  });

  it('prohozené G2/G3 (flip): střed z kanonického smyslu', () => {
    const out = convertArcWords(['G0 X0 Z10', 'G2 X-10 Z0 R-10.'], { to: 'ik', unflip: true });
    expect(out[1]).toBe('G2 X-10 Z0 I0.000 K-10.000');
  });

  it('po G28 poloha neznámá → blok zůstane, ncCheck ho nahlásí', () => {
    const out = convertArcWords(['G28 U0 W0', 'G3 X-10 Z0 R-10.'], { to: 'ik' });
    expect(out[1]).toBe('G3 X-10 Z0 R-10.');
    const issues = checkNcProgram(['G28 U0 W0', 'G3 X-10. Z0 R-10. F0.2'].join('\n'), 'fanuc');
    expect(issues.some(i => i.code === 'fanuc-neg-r' || i.id === 'fanuc-neg-r' || /záporným R/.test(i.msg || i.message || ''))).toBe(true);
  });

  it('zpět na R se znaménkem (z Fanucu do Sinumeriku)', () => {
    const ik = convertArcWords(LONG, { to: 'ik' });
    expect(convertArcWords(ik, { to: 'r', rWord: 'CR=' })[1]).toBe('G3 X-10 Z0 CR=-10.000 F0.2');
  });

  it('fanucizeLines převede výstup generátoru ({text}) a doplní tečky', () => {
    const out = fanucizeLines({ controlSystem: 'fanuc', mode: 'DIAMOF' }, LONG.map(text => ({ text, simIdx: 1 })));
    expect(out[1]).toEqual({ text: 'G3 X-10. Z0 I0.000 K-10.000 F0.2', simIdx: 1 });
    expect(fanucArcIK(['G1 X5'], {})).toEqual(['G1 X5']);
  });

  it('převod Sinumerik → Fanuc přepíše CR=- na I/K', () => {
    const code = ['; --- KONTURA ---', 'N10 G0 X0 Z10', 'N20 G3 X-10 Z0 CR=-10 F0.2', 'N30 M30'].join('\n');
    const out = convertGCodeControlSystem(code, 'sinumerik', 'fanuc', { mode: 'DIAMOF', speed: 200, machineType: '' }, false, false, []);
    expect(out).toMatch(/G3 X-10\. Z0 I0\.000 K-10\.000 F0\.2/);
    expect(out).not.toMatch(/R-10/);
  });

  it('simulátor čte I/K jako střed (oblouk přes 180° jde přes x+10)', () => {
    const path = parseManualGCodeToPath(['G0 X0 Z10', 'G3 X-10 Z0 I0 K-10 F0.2'].join('\n'), { mode: 'DIAMOF' }, false);
    expect(Math.max(...path.map(p => p.x))).toBeCloseTo(10, 3);
  });

  it('karusel: I↔K se prohazuje s osami jen v bloku G2/G3', () => {
    expect(swapGCodeText('G3 X1. Z2. I3. K4.')).toBe('G2 Z1. X2. K3. I4.');
    expect(swapGCodeText('G76 X1. Z2. K4.')).toBe('G76 Z1. X2. K4.');
  });
});
