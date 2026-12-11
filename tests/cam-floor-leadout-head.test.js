// Pravidlo 3: dojezd po dně těsně nad hloubkou vrstvy se nezahodí.
// Odlitek uživatele, úsek 10 (Z 138…165, MVJNR zprava): žebřík hloubek padl
// o 0,01 mm pod offset dna X 9,743, vrstva se o dno zablokovala po 0,16 mm
// a celé dno se zahodilo jako „kousek pod vrstvou" — emise spojila konec
// vrstvy se stěnou šikmou čarou `G1 X10.925 Z139.199` a klín až 1,3 mm nad
// přídavkem zůstal stát (ops/long/leadOutHead.js).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-right-casting-floor-leadout.camprog');

describe('dojezd po dně těsně nad hloubkou vrstvy (pravidlo 3)', () => {
  it('poslední vrstva dojede po dně X9.743 až ke stěně, ne šikmo', async () => {
    const r = await runCamProgFile(FIX);
    const lines = r.gcode.split('\n');
    const i = lines.findIndex(l => /G1 Z164\.249\b/.test(l));
    expect(i).toBeGreaterThan(0);
    const next = lines.slice(i + 1, i + 3).join('\n');
    expect(next).toMatch(/G1 Z139\.228\b/);
    expect(r.gcode).not.toMatch(/G1 X10\.925 Z139\.199/);
  }, 300000);

  it('kontrola pravidel: zbytek na dně jen označený', () => {
    const out = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(out.status, out.stderr).toBe(0);
    const unmarked = out.stdout.split('\n').filter(l => /^ {6}(Z |N\d+:)/.test(l) && !/\[/.test(l));
    expect(unmarked).toEqual([]);
  }, 300000);
});
