// Odlitek uživatele, úsek 6 (Z 140…207, zleva), průchod nožů 11. 12. 2026.
//  - PDJNR: obálka držáku posunula vjezd šesti hloubek z hranice Z 140 na
//    Z 149,5…165 a zahozený pás se nehlásil (zbytek až 13 mm bez varování,
//    pravidla 2 a 11) — intervalScan.js `onEntryShift`, skipZones.js.
//  - MVJNR: uzavírací krok po svahu X 9,763 nedosáhl dna X 7,744 za sražením
//    (rampa na začátek dna škrtla roh) — 2 mm na dně Z 167…204 (pravidlo 3).
//    Druhé kolo slopeTail.js zkouší cíle dál po dně a krok naváže bez odjezdu.
//  - PCBNR: krátký kus dna (0,2 mm) před rohem u stěny se zahodil a emise
//    roh přejela tětivou — 0,58 mm na dně (pravidlo 3), leadOutHead.js.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = (n) => join(ROOT, 'tests', 'fixtures', 'cam-cases', `${n}.camprog`);
const rules = (f) => {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), f],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};
const unmarked = (out) => out.split('\n').filter(l => /^ {6}(Z |N\d+:)/.test(l) && !/\[/.test(l));

describe('odlitek úsek 6 zleva: zbytky na dně jen nahlášené', () => {
  for (const name of ['lathe-left-casting-holder-entry-shift', 'lathe-left-casting-slope-tail-chain', 'lathe-left-casting-floor-corner']) {
    it(`${name}: bez neoznačených porušení`, () => {
      const out = rules(FIX(name));
      expect(out).toMatch(/P3 tenká vrstva uprostřed: 0/);
      expect(unmarked(out)).toEqual([]);
    }, 300000);
  }

  it('PDJNR: posunutý vjezd hlásí pás od hranice Z140', async () => {
    const r = await runCamProgFile(FIX('lathe-left-casting-holder-entry-shift'));
    const w = (r.errors || []).find(e => e && /úsek\(ů\) polotovaru zůstalo NEOBROBENO/.test(e.msg));
    expect(w).toBeTruthy();
    const z = w.zones.find(q => Math.abs(q.x - 11.454) < 0.01);
    expect(z).toBeTruthy();
    expect(z.zLo).toBeCloseTo(140, 0);
    expect(z.zHi).toBeGreaterThan(160);
  }, 300000);

  it('MVJNR: krok po svahu naváže bez odjezdu rampou na dno X7.764', async () => {
    const r = await runCamProgFile(FIX('lathe-left-casting-slope-tail-chain'));
    const lines = r.gcode.split('\n').filter(l => /^N/.test(l));
    const i = lines.findIndex(l => /G1 X9\.763 Z164\.250/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(lines[i + 1]).toMatch(/G1 X7\.764 Z168\.000/);
    expect(lines[i + 2]).toMatch(/G1 Z203\.999/);
  }, 300000);

  it('PCBNR: vrstva dna dojede do rohu u stěny', async () => {
    const r = await runCamProgFile(FIX('lathe-left-casting-floor-corner'));
    // Do rohu Z 197,968 na dně X 7,744 — nebo rovnou průchodem X 7,734 (0,01 pod
    // offsetem = mez `blockedAt`; od 18. 12. 2026 uzavírací krok zpřesňuje okno
    // s touž tolerancí, runScan.js `refineEngageZ`).
    expect(r.gcode).toMatch(/G1 (X7\.7[34]4 )?Z197\.968/);
  }, 300000);
});
