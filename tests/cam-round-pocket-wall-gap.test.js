// Pravidlo 3, kulatá destička (rule7Layers.js): materiál za vzduchovou mezerou.
// Odlitek uživatele 9. 12. 2026, kapsa Z 140…207 po úsecích 1–2, kulatá R5
// v úzké liště SRDPN zprava. Vrstva X20,689 končila podle sloupce pod
// středem nosu u Z160,46 a roh stěny kapsy (Z 148,8 → 145, za mezerou, jen
// bokem nosu) nechala; vrstva X16,689 ho pak vzala dvojitou třískou 8 mm.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-round-r5-pocket-wall-gap.camprog');

describe('kulatá R5: vrstva dojede k materiálu za mezerou', () => {
  it('vrstva X20,689 dojede ke konci rozsahu Z145', async () => {
    const r = await runCamProgFile(FIX);
    const p = r.calc.passes.find(q => q.type === 'long' && Math.abs(q.x - 20.689) < 0.01);
    expect(p).toBeTruthy();
    expect(Math.min(p.zStart, p.zEnd)).toBeLessThan(146);
  }, 300000);

  it('kontrola pravidel: tříska nikde víc než ap, bez posuvu vzduchem', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P3 tříska větší než ap: 0/);
    expect(r.stdout).toMatch(/P5 posuv vzduchem: 0/);
  }, 300000);
});
