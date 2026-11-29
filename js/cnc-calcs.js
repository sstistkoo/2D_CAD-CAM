// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – CNC Kalkulátory (barrel re-export)                  ║
// ╚══════════════════════════════════════════════════════════════╝

export { openCuttingCalc } from './calculators/cutting.js';
export { openTaperCalc } from './calculators/taper.js';
export { openThreadCalc } from './calculators/thread.js';
export { openConvertCalc } from './calculators/convert.js';
export { openWeightCalc } from './calculators/weight.js';
export { openToleranceCalc } from './calculators/tolerance.js';
export { openRoughnessCalc } from './calculators/roughness.js';
export { openDrillCalc } from './calculators/drill.js';
export { openNoseRadiusCalc } from './calculators/noseRadius.js';
export { openBoltCircleCalc } from './calculators/boltCircle.js';
export { openWireMeasureCalc } from './calculators/wireMeasure.js';
export { openCornerCalc } from './calculators/corner.js';
export { openInsertCalc } from './calculators/insert.js';
export { openGcodeReference } from './calculators/gcode.js';
export { openMcodeReference } from './calculators/mcode.js';
export { openSinumerikHub } from './calculators/sinumerikHub.js';
export { openFanucHub } from './calculators/fanucHub.js';
export { openHeidenhainHub } from './calculators/heidenhainHub.js';
export { openCncEditor } from './calculators/cncEditor.js';
// CAM simulátor (a s ním CAM editor, hrubování, ~190 modulů / 2,9 MB) se
// načte až při otevření — start aplikace o ~40 % méně JS (výkon, 29. 11. 2026).
// camToolPicker ale musí být načtený hned: registruje bridge.get/applyCamToolGeometry,
// přes které projectManager ukládá a otevírá CAM nůž i bez otevřeného CAM.
import './calculators/cam/camToolPicker.js';
export function openCamSimulator(...args) {
  return import('./calculators/camSimulator.js').then((m) => m.openCamSimulator(...args));
}