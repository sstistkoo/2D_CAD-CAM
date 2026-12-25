// Průchod nožů s ap 2 a VELKÝM přídavkem 1 mm (X i Z), 24. 12. 2026, odlitek v 10 úsecích.
// Úsek 5: offset límce s přídavkem (X29,056) leží nad X max 28,702 — nájezd po obrysu
// do kapsy za límcem jel posuvem nad stropem (P12). Vrstvy za límcem se nevydají a
// upozornění nabídne zvednutí X max (ops/long/xMaxEntry.js `leadInOverCeiling`).
// Úsek 2 DJ: uzavírací kroky řetězu ramp po téže přímce jako zanoření vrstev v kapse
// jely vzduchem (ops/long/completionCovered.js).
// Úsek 5 DN: rampy podél mezní čáry nejsou na jedné přímce — start rampy od povrchu
// ležel 0,08 mm pod rampou vrstvy výš (svislý sjezd); teď navazuje na její začátek
// (ops/long/openPass.js `erBuried`).
// Úsek 6 DJ zleva: uzavírací krok X15,993 mezi běžnými vrstvami 17,455 a 15,455 —
// tenká vrstva 1,46 mm (ops/long/closeStepCovered.js).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: 2, allowanceX: 1, allowanceZ: 1 });
  const q = partProg(prog, u);
  const k = buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name };
  return q;
}
const lines = (r) => String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim()).filter(l => !l.startsWith(';'));

describe('průchod nožů ap 2 + přídavek 1', () => {
  it('úsek 5 DJ: kapsa za límcem nad X max se nevydá, upozornění nabídne zvednutí X max', async () => {
    const r = await runCamProg(part(5, 'DJ'));
    expect(lines(r).some(l => /X29\.056/.test(l))).toBe(false);
    const w = (r.errors || []).find(e => e && Number.isFinite(e.raiseXMax));
    expect(w).toBeTruthy();
    expect(w.raiseXMax).toBeCloseTo(29.06, 2);
  }, 120000);

  it('úsek 2 DJ: uzavírací kroky po zanoření vrstev v kapse se nevydají', async () => {
    const L = lines(await runCamProg(part(2, 'DJ')));
    expect(L.some(l => /X38\.299/.test(l))).toBe(false);
  }, 120000);

  it('úsek 5 DN: rampa navazuje na začátek vrstvy výš, bez svislého sjezdu pod její rampu', async () => {
    const L = lines(await runCamProg(part(5, 'DN')));
    expect(L.some(l => /^G1 X13\.546 F/.test(l))).toBe(false);
    expect(L.some(l => /^G1 X11\.566 Z93\.654/.test(l))).toBe(true);
  }, 120000);

  it('úsek 6 DJ zleva: uzavírací krok mezi běžnými vrstvami se nevydá', async () => {
    const L = lines(await runCamProg(part(6, 'DJ')));
    expect(L.some(l => /X15\.993/.test(l))).toBe(false);
  }, 120000);
});
