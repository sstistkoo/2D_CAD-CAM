// @vitest-environment happy-dom
// Závity: NPT podle ASME B1.20.1 (h = 0,8·P, E0 na konci trubky, L2) a
// vůle Acme podle ASME B1.5 (0,010" pro 10+ TPI, 0,020" pro hrubší).
import 'fake-indexeddb/auto';
import { it, expect, beforeAll } from 'vitest';
import { installUiDom } from './helpers/uiDom.mjs';

let calcs;
beforeAll(async () => {
  installUiDom();
  calcs = await import('../js/cnc-calcs.js');
});

/** Detail závitu přes Identifikaci (vnější Ø s tolerancí 0,001). */
function detailFor(D, label) {
  document.querySelectorAll('.calc-overlay').forEach(o => o.remove());
  calcs.openThreadCalc();
  const q = (id) => document.querySelector('[data-id="' + id + '"]');
  q('tIdentTol').value = '0.001';
  q('tIdentD').value = String(D);
  q('tIdentD').dispatchEvent(new Event('input', { bubbles: true }));
  const item = [...document.querySelectorAll('#thrIdentResults .thr-ident-item')].find(el => el.textContent.includes(label));
  expect(item, label).toBeTruthy();
  item.click();
  return document.querySelector('.calc-overlay').textContent;
}

it('1/2" NPT: E0 = 0,75843" (19,264 mm), h = 0,8·P = 1,451 mm, L2 = 0,5337" (13,56 mm)', () => {
  const t = detailFor(21.336, 'NPT 1/2');
  expect(t).toContain('19.264');
  expect(t).toContain('1.451');
  expect(t).toContain('13.56');
});

it('Acme: 1/2"-10 vůle 0,254 mm, 1"-5 vůle 0,508 mm (hloubka 0,5·P + ac)', () => {
  expect(detailFor(12.7, 'Acme 1/2')).toContain((0.5 * 2.54 + 0.254).toFixed(3));     // 1.524
  expect(detailFor(25.4, 'Acme 1"')).toContain((0.5 * 5.08 + 0.508).toFixed(3));      // 3.048
});
