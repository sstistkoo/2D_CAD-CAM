// Průchod nožů s ap 1,5 a přídavkem X/Z 0,2 (25. 12. 2026), odlitek v 10 úsecích.
//  - Úsek 6 DN zleva: konec vrstvy zastavený přesně na mezi držáku (0,500013 mm²
//    ve validátoru, ops/long/frontHolderEnd.js) a uzavírací krok po svahu na téže
//    hloubce jako vrstva po něm (23,6 mm vzduchem, ops/long/slopeTail.js).
//  - Úsek 5 SB: uzavírací krok, který předjela vrstva pod ním dojezdem přes nízký
//    hrb (53 mm vzduchem, ops/long/deferSplit.js), a rampa zkrácená pod rampu mělčí
//    vrstvy (sjezd 90°, ops/long/chainRelink.js).
//  - Úsek 8 DN čelně: vrstva, která řeže až na konci (ops/face/rapidStartLower.js).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { validateToolpath } from '../js/calculators/cam/collisionValidator.js';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id, face = false, ap = 1.5, allow = 0.2) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: ap, allowanceX: allow, allowanceZ: allow });
  const q = partProg(prog, u);
  const k = buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name, ...(face ? { roughingStrategy: 'face' } : {}) };
  return q;
}
const longs = (r) => r.calc.passes.filter(p => p.type === 'long');

describe('průchod nožů ap 1,5 + přídavek 0,2', () => {
  it('úsek 6 DN: držák na konci vrstvy nenarazí a dno se nejede dvakrát', async () => {
    const r = await runCamProg(part(6, 'DN'));
    const issues = validateToolpath(r.calcSim.simPath, r.params, r.calcSim.stockPathSegments, { backside: true });
    expect(issues.map(i => `${i.kind} ${i.area.toFixed(3)}`)).toEqual([]);
    expect(longs(r).filter(p => Math.abs(p.x - 8.214) < 0.01)).toHaveLength(1);
  }, 120000);

  it('úsek 5 SB: krok nad hrbem se nevydá, rampa začíná nad rampou mělčí vrstvy', async () => {
    const P = longs(await runCamProg(part(5, 'SB')));
    expect(P.some(p => Math.abs(p.x - 28.297) < 0.01)).toBe(false);
    // Vrstva, která krok nahradila, přejede hrb až na konec okna.
    const over = P.find(p => Math.abs(p.x - 27.566) < 0.01);
    expect(Math.min(...over.contourLeadOut.map(s => s.z2))).toBeLessThan(17.6);
    const p = P.find(q => Math.abs(q.x - 15.94) < 0.01);
    const above = P.find(q => Math.abs(q.x - 17.066) < 0.01);
    const lineX = above.x + (above.ramp.x0 - above.x) * (p.ramp.z0 - above.zStart) / (above.ramp.z0 - above.zStart);
    expect(p.ramp.z0 > above.ramp.z0 || p.ramp.x0 >= lineX - 0.05).toBe(true);
  }, 120000);

  // Vrstva na dně osazení končila za hranou, sestupný dojezd začínal 0,1 mm pod ní
  // a spojnice byla strmější než úhel zanoření (ops/long/leadOutHead.js `alignDescendingHead`).
  it('úsek 1 DN (ap 4, přídavek 0): sestupný dojezd navazuje na vrstvu pod úhlem zanoření', async () => {
    const p = longs(await runCamProg(part(1, 'DN', false, 4, 0))).find(q => Math.abs(q.x - 31.176) < 0.01);
    const s = p.contourLeadOut[0];
    expect(s.x1).toBeCloseTo(p.x, 3);
    expect(s.z1).toBeCloseTo(p.zEnd, 3);
    expect(Math.atan2(p.x - s.x2, Math.abs(s.z2 - p.zEnd)) * 180 / Math.PI).toBeLessThan(62.7);
  }, 120000);

  it('čelně úsek 8 DN: vrstva řezající až na konci začne rychloposuvem u konce', async () => {
    const r = await runCamProg(part(8, 'DN', true));
    const p = r.calc.passes.find(q => q.type === 'face' && Math.abs(Math.abs(q.z) - 95.162) < 0.01);
    expect(p).toBeTruthy();
    expect(p.xStart - p.xEnd).toBeLessThan(2);
  }, 120000);
});
