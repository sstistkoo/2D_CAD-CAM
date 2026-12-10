// Pravidlo 3: polička pod převisem se obrobí dojezdem vrstvy pod ní.
// Odlitek uživatele, doplněný úsek zleva Z 222…200 (10. 12. 2026): vrstva
// X30,77 skončila těsně před offsetem čela Z205 a stopa offsetu začínala na
// dně kapsy (X7,744). Ořez držákem ji měřil od dna a zahodil celý dojezd —
// polička X30,16 (offset 31,156) zůstala 2,8 mm nad přídavkem.
// ops/long/segUtils.js `startLeadOutAtDepth`.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-left-shelf-under-cone.camprog');

describe('polička pod převisem zleva (dojezd na hloubce vrstvy)', () => {
  it('vrstva X30,77 dojede po poličce X31,156 až ke kuželu', async () => {
    const r = await runCamProgFile(FIX);
    const L = String(r.gcode).split('\n');
    const i = L.findIndex(l => /^N\d+ G1 X31\.156 Z204\.009\b/.test(l));
    expect(i, 'výjezd na poličku').toBeGreaterThan(0);
    expect(L[i - 1]).toMatch(/G1 Z203\.999/);
    expect(L[i + 1]).toMatch(/G1 X31\.156 Z212\.97\d/);
  }, 300000);

  it('kontrola pravidel: na dně nezůstal neoznačený zbytek', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P3 tříska větší než ap: 0/);
    const rest = r.stdout.split('\n').filter(l => /^\s+Z [\d.-]+…[\d.-]+: až/.test(l));
    for (const l of rest) expect(l, l).toMatch(/\[/);
  }, 300000);
});
