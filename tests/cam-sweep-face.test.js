// Průchod nožů čelně (scripts/cam_tool_sweep.mjs --face, 14. 12. 2026).
// Úseky odlitku se hrubují ČELNĚ; nálezy, které průchod odhalil:
//  - u2 / u6 úzký držák R3: destička je širší než čepel, pás `kerf` zakryl celý
//    držák a dojezd po hranici ho zavezl do osazení (holderGuard.js `zKerf`);
//    utnutý sjezd po stěně nechal destičku v materiálu → zahodí se celý;
//  - u3 DJ: konec vrstvy na 📐 X min hlášen jako „konec uprostřed materiálu“;
//  - u6 CL: materiál ZA mezí rozsahu ořezem vršku „stál“ na mezi (66 mm zbytku);
//  - u5 SB: dojezd po kuželu měřen plánovací stopou → posuv vzduchem po každé vrstvě;
//    u čela (Z < 1) dojezd nad sraženým polotovarem: plánovací obrys s vůlí ho kryl,
//    rozhoduje nová plocha ořezaná polotovarem (face/leadOutIdle.js, 16. 12.);
//  - u7 CL: 23 mm po dně vzduchem držel krátký přesah za rohem.
//  - DN (neutrální PDNNN 62,5°, 16. 12.): pás další vrstvy bere už tělo destičky,
//    nájezd se sníží nad zbylý polotovar (rapidStartLower.js) — u1 37× P5 „úvod“;
//    konce vrstev zkrácené přední částí držáku nese čelní zóna (P4 [držák]),
//    výjezd od osy „Výjezd v X (stěna)“ není konec vrstvy.
//  - PŘEDSTIH HRANY (16. 12.): hrana DN sahá 7,2 mm pod nos (CB/SB 3,9) a první
//    vrstva brala 6–7 mm při ap 4 (u1, u6, u7) → vrstvy u čela se dělí od dotyku
//    hrany (roughFace.js `edgeLeadF`, face/edgeTouch.js); CB: duplicitní body
//    stopy nechaly nájezd sjet hranou do materiálu (rapidStartLower.js).
//  - ŠIKMÁ HRANICE (16. 12.): konce vrstev jdou k ose (CB po 1,07 mm na krok 4)
//    a skloněná hrana bere Δz + tan θ·Δx = 4,29 mm → hustší vrstvy v pásu
//    (face/edgeChipLayers.js; u1 CB, SB, DN).
//  - ZBYTEK U OSY A NA PLÁŠTI (16. 12.): hrana CB k obrobené straně stoupá pod
//    25°, u osy mezi vrstvami zůstal čep (vrstva přejede osu, face/axisOvertravel.js;
//    i DJ, TG) a utnutý dojezd v rohu nechal hřebínek na hřídeli („Z 9,5: 1,99 mm").
//  - ODSKOK ZA MEZÍ (16. 12.): dojezd skončil za krajní vrstvou pásu 📐 a mez
//    odskoku ho otočila zpět (`G1 X22.483 Z34.000` 3,1 mm vzduchem, u9 zleva) → svisle v X.
//  - DOJEZD PO MEZNÍ ČÁŘE (16. 12.): u10 CB/SB dojezd „bez schodků“ po mezní čáře
//    dosahu nad podříznutím, odlitek celý pod ní — široké tělo se polotovaru dotklo,
//    nová plocha ne (10,2 mm vzduchem) → odstřižen (face/leadOutIdle.js).
//  - MOST PŘES KAPSU (16. 12.): u8 zleva — krátká čára na polotovar uřízla roh, kde
//    končí mezní čára přes kapsu; ta se vložila obráceně, offset ležel u osy a vrstva
//    Z 107,662 chyběla (CL tříska 5,99 mm). Mosty se teď vkládají první (contourBuild.js);
//    zbytek zaoblení R10 za mostem dostal úhly „skoro dokola“ → úsečka (dropTinyArcs).
//  - KULATÁ POD MEZÍ DRŽÁKU (16. 12.): u1 RD poslední vrstva u konce rozsahu jede
//    o 2 mm hlouběji než vrstvy zkrácené držákem (5,01 mm ≤ R) — výjimka pravidla 3
//    rozšířena uživatelem (mělčí vrstva = nejbližší, i blíž než ap).
//  - HRANICE ROZSAHU (18. 12.): u7 RD první vrstva u startu 📐 rozsahu bere 6,61 mm —
//    víc nesmí (pravidlo 11) → varování „Začátek 📐 rozsahu Z“ (face/rangeStartBite.js).
//  - KULATÁ POD OSAZENÍM (18. 12.): u1 nR3/nR5 sestup pod osazení bral víc než max(ap, R)
//    → vrstvy u sestupu se zhustí (face/roundShoulderLayers.js).
//  - HŘEBÍNEK NA PLÁŠTI (18. 12.): u1 nR3 dojezd utnutý v rohu nechal mezi vrstvami
//    hřebínek nosu 0,34 mm → u kulaté se nad 0,1 mm neutíná (faceCornerCusp).
//  - OBLOUK DOJEZDU U DRŽÁKU (18. 12.): u8 RD dojezd po zaoblení R16 protnul mez
//    držáku a zahodil se celý → klín 0,16 mm; oblouk se teď usekne (holderGuard.js).
//  - ČEP U OSY VJ (18. 12.): přejezd za osu měl strop 2 × R = 1,6 mm, VJ potřebuje ~3 mm
//    → strop max(2 × R, 3 mm) (face/axisOvertravel.js).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';

