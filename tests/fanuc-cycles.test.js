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

  it('G76 vnější závit: přísuvy Δd·√n do k − d, dokončení na plnou hloubku, návrat po každém průchodu', () => {
    const t = sim(['G0 X30 Z5', 'G76 P010060 Q100 R0.05', 'G76 X18 Z-20 P1300 Q400 F2', 'G0 X50', 'M30']);
    const cuts = t.filter((q) => q.type === 'G1' && q.originalLineIdx === 2);
    // vrchol r10,3 (dno r9 + výška 1,3); přísuvy 0,4·√n, od 5. průchodu aspoň o Δdmin 0,1,
    // hrubování do k − d = 1,25, pak dokončení na 1,3
    expect(cuts.map((q) => +(10.3 - q.x).toFixed(3))).toEqual([0.4, 0.566, 0.693, 0.8, 0.9, 1, 1.1, 1.2, 1.25, 1.3]);
    expect(cuts.every((q) => q.z === -20 && q.feed === 2)).toBe(true);
    expect(t.filter((q) => q.originalLineIdx === 2).at(-1)).toMatchObject({ x: 15, z: 5 });
    expect(t.some((q) => q.originalLineIdx === 1)).toBe(false);            // 1. blok nic nepohne
    expect(t.ncWarnings).toBeUndefined();
  });

  it('G76 vnitřní kuželový (R i) jde ven; bez 1. bloku jeden dokončovací průchod; neúplný zápis se ohlásí', () => {
    const c = sim(['G0 X20 Z5', 'G76 X24 Z-15 R-0.5 P1000 Q500 F1.5', 'M30']).filter((q) => q.type === 'G1');
    expect(c.map((q) => +q.x.toFixed(3))).toEqual([11.5, 11.707, 11.866, 12, 12]);   // od r11 ven do dna r12
    expect(c.every((q) => q.z === -15)).toBe(true);
    const bad = expandFanucCycles(['G0 X30 Z5', 'G76 X18 Z-20 F2', 'M30'], { xScale: 0.5 });
    expect(bad.warnings[0].msg).toMatch(/G76: chybí/);
  });

  it('G73 opakování tvaru: d průchodů obrysu posunutých od Δi/Δk + přídavek po přídavek, návrat po každém', () => {
    const t = sim(['G0 X30 Z5', 'G73 U2 W2 R3', 'G73 P1 Q2 U0.2 W0.1 F0.3', 'N1 G1 X20', 'N2 Z-10', 'M30']);
    const cuts = t.filter((q) => q.type === 'G1' && q.originalLineIdx === 2);
    // obrys r10 do Z-10; posun 2·t + 0,1 (Δu 0,2 průměr) a 2·t + 0,1, t = 1; 0,5; 0
    expect(cuts.map((q) => [+q.x.toFixed(3), +q.z.toFixed(3)])).toEqual([[12.1, -7.9], [11.1, -8.9], [10.1, -9.9]]);
    expect(cuts.every((q) => q.feed === 0.3)).toBe(true);
    expect(t.filter((q) => q.originalLineIdx === 2).at(-1)).toMatchObject({ x: 15, z: 5 });
    expect(t.filter((q) => q.originalLineIdx === 3 || q.originalLineIdx === 4).length).toBe(0);   // obrys se jen čte
    expect(t.ncWarnings).toBeUndefined();
  });

  it('G75 radiální zápichy po kroku Q, záběr P s odskokem e; G74 vrtání s lomem třísky', () => {
    const g = sim(['G0 X52 Z-20', 'G75 R0.5', 'G75 X40 Z-26 P3000 Q2000 F0.08', 'M30']).filter((q) => q.originalLineIdx === 2);
    expect(g.filter((q) => q.type === 'G1').map((q) => [q.x, q.z])).toEqual(
      [[23, -20], [20, -20], [23, -22], [20, -22], [23, -24], [20, -24], [23, -26], [20, -26]]);
    expect(g.filter((q) => q.type === 'G0').slice(0, 2).map((q) => q.x)).toEqual([23.5, 26]);   // odskok 0,5, výjezd
    expect(g.at(-1)).toMatchObject({ x: 26, z: -20 });
    const d = sim(['G0 X0 Z3', 'G74 R1', 'G74 Z-12 Q5000 F0.1', 'M30']).filter((q) => q.originalLineIdx === 2);
    expect(d.map((q) => [q.type, q.z])).toEqual([['G1', -2], ['G0', -1], ['G1', -7], ['G0', -6], ['G1', -12], ['G0', 3], ['G0', 3]]);
    // Sinumerik `G75 X150` (pevný bod) přečtený jako Fanuc není cyklus
    expect(expandFanucCycles(['G0 X30 Z5', 'G75 X150', 'M30']).warnings[0].msg).toMatch(/G75: neúplný/);
  });

  it('chybějící obrys a hloubka se ohlásí', () => {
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
