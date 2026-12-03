// Ukázkový díl CAM simulátoru — ukáže se, když z CAD nepřišla žádná kontura
// a v localStorage není uložená jiná.
//
// Souřadnice jsou NAKRESLENÉ V PRŮMĚRU (X 20–80 = Ø). CAM ale mód osy X
// přebírá z CAD (`syncParamsFromCad`) a v režimu poloměru se ukázka
// vykreslila dvakrát tlustší — oblouk R10 mezi body se pak ani nevešel
// („Rádius R10 je příliš malý“, kontrola na mobilu 3. 12. 2026). Proto se
// ukázka vždy načítá v průměru, jak je nakreslená (uživatel 3. 12. 2026).
export const DEMO_MODE = 'DIAMON';

const CONTOUR = [
  { id: 1, type: 'G0', x: 0, z: 0, r: 0, mode: 'ABS' },
  { id: 2, type: 'G1', x: 20, z: 0, r: 0, mode: 'ABS' },
  { id: 3, type: 'G1', x: 20, z: -15, r: 0, mode: 'ABS' },
  { id: 4, type: 'G1', x: 30, z: -15, r: 0, mode: 'ABS' },
  { id: 5, type: 'G1', x: 35, z: -25, r: 0, mode: 'ABS' },
  { id: 6, type: 'G1', x: 35, z: -40, r: 0, mode: 'ABS' },
  { id: 7, type: 'G2', x: 55, z: -50, r: 10, mode: 'ABS' },
  { id: 8, type: 'G1', x: 55, z: -55, r: 0, mode: 'ABS' },
  { id: 9, type: 'G1', x: 55, z: -65, r: 0, mode: 'ABS' },
  { id: 10, type: 'G3', x: 65, z: -75, r: 12, mode: 'ABS' },
  { id: 11, type: 'G1', x: 80, z: -100, r: 0, mode: 'ABS' },
];
const STOCK = [
  { id: 101, type: 'G0', x: 85, z: 2, r: 0, mode: 'ABS' },
  { id: 102, type: 'G1', x: 85, z: -105, r: 0, mode: 'ABS' },
  { id: 103, type: 'G1', x: 0, z: -105, r: 0, mode: 'ABS' },
];

/** Čerstvá kopie ukázkové kontury. */
export const demoContour = () => CONTOUR.map((p) => ({ ...p }));
/** Čerstvá kopie ukázkového polotovaru. */
export const demoStock = () => STOCK.map((p) => ({ ...p }));

const sig = (pts) => (pts || []).map((p) => `${p.type}|${+p.x}|${+p.z}|${+p.r || 0}|${p.mode || 'ABS'}`).join(';');
const DEMO_SIG = sig(CONTOUR);
/** Je kontura (beze změn) ukázkový díl? Id se nepočítají. */
export const isDemoContour = (pts) => sig(pts) === DEMO_SIG;
