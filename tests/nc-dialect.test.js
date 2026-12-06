// Rozpoznání dialektu programu ze souboru pro simulaci (cam/ncDialect.js).
import { describe, it, expect } from 'vitest';
import { resolveDialect, dialectScores } from '../js/calculators/cam/ncDialect.js';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';
import { binaryFileError, programsFromFile } from '../js/calculators/gcodeFileCheck.js';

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

describe('otevření souboru v editoru', () => {
  it('binární soubor se odmítne, program i s pár znaky z cp1250 projde', () => {
    expect(binaryFileError('a.zip', 'PK\u0003\u0004\u0000\u0000abc')).toMatch(/a.zip není textový/);
    expect(binaryFileError('a.jpg', '��JFIF���')).toMatch(/není textový/);
    expect(binaryFileError('O1234', 'O1234 (HRUBOV�N�)\nG0 X60 Z2\r\nG1 Z-20 F0.2\nM30\n')).toBeNull();
    expect(binaryFileError('prazdny.nc', '')).toBeNull();
  });
});

describe('programy ze souboru (programsFromFile)', () => {
  it('HTML přehled: nadpis = jméno, <pre> = program, entity rozbalené, souhrnné nadpisy a jiné bloky se ignorují', () => {
    const html = '<html><body><h2>Hlavní programy (MPF)</h2><div><h3><a name="A.MPF">A.MPF</a></h3>\n<pre>N10 L50\nIF R1&lt;5 GOTOF X\nM30\n</pre>'
      + '<div><h4>Nalezené nástroje:</h4><p>T1</p></div></div><h2>Podprogramy (SPF)</h2><h3><a name="L50.SPF">L50.SPF</a></h3><pre>G0 X10\nM17</pre></body></html>';
    const r = programsFromFile('cnc_report.html', html);
    expect(r.first).toBe('A.MPF');
    expect(r.programs).toEqual({ 'A.MPF': 'N10 L50\nIF R1<5 GOTOF X\nM30', 'L50.SPF': 'G0 X10\nM17' });
    // Podprogramy v přehledu před hlavním programem → otevře se přesto hlavní
    expect(programsFromFile('r.html', '<h3>L1.SPF</h3><pre>M17</pre><h3>B.MPF</h3><pre>L1\nM30</pre>').first).toBe('B.MPF');
  });

  it('balíček SKICA, obyčejný program a prázdný soubor', () => {
    const pkg = '=====\nHLAVNÍ PROGRAM: MAIN.MPF\n=====\nL1\nM30\n\n=====\nPODPROGRAM: L1.SPF\n=====\nG0 X1\nM17\n';
    expect(programsFromFile('b.txt', pkg)).toEqual({ programs: { 'MAIN.MPF': 'L1\nM30', 'L1.SPF': 'G0 X1\nM17' }, first: 'MAIN.MPF' });
    expect(programsFromFile('O1234', 'O1234\nG0 X10\nM30')).toEqual({ programs: { O1234: 'O1234\nG0 X10\nM30' }, first: 'O1234' });
    expect(programsFromFile('x.nc', '  \n').error).toMatch(/prázdný/);
  });

  it('G53 s osou = výjezd na bezpečnou polohu (strojní souřadnice), samotné G53 bez pohybu', () => {
    const p = sim(['G0 X100 Z50', 'G90 G0 G53 D0 X1050', 'G53', 'M30'], 'sinumerik');
    expect(p.filter((q) => q.originalLineIdx === 1).map((q) => [q.x, q.z])).toEqual([[50, 50]]);   // safeX 100 (průměr) → r50
    expect(p.some((q) => q.originalLineIdx === 2)).toBe(false);
  });
});
