// Dotyk OBRYSU DESTIČKY s polotovarem pro čelní průchod (16. 12. 2026).
//
// Mřížka čelních vrstev se u polygonu s předstihem hrany (`faceLayerEdgeLead`,
// neutrální DN 62,5°) dělí od místa, kde se čela dotkne HRANA destičky, ne
// nos — první vrstvy pak stojí nosem NAD čelem a řeže jen spodní hrana, která
// sahá až 7,2 mm pod nos a 12 mm radiálně ven. Mez dotyku i start rychloposuvu
// počítané z nosu takovou vrstvu zahodily („nos se nedotkne = vzduch"), resp.
// by rychloposuv postavily s hranou v materiálu.
//
// Bod obrysu (dx, dz) je při středu nosu v X v materiálu, když X + dx leží pod
// horní hranou plánovací smyčky v řádku z + dz. Průchod tedy řeže, dokud je
// střed pod  max(top(z + dz) − dx)  přes body obrysu — to vrací `edgeTouchAt`.
import { insertWorldLoop } from '../../toolEnvelope.js';
import { topXOnLoop } from '../../camMath.js';

/**
 * @param {{prms:object, planLoop:Array<{x:number,z:number}>|null, step?:number}} o
 * @returns {((z:number)=>number)|null} mez dotyku středu nosu (−∞ = nic), null = není obrys
 */
export function makeEdgeTouchAt({ prms, planLoop, step = 0.5 }) {
  const loop = insertWorldLoop(prms, false);
  if (!planLoop || !loop || loop.length < 3) return null;
  const pts = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step - 1e-9));
    for (let k = 0; k < n; k++) pts.push({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n });
  }
  return (z) => {
    let m = -Infinity;
    for (const p of pts) {
      const top = topXOnLoop(planLoop, z + p.z);
      if (top !== null && top - p.x > m) m = top - p.x;
    }
    return m;
  };
}
