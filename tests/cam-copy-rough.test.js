// Kopírovací hrubování (pravidlo 23, docs/cam-pravidla.md; 7. 12. 2026):
// průchody souběžně s konturou posunuté o k × ap. Díly z fixtures se
// přepnou na „≈ Kopírovací“ a projdou kontrolou pravidel: žádná kolize
// držáku (P2), tříska ≤ ap (P3), žádný posuv vzduchem (P5), zanoření (P6).
// Přepínač je výchozí vypnutý — fixtures bez volby jedou dál podélně.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { risingFaces, cuttingRuns, dropFoldBacks } from '../js/calculators/cam/ops/copyRough.js';
import { splitThickChip } from '../js/calculators/cam/ops/copyRoughChip.js';
import { polyDifference, toolSweep } from '../js/geom/geomCore.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = mkdtempSync(join(tmpdir(), 'skica-copy-'));

function asCopy(rel) {
  const j = JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
  j.params.roughingStrategy = 'copy';
  const out = join(TMP, rel.split('/').pop());
  writeFileSync(out, JSON.stringify(j));
  return out;
}

function rulesCheck(file) {
  return execFileSync(process.execPath, [join(ROOT, 'scripts/cam_rules_check.mjs'), file], { encoding: 'utf8', maxBuffer: 1 << 24 });
}

describe('kopírovací hrubování — kontrola pravidel', () => {
  for (const rel of [
    'tests/fixtures/cam/holder-casting-slanted-face.camprog',   // držák u šikmého čela
    'tests/fixtures/cam/part-11-zleva-casting.camprog',         // zleva (zrcadlo v Z)
    'tests/fixtures/cam-cases/round-r10-plunge-chain-end.camprog', // kulatá destička
    'tests/fixtures/cam-cases/carousel-zigzag-wall-steps.camprog',  // karusel po X (prohozené osy)
    'tests/fixtures/cam-cases/carousel-pocket-buried-corner.camprog', // karusel, polygon, kapsa
    'tests/fixtures/cam-cases/carousel-face-swap-xz.camprog',       // karusel, výjezd podél stěny (držák)
    'tests/fixtures/cam-cases/carousel-zigzag-valley.camprog',      // karusel, výjezd: tělo destičky u kusu zbytku → uhnout v Z
    'tests/fixtures/cam-cases/carousel-rim-side-touch.camprog',     // karusel, sjezd místem, které vzalo tělo destičky
    // ✂ Po úsecích: polotovar po předchozím úseku (snímek stavu úseku)
    'tests/fixtures/cam-copy/section-polygon-groove-spike.camprog',    // bodec ekvidistanty v drážce
    'tests/fixtures/cam-copy/section-long-pclnr-holder-sweep.camprog', // držák podél hrany zbytku
  ]) {
    it(rel.split('/').pop(), () => {
      const out = rulesCheck(asCopy(rel));
      expect(out).toMatch(/CELKEM porušení: 0/);
    }, 120000);
  }
});

describe('kopírovací hrubování — pomocné funkce', () => {
  it('stoupající čelo strměji než 45° se najde, mírný svah ne', () => {
    const sp = [];
    for (let z = 20; z >= 10; z -= 0.5) sp.push({ x: 10, z });           // válec
    for (let x = 10.5; x <= 15; x += 0.5) sp.push({ x, z: 10 });         // čelo (svisle od osy)
    for (let z = 9.5; z >= 0; z -= 0.5) sp.push({ x: 15 + (10 - z) * 0.3, z }); // mírný svah
    const f = risingFaces(sp);
    expect(f.length).toBe(1);
    expect(sp[f[0][0]].x).toBeCloseTo(10, 6);
    expect(sp[f[0][1]].x).toBeCloseTo(15, 6);
  });

  it('kus řeže jen tam, kde se nástroj dotkne zbytku (krátký vzduch přemostí)', () => {
    const pts = [];
    for (let z = 0; z <= 20; z += 0.5) pts.push({ x: 5, z });
    const touch = (p) => (p.z >= 2 && p.z <= 8) || (p.z >= 9 && p.z <= 12);
    const runs = cuttingRuns(pts, touch, () => true);
    expect(runs.length).toBe(1);   // mezera 1 mm < 3 mm → jeden průchod
    expect(runs[0][0].z).toBeCloseTo(1.5, 6);
    expect(runs[0][runs[0].length - 1].z).toBeCloseTo(12.5, 6);
  });

  it('bodec ekvidistanty (tam a zpět po přímce) se odstraní', () => {
    const P = (a) => a.map(([x, z]) => ({ x, z }));
    const r = dropFoldBacks(P([[40, 170], [36.7, 166], [36.7, 160], [36.7, 151], [36.7, 158], [36.7, 165.6], [39.7, 165.5]]));
    expect(r.map((p) => [p.x, p.z])).toEqual([[40, 170], [36.7, 166], [36.7, 165.6], [39.7, 165.5]]);
    const v = P([[0, 10], [0, 5], [2, 0], [4, 5]]);
    expect(dropFoldBacks(v)).toEqual(v);
  });

  it('tříska tlustší než ap kus přeruší, tenká ne', () => {
    const foot = [{ x: -0.5, z: -0.5 }, { x: 0.5, z: -0.5 }, { x: 0.5, z: 0.5 }, { x: -0.5, z: 0.5 }];
    const run = [{ x: 10, z: 20 }, { x: 10, z: 0 }];
    // Vrstva 1 mm nad dráhou (stopa sahá 0,5 nad nos) — tříska 0,5.
    const thin = [[{ x: 9, z: -5 }, { x: 10.5, z: -5 }, { x: 10.5, z: 25 }, { x: 9, z: 25 }]];
    expect(splitThickChip(run, thin, foot, 2)).toEqual([{ pts: run, first: true }]);
    // Tělo destičky 5 mm nad nosem v bloku zbytku → tříska 5,5 mm → kus
    // se tam přeruší, další kousek potřebuje vlastní vjezd.
    const body = [{ x: -0.5, z: -0.5 }, { x: 5, z: -0.5 }, { x: 5, z: 0.5 }, { x: -0.5, z: 0.5 }];
    const bodyCut = (l, p) => polyDifference(l, toolSweep(body, p)).filter((q) => q.length >= 3);
    const thick = [[{ x: 9, z: 5 }, { x: 16, z: 5 }, { x: 16, z: 10 }, { x: 9, z: 10 }]];
    const parts = splitThickChip(run, thick, body, 2, bodyCut);
    expect(parts.length).toBe(2);
    expect(parts[0].first).toBe(true);
    expect(parts[1].first).toBe(false);
    expect(Math.min(...parts[0].pts.map((p) => p.z))).toBeGreaterThan(9);
    expect(Math.max(...parts[1].pts.map((p) => p.z))).toBeLessThan(6);
  });
});
