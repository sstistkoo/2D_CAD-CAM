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
// Úsek „po předchozím" NEMÁ výjimku: jeho polotovar je v projektu už obrobený
// předchozími úseky (camSimulator.js `sectionPathsNow` → `machinedFor`), takže
// co nad X max stojí, je skutečný zbytek. Odlitek uživatele, úsek 5: límec
// X30,82 Z9,5…0 po úseku 4 nad X max 28,702 — nůž z projektu (PSBNR) ho nechá,
// rampa nožů DN/CL/VJ a nájezd kulatých do něj zaříznou. (12. 12. 2026 tu byla
// chybná výjimka „nájezd vzduchem po předchozím úseku" — vychází z omylu,
// že kontrola měří surový polotovar; 13. 12. odstraněna.)
// Čelní strategie se tu neměří (prohozené osy měření).

const TOL_X = 0.02;   // mm nad stropem, než se bod počítá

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
  /**
   * Pohyb posuvem a → b; `prevType` / `nextType` = typ pohybu před ním / za ním.
   */
  const note = (i, a, b, prevType, nextType, fin = false) => {
    if (!on || (!over(a.x) && !over(b.x))) return;
    const retract = !over(a.x) && b.x > a.x && (nextType === 'G0' || nextType === null);
    const approach = prevType === 'G0' && Math.abs(b.z - a.z) < 1e-6 && b.x < a.x && !over(b.x);
    if (retract || approach) return;
    found.push({ i, v: Math.max(a.x, b.x) - ceiling, fin });
  };
  return { note, found, ceiling };
}
