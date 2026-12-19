// ČELNĚ: první vrstva u hranice 📐 rozsahu na straně STARTU marche.
//
// Řez sahá o rádius nosu (a záď destičky) za programovaný bod, a za hranici
// úseku nesmí (pravidlo 11). Vrstvy, které by ležely blíž k hranici, se proto
// slijí do jedné na mezi (roughFace.js, `zStartLim`) — a ta vezme víc než ap,
// když čelo polotovaru leží těsně za hranicí (odlitek úsek 7 zleva, RD R6:
// hranice Z 200, mez středu Z 206, čelo Z 206,96 → 5,03 mm při ap 4).
// Táž situace jako u koníku / čelistí; aplikace to stejně řekne varováním
// a výjimka pravidla 3 (uživatel 18. 12. 2026) platí do tloušťky z varování.
// Z hranice se do textu nepíše: zleva generátor počítá v zrcadleném světě
// (zMirror.js) a neví o tom — číslo by mělo obrácené znaménko.

/** Délka materiálu (uzavřená lomená čára {x, z}, sudé/liché) na vodorovné čáře X = x mezi z0 a z1. */
function stockLenBetween(loop, x, z0, z1) {
  const zs = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    if ((a.x > x) === (b.x > x)) continue;               // polootevřený test: vrchol jen jednou, vodorovná hrana nikdy
    zs.push(a.z + (b.z - a.z) * (x - a.x) / (b.x - a.x));
  }
  zs.sort((p, q) => p - q);
  const lo = Math.min(z0, z1), hi = Math.max(z0, z1);
  let len = 0;
  for (let k = 0; k + 1 < zs.length; k += 2) len += Math.max(0, Math.min(hi, zs[k + 1]) - Math.max(lo, zs[k]));
  return len;
}

/**
 * Změří, kolik vezme první vrstva posazená na mez startu rozsahu, a když víc
 * než ap, ohlásí to varováním (formulace sdílená s koníkem / čelistmi —
 * `scripts/cam_rules_check.mjs` z ní bere tloušťku výjimky).
 * @param {{ passes: any[], limit: {z:number, bnd:number}|null, stockLoop: {x:number,z:number}[]|null,
 *   sgnF: number, rNose: number, step: number, foundErrors: any[] }} o
 * @returns {number|null} tloušťka první vrstvy (null = nic se neměřilo)
 */
export function warnRangeStartBite({ passes, limit, stockLoop, sgnF, rNose, step, foundErrors }) {
  if (!limit || !stockLoop || stockLoop.length < 3) return null;
  const p = passes.find(q => q.type === 'face' && Math.abs(q.z - limit.z) < 1e-6);
  if (!p) return null;
  const floor = p.z + sgnF * rNose;                 // spodek nosu ve směru marche
  const x0 = Math.min(p.xEnd, p.xSurface ?? p.xStart), x1 = Math.max(p.xEnd, p.xSurface ?? p.xStart);
  const n = Math.max(2, Math.ceil((x1 - x0) / 0.25 - 1e-9));
  let bite = 0;
  for (let k = 0; k <= n; k++) {
    const x = x0 + (x1 - x0) * k / n;
    // Materiál, který vrstva vezme: od spodku nosu po hranici úseku (dál nesmí).
    const t = stockLenBetween(stockLoop, x, floor, limit.bnd);
    if (t > bite) bite = t;
  }
  if (bite > step + 0.01)
    foundErrors.push({ type: 'warning', msg: `Začátek 📐 rozsahu Z: první čelní vrstva vezme ${bite.toFixed(2)} mm (víc než ap ${step}) — plátek sahá ${rNose.toFixed(1)} mm za střed nosu a za hranici úseku nesmí (pravidlo 11), takže blíž k čelu se vrstva postavit nedá.` });
  return bite;
}