const ROOT = join(__dirname, '..');
const PROJ = join(ROOT, 'tests', 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');
const knife = (id) => (/^nR\d$/.test(id) ? buildNarrowKnife({ kind: 'round', radius: +id[2] }) : buildIsoKnife(id, {}));

/** Výpis kontroly → { varianta → { kategorie ✗ → počet, neoznačené řádky } }. */
function parse(out) {
  const res = {};
  let cur = null;
  for (const l of out.split('\n')) {
    const h = /^══ (\S+)\.camprog/.exec(l);
    if (h) { cur = res[h[1]] = { cats: {}, unmarked: [] }; continue; }
    if (!cur) continue;
    let m;
    if ((m = /^ {2}✗ (.*): (\d+)/.exec(l))) cur.cats[m[1]] = +m[2];
    else if (/^ {6}\S/.test(l) && !/\[/.test(l)) cur.unmarked.push(l.trim());
  }
  return res;
}

describe('průchod nožů čelně: úseky odlitku', () => {
  it('kolize úzkého držáku, X min, mez rozsahu a dojezdy vzduchem', () => {
    const cases = [['u2', 2, 'nR3'], ['u6', 6, 'nR3'], ['u3', 3, 'DJ'], ['u6', 6, 'CL'], ['u5', 5, 'SB'], ['u7', 7, 'CL'],
      ['u5', 5, 'DN'], ['u8', 8, 'DN'], ['u1', 1, 'DN'], ['u6', 6, 'DN'], ['u7', 7, 'DN'], ['u6', 6, 'CB'], ['u1', 1, 'CB'], ['u1', 1, 'SB'], ['u1', 1, 'DJ'], ['u1', 1, 'TG'], ['u9', 9, 'DJ'], ['u9', 9, 'DN'], ['u10', 10, 'RD'], ['u10', 10, 'CB'], ['u10', 10, 'SB'],
      ['u8', 8, 'CL'], ['u8', 8, 'WL'], ['u8', 8, 'DJ'], ['u8', 8, 'VJ'], ['u1', 1, 'RD'], ['u7', 7, 'RD'], ['u1', 1, 'nR5'],
      ['u1', 1, 'nR3'], ['u8', 8, 'RD'], ['u1', 1, 'VJ']];
    const dir = mkdtempSync(join(tmpdir(), 'skica-face-'));
    try {
      const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
      const files = cases.map(([u, s, id]) => {
        const q = partProg(prog, s);
        const k = knife(id);
        q.params = { ...q.params, ...k.tool, toolName: k.name, roughingStrategy: 'face' };
        const f = join(dir, `f-${u}-${id}.camprog`);
        writeFileSync(f, JSON.stringify(q));
        return f;
      });
      const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), '--all', ...files],
        { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      expect(r.status, r.stderr).toBe(0);
      const res = parse(r.stdout);
      for (const [u, , id] of cases) {
        const v = res[`f-${u}-${id}`];
        expect(v, `f-${u}-${id}`).toBeTruthy();
        expect(v.cats['P2 kolize'] || 0, `f-${u}-${id} kolize`).toBe(0);
        expect(v.cats['P3 tříska větší než ap'] || 0, `f-${u}-${id} tříska`).toBe(0);
        expect(v.unmarked, `f-${u}-${id}`).toEqual([]);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 600000);
});
