// @vitest-environment happy-dom
// Export SVG: výplně a šrafy (objekty `fill`) – dřív se do SVG nedostaly vůbec.
import 'fake-indexeddb/auto';
import { it, expect, beforeAll } from 'vitest';
import { installUiDom } from './helpers/uiDom.mjs';

let buildSvgFills;
beforeAll(async () => {
  installUiDom();
  ({ buildSvgFills } = await import('../js/storage/svgFills.js'));
});

const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
const hole = [{ x: 3, y: 3 }, { x: 7, y: 3 }, { x: 7, y: 7 }, { x: 3, y: 7 }];

it('plná výplň: path se smyčkami, evenodd, průhlednost, osa Y obrácená', () => {
  const { grp, bounds } = buildSvgFills(document, [{ type: 'fill', loops: [square, hole], color: '#ff0000', alpha: 0.5 }]);
  const p = grp.querySelector('path');
  expect(p.getAttribute('fill')).toBe('#ff0000');
  expect(p.getAttribute('fill-opacity')).toBe('0.5');
  expect(p.getAttribute('fill-rule')).toBe('evenodd');
  expect(p.getAttribute('d')).toContain('M0 0 L10 0 L10 -10 L0 -10 Z');
  expect(p.getAttribute('d').match(/M/g)).toHaveLength(2);
  expect(bounds).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 });
});

it('šrafa: čáry ořezané clipPath se smyčkami; cross = dva směry', () => {
  const { grp } = buildSvgFills(document, [{ type: 'fill', loops: [square], color: '#00f', hatch: { angle: 'cross', step: 2 } }]);
  const clip = grp.querySelector('clipPath');
  expect(clip).toBeTruthy();
  const lines = [...grp.querySelectorAll('path')].find(p => p.getAttribute('clip-path'));
  expect(lines.getAttribute('clip-path')).toBe(`url(#${clip.getAttribute('id')})`);
  expect(lines.getAttribute('fill')).toBe('none');
  expect((lines.getAttribute('d').match(/M/g) || []).length).toBeGreaterThan(10);
});

it('bez výplní: prázdná skupina a bounds null', () => {
  const r = buildSvgFills(document, [{ type: 'line', x1: 0, y1: 0, x2: 1, y2: 1 }]);
  expect(r.bounds).toBeNull();
  expect(r.grp.childNodes.length).toBe(0);
});
