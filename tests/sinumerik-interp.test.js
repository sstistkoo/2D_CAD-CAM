// Interpret Sinumeriku pro simulaci (cam/sinumerikInterp.js): R-parametry,
// DEF proměnné, IF/WHILE/FOR/LOOP/REPEAT, GOTO a podprogramy (L…, PROC, archiv
// %_N_…_SPF, soubory z CAM Editoru). Podnět: přehrávač drah editroCNC
// (5. 12. 2026) — tam se podprogram nesimuloval, jen se z něj vytáhly R-parametry.
import { describe, it, expect } from 'vitest';
import { expandSinumerik } from '../js/calculators/cam/sinumerikInterp.js';
import { evalSin } from '../js/calculators/cam/sinumerikExpr.js';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';

const ex = (lines, opts) => expandSinumerik(lines.join('\n'), opts);
const code = (r) => r.lines.map((l) => l.trim()).filter((l) => l && !l.startsWith(';'));
const P = { mode: 'RADIUS', safeX: 100, safeZ: 50 };
const sim = (lines, opts) => parseManualGCodeToPath(lines.join('\n'), P, false, opts);

describe('výrazy Sinumeriku', () => {
  const lk = (m) => (n) => m[n];
  it('aritmetika, funkce, porovnání, logika', () => {
    expect(evalSin('R1*2+5', lk({ R1: 10 }))).toBe(25);
    expect(evalSin('SIN(30)*10', lk({}))).toBeCloseTo(5);
    expect(evalSin('7 DIV 2 + 7 MOD 2', lk({}))).toBe(4);
    expect(evalSin('(R1>0) AND (R2<>1)', lk({ R1: 1, R2: 2 }))).toBe(1);
    expect(evalSin('NOT R1==1 OR 0', lk({ R1: 1 }))).toBe(0);
    expect(evalSin('R[R1+1]', lk({ R1: 1, R2: 7 }))).toBe(7);
    expect(evalSin('ATAN2(1,1)+POT(3)+TRUNC(-2.7)', lk({}))).toBeCloseTo(45 + 9 - 2);
    expect(evalSin('NEZNAMA+1', lk({}))).toBeNaN();
  });
});

