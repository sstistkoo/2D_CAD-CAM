// @vitest-environment happy-dom
// Rámeček exportu PNG/SVG: oblouk v polyline (bulge) se vyboulí za vrcholy –
// dřív se bral jen rozsah vrcholů a PNG oblouk uřízl (kontrola 30. 11. 2026).
import 'fake-indexeddb/auto';
import { it, expect, beforeAll } from 'vitest';
import { installUiDom } from './helpers/uiDom.mjs';

let bb, state;
beforeAll(async () => {
  installUiDom();
  ({ state } = await import('../js/state.js'));
  ({ getObjectsBoundingBox: bb } = await import('../js/storage/exportImage.js'));
});

it('polyline s půlkruhem (bulge 1) nad úsečkou 0..20 sahá do y = 10', () => {
  state.objects = [{ type: 'polyline', layer: 0, closed: false, vertices: [{ x: 20, y: 0 }, { x: 0, y: 0 }], bulges: [-1] }];
  const b = bb();
  expect(b.minX).toBeCloseTo(0, 9);
  expect(b.maxX).toBeCloseTo(20, 9);
  expect(Math.max(Math.abs(b.minY), Math.abs(b.maxY))).toBeCloseTo(10, 9);
});
