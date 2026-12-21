// Kontrola pravidel CAM nad projektem rozděleným na úseky (opParts):
// položka `soubor.camprog#usekN` měří N-tý úsek s jeho parametry, mezemi
// a polotovarem; zbytek pod zapnutým X min („do Ø…") je volba uživatele.
// Díl: skutečný odlitek uživatele (9. 12. 2026), soustruh, PSBNR, 5 úseků.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partCount, partProg, floorInXRange } from '../scripts/lib/camRuleParts.mjs';
import * as rangeX from '../js/calculators/cam/rangeX.js';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-parts', 'lathe-casting-5-sections.camprog');

describe('kontrola pravidel po úsecích', () => {
  const prog = JSON.parse(readFileSync(FIX, 'utf8'));

  it('úsek nese vlastní parametry, meze a polotovar', () => {
    expect(partCount(prog)).toBe(5);
    const p3 = partProg(prog, 3);
    expect(p3.opParts).toBeUndefined();
    expect(p3.xLimits.rangeXMin).toBeCloseTo(28.702, 3);
    expect(p3.zLimits.rangeStart).toBeCloseTo(107.236, 3);
    expect(p3.stockPoints).toBe(prog.opParts[2].stockPoints);
    expect(p3.contourPoints).toBe(prog.contourPoints);
    expect(partProg(prog, 0)).toBeNull();
    expect(partProg(prog, 6)).toBeNull();
  });

  it('zbytek pod X min je mimo rozsah, převis nad ním se zúží', () => {
    const xl = { rangeXMin: 10, minActive: true };
    const flat = () => ({ top: 9.5, pt: 2 });
    expect(floorInXRange(rangeX, xl, { z0: 0, z1: 5 }, flat)).toBe('outside');
    const bump = (z) => ({ top: z >= 3 && z <= 4 ? 13 : 9.5, pt: 2 });
    expect(floorInXRange(rangeX, xl, { z0: 0, z1: 5 }, bump)).toEqual({ z0: 3, z1: 4, max: 3 });
    expect(floorInXRange(rangeX, { rangeXMin: 10, minActive: false }, { z0: 0, z1: 5 }, flat)).toBeNull();
    // Nad X max se neobrábí (pravidlo 12): přídavková čára nad mezí = mimo.
    expect(floorInXRange(rangeX, { rangeXMax: 5, maxActive: true }, { z0: 0, z1: 5 }, () => ({ top: 9, pt: 6 }))).toBe('outside');
  });

  it('dva oddělené kusy nad X min se vrátí jako `parts` (každý zvlášť k varování)', () => {
    const xl = { rangeXMin: 10, minActive: true };
    const two = (z) => ({ top: (z >= 1 && z <= 2) || (z >= 8 && z <= 9) ? 12 : 9.5, pt: 2 });
    expect(floorInXRange(rangeX, xl, { z0: 0, z1: 10 }, two)).toEqual({
      z0: 1, z1: 9, max: 2, parts: [{ z0: 1, z1: 2, max: 2 }, { z0: 8, z1: 9, max: 2 }],
    });
  });

  it('úsek „do Ø57,4" — zbytek pod X min je označený jako volba uživatele', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX + '#usek4'],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/lathe-casting-5-sections\.camprog#usek4/);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/mimo 📐 rozsah X/);
  }, 300000);
});
