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
    clampedEndWarning(b, errs, [{ type: 'long', x: 11, zStart: 210, zEnd: 199 }]);
    expect(errs).toHaveLength(1);
    expect(errs[0].zones).toEqual([{ zLo: 100, zHi: 104, x: 10 }]);
    expect(errs[0].msg).toMatch(/^Hlídání geometrie \(držák\): 1 vrstva končí dřív/);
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
