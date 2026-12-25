// Průchod nožů s ap 6 a přídavkem X/Z 0,3 (22. 12. 2026): odlitek v 10 úsecích.
// Úsek 9 zleva, nůž WL: uzavírací krok řetězu jel rampou 5° od kotvy na hranici
// rozsahu Z30,6 a držák narazil do odlitku 11,3 mm² (kontrola držáku chyběla —
// roughLong.js `closeRamp`, měřeno proti skutečnému polotovaru, residualGuard.js).
// Úsek 5, nůž DN (X max 28,702): rampa vrstvy X21,566 podjela límec nad X max
// (tříska 8,36 mm, zanoření přes bok límce) a rampa od hranice začínala na
// šikmém čele X34,887 — posuv vzduchem nad X max (ops/long/xMaxEntry.js).
// Úsek 6 zleva, nůž DN: svislý sjezd vedle čela o 2,93 mm ubral bokem destičky
// 0,63 mm² — kolmé zanoření (ops/approachFlank.js). Polička X10,04 u stěny Z140
// (za ní sražení na nižší dno): vrstvy 15,714 → 9,714 ji podjely, zůstal pás
// 6,6 mm — vrstva na dně jako u plošiny (ops/long/floorLayers.js, hiWall).
// Úsek 5 DN: axiální dojezd X27,566 údolím, které vybrala vrstva nad ním po kontuře
// (33,7 mm posuvem vzduchem) → G0 (gcodeEmit.js emitLeadOutLine). Úsek 9 DN zleva:
// první hloubka oblasti bez dojezdu kapsy (prevX null) → zbytek 3,25 mm na stěně
// údolí (pocketPass.js attachStepLeadOut). Úsek 2 DN: uzavírací vrstva u konce
// rozsahu i za rovným dojetím vrstvy, vjezd po hranici (rangeEndClose.js).
// Úsek 2 RD: výstup po stěně 6 mm posuvem vzduchem (práh hlavy dojezdu = pravidlo 5,
// roughEmit.js). Úsek 8 R5: sestup na hloubku před rampou chyběl v modelu zbytku
// emise a rampa za ním „řezala“ roh, který vzal sestup (gcodeEmit.js emitFeedToDepth).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { validateToolpath } from '../js/calculators/cam/collisionValidator.js';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: 6, allowanceX: 0.3, allowanceZ: 0.3 });
  const q = partProg(prog, u);
  const k = id === 'nR3' || id === 'nR5' ? buildNarrowKnife({ kind: 'round', radius: +id.slice(2) }) : buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name };
  return q;
}
const lines = (r) => String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());

describe('průchod nožů ap 6 + přídavek 0,3', () => {
  it('úsek 9 WL: uzavírací krok, kde držák narazí do odlitku, se nevydá', async () => {
    const r = await runCamProg(part(9, 'WL'));
    const issues = validateToolpath(r.calcSim.simPath, r.params, r.calcSim.stockPathSegments, { backside: true });
    expect(issues.filter(i => i.kind === 'holder').map(i => +(i.area || 0).toFixed(1))).toEqual([]);
    expect(lines(r).some(l => /^G0 Z30\.600/.test(l))).toBe(false);
  }, 120000);

  it('úsek 5 DN: nic nepodjede límec nad X max a rampa od hranice začne na stropu', async () => {
    const r = await runCamProg(part(5, 'DN'));
    const L = lines(r);
    expect(L.some(l => /^G1 X34\.887/.test(l)), 'posuv nad X max na šikmém čele').toBe(false);
    expect(L.some(l => /X27\.546 Z-3\.038/.test(l)), 'zanoření přes bok límce').toBe(false);
    expect(L.some(l => /^G1 X28\.702 F/.test(l)), 'přísun na strop').toBe(true);
    expect((r.errors || []).some(e => e && Number.isFinite(e.raiseXMax)), 'upozornění se zvednutím X max').toBe(true);
  }, 120000);

  it('úsek 6 DN zleva: svislý sjezd vedle čela bokem destičky neřeže', async () => {
    const r = await runCamProg(part(6, 'DN'));
    const L = lines(r);
    expect(L.some(l => /^G0 Z193\.231/.test(l))).toBe(false);
    expect(L.some(l => /^G0 Z192\.981/.test(l))).toBe(true);
  }, 120000);

  it('úsek 6 DN zleva: polička u stěny dostane vrstvu na dně', async () => {
    const r = await runCamProg(part(6, 'DN'));
    const L = lines(r);
    const i = L.findIndex(l => /^G1 X10\.063 Z15\d\.\d+/.test(l));
    expect(i, 'rampa na poličku').toBeGreaterThan(0);
    // Konec na hraně poličky, kde sestup po kontuře začíná na hloubce vrstvy (alignDescendingHead).
    expect(L[i + 1]).toMatch(/^G1 Z164\.46\d*/);
    const p = r.calc.passes.find(q => q.type === 'long' && Math.abs(q.x - 10.063) < 0.01);
    expect(p.contourLeadOut[0].x1).toBeCloseTo(p.x, 3);
    const issues = validateToolpath(r.calcSim.simPath, r.params, r.calcSim.stockPathSegments, { backside: true });
    expect(issues.filter(q => q.kind === 'holder' || q.kind === 'rapid')).toEqual([]);
  }, 120000);

  it('úsek 5 DN: dojezd údolím, které už vybrala vrstva nad ním, jede rychloposuvem', async () => {
    const L = lines(await runCamProg(part(5, 'DN')));
    expect(L.some(l => /^G1 X27\.566 Z18\.426/.test(l))).toBe(false);
    expect(L.some(l => /^G0 Z18\.426/.test(l))).toBe(true);
  }, 120000);

  it('úsek 9 DN zleva: první hloubka dojede po stěně údolí', async () => {
    const L = lines(await runCamProg(part(9, 'DN')));
    const i = L.findIndex(l => /^G1 Z37\.35\d/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G3 X24\.3\d+ Z47\.8\d+/);
  }, 120000);

  it('úsek 2 DN: uzavírací vrstva kapsy u konce rozsahu za rovným dojetím', async () => {
    const r = await runCamProg(part(2, 'DN'));
    const L = lines(r);
    const i = L.findIndex(l => /^G1 X33\.4\d+ Z114\.453/.test(l));
    expect(i, 'vjezd po hranici na konec rozsahu').toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G1 Z114\.393/);
    const issues = validateToolpath(r.calcSim.simPath, r.params, r.calcSim.stockPathSegments, { backside: true });
    expect(issues.filter(q => q.kind === 'holder' || q.kind === 'rapid')).toEqual([]);
  }, 120000);

  it('úsek 2 RD: výstup po stěně, který kružnice nosu vybrala, jede rychloposuvem', async () => {
    const L = lines(await runCamProg(part(2, 'RD')));
    const i = L.findIndex(l => /^G0 X42\.730$/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G1 X43\.230 Z143\.895/);
  }, 120000);

  it('úsek 8 R5 zleva: sestup před rampou je v modelu zbytku, rampa nejede vzduchem', async () => {
    const L = lines(await runCamProg(part(8, 'nR5')));
    expect(L.some(l => /^G1 X24\.357 Z80\.104/.test(l))).toBe(false);
    expect(L.some(l => /^G1 X20\.957 Z83\.504/.test(l))).toBe(true);
  }, 120000);
});
