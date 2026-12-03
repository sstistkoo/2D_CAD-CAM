// Schod od držáku si pamatuje jen to, co opravdu stojí (kontrola 3. 12. 2026).
// Natočená PCLNR na long-pclnr-valley ubírá náběžnou hranou i materiál nad svou
// vrstvou (řezná část sahá 3,7 mm před špičku ve výšce 10,6 mm). Schodová
// podmínka si ale klíny vyšších vrstev pamatovala celé, takže konce vrstev u
// levé stěny Z237–252 ustupovaly o ~0,4 mm na vrstvu a u stěny zůstal klín
// 11,6 mm — přitom validátor (postupný model materiálu) kolizi bez ní neviděl.
// Teď hlubší průchody plátky schodu nad sebou zkracují (toolEnvelope.js
// `noteMainEnd`), mez pro držák zůstává přísná.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runCamProg } from './helpers/camHeadless.mjs';
import { validateToolpath } from '../js/calculators/cam/collisionValidator.js';
import { makeHolderClamp } from '../js/calculators/cam/toolEnvelope.js';

const FILE = join(__dirname, 'fixtures', 'cam-cases', 'long-pclnr-valley.camprog');
const code = (l) => l.replace(/^\s*N\d+\s*/, '').replace(/;.*$/, '').trim();

describe('schod od držáku: klíny vyšších vrstev se ubírají', () => {
  it('long-pclnr-valley: vrstva X30,545 končí u stěny (dřív Z243,592), držák bez kolize', async () => {
    const r = await runCamProg(JSON.parse(readFileSync(FILE, 'utf8')));
    const L = r.gcode.split('\n').map(code);
    const i = L.indexOf('G0 X30.545');
    expect(i).toBeGreaterThan(0);
    const end = parseFloat(L[i + 1].match(/^G1 Z(-?[\d.]+)/)[1]);
    expect(end).toBeLessThan(243.0);
    // Držák ani o kousek v materiálu (tolerance 0,01 mm² místo výchozích 0,5).
    const iss = validateToolpath(r.calcSim.simPath, r.params, r.calcSim.stockPathSegments,
      { maxIssues: 50, tolerance: 0.01, shrink: 0 });
    expect(iss.filter((s) => s.kind === 'holder')).toEqual([]);
  }, 300000);

  it('průchod, který klínem projel, schod zkrátí; průchod, který začal za ním, ne', async () => {
    const r = await runCamProg(JSON.parse(readFileSync(FILE, 'utf8')));
    const mk = () => makeHolderClamp(r.params, r.calc.offsetPath, { stockPathSegments: r.calc.stockPathSegments });
    // Klín vrstvy o 4 výš (X40,545 konec Z239,82) — drží hlubší vrstvu X30,545.
    const a = mk();
    a.noteMainEnd(40.545, 43.045, 239.82, Infinity, true);
    const strict = a(30.545, 272, 200, { mainStair: true });
    // Mezivrstva X38,045 projela zprava až na Z240,49 → náběžná hrana klín ubrala.
    const b = mk();
    b.noteMainEnd(40.545, 43.045, 239.82, Infinity, true);
    b.noteMainEnd(38.045, 40.545, 240.49, 268.5, false);
    expect(b(30.545, 272, 200, { mainStair: true })).toBeLessThan(strict - 0.3);
    // Mezivrstva, která začala až vlevo od schodu (Z230), nic neubrala.
    const c = mk();
    c.noteMainEnd(40.545, 43.045, 239.82, Infinity, true);
    c.noteMainEnd(38.045, 40.545, 220, 230, false);
    expect(c(30.545, 272, 200, { mainStair: true })).toBeCloseTo(strict, 6);
  }, 300000);
});
