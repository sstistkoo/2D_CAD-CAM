// CYCLE95 (hrubování po obrysu, Sinumerik) v simulaci programu ze stroje
// (sinumerikInterp.js najde obrys, sinumerikCycles.js rozvine třísky).
import { describe, it, expect } from 'vitest';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';
import { expandSinumerik } from '../js/calculators/cam/sinumerikInterp.js';

const P = { mode: 'DIAMON', safeX: 100, safeZ: 10, controlSystem: 'sinumerik' };
const KONTUR = 'G0 X20 Z0\nG1 Z-20\nX40 Z-30\nX62\nM17';
const sim = (lines, files = {}) => parseManualGCodeToPath(lines.join('\n'), P, false, { resolveSub: (n) => files[n] ?? null });
const cuts = (p, line) => p.filter((q) => q.type === 'G1' && q.originalLineIdx === line);

describe('CYCLE95', () => {
  it('obrys v podprogramu, VARI 9: třísky po MID až na přídavky, pak dokončení po obrysu a návrat', () => {
    const p = sim(['G0 X60 Z2', 'CYCLE95("KONTUR", 2, 0.1, 0.2, , 0.25, 0.1, 0.1, 9, , , 0.5)', 'G0 X100 Z10', 'M30'], { KONTUR });
    const c = cuts(p, 1);
    const rough = c.slice(0, -4).filter((q) => q.z < -19);              // bez 4 úseků dokončení
    expect(Math.min(...rough.map((q) => q.x))).toBeCloseTo(10.2);       // X20 + FALX 0,2 (poloměr)
    expect(rough[0].z).toBeCloseTo(-29.9);                              // čelo Z-30 + FALZ 0,1
    expect(c.slice(-4).map((q) => [q.x, q.z])).toEqual([[10, 0], [10, -20], [20, -30], [31, -30]]);   // dokončení
    const last = p.filter((q) => q.originalLineIdx === 1).at(-1);
    expect([last.x, last.z]).toEqual([30, 2]);
    expect(p.unsimulated).toBeUndefined();
    expect(p.ncWarnings).toBeUndefined();
  });

  it('obrys ANF:END za programem, VARI 1 = jen hrubování; MID z R-parametru', () => {
    const p = sim(['R5=2', 'G0 X60 Z2', 'CYCLE95("ANF:END", R5, 0.1, 0.2, , 0.25, 0.1, 0.1, 1, , , 0.5)', 'G0 X100 Z10', 'M30',
      'ANF: G0 X20 Z0', 'G1 Z-20', 'X40 Z-30', 'END: X62']);
    const c = cuts(p, 2);
    expect(c.length).toBe(10);
    expect(c.every((q) => q.x >= 10.2 - 1e-9)).toBe(true);              // bez dokončení na X20
    expect(p.filter((q) => q.originalLineIdx >= 5).length).toBe(0);    // obrys za M30 se nejede
  });

  it('VARI 2 čelně: třísky podél X po hladinách Z až na FALZ', () => {
    const p = sim(['G0 X64 Z2', 'CYCLE95("CELO", 2, 0.2, 0.2, , 0.2, 0.1, 0.1, 2, , , 0.5)', 'M30'],
      { CELO: 'G0 X64 Z-6\nG1 X20\nZ3\nM17' });
    expect(cuts(p, 1).map((q) => q.z)).toEqual([0.05, -1.9, -3.85, -5.8]);
  });

  it('VARI 5 = jen dokončení; chybějící obrys se ohlásí a cyklus zůstane nesimulovaný', () => {
    const f = cuts(sim(['G0 X60 Z2', 'CYCLE95("KONTUR", 2, 0.1, 0.2, , 0.25, 0.1, 0.1, 5)', 'M30'], { KONTUR }), 1);
    expect(f.map((q) => [q.x, q.z])).toEqual([[10, 0], [10, -20], [20, -30], [31, -30]]);
    const m = sim(['G0 X60 Z2', 'CYCLE95("NIC", 2, 0.1, 0.2, , 0.25, 0.1, 0.1, 1)', 'M30']);
    expect(m.ncWarnings[0].msg).toMatch(/obrys NIC nenalezen/);
    expect(m.unsimulated[0].name).toBe('CYCLE95');
  });

  it('CYCLE93 radiální zápich: zápichy na přídavky FAL1/FAL2, dokončení boků a dna, návrat', () => {
    const p = sim(['G0 X50 Z5', 'G1 F0.1', 'CYCLE93(40, -20, 5, 3, 0, 0, 0, 0, 0, 0, 0, 0.2, 0.1, 1, 0.5, 1)', 'M30']);
    const c = cuts(p, 2);
    expect(c.slice(0, -3).map((q) => [q.x, q.z])).toEqual([[17.2, -19.9], [17.2, -18.3], [17.2, -16.7], [17.2, -15.1]]);
    expect(c.slice(-3).map((q) => [q.x, q.z])).toEqual([[17, -20], [17, -15], [20, -15]]);   // bok, dno, bok
    expect(p.at(-1)).toMatchObject({ x: 25, z: 5 });
    expect(p.ncWarnings[0].msg).toMatch(/CYCLE93: zápich přibližně/);
  });

  it('CYCLE93: VARI 5 = šířka k záporné ose, STA1 = 90 čelní zápich v Z', () => {
    const v5 = cuts(sim(['G0 X50 Z5', 'CYCLE93(40, -20, 4, 3, 0, , , , , , , 0, 0, 1, 0, 5)', 'M30']), 1);
    expect(Math.min(...v5.map((q) => q.z))).toBeCloseTo(-24);
    const face = cuts(sim(['G0 X80 Z5', 'CYCLE93(40, 0, 4, 3, 90, , , , , , , 0, 0, 1, 0, 1)', 'M30']), 1);
    expect(Math.min(...face.map((q) => q.z))).toBeCloseTo(-3);            // hloubka do čela
    expect(face.every((q) => q.x >= 20 - 1e-9 && q.x <= 24 + 1e-9)).toBe(true);   // šířka 4 mm (poloměr) od r20 ke kladné ose
  });

  it('CYCLE97 vnější závit: průchody s konstantním průřezem, dokončení FAL, jalový průchod, náběh/výběh', () => {
    const p = sim(['G0 X40 Z10', 'CYCLE97(2, , 0, -30, 30, 30, 4, 2, 1.23, 0.05, 30, 0, 4, 1, 3, 1)', 'M30']);
    const c = cuts(p, 1);
    expect(c.map((q) => +q.x.toFixed(4))).toEqual([14.41, 14.1656, 13.9781, 13.82, 13.77, 13.77]);
    expect(c.every((q) => q.z === -32 && q.feed === 2)).toBe(true);       // výběh ROP 2, stoupání 2
    expect(p.filter((q) => q.originalLineIdx === 1 && q.type === 'G0').some((q) => q.z === 4)).toBe(true);   // náběh APP 4
    expect(p.ncWarnings).toBeUndefined();
  });

  it('CYCLE97 vnitřní (VARI 2) jde ven, MPIT dá stoupání, R-parametry se dosadí; chybějící údaje se ohlásí', () => {
    const c = cuts(sim(['R1=20', 'G0 X16 Z5', 'CYCLE97(, 20, 0, -20, R1, R1, 2, 2, 1, 0, 0, 0, 2, 0, 2, 1)', 'M30']), 2);
    expect(c.map((q) => q.x)).toEqual([10.5, 11]);
    expect(c[0].feed).toBe(2.5);                                         // M20 → 2,5 mm
    const m = sim(['G0 X40 Z10', 'CYCLE97(2, , 0, -30, 30, 30)', 'M30']);
    expect(m.ncWarnings[0].msg).toMatch(/CYCLE97: chybí/);
  });

  it('obrys začínající blokem bez souřadnice (G42, samotné ANF:) nezačne v poloze nástroje', () => {
    const fin = [[10, 0], [10, -20], [31, -20]];
    const a = sim(['G0 X60 Z2', 'CYCLE95("KONTUR", 2, 0, 0, , 0.25, 0.1, 0.1, 5)', 'M30'], { KONTUR: 'G42\nG0 X20 Z0\nG1 Z-20\nX62\nG40\nM17' });
    expect(cuts(a, 1).map((q) => [q.x, q.z])).toEqual(fin);
    const b = sim(['G0 X60 Z2', 'CYCLE95("ANF:END", 2, 0, 0, , 0.25, 0.1, 0.1, 5)', 'M30', 'ANF:', 'G0 X20 Z0', 'G1 Z-20', 'END: X62']);
    expect(cuts(b, 1).map((q) => [q.x, q.z])).toEqual(fin);
  });

  it('program bez CYCLE95 se nemění', () => {
    expect(expandSinumerik('G0 X60 Z2\nG1 Z-20 F0.2\nM30')).toBeNull();
  });
});
