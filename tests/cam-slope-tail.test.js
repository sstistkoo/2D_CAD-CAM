// ╔══════════════════════════════════════════════════════════════╗
// ║  Tenká poslední vrstva po svahu pod úhlem zanoření (pravidla 3, 14) ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Audit CAM 29. 11. 2026: svah kontury skloněný nejvýš pod úhlem zanoření
// pod poslední vrstvou — další hloubka žebříku tam už nemá materiál, klín
// tenčí než ap zůstal stát bez varování. ops/long/slopeTail.js vloží
// uzavírací krok: rampa z hladiny vrstvy po offsetu dolů.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { runCamProg } from './helpers/camHeadless.mjs';
import { addSlopeTails } from '../js/calculators/cam/ops/long/slopeTail.js';

const here = dirname(fileURLToPath(import.meta.url));
const load = (p) => JSON.parse(readFileSync(join(here, p), 'utf8'));
const TAN15 = Math.tan(15 * Math.PI / 180);
const opts = (extra = {}) => ({
  step: 5, plungeTan: TAN15,
  // kužel 15° od Z10 (X60) k volnému konci Z30 (X ≈ 54,6)
  offsetXAt: (z) => (z <= 10 ? 60 : 60 - TAN15 * (z - 10)),
  stockTopAt: () => 80, clearOf: () => true, holderBad: () => false, ...extra,
});

describe('addSlopeTails', () => {
  it('pod vrstvou nad kuželem vloží rampu po kuželu nejvýš pod úhlem zanoření', () => {
    const passes = [{ type: 'long', x: 58, zStart: 15, zEnd: 30 }];
    expect(addSlopeTails({ passes, ...opts() })).toBe(1);
    const t = passes[1];
    expect(t.slopeTail).toBe(true);
    expect(t.ramp.x0).toBe(58);
    expect((t.ramp.x0 - t.x) / Math.abs(t.zStart - t.ramp.z0)).toBeLessThanOrEqual(TAN15 + 1e-3);
    expect(t.x).toBeGreaterThan(54.5);   // nejvýš o ap, nad offsetem
  });
  it('klín, který vzal hlubší průchod, se nechá být', () => {
    const passes = [{ type: 'long', x: 58, zStart: 15, zEnd: 30 }, { type: 'long', x: 54, zStart: 20, zEnd: 30 }];
    expect(addSlopeTails({ passes, ...opts() })).toBe(0);
  });
  it('bez polotovaru nad dráhou (vzduch) nic', () => {
    const passes = [{ type: 'long', x: 58, zStart: 15, zEnd: 30 }];
    expect(addSlopeTails({ passes, ...opts({ stockTopAt: () => 50 }) })).toBe(0);
  });
  it('v zóně, kam se držák nevejde (pocketHolder), nic', () => {
    const passes = [{ type: 'long', x: 58, zStart: 15, zEnd: 30 }];
    expect(addSlopeTails({ passes, ...opts({ avoidZones: [{ zLo: 20, zHi: 30, x: 55 }] }) })).toBe(0);
  });
  it('vkládá se až za navazující řetěz (dočištění kapsy počítá s nástrojem na konci)', () => {
    const passes = [{ type: 'long', x: 58, zStart: 15, zEnd: 30, noRetract: true },
      { type: 'long', x: 70, zStart: 100, zEnd: 90, pocketReposition: true }];
    addSlopeTails({ passes, ...opts() });
    expect(passes[1].pocketReposition).toBe(true);
    expect(passes[2].slopeTail).toBe(true);
  });
});

describe('díly z auditu', () => {
  it('part-13-zleva-flange: rampa po kuželu ke konci polotovaru Z483', async () => {
    const r = await runCamProg(load('fixtures/cam/part-13-zleva-flange.camprog'));
    const t = r.calc.passes.find(p => p.slopeTail);
    expect(t).toBeTruthy();
    expect(t.ramp.x0).toBeCloseTo(55.922, 2);
    expect(t.zEnd).toBeCloseTo(483, 1);
    expect(r.gcode).toMatch(/G1 X53\.44\d Z482\.9\d\d ; Rampa 15\.0°/);
  }, 120000);
  it('part-10-zapich-casting: rampa po stoupajícím dně do rohu u stěny (ap 2)', async () => {
    const r = await runCamProg(load('fixtures/cam/part-10-zapich-casting.camprog'));
    const t = r.calc.passes.find(p => p.slopeTail && Math.abs(p.ramp.x0 - 34.573) < 0.01);
    expect(t).toBeTruthy();
    expect(t.ramp.x0 - t.x).toBeLessThanOrEqual(2 + 1e-6);   // nejvýš ap
    expect(t.zStart).toBeCloseTo(60.16, 1);
  }, 120000);
});
