// Rozpoznání dialektu programu ze souboru pro simulaci (cam/ncDialect.js).
import { describe, it, expect } from 'vitest';
import { resolveDialect, dialectScores } from '../js/calculators/cam/ncDialect.js';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';

const FANUC = ['O1234', 'G0 X60 Z2', 'G71 U2.0 R0.5', 'G71 P10 Q20 U0.4 W0.1 F0.25', 'N10 G0 X20', 'G1 Z-20', 'X40 Z-30', 'N20 X62', 'M30'];
const sim = (lines, ctrl) => parseManualGCodeToPath(lines.join('\n'), { mode: 'DIAMON', safeX: 100, safeZ: 10, controlSystem: ctrl }, false, { resolveSub: () => null });

describe('rozpoznání dialektu', () => {
  it('Fanuc program při nastaveném Sinumeriku se čte jako Fanuc (G71 rozvinutý) s upozorněním', () => {
    const p = sim(FANUC, 'sinumerik');
    expect(p.filter((q) => q.type === 'G1' && q.originalLineIdx === 3).length).toBe(10);
    expect(p.ncWarnings[0].msg).toMatch(/napsaný pro Fanuc, nastavený je Sinumerik/);
  });

  it('Sinumerik program při nastaveném Fanucu → Sinumerik; Klartext → Heidenhain', () => {
    expect(resolveDialect('R1=20\nG0 X=R1 Z2\nCYCLE95("K", 2, 0, 0, , 0.2, 0.1, 0.1, 1)\nM30', 'fanuc').ctrl).toBe('sinumerik');
    expect(resolveDialect('0 BEGIN PGM A MM\n1 L X+10 Z+2 FMAX\n2 END PGM A MM', 'sinumerik').ctrl).toBe('heidenhain');
  });

  it('nastavení zůstane: znak nastaveného systému, žádný znak, nebo nerozhodně; komentáře se nepočítají', () => {
    expect(resolveDialect('O1\nR1=5\nG0 X10', 'sinumerik')).toEqual({ ctrl: 'sinumerik' });
    expect(resolveDialect('G0 X60 Z2\nG1 Z-20 F0.2\nM30', 'fanuc')).toEqual({ ctrl: 'fanuc' });
    expect(resolveDialect('G0 X60 Z2 ; R1=5 M98 P100\nM30', undefined)).toEqual({ ctrl: 'sinumerik' });
    expect(dialectScores('G0 X1 (M98 P100)').fanuc).toBe(0);
  });
});
