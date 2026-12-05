// Program nahraný ze stroje (karusel uživatele, fotky 3. 12. 2026) — simulace
// musí příkazům stroje rozumět, ne je číst jako adresy:
//  • GO_HOME_Z1 / GO_HOME_X1 byly pohyby na Z1 / X1 (nástroj k ose!),
//  • G75 X1=0 pohyb na X1, G0 SUPA strojní souřadnice brané jako obrobku,
//  • S1=280 / G26 S1=280 otáčky 1 (simulace i čas se plazily),
//  • cykly stroje W_OTVHO1(…), M_CENTROVANI(…) se ohlásí jako nesimulované.
import { describe, it, expect } from 'vitest';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';

const P = { mode: 'DIAMON', safeX: 500, safeZ: 300 };   // bezpečná poloha = X250 (poloměr) Z300
const run = (lines) => parseManualGCodeToPath(lines.join('\n'), P);

describe('příkazy stroje v ručně nahraném programu', () => {
  it('GO_HOME_Z1 / GO_HOME_X1, G75 FP= a SUPA = rychloposuv na bezpečnou polohu', () => {
    const p = run(['G0 X100 Z20', 'GO_HOME_Z1', 'G0 X100 Z20', 'GO_HOME_X1', 'G0 X100 Z20', 'G75 FP=1 X1=0 Z1=0', 'G0 X100 Z20', 'G0 SUPA Z800', 'G0 SUPA X900']);
    const at = (i) => [p[i].x, p[i].z, p[i].type];
    expect(at(2)).toEqual([50, 300, 'G0']);    // jen Z
    expect(at(4)).toEqual([250, 20, 'G0']);    // jen X
    expect(at(6)).toEqual([250, 300, 'G0']);   // G75 obě osy, ne X1/Z1
    expect(at(8)).toEqual([50, 300, 'G0']);    // SUPA Z
    expect(at(9)).toEqual([250, 300, 'G0']);   // SUPA X
    expect(p.every((q) => q.x >= 0 && q.x !== 0.5)).toBe(true);
  });

  it('S1=280 jsou otáčky 280, G26 S1=280 mez otáček', () => {
    const p = run(['N50 G26 S1=280', 'M1=3 S1=200', 'G0 X100 Z20']);
    const last = p[p.length - 1];
    expect(last.spindleVal).toBe(200);
    expect(last.lims).toBe(280);
  });

  it('jména a návěští s podtržítkem nejsou pohyb; cykly bez pohybu se přeskočí, ostatní ohlásí', () => {
    const p = run([
      'PROCUR_ACT1', 'N10 GETD(S1)', 'N10 L6("I_WZ_7") ; BOHRSTANGE', 'N30 L_TOOL_PRECALL("VENEC_R10")', 'SETMS(1)',
      'IF (CUT_MEM==1220) GOTOF SPRAD', 'H_CUT_MEM(10)', 'CUT_MEM_10:', 'NAME_OFF_MEAS_CAP="SRD27"',
      'W_OTVHO1(223.2,147.59,160,2,2,,,0,0.4,0.2,)', 'M_CENTROVANI(1063.84, 115, 0.035)', 'STOPRE', 'M3 (VRETENO)',
    ]);
    expect(p).toHaveLength(1);   // jen startovní bod
    expect(p.unsimulated.map((u) => u.name)).toEqual(['W_OTVHO1', 'M_CENTROVANI']);
  });

  it('Fanuc bez mezer s komentářem (G1X40Z0(…), M3S500(…)) je pohyb, ne cyklus stroje', () => {
    const p = run(['G0 X100 Z20', 'M3S500(VRETENO)', 'G1X40Z0(NAJETI)', 'CYCLE95("K",2,0.5)']);
    expect(p.unsimulated.map((u) => u.name)).toEqual(['CYCLE95']);
    const last = p[p.length - 1];
    expect([last.x, last.z, last.type]).toEqual([20, 0, 'G1']);
    expect(last.spindleVal).toBe(500);
  });
});
