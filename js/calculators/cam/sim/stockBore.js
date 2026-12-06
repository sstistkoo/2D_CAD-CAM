// Válcový polotovar s otvorem (`stockBore`, ⌀) pro simulaci: náboj kola nebo kroužek
// z programu ze stroje (polotovar z dráhy, stockFromPath.js). Čte ho jen simulace
// přes simStockArgs (grooveSim.js) – úběr, varování rychloposuvu, držák. Generování
// drah CAM otvor nečte (beze změny).

/**
 * Válec s otvorem `stockBore` (jen simulace – úběr, varování, držák; dráhy CAM ho
 * nečtou) jako profil odlitku: buildStockLoopRaw profil uzavírá k ose, proto začíná
 * i končí na stěně otvoru u spodku (spoj k ose je nulové plochy).
 * @param {object} prms
 * @returns {[object, { type: 'line', p1: {x:number,z:number}, p2: {x:number,z:number} }[]] | null}
 */
export function boreStockArgs(prms) {
  if (prms.stockMode !== 'cylinder') return null;
  const R = (parseFloat(prms.stockDiameter) || 0) / 2, r = (parseFloat(prms.stockBore) || 0) / 2;
  const top = parseFloat(prms.stockFace) || 0, bot = -(parseFloat(prms.stockLength) || 0);
  if (!(r > 0) || r >= R || top <= bot) return null;
  const pts = [{ x: r, z: bot }, { x: r, z: top }, { x: R, z: top }, { x: R, z: bot }, { x: r, z: bot }];
  return [{ ...prms, stockMode: 'casting' }, pts.slice(1).map((p2, k) => ({ type: 'line', p1: pts[k], p2 }))];
}
