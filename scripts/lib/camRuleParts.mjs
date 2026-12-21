// ╔══════════════════════════════════════════════════════════════╗
// ║  KONTROLA PRAVIDEL: projekt rozdělený na úseky (opParts)       ║
// ╚══════════════════════════════════════════════════════════════╝
// Projekt z aplikace nese úseky v `opParts` — každý má vlastní parametry,
// meze Z/X a polotovar PO předchozích úsecích. Na stroji běží právě tyhle
// úseky, ne celý profil najednou (uživatel 9. 12. 2026, odlitek v 5 úsecích).
// Položka `soubor.camprog#usekN` (N od 1) měří N-tý úsek; složka
// `tests/fixtures/cam-parts` se v --fixtures rozloží na všechny úseky.
//
// ZBYTEK POD MEZÍ X (pravidlo 12 / 📐 Rozsah X): úsek „do Ø…" se zapnutým
// X min nechá materiál pod mezí schválně — dobírá ho další úsek „pod Ø…".
// Nad X max se podle pravidla 12 neobrábí vůbec. Takový zbytek je volba
// uživatele, ne chybějící vrstva; kontrola ho označí.

/** Počet úseků projektu (0 = projekt bez úseků). */
export function partCount(prog) {
  return Array.isArray(prog && prog.opParts) ? prog.opParts.length : 0;
}

/**
 * Projekt jednoho úseku tak, jak ho aplikace počítá: parametry, meze
 * a polotovar úseku; kontura a ostatní zůstávají z projektu.
 * @param {object} prog načtený .camprog
 * @param {number} n pořadí úseku od 1
 * @returns {object|null} null = úsek neexistuje
 */
export function partProg(prog, n) {
  const part = partCount(prog) >= n && n >= 1 ? prog.opParts[n - 1] : null;
  if (!part || !part.params) return null;
  const rest = { ...prog };
  delete rest.opParts; delete rest.activePart;
  return {
    ...rest,
    params: part.params,
    zLimits: part.zLimits || rest.zLimits,
    xLimits: part.xLimits || rest.xLimits,
    stockPoints: Array.isArray(part.stockPoints) && part.stockPoints.length ? part.stockPoints : rest.stockPoints,
  };
}

/**
 * Část zbytku na dně UVNITŘ zapnutého 📐 rozsahu X. Po vzorcích Z (krok 0,25):
 * pod X min je zbytek volba uživatele (dobere další úsek „pod Ø…"), nad
 * X max se podle pravidla 12 neobrábí. Podélně, skutečné osy.
 * @param {{xBoundValue: Function}} rx modul js/calculators/cam/rangeX.js
 * @param {object} xl meze X úseku
 * @param {{z0:number, z1:number}} f zbytek na dně
 * @param {(z:number) => {top:number|null, pt:number|null}} sample vrch materiálu a přídavková čára v Z
 * @returns {null | {z0:number, z1:number, max:number} | 'outside'}
 *   null = rozsah X neplatí (zbytek beze změny); 'outside' = celý mimo rozsah;
 *   jinak rozpětí vzorků, kde nad mezí zbývá víc než `tol`, a největší přesah.
 *   Leží-li nad mezí víc oddělených kusů (mezera přes 0,5 mm), nese `parts`
 *   (úsek 3 odlitku, ap 2,5, PDNNN: klín u konce rozsahu Z42…46 a u začátku
 *   Z106…107 — jako jeden pás Z42…107 se nespároval s varováním ani jednoho).
 */
export function floorInXRange(rx, xl, f, sample, tol = 0.1) {
  const lo = rx.xBoundValue(xl, 'min'), hi = rx.xBoundValue(xl, 'max');
  if (lo === null && hi === null) return null;
  let z0 = null, z1 = null, max = 0;
  const parts = [];
  for (let z = f.z0; z <= f.z1 + 1e-9; z += 0.25) {
    const { top, pt } = sample(z);
    if (top === null || pt === null) continue;
    if (hi !== null && pt >= hi - tol) continue;
    const over = top - Math.max(pt, lo ?? -Infinity);
    if (over > tol) {
      if (z0 === null) z0 = z;
      const last = parts[parts.length - 1];
      if (last && z - last.z1 <= 0.5 + 1e-9) { last.z1 = z; last.max = Math.max(last.max, over); } else parts.push({ z0: z, z1: z, max: over });
      z1 = z; max = Math.max(max, over);
    }
  }
  if (z0 === null) return 'outside';
  return parts.length > 1 ? { z0, z1, max, parts } : { z0, z1, max };
}
