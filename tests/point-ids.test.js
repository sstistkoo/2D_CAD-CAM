// Id nových bodů obrysu/polotovaru musí být jedinečná – editor bodů hledá
// bod podle id (kontrola 3. 12. 2026). Dřív `Date.now()` (+ random 0–999
// u průsečíků s čelistmi), takže dvě vložení v téže ms dala stejné id.
import { describe, it, expect } from 'vitest';
import { newPointId } from '../js/calculators/cam/sim/pointIds.js';

describe('newPointId', () => {
  it('opakovaná vložení v jedné smyčce dávají různá id', () => {
    const list = [{ id: 1 }, { id: 2 }];
    for (let i = 0; i < 50; i++) list.push({ id: newPointId(list) });
    expect(new Set(list.map((p) => p.id)).size).toBe(list.length);
  });

  it('větší než id z importu číslovaného od pozdějšího času i přes všechny seznamy', () => {
    const future = Date.now() + 100000;
    const contour = [{ id: future }, { id: future + 1 }];
    const stock = [{ id: future + 100005 }];
    const id = newPointId(contour, stock, undefined);
    expect(id).toBe(future + 100006);
  });

  it('prázdné / chybějící seznamy a nečíselná id → Date.now()', () => {
    const t = Date.now();
    const id = newPointId([], null, [{ id: 'L1' }, {}]);
    expect(id).toBeGreaterThanOrEqual(t);
  });
});
