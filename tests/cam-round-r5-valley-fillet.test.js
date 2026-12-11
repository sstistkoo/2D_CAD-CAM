// Pravidlo 3: vrstva na schodu (kulatá) vyjede po stěně hned za oknem plošiny.
// Odlitek uživatele, doplněný úsek zleva Z 118…74 kulatou R5 v úzkém držáku
// (10. 12. 2026): okno dna X7,58 končilo o 0,09 mm před koncem běhu dna,
// stěna (přechod R10 pod kuželem) se do vrstvy nevzala a vrstva X12,799
// odskočila na Z100,204 — přechod zůstal 1,4 mm nad přídavkem.
// ops/long/rule7Layers.js `floorWindowRuns`.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-round-r5-valley-fillet.camprog');

describe('kulatá R5 zleva: dno údolí vyjede po přechodu pod kuželem', () => {
  it('vrstva X12,799 končí dojezdem po přechodu R10 na mělčí vrstvu', async () => {
    const r = await runCamProgFile(FIX);
    const L = String(r.gcode).split('\n');
    // Rastr vrstev se může posunout (11. 12. 2026: vrch polotovaru až k
    // neposunutému konci rozsahu) — hlídá se dojezd vrstvy na dně X12,799.
    const i = L.findIndex(l => /G1 X12\.799 Z\d+\.\d+/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/G1 Z100\.29\d/);
    expect(L[i + 2]).toMatch(/G3 X1\d\.\d+ Z10[01]\.\d+ CR=4\.800/);
  }, 300000);

  it('kontrola pravidel: zbytek na dně jen u stěny, kam nedosáhne držák', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P3 tříska větší než ap: 0/);
    const rest = r.stdout.split('\n').filter(l => /^\s+Z [\d.-]+…[\d.-]+: až/.test(l));
    for (const l of rest) expect(l, l).toMatch(/\[/);
  }, 300000);
});
