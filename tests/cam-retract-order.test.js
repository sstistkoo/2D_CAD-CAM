// Pořadí os při výjezdu na bod výměny (uživatel 3. 12. 2026): karusel nejdřív
// Z (smykadlo nahoru z obrobku, jako cykly stroje GO_HOME_Z1 → GO_HOME_X1),
// soustruh nejdřív X. Dřív G75 X → G75 Z pro oba a výjezd před výměnou
// dokončovacího nože šel šikmo jedním `G0 X… Z…`.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runCamProg } from './helpers/camHeadless.mjs';
import { retractAxes } from '../js/calculators/cam/controlDialect.js';

const base = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'cam', 'part-1.camprog'), 'utf8'));
const toolMagazine = [{ slot: 3, name: 'HRUBOVAK' }, { slot: 5, name: 'DOKONCOVAK' }];
const code = (l) => l.replace(/^\s*N\d+\s*/, '').replace(/;.*$/, '').trim();
const axes = (lines, re) => lines.filter((l) => re.test(l)).map((l) => l.match(/\b([XZ])-?[\d.]/)[1]);

async function prog(params) {
  const r = await runCamProg({ ...base, toolMagazine, params: { ...base.params, controlSystem: 'sinumerik', doFinishing: true, finishingSlot: 1, ...params } });
  return r.gcode.split('\n').map(code).filter(Boolean);
}

describe('výjezd na výměnu po osách', () => {
  it('retractAxes', () => {
    expect(retractAxes({ machineStructure: 'carousel' })).toEqual(['Z', 'X']);
    expect(retractAxes({ machineStructure: 'lathe' })).toEqual(['X', 'Z']);
  });

  it('soustruh: G75 X → Z, před dokončovákem G0 X → G0 Z', async () => {
    const L = await prog({ machineStructure: 'lathe' });
    expect(axes(L, /^G75 /)).toEqual(['X', 'Z', 'X', 'Z']);
    const i = L.findIndex((l) => /^T="DOKONCOVAK"/.test(l));
    expect(axes(L.slice(i - 6, i), /^G0 [XZ]-?[\d.]+$/)).toEqual(['X', 'Z']);
  }, 180000);

  it.each([[false, 'karusel'], [true, 'karusel po X']])('%s %s: G75 Z → X, před dokončovákem G0 Z → G0 X', async (alongX) => {
    const L = await prog({ machineStructure: 'carousel', carouselAlongX: alongX });
    expect(axes(L, /^G75 /)).toEqual(['Z', 'X', 'Z', 'X']);
    const i = L.findIndex((l) => /^T="DOKONCOVAK"/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(axes(L.slice(i - 6, i), /^G0 [XZ]-?[\d.]+$/)).toEqual(['Z', 'X']);
  }, 180000);
});
