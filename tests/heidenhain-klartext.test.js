// Interpret Heidenhain Klartext (TNC 640) pro simulaci (cam/heidenhainKlartext.js):
// pohyby L/CC/C/CR → ISO, Q-parametry, FN 0–14, LBL, CALL LBL (REP), CALL PGM.
// Program v ISO / DIN PLUS (výstup našeho generátoru) se nemění.
import { describe, it, expect } from 'vitest';
import { expandHeidenhain, isKlartext } from '../js/calculators/cam/heidenhainKlartext.js';
import { evalHeid } from '../js/calculators/cam/heidenhainExpr.js';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';

const ex = (lines, opts) => expandHeidenhain(lines.join('\n'), opts);
const code = (r) => r.lines.map((l) => l.trim()).filter((l) => l && !l.startsWith(';'));
const P = { mode: 'RADIUS', safeX: 100, safeZ: 50, controlSystem: 'heidenhain' };

describe('vzorce Q-parametrů', () => {
  const lk = (m) => (n) => m[n];
  it('aritmetika a funkce TNC', () => {
    expect(evalHeid('Q1 * 2 + 5', lk({ Q1: 10 }))).toBe(25);
    expect(evalHeid('SIN(30) * 10', lk({}))).toBeCloseTo(5);
    expect(evalHeid('SQ Q2 + 2 ^ 3', lk({ Q2: 3 }))).toBe(17);
    expect(evalHeid('INT(-2.7) + FRAC(1.25)', lk({}))).toBeCloseTo(-1.75);
    expect(evalHeid('+Q1 + +QL2', lk({ Q1: 1, QL2: 2 }))).toBe(3);
    expect(evalHeid('NEZNAMA', lk({}))).toBeNaN();
  });
});

describe('interpret Klartextu', () => {
  it('ISO / DIN PLUS (náš generátor) se nečte jako Klartext', () => {
    expect(isKlartext('N10 G18\nN20 G0 X50 Z2\nN30 G1 Z-10 F0.2\nN40 M30')).toBe(false);
    expect(expandHeidenhain('N10 G0 X50 Z2\nN20 M30')).toBeNull();
  });

  it('L FMAX / F / FU, IX/IZ, M; Q v souřadnicích', () => {
    const r = ex([
      '0 BEGIN PGM HRIDEL MM', '1 Q1 = 40', '2 FN 2: Q2 = +Q1 - +5', '3 TOOL CALL 1 Z S800',
      '4 L X+Q1 Z+2 R0 FMAX M3', '5 L Z-20 FU0.2', '6 L IX-5', '7 L X-Q2 F300', '8 M30', '9 END PGM HRIDEL MM',
    ]);
    expect(code(r)).toEqual(['T1 G97 S800', 'G0 X40 Z2 M3', 'G1 Z-20 G95 F0.2', 'G1 X35', 'G1 X-35 G94 F300', 'M30']);
    expect(r.map[r.lines.indexOf('G1 X35')]).toBe(6);
  });

  it('oblouky: C kolem pólu CC → I K (průměr = půl), CR → R', () => {
    const r = ex(['1 L X+20 Z+0 FMAX', '2 CC X+20 Z-10', '3 C X+40 Z-10 DR-', '4 CR X+20 Z-30 R+10 DR+', '5 M30'], { xScale: 0.5 });
    expect(code(r)).toEqual(['G0 X20 Z0', 'G2 X40 Z-10 I0 K-10', 'G3 X20 Z-30 R10', 'M30']);
  });

  it('FN 9 smyčka, CALL LBL podprogram a CALL LBL REP', () => {
    const r = ex([
      '1 Q1 = 0', '2 LBL 1', '3 L Z-Q1 F100', '4 FN 1: Q1 = +Q1 + +1', '5 FN 12: IF +Q1 LT +3 GOTO LBL 1',
      '6 CALL LBL "ZAPICH"', '7 LBL 2', '8 L IX-1', '9 CALL LBL 2 REP2', '10 M30',
      '11 LBL "ZAPICH"', '12 L X+5', '13 LBL 0', '14 END PGM X MM',
    ]);
    expect(code(r)).toEqual(['G1 Z0 G94 F100', 'G1 Z-1 F100', 'G1 Z-2 F100', 'G1 X5', 'G1 X4', 'G1 X3', 'G1 X2', 'M30']);
  });

  it('CALL PGM z načtených souborů, mapuje se na řádek volání', () => {
    const files = { ZAPICH: '0 BEGIN PGM ZAPICH MM\n1 L X+Q5 Z-5 F100\n2 END PGM ZAPICH MM\n' };
    const r = ex(['1 Q5 = 33', '2 L X+50 Z+2 FMAX', '3 CALL PGM TNC:\\NC\\ZAPICH.H', '4 M30'], { resolveSub: (n) => files[n] ?? null });
    expect(code(r)).toEqual(['G0 X50 Z2', 'G1 X33 Z-5 G94 F100', 'M30']);
    expect(r.map[r.lines.indexOf('G1 X33 Z-5 G94 F100')]).toBe(2);
  });

  it('chybějící LBL / PGM, nepřiřazený Q, cyklus a zacyklení se ohlásí', () => {
    expect(ex(['1 CALL LBL 9', '2 M30']).warnings[0].msg).toMatch(/LBL 9 nenalezen/);
    expect(ex(['1 CALL PGM NIC', '2 M30']).warnings[0].msg).toMatch(/NIC nenalezen/);
    expect(ex(['1 L X+Q7 FMAX', '2 M30']).warnings[0].msg).toMatch(/Q7 není/);
    expect(ex(['1 CYCL DEF 812 SOUSTRUZENI', '2 M30']).warnings[0].msg).toMatch(/nesimuluje/);
    expect(ex(['1 LBL 1', '2 L X+1 FMAX', '3 FN 9: IF +0 EQU +0 GOTO LBL 1']).warnings[0].msg).toMatch(/zacyklil/);
  });
});

describe('simulace Klartextu', () => {
  it('dráha z Klartextu, zvýraznění na původní řádky', () => {
    const p = parseManualGCodeToPath('0 BEGIN PGM A MM\n1 L X+50 Z+2 FMAX\n2 L Z-10 F0.2\n3 END PGM A MM', P, false, {});
    const cut = p.filter((q) => q.type === 'G1');
    expect(cut.map((q) => [q.x, q.z])).toEqual([[50, -10]]);
    expect(cut[0].originalLineIdx).toBe(2);
  });
});
