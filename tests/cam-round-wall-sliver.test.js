// Pravidlo 6: kulatá vrstva nesjíždí kolmo do proužku u stěny.
// Odlitek uživatele, úsek 6 (kapsa) kulatou R3 v úzkém držáku (11. 12. 2026):
// rampa vrstvy X10,673 vede rovnoběžně se stěnou 45°, ale o 0,087 mm od
// jejího offsetu (kandidáti po 0,5 mm). Nájezd vrstvy X9,964 po stěně začínal
// svislým sjezdem na offset — škrtl ten proužek (0,11 mm², sloupcový model
// ho neviděl). Teď vrstva naváže rampou na konec rampy nad ní.
// ops/long/rule7Layers.js (`liSliver`).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-round-r3-wall-sliver.camprog');

describe('kulatá R3 u stěny 45°: navázání rampou místo sjezdu do proužku', () => {
  it('vrstva X9,964 začíná rampou z konce rampy X10,673', async () => {
    const r = await runCamProgFile(FIX);
    const L = String(r.gcode).split('\n');
    const i = L.findIndex(l => /G1 X9\.964 /.test(l));
    expect(i).toBeGreaterThan(2);
    expect(L[i]).toMatch(/Rampa/);
    expect(L[i - 3]).toMatch(/G0 Z166\.627/);
  }, 300000);

  it('kontrola pravidel: bez zanoření a kolizí', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P6 zanoření strměji než dovoleno: 0/);
  }, 300000);
});
