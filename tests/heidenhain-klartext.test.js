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

describe('rohy RND / CHF a tečný oblouk CT', () => {
  const start = ['1 L X+0 Z+0 FMAX', '2 L Z-20 F100'];
  it('CHF zkrátí obě přímky o délku strany', () => {
    const r = ex([...start, '3 CHF 2', '4 L X+40', '5 M30']);
    expect(code(r)).toEqual(['G0 X0 Z0', 'G1 X0 Z-18 G94 F100', 'G1 X2 Z-20', 'G1 X40 Z-20', 'M30']);
    expect(r.map[r.lines.indexOf('G1 X2 Z-20')]).toBe(2);
  });

  it('CHF v průměru: X se přepočítá', () => {
    const r = ex(['1 L X+20 Z+0 FMAX', '2 L Z-20 F100', '3 CHF 2', '4 L X+40', '5 M30'], { xScale: 0.5 });
    expect(code(r)).toEqual(['G0 X20 Z0', 'G1 X20 Z-18 G94 F100', 'G1 X24 Z-20', 'G1 X40 Z-20', 'M30']);
  });

  it('RND mezi přímkami = tečný oblouk, vlastní posuv RND platí jen pro zaoblení', () => {
    const r = ex([...start, '3 RND R5 F50', '4 L X+40', '5 M30']);
    expect(code(r)).toEqual(['G0 X0 Z0', 'G1 X0 Z-15 G94 F100', 'G2 X5 Z-20 I5 K0 F50', 'G1 X40 Z-20 F100', 'M30']);
  });

  it('RND mezi přímkou a obloukem: zaoblení se dotýká obou', () => {
    const r = ex([...start, '3 RND R2', '4 CC X+0 Z-30', '5 C X+10 Z-30 DR+', '6 M30']);
    const [, l1, f, a2] = code(r);
    const num = (s, k) => parseFloat(new RegExp(`${k}(-?[\\d.]+)`).exec(s)[1]);
    const t1z = num(l1, 'Z');
    expect(num(l1, 'X')).toBe(0);
    // Střed zaoblení leží 2 nad přímkou a R + r = 12 od středu oblouku (0, -30)
    const cx = num(f, 'I'), cz = t1z + num(f, 'K');
    expect(cx).toBeCloseTo(2, 4);
    expect(Math.hypot(cx, cz + 30)).toBeCloseTo(12, 4);
    expect(f).toMatch(/^G2 /);
    // Konec zaoblení leží na kružnici, zbytek oblouku má pořád střed (0, -30)
    const sx = num(f, 'X'), sz = num(f, 'Z');
    expect(Math.hypot(sx, sz + 30)).toBeCloseTo(10, 4);
    expect(sx + num(a2, 'I')).toBeCloseTo(0, 4);
    expect(sz + num(a2, 'K')).toBeCloseTo(-30, 4);
    expect(a2).toMatch(/^G3 X10 Z-30/);
  });

  it('CT navazuje tečně na předchozí přímku', () => {
    const r = ex(['1 L X+0 Z+0 FMAX', '2 L Z-10 F100', '3 CT X+10 Z-20', '4 M30']);
    expect(code(r)).toEqual(['G0 X0 Z0', 'G1 Z-10 G94 F100', 'G2 X10 Z-20 I10 K0', 'M30']);
  });

  it('nemožný roh se ohlásí a vynechá', () => {
    const r = ex([...start, '3 CHF 50', '4 L X+40', '5 M30']);
    expect(code(r)).toEqual(['G0 X0 Z0', 'G1 Z-20 G94 F100', 'G1 X40', 'M30']);
    expect(r.warnings[0].msg).toMatch(/CHF 50: roh nelze srazit/);
    expect(ex(['1 CT X+5 Z-5', '2 M30']).warnings[0].msg).toMatch(/CT bez známého/);
  });
});

describe('polární souřadnice LP / CP / CTP (pól CC, PA od +Z k +X)', () => {
  it('LP s PR/PA, modální PR a přírůstek IPA', () => {
    const r = ex(['1 CC X+0 Z+0', '2 L X+10 Z+0 FMAX', '3 LP PR+20 PA+0 F100', '4 LP IPA+90', '5 M30']);
    expect(code(r)).toEqual(['G0 X10 Z0', 'G1 X0 Z20 G94 F100', 'G1 X20 Z0', 'M30']);
  });

  it('CP oblouk kolem pólu; IPA přes 180° po půlkruzích', () => {
    expect(code(ex(['1 CC X+0 Z+0', '2 L X+20 Z+0 FMAX', '3 CP PA+180 DR+', '4 M30'])))
      .toEqual(['G0 X20 Z0', 'G3 X0 Z-20 I-20 K0', 'M30']);
    const r = ex(['1 CC X+20 Z+0', '2 L X+30 Z+0 FMAX', '3 CP IPA+360 DR+ F50', '4 M30']);
    expect(code(r)).toEqual(['G0 X30 Z0', 'G3 X10 Z0 I-10 K0', 'G3 X30 Z0 I10 K0 G94 F50', 'M30']);
    expect(r.map[r.lines.indexOf('G3 X10 Z0 I-10 K0')]).toBe(2);
  });

  it('průměr: pól i cíl se přepočítají', () => {
    expect(code(ex(['1 CC X+20 Z+0', '2 LP PR+5 PA+90 FMAX', '3 M30'], { xScale: 0.5 }))).toEqual(['G0 X30 Z0', 'M30']);
  });

  it('CTP = tečný oblouk do polárního bodu', () => {
    const r = ex(['1 L X+0 Z+0 FMAX', '2 L Z-10 F100', '3 CC X+0 Z-20', '4 CTP PR+10 PA+90', '5 M30']);
    expect(code(r)).toEqual(['G0 X0 Z0', 'G1 Z-10 G94 F100', 'G2 X10 Z-20 I10 K0', 'M30']);
  });

  it('LP bez pólu se ohlásí', () => {
    expect(ex(['1 L X+1 Z+1 FMAX', '2 LP PR+5 PA+0', '3 M30']).warnings[0].msg).toMatch(/LP bez pólu CC/);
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
