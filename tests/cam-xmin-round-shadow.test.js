// Pravidlo 16 — kulatá destička u 📐 X min: pás svahu, kam nos nedosáhne
// (střed smí nejníž na X min + R), se nahlásí. Odlitek uživatele, úsek 4
// (X min 28,702), SRDCN R6: sražení 45° pod límcem zůstalo 1,76 mm nad
// přídavkem bez hlášení (průchod nožů 12. 12. 2026). ops/long/xMinNoseShadow.js.
//
// Úsek 5 (pod X max 28,702) kulatou SRDCN R6: čára zanoření na konci úseku
// (45°, Z 0 → −9,19) má hrubovací offset uříznutý na čele dílu Z−6,2. Kontrola
// pravidel brala za hranici svislý pád offsetu na čele, a čelo polotovaru pod
// čarou (pravidlo 1: druhá strana) hlásila jako chybějící vrstvu.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-right-casting-xmin-round-shadow.camprog');
const FIX_END = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-right-casting-end-guide-round.camprog');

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

  it('konec úseku pod čarou zanoření (offset uříznutý na čele) je pod hranicí hrubování', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX_END],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    const end = r.stdout.split('\n').find(l => /^ {6}Z -8\.0…-0\.3/.test(l));
    // Od 13. 12. 2026 vrstva pod límcem nad X max nevyjde (ops/long/xMaxEntry.js)
    // a zbytek vysvětluje upozornění „za X max“ — obojí je označený zbytek.
    expect(end).toMatch(/\[(pod hranicí hrubování|varování: za X max)\]/);
  }, 300000);
});
