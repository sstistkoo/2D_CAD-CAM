// Cik cak (pravidlo 20): blok polotovaru ZA KONCEM DÍLU (uživatel 6. 12. 2026).
// round-r10-face-small-fillet s úzkým držákem SRDPN a strategií Cik cak: díl
// končí čelem v Z0 (X0–20), odlitek pokračuje do Z −5. Čára zanoření z rohu dílu
// sjede pod 45° a vrstvy za čelem celé „snědla" rampa — obracení vrstev je
// přeskočilo (tělo kratší než 0,5 mm) a blok až 20 mm zůstal stát. Teď se vezme
// obrácenými vrstvami ze vzduchu ke stěně až k ose (ops/zigzagReverse.js).
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { narrowHolderProfile, narrowHolderWidth } from '../js/calculators/narrowHolders.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('cik cak — blok polotovaru za koncem dílu', () => {
  it('round-r10-face-small-fillet, úzký držák: za čelem dílu nic nezůstane, pravidla drží', () => {
    const prog = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/cam-cases/round-r10-face-small-fillet.camprog'), 'utf8'));
    prog.params.roughingStrategy = 'zigzag';
    prog.params.holderProfile = narrowHolderProfile(prog.params);
    prog.params.holderWidth = narrowHolderWidth(prog.params);
    const dir = mkdtempSync(join(tmpdir(), 'skica-zz-'));
    try {
      const f = join(dir, 'small-fillet-zigzag-narrow.camprog');
      writeFileSync(f, JSON.stringify(prog));
      const out = execFileSync(process.execPath, [join(ROOT, 'scripts/cam_rules_check.mjs'), f, '--all'],
        { encoding: 'utf8', maxBuffer: 1 << 24 });
      // Dřív: „Z -4.8…-0.3: až 20.02 mm nad přídavkem" (celý blok za čelem)
      expect(out).not.toMatch(/Z -[\d.]+…-[\d.]+: až/);
      // Dřív i „Z 20.3…36.8: až 1.75" — vrstva X18,007 po mělkém dně vedle úzké
      // drážky se zahodila jako „pod offsetem" (dropUnderOffset, ops/zigzagValley.js).
      // Zbytek na dně smí zůstat jen se značkou (pás držáku u čela vpravo).
      expect(out).not.toMatch(/^ {6}Z [-\d.]+…[-\d.]+: až [\d.]+ mm nad přídavkem$/m);
      expect(out).toMatch(/✓ P2 kolize: 0/);
      expect(out).toMatch(/✓ P3 tříska větší než ap: 0/);
      expect(out).toMatch(/✓ P5 posuv vzduchem: 0/);
      // Dokončení sjede po vyhrubovaném čele svisle (výjimka pravidla 20 z pravidla 15)
      expect(out).toMatch(/✓ P6 zanoření strměji než dovoleno: 0/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180000);
});
