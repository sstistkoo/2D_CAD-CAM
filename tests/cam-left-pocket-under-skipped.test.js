// Pravidlo 3: hlubší vrstva nesmí jet pod vrstvou, kterou generátor vynechal
// (držák / kolmý vjezd). Odlitek uživatele 9. 12. 2026, úsek zleva přes kapsu
// Z 140…207: vrstvy X22,5 a X18,5 vypadly a vrstva X14,5 jela pod nimi až
// ke stěně polotovaru — tříska 12 mm při ap 4, rampa další vrstvy 6,6 mm.
// ops/long/skippedLayerClip.js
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
    // Žádný průchod pod vynechanými hloubkami nejede za stěnu polotovaru Z196,2.
    for (const p of r.calc.passes) {
      if (p.type === 'long' && p.x < 18) expect(Math.max(p.zStart, p.zEnd)).toBeLessThan(196.3);
    }
  }, 300000);

  it('kontrola pravidel: tříska nikde víc než ap', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), FIX],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/P2 kolize: 0/);
    expect(r.stdout).toMatch(/P3 tříska větší než ap: 0/);
  }, 300000);
});
