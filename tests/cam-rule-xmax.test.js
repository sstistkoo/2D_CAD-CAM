// Kontrola pravidla 12 (scripts/lib/camRuleXMax.mjs): řezný pohyb nad 📐 X max.
import { describe, it, expect } from 'vitest';
import { makeXMaxCheck } from '../scripts/lib/camRuleXMax.mjs';

// Projede dráhu jako cam_rules_check: note() jen pro posuvy.
const run = (pts, o, topAt = null) => {
  const chk = makeXMaxCheck(o);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (b.type !== 'G0') chk.note(i, a, b, a.type, pts[i + 1] ? pts[i + 1].type : null, false, topAt);
  }
  return chk.found;
};
const P = (type, x, z) => ({ type, x, z });

// Odlitek, úsek 5 (strop 28,702): rampa z povrchu nad stropem na vrstvu 27,566.
const ramp = [P('G0', 50, 0), P('G0', 33.5, 0), P('G1', 31.7, 0), P('G1', 27.566, -2.7), P('G1', 27.566, -9), P('G1', 29.566, -7), P('G0', 50, -7)];
// Vrstva nad stropem (u5-DN před opravou uzavíracího kroku řetězu ramp).
const layer = [P('G0', 50, 80), P('G0', 30.087, 80), P('G1', 30.087, 40), P('G1', 32.087, 42), P('G0', 50, 42)];

describe('P12 řez nad X max', () => {
  it('rampa z povrchu nad stropem je chyba (i v úseku „po předchozím")', () => {
    // Polotovar úseku „po předchozím" je už obrobený — co nad X max stojí,
    // je skutečný zbytek (límec X30,82 po úseku 4), ne vzduch.
    const f = run(ramp, { xMax: 28.702 });
    expect(f.map(q => q.i)).toEqual([2, 3]);
  });
  it('vrstva, která pod strop nesjede, je chyba', () => {
    expect(run(layer, { xMax: 28.702 }).length).toBeGreaterThan(0);
  });
  it('odskok a přísun v X na strop se nepočítá', () => {
    const p = [P('G0', 50, 0), P('G0', 30, 0), P('G1', 28.5, 0), P('G1', 28.5, -9), P('G1', 30.5, -7), P('G0', 50, -7)];
    expect(run(p, { xMax: 28.702 })).toEqual([]);
  });
  it('řez nad stropem po dosednutí pod něj je chyba', () => {
    const p = [P('G0', 50, 0), P('G0', 30, 0), P('G1', 28, 0), P('G1', 28, -5), P('G1', 30, -7), P('G1', 30, -12), P('G0', 50, -12)];
    expect(run(p, { xMax: 28.702 }).length).toBe(2);
  });
  it('nájezd přes kůži do 0,2 mm se nepočítá, přes límec ano', () => {
    expect(run(ramp, { xMax: 28.702 }, () => 28.8)).toEqual([]);
    // Přísun na X31,7 jede nad límcem vzduchem, řeže až rampa.
    expect(run(ramp, { xMax: 28.702 }, () => 30.82).map(q => q.i)).toEqual([3]);
  });
  it('vrstva nad stropem se počítá i ve vzduchu', () => {
    expect(run(layer, { xMax: 28.702 }, () => 28.8).length).toBeGreaterThan(0);
  });
  it('bez X max nic', () => {
    expect(run(layer, { xMax: null })).toEqual([]);
  });
});
