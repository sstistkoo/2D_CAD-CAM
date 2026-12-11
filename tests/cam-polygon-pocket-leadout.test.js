// Pravidlo 3: kapsová vrstva polygonové destičky dojede schod po stěně.
// Odlitek uživatele, úsek 9 (Z 30…55, drážka R 24,5, MVJNR zleva): vrstva
// X 20,33 v kapse skončila u stoupající stěny drážky a odskočila zpět —
// klín Z 37,8…48,3 až 3,5 mm nad přídavkem zůstal stát. Klíč plátku
// `pocketLeadOutNoStep` je od 11. 12. 2026 zapnutý i pro polygon.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-left-casting-groove-pocket-leadout.camprog');

describe('polygon: kapsová vrstva dojede schod po stěně drážky (pravidlo 3)', () => {
  it('za vrstvou X20.332 jede G3 po stěně až na hloubku předchozí vrstvy', async () => {
    const r = await runCamProgFile(FIX);
    const lines = r.gcode.split('\n');
    const i = lines.findIndex(l => /G1 Z37\.289\b/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(lines[i + 1]).toMatch(/G3 X24\.333 Z48\.339/);
  }, 300000);

  it('kontrola pravidel: žádné porušení', () => {
    const out = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toMatch(/CELKEM porušení: 0/);
  }, 300000);
});
