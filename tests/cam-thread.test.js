// ╔══════════════════════════════════════════════════════════════╗
// ║  Závitování (operace Závit): průchody G33/G32                  ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Aktivní threadActive generuje závitovací cyklus místo hrubování:
//   • degresivní radiální přísuv cum_i = H·√(i/n) (konstantní průřez třísky),
//   • auto počet průchodů podle hloubky s 1. záběrem ≤ 0,15 mm (jako
//     kalkulačka Závity v CAD), ručně přes threadPasses,
//   • vnější: z ⌀D dolů na ⌀(D−2H); vnitřní: z ⌀(D−2H) nahoru na ⌀D,
//   • G33 Z.. K.. (Sinumerik/Heidenhain) vs. G32 Z.. F.. (Fanuc),
//   • G97 konstantní otáčky (G96 by rozladil stoupání),
//   • jiskřící průchody (ap=0) na finálním průměru.
import { describe, it, expect } from 'vitest';
import { runCamProg } from './helpers/camHeadless.mjs';

const baseParams = {
  machineType: 'LIMS=2000', mode: 'RADIUS', toolName: 'T1', speed: 200, feed: 0.25,
  depthOfCut: 2, retractDistance: 2, partingApproachFeed: 1,
  allowanceX: 0, allowanceZ: 0, finishAllowance: 0, toolRadius: 0.2,
  doFinishing: true, roughingStrategy: 'longitudinal', roughingSide: 'right',
  stockMode: 'cylinder', stockMargin: 5, stockDiameter: 40, stockLength: 60, stockFace: 2,
  safeX: 150, safeZ: 5, machineStructure: 'lathe', controlSystem: 'sinumerik',
  toolShape: 'threading', toolLength: 4, toolAngle: 0, toolTipAngle: 60,
  toolClearanceAngle: 0, finishingSlot: null, entryAngle: 15, entryAngleAuto: true,
  respectInsertGeometry: false, plungeRoughing: false, rapidClearance: 1,
  partOffZ: null,
  threadActive: true, threadName: 'M20', threadType: 'mc',
  threadDiameter: 20, threadPitch: 2.5, threadAngle: 60, threadDepth: 1.534,
  threadExternal: true, threadZStart: 0, threadZEnd: -20,
  threadRunIn: 3, threadRunOut: 0, threadPasses: 5, threadSpringPasses: 1,
  threadTaperRatio: 0, threadInfeed: 'radial',
};
const contourPoints = [
  { id: 1, type: 'G0', x: 0, z: 40, r: 0, mode: 'ABS' },
  { id: 2, type: 'G1', x: 10, z: 40, r: 0, mode: 'ABS' },
  { id: 3, type: 'G1', x: 10, z: 0, r: 0, mode: 'ABS' },
  { id: 4, type: 'G1', x: 0, z: 0, r: 0, mode: 'ABS' },
];
const stockPoints = [
  { id: 11, type: 'G0', x: 0, z: 42, r: 0, mode: 'ABS' },
  { id: 12, type: 'G1', x: 20, z: 42, r: 0, mode: 'ABS' },
  { id: 13, type: 'G1', x: 20, z: -5, r: 0, mode: 'ABS' },
  { id: 14, type: 'G1', x: 0, z: -5, r: 0, mode: 'ABS' },
];
const prog = (over) => ({ params: { ...baseParams, ...over }, contourPoints, stockPoints, flipX: false, flipZ: false });

