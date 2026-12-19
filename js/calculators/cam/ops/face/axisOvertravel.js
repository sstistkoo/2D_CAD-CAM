// Přejezd čelní vrstvy za osu (16. 12. 2026, průchod nožů čelně, úsek 1 CB).
//
// Vrstva nad vrškem dílu jede k ose. Se středem nosu na X0 pokryje sloupec
// u osy jen obrys destičky nad nosem — u CB stoupá hrana k obrobené straně
// pod 25°, takže na poloměru 0,3 mm sahá jen 2,5 mm nad střed. Mezi vrstvami
// po ap 4 tak u osy zůstával „čep" (kontrola: „Z 0,3…0,5: až 16 mm nad
// přídavkem"). Za osou je zrcadlově týž materiál (pravidlo 21 u karuselu,
// totéž platí na soustruhu): destička o `e` za osou bere sloupec poloměru r
// body obrysu na relativním x = r + e i e − r. Hledá se nejmenší `e`, při
// kterém výška obrysu v každém sloupci u osy je aspoň krok vrstvy.
//
// Strop max(2 × rádius nosu, 3 mm). Dřív jen 2 × R (1,6 mm u R 0,8): VJ (35°,
// potřebuje ~3 mm) nechával u osy čep a úsek 1 hlásil zbytek na dně. Uživatel
// 18. 12. 2026: strop zvednout na 3 mm (DN potřebuje 2,1 mm). Delší přejezd by
// destička jela po zrcadlové straně zbytečně daleko — čep se aspoň zmenší.
import { insertWorldLoop } from '../../toolEnvelope.js';

/** Výška obrysu (max z − min z) ve svislici relativního x; −1 = mimo obrys. */
export function spanAt(loop, x) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    if (a.x === b.x || (a.x - x) * (b.x - x) > 0) continue;
    const z = a.z + (b.z - a.z) * (x - a.x) / (b.x - a.x);
    if (z < lo) lo = z;
    if (z > hi) hi = z;
  }
  return hi > lo ? hi - lo : -1;
}

/**
 * @param {object} prms
 * @param {number} step  krok vrstev (ap)
 * @returns {number} přejezd středu nosu za osu v mm (0 = netřeba)
 */
export function faceAxisOvertravel(prms, step) {
  const loop = insertWorldLoop(prms, false);
  const R = Math.max(parseFloat(prms.toolRadius) || 0, 0);
  if (!loop || loop.length < 3 || !(step > 0)) return 0;
  const cap = Math.max(2 * R, 3);
  const pip = (e) => {
    for (let r = 0; r <= R + 3; r += 0.02) {
      const s = Math.max(spanAt(loop, r + e), e > r ? spanAt(loop, e - r) : -1);
      if (s < step - 1e-6) return true;
    }
    return false;
  };
  let e = 0;
  while (e < cap && pip(e)) e = Math.min(cap, e + 0.02);
  return e > 1e-6 ? Math.ceil(e * 100 - 1e-7) / 100 : 0;
}

/**
 * Pokryje vrstva sama stěnu rovnoběžnou s osou až k předchozí vrstvě? Sloupce
 * mezi stěnou a středem nosu (relativní x ∈ ⟨−R, 0⟩) bere jen obrys nad a pod
 * nosem; výška obrysu tam musí být aspoň krok. U CB / SB ne (hrana k obrobené
 * straně stoupá pod 25° / 15°) — utnutý dojezd v rohu nechal na plášti hřebínek
 * (úsek 1: „Z 9,5: až 1,99 mm"). Stejná geometrie jako čep u osy výš.
 */
export function faceWallCovered(prms, step) {
  const loop = insertWorldLoop(prms, false);
  const R = Math.max(parseFloat(prms.toolRadius) || 0, 0);
  if (!loop || loop.length < 3) return true;
  for (let x = -R + 0.05; x <= 1e-9; x += 0.05) if (spanAt(loop, x) < step - 1e-6) return false;
  return true;
}
