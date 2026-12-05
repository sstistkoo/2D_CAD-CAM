// Interpret DIN PLUS (cam/dinPlusInterp.js): proměnné #l/#g/#c, IF/WHILE/SWITCH,
// podprogramy L"…" / SUBROUTINE … RETURN. Výstup SKICA (bez proměnných) se nemění.
import { describe, it, expect } from 'vitest';
import { expandDinPlus, evalDin, isDinPlusProgram } from '../js/calculators/cam/dinPlusInterp.js';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';

const ex = (lines, opts) => expandDinPlus(lines.join('\n'), opts);
const code = (r) => r.lines.map((l) => l.trim()).filter((l) => l && !l.startsWith(';'));

describe('výrazy DIN PLUS', () => {
  const g = (m) => (n) => m[n] ?? 0;
  it('aritmetika, porovnání, logika, funkce', () => {
    expect(evalDin('#L1 * 2 + 5', g({ '#L1': 10 }))).toBe(25);
    expect(evalDin('{#l1 >= 3} AND NOT (#g2 == 1)', g({ '#L1': 3, '#G2': 0 }))).toBe(1);
    expect(evalDin('SQRT(16) + SIN(30) * 2 + 2^3', g({}))).toBeCloseTo(13);
    expect(evalDin('5 <> 5 || 1 < 2', g({}))).toBe(1);
    expect(evalDin('2 +', g({}))).toBeNaN();
  });
});

describe('interpret DIN PLUS', () => {
  it('program bez proměnných a struktur (výstup SKICA) se nemění', () => {
    expect(isDinPlusProgram('N10 G18 ; Rovina ZX\nN20 G0 X50 Z2\nN30 G1 Z-10 F0.2\nN40 M30')).toBe(false);
    expect(expandDinPlus('N10 G0 X50 Z2 [IF komentář]\nN20 M30')).toBeNull();
  });

  it('#l / #g proměnné, výraz v závorce i proměnná za adresou', () => {
    const r = ex(['N10 #l1 = 40', 'N20 #g3 = -2.5', 'N30 G0 X(#l1+2) Z#g3', 'N40 G1 X-#l1 Z(#l1 / 4) F0.2', 'N50 M30']);
    expect(code(r)).toEqual(['N30 G0 X42 Z-2.5', 'N40 G1 X-40 Z10 F0.2', 'N50 M30']);
    expect(r.map[r.lines.indexOf('N40 G1 X-40 Z10 F0.2')]).toBe(3);
  });

  it('IF / THEN / ELSE / ENDIF a WHILE / ENDWHILE', () => {
    const r = ex(['N10 #l1 = 0', 'N20 WHILE {#l1 < 3}', 'N30 G1 Z(-#l1)', 'N40 #l1 = #l1 + 1', 'N50 ENDWHILE',
      'N60 IF {#l1 == 3}', 'N70 THEN', 'N80 G0 X100', 'N90 ELSE', 'N100 G0 X0', 'N110 ENDIF', 'N120 M30']);
    expect(code(r)).toEqual(['N30 G1 Z0', 'N30 G1 Z-1', 'N30 G1 Z-2', 'N80 G0 X100', 'N120 M30']);
  });

  it('SWITCH / CASE / DEFAULT', () => {
    const sw = (v) => code(ex([`N10 #g1 = ${v}`, 'N20 SWITCH {#g1}', 'N30 CASE 1', 'N40 G0 X10', 'N50 CASE 2, 3', 'N60 G0 X20',
      'N70 DEFAULT', 'N80 G0 X99', 'N90 ENDSWITCH', 'N100 M30']));
    expect(sw(1)).toEqual(['N40 G0 X10', 'N100 M30']);
    expect(sw(3)).toEqual(['N60 G0 X20', 'N100 M30']);
    expect(sw(7)).toEqual(['N80 G0 X99', 'N100 M30']);
  });

  it('podprogram v souboru s opakováním a parametrem LA, externí ze souborů', () => {
    const r = ex(['N10 L"ZAPICH" Q2 LA5', 'N20 L"VENKU"', 'N30 M30', 'SUBROUTINE "ZAPICH"', 'N100 G1 X(#__la * 2)', 'RETURN'],
      { resolveSub: (n) => (n === 'VENKU' ? 'N1 G0 X77\nRETURN' : null) });
    expect(code(r)).toEqual(['N100 G1 X10', 'N100 G1 X10', 'N1 G0 X77', 'N30 M30']);
    expect(r.map[r.lines.indexOf('N1 G0 X77')]).toBe(1);
  });

  it('chybějící podprogram, nepřiřazená proměnná a zacyklení se ohlásí', () => {
    expect(ex(['N10 L"NIC"', 'N20 M30']).warnings[0].msg).toMatch(/NIC nenalezen/);
    expect(ex(['N10 G0 X#l7', 'N20 M30']).warnings[0].msg).toMatch(/#l7 není/);
    expect(ex(['N10 WHILE {1}', 'N20 G0 X1', 'N30 ENDWHILE']).warnings[0].msg).toMatch(/zacyklil/);
  });
});

describe('simulace DIN PLUS', () => {
  it('Heidenhain: proměnné se dosadí a zvýraznění míří na původní řádky', () => {
    const P = { mode: 'RADIUS', safeX: 100, safeZ: 50, controlSystem: 'heidenhain' };
    const p = parseManualGCodeToPath('N10 #l1 = 25\nN20 G0 X#l1 Z2\nN30 G1 Z(-#l1) F0.2\nN40 M30', P, false, {});
    const cut = p.filter((q) => q.type === 'G1');
    expect(cut.map((q) => [q.x, q.z])).toEqual([[25, -25]]);
    expect(cut[0].originalLineIdx).toBe(2);
  });

  it('komentář [ … ] není pohyb (i bez proměnných)', () => {
    const P = { mode: 'RADIUS', safeX: 100, safeZ: 50, controlSystem: 'heidenhain' };
    for (const head of ['N1 #l1 = 5\n', '']) {
      const p = parseManualGCodeToPath(head + 'N2 G0 X50 Z2\nN3 [NAJEZD X10 Z-80]\nN4 G1 Z-5 F0.2 [KONEC X0]\nN5 M30', P, false, {});
      expect(p.slice(1).map((q) => [q.type, q.x, q.z])).toEqual([['G0', 50, 2], ['G1', 50, -5]]);
    }
  });
});
