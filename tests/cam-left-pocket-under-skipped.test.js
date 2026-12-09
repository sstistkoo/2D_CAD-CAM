// Pravidlo 3: hlubší vrstva nesmí jet pod vrstvou, kterou generátor vynechal
// (držák / kolmý vjezd). Odlitek uživatele 9. 12. 2026, úsek zleva přes kapsu
// Z 140…207: vrstvy X22,5 a X18,5 vypadly a vrstva X14,5 jela pod nimi až
// ke stěně polotovaru — tříska 12 mm při ap 4, rampa další vrstvy 6,6 mm.
// ops/long/skippedLayerClip.js. Od 9. 12. vrstvy začínají u prvního materiálu
// (ops/long/airStart.js): X22,5 a X18,5 se obrobí, vypadne jen jedna rampa.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { runCamProgFile } from './helpers/camHeadless.mjs';

const ROOT = join(__dirname, '..');
const FIX = join(ROOT, 'tests', 'fixtures', 'cam-cases', 'lathe-left-pocket-under-skipped.camprog');

describe('vrstva pod vynechanou vrstvou (zleva, kapsa odlitku)', () => {
  it('hlubší průchod se zkrátí a nahlásí se', async () => {
    const r = await runCamProgFile(FIX);
    const msgs = (r.errors || []).map(e => (typeof e === 'string' ? e : e.msg));
    expect(msgs.some(m => /^Vynechaná vrstva:/.test(m))).toBe(true);
    const w = (r.errors || []).find(e => e && /^Vynechaná vrstva:/.test(e.msg));
    expect(Array.isArray(w.zones)).toBe(true);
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
});