describe('interpret Sinumeriku', () => {
  it('program bez parametrů a podprogramů se nemění (null)', () => {
    expect(ex(['G0 X100 Z5', 'G1 Z-20 F0.2', 'LIMS=3000', 'T="NUZ R1"', 'M30'])).toBeNull();
  });

  it('R-parametry v adresách, IC → přírůstek, DEF proměnné', () => {
    const r = ex(['R1=40 R2=R1/2', 'DEF REAL HL=-15', 'G0 X=R1 Z=R2+1', 'G1 Z=HL', 'G1 X=IC(5)', 'M30']);
    expect(code(r)).toEqual(['G0 X40 Z21', 'G1 Z-15', 'G1 U5', 'M30']);
  });

  it('WHILE, FOR, IF/ELSE, LOOP s GOTOF', () => {
    const r = ex([
      'R1=0', 'WHILE R1<3', 'G1 X=R1', 'R1=R1+1', 'ENDWHILE',
      'DEF INT I', 'FOR I=1 TO 2', 'G1 Z=-I', 'ENDFOR',
      'IF R1==3', 'G0 X99', 'ELSE', 'G0 X11', 'ENDIF',
      'LOOP', 'R1=R1+1', 'IF R1>4 GOTOF KONEC', 'ENDLOOP', 'KONEC:', 'M30',
    ]);
    expect(code(r)).toEqual(['G1 X0', 'G1 X1', 'G1 X2', 'G1 Z-1', 'G1 Z-2', 'G0 X99', 'KONEC:', 'M30']);
  });

  it('GOTOB smyčka a REPEAT úseku', () => {
    const r = ex(['R1=2', 'ZNOVU: G1 X=R1', 'R1=R1-1', 'IF R1>0 GOTOB ZNOVU', 'ZAC: G0 Z1', 'G0 Z2', 'REPEAT ZAC P=2', 'M30']);
    expect(code(r)).toEqual(['G1 X2', 'G1 X1', 'ZAC: G0 Z1', 'G0 Z2', 'ZAC: G0 Z1', 'G0 Z2', 'ZAC: G0 Z1', 'G0 Z2', 'M30']);
  });

  it('podprogram v archivu %_N_…_SPF s P opakováním; mapa řádků', () => {
    const r = ex([
      '%_N_HLAVNI_MPF', 'G0 X50 Z2', 'L10 P2', 'M30',
      '%_N_L10_SPF', 'G91 G1 Z-1', 'G90', 'M17',
    ]);
    expect(code(r)).toEqual(['G0 X50 Z2', 'G91 G1 Z-1', 'G90', 'G91 G1 Z-1', 'G90', 'M30']);
    expect(r.map[r.lines.indexOf('G91 G1 Z-1')]).toBe(5);   // řádek v podprogramu
    expect(r.warnings).toEqual([]);
  });

  it('PROC s parametry za hlavním programem, R-parametry globální', () => {
    const r = ex(['R5=3', 'ZAPICH(80, -10)', 'G0 X=R5', 'M30', 'PROC ZAPICH(REAL D, REAL ZZ)', 'G1 X=D Z=ZZ', 'R5=7', 'RET']);
    expect(code(r)).toEqual(['G1 X80 Z-10', 'G0 X7', 'M30']);
  });

  it('podprogram z načtených souborů (CAM Editor) se mapuje na řádek volání', () => {
    const files = { L20: '; L20.SPF\nG1 X=R1 Z-5\nM17\n' };
    const r = ex(['R1=33', 'G0 X50 Z2', 'L20', 'M30'], { resolveSub: (n) => files[n] ?? null });
    expect(code(r)).toEqual(['G0 X50 Z2', 'G1 X33 Z-5', 'M30']);
    expect(r.map[r.lines.indexOf('G1 X33 Z-5')]).toBe(2);
  });

  it('nenalezený podprogram, nepřiřazený R a zacyklení se ohlásí', () => {
    expect(ex(['L99', 'M30']).warnings[0].msg).toMatch(/L99 nenalezen/);
    expect(ex(['L6', 'M30'])).toBeNull();                       // výměna nástroje stroje — ticho
    expect(ex(['G0 X=R7', 'M30']).warnings[0].msg).toMatch(/R7 není/);
    expect(ex(['A1: G0 X1', 'GOTOB A1']).warnings[0].msg).toMatch(/zacyklil/);
  });
});

describe('simulace s interpretem', () => {
  it('dráha z podprogramu, zvýraznění ukazuje na původní řádky', () => {
    const p = sim(['G0 X50 Z2', 'L10 P2', 'M30', 'PROC L10', 'G1 Z=-R1-5', 'G0 Z2', 'RET'], {});
    const cut = p.filter((q) => q.type === 'G1');
    expect(cut.length).toBe(2);
    expect(cut[0].z).toBe(-5);
    expect(cut[0].originalLineIdx).toBe(4);
    expect(p.ncWarnings.some((w) => /R1 není/.test(w.msg))).toBe(true);
  });

  it('G91 v podprogramu = přírůstky (zápich L20 P3), G90 vrací absolutně', () => {
    const p = sim(['G0 X50 Z2', 'L20 P3', 'G0 Z10', 'M30', 'PROC L20', 'G91 G1 Z-1.5', 'G90', 'RET'], {});
    const zs = p.filter((q) => q.type === 'G1').map((q) => q.z);
    expect(zs).toEqual([0.5, -1, -2.5]);
    expect(p[p.length - 1].z).toBe(10);
  });

  it('X=AC() v G91 jede absolutně jen v té ose, Z=IC() v G90 přírůstkově', () => {
    const p = sim(['R1=30', 'G0 X50 Z2', 'G91 G1 X=AC(R1) Z-2', 'G1 X-4', 'G90 G1 Z=IC(-3)', 'G1 X=AC(+10) Z1', 'M30'], {});
    expect(p.slice(1).map((q) => [q.x, q.z])).toEqual([[50, 2], [30, 0], [26, 0], [26, -3], [10, 1]].map(([x, z]) => [x * (P.mode === 'DIAMON' ? 0.5 : 1), z]));
  });

  it('Fanuc se interpretem Sinumeriku nečte', () => {
    const p = parseManualGCodeToPath('G0 X50 Z2\nL10\nG1 Z-5\nM30', { ...P, controlSystem: 'fanuc' });
    expect(p.ncWarnings).toBeUndefined();
  });
});
