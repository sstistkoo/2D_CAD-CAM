// Simulace a import kontury: zápis bez mezer (Fanuc `G1X40Z0F.2`) se čte stejně
// jako s mezerami. Dřív `\bG1\b` pohyb nepoznal – celý program jel rychloposuvem
// a oblouky zmizely (kontrola 30. 11. 2026).
import { it, expect } from 'vitest';
import { parseManualGCodeToPath, parseContourGCode } from '../js/calculators/cam/gcodeParser.js';

const prms = { safeX: 100, safeZ: 5, mode: 'DIAMON' };

it('simulace: G0X50Z2 / G1X40Z0F.2 / G2X50Z-5R5 = totéž co s mezerami', () => {
  const spaced = parseManualGCodeToPath('G0 X50 Z2\nG1 X40 Z0 F0.2\nG2 X50 Z-5 R5', prms, false);
  const compact = parseManualGCodeToPath('G0X50Z2\nG1X40Z0F.2\nG2X50Z-5R5', prms, false);
  expect(compact).toEqual(spaced);
  expect(compact.some(p => p.type === 'G2')).toBe(true);
});

it('import kontury: G2X50Z-15R5 je oblouk, ne úsečka', () => {
  const strip = (a) => a.map(({ id, ...r }) => r);
  expect(strip(parseContourGCode('G0X20Z0\nG1X40Z-10\nG2X50Z-15R5')))
    .toEqual(strip(parseContourGCode('G0 X20 Z0\nG1 X40 Z-10\nG2 X50 Z-15 R5')));
});
