// Kontrola nového kódu simulace a editorů 6. 12. 2026 (Fanuc M98/M99/prázdná proměnná: fanuc-macro.test.js).
import { describe, it, expect } from 'vitest';
import { evalSin } from '../js/calculators/cam/sinumerikExpr.js';
import { dialectScores, resolveDialect } from '../js/calculators/cam/ncDialect.js';
import { programsFromFile } from '../js/calculators/gcodeFileCheck.js';

describe('kontrola 6. 12. 2026', () => {
  it('Sinumerik ROUND zaokrouhluje půlku od nuly', () => {
    expect(evalSin('ROUND(-2.5)', () => undefined)).toBe(-3);
    expect(evalSin('ROUND(2.5)', () => undefined)).toBe(3);
    expect(evalSin('ROUND(-2.4)', () => undefined)).toBe(-2);
  });

  it('znaky Sinumeriku CYCLE…( a X=AC( platí (závorka volání není komentář Fanucu)', () => {
    const p = 'G0 X100 Z5\nCYCLE95("KONT", 2, 0.2, 0.1, , 0.3, 0.2, 0.1, 9)\nG1 X=AC(50)\nM30';
    expect(dialectScores(p).sinumerik).toBe(2);
    expect(resolveDialect(p, 'fanuc').ctrl).toBe('sinumerik');
    // komentář Fanucu se dál maže: (R1=5) v poznámce není znak Sinumeriku
    expect(dialectScores('O1234\nG0 X10 (R1=5)\nM30').sinumerik).toBe(0);
  });

  it('balíček SKICA s konci řádků CRLF se rozdělí na programy', () => {
    const t = '=====\r\nHLAVNÍ PROGRAM: A.MPF\r\n=====\r\nG0 X1\r\n=====\r\nPODPROGRAM: B.SPF\r\n=====\r\nG1 Z2\r\n';
    const r = programsFromFile('balik.txt', t);
    expect(Object.keys(r.programs)).toEqual(['A.MPF', 'B.SPF']);
  });
});
