// ╔══════════════════════════════════════════════════════════════╗
// ║  Navrtání a vystružení díry v ose (ops/drillExtras.js)         ║
// ╚══════════════════════════════════════════════════════════════╝
// Uživatel 7. 12. 2026. Pořadí: navrtávák (místo nástroje hlavičky) → vrták
// → výstružník (výjezd posuvem) → závitník. Výběr „prvního vrtáku" nebere
// navrtávák ani výstružník.
import { describe, it, expect } from 'vitest';
import { runCamProg } from './helpers/camHeadless.mjs';
import { parseManualGCodeToPath } from '../js/calculators/cam/gcodeParser.js';
import { buildIsoDrill } from '../js/calculators/isoDrills.js';
import { _isoMagSlot } from '../js/calculators/cam/sim/magSlots.js';
import { isPlainDrillSlot, isReamerSlot } from '../js/calculators/cam/holeTools.js';
import { magazineDrills } from '../js/calculators/cam/live/liveDrillTools.js';

const baseParams = {
  machineType: 'LIMS=2000', mode: 'RADIUS', toolName: 'Vrtak HSS D9.7', speed: 25, feed: 0.15,
  depthOfCut: 2, retractDistance: 2, allowanceX: 0, allowanceZ: 0, finishAllowance: 0,
  doFinishing: false, roughingStrategy: 'longitudinal', roughingSide: 'right',
  stockMode: 'cylinder', stockDiameter: 44, stockLength: 60, stockFace: 2,
  safeX: 150, safeZ: 5, machineStructure: 'lathe', controlSystem: 'sinumerik',
  toolShape: 'drill', toolRadius: 4.85, toolTipAngle: 118, toolLength: 100, toolAngle: 0,
  toolClearanceAngle: 0, holderWidth: 40, holderLength: 60, holderProfile: null,
  respectInsertGeometry: true, rapidClearance: 1, partOffZ: null, threadActive: false,
  drillActive: true, drillZStart: 0, drillDepth: 25, drillDepthFullDia: true,
  drillClearance: 2, drillPeck: 0, drillChipMode: 'clear', drillRetract: 1, drillDwell: 0,
  drillSpot: false, drillSpotChamfer: 0.5, drillReam: false, drillReamDepth: null, drillTap: false,
};
const contourPoints = [
  { id: 1, type: 'G0', x: 0, z: 0, r: 0, mode: 'ABS' },
  { id: 2, type: 'G1', x: 20, z: 0, r: 0, mode: 'ABS' },
  { id: 3, type: 'G1', x: 20, z: -50, r: 0, mode: 'ABS' },
  { id: 4, type: 'G1', x: 0, z: -50, r: 0, mode: 'ABS' },
];
const spot12 = _isoMagSlot(buildIsoDrill({ kind: 'spot90', diameter: 12 }), 3);
const ream10 = _isoMagSlot(buildIsoDrill({ kind: 'ream', diameter: 10 }), 4);
const drill = { ..._isoMagSlot(buildIsoDrill({ kind: 'hss', diameter: 10 }), 5) };
const prog = (over, magazine = [spot12, ream10]) => ({ params: { ...baseParams, ...over }, contourPoints, stockPoints: [], flipX: false, flipZ: false, toolMagazine: magazine });

describe('Navrtání v ose', () => {
  it('navrtávák místo nástroje hlavičky, ⌀ 9,7+2·0,5 = 10,7 → hloubka 5,35 (90°), pak výměna na vrták', async () => {
    const { gcode } = await runCamProg(prog({ drillSpot: true }));
    const L = gcode.split('\n');
    const tools = L.filter(l => /^N\d+ T="/.test(l));
    expect(tools[0]).toMatch(/T="Navrtavak 90 D12" D1 M6/);
    expect(tools[1]).toMatch(/T="Vrtak HSS D9\.7" D1 M6/);
    expect(tools.length).toBe(2);                       // žádná výměna navíc
    const spotLine = L.findIndex(l => /; Navrtání$/.test(l));
    // od čela polotovaru Z2 (přídavek 2 mm, tam vrták vjíždí do materiálu): 2 − 5,35
    expect(L[spotLine]).toMatch(/G1 Z-3\.350 F0\.12/);
    expect(L[spotLine + 1]).toMatch(/G4 F0\.3/);
    // navrtání je před vrtáním
    expect(spotLine).toBeLessThan(L.findIndex(l => /; Vrtání$/.test(l)));
  });

  it('chybí navrtávák dost velký → hlášení, program vrtá bez navrtání', async () => {
    const { gcode } = await runCamProg(prog({ drillSpot: true }, [ream10]));
    expect(gcode).toMatch(/chybí navrtávák ⌀ ≥ 10,7/);
    expect(gcode).not.toMatch(/Navrtavak/);
  });
});

describe('Vystružení v ose', () => {
  it('výstružník ⌀10 po vrtáku ⌀9,7: na válcovou hloubku 25, výjezd posuvem', async () => {
    const { gcode } = await runCamProg(prog({ drillReam: true }));
    const L = gcode.split('\n');
    const i = L.findIndex(l => /; Vystružení$/.test(l));
    expect(L[i]).toMatch(/G1 Z-25\.000 F0\.18/);
    expect(L[i + 1]).toMatch(/G1 Z3\.000 F0\.18 ; Výjezd posuvem/);
    expect(gcode).toMatch(/T="Vystruznik H7 D10" D1 M6/);
    // Vc 10 → n = 10·1000/(π·10) = 318
    expect(gcode).toMatch(/G97 S318 M3 ; Vystružení ⌀10 \(přídavek 0,3\)/);
    expect(i).toBeGreaterThan(L.findIndex(l => /; Vrtání$/.test(l)));
  });

  it('přídavek mimo doporučení → varování; chybí výstružník → ➕ z katalogu', async () => {
    const small = await runCamProg(prog({ drillReam: true, toolRadius: 4.97, toolName: 'Vrtak D9.94' }));
    expect(small.gcode).toMatch(/přídavek 0,06 mm na ⌀ je malý/);
    const none = await runCamProg(prog({ drillReam: true }, [spot12]));
    expect(none.gcode).toMatch(/chybí výstružník .*přidá ⌀10 z 📚 katalogu/);
  });

  it('navrtání + vrtání + vystružení: simulace jde na dno vystružení, bez nesimulovaných řádků', async () => {
    const params = { ...baseParams, drillSpot: true, drillReam: true };
    const { gcode } = await runCamProg(prog({ drillSpot: true, drillReam: true }));
    const path = parseManualGCodeToPath(gcode, params, false);
    expect(path.unsimulated || []).toEqual([]);
    expect(path.some(p => Math.abs(p.z + 25) < 1e-6 && Math.abs(p.x) < 1e-6)).toBe(true);
  });
});

describe('Výběr vrtáku ze zásobníku', () => {
  it('navrtávák a výstružník nejsou „vrták"', () => {
    expect(isReamerSlot(ream10)).toBe(true);
    expect(isPlainDrillSlot(ream10)).toBe(false);
    expect(isPlainDrillSlot(spot12)).toBe(false);
    expect(isPlainDrillSlot(drill)).toBe(true);
    expect(magazineDrills([spot12, ream10, drill]).map(d => d.slot)).toEqual([5]);
  });
});
