// ╔══════════════════════════════════════════════════════════════╗
// ║  ČELNĚ: přední část držáku (pravidlo 2)                         ║
// ╚══════════════════════════════════════════════════════════════╝
// Pravidlo 2 (rozšířeno 11. 12. 2026): držák se musí vejít CELÝ, i částí
// PŘED hrotem. Čelní hlídání (holderGuard.js) mělo jen spodek držáku na
// obrobené straně (`holderBottomProfile`). Neutrální držák (SRDCN, PDNNN:
// tělo ±12,5 mm kolem hrotu) ale sahá i na stranu, kde ještě stojí
// materiál dalších vrstev. Nález 13. 12. 2026: odlitek uživatele, kotouč
// před čelem Z−8,5…0 čelně zleva nožem SRDCN — první vrstva jela na osu
// a přední část držáku projela neobrobeným polotovarem (validátor 9 kolizí,
// 131 mm²).
//
// Tady je profil spodku té přední části: v osové vzdálenosti `d` před
// hrotem leží nejnižší bod držáku o `bottomAt(d)` výš (radiálně) než hrot.
// Pás nad destičkou (`insFront`) se přeskakuje — tam je tělo destičky,
// která si materiál své vrstvy bere sama.

import { holderWorldLoop } from '../../collisionValidator.js';
import { insertWorldLoop } from '../../materialRemoval.js';

const EDGE = 0.05;   // mm za přední hranou destičky, odkud se držák měří

/**
 * @param {object} prms parametry CAM
 * @returns {null | { reach: number, insFront: number, bottomAt: (d: number) => number|null }}
 *   null = držák před hrot nesahá (běžný pravý/levý nůž)
 */
export function holderFrontProfile(prms) {
  const loop = holderWorldLoop(prms, false);   // +z = k obrobené straně
  if (!loop || loop.length < 3) return null;
  const zMin = Math.min(...loop.map(p => p.z));
  if (!(zMin < -0.05)) return null;
  const ins = insertWorldLoop(prms, false);
  const insFront = ins && ins.length >= 3 ? Math.max(0, -Math.min(...ins.map(p => p.z))) : 0;
  const bottomAt = (d) => {
    const zq = -d;
    if (zq < zMin - 1e-9 || zq > 1e-9) return null;
    let lo = null;
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const a = loop[i], b = loop[(i + 1) % n];
      if ((a.z <= zq && b.z >= zq) || (b.z <= zq && a.z >= zq)) {
        const dz = b.z - a.z;
        const x = Math.abs(dz) < 1e-12 ? Math.min(a.x, b.x) : a.x + (b.x - a.x) * ((zq - a.z) / dz);
        if (lo === null || x < lo) lo = x;
      }
    }
    return lo;
  };
  // Držák, který před destičku nepřesahuje (upichovák: čepel končí v rovině
  // přední hrany plátku), se materiálu před hrotem jen dotýká bokem.
  if (!(-zMin > insFront + EDGE)) return null;
  return { reach: -zMin, insFront: insFront + EDGE, bottomAt };
}
