// Zápich v díře a vnitřní závit (pravidlo 13) v kontrole pravidel a odjezd
// zleva (9. 12. 2026). Kontrola je měří ve skutečném světě s nástrojem
// otočeným radiálně (scripts/lib/camRuleInner.mjs) — obecná měření hlásila
// desítky falešných kolizí. Měření zleva odhalilo šikmý odjezd z polohy před
// ústím do bezpečné polohy přes celý díl a simulaci závitu zleva bez díry.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { runCamProg } from './helpers/camHeadless.mjs';
import { simStockArgs } from '../js/calculators/cam/sim/grooveSim.js';
import { safeRetractWords } from '../js/calculators/cam/toolRadialFlip.js';
import { buildStockLoopRaw } from '../js/calculators/cam/materialRemoval.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FX = (n) => join(ROOT, 'tests/fixtures/cam-bore', n);
const check = (n) => execFileSync(process.execPath, [join(ROOT, 'scripts/cam_rules_check.mjs'), FX(n)], { encoding: 'utf8', maxBuffer: 1 << 24 });
const load = (n) => JSON.parse(readFileSync(FX(n), 'utf8'));
/** Poslední G0 programu (od výjezdu z díry). */
const tailG0 = (gcode) => gcode.split('\n').filter(l => /^N\d+ G0\b/.test(l)).slice(-3).map(l => l.replace(/^N\d+ /, '').replace(/ ;.*$/, ''));

describe('kontrola pravidel: zápich v díře a vnitřní závit', () => {
  for (const n of ['groove-inner-8.camprog', 'groove-inner-left.camprog', 'thread-inner-m20-left.camprog']) {
    it(n, () => {
      const out = check(n);
      expect(out).toMatch(/měřeno ve skutečném světě \(nástroj otočený radiálně\)/);
      expect(out).toMatch(/P13 šikmý rychloposuv v díře: 0/);
      expect(out).toMatch(/CELKEM porušení: 0/);
    }, 120000);
  }
});

describe('odjezd z díry zleva do bezpečné polohy (pravidlo 13)', () => {
  it('zápich zleva: z polohy před ústím napřed na bezpečné X, pak Z', async () => {
    const { gcode } = await runCamProg(load('groove-inner-left.camprog'));
    expect(tailG0(gcode)).toEqual(['G0 Z-102.600', 'G0 X150', 'G0 Z5']);
  }, 120000);

  it('závit zleva: totéž', async () => {
    const { gcode } = await runCamProg(load('thread-inner-m20-left.camprog'));
    const t = tailG0(gcode);
    expect(t.slice(-2)).toEqual(['G0 X150', 'G0 Z5']);
  }, 120000);

  it('bezpečné Z před čelem polotovaru (zprava) beze změny: jeden G0', () => {
    expect(safeRetractWords({ safeX: 150, safeZ: 5 }, 2, 1)).toEqual(['X150 Z5']);
    expect(safeRetractWords({ safeX: 150, safeZ: 5 }, -100, -1)).toEqual(['X150', 'Z5']);
    expect(safeRetractWords({ safeX: 150, safeZ: 5 }, null, -1)).toEqual(['X150 Z5']);
  });
});

describe('simulace vnitřního závitu zleva', () => {
  it('polotovar má díru (ústí vyvrtávání Z0 na druhé straně se nebere)', async () => {
    const { S, calcSim } = await runCamProg(load('thread-inner-m20-left.camprog'));
    const [sp] = simStockArgs(S, calcSim);
    expect(sp.stockMode).toBe('casting');
  }, 120000);
});

describe('simulace: díra skrz celý polotovar (prstenec)', () => {
  it('polotovar s dírou místo plného válce, kontrola bez kolizí', async () => {
    const { S, calcSim } = await runCamProg(load('thread-inner-through.camprog'));
    const [sp, segs] = simStockArgs(S, calcSim);
    expect(sp.stockMode).toBe('casting');
    const loop = buildStockLoopRaw(sp, segs);
    expect(Math.min(...loop.map(q => q.x))).toBeGreaterThan(8);   // osy se nedotkne (žádná štěrbina)
    expect(check('thread-inner-through.camprog')).toMatch(/CELKEM porušení: 0/);
  }, 120000);
});
