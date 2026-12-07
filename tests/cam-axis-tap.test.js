// ╔══════════════════════════════════════════════════════════════╗
// ║  Závit závitníkem v ose vřetena (po vrtání, ops/drillTap.js)   ║
// ╚══════════════════════════════════════════════════════════════╝
// Uživatel 7. 12. 2026. Vrták ⌀8,5 → auto M10×1,5, závitník ze zásobníku,
// pevně: Sinumerik SPOS + G331/G332, Fanuc M29 + G84 + G80; plovoucí pouzdro
// G1 F=P, M4, G1, M3 (Sinumerik G63). Simulace dráhu přehraje.
import { describe, it, expect } from 'vitest';
import { runCamProg } from './helpers/camHeadless.mjs';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';
import { buildIsoTap } from '../js/calculators/isoTaps.js';
import { _isoMagSlot } from '../js/calculators/cam/sim/magSlots.js';

const baseParams = {
  machineType: 'LIMS=2000', mode: 'RADIUS', toolName: 'Vrtak D8.5', speed: 25, feed: 0.15,
  depthOfCut: 2, retractDistance: 2, allowanceX: 0, allowanceZ: 0, finishAllowance: 0,
  doFinishing: false, roughingStrategy: 'longitudinal', roughingSide: 'right',
  stockMode: 'cylinder', stockDiameter: 44, stockLength: 60, stockFace: 2,
  safeX: 150, safeZ: 5, machineStructure: 'lathe', controlSystem: 'sinumerik',
  toolShape: 'drill', toolRadius: 4.25, toolTipAngle: 118, toolLength: 100, toolAngle: 0,
  toolClearanceAngle: 0, holderWidth: 40, holderLength: 60, holderProfile: null,
  respectInsertGeometry: true, rapidClearance: 1, partOffZ: null, threadActive: false,
  drillActive: true, drillZStart: 0, drillDepth: 25, drillDepthFullDia: true,
  drillClearance: 2, drillPeck: 0, drillChipMode: 'clear', drillRetract: 1, drillDwell: 0,
  drillTap: true, drillTapThread: '', drillTapDepth: null, drillTapRigid: true,
};
const contourPoints = [
  { id: 1, type: 'G0', x: 0, z: 0, r: 0, mode: 'ABS' },
  { id: 2, type: 'G1', x: 20, z: 0, r: 0, mode: 'ABS' },
  { id: 3, type: 'G1', x: 20, z: -50, r: 0, mode: 'ABS' },
  { id: 4, type: 'G1', x: 0, z: -50, r: 0, mode: 'ABS' },
];
const tapSlot = { ..._isoMagSlot(buildIsoTap({ thread: 'M10' }), 7) };
const prog = (over, magazine = [tapSlot]) => ({ params: { ...baseParams, ...over }, contourPoints, stockPoints: [], flipX: false, flipZ: false, toolMagazine: magazine });
const tapBody = (gcode) => {
  const L = gcode.split('\n');
  const s = L.findIndex(l => l.includes('ZAVIT ZAVITNIKEM'));
  return s < 0 ? [] : L.slice(s, L.findIndex((l, i) => i > s && /G96/.test(l)));
};

describe('Závit závitníkem v ose', () => {
  it('Sinumerik pevně: T závitníku, G97 z Vc, SPOS, G331 na hloubku 25 − 2P, G332 zpět', async () => {
    const { gcode } = await runCamProg(prog({}));
    const b = tapBody(gcode).join('\n');
    expect(b).toMatch(/T="[^"]*M10[^"]*" D1 M6/);
    // Vc 10 (HSS-E B) → n = 10·1000/(π·10) = 318
    expect(b).toMatch(/G97 S318 M3/);
    expect(b).toMatch(/SPOS=0/);
    expect(b).toMatch(/G331 Z-22\.000 K1\.5 S318/);
    expect(b).toMatch(/G332 Z3\.000 K1\.5/);
    expect(gcode).toMatch(/hloubka 22\.000, pevne upnuti/);
  });

  it('Fanuc pevně: M29 S + G84 Z R0 F1.5 + G80', async () => {
    const { gcode } = await runCamProg(prog({ controlSystem: 'fanuc' }));
    const b = tapBody(gcode).join('\n');
    expect(b).toMatch(/M29 S318/);
    expect(b).toMatch(/G84 Z-22\.000 R0 F1\.5/);
    expect(b).toMatch(/G80/);
  });

  it('plovoucí pouzdro: Sinumerik G1 G63 F=P, M4, ven, M3; Heidenhain vždy plovoucí', async () => {
    const s = tapBody((await runCamProg(prog({ drillTapRigid: false }))).gcode).join('\n');
    expect(s).toMatch(/G1 G63 Z-22\.000 F1\.5[\s\S]*M4[\s\S]*G1 G63 Z3\.000 F1\.5[\s\S]*M3/);
    const h = tapBody((await runCamProg(prog({ controlSystem: 'heidenhain' }))).gcode).join('\n');
    expect(h).not.toMatch(/G331|G84/);
    expect(h).toMatch(/G1 Z-22\.000 F1\.5[\s\S]*M4/);
  });

  it('chybí závitník v zásobníku → bez závitu, hlášení', async () => {
    const { gcode } = await runCamProg(prog({}, []));
    expect(gcode).not.toMatch(/G331/);
    expect(gcode).toMatch(/chybí závitník M10/);
  });

  it('vrták nesedí na předvrtání zvoleného závitu → varování; vypnuto → program jen vrtá', async () => {
    const { gcode } = await runCamProg(prog({ drillTapThread: 'M12' }, [tapSlot, _isoMagSlot(buildIsoTap({ thread: 'M12' }), 8)]));
    expect(gcode).toMatch(/předvrtání má být ⌀10,2/);
    const off = await runCamProg(prog({ drillTap: false }));
    expect(off.gcode).not.toMatch(/ZAVIT ZAVITNIKEM/);
  });

  it('simulace: G331/G332 i G84 jdou na dno závitu a zpět, bez nesimulovaných cyklů', async () => {
    for (const controlSystem of ['sinumerik', 'fanuc']) {
      const params = { ...baseParams, controlSystem };
      const { gcode } = await runCamProg(prog({ controlSystem }));
      const path = parseManualGCodeToPath(gcode, params, false);
      expect(path.unsimulated || []).toEqual([]);
      const L = gcode.split('\n');
      const tapLine = L.findIndex(l => /G331|G84/.test(l));
      const pts = path.filter(p => p.originalLineIdx === tapLine);
      expect(pts.some(p => Math.abs(p.z + 22) < 1e-6 && Math.abs(p.x) < 1e-6)).toBe(true);
      // po cyklu nástroj znovu nad dírou (R rovina Z3)
      const after = path.filter(p => p.originalLineIdx > tapLine);
      expect(after[0].z).toBeGreaterThan(0);
    }
  });
});
