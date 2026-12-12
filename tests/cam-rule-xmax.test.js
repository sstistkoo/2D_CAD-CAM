// Kontrola pravidla 12 (scripts/lib/camRuleXMax.mjs): řezný pohyb nad 📐 X max.
import { describe, it, expect } from 'vitest';
import { makeXMaxCheck } from '../scripts/lib/camRuleXMax.mjs';

// Projede dráhu jako cam_rules_check: note() jen pro posuvy.
const run = (pts, o) => {
  const chk = makeXMaxCheck(o);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (b.type !== 'G0') chk.note(i, a, b, a.type, pts[i + 1] ? pts[i + 1].type : null);
  }
  return chk.found;
};
const P = (type, x, z) => ({ type, x, z });

// Odlitek, úsek 5 (strop 28,702): rampa z povrchu nad stropem na vrstvu 27,566.
const ramp = [P('G0', 50, 0), P('G0', 33.5, 0), P('G1', 31.7, 0), P('G1', 27.566, -2.7), P('G1', 27.566, -9), P('G1', 29.566, -7), P('G0', 50, -7)];
// Vrstva nad stropem (u5-DN před opravou uzavíracího kroku řetězu ramp).
const layer = [P('G0', 50, 80), P('G0', 30.087, 80), P('G1', 30.087, 40), P('G1', 32.087, 42), P('G0', 50, 42)];

describe('P12 řez nad X max', () => {
  it('nájezd v úseku „po předchozím" je označený, jinde chyba', () => {
    const ap = run(ramp, { xMax: 28.702, afterPrev: true });
    expect(ap.length).toBe(2);
    expect(ap.every(q => q.mark)).toBe(true);
    const plain = run(ramp, { xMax: 28.702 });
    expect(plain.length).toBe(2);
    expect(plain.some(q => q.mark)).toBe(false);
  });
  it('vrstva, která pod strop nesjede, je chyba i po předchozím úseku', () => {
    const f = run(layer, { xMax: 28.702, afterPrev: true });
    expect(f.length).toBeGreaterThan(0);
    expect(f.some(q => q.mark)).toBe(false);
  });
  it('odskok a přísun v X na strop se nepočítá', () => {
    const p = [P('G0', 50, 0), P('G0', 30, 0), P('G1', 28.5, 0), P('G1', 28.5, -9), P('G1', 30.5, -7), P('G0', 50, -7)];
    expect(run(p, { xMax: 28.702 })).toEqual([]);
  });
  it('řez nad stropem po dosednutí pod něj je chyba', () => {
    const p = [P('G0', 50, 0), P('G0', 30, 0), P('G1', 28, 0), P('G1', 28, -5), P('G1', 30, -7), P('G1', 30, -12), P('G0', 50, -12)];
    const f = run(p, { xMax: 28.702, afterPrev: true });
    expect(f.length).toBe(2);
    expect(f.some(q => q.mark)).toBe(false);
  });
  it('bez X max nic', () => {
    expect(run(layer, { xMax: null })).toEqual([]);
  });
});
