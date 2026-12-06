// Interpret Fanuc makra B pro simulaci (cam/fanucMacro.js): #proměnné,
// IF/GOTO/THEN, WHILE…DO/END, M98 (P…L, starý zápis P31234), G65 s argumenty,
// M99 / M99 P, programy O… ve stejném textu i ze souborů CAM Editoru.
import { describe, it, expect } from 'vitest';
import { expandFanuc } from '../js/calculators/cam/fanucMacro.js';
import { evalFanuc } from '../js/calculators/cam/fanucExpr.js';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';
import { fanucProgramFrame } from '../js/calculators/cam/controlDialect.js';

const ex = (lines, opts) => expandFanuc(lines.join('\n'), opts);
const code = (r) => r.lines.map((l) => l.trim()).filter((l) => l && l !== '%' && !l.startsWith('(') && !/^O\d/.test(l));
const P = { mode: 'RADIUS', safeX: 100, safeZ: 50, controlSystem: 'fanuc' };

describe('výrazy Fanuc makra B', () => {
  const gv = (m) => (n) => m[n] ?? null;
  it('aritmetika, funkce, porovnání, prázdná proměnná', () => {
    expect(evalFanuc('[#1*2+5]', gv({ 1: 10 }))).toBe(25);
    expect(evalFanuc('SIN[30]*10', gv({}))).toBeCloseTo(5);
    expect(evalFanuc('ATAN[1]/[-1]', gv({}))).toBeCloseTo(135);
    expect(evalFanuc('#1 GT 0 AND #2 LT 5', gv({ 1: 1, 2: 2 }))).toBe(1);
    expect(evalFanuc('#[#1+1]', gv({ 1: 1, 2: 7 }))).toBe(7);
    expect(evalFanuc('#5 EQ #0', gv({}))).toBe(1);        // prázdná = prázdná
    expect(evalFanuc('0 EQ #0', gv({}))).toBe(0);         // nula ≠ prázdná
    expect(evalFanuc('#5+1', gv({}))).toBe(1);            // prázdná v aritmetice = 0
    expect(evalFanuc('FIX[2.7]+FUP[2.1]+ROUND[2.5]', gv({}))).toBe(2 + 3 + 3);
    // Záporná čísla podle absolutní hodnoty (jako řízení): FIX k nule, FUP od nuly
    expect([evalFanuc('FIX[-1.2]', gv({})), evalFanuc('FUP[-1.2]', gv({})), evalFanuc('ROUND[-1.5]', gv({}))]).toEqual([-1, -2, -2]);
  });
});

