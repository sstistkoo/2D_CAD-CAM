// Pravidlo 11: první kotva rampy u hranice rozsahu — svislý sjezd na ni nesmí
// destičkou škrtnout materiál za hranicí. Odlitek uživatele, doplněný úsek
// zleva Z 55…30 na boku vydutého oblouku R24,5 (10. 12. 2026): kotva na Z30
// brala výšku povrchu jen v jednom Z, polotovar za hranicí stoupá —
// `G1 X22.690` škrtl bokem PSBNR 1,6 mm² a držákem 1,4 mm². Kotva se teď
// posune dovnitř rozsahu, kde je destička celá mimo (ops/long/boundaryAnchor.js).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-left-boundary-anchor-slope.camprog');

describe('první kotva rampy u hranice rozsahu na svahu (zleva)', () => {
  it('žádná rampa nezačíná přímo na hranici Z30', async () => {
    const r = await runCamProgFile(FIX);
    const ramps = r.calc.passes.filter(q => q && q.type === 'long' && q.ramp);
    expect(ramps.length).toBeGreaterThan(0);
    for (const q of ramps) expect(Math.abs(q.ramp.z0), 'X' + q.x).toBeGreaterThan(30.5);
  }, 300000);

  it('kontrola pravidel: bez kolize a bez zanoření bokem', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P6 zanoření strměji než dovoleno: 0/);
    expect(r.stdout).toMatch(/P3 tříska větší než ap: 0/);
  }, 300000);
});
