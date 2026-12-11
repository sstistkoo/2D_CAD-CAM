// Pravidlo 2: „Kde se držák nevejde, dráha … skončí dřív a zbytek se nahlásí.“
// Odlitek uživatele, úsek zprava Z 165…138 kulatou SRDCN (neutrální držák
// 25 mm, 11. 12. 2026): vrstvy u stěny Z138 končí držákem dřív (Z~151),
// u stěny zůstává až 22 mm, ale hlášení „Držák (pravidlo 2)“ chybělo —
// konec zkrácený `holderClamp` se nepočítal. ops/long/rule7Layers.js.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-round-neutral-wall-holder-end.camprog');

describe('kulatá v neutrálním držáku u stěny: zkrácený konec vrstvy se nahlásí', () => {
  it('hlášení držáku nese zóny u stěny', async () => {
    const r = await runCamProgFile(FIX);
    const w = r.errors.find(e => e && typeof e === 'object' && /^Držák \(pravidlo 2\)/.test(e.msg));
    expect(w, JSON.stringify(r.errors)).toBeTruthy();
    expect(w.msg).toMatch(/vrstev končí dál od stěny/);
    expect(w.zones.some(z => z.zLo < 140 && z.zHi > 145)).toBe(true);
  }, 300000);

  it('kontrola pravidel: zbytek u stěny je označený varováním držáku', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    const rest = r.stdout.split('\n').filter(l => /^\s+Z [\d.-]+…[\d.-]+: až/.test(l));
    expect(rest.length).toBeGreaterThan(0);
    for (const l of rest) expect(l, l).toMatch(/\[/);
  }, 300000);
});
