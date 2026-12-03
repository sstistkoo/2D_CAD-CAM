// Id nového bodu obrysu / polotovaru / díry (S.contourPoints, S.stockPoints,
// S.borePoints). Editor bodů hledá bod podle id (camSimulator.js data-id,
// data-insertid, data-deleteid), takže dvě stejná id = úprava nebo smazání
// jiného bodu. Samotné `Date.now()` stejné id dát může: několik vložení v jedné
// smyčce (průsečíky s čelistmi), nebo body z importu číslované od dřívějšího
// času (`idBase + i`, gcodeParser.js). Proto vždy větší než všechna existující.
// Kontrola 3. 12. 2026.

/**
 * @param {...Array<{id?:number}>|undefined} lists seznamy bodů, ve kterých musí být id jedinečné
 * @returns {number}
 */
export function newPointId(...lists) {
  let max = -Infinity;
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      const id = p && Number(p.id);
      if (Number.isFinite(id) && id > max) max = id;
    }
  }
  return Math.max(Date.now(), max + 1);
}
