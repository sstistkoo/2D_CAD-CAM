// Průchod nožů s ap 3 a NESOUMĚRNÝM přídavkem X 0,5 / Z 0,1 (24. 12. 2026), odlitek v 10 úsecích.
// Úsek 2 VJ: dno krčku (offset X 10,243) leží 0,013 nad vrstvou X 10,230 — nad mezí
// `blockedAt` (0,01), takže o něj vrstva skončila. Dojezd po dně se zahodil jako „dip“
// (práh 0,02) a dno 26 mm zůstalo 2,9 mm nad přídavkem (ops/long/segUtils.js, openPass.js).
// Úsek 6 DN zleva: dno krčku za osazením před drážkou — hlubší vrstva jede od něj pryč,
// a vrstvu na dně pouštěl `plateauFloors` jen nad polotovarem, kde předchozí hloubka
// neřezala (ops/long/floorLayers.js).
// Úsek 5 R3: plošina 11,299 a minimum dna 11,298 se nepoznaly jako tatáž vrstva →
// druhá jízda vzduchem (ops/long/rule7Layers.js).
// Úsek 2 RD: vrstva na dně krčku vjížděla rampou až 8,7 mm za krčkem nad drážkou a jela
// tam 0,77 mm nad hlubší vrstvou (rule7Layers.js). Úsek 2 DN: zbytek na kuželu pod mezí
// destičky — varování „Tvar destičky“ nese zóny, kontrola ho podle nich označí.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: 3, allowanceX: 0.5, allowanceZ: 0.1 });
  const q = partProg(prog, u);
  const k = id === 'nR3' || id === 'nR5' ? buildNarrowKnife({ kind: 'round', radius: +id.slice(2) }) : buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name };
  return q;
}
const lines = (r) => String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim()).filter(l => !l.startsWith(';'));

describe('průchod nožů ap 3 + přídavek X 0,5 / Z 0,1', () => {
  it('úsek 2 VJ: vrstva o dno těsně nad ní pokračuje dojezdem po dně', async () => {
    const L = lines(await runCamProg(part(2, 'VJ')));
    const i = L.findIndex(l => /^G1 Z164\.296/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G1 X10\.243/);
    expect(L[i + 2]).toMatch(/^G1 Z139\.316/);
  }, 120000);

  it('úsek 6 DN zleva: dno krčku před drážkou dostane vlastní vrstvu', async () => {
    const L = lines(await runCamProg(part(6, 'DN')));
    expect(L.some(l => /^G1 X10\.263 Z153\.584/.test(l))).toBe(true);
  }, 120000);

  it('úsek 5 R3: vrstva na dně se nevydá podruhé', async () => {
    const L = lines(await runCamProg(part(5, 'nR3')));
    expect(L.filter(l => /X11\.29[89] Z89\.76/.test(l)).length).toBe(1);
  }, 120000);

  it('úsek 2 RD: vrstva na dně krčku vjíždí u krčku, ne nad drážkou', async () => {
    const L = lines(await runCamProg(part(2, 'RD')));
    expect(L.some(l => /^G1 X15\.463 Z172\.603/.test(l))).toBe(false);
    expect(L.some(l => /^G1 X15\.463 Z166\.803/.test(l))).toBe(true);
  }, 120000);

  it('úsek 2 DN: varování o tvaru destičky nese zóny kuželu', async () => {
    const r = await runCamProg(part(2, 'DN'));
    const w = (r.errors || []).find(e => /^Tvar destičky/.test(e.msg));
    expect(w).toBeTruthy();
    expect(w.zones.some(z => z.zLo <= 110 && z.zHi >= 116)).toBe(true);
  }, 120000);
});
