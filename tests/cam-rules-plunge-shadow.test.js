// cam_rules_check P3: stín čáry zanoření za hranou polotovaru (audit CAM
// 28. 11. 2026, pravidla 6 a 14 „co leží pod mezní čarou hotové kontury,
// zůstává"). Generátor čáru zanoření uřízne, kde vyjde z polotovaru, a
// hranice hrubování odtud spadne svisle na dno. Karusel (PSBNR 15°): odlitek
// v kapse r306–558 leží 2–4 mm pod čarou od hrany obvodu a program pod ni
// nejede — zbytek se označí „pod hranicí hrubování" (počet porušení beze
// změny). Kde pod čarou jede další úsek, prodloužení neplatí (part-22:
// zbytek Z175–220 zůstává „varování: držák").
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (f) => execFileSync(process.execPath, [join(ROOT, 'scripts/cam_rules_check.mjs'), join(ROOT, f)],
  { encoding: 'utf8', maxBuffer: 1 << 24 });

describe('cam_rules_check P3 — stín čáry zanoření', () => {
  it('karusel: kapsa pod čarou 15° od obvodu je pod hranicí hrubování', () => {
    const out = run('tests/fixtures/cam-cases/carousel-rim-side-touch.camprog');
    expect(out).toMatch(/Z 306\.0…558\.3: až [\d.]+ mm nad přídavkem {2}\[pod hranicí hrubování\]/);
  }, 120000);

  it('part-15: klín pod řetězem ramp + pás u bossu (držák) — zbytek Z145–195 je označený', () => {
    // Stín ramp programu (Z173 → 146) vysvětlí klín, párování se zónou bere
    // jen zbytek, který hranice nevysvětlí (pás Z175–195 hlásí držák).
    const out = run('tests/fixtures/cam/part-15-finish-zprava.camprog');
    expect(out).toMatch(/Z 145\.5…194\.7: až [\d.]+ mm nad přídavkem {2}\[varování: držák\]/);
  }, 120000);

  it('range-chain-insert-shadow: řetěz ramp z ruční meze — klín Z282–330 je pod hranicí', () => {
    // První rampa začíná na Z330,35 za mezí rozsahu; stín ramp programu se
    // mezí ručního rozsahu neořezává (rampa je skutečný pohyb).
    const out = run('tests/fixtures/cam/range-chain-insert-shadow.camprog');
    expect(out).toMatch(/Z 281\.9…330\.1: až [\d.]+ mm nad přídavkem {2}\[pod hranicí hrubování\]/);
  }, 120000);

  it('range-chain-steep-face: roh u paty čela pod koncem řetězu ramp je pod hranicí', () => {
    const out = run('tests/fixtures/cam/range-chain-steep-face.camprog');
    expect(out).toMatch(/Z 145\.6…172\.4: až [\d.]+ mm nad přídavkem {2}\[pod hranicí hrubování\]/);
  }, 120000);

  it('range-end-leadout: vrstvy pod vjezdem ohlášené jako vynechané zůstávají „bez vjezdu"', () => {
    const out = run('tests/fixtures/cam/range-end-leadout.camprog');
    expect(out).toMatch(/Z 196\.3…203\.3: až [\d.]+ mm nad přídavkem {2}\[varování: bez vjezdu\]/);
  }, 120000);

  it('part-22: pod čarou jede další úsek — zbytek zůstává u varování držáku', () => {
    const out = run('tests/fixtures/cam/part-22-round-r10.camprog');
    const line = out.split('\n').find(l => /Z 17\d\.\d…22\d\.\d: až/.test(l));
    expect(line).toBeTruthy();
    expect(line).toMatch(/\[varování: držák\]/);
  }, 120000);
});
