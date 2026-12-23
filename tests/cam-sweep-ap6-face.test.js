// Průchod nožů ČELNĚ s ap 6 a přídavkem X/Z 0,3 (22. 12. 2026): odlitek v 10 úsecích.
// Úsek 1 DJ/TG: poslední vrstva dojela po kuželovém čele na X0 a čep u osy
// (poloměr 0,3–0,5, 3,2 mm) zůstal — dojezd na ose přejede osu vodorovně
// (ops/face/axisOvertravel.js `leadOutPastAxis`). Úsek 1 VJ: přejezd 3 mm (strop
// uživatele) nestačí → čep se ohlásí se zónou (`faceAxisStubR`).
// Úsek 1 SB: hlava dojezdu na kuželu destičky (15°) jela posuvem vzduchem
// 3,8 mm → G0 X po vybrané vrstvě, G0 Z, zbytek posuvem (roughEmit.js
// `emitFaceLeadOutHeadRapid`). Úsek 1 R3: tělo nad nosem bralo pod sražením
// 45° třísku 6,42 mm → hustší pás (ops/face/roundShoulderLayers.js, stopa nástroje).
// Úsek 7 RD zleva: zbytek nad vrstvou zkrácenou držákem (horní půlka nosu)
// leží v zóně varování držáku (ops/face/faceZones.js `noseUp`).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: 6, allowanceX: 0.3, allowanceZ: 0.3 });
  const q = partProg(prog, u);
  const k = buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name, roughingStrategy: 'face' };
  return q;
}
const lines = (r) => String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
const warns = (r) => (r.errors || []).filter(e => e && typeof e === 'object');

describe('průchod nožů čelně ap 6 + přídavek 0,3', () => {
  it('úsek 1 DJ: dojezd po čele na ose přejede osu', async () => {
    const L = lines(await runCamProg(part(1, 'DJ')));
    const i = L.findIndex(l => /^G1 X0\.000 Z347\.678/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G1 X-2\.400 Z347\.678/);
  }, 120000);

  it('úsek 1 VJ: čep, který strop přejezdu nechá, se ohlásí se zónou', async () => {
    const r = await runCamProg(part(1, 'VJ'));
    const w = warns(r).find(e => /^Čep u osy/.test(e.msg));
    expect(w).toBeTruthy();
    expect(w.zones[0].xLo).toBe(0);
    expect(w.zones[0].xHi).toBeGreaterThan(1.8);
  }, 120000);

  it('úsek 1 SB: hlava dojezdu na kuželu destičky jede rychloposuvem', async () => {
    const L = lines(await runCamProg(part(1, 'SB')));
    expect(L.some(l => /^G1 X51\.381 Z220\.964/.test(l))).toBe(false);
    const i = L.findIndex(l => /^G0 X51\.381$/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G0 Z220\.464/);
  }, 120000);

  it('úsek 7 RD zleva: zóna držáku sahá o rádius nosu nad zkrácenou vrstvu', async () => {
    const r = await runCamProg(part(7, 'RD'));
    const w = warns(r).find(e => /^Hlídání držáku \(čelně\)/.test(e.msg));
    expect(w).toBeTruthy();
    expect(Math.max(...w.zones.map(z => z.zHi))).toBeGreaterThan(213.7);
  }, 120000);
});