// Rozbor ZAVITOVANI bloku: X přísuvy před závitovými řádky, Z cíle závitu,
// Z starty průchodů (boční/střídavý přísuv) a X cíle (kuželový závit).
function analyze(gcode) {
  const lines = gcode.split('\n');
  const start = lines.findIndex(l => l.includes('ZAVITOVANI'));
  const end = lines.findIndex((l, i) => i > start && l.includes('KONTURA'));
  const body = start === -1 ? [] : lines.slice(start, end === -1 ? lines.length : end);
  const passX = [];       // G0 X těsně před G33/G32 (poloha přísuvu)
  const passZ0 = [];      // G0 Z těsně před přísuvem (start průchodu)
  const threadZ = [];     // Z cíl závitového řádku
  const threadXTo = [];   // X cíl závitového řádku (kužel; null = válec)
  let lastG0X = null, lastG0Z = null;
  let threadCmd = null;   // 'G33' | 'G32'
  let pitchWord = null;   // 'K2.5' / 'F2.5'
  for (const l of body) {
    let m = l.match(/G0 X([\-0-9.]+)/);
    if (m) lastG0X = parseFloat(m[1]);
    m = l.match(/G0(?: X[\-0-9.]+)? Z([\-0-9.]+)/);
    if (m) lastG0Z = parseFloat(m[1]);
    m = l.match(/\b(G3[23]) Z([\-0-9.]+)(?: X([\-0-9.]+))? ([KF])([0-9.]+)/);
    if (m) {
      threadCmd = m[1]; pitchWord = m[4] + m[5];
      threadZ.push(parseFloat(m[2]));
      threadXTo.push(m[3] !== undefined ? parseFloat(m[3]) : null);
      passX.push(lastG0X);
      passZ0.push(lastG0Z);
    }
  }
  return {
    active: start !== -1,
    passX, passZ0, threadZ, threadXTo, threadCmd, pitchWord,
    hasG97: body.some(l => /\bG97\b/.test(l)),
    z0: (body.join('\n').match(/G0 X[\-0-9.]+ Z([\-0-9.]+)/) || [])[1],
  };
}

