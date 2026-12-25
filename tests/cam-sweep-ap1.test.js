// Průchod nožů s ap 1 (23. 12. 2026): odlitek v 10 úsecích, přídavek 0.
// Úsek 6 DN zleva: mezikrok sjezdu (`emitZEnd`) vydal i dojezd po kontuře — z bodu
// dozanoření šikmo přes celou vrstvu (29 mm, držák 33 mm²; roughEmit.js).
// Úsek 6 VJ: pod vrstvou vynechanou držákem sjelo dobrání kapsy po stěně 4,7 mm do
// materiálu — nájezd po kontuře kontrola vynechané vrstvy přeskakovala
// (ops/long/skippedLayerClip.js).
// Úsek 5 DJ: přejezd přes hrb se zkrátil o kus, který měl projet dojezd utnutý na
// X max — kolmo materiálem (ops/long/leadOutHead.js capLeadOutsAtXMax).
// Úsek 5 DN: řetěz ramp za vzduchem nad údolím nechal u strmé stěny klín, který
// vzala první vrstva z údolí celý (3,4 mm) — vrstva začne u stěny (ops/long/openPass.js).
// Úsek 8 VJ: emise posunula rampu z klínu (shiftRampOffWedge), krok za ní sjel ke
// staré špičce kolmo. Úsek 6 nR3: odstup nájezdu stál ve zbytku stínu držáku.
// Úsek 9 DN: vrstva projetá krokem po svahu a uzavíracím krokem (slopeTail.js).
// Úsek 2 CB: dna kroků dokončení ramp pod vrstvami výš posuvem vzduchem.
// Úsek 2 VJ: poslední vrstva řetězu ramp u konce rozsahu bez uzavíracího kroku
// (zbytek 0,58 mm; ops/long/rangeEndClose.js).
// Čelně úsek 4 CB: závěrečný výjezd „materiálem posuvem“ po dotyku šířkou nosu.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { validateToolpath } from '../js/calculators/cam/collisionValidator.js';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id, face = false) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: 1 });
  const q = partProg(prog, u);
  const k = id === 'nR3' || id === 'nR5' ? buildNarrowKnife({ kind: 'round', radius: +id.slice(2) }) : buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name, ...(face ? { roughingStrategy: 'face' } : {}) };
  return q;
}
const lines = (r) => String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());

describe('průchod nožů ap 1', () => {
  it('úsek 6 DN zleva: mezikrok sjezdu nevydá dojezd přes celou vrstvu', async () => {
    const r = await runCamProg(part(6, 'DN'));
    expect(lines(r).some(l => /^G1 X10\.724 Z193\.766/.test(l))).toBe(false);
    const issues = validateToolpath(r.calcSim.simPath, r.params, r.calcSim.stockPathSegments, { backside: true });
    expect(issues.filter(i => i.kind === 'holder')).toEqual([]);
  }, 120000);

  it('úsek 6 VJ: dobrání kapsy pod vynechanou vrstvou se nevydá', async () => {
    const L = lines(await runCamProg(part(6, 'VJ')));
    expect(L.some(l => /^G1 X9\.743 Z159\.681/.test(l))).toBe(false);
  }, 120000);

  it('úsek 5 DJ: přejezd přes hrb za utnutým dojezdem nesjede kolmo', async () => {
    const L = lines(await runCamProg(part(5, 'DJ')));
    expect(L.some(l => /^G1 X26\.498 F/.test(l))).toBe(false);
  }, 120000);

  it('úsek 5 DN: vrstva za údolím začne u stěny, ne rampou řetězu', async () => {
    const L = lines(await runCamProg(part(5, 'DN')));
    expect(L.some(l => /X19\.566 Z79\.304/.test(l))).toBe(false);
    const i = L.findIndex(l => /^G0 X19\.566$/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i - 1]).toMatch(/^G0 Z84\.7/);
  }, 120000);

  it('úsek 8 VJ: krok za posunutou rampou navazuje na její novou špičku', async () => {
    const L = lines(await runCamProg(part(8, 'VJ')));
    expect(L.some(l => /^G0 Z85\.790/.test(l))).toBe(false);
    expect(L.some(l => /^G0 Z90\.290/.test(l))).toBe(true);
  }, 120000);

  it('úsek 6 nR3: odstup nájezdu nestojí ve zbytku', async () => {
    const L = lines(await runCamProg(part(6, 'nR3')));
    expect(L.some(l => /^G0 Z145\.903/.test(l))).toBe(false);
  }, 120000);

  it('úsek 9 DN: vrstva projetá krokem po svahu se nevydá', async () => {
    const L = lines(await runCamProg(part(9, 'DN')));
    expect(L.some(l => /^G1 Z39\.453/.test(l))).toBe(false);
  }, 120000);

  it('úsek 2 CB: kroky dokončení ramp nejedou dno vzduchem', async () => {
    const L = lines(await runCamProg(part(2, 'CB'))).filter(l => !l.startsWith(';'));
    // Kroky X39,091 a 38,091 vzaly rampy vrstev po téže přímce (completionCovered.js, ap 2 + přídavek 1).
    expect(L.some(l => /^G1 X(39\.091 Z118\.678|38\.091 Z116\.533)/.test(l))).toBe(false);
    const i = L.findIndex(l => /^G1 X36\.091 Z112\.244/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G1 Z111\.101/);
  }, 120000);

  it('úsek 2 VJ: poslední vrstvu řetězu u konce rozsahu uzavře kratší krok', async () => {
    const L = lines(await runCamProg(part(2, 'VJ'))).filter(l => !l.startsWith(';'));
    const i = L.findIndex(l => /^G1 X25\.753 Z108\.095/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G1 Z108\.035/);
  }, 120000);

  it('čelně úsek 4 CB: závěrečný výjezd jede rychloposuvem', async () => {
    const L = lines(await runCamProg(part(4, 'CB', true)));
    expect(L.some(l => /Výjezd materiálem posuvem/.test(l))).toBe(false);
  }, 120000);
});
