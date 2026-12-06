// cam_rules_check P3: osamělý vzorek u kraje hranice hrubování (audit CAM 6. 12. 2026).
// Dosah po hranici hrubování je v mřížce po 0,25 mm. Zbytek, ve kterém hranice
// nevysvětlí jen jeden vzorek a sousední bod mřížky ano, je kraj dosahu mezi body
// mřížky — značí se „pod hranicí hrubování" (počty porušení se nemění).
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (f) => execFileSync(process.execPath, [join(ROOT, 'scripts/cam_rules_check.mjs'), join(ROOT, f)],
  { encoding: 'utf8', maxBuffer: 1 << 24 });

describe('cam_rules_check P3 — osamělý vzorek u kraje hranice hrubování', () => {
  it('round-r10-left: vzorek na svislé hraně čela Z −0,5 je označený', () => {
    const out = run('tests/fixtures/cam-cases/round-r10-left-full-steps.camprog');
    expect(out).toMatch(/Z -0\.5…-0\.5: až [\d.]+ mm nad přídavkem {2}\[pod hranicí hrubování\]/);
    // Pás držáku 1 mm a víc zůstává pásem držáku (sousední bod mřížky ho nesmí schovat)
    expect(out).toMatch(/Z 138\.0…171\.3: až [\d.]+ mm nad přídavkem {2}\[varování: držák\]/);
  }, 120000);

  it('part-10: vzorek u začátku hranice Z59,0 je označený', () => {
    const out = run('tests/fixtures/cam/part-10-zapich-casting.camprog');
    expect(out).toMatch(/Z 59\.0…59\.7: až [\d.]+ mm nad přídavkem {2}\[pod hranicí hrubování\]/);
  }, 120000);
});
