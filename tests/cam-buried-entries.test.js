// Kolmý sjezd k začátku vrstvy do stojícího materiálu (pravidlo 6, 25. 12. 2026),
// odlitek v 10 úsecích, průchod nožů. Hrot nosu na začátku řezného pohybu nesmí
// ležet pod materiálem, který tam ještě stojí:
//  - úsek 3 (DJ, CB): nájezd u začátku rozsahu pod klínem → vrstva se nevydá a
//    nahlásí se (ops/long/buriedEntry.js);
//  - úsek 5 CL: rampa 5° se prodlouží nahoru až k povrchu;
//  - úsek 9 TG: rampa posunutá při výpisu a krok po svahu za ní (ops/shiftRampOffWedge.js);
//  - úsek 6 TG ap 1: rampa zkrácená před vrstvu nad ní (ops/long/chainRelink.js);
//  - úsek 1 a 6 VJ: hlava dojezdu mimo hloubku vrstvy (ops/long/leadOutHead.js);
//  - úsek 2 R3 ap 5: oblouk nájezdu ke konci strmější než 45° (ops/long/rule7Layers.js);
//  - úsek 4 R3 ap 2: přejezd zvednutý nad začátek nájezdu (ops/roughEmit.js).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';
import { arcTooSteep, flattenLeadIn } from '../js/calculators/cam/ops/long/leadOutHead.js';
import { capRampsThroughAir } from '../js/calculators/cam/ops/long/chainRelink.js';
import { fixBuriedEntries } from '../js/calculators/cam/ops/long/buriedEntry.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id, ap, ax = 0, az = ax) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: ap, allowanceX: ax, allowanceZ: az });
  const q = partProg(prog, u);
  const k = id.startsWith('nR') ? buildNarrowKnife({ kind: 'round', radius: +id.slice(2) }) : buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name };
  return q;
}
const longs = (r) => r.calc.passes.filter(p => p.type === 'long');

