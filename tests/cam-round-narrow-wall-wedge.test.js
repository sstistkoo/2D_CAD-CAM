// Pravidla 3 a 7: kulatá destička u stěny na konci rozsahu.
// Odlitek uživatele, úsek zprava Z 165…138 kulatou R5 v úzkém držáku
// (11. 12. 2026): střed nosu končí na posunutém konci rozsahu (zLoCut 143),
// bok nosu ale sahá až k Z138. Vrstvy dostávaly polotovar oříznutý na
// zLoCut, klín Z138…143 neviděly — tříska 8–10 mm a klín 25 mm u stěny.
// ops/roughLong.js (r7Loop do genRule7Layers).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-round-narrow-wall-wedge.camprog');

describe('kulatá R5 u stěny na konci rozsahu: klín za posunutým koncem', () => {
  it('kontrola pravidel: žádná tříska nad ap, zbytky jen označené', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P3 tříska větší než ap: 0/);
    const rest = r.stdout.split('\n').filter(l => /^\s+Z [\d.-]+…[\d.-]+: až/.test(l));
    for (const l of rest) expect(l, l).toMatch(/\[/);
  }, 300000);
});
