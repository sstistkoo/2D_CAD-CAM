// Průchod nožů zrcadlem (scripts/lib/camSweepMirror.mjs, 12. 12. 2026).
// Úsek odlitku se překlopí v Z a strana se prohodí (zprava ↔ zleva). Program
// musí být zrcadlově týž a kontrola pravidel musí obě strany změřit stejně:
//  - mřížka vzorků zbytku na dně leží na násobcích 0,25 mm — dřív začínala
//    od kraje dílu a úsek 2 nožem PDNNN měl zprava pás Z107,5…115,2 „pod
//    hranicí", zleva neoznačený;
//  - dosah nástroje u hranice rozsahu: úsečka dráhy se ořízne přesně na mez
//    středu nosu — dřív PCLNR zleva hlásil u hranice Z107,24 zbytek 21,5 mm,
//    zprava nic.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { mirrorConverter, mirrorConsistency } from '../scripts/lib/camSweepMirror.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';

const ROOT = join(__dirname, '..');
const PROJ = join(ROOT, 'tests', 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

/**
 * Zbytky na dně: rozsah Z a značka („Z a…b … [značka]"), u zrcadla překlopené
 * zpátky; výška zvlášť — model materiálu ji v zrcadle zaokrouhlí o setinu jinak.
 */
const floorRows = (out, mirrored) => out.split('\n')
  .map(l => /^ {6}Z (-?[\d.]+)…(-?[\d.]+): až ([\d.]+) mm[^[]*(\[.*\])?/.exec(l)).filter(Boolean)
  .map(m => {
    const [a, b] = mirrored ? [-m[2], -m[1]] : [+m[1], +m[2]];
    return { key: `${a.toFixed(1)}…${b.toFixed(1)} ${m[4] || ''}`.trim(), h: +m[3] };
  }).sort((u, v) => (u.key < v.key ? -1 : 1));
const floors = (out, mirrored) => floorRows(out, mirrored).map(r => r.key);

describe('průchod nožů: úsek odlitku z druhé strany', () => {
  for (const knife of ['CL', 'DN']) {
    it(`úsek 2 nožem ${knife}: zrcadlově týž program i tytéž zbytky`, async () => {
      const toMirror = await mirrorConverter(ROOT);
      const q = partProg(JSON.parse(readFileSync(PROJ, 'utf8')), 2);
      const k = buildIsoKnife(knife, {});
      q.params = { ...q.params, ...k.tool, toolName: k.name };
      const m = toMirror(q);
      expect(m.params.roughingSide).toBe((q.params.roughingSide || 'right') === 'left' ? 'right' : 'left');
      const dir = mkdtempSync(join(tmpdir(), 'skica-mir-'));
      try {
        const fa = join(dir, `u2-${knife}.camprog`), fb = join(dir, `z-u2-${knife}.camprog`);
        writeFileSync(fa, JSON.stringify(q));
        writeFileSync(fb, JSON.stringify(m));
        expect(await mirrorConsistency(ROOT, [[fa, fb]])).toEqual([]);
        const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), '--all', fa, fb],
          { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
        expect(r.status, r.stderr).toBe(0);
        const [outA, outB] = r.stdout.split(/^══ z-u2/m);
        expect(outB).toBeTruthy();
        expect(floors(outA, false).length).toBeGreaterThan(0);
        expect(floors(outB, true)).toEqual(floors(outA, false));
        const hA = floorRows(outA, false), hB = floorRows(outB, true);
        hA.forEach((r, j) => expect(Math.abs(r.h - hB[j].h)).toBeLessThanOrEqual(0.02));
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }, 300000);
  }
});