describe('Závitování (operace Závit)', () => {
  it('vnější M20×2.5, 5 průchodů + jiskřící → degresivní přísuv z ⌀D na dno profilu', async () => {
    const { gcode } = await runCamProg(prog({}));
    const a = analyze(gcode);
    expect(a.active).toBe(true);
    expect(a.threadCmd).toBe('G33');
    expect(a.pitchWord).toBe('K2.5');
    expect(a.hasG97).toBe(true);
    expect(a.passX.length).toBe(6);                          // 5 řezných + 1 jiskřící
    // cum_i = H·√(i/5), rPass = 10 − cum (RADIUS mód → poloměry)
    expect(a.passX[0]).toBeCloseTo(10 - 1.534 * Math.sqrt(1 / 5), 3);
    expect(a.passX[4]).toBeCloseTo(10 - 1.534, 3);           // poslední řezný = plná hloubka
    expect(a.passX[5]).toBeCloseTo(a.passX[4], 3);           // jiskřící na stejném X
    a.threadZ.forEach(z => expect(z).toBeCloseTo(-20, 3));   // bez výběhu končí na Z konec
    expect(parseFloat(a.z0)).toBeCloseTo(3, 3);              // náběh 3 mm před Z start
  });

  it('vnitřní závit → přísuv z předvrtané díry nahoru na ⌀D', async () => {
    const { gcode } = await runCamProg(prog({ threadExternal: false }));
    const a = analyze(gcode);
    const rMinor = 10 - 1.534;
    expect(a.passX[0]).toBeCloseTo(rMinor + 1.534 * Math.sqrt(1 / 5), 3);
    expect(a.passX[4]).toBeCloseTo(10, 3);                   // finál = jmenovitý poloměr
    expect(Math.min(...a.passX)).toBeGreaterThan(rMinor);    // vše nad dírou
  });

  it('Fanuc → G32 se stoupáním jako F', async () => {
    const { gcode } = await runCamProg(prog({ controlSystem: 'fanuc' }));
    const a = analyze(gcode);
    expect(a.threadCmd).toBe('G32');
    expect(a.pitchWord).toBe('F2.5');
  });

  it('Fanuc celé stoupání → F s desetinnou tečkou (F2.), bez DPI ne v přírůstcích', async () => {
    const { gcode } = await runCamProg(prog({ controlSystem: 'fanuc', threadPitch: 2 }));
    expect(analyze(gcode).pitchWord).toBe('F2.');
  });

  it('auto průchody (0) → průměrný záběr ~0,12 mm, 1. záběr ≤ 0,4 mm', async () => {
    const { gcode } = await runCamProg(prog({ threadPasses: 0, threadDepth: 0.6, threadPitch: 1 }));
    const a = analyze(gcode);
    const firstCut = 10 - a.passX[0];
    expect(firstCut).toBeLessThanOrEqual(0.4 + 1e-6);
    expect(a.passX.length).toBe(5 + 1);                      // ceil(0.6/0.12) = 5 + jiskřící
  });

  it('auto průchody M20×2.5 (H=1.534) → realistických 15 průchodů', async () => {
    const { gcode } = await runCamProg(prog({ threadPasses: 0 }));   // H=1.534 z baseParams
    const a = analyze(gcode);
    expect(a.passX.length).toBe(15 + 1);                     // 13 → +2 kvůli stropu 1. záběru 0,4
    expect(10 - a.passX[0]).toBeLessThanOrEqual(0.4 + 1e-6);
  });

  it('výběh → závit pokračuje za Z konec', async () => {
    const { gcode } = await runCamProg(prog({ threadRunOut: 2 }));
    const a = analyze(gcode);
    a.threadZ.forEach(z => expect(z).toBeCloseTo(-22, 3));
  });

  it('DIAMON → X jako průměry', async () => {
    const { gcode } = await runCamProg(prog({ mode: 'DIAMON' }));
    const a = analyze(gcode);
    expect(a.passX[4]).toBeCloseTo(2 * (10 - 1.534), 3);
  });

  it('threadActive=false → běžné hrubování, žádný ZAVITOVANI blok', async () => {
    const { gcode } = await runCamProg(prog({ threadActive: false }));
    const a = analyze(gcode);
    expect(a.active).toBe(false);
    expect(gcode).toMatch(/HRUBOVANI/);
  });

  it('jiskřící průchody lze vypnout', async () => {
    const { gcode } = await runCamProg(prog({ threadSpringPasses: 0 }));
    const a = analyze(gcode);
    expect(a.passX.length).toBe(5);
  });

  it('kuželový závit 1:16 → G33 s X i Z, ⌀ roste směrem řezu', async () => {
    const { gcode } = await runCamProg(prog({ threadTaperRatio: 16 }));
    const a = analyze(gcode);
    const slope = 1 / 32;                                   // Δr na 1 mm dráhy
    const cum1 = 1.534 * Math.sqrt(1 / 5);
    // start 1. průchodu: povrch v z0 (3 mm PŘED Z startem → −3·slope) − cum
    expect(a.passX[0]).toBeCloseTo(10 - 3 * slope - cum1, 3);
    // cíl 1. průchodu v G33: povrch na konci (20 mm ZA Z startem) − cum
    expect(a.threadXTo[0]).toBeCloseTo(10 + 20 * slope - cum1, 3);
    // všechny závitové řádky mají X slovo
    a.threadXTo.forEach(x => expect(x).not.toBeNull());
  });

  it('válcový závit → G33 bez X slova', async () => {
    const { gcode } = await runCamProg(prog({}));
    const a = analyze(gcode);
    a.threadXTo.forEach(x => expect(x).toBeNull());
  });

  it('boční přísuv → Z start průchodů se posouvá o hloubka·tan(30°)', async () => {
    const { gcode } = await runCamProg(prog({ threadInfeed: 'flank' }));
    const a = analyze(gcode);
    const tan30 = Math.tan(Math.PI / 6);
    // dirZ = −1 → z0i = 3 + cum·tan30 (posun proti směru řezu)
    for (let i = 0; i < 5; i++) {
      const cum = i === 4 ? 1.534 : 1.534 * Math.sqrt((i + 1) / 5);
      expect(a.passZ0[i]).toBeCloseTo(3 + cum * tan30, 3);
    }
    // jiskřící jede ve stopě posledního průchodu
    expect(a.passZ0[5]).toBeCloseTo(3 + 1.534 * tan30, 3);
  });

  it('střídavý přísuv → znaménko posunu Z se střídá', async () => {
    const { gcode } = await runCamProg(prog({ threadInfeed: 'alternate' }));
    const a = analyze(gcode);
    const tan30 = Math.tan(Math.PI / 6);
    const cum = (i) => (i === 4 ? 1.534 : 1.534 * Math.sqrt((i + 1) / 5));
    expect(a.passZ0[0]).toBeCloseTo(3 + cum(0) * tan30, 3);   // sudý index → +
    expect(a.passZ0[1]).toBeCloseTo(3 - cum(1) * tan30, 3);   // lichý index → −
    expect(a.passZ0[2]).toBeCloseTo(3 + cum(2) * tan30, 3);
    expect(a.passZ0[3]).toBeCloseTo(3 - cum(3) * tan30, 3);
  });

  it('radiální přísuv (default) → Z start všech průchodů stejný', async () => {
    const { gcode } = await runCamProg(prog({}));
    const a = analyze(gcode);
    a.passZ0.forEach(z => expect(z).toBeCloseTo(3, 3));
  });
});