describe('interpret Fanucu', () => {
  it('program bez maker se nemění (null), i s rámcem % a O-číslem', () => {
    const body = 'G0 X100. Z5. (NAJETI)\nG1 Z-20. F0.2\nG28 U0 W0\nM30';
    expect(expandFanuc(body)).toBeNull();
    expect(expandFanuc(fanucProgramFrame(body, 'fanuc'))).toBeNull();
  });

  it('#proměnné v adresách, WHILE, IF GOTO, IF THEN', () => {
    const r = ex([
      '#100=40 (PRUMER)', '#101=0',
      'WHILE [#101 LT 3] DO1', 'G1 X#100 Z-#101', '#100=#100-10', '#101=#101+1', 'END1',
      'IF [#100 EQ 10] THEN #102=5', 'IF [#102 GT 0] GOTO 90', 'G0 X999', 'N90 G0 Z[#102*2]', 'M30',
    ]);
    expect(code(r)).toEqual(['G1 X40 Z0', 'G1 X30 Z-1', 'G1 X20 Z-2', 'G0 Z10', 'M30']);
  });

  it('M98 P…L a starý zápis P31234; O-programy za hlavním, mapa řádků', () => {
    const r = ex(['%', 'O0001', 'G0 X50 Z2', 'M98 P1000 L2', 'M98 P21001', 'M30', '%', 'O1000', 'G1 W-1.', 'M99', 'O1001 (ZAPICH)', 'G1 U-2.', 'M99']);
    expect(code(r)).toEqual(['G0 X50 Z2', 'G1 W-1.', 'G1 W-1.', 'G1 U-2.', 'G1 U-2.', 'M30']);
    expect(r.map[r.lines.indexOf('G1 U-2.')]).toBe(11);
    expect(r.warnings).toEqual([]);
  });

  it('G65 s argumenty (A=#1, X=#24, Z=#26), lokální proměnné se nevracejí', () => {
    const r = ex(['#1=99', 'G65 P9010 A2. X80. Z-10.', 'G0 X#1', 'M30', 'O9010', 'G1 X[#24-#1] Z#26', 'M99']);
    expect(code(r)).toEqual(['G1 X78 Z-10', 'G0 X99', 'M30']);
  });

  it('G65 K je argument #6, ne počet opakování; jméno <…> neobsahuje L ani argumenty', () => {
    expect(code(ex(['G65 P9000 K5 L2', 'M30', 'O9000', 'G1 Z-#6', 'M99']))).toEqual(['G1 Z-5', 'G1 Z-5', 'M30']);
    expect(code(ex(['M98 P<OBL3>', 'M30', '<OBL3>', 'G1 Z-1', 'M99']))).toEqual(['G1 Z-1', 'M30']);
    // #1 prázdná (A nepředán) → Fanuc adresu X vynechá (dřív X0)
    expect(code(ex(['G65 <A1> B2', 'M30', '<A1>', 'G1 X#1 Z#2', 'M99']))).toEqual(['G1  Z2', 'M30']);
  });

  it('kontrola 6. 12.: M98/M99 za pohybem na řádku, prázdná proměnná vynechá adresu', () => {
    expect(code(ex(['G0 X10 M98 P1000', 'M30', 'O1000', 'G1 Z-5', 'M99']))).toEqual(['G0X10', 'G1 Z-5', 'M30']);
    expect(code(ex(['M98 P1000', 'M30', 'O1000', 'G0 X100 M99', 'G1 Z-9', 'M99']))).toEqual(['G0X100', 'M30']);
    expect(code(ex(['#2=5', 'G0 X#1 Z#2', 'M30']))).toEqual(['G0  Z5', 'M30']);
  });

  it('M99 P = návrat na blok volajícího', () => {
    const r = ex(['M98 P2000', 'G0 X1', 'N50 G0 X2', 'M30', 'O2000', 'G1 Z-1', 'M99 P50']);
    expect(code(r)).toEqual(['G1 Z-1', 'N50 G0 X2', 'M30']);
  });

  it('podprogram ze souboru CAM Editoru se mapuje na řádek volání', () => {
    const files = { O3000: 'O3000\nG1 X#101 Z-5.\nM99\n' };
    const r = ex(['#101=33', 'G0 X50 Z2', 'M98 P3000', 'M30'], { resolveSub: (n) => files[n] ?? null });
    expect(code(r)).toEqual(['G0 X50 Z2', 'G1 X33 Z-5.', 'M30']);
    expect(r.map[r.lines.indexOf('G1 X33 Z-5.')]).toBe(2);
  });

  it('nenalezený podprogram, nepřiřazená proměnná, alarm a zacyklení se ohlásí', () => {
    expect(ex(['M98 P9999', 'M30']).warnings[0].msg).toMatch(/O9999 nenalezen/);
    expect(ex(['G0 X#500', 'M30']).warnings[0].msg).toMatch(/#500 není/);
    expect(ex(['#3000=1 (CHYBA)', 'G0 X1']).warnings[0].msg).toMatch(/Alarm/);
    expect(ex(['N10 G0 X1', 'GOTO 10']).warnings[0].msg).toMatch(/zacyklil/);
  });
});

describe('simulace Fanuc s interpretem', () => {
  it('dráha z podprogramu M98, zvýraznění na původní řádky', () => {
    const p = parseManualGCodeToPath('G0 X50 Z2\nM98 P10 L3\nM30\nO0010\nG1 W-1.5\nM99', P, false, {});
    const cut = p.filter((q) => q.type === 'G1');
    expect(cut.map((q) => q.z)).toEqual([0.5, -1, -2.5]);
    expect(cut[0].originalLineIdx).toBe(4);
  });
});
