// @vitest-environment happy-dom
// Tepelná roztažnost – nalisování: pod −100 °C upozornění, že α za mrazu klesá
// (lineární model chlazení přeceňuje); nad −100 °C bez něj.
import 'fake-indexeddb/auto';
import { it, expect, beforeAll } from 'vitest';
import { installUiDom } from './helpers/uiDom.mjs';

let th;
beforeAll(async () => {
  installUiDom();
  th = await import('../js/calculators/thermal.js');
});

function fit(ov) {
  document.querySelectorAll('.calc-overlay').forEach(o => o.remove());
  th.openThermalCalc();
  document.querySelector('[data-tab="fit"]').click();
  const q = (id) => document.querySelector('[data-id="' + id + '"]');
  q('d').value = '50'; q('cl').value = '0';
  q('ov').value = String(ov);
  q('ov').dispatchEvent(new Event('input', { bubbles: true }));
  return document.getElementById('thResult').textContent;
}

it('ocel Ø50: přesah 0,08 → chlazení −119 °C s upozorněním; 0,04 → −50 °C bez', () => {
  const deep = fit(0.08);                       // ΔT = 0,08 / (11,5e-6·50) = 139 K
  expect(deep).toContain('−119'.replace('−', '-'));
  expect(deep).toMatch(/hlubokého mrazu/);
  const mild = fit(0.04);                       // ΔT = 70 K → −50 °C
  expect(mild).not.toMatch(/hlubokého mrazu/);
});