// Vícechodý závit (7. 12. 2026): K/F = zdvih n·P, chod k začíná o k·P dál
// proti směru řezu, po každém přísuvu všechny chody.
describe('Závitování – vícechodý závit (threadStarts)', () => {
  it('2 chody, Sinumerik → K = zdvih 5, starty Z 3 a 5.5 střídavě, každý přísuv 2×', async () => {
    const { gcode } = await runCamProg(prog({ threadStarts: 2 }));
    const a = analyze(gcode);
    expect(a.pitchWord).toBe('K5');
    expect(a.passX.length).toBe(2 * 6);                       // (5 řezných + 1 jiskřící) × 2 chody
    a.passZ0.forEach((z, i) => expect(z).toBeCloseTo(i % 2 ? 5.5 : 3, 3));
    for (let i = 0; i < a.passX.length; i += 2) expect(a.passX[i + 1]).toBeCloseTo(a.passX[i], 3);
    a.threadZ.forEach(z => expect(z).toBeCloseTo(-20, 3));
    expect(gcode).toMatch(/2 chody, zdvih 5/);
  });

  it('3 chody, Fanuc → F = zdvih, starty o P a 2P dál', async () => {
    const { gcode } = await runCamProg(prog({ threadStarts: 3, threadPitch: 2, controlSystem: 'fanuc' }));
    const a = analyze(gcode);
    expect(a.pitchWord).toBe('F6.');
    expect(a.passZ0.slice(0, 3).map(z => +z.toFixed(3))).toEqual([3, 5, 7]);
  });

  it('1 chod (výchozí) → program beze změny proti bez parametru', async () => {
    const a = await runCamProg(prog({}));
    const b = await runCamProg(prog({ threadStarts: 1 }));
    expect(b.gcode).toBe(a.gcode);
  });

  it('zdvih × otáčky nad rychloposuvem → otáčky sníženy a hlášení', async () => {
    // ⌀20, Vc 200 → 2000 ot/min (LIMS); zdvih 4×2,5 = 10 → 20000 mm/min > 6000
    const { gcode } = await runCamProg(prog({ threadStarts: 4, rapidFeed: 6000 }));
    expect(gcode).toMatch(/G97 S600\b/);
    expect(gcode).toMatch(/Otáčky sníženy z 2000 na 600/);
  });

  it('vnitřní 2 chody → před ústí až za nejvzdálenějším startem', async () => {
    const { gcode } = await runCamProg(prog({ threadStarts: 2, threadExternal: false }));
    const a = analyze(gcode);
    const zOut = parseFloat((gcode.match(/G0 Z([\-0-9.]+)[^\n]*P(?:ř|\u0159)ed ústí/) || gcode.match(/G0 Z([\-0-9.]+).*ústí/) || [])[1]);
    expect(Math.max(...a.passZ0)).toBeCloseTo(5.5, 3);
    expect(zOut).toBeGreaterThan(5.5);
  });
});

