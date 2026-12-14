// Čelně: přední část neutrálního držáku (pravidlo 2, ops/face/holderFront.js).
// Odlitek uživatele, kotouč před čelem Z−8,5…0 čelně zleva nožem SRDCN na
// polotovaru po 10 úsecích: první vrstva jela na osu a přední část držáku
// projela neobrobeným polotovarem dalších vrstev (validátor 9 kolizí).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { readFileSync } from 'fs';
import { holderFrontProfile } from '../js/calculators/cam/ops/face/holderFront.js';

const ROOT = join(import.meta.dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-left-casting-face-neutral-holder.camprog');

describe('čelně: přední část držáku', () => {
  it('neutrální SRDCN má profil před hrotem, upichovák ne', () => {
    const p = JSON.parse(readFileSync(FIX, 'utf8')).params;
    const h = holderFrontProfile(p);
    expect(h).not.toBeNull();
    expect(h.reach).toBeGreaterThan(h.insFront);
    const part = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'cam', 'part-18-parting-90-ramp.camprog'), 'utf8')).params;
    expect(holderFrontProfile(part)).toBeNull();   // čepel končí v rovině plátku
  });
  it('čelně zleva SRDCN: bez kolize držáku, zkrácení se nahlásí', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX, '--all'],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/✓ P2 kolize: 0/);
    // Zbytek pod zkrácenými vrstvami vysvětluje varování držáku.
    expect(r.stdout).toMatch(/\[varování: držák\]/);
    // Rozsah Z se čelně uplatní i v kontrole (14. 12. 2026): dřív „Z 30,8…50,3:
    // 104 mm" za rozsahem a pás u meze, kam kulatá R6 obrysem nesmí.
    const bad = r.stdout.split('\n').filter(l => /^ {6}(Z |N\d+:)/.test(l) && !/\[/.test(l));
    expect(bad).toEqual([]);
  }, 300000);
});
