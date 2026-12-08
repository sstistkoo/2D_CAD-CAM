// cam_rules_check P5: vysvětlené posuvy vzduchem (uživatel 8. 12. 2026).
// Porušení zůstávají v počtech (baseline), jen nesou značku z
// scripts/lib/camRuleAirMarks.mjs — každá je jedna ověřitelná podmínka.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (f) => execFileSync(process.execPath, [join(ROOT, 'scripts/cam_rules_check.mjs'), join(ROOT, f)],
  { encoding: 'utf8', maxBuffer: 1 << 24 });

describe('cam_rules_check P5 — vysvětlené posuvy vzduchem', () => {
  it('face-cylinder: dokončení po čele, jehož přídavek vzal nájezd', () => {
    const out = run('tests/fixtures/cam/face-cylinder.camprog');
    expect(out).toMatch(/✗ P5 posuv vzduchem: 1/);
    expect(out).toMatch(/\[dokončení — materiál vzal už předchozí pohyb\]/);
  }, 120000);

  it('lathe-zigzag-v-insert-size: úvod po rychloposuvu v mezích úvodního vzduchu', () => {
    const out = run('tests/fixtures/cam-cases/lathe-zigzag-v-insert-size.camprog');
    expect(out).toMatch(/\[úvod po rychloposuvu v mezích úvodního vzduchu\]/);
  }, 120000);

  it('part-23: dojezd sloučený s odskokem bere hřebínek', () => {
    const out = run('tests/fixtures/cam/part-23-face-neck-round-r10.camprog');
    expect(out).toMatch(/\[dojezd sloučený s odskokem \(bere hřebínek\)\]/);
  }, 120000);
});
