// ╔══════════════════════════════════════════════════════════════╗
// ║  KONTROLA PRAVIDLA 12: řezný pohyb nad 📐 X max                 ║
// ╚══════════════════════════════════════════════════════════════╝
// Pravidlo 12: „Nad X max se neobrábí." Generátor drží střed nosu pod stropem
// dráhy (X max + zdvih nosu): dojezd i nájezd po obrysu se tam utne, rampa
// v úseku „po předchozím" tam začne (ops/long/leadOutHead.js). Do 12. 12. 2026
// to kontrola neměřila — dojezd po límci X31,566 nad X max 28,702 (odlitek,
// úsek 5) se našel jen pohledem do G-kódu.
//
// Měří se DRÁHA, ne materiál (uživatel 12. 12. 2026: „každý řezný pohyb nad
// stropem kromě odskoku"). Porušení = pohyb posuvem (ne G0), jehož střed nosu
// vyjede nad strop. Nepočítá se:
//  - odskok: stoupá z místa na stropu nebo pod ním a po něm jede rychloposuv;
//  - nájezd: po rychloposuvu sjede čistě v X na strop nebo pod něj.
//
// NÁJEZD PŘES KŮŽI (13. 12. 2026): nájezd shora (běh posuvů od rychloposuvu
// po první bod pod stropem), který nad X max řeže nejvýš kůži do SKIN, se
// nepočítá — stejná tolerance jako v generátoru (ops/long/xMaxEntry.js).
// Kůže je nepřesnost po předchozím úseku s X min na téže čáře (odlitek u5:
// X28,75–28,8 nad X max 28,702, rampa 5° nože CL). Vrstva, která pod strop
// nesjede, a řez nad stropem po dosednutí se počítají vždy.
//
// Úsek „po předchozím" NEMÁ výjimku: jeho polotovar je v projektu už obrobený
// předchozími úseky (camSimulator.js `sectionPathsNow` → `machinedFor`), takže
// co nad X max stojí, je skutečný zbytek. Odlitek uživatele, úsek 5: límec
// X30,82 Z9,5…0 po úseku 4 nad X max 28,702 — generátor nájezd přes něj
// nevydá a nabídne zvednutí X max (xMaxEntry.js). (12. 12. 2026 tu byla
// chybná výjimka „nájezd vzduchem po předchozím úseku" — 13. 12. odstraněna.)
// Čelní strategie se tu neměří (prohozené osy měření).

const TOL_X = 0.02;   // mm nad stropem, než se bod počítá
const SKIN = 0.2;     // mm polotovaru nad X max, které nájezd smí projet (= generátor)

/**
 * @param {object} o
 * @param {number|null} o.xMax 📐 X max (null = neplatí)
 * @param {number} o.noseLift zdvih nosu (strop dráhy = xMax + noseLift)
 */
export function makeXMaxCheck({ xMax, noseLift = 0 }) {
  const found = [];
  const on = Number.isFinite(xMax);
  const ceiling = on ? xMax + noseLift : Infinity;
  const over = (x) => x > ceiling + TOL_X;
  // Řeže pohyb polotovar nad X max silnější než kůže? (střed nosu nad X max,
  // spodek nosu pod vrškem materiálu; `topAt(z)` = vršek materiálu před pohybem)
  const cutsOver = (a, b, topAt) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1));
    for (let k = 0; k <= n; k++) {
      const x = a.x + (b.x - a.x) * k / n, z = a.z + (b.z - a.z) * k / n;
      if (!(x > xMax + TOL_X)) continue;
      const t = topAt(z);
      if (t !== null && t > xMax + SKIN && x - noseLift < t - TOL_X) return true;
    }
    return false;
  };
  let pending = [], below = true;
  /**
   * Pohyb posuvem a → b; `prevType` / `nextType` = typ pohybu před ním / za ním.
   * @param {(z:number) => number|null} [topAt] vršek materiálu před pohybem
   */
  const note = (i, a, b, prevType, nextType, fin = false, topAt = null) => {
    if (!on) return;
    if (prevType === 'G0') { found.push(...pending); pending = []; below = !over(a.x); }
    if (over(a.x) || over(b.x)) {
      const retract = !over(a.x) && b.x > a.x && (nextType === 'G0' || nextType === null);
      const approach = prevType === 'G0' && Math.abs(b.z - a.z) < 1e-6 && b.x < a.x && !over(b.x);
      if (!retract && !approach) {
        const q = { i, v: Math.max(a.x, b.x) - ceiling, fin };
        // Nájezd: počká, jestli běh sjede pod strop; přes kůži se nepočítá.
        if (!below && typeof topAt === 'function' && !cutsOver(a, b, topAt)) pending.push(q);
        else found.push(q);
      }
    }
    if (!below && !over(b.x)) { below = true; pending = []; }
    if (nextType === 'G0' || nextType === null) { found.push(...pending); pending = []; below = true; }
  };
  return { note, found, ceiling };
}