// Volba „Posun chodů: natočením vřetena" (7. 12. 2026): všechny chody ze
// stejného Z, úhel startu Sinumerik SF= / Fanuc Q; chody od posledního
// k prvnímu, ať SF (platí dál) skončí na 0.
describe('Závitování – vícechodý závit natočením vřetena (threadStartShift)', () => {
  const sp = { threadStarts: 2, threadStartShift: 'spindle' };
  const thrLines = (gcode) => gcode.split('\n').filter(l => /\bG3[23] Z/.test(l));

  it('Sinumerik → SF=180 pak SF=0 v každém přísuvu, všechny starty Z 3, poslední G33 SF=0', async () => {
    const { gcode } = await runCamProg(prog(sp));
    const a = analyze(gcode);
    expect(a.pitchWord).toBe('K5');
    a.passZ0.forEach(z => expect(z).toBeCloseTo(3, 3));
    const t = thrLines(gcode);
    expect(t.length).toBe(12);
    t.forEach((l, i) => expect(l).toMatch(i % 2 ? /K5 SF=0$/ : /K5 SF=180$/));
    expect(gcode).toMatch(/start natocenim po 180°/);
  });

  it('Fanuc 3 chody → Q240000, Q120000, Q0', async () => {
    const { gcode } = await runCamProg(prog({ ...sp, threadStarts: 3, threadPitch: 2, controlSystem: 'fanuc' }));
    const t = thrLines(gcode);
    expect(t.slice(0, 3).map(l => l.match(/Q(\d+)$/)[1])).toEqual(['240000', '120000', '0']);
    t.forEach(l => expect(l).toMatch(/F6\. Q\d+$/));
  });

  it('Heidenhain → zůstává posun v Z s hlášením', async () => {
    const { gcode } = await runCamProg(prog({ ...sp, controlSystem: 'heidenhain' }));
    expect(gcode).not.toMatch(/SF=/);
    expect(gcode).toMatch(/natočením vřetena program neumí/);
    const a = analyze(gcode);
    expect(a.passZ0.slice(0, 2).map(z => +z.toFixed(3))).toEqual([3, 5.5]);
  });

  it('1 chod s volbou natočení → program beze změny', async () => {
    const a = await runCamProg(prog({}));
    const b = await runCamProg(prog({ threadStartShift: 'spindle' }));
    expect(b.gcode).toBe(a.gcode);
  });

  it('simulace přečte SF= i Q bez varování a dráha jde do Z−20', async () => {
    const { parseManualGCodeToPath } = await import('../js/calculators/cam/gcodeParser.js');
    for (const controlSystem of ['sinumerik', 'fanuc']) {
      const params = { ...baseParams, ...sp, controlSystem };
      const { gcode } = await runCamProg(prog({ ...sp, controlSystem }));
      const path = parseManualGCodeToPath(gcode, params, false);
      expect(path.ncWarnings || []).toEqual([]);
      expect(Math.min(...path.map(p => p.z))).toBeCloseTo(-20, 3);
      path.forEach(p => { expect(Number.isFinite(p.x)).toBe(true); expect(Number.isFinite(p.z)).toBe(true); });
    }
  });
});

describe('Převod řídicího systému – závitový blok vícechodého závitu', () => {
  it('Sinumerik G33 K5 SF=180 ↔ Fanuc G32 F5. Q180000', async () => {
    const { convertGCodeControlSystem } = await import('../js/calculators/cam/controlDialect.js');
    const prms = { ...baseParams };
    const sin = 'G0 X12 Z3\nG33 Z-20.000 K5 SF=180\nG0 X14';
    const fan = convertGCodeControlSystem(sin, 'sinumerik', 'fanuc', prms, false, false, []);
    expect(fan).toMatch(/G32 Z-20\.0*\s+F5\. Q180000/);
    const back = convertGCodeControlSystem(fan, 'fanuc', 'sinumerik', prms, false, false, []);
    expect(back).toMatch(/G33 Z-20\.0*\s+K5 SF=180\b/);
  });
});
