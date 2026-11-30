// @vitest-environment happy-dom
// Převodník: rozepsaný výraz / TPI 0 nesmí do druhého pole zapsat NaN / Infinity.
// Hmotnost: komolý kužel s d = 0 (plný kužel) se spočítá.
import 'fake-indexeddb/auto';
import { it, expect, beforeAll } from 'vitest';
import { installUiDom } from './helpers/uiDom.mjs';

let calcs;
beforeAll(async () => {
  installUiDom();
  calcs = await import('../js/cnc-calcs.js');
});
const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };

it('převodník: neplatný vstup → prázdné druhé pole', () => {
  calcs.openConvertCalc();
  const q = (id) => document.querySelector('[data-conv="' + id + '"]');
  type(q('mm'), '25.4');
  expect(q('inch').value).toBe('1');
  type(q('tpi'), '0');
  expect(q('pitch').value).toBe('');
  type(q('ra'), '1.6');
  expect(q('rz').value).toBe('6.4');
  document.querySelectorAll('.calc-overlay').forEach(o => o.remove());
});

it('hmotnost: plný kužel (d = 0)', () => {
  calcs.openWeightCalc();
  const q = (id) => document.querySelector('[data-id="' + id + '"]');
  type(q('wShape'), 'cone');
  type(q('wD'), '20');
  type(q('wd'), '0');
  type(q('wL'), '30');
  const res = document.getElementById('wResult').textContent;
  expect(res).toMatch(/kg/);
  expect(res).toMatch(/3[.,]14 cm/);   // π/12·30·20² = 3141,6 mm³
});
