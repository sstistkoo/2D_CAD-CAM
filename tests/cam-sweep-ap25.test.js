// Průchod nožů s jinými parametry než výchozími (19. 12. 2026): odlitek
// v 10 úsecích s ap 2,5 a přídavkem X/Z 0,5 (výchozí průchod má ap 4, přídavek 0).
// Úsek 6 zleva, nůž VJ — kapsa Z 138…205 se dnem X 6,744 / 8,743:
//  - dobrání kapsy („kapsa bez schodků") mělo nájezd ořízlý obálkou držáku až
//    na dno u Z 149,146; vrstvy tam začaly rampou od hranice rozsahu až za ním,
//    takže emise sjela svisle 13 mm do odlitku (`G1 X10.243`, P6) a držák
//    narazil do zbytku u meze rozsahu (2× 26,6 mm²) — ops/long/pocketCornerBuried.js
//    `dropBuriedEntryPrefix`;
//  - uzavírací krok po svahu (ops/long/slopeTail.js) jel X 8,264 po celém dně,
//    které průchod kapsy právě vzal o 0,02 mm hlouběji (P5, 36,7 mm).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { validateToolpath } from '../js/calculators/cam/collisionValidator.js';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: 2.5, allowanceX: 0.5, allowanceZ: 0.5 });
  const q = partProg(prog, u);
  const k = buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name };
  return q;
}

describe('průchod nožů ap 2,5 + přídavek 0,5: úsek 6 nožem VJ', () => {
  let run = null;
  const getRun = async () => (run ??= await runCamProg(part(6, 'VJ')));

  it('dobrání kapsy nesjíždí do odlitku a držák nenarazí (validátor, planStock)', async () => {
    const r = await getRun();
    const issues = validateToolpath(r.calcSim.simPath, r.params, r.calcSim.stockPathSegments,
      { planStock: true, backside: true });
    expect(issues.map(i => ({ k: i.kind, x: +(i.x || 0).toFixed(2), z: +(i.z || 0).toFixed(2), a: +(i.area || 0).toFixed(2) }))).toEqual([]);
    const L = String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
    expect(L.some(l => /^G1 X10\.243 F/.test(l)), 'svislý sjezd na X10.243').toBe(false);
  }, 120000);

  it('uzavírací krok nad dnem kapsy, které už jel hlubší průchod, se nevydá', async () => {
    const { calc } = await getRun();
    const deep = calc.passes.filter(p => p.type === 'long' && Math.abs(p.x - 8.244) < 0.005 && !p.pocketClean);
    expect(deep.length).toBeGreaterThan(0);
    expect(calc.passes.some(p => p.type === 'long' && p.slopeTail && Math.abs(p.x - 8.264) < 0.005)).toBe(false);
  }, 120000);
});
