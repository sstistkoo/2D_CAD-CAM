// Průchod nožů s ap 5 a NESOUMĚRNÝM přídavkem X 0,1 / Z 0,5 (24. 12. 2026), odlitek v 10 úsecích.
// Úsek 2 DN: vrstva 9,23 v drážce neměla rampu ani start ve vzduchu a vypadla celá —
// dno zůstalo 3,95 mm bez varování. Teď naváže na začátek průchodu o vrstvu výš
// (ops/long/chainFromLayerAbove.js).
// Úsek 4 CL: krok po svahu (slopeTail) šel pod mez X min a tenkou vrstvou 0,14 pod
// vrstvu, která tam už jela (ops/long/slopeTail.js: minX, layerBetween).
// Úsek 5 VJ: dojezd přes nízký hrb sjel obloukem do údolí R24,5 až na X 20,3 (tříska
// 7,8 mm) — za hrbem se vrací na hloubku vrstvy (passHelpers.js findLeadOutEndZ).
// Čelně úsek 5 R3: dojezd prvního průchodu po stěně přejel start rozsahu Z a držák
// narazil. Dojezd se ořízne, kde nos destičky dojede na start rozsahu (ops/face/leadOutRangeStart.js).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id, face = false) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: 5, allowanceX: 0.1, allowanceZ: 0.5 });
  const q = partProg(prog, u);
  const k = id === 'nR3' || id === 'nR5' ? buildNarrowKnife({ kind: 'round', radius: +id.slice(2) }) : buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name, ...(face ? { roughingStrategy: 'face' } : {}) };
  return q;
}
const lines = (r) => String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim()).filter(l => !l.startsWith(';'));

describe('průchod nožů ap 5 + přídavek X 0,1 / Z 0,5', () => {
  it('úsek 2 DN: vrstva v drážce naváže rampou na vrstvu výš', async () => {
    const L = lines(await runCamProg(part(2, 'DN')));
    expect(L.some(l => /^G1 X9\.230 Z178\.425/.test(l))).toBe(true);
    expect(L.some(l => /^G1 X7\.834 Z177\.698/.test(l))).toBe(true);
  }, 120000);

  it('úsek 4 CL: krok po svahu nejde pod X min ani pod vrstvu, která tam jela', async () => {
    const L = lines(await runCamProg(part(4, 'CL')));
    expect(L.some(l => /X(29\.016|28\.821)/.test(l))).toBe(false);
  }, 120000);

  it('úsek 5 VJ: dojezd za hrbem pokračuje po hloubce vrstvy, ne do údolí', async () => {
    const L = lines(await runCamProg(part(5, 'VJ')));
    const i = L.findIndex(l => /^G2 X24\.566 Z48\.278/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G1 X24\.566 Z21\.848/);
  }, 120000);

  it('čelně úsek 5 R3: dojezd prvního průchodu končí, než nos přejede start rozsahu', async () => {
    const L = lines(await runCamProg(part(5, 'nR3', true)));
    expect(L.some(l => /^G3 X13\.434 Z104\.726/.test(l))).toBe(false);
    expect(L.some(l => /^G3 X12\.851 Z104\.236/.test(l))).toBe(true);
  }, 120000);
});
