// Průchod nožů na karuselu (scripts/lib/camSweepCarousel.mjs, 12. 12. 2026).
// Úsek soustruhu se převede na díl karuselu „po X", jehož výpočet v
// prohozených osách je zase ten úsek. Ověří se:
//  - kontrola pravidel měří u karuselu i meze X (rozsah výšky stroje) — dřív
//    hlásila zbytek pod X min jako chybějící vrstvu (17 mm na úseku 3);
//  - hlášení klínu u začátku rozsahu (pravidlo 11) se pozná i s prohozenými
//    písmeny os („Začátek 📐 rozsahu X");
//  - reálný G-kód (X ↔ Z, G2 ↔ G3) je bod po bodu prohozený výpočet.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { carouselConverter, swapConsistency } from '../scripts/lib/camSweepCarousel.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';

const ROOT = join(__dirname, '..');
const PROJ = join(ROOT, 'tests', 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

describe('průchod nožů: úsek odlitku na karuselu', () => {
  it('úsek 3 nožem PDNNN: klín u hranice nahlášen, G-kód = prohozený výpočet', async () => {
    const toCarousel = await carouselConverter(ROOT);
    const lathe = partProg(JSON.parse(readFileSync(PROJ, 'utf8')), 3);
    const k = buildIsoKnife('DN', {});
    lathe.params = { ...lathe.params, ...k.tool, toolName: k.name };
    const q = toCarousel(lathe);
    expect(q.params.machineStructure).toBe('carousel');
    const dir = mkdtempSync(join(tmpdir(), 'skica-car-'));
    try {
      const f = join(dir, 'k-u3-DN.camprog');
      writeFileSync(f, JSON.stringify(q));
      const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), f, '--all'],
        { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toMatch(/karusel po X/);
      expect(r.stdout).toMatch(/P2 kolize: 0/);
      expect(r.stdout).toMatch(/\[varování: hranice\]/);
      const unmarked = r.stdout.split('\n').filter(l => /^ {6}(Z |N\d+:)/.test(l) && !/\[/.test(l));
      expect(unmarked).toEqual([]);
      expect(await swapConsistency(ROOT, [f])).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 300000);

  it('úsek se stropem kroku X max (depthCap) se nepřevádí', async () => {
    const toCarousel = await carouselConverter(ROOT);
    const lathe = partProg(JSON.parse(readFileSync(PROJ, 'utf8')), 5);
    expect(lathe.xLimits.depthCap).toBe(true);
    expect(toCarousel(lathe)).toBeNull();
  });
});
