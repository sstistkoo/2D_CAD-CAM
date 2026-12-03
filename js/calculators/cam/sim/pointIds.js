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

/**
 * Opraví stejná id v uložených bodech (výkresy z doby před `newPointId`,
 * kontrola 3. 12. 2026). První výskyt id zůstává, další dostanou nové.
 * Jedinečnost platí přes všechny předané seznamy dohromady (jako u
 * `newPointId`). Mění body na místě.
 * @param {...Array<{id?:number}>|undefined} lists
 * @returns {number} kolik id se změnilo
 */
export function dedupePointIds(...lists) {
  const seen = new Set();
  const dup = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      if (!p || p.id === undefined || p.id === null) continue;
      if (seen.has(p.id)) dup.push(p); else seen.add(p.id);
    }
  }
  for (const p of dup) { p.id = newPointId(...lists); }
  return dup.length;
}
