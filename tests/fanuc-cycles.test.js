// Cykly Fanuc G71/G72/G70 v simulaci programu ze stroje (cam/fanucCycles.js).
// Dřív se U/W z řádků cyklu četly jako pohyby a hrubování chybělo.
import { describe, it, expect } from 'vitest';
import { expandFanucCycles } from '../js/calculators/cam/fanucCycles.js';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';

const P = { mode: 'DIAMON', safeX: 100, safeZ: 10, controlSystem: 'fanuc' };
const sim = (lines) => parseManualGCodeToPath(lines.join('\n'), P, false, { resolveSub: () => null });
const G71 = ['G0 X60 Z2', 'G71 U2.0 R0.5', 'G71 P10 Q20 U0.4 W0.1 F0.25', 'N10 G0 X20', 'G1 Z-20', 'X40 Z-30', 'N20 X62', 'G70 P10 Q20', 'G0 X100 Z10', 'M30'];

describe('Fanuc G71 / G70', () => {
  it('řádky cyklu nejsou pohyb, hrubování po ~d až na přídavky, obrys se při G71 nejede', () => {
    const p = sim(G71);
    const rough = p.filter((q) => q.originalLineIdx === 2);
    const cuts = rough.filter((q) => q.type === 'G1');
    expect(cuts.length).toBe(10);
    expect(Math.min(...cuts.map((q) => q.x))).toBeCloseTo(10.2);          // X20 + Δu 0,4 (průměr) → poloměr 10,2
    expect(cuts[0].z).toBeCloseTo(-29.9);                                 // čelo Z-30 + Δw 0,1
    expect(p.some((q) => q.originalLineIdx === 1)).toBe(false);           // G71 U2 R0.5 – žádný skok
    expect(rough.at(-1)).toMatchObject({ x: 30, z: 2 });                  // návrat do výchozího bodu
    // Obrys N10–N20 projede jen G70 (jednou), pak návrat
    expect(p.filter((q) => q.originalLineIdx === 4).length).toBe(1);
    expect(p.filter((q) => q.originalLineIdx === 7).map((q) => [q.x, q.z])).toEqual([[30, -30], [30, 2]]);
    expect(p.ncWarnings).toBeUndefined();
  });

  it('G72 čelně: třísky podél X po Z hladinách až na přídavek W', () => {
    const p = sim(['G0 X64 Z2', 'G72 W2.0 R0.5', 'G72 P10 Q20 U0.4 W0.2 F0.2', 'N10 G0 Z-6', 'G1 X20', 'N20 Z3', 'M30']);
    const cuts = p.filter((q) => q.type === 'G1');
    expect(cuts.map((q) => q.z)).toEqual([0.05, -1.9, -3.85, -5.8]);
    expect(cuts.every((q) => Math.abs(q.x - 10.2) < 1e-9)).toBe(true);
  });

  it('oblouk R v obrysu: hrubování končí na stejné kružnici jako dokončení', () => {
    const p = sim(['G0 X60 Z2', 'G71 U3 R1', 'G71 P1 Q2 U0 W0 F0.3', 'N1 G0 X20', 'G1 Z-10', 'G2 X40 Z-20 R10', 'N2 G1 X62', 'G70 P1 Q2', 'M30']);
    const ends = p.filter((q) => q.type === 'G1' && q.originalLineIdx === 2 && q.z < -10.5 && q.z > -19.9);
    expect(ends.length).toBeGreaterThan(0);
    // střed (r20, Z-10), R10; oblouk se pro třísky dělí po 5° → tětiva ≤ 0,01 mm
    for (const q of ends) expect(Math.abs(Math.hypot(q.x - 20, q.z + 10) - 10)).toBeLessThan(0.05);
  });

  it('G76 a G73 se ohlásí bez falešného pohybu; chybějící obrys a hloubka se ohlásí', () => {
    const t = sim(['G0 X30 Z5', 'G76 P010060 Q100 R0.05', 'G76 X18 Z-20 P1300 Q400 F2', 'G0 X50', 'M30']);
    expect(t.map((q) => [q.x, q.z])).toEqual([[50, 10], [15, 5], [25, 5]]);
    expect(t.ncWarnings[0].msg).toMatch(/G76 \(závit\) se nesimuluje/);
    const r = expandFanucCycles(['G0 X60 Z2', 'G71 P10 Q20 U0.4', 'M30'], { xScale: 0.5 });
    expect(r.warnings[0].msg).toMatch(/N10–N20 nenalezen/);
    const d = expandFanucCycles(['G0 X60 Z2', 'G71 P10 Q20', 'N10 G0 X20', 'N20 G1 Z-5', 'M30'], { xScale: 0.5 });
    expect(d.warnings[0].msg).toMatch(/chybí hloubka/);
  });

  it('opakovaná čísla bloků u dalšího nástroje: G71 bere obrys za sebou, G70 před sebou', () => {
    const p = sim(['G0 X60 Z2', 'G71 U2 R0.5', 'G71 P10 Q20 U0 W0 F0.2', 'N10 G0 X40', 'N20 G1 Z-10', 'G70 P10 Q20', 'G0 X100 Z10',
      'G0 X60 Z2', 'G71 U2 R0.5', 'G71 P10 Q20 U0 W0 F0.2', 'N10 G0 X20', 'N20 G1 Z-30', 'G70 P10 Q20', 'M30']);
    expect(Math.min(...p.filter((q) => q.originalLineIdx === 9).map((q) => q.z))).toBe(-30);
    expect(p.filter((q) => q.originalLineIdx === 11).length).toBe(1);   // druhý G70 projede svůj obrys
    expect(p.filter((q) => q.originalLineIdx === 4).length).toBe(1);    // první obrys jen jednou (první G70)
  });

  it('proměnné makra v cyklu se dosadí; program bez cyklů se nemění', () => {
    const p = sim(['#1=2.', 'G0 X60 Z2', 'G71 U#1 R0.5', 'G71 P10 Q20 U0.4 W0.1 F0.25', 'N10 G0 X20', 'G1 Z-20', 'X40 Z-30', 'N20 X62', 'M30']);
    expect(p.filter((q) => q.type === 'G1' && q.originalLineIdx === 3).length).toBe(10);
    expect(expandFanucCycles(['G0 X60 Z2', 'G1 Z-20 F0.2', 'M30'])).toBeNull();
  });
});
