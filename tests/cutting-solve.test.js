// @vitest-environment happy-dom
// Řezné podmínky: dopočet ze všech dvojic (D z Vc + n, n z Vf / f) a hlášení,
// když tři zadané veličiny jedné rovnice k sobě nesedí.
import 'fake-indexeddb/auto';
import { it, expect, beforeAll, beforeEach } from 'vitest';
import { installUiDom } from './helpers/uiDom.mjs';

let calcs;
beforeAll(async () => {
  installUiDom();
  calcs = await import('../js/cnc-calcs.js');
});
beforeEach(() => {
  document.querySelectorAll('.calc-overlay').forEach(o => o.remove());
  calcs.openCuttingCalc();
});
const q = (id) => document.querySelector('[data-id="' + id + '"]');
const type = (id, v) => { q(id).value = v; q(id).dispatchEvent(new Event('input', { bubbles: true })); };

it('Vc + n → D', () => {
  type('Vc', '200'); type('n', '1273.24');
  expect(+q('D').value).toBeCloseTo(50, 2);
});

it('D + f + Vf → n a Vc', () => {
  type('D', '50'); type('f', '0.2'); type('Vf', '254.648');
  expect(+q('n').value).toBeCloseTo(1273.24, 1);
  expect(+q('Vc').value).toBeCloseTo(200, 1);
});

it('D + Vc + n v rozporu → varování; v souladu → bez varování', () => {
  type('D', '50'); type('Vc', '200'); type('n', '1500');
  expect(document.getElementById('cuttingInfo').textContent).toContain('nesed');
  type('n', '1273.24');
  expect(document.getElementById('cuttingInfo').textContent).not.toContain('nesed');
});
