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
    expect(ex(['1 L X+5 Z+1 FMAX', '2 CYCL DEF 999 NEZNAMY', '3 CYCL CALL', '4 M30']).warnings[0].msg).toMatch(/nesimuluje/);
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

  it('blok bez pohybu (L M8) mezi prvky nezruší sražení ani nevrátí nástroj do rohu', () => {
    const r = ex([...start, '3 L M8', '4 CHF 2', '5 L X+40', '6 M30']);
    expect(code(r)).toEqual(['G0 X0 Z0', 'G1 X0 Z-18 G94 F100', 'G1 M8', 'G1 X2 Z-20', 'G1 X40 Z-20', 'M30']);
    expect(r.warnings).toEqual([]);
  });

  it('M136 přepne F na mm/ot (G95), M137 zpět na mm/min', () => {
    expect(code(ex(['1 L X+50 Z+2 FMAX', '2 M136', '3 L Z-10 F0.2', '4 M137', '5 L X+60 F100', '6 M30'])))
      .toEqual(['G0 X50 Z2', 'G95 ; M136', 'G1 Z-10 F0.2', 'G94 ; M137', 'G1 X60 F100', 'M30']);
    expect(code(ex(['1 L X+50 Z+2 FMAX', '2 L Z-10 F0.2 M136', '3 M30']))).toEqual(['G0 X50 Z2', 'G1 Z-10 G95 F0.2 M136', 'M30']);
  });

  it('CYCL CALL POS s neznámou osou ji nedosadí nulou', () => {
    const r = ex(['1 CYCL DEF 841 ZAPICH Q491=+40 Q492=-10 Q493=+30 Q494=-16', '2 CYCL CALL POS Z+3', '3 M30']);
    expect(code(r)[0]).toBe('G0 Z3');
    expect(r.warnings[0].msg).toMatch(/POS: poloha v jedné ose/);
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

describe('cykly CYCL DEF / CYCL CALL, posunutí nulového bodu, APPR/DEP', () => {
  const c811 = ['1 L X+60 Z+5 FMAX', '2 CYCL DEF 811 OSAZENI PODELNE ~', '  Q215=+0 ;ZPUSOB ~', '  Q460=+2 ~', '  Q491=+40 ~',
    '  Q492=+0 ~', '  Q493=+60 ~', '  Q494=-20 ~', '  Q463=+4 ~', '  Q478=+0.3 ~', '  Q483=+0.4 ~', '  Q484=+0.2 ~', '  Q505=+0.1', '3 CYCL CALL'];
  it('811: hrubovací třísky po Q463 s přídavkem, dokončení obrysu, návrat do výchozího bodu', () => {
    const r = ex([...c811, '4 M30'], { xScale: 0.5 });
    expect(code(r)).toEqual(['G0 X60 Z5', 'G0 Z2',
      'G0 X52', 'G1 Z-19.8 G95 F0.3', 'G0 X56', 'G0 Z2',
      'G0 X44', 'G1 Z-19.8 G95 F0.3', 'G0 X48', 'G0 Z2',
      'G0 X40.4', 'G1 Z-19.8 G95 F0.3', 'G0 X44.4', 'G0 Z2',
      'G0 X40 Z2', 'G1 Z-20 G95 F0.1', 'G1 X60 G95 F0.1', 'G0 X64', 'G0 X60', 'G0 Z5', 'M30']);
    expect(r.map[r.lines.indexOf('G1 Z-20 G95 F0.1')]).toBe(13);
    expect(r.warnings).toEqual([]);
  });

  it('831 závit: G33 třísky + jalový průchod, volání M99 v bloku L', () => {
    const r = ex(['1 CYCL DEF 831 ZAVIT Q471=+0 Q460=+2 Q491=+20 Q472=+1.5 Q473=+0.92 Q492=+0 Q494=-15 Q463=+0.5 Q476=+1',
      '2 L X+24 Z+5 FMAX M99', '3 M30'], { xScale: 0.5 });
    const thr = code(r).filter((l) => l.startsWith('G33'));
    expect(thr).toEqual(['G33 Z-15 K1.5', 'G33 Z-15 K1.5', 'G33 Z-15 K1.5']);
    expect(code(r)).toContain('G0 X18.16');
    expect(code(r).at(-1)).toBe('M30');
  });

  it('841 zápich a 821 čelně dají dráhu; neznámý cyklus a CYCL CALL bez DEF se ohlásí', () => {
    const z = code(ex(['1 L X+50 Z+5 FMAX', '2 CYCL DEF 841 ZAPICH Q215=+0 Q460=+1 Q491=+40 Q492=-10 Q493=+30 Q494=-16 Q463=+3 Q478=+0.1',
      '3 CYCL CALL', '4 M30'], { xScale: 0.5 }));
    expect(z.filter((l) => /^G1 X30/.test(l)).length).toBeGreaterThanOrEqual(3);
    const f = code(ex(['1 L X+50 Z+5 FMAX', '2 CYCL DEF 821 CELNE Q215=+1 Q460=+1 Q491=+50 Q492=+0 Q493=+20 Q494=-5 Q463=+2 Q478=+0.2',
      '3 CYCL CALL', '4 M30'], { xScale: 0.5 }));
    expect(f).toContain('G0 Z3');
    expect(f).toContain('G1 X20 G95 F0.2');
    expect(ex(['1 L X+50 Z+5 FMAX', '2 CYCL DEF 999 NEZNAMY', '3 CYCL CALL', '4 M30']).warnings[0].msg).toMatch(/999 se nesimuluje/);
    expect(ex(['1 L X+50 Z+5 FMAX', '2 CYCL CALL', '3 M30']).warnings[0].msg).toMatch(/bez CYCL DEF/);
    expect(ex(['1 CYCL DEF 800 NATOCENI', '2 CYCL CALL', '3 M30']).warnings).toEqual([]);
  });

  it('880 odvalování: záběry do hloubky zubu podél Z, chybějící modul se ohlásí', () => {
    const r = ex(['1 L X+60 Z+5 FMAX', '2 CYCL DEF 880 ODVALOVANI Q215=+0 Q540=+2 Q541=+20 Q543=+0.5 Q460=+1 ~',
      '  Q551=+0 Q552=-30 Q463=+2 Q478=+0.3 Q505=+0.1', '3 CYCL CALL', '4 M30'], { xScale: 0.5 });
    const c = code(r);
    // ra = 2·20/2 + 2 = 22, rf = 22 − 2·2 − 0,5 = 17,5 → zapsané X = 2r
    expect(c.filter((l) => /^G0 X\d+(\.\d+)?$/.test(l)).map((l) => l.slice(4))).toEqual(
      expect.arrayContaining(['40', '36', '35']));
    expect(c.filter((l) => l.startsWith('G1 Z-30'))).toEqual(['G1 Z-30 G95 F0.3', 'G1 Z-30 G95 F0.3', 'G1 Z-30 G95 F0.3', 'G1 Z-30 G95 F0.1']);
    expect(c).toContain('G0 X46 Z0');
    expect(r.warnings[0].msg).toMatch(/odvalovací/);
    expect(ex(['1 L X+60 Z+5 FMAX', '2 CYCL DEF 880 X Q541=+20', '3 CYCL CALL', '4 M30']).warnings[0].msg).toMatch(/modul Q540/);
  });

  it('CYCL DEF 7 a TRANS DATUM posunou absolutní souřadnice', () => {
    const r = ex(['1 CYCL DEF 7.0 NULLPUNKT', '2 CYCL DEF 7.1 Z-10', '3 L X+30 Z+0 FMAX', '4 TRANS DATUM AXIS IZ-5',
      '5 L Z+0', '6 TRANS DATUM RESET', '7 L Z+0', '8 M30']);
    expect(code(r)).toEqual(['G0 X30 Z-10', 'G1 Z-15', 'G1 Z0', 'M30']);
  });

  it('APPR jako přímka do bodu, DEP LT LEN po tečně', () => {
    const r = ex(['1 L X+30 Z+0 FMAX', '2 APPR LT X+20 Z+0 LEN5 RR F100', '3 L Z-5', '4 DEP LT LEN3', '5 M30']);
    expect(code(r)).toEqual(['G0 X30 Z0', 'G1 X20 Z0 G94 F100', 'G1 Z-5', 'G1 X20 Z-8', 'M30']);
  });
});

describe('obrysové cykly 810 / 815 / 820', () => {
  const lbl = ['20 LBL 2', '21 L X+0 Z+0', '22 L X+20', '23 RND R2', '24 L Z-15', '25 L X+40 Z-25', '26 L Z-40', '27 LBL 0'];
  const prog = (cyc, extra = []) => ex(['1 CYCL DEF 14.0 OBRYS', '2 CYCL DEF 14.1 OBRYS LABEL2', `3 CYCL DEF ${cyc}`,
    '4 L X+50 Z+3 FMAX', '5 CYCL CALL', '6 M30', ...lbl, ...extra], { xScale: 0.5 });

  it('810: třísky podél Z končí na obrysu, každá rovná plocha má průchod, dokončení s RND', () => {
    const r = prog('810 OBRYS PODELNE Q215=+0 Q460=+2 Q463=+3 Q478=+0.3 Q505=+0.1');
    const c = code(r);
    expect(c).toContain('G1 X35 Z-22.5 G95 F0.3');     // šikmina X20/Z-15 → X40/Z-25
    expect(c).toContain('G1 X20 Z-15 G95 F0.3');       // úroveň válce X20
    expect(c.slice(c.indexOf('G1 X0 Z0 G95 F0.1'))).toEqual(['G1 X0 Z0 G95 F0.1', 'G1 X16 Z0', 'G3 X20 Z-2 I0 K-2',
      'G1 X20 Z-15', 'G1 X40 Z-25', 'G1 X40 Z-40', 'G0 X44 Z-40', 'G0 X50', 'G0 Z3', 'M30']);
    expect(r.map[r.lines.indexOf('G3 X20 Z-2 I0 K-2')]).toBe(4);
    expect(r.warnings).toEqual([]);
  });

  it('815: průchod rovnoběžně s obrysem od přídavku Q485', () => {
    const c = code(prog('815 PARALELNE Q215=+1 Q460=+2 Q485=+4 Q463=+2 Q478=+0.3'));
    expect(c).toContain('G1 X0 Z2 G95 F0.3');
    expect(c).toContain('G1 X24 Z-14.1716 G95 F0.3');
    expect(c).toContain('G1 X44 Z-24.1716 G95 F0.3');
  });

  it('882 simultánní hrubování: průchody jako 815, bez dokončení, upozornění na osu B', () => {
    const r = prog('882 SIMULTAN Q460=+2 Q485=+4 Q463=+2 Q478=+0.3');
    const c = code(r);
    expect(c).toContain('G1 X0 Z2 G95 F0.3');
    expect(c).toContain('G1 X44 Z-24.1716 G95 F0.3');
    expect(c.filter((l) => l.startsWith('G3 '))).toEqual([]);     // dokončení s RND se nevydá
    expect(r.warnings[0].msg).toMatch(/882.*osy B/);
  });

  it('883 simultánní dokončování: jeden průchod po obrysu, upozornění na osu B a přídavky', () => {
    const r = prog('883 SIMULTAN Q460=+2 Q505=+0.1 Q565=+0.2');
    expect(code(r).slice(1)).toEqual(['G0 X4 Z0', 'G1 X0 Z0 G95 F0.1', 'G1 X16 Z0', 'G3 X20 Z-2 I0 K-2',
      'G1 X20 Z-15', 'G1 X40 Z-25', 'G1 X40 Z-40', 'G0 X44 Z-40', 'G0 X50', 'G0 Z3', 'M30']);
    expect(r.warnings[0].msg).toMatch(/osy B.*Q565/);
  });

  it('820 se SEL CONTOUR: čelní třísky rovnoměrně, plocha čela Z0 projetá', () => {
    const files = { CELO: '0 BEGIN PGM CELO MM\n1 L X+80 Z-10\n2 L X+40\n3 L Z+0\n4 L X+0\n5 END PGM CELO MM' };
    const r = ex(['1 SEL CONTOUR "TNC:\\CELO.H"', '2 CYCL DEF 820 OBRYS CELNE Q215=+1 Q460=+2 Q463=+4 Q478=+0.3',
      '3 L X+90 Z+3 FMAX', '4 CYCL CALL', '5 M30'], { xScale: 0.5, resolveSub: (n) => files[n] ?? null });
    const cuts = code(r).filter((l) => l.startsWith('G1'));
    expect(cuts).toEqual(['G1 X0 Z0 G95 F0.3', 'G1 X40 Z-3.3333 G95 F0.3', 'G1 X40 Z-6.6667 G95 F0.3', 'G1 X40 Z-10 G95 F0.3']);
  });

  it('860 radiální zapichování po obrysu: zápichy po Q463 do dna, dokončení stěn a dna', () => {
    const r = ex(['1 CYCL DEF 14.1 OBRYS LABEL3', '2 CYCL DEF 860 ZAPICH Q215=+0 Q460=+1 Q463=+2 Q478=+0.1 Q505=+0.05',
      '3 L X+60 Z+5 FMAX', '4 CYCL CALL', '5 M30', '20 LBL 3', '21 L X+50 Z-10', '22 L X+40', '23 L Z-16', '24 L X+50', '25 LBL 0'], { xScale: 0.5 });
    const c = code(r);
    expect(c.filter((l) => / G95 F0.1$/.test(l))).toEqual(['G1 X40 Z-10 G95 F0.1', 'G1 X40 Z-12 G95 F0.1', 'G1 X40 Z-14 G95 F0.1', 'G1 X40 Z-16 G95 F0.1']);
    expect(c.slice(c.indexOf('G1 X50 Z-10 G95 F0.05'), -1)).toEqual(['G1 X50 Z-10 G95 F0.05', 'G1 X40 Z-10', 'G1 X40 Z-16', 'G1 X50 Z-16',
      'G0 X52 Z-16', 'G0 X60', 'G0 Z5']);
    expect(r.warnings).toEqual([]);
  });

  it('870 axiální zapichování: zápichy v Z, krok v X; bez Q463 varování', () => {
    const r = ex(['1 CYCL DEF 14.1 OBRYS LABEL3', '2 CYCL DEF 870 ZAPICH Q215=+1 Q460=+1 Q478=+0.1',
      '3 L X+60 Z+5 FMAX', '4 CYCL CALL', '5 M30', '20 LBL 3', '21 L X+40 Z+0', '22 L Z-5', '23 L X+30', '24 L Z+0', '25 LBL 0'], { xScale: 0.5 });
    const cuts = code(r).filter((l) => l.startsWith('G1'));
    expect(cuts).toEqual(['G1 X40 Z-5 G95 F0.1', 'G1 X36.6667 Z-5 G95 F0.1', 'G1 X33.3333 Z-5 G95 F0.1', 'G1 X30 Z-5 G95 F0.1']);
    expect(r.warnings[0].msg).toMatch(/šířka zapichovacího nože/);
  });

  it('Q499 obrátí obrys; chybějící obrys se ohlásí', () => {
    const c = code(prog('810 OBRYS Q215=+2 Q460=+2 Q499=+1 Q505=+0.1'));
    expect(c.slice(1, 4)).toEqual(['G0 X40 Z-42', 'G1 X40 Z-40 G95 F0.1', 'G1 X40 Z-25']);
    expect(ex(['1 CYCL DEF 810 OBRYS', '2 L X+50 Z+3 FMAX', '3 CYCL CALL', '4 M30']).warnings[0].msg).toMatch(/chybí obrys/);
    expect(ex(['1 CYCL DEF 14.1 OBRYS LABEL9', '2 CYCL DEF 820 X', '3 L X+50 Z+3 FMAX', '4 CYCL CALL', '5 M30']).warnings[0].msg)
      .toMatch(/LBL 9 nenalezen/);
  });
});

describe('simulace Klartextu', () => {
  it('dráha z Klartextu, zvýraznění na původní řádky', () => {
    const p = parseManualGCodeToPath('0 BEGIN PGM A MM\n1 L X+50 Z+2 FMAX\n2 L Z-10 F0.2\n3 END PGM A MM', P, false, {});
    const cut = p.filter((q) => q.type === 'G1');
    expect(cut.map((q) => [q.x, q.z])).toEqual([[50, -10]]);
    expect(cut[0].originalLineIdx).toBe(2);
  });

  it('strukturní blok * - … a komentář nejsou pohyb', () => {
    const p = parseManualGCodeToPath('0 BEGIN PGM A MM\n1 L X+50 Z+2 FMAX\n2 * - ZAPICH X20 Z-40\n3 ; NAJEZD X10\n4 L Z-10 F0.2\n5 END PGM A MM', P, false, {});
    expect(p.slice(1).map((q) => [q.type, q.x, q.z])).toEqual([['G0', 50, 2], ['G1', 50, -10]]);
  });
});
