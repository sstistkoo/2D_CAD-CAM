// Pravidlo 3: hlubší vrstva nesmí jet pod vrstvou, kterou generátor vynechal
// (držák / kolmý vjezd). Odlitek uživatele 9. 12. 2026, úsek zleva přes kapsu
// Z 140…207: vrstvy X22,5 a X18,5 vypadly a vrstva X14,5 jela pod nimi až
// ke stěně polotovaru — tříska 12 mm při ap 4, rampa další vrstvy 6,6 mm.
// ops/long/skippedLayerClip.js. Od 9. 12. vrstvy začínají u prvního materiálu
// (ops/long/airStart.js): X22,5 a X18,5 se obrobí, vypadne jen jedna rampa.
// Od 11. 12. (ops/long/deferSplit.js) jede uzavírací krok řetězu X7,856 za
// svým řetězem a nevypadne — pod vynechanou vrstvou tu nejede nic. Pojistku
// hlídá díl lathe-left-skipped-layer-dn (odlitek, úsek 7 zleva, PDNNN).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile, runCamProg } from './helpers/camHeadless.mjs';
import { readFileSync } from 'fs';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-left-pocket-under-skipped.camprog');

describe('vrstva pod vynechanou vrstvou (zleva, kapsa odlitku)', () => {
  it('uzavírací krok X7,856 jede za vrstvou X10,529', async () => {
    const r = await runCamProgFile(FIX);
    const L = String(r.gcode).split('\n');
    const l10 = L.findIndex(l => /G1 X10\.529 /.test(l));
    const close = L.findIndex(l => /G1 X7\.856 /.test(l));
    expect(l10).toBeGreaterThan(0);
    expect(close).toBeGreaterThan(l10);
    // Od 9. 12. (airStart.js) začínají vrstvy X22,529 a X18,529 u materiálu
    // (Z~193) místo u levé stěny kapsy — vjezd se tam vejde a nevypadnou.
    for (const x of [22.529, 18.529]) {
      const p = r.calc.passes.find(q => q.type === 'long' && Math.abs(q.x - x) < 0.01);
      expect(p, 'vrstva X' + x).toBeTruthy();
      expect(Math.min(p.zStart, p.zEnd)).toBeGreaterThan(190);
    }
  }, 300000);

  it('kontrola pravidel: tříska nikde víc než ap, bez posuvu vzduchem', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P3 tříska větší než ap: 0/);
    expect(r.stdout).toMatch(/P5 posuv vzduchem: 0/);
  }, 300000);

  // Od 22. 12. 2026 uzavírací krok X7,734 (rampa od Z200) na dílu
  // lathe-left-skipped-layer-dn nevydá už kontrola držáku (24,3 mm² ve
  // skutečném polotovaru, roughLong.js `closeRamp`) — dřív ho zkrátila až pojistka.
  it('uzavírací krok, kde držák narazí, se nevydá (odlitek, úsek 7, PDNNN)', async () => {
    const r = await runCamProgFile(join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-left-skipped-layer-dn.camprog'));
    expect(r.calc.passes.some(q => q.type === 'long' && Math.abs(q.x - 7.734) < 0.01)).toBe(false);
  }, 300000);

  it('pojistka: průchod pod vynechanou vrstvou se nahlásí (odlitek ap 6, úsek 6, DNMG zleva)', async () => {
    const prog = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog'), 'utf8'));
    for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: 6, allowanceX: 0.3, allowanceZ: 0.3 });
    const q = partProg(prog, 6), k = buildIsoKnife('DN', {});
    q.params = { ...q.params, ...k.tool, toolName: k.name };
    const r = await runCamProg(q);
    const w = (r.errors || []).find(e => e && /^Vynechaná vrstva:/.test(e.msg));
    expect(w, JSON.stringify(r.errors)).toBeTruthy();
    expect(Array.isArray(w.zones)).toBe(true);
  }, 300000);
});
