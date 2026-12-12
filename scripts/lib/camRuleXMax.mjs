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
// ÚSEK „PO PŘEDCHOZÍM" (xLimits.afterPrev): materiál nad X max vzal předchozí
// úsek, ale generátor i emise počítají se surovým polotovarem — nájezd
// (rampa z povrchu, nájezd po límci) proto začne nad stropem a sjede pod něj.
// Ve skutečnosti jede vzduchem: takový NÁJEZD (běh posuvů od rychloposuvu až
// po první bod pod stropem) se hlásí označený. Oříznout ho v generátoru nejde
// bez modelu materiálu po předchozích úsecích — zkoušeno 12. 12. 2026: začátek
// rampy na stropu dal sjezd surovým polotovarem pod 52–90° (P6). Vrstva, která
// pod strop vůbec nesjede, a řez nad stropem po dosednutí zůstávají chybou.
// Čelní strategie se tu neměří (prohozené osy měření).

const TOL_X = 0.02;   // mm nad stropem, než se bod počítá

/**
 * @param {object} o
 * @param {number|null} o.xMax 📐 X max (null = neplatí)
 * @param {number} o.noseLift zdvih nosu (strop dráhy = xMax + noseLift)
 * @param {boolean} [o.afterPrev] úsek „po předchozím" (nájezd nad stropem = vzduch)
 */
export function makeXMaxCheck({ xMax, noseLift = 0, afterPrev = false }) {
  const found = [];
  const on = Number.isFinite(xMax);
  const ceiling = on ? xMax + noseLift : Infinity;
  const over = (x) => x > ceiling + TOL_X;
  // Běh posuvů od posledního rychloposuvu: pohyby nad stropem před prvním
  // bodem pod ním čekají, než se ukáže, jestli šlo o nájezd.
  let pending = [], below = true;
  const flush = (entry) => {
    for (const q of pending) found.push(entry && afterPrev ? { ...q, mark: 'nájezd vzduchem po předchozím úseku' } : q);
    pending = [];
  };
  /**
   * Pohyb posuvem a → b; `prevType` / `nextType` = typ pohybu před ním / za ním.
   */
  const note = (i, a, b, prevType, nextType, fin = false) => {
    if (!on) return;
    if (prevType === 'G0') { flush(false); below = !over(a.x); }
    if (over(a.x) || over(b.x)) {
      const retract = !over(a.x) && b.x > a.x && (nextType === 'G0' || nextType === null);
      const approach = prevType === 'G0' && Math.abs(b.z - a.z) < 1e-6 && b.x < a.x && !over(b.x);
      if (!retract && !approach) {
        const q = { i, v: Math.max(a.x, b.x) - ceiling, fin };
        if (below) found.push(q); else pending.push(q);
      }
    }
    if (!below && !over(b.x)) { below = true; flush(true); }
    if (nextType === 'G0' || nextType === null) { flush(false); below = true; }
  };
  return { note, found, ceiling };
}