describe('začátek vrstvy neleží v materiálu', () => {
  it('úsek 3 DJ a CB: nájezd pod klínem u začátku rozsahu se nevydá a nahlásí', async () => {
    for (const [id, ap, a] of [['DJ', 4, 0], ['CB', 1.5, 0.2]]) {
      const r = await runCamProg(part(3, id, ap, a));
      expect(longs(r).some(p => p.contourLeadIn && p.contourLeadIn[0].z1 > 107)).toBe(false);
      expect(longs(r).length).toBeGreaterThan(2);
      expect(r.errors.some(e => /^Vjezd \(pravidlo 6\)/.test(e.msg) && e.zones.some(z => z.zHi > 107))).toBe(true);
    }
  }, 120000);

  it('úsek 5 CL: rampa začíná nad vrškem odlitku (28,8 mm)', async () => {
    const p = longs(await runCamProg(part(5, 'CL', 1.5, 0.2))).find(q => Math.abs(q.x - 27.566) < 0.01);
    expect(p.ramp.x0 - 0.8).toBeGreaterThan(28.77);
    expect(Math.atan2(p.ramp.x0 - p.x, Math.abs(p.ramp.z0 - p.zStart)) * 180 / Math.PI).toBeLessThan(5.05);
  }, 120000);

  it('úsek 9 TG: posunutá rampa sahá k povrchu, krok po svahu začíná až na dně', async () => {
    const P = longs(await runCamProg(part(9, 'TG', 1.5, 0.2)));
    const p = P.find(q => Math.abs(q.x - 20.832) < 0.01);
    // Bez protažení začínala na X21,722, 0,41 mm pod povrchem.
    expect(p.ramp.x0).toBeGreaterThan(21.9);
    const tail = P.find(q => q.slopeTail && Math.abs(q.ramp.x0 - p.x) < 0.01);
    expect(tail.ramp.z0).toBeGreaterThan(p.zStart - 1e-3);
  }, 120000);

  it('úsek 6 TG (ap 1): rampa nezačíná před vrstvou nad ní', async () => {
    const P = longs(await runCamProg(part(6, 'TG', 1)));
    const p = P.find(q => Math.abs(q.x - 15.454) < 0.01), above = P.find(q => Math.abs(q.x - 16.454) < 0.01);
    expect(p.ramp.z0 >= above.zStart - 0.05 || p.ramp.x0 > above.x + 0.05).toBe(true);
  }, 120000);

  it('úsek 8 DJ a TG (ap 1): celý řetěz navazuje na posunuté špičky, krok bez místa se nahlásí', async () => {
    for (const id of ['DJ', 'TG']) {
      const r = await runCamProg(part(8, id, 1));
      const lost = r.S.genNotes.filter(n => /krok kapsy vynechán/.test(n.msg));
      expect(lost).toHaveLength(1);
      const chain = longs(r).filter(p => p.rampFeedFrom && p.x > lost[0].zones[0].x + 1e-6);
      expect(chain.length).toBeGreaterThan(4);
      for (const p of chain) {
        const above = longs(r).find(q => Math.abs(q.x - p.ramp.x0) < 1e-3);
        expect(p.ramp.z0).toBeGreaterThan(above.zStart - 1e-3);
      }
    }
  }, 120000);

  it('úsek 9 TG (ap 1): posunutá rampa nejede po přímce vrstvy nad ní', async () => {
    const p = longs(await runCamProg(part(9, 'TG', 1))).find(q => Math.abs(q.x - 20.332) < 0.01);
    expect(p.ramp.x0 - p.x).toBeLessThan(0.6);   // dřív 1,83 mm = 3,7 mm vzduchem
  }, 120000);

  it('úsek 1 VJ a 6 VJ: dojezd začíná na hloubce vrstvy', async () => {
    for (const args of [[1, 'VJ', 1.5, 0.2], [6, 'VJ', 3, 0.5, 0.1]]) {
      const bad = longs(await runCamProg(part(...args))).filter(p => p.contourLeadOut && p.contourLeadOut.length
        && Math.abs(p.zStart - p.zEnd) > 1e-6 && p.contourLeadOut[0].x1 < p.x - 0.05);
      expect(bad.map(p => p.x)).toEqual([]);
    }
  }, 120000);

  it('úsek 1 VJ (ap 2,5): dojezd vložené vrstvy nesjede pod další vrstvu', async () => {
    const P = longs(await runCamProg(part(1, 'VJ', 2.5, 0.5)));
    const i = P.findIndex(p => Math.abs(p.x - 31.676) < 0.01);
    const lo = P[i].contourLeadOut;
    expect(lo[lo.length - 1].x2).toBeCloseTo(P[i + 1].x, 3);
    expect(P[i - 1].x - lo[lo.length - 1].x2).toBeLessThan(2.52);
  }, 120000);

  it('úsek 2 a 4 R3: nájezd neklesá strměji než 45°', async () => {
    const r2 = await runCamProg(part(2, 'nR3', 5, 0.1, 0.5));
    expect(longs(r2).flatMap(p => p.contourLeadIn || []).some(s => arcTooSteep(s, 1))).toBe(false);
    // Před nájezdem se sjede na jeho začátek (X34,716), ne šikmo z výšky přejezdu.
    const g = (await runCamProg(part(4, 'nR3', 2, 1))).gcode.split('\n');
    const i = g.findIndex(l => /G1 X32\.716 Z-3\.790/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(g.slice(i - 2, i).some(l => /X34\.716/.test(l))).toBe(true);
  }, 120000);
});

describe('pomocníci', () => {
  it('flattenLeadIn: oblouk se utne na úhlu zanoření a pokračuje přímkou', () => {
    // Čtvrtkruh klesající od vodorovné po svislou.
    const s = { type: 'arc', dir: 'G3', cx: 0, cz: 0, r: 10, startAngle: Math.PI / 2, endAngle: Math.PI, x1: 10, z1: 0, x2: 0, z2: -10 };
    expect(arcTooSteep(s, 1)).toBe(true);
    const f = flattenLeadIn([s], 0, 1);
    const l = f.li[f.li.length - 1];
    expect(l.type).toBe('line');
    expect(l.x1).toBeCloseTo(10 * Math.SQRT1_2, 0);
    expect((l.x1 - l.x2) / Math.abs(l.z2 - l.z1)).toBeCloseTo(1, 6);
    expect(f.zStart).toBeLessThan(-10);
  });

  it('capRampsThroughAir: před začátkem vrstvy nad ní se rampa nezkrátí', () => {
    const mk = (z) => [
      { type: 'long', x: 16, zStart: z, zEnd: -40 },
      { type: 'long', x: 15, zStart: 0, zEnd: -40, ramp: { x0: 18, z0: 5.2 } }];
    const a = mk(1), b = mk(3);
    expect(capRampsThroughAir(a, { step: 1, plungeTan: 0.577 })).toBe(0);
    expect(capRampsThroughAir(b, { step: 1, plungeTan: 0.577 })).toBe(1);
  });

  it('fixBuriedEntries: rampa se prodlouží k povrchu; nejde-li to, vrstva se nahlásí', () => {
    const stock = [{ type: 'line', p1: { x: 20, z: 10 }, p2: { x: 20, z: -50 } }];
    const mk = () => [{ type: 'long', x: 18, zStart: -5, zEnd: -30, ramp: { x0: 19, z0: -4 } }];
    const o = { prms: {}, stockPathSegments: stock, offsetXAt: () => 0, noseR: 0.8, step: 2, plungeTan: 1, clearOf: () => true, holderBad: () => false };
    const up = mk();
    // Dopředu to nejde (nikdo tu nejel), zpět po přímce ano.
    expect(fixBuriedEntries({ ...o, passes: up, zHi: 5 })).toEqual({ moved: 1, dropped: 0 });
    expect(up[0].ramp.x0).toBeGreaterThan(20.75);
    const err = [], no = mk();
    expect(fixBuriedEntries({ ...o, passes: no, zHi: -4, foundErrors: err })).toEqual({ moved: 0, dropped: 1 });
    expect(no).toHaveLength(0);
    expect(err[0].zones).toHaveLength(1);
  });
});
