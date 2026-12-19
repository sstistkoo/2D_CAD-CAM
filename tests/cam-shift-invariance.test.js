// Program nesmí záviset na absolutní poloze dílu (18. 12. 2026).
// Týž úsek odlitku posunutý v Z musí dát týž program posunutý v Z
// (scripts/lib/camSweepShift.mjs). Případy jsou chyby, které odhalil průchod nožů
// na karuselu zrcadlem a které se na soustruhu vyvolají posunem — kód před
// opravou (a4203165) dával při posunu −379 jiný program u všech čtyř:
//  - u7 CL podélně: krátký interval u svislého čela se zahazoval před dopřesněním
//    (ops/long/intervalScan.js) → poslední vrstva X 26,079 / 26,084;
//  - u9 CB podélně: uzavírací krok řetězu ramp (refineEngageZ s tolerancí 0,01,
//    ops/long/runScan.js) → X 20,221 / 20,225;
//  - u1 SB čelně: odstřih nečinného dojezdu v absolutních souřadnicích
//    (ops/face/leadOutIdle.js, Clipper 1e-4) → X 47,220 / 45,703;
//  - u8 nR5 čelně: dosah nosu přesně o R (ops/face/roundShoulderLayers.js)
//    → X 23,960 / 23,180 (i při posunu +100).
// u7 VJ čelně: dojezd 23,4 mm s novou plochou přesně na mezi P5 (šum Clipperu,
// AREA_NOISE_PER_MM v leadOutIdle.js) — hlídá, že o něm nerozhoduje poloha.
// Chyby čistě zrcadlové (u2-VJ, emitRampHeadRapid) posun nevyvolá; ty hlídá
// cam-sweep-mirror.test.js.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { shiftConverter, shiftConsistency } from '../scripts/lib/camSweepShift.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';

const ROOT = join(__dirname, '..');
const PROJ = join(ROOT, 'tests', 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');
const knife = (id) => (/^nR\d$/.test(id) ? buildNarrowKnife({ kind: 'round', radius: +id[2] }) : buildIsoKnife(id, {}));

describe('program nezávisí na poloze dílu v Z', () => {
  const cases = [[7, 'CL', 'long'], [9, 'CB', 'long'], [1, 'SB', 'face'], [8, 'nR5', 'face'], [7, 'VJ', 'face']];
  for (const [u, id, strat] of cases) {
    it(`úsek ${u} nožem ${id} ${strat === 'face' ? 'čelně' : 'podélně'}: posun −379 a +100 = týž program`, async () => {
      const toShifted = await shiftConverter(ROOT);
      const q = partProg(JSON.parse(readFileSync(PROJ, 'utf8')), u);
      const k = knife(id);
      q.params = { ...q.params, ...k.tool, toolName: k.name, ...(strat === 'face' ? { roughingStrategy: 'face' } : {}) };
      for (const d of [-379, 100]) {
        expect(await shiftConsistency(ROOT, q, toShifted(q, d), d), `posun ${d}`).toBeNull();
      }
    }, 120000);
  }
});
