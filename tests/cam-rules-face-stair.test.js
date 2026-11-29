// cam_rules_check P3: schod na čelní stěně (audit CAM 29. 11. 2026).
// „Hrub. bez schodků" bez „i u čelního" (`noStepRoughingFace`) vynechá dojezd
// po stěně, která stoupá víc do X než do Z (`isFaceLeadOut`, openPass.js) —
// vrstva odskočí a schod zůstane čelní operaci / dokončování. part-12 Z215–219:
// se zapnutou volbou zbytky zmizí; kontrola je značí jako volbu uživatele.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (f) => execFileSync(process.execPath, [join(ROOT, 'scripts/cam_rules_check.mjs'), join(ROOT, f)],
  { encoding: 'utf8', maxBuffer: 1 << 24 });

describe('cam_rules_check P3 — schod na čelní stěně', () => {
  it('part-12: schody na strmé stěně Z215–219 jsou označené volbou „i u čelního"', () => {
    const out = run('tests/fixtures/cam/part-12-zleva-step.camprog');
    expect(out).toMatch(/Z 215\.3…216\.8: až [\d.]+ mm nad přídavkem {2}\[schod čelní stěny/);
    expect(out).toMatch(/z toho schod na čelní stěně při vypnutém „bez schodků i u čelního“ \(volba uživatele\): [1-9]/);
  }, 120000);

  // Roh čela u osy (audit 29. 11. 2026): čelo dílu sjíždí do osy na Z346,37,
  // proužek u osy dobírá dokončení do X0 / čelní operace.
  it('part-22: proužek u osy podél čela Z346,8–347 je „roh čela u osy"', () => {
    const out = run('tests/fixtures/cam/part-22-round-r10.camprog');
    expect(out).toMatch(/Z 346\.8…347\.0: až [\d.]+ mm nad přídavkem {2}\[roh čela u osy/);
  }, 120000);
});
