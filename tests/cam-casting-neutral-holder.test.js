// Odlitek uživatele, průchod nožů 12. 12. 2026, neutrální držák PDNNN (nůž DN).
//  - Úsek 2: rampa z čerstvé kotvy u hranice úseku nehlídala držák — zadní
//    část vjela do čela polotovaru za hranicí (28 mm², po posunu z klínu
//    15 mm²) a úvod šel 8,5 mm posuvem vzduchem (pravidla 2 a 5).
//    ops/long/anchorRampFit.js.
//  - Úsek 5: vrstvy X 11,57 a 8,58 v údolí Z 83…96 končily přední částí
//    držáku v levém svahu (1,3 a 7 mm²); zkrácení konce (frontHolderEnd.js)
//    je vynechalo, protože na ně navazovalo zanoření v kapse (pravidlo 2).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';

const ROOT = join(__dirname, '..');
const FIX = (n) => join(ROOT, 'tests', 'fixtures', 'cam-cases', `${n}.camprog`);
const rules = (f) => {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), f, '--all'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};
const unmarked = (out) => out.split('\n').filter(l => /^ {6}(Z |N\d+:)/.test(l) && !/\[/.test(l));

describe('odlitek, neutrální držák PDNNN: bez kolize držáku', () => {
  it('úsek 2: kotva u hranice — bez kolize, bez posuvu vzduchem, zbytky nahlášené', () => {
    const out = rules(FIX('lathe-right-casting-anchor-holder'));
    expect(out).toMatch(/P2 kolize: 0/);
    expect(out).toMatch(/P5 posuv vzduchem: 0/);
    expect(unmarked(out)).toEqual([]);
  }, 300000);

  it('úsek 5: vrstvy v údolí končí před svahem', () => {
    const out = rules(FIX('lathe-right-casting-front-holder-chain'));
    expect(out).toMatch(/P2 kolize: 0/);
  }, 300000);
});
