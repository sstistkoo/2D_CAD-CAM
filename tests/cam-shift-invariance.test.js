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
// Průzkum posunem přes všech 220 variant (19. 12. 2026) našel další tři:
//  - u2 DJ podélně: kotva mezní čáry uprostřed zaoblení R10 (t = 0,5) — oblouk
//    se ořízl, nebo zahodil celý (contourBuild.js bridgeFromContourToStock);
//  - u5 nR5 čelně: ořez dojezdu u držáku vzorkoval Math.ceil(2,4 / 0,05) = 48
//    nebo 49 vzorků (face/holderGuard.js) → konec 0,350 / 0,392 mm;
//  - u5 nR3 zleva (z-): rampa 4,0 mm po 0,2 → 20 nebo 21 vzorků, jeden střed
//    vyšel jako vzduch (roughEmit.js) — jen při posunu +100.
// Neceločíselný posun 0,137 (19. 12. 2026): Clipper v geom/geomCore.js počítal
// Minkowského součet (obálka držáku) a bod v polygonu s výchozí přesností
// 2 desetinná místa = mřížka 0,01 mm v absolutních souřadnicích (u1 RD podélně,
// u5 SB čelně; vrchol zakázané oblasti 252,58 / 252,583).
// Posun 0,0371 (4 desetinná místa): krátký oblouk R 15,2 s tětivou 0,4 mm má
// střed z koncových bodů v tisícinách o 0,004 mm jinde — porovnání toleruje
// střed podle 2R / tětiva (camSweepShift.mjs), u2 nR5 to hlídá.
// Projekt s ap 2,5 a přídavkem 0,5 (22. 12. 2026, karusel zrcadlem): Clipper2
// (lib/clipper2.min.js, getLineIntersectPt) usekával průsečík k nule, takže se
// u záporných souřadnic posouval opačně než u kladných. Rozhodnutí přesně na
// mezi pak padla podle polohy: u6 RD podélně plocha držáku na vjezdu 0,04998 /
// 0,05002 (rule7Layers fits) → rampa o 0,5 mm jinde; u8 VJ podélně pokles
// záběru 0,0100 / 0,0098 (roughEmit shiftRampOffWedge) → o 0,25 mm; u3 SB čelně
// úběr průchodu 0,0201 / 0,0197 proti mezi vzduchu 0,0201 (facePassInAir).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { shiftConverter, shiftConsistency } from '../scripts/lib/camSweepShift.mjs';
import { mirrorConverter } from '../scripts/lib/camSweepMirror.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';

const ROOT = join(__dirname, '..');
const PROJ = join(ROOT, 'tests', 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');
const knife = (id) => (/^nR\d$/.test(id) ? buildNarrowKnife({ kind: 'round', radius: +id[2] }) : buildIsoKnife(id, {}));

describe('program nezávisí na poloze dílu v Z', () => {
  // [úsek, nůž, strategie, z druhé strany (zrcadlo), posuny]
  const cases = [[7, 'CL', 'long'], [9, 'CB', 'long'], [1, 'SB', 'face'], [8, 'nR5', 'face'], [7, 'VJ', 'face'],
    [2, 'DJ', 'long'], [5, 'nR5', 'face'], [5, 'nR3', 'long', true],
    [1, 'RD', 'long', false, [0.137]], [5, 'SB', 'face', false, [0.137]],
    [2, 'nR5', 'long', false, [0.0371]]];
  // Poslední prvek: projekt s ap 2,5 a přídavkem 0,5 (jako cam-sweep-ap25).
  cases.push([6, 'RD', 'long', false, [-379], true], [8, 'VJ', 'long', false, [-379], true], [3, 'SB', 'face', false, [-379], true]);
  // ap 6 + přídavek 0,3 (22. 12. 2026): výška „Výjezd nad konturu“ ze vzorku na svislé stěně
  // zbytku (gcodeEmit travelTopXAtZ); vzorek držáku na konci čepele o bit za `reach` (holderGuard).
  cases.push([3, 'nR3', 'face', false, [-379], [6, 0.3]], [5, 'nR3', 'face', false, [-379]]);
  for (const [u, id, strat, mir, shifts = [-379, 100], apSet = false] of cases) {
    const [ap, alw] = apSet === true ? [2.5, 0.5] : apSet || [];
    it(`úsek ${u} nožem ${id} ${strat === 'face' ? 'čelně' : 'podélně'}${mir ? ' z druhé strany' : ''}${ap ? ` (ap ${String(ap).replace('.', ',')})` : ''}: posun ${shifts.join(' a ')} = týž program`, async () => {
      const toShifted = await shiftConverter(ROOT);
      const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
      if (ap) for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: ap, allowanceX: alw, allowanceZ: alw });
      let q = partProg(prog, u);
      const k = knife(id);
      q.params = { ...q.params, ...k.tool, toolName: k.name, ...(strat === 'face' ? { roughingStrategy: 'face' } : {}) };
      if (mir) q = (await mirrorConverter(ROOT))(q);
      for (const d of shifts) {
        expect(await shiftConsistency(ROOT, q, toShifted(q, d), d), `posun ${d}`).toBeNull();
      }
    }, 120000);
  }
});
