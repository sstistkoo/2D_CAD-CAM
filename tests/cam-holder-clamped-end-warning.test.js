// ╔══════════════════════════════════════════════════════════════╗
// ║  Konec vrstvy zkrácený držákem se hlásí (pravidlo 2)           ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Audit CAM 29. 11. 2026 (zbytek na dně): schodová podmínka obálky držáku
// (`mainStair`, toolEnvelope.js) zkracuje konce vrstev u stěny, aby držák
// nenajel do materiálu, který nechaly stát mělčí zkrácené vrstvy. Pravidlo 2:
// „dráha skončí dřív a zbytek se nahlásí" — dřív tiše (long-pclnr-valley,
// klín u levé stěny údolí Z238–252 až 11,6 mm). G-kód beze změny.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { runCamProg } from './helpers/camHeadless.mjs';
import { BlockedDepths, clampedEndWarning } from '../js/calculators/cam/ops/long/skipZones.js';

const here = dirname(fileURLToPath(import.meta.url));
const load = (p) => JSON.parse(readFileSync(join(here, p), 'utf8'));

describe('clampedEndWarning', () => {
  it('hlásí jen zkrácení, které žádný průchod na téže/hlubší hloubce nepokryl', () => {
    const b = new BlockedDepths();
    b.noteClamp(10, 100, 104);   // nepokryté
    b.noteClamp(12, 200, 205);   // pokryje hlubší průchod X 11
    b.noteClamp(14, 300, 300.2); // pod 0,5 mm — nezapíše se
    const errs = [];
    clampedEndWarning(b, errs, [{ type: 'long', x: 10, zStart: 120, zEnd: 104 },
      { type: 'long', x: 12, zStart: 220, zEnd: 205 }, { type: 'long', x: 11, zStart: 210, zEnd: 199 }]);
    expect(errs).toHaveLength(1);
    expect(errs[0].zones).toEqual([{ zLo: 100, zHi: 104, x: 10 }]);
    expect(errs[0].msg).toMatch(/^Hlídání geometrie \(držák\): 1 vrstva končí dřív/);
  });
  it('zkrácení hloubky, na které se vrstva nevydala (bisekce, kandidát vjezdu), se nehlásí', () => {
    const b = new BlockedDepths();
    // vrstva jede k −Z, původní konec Z144 zkrácen na Z146
    b.noteClamp(15.659, 144, 146.5); // bisekce — průchod X15,659 neexistuje
    b.noteClamp(15.225, 144, 146);   // vydaná hloubka
    const errs = [];
    clampedEndWarning(b, errs, [{ type: 'long', x: 15.225, zStart: 160, zEnd: 146 }]);
    expect(errs).toHaveLength(1);
    expect(errs[0].zones).toEqual([{ zLo: 144, zHi: 146, x: 15.225 }]);
  });
  it('zkrácený dojezd: zóna = stěna od opuštění hloubky po výstup o ap (oblouk přesně)', () => {
    const b = new BlockedDepths();
    // po dně 10 → 14 na X 20, pak oblouk (střed X 30, Z 14, r 10) nahoru
    const lo = [
      { type: 'line', x1: 20, z1: 10, x2: 20, z2: 14 },
      { type: 'arc', cx: 30, cz: 14, r: 10, x1: 20, z1: 14, x2: 30, z2: 24 },
    ];
    b.noteLeadOutTrim(lo, 0, 5);
    const z = [...b.clamped.values()][0];
    expect(z.zLo).toBe(14);
    expect(z.zHi).toBeCloseTo(14 + Math.sqrt(100 - 25), 3);
    // trasa, která o ap nevystoupá, schod nedělá
    const b2 = new BlockedDepths();
    b2.noteLeadOutTrim([{ type: 'line', x1: 20, z1: 10, x2: 22, z2: 30 }], 0, 5);
    expect(b2.clamped.size).toBe(0);
  });
  it('bez zkrácení nic', () => {
    const errs = [];
    clampedEndWarning(new BlockedDepths(), errs, []);
    expect(errs).toEqual([]);
  });
});

describe('long-pclnr-valley: klín u stěny údolí', () => {
  it('varování nese zóny konců vrstev u stěny Z238–252', async () => {
    const r = await runCamProg(load('fixtures/cam-cases/long-pclnr-valley.camprog'));
    const w = r.errors.find(e => e && typeof e === 'object' && /končí dřív/.test(e.msg));
    expect(w && Array.isArray(w.zones)).toBe(true);
    expect(w.zones.some(q => q.zLo > 236 && q.zHi < 254 && q.x < 30)).toBe(true);
  }, 120000);
});

describe('part-13-zleva-flange: dojezd po stěně kapsy zkrácený držákem', () => {
  it('varování nese stěnu Z177,5–181,8 (vrstva X65,9 bez dojezdu)', async () => {
    const r = await runCamProg(load('fixtures/cam/part-13-zleva-flange.camprog'));
    const w = r.errors.find(e => e && typeof e === 'object' && /končí dřív/.test(e.msg));
    expect(w && Array.isArray(w.zones)).toBe(true);
    expect(w.zones.some(q => q.zLo > 177 && q.zLo < 178 && q.zHi > 181 && q.zHi < 182.5)).toBe(true);
  }, 120000);
});
