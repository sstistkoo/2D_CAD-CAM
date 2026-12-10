// Pravidla 6 + 11: kotva rampy nesmí ležet v polotovaru ZA hranicí rozsahu.
// Odlitek uživatele 9. 12. 2026, doplněný úsek zleva přes převis Z 95…118
// (po úsecích 1–5): smyčka polotovaru ořezaná rozsahem 📐 skončila na Z 94,
// takže `stockEntryRamp` vzal konec smyčky za povrch — `G0 Z93.995 /
// G1 X15.266` byl kolmý sjezd 0,6 mm do materiálu (polotovar tam X15,88)
// a teprve pak rampa 15°. ops/long/entryRamp.js (10. 12. 2026).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-left-ramp-beyond-range.camprog');

describe('rampa na hranici rozsahu zleva nezačíná v polotovaru za hranicí', () => {
  it('žádná rampa nezačíná před začátkem rozsahu (Z < 95)', async () => {
    const r = await runCamProgFile(FIX);
    const ramps = r.calc.passes.filter(q => q && q.type === 'long' && q.ramp);
    for (const q of ramps) expect(Math.abs(q.ramp.z0), 'X' + q.x).toBeGreaterThanOrEqual(95 - 1e-6);
  }, 300000);

  it('kontrola pravidel: bez kolmého zanoření, bez kolize, tříska do ap', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P6 zanoření strměji než dovoleno: 0/);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P3 tříska větší než ap: 0/);
  }, 300000);
});
