// @vitest-environment happy-dom
// Kalkulačka Oblouk: oblouk přes 180° má u R- poznámku, že Fanuc soustruh
// záporné R neumí (řádek s I K je správně); do 180° poznámka není.
import 'fake-indexeddb/auto';
import { it, expect, beforeAll } from 'vitest';
import { installUiDom } from './helpers/uiDom.mjs';

let arc;
beforeAll(async () => {
  installUiDom();
  arc = await import('../js/calculators/arc.js');
});

function code(size) {
  document.querySelectorAll('.calc-overlay').forEach(o => o.remove());
  arc.openArcCalc();
  document.querySelector('[data-tab="ends"]')?.click();
  const q = (id) => document.querySelector('[data-id="' + id + '"]');
  for (const [k, v] of [['zs', '0'], ['xs', '100'], ['ze', '-20'], ['xe', '140'], ['Re', '15']]) q(k).value = v;
  q('size').value = size;
  q('Re').dispatchEvent(new Event('input', { bubbles: true }));
  return document.getElementById('arcCode').textContent;
}

it('přes 180°: R- + poznámka pro Fanuc; do 180°: bez poznámky', () => {
  const big = code('large');
  expect(big).toMatch(/R-15/);
  expect(big).toMatch(/Fanuc/);
  const small = code('small');
  expect(small).toMatch(/R15/);
  expect(small).not.toMatch(/Fanuc/);
});
