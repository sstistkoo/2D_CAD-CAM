// Průchod nožů s ap 4 a přídavkem 0,3 (23. 12. 2026): odlitek v 10 úsecích.
// Úsek 9 DJ zleva: druhá vrstva vyšla pod dnem kapsy → uzavírací krok řetězu ramp od
// meze rozsahu. Jeho dojezd se ořízl na výšku kotvy z POVRCHU (X 22,69), ne na vrstvu
// nad ním (24,33) — klín 1,26 mm na stěně kapsy (roughLong.js).
// Úsek 6 DJ: mřížka trefila dno osazení o 0,0015 pod offsetem (X 31,455 / 31,456) —
// booleovský zbytek za čelem nic neprotnul a vrstva skončila u čela, celé dno nad ní
// (4 mm) zůstalo (ops/long/intervalScan.js).
// Čelně úsek 7 R5: sjezd po stěně našel čelo dílu Z −5,5 pod úsekem Z 200…222 a první
// vrstva sjela po stěně přes celý díl (tříska 33 mm; ops/face/wallLayers.js).
// Bez falešného sjezdu (přídavek 0, R3) vyšel najevo dojezd první vrstvy úseku: u6
// utnutý držákem v pásu bez vrstvy → výjezd polotovarem (ops/face/holderGuard.js),
// u8 přes osazení, které obrobil úsek 5, 4,2 mm vzduchem (ops/face/leadOutIdle.js).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id, face = false, allow = 0.3, ap = 4) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: ap, allowanceX: allow, allowanceZ: allow });
  const q = partProg(prog, u);
  const k = id === 'nR3' || id === 'nR5' ? buildNarrowKnife({ kind: 'round', radius: +id.slice(2) }) : buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name, ...(face ? { roughingStrategy: 'face' } : {}) };
  return q;
}
const lines = (r) => String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim()).filter(l => !l.startsWith(';'));

describe('průchod nožů ap 4 + přídavek 0,3', () => {
  it('úsek 9 DJ: dojezd uzavíracího kroku vyjede k vrstvě nad ním', async () => {
    const L = lines(await runCamProg(part(9, 'DJ')));
    const i = L.findIndex(l => /^G1 X20\.594 Z33\.355/.test(l));
    expect(i).toBeGreaterThan(0);
    const m = /^G3 X([\d.]+) Z([\d.]+)/.exec(L[i + 2]);
    expect(m).not.toBeNull();
    expect(+m[1]).toBeGreaterThan(24.3);
  }, 120000);

  it('úsek 6 DJ: vrstva na dně osazení dojede až k mezi rozsahu', async () => {
    const L = lines(await runCamProg(part(6, 'DJ')));
    const i = L.findIndex(l => /^G0 X31\.455$/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G1 Z206\.201/);
  }, 120000);

  it('čelně úsek 7 R5: první vrstva nesjede po čele dílu mimo úsek', async () => {
    const L = lines(await runCamProg(part(7, 'nR5', true)));
    expect(L.some(l => /Z-5\.52/.test(l))).toBe(false);
  }, 120000);

  it('čelně úsek 6 R3 (přídavek 0): utnutý dojezd první vrstvy nevyjede polotovarem', async () => {
    const L = lines(await runCamProg(part(6, 'nR3', true, 0)));
    expect(L.some(l => /Z142\.517/.test(l))).toBe(false);
  }, 120000);

  it('čelně úsek 8 R3 (přídavek 0): dojezd první vrstvy nejede vzduchem po osazení', async () => {
    const L = lines(await runCamProg(part(8, 'nR3', true, 0)));
    expect(L.some(l => /^G1 X24\.534 Z76\.674/.test(l))).toBe(false);
  }, 120000);

  it('čelně úsek 5 R3 (ap 6, přídavek 0,3): dojezd první vrstvy, který šplhá výš, zůstává (oříznutý, než nos přejede start rozsahu)', async () => {
    const L = lines(await runCamProg(part(5, 'nR3', true, 0.3, 6)));
    const i = L.findIndex(l => /^G1 X24\.975 F/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G1 X27\.975 Z104\.236/);
  }, 120000);
});
