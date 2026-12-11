// Pravidla 3 a 5: uzavírací krok řetězu zanoření jede za svým řetězem.
// Odlitek uživatele, úsek zleva Z 118…74 nožem PCBNR (údolí pod kuželem,
// 11. 12. 2026): vrstvy X18,905 / 14,905 / 10,905 jsou odložená zanoření
// (přesun na konec regionu), uzavírací krok X10,689 na ně navazuje, ale
// zůstal vpředu. Osiřel a `relinkOrphanChainSteps` z něj udělal samostatnou
// rampu z X14,689 pod bok kuželu: tříska 12 mm, výjezd materiálem posuvem.
// ops/long/deferSplit.js (volá roughLong.js).
// Vrstva X18,905 navíc vjížděla rampou z kotvy Z101, kde nad ní stálo 0,2 mm,
// a pod rampou nechala klín: X14,905 pak brala 4,23 mm při ap 4. Těsně před
// kotvou je vzduch, takže vjede vodorovně ze vzduchu (pravidlo 10, bod 2;
// airEntryBeforeAnchor v ops/long/castingAirEntry.js).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-left-deferred-chain-close.camprog');

describe('zleva PCBNR: uzavírací krok řetězu až po odložených vrstvách', () => {
  it('X10,689 jede až za vrstvami X18,905 a X10,905', async () => {
    const r = await runCamProgFile(FIX);
    const L = String(r.gcode).split('\n');
    const close = L.findIndex(l => /G1 X10\.689 /.test(l));
    const l18 = L.findIndex(l => /G[01] X18\.905\b/.test(l));
    const l10 = L.findIndex(l => /G1 X10\.905 /.test(l));
    expect(close).toBeGreaterThan(0);
    expect(l18).toBeGreaterThan(0);
    expect(l10).toBeGreaterThan(l18);
    expect(close).toBeGreaterThan(l10);
  }, 300000);

  it('X18,905 vjede ze vzduchu bez rampy (dřív rampa z Z101 a klín pod ní)', async () => {
    const r = await runCamProgFile(FIX);
    const L = String(r.gcode).split('\n');
    const i = L.findIndex(l => /G0 X18\.905\b/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/G1 Z109\.784/);
  }, 300000);

  it('kontrola pravidel: bez posuvu vzduchem a tříska nejvýš ap (dřív 12 a pak 4,23 mm)', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P5 posuv vzduchem: 0/);
    expect(r.stdout).toMatch(/P3 tříska větší než ap: 0/);
    const chips = [...r.stdout.matchAll(/N\d+: ([\d.]+) mm {3}\|/g)].map(m => +m[1]);
    for (const c of chips) expect(c).toBeLessThan(5);
  }, 300000);
});
