// Pravidlo 2 (rozšířeno 11. 12. 2026): hlídá se celý držák, i část PŘED hrotem.
// Odlitek uživatele, úseky 6 (zleva) a 10 (zprava) s neutrálními držáky
// SRDCN / PDNNN (tělo ±12,5 mm kolem hrotu): na konci vrstvy (u hranice
// rozsahu) a na dojezdu po kontuře (pod stěnou Z138) vjížděla přední část
// držáku do materiálu — validátor 13 a 2 kolize až 22 mm². Vrstva / dojezd
// teď skončí dřív a zbytek se nahlásí se zónou (ops/long/frontHolderEnd.js).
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

describe('neutrální držák: přední část na konci vrstvy (pravidlo 2)', () => {
  for (const [name, what] of [
    ['lathe-left-neutral-holder-front-round', 'kulatá SRDCN, vrstvy pravidla 7'],
    ['lathe-left-neutral-holder-front-dn', 'PDNNN, podélné vrstvy'],
    ['lathe-right-neutral-holder-front-leadout', 'PDNNN, dojezd po kontuře pod stěnou'],
  ]) {
    it(`${what}: bez kolizí, zbytky označené`, () => {
      const out = rules(FIX(name));
      expect(out).toMatch(/P2 kolize: 0/);
      expect(out).toMatch(/P3 tříska větší než ap: 0/);
      expect(unmarked(out)).toEqual([]);
    }, 300000);
  }

  it('hlášení držáku nese zóny', async () => {
    const r = await runCamProgFile(FIX('lathe-left-neutral-holder-front-round'));
    const errs = [...(r.errors || []), ...(r.warnings || [])];
    const w = errs.find(e => e && typeof e === 'object' && /přední část držáku/.test(e.msg));
    expect(w).toBeTruthy();
    expect(w.zones.length).toBeGreaterThan(0);
  }, 300000);
});
