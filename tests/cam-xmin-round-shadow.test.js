// Pravidlo 16 — kulatá destička u 📐 X min: pás svahu, kam nos nedosáhne
// (střed smí nejníž na X min + R), se nahlásí. Odlitek uživatele, úsek 4
// (X min 28,702), SRDCN R6: sražení 45° pod límcem zůstalo 1,76 mm nad
// přídavkem bez hlášení (průchod nožů 12. 12. 2026). ops/long/xMinNoseShadow.js.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-right-casting-xmin-round-shadow.camprog');

describe('kulatá destička u X min: stín na svahu se nahlásí', () => {
  it('varování se zónou na sražení Z −3,9…−0,3', async () => {
    const r = await runCamProgFile(FIX);
    const w = (r.errors || []).find(e => e && /📐 X min \(pravidlo 16\)/.test(e.msg));
    expect(w).toBeTruthy();
    const z = w.zones.find(q => q.zHi > -1 && q.zLo < -3);
    expect(z).toBeTruthy();
    expect(z.zLo).toBeGreaterThan(-4.5);
    expect(z.zHi).toBeLessThan(0);
  }, 300000);

  it('kontrola pravidel: zbytek na sražení označený', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    const bad = r.stdout.split('\n').filter(l => /^ {6}(Z |N\d+:)/.test(l) && !/\[/.test(l));
    expect(bad).toEqual([]);
    expect(r.stdout).toMatch(/\[varování: mez X min\]/);
  }, 300000);
});
