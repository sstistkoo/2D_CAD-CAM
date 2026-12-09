// ╔══════════════════════════════════════════════════════════════╗
// ║  ZAČÁTEK VRSTVY VE VZDUCHU → posunout k prvnímu materiálu     ║
// ╚══════════════════════════════════════════════════════════════╝
// Volá openPass.js před hlídáním svislého sjezdu (9. 12. 2026, pravidlo 5).
// Interval plánovací siluety může začínat daleko před materiálem téže
// hloubky — kapsa odlitku zleva: vrstva X26,529 od levé stěny kapsy Z~160,
// materiál až od Z196. Nájezd se hlídal u levé stěny, držák vynutil šikmou
// rampu vzduchem a zbytek vzduchu přejela emise rychloposuvem.

/** Nejkratší vzduch na začátku, který se odřízne (kratší = vůle nájezdu). */
export const AIR_START_MIN = 3;

/**
 * Dotkne se kružnice nosu (střed v `z`, výška `x`) offsetové čáry polotovaru?
 * Táž míra jako `inStock` v plungeZero.js.
 */
function touches(stockTopAt, z, x, R) {
  const st = Math.max(R / 4, 0.25);
  for (let dz = -R; dz <= R + 1e-9; dz += st) {
    const t = stockTopAt(z + dz);
    const lift = R > 0 ? Math.sqrt(Math.max(R * R - dz * dz, 0)) : 0;
    if (t !== null && t + lift > x + 0.05) return true;
  }
  return false;
}

/**
 * Posune `p.zStart` po směru jízdy k prvnímu dotyku nosu s polotovarem,
 * když před ním je aspoň AIR_START_MIN vzduchu. Bez dotyku do konce
 * průchodu se nic nemění (o vynechání rozhoduje volající).
 * @param {{x:number, zStart:number, zEnd:number}} p průchod (mění se na místě)
 * @param {(z:number) => number|null} stockTopAt offsetová čára polotovaru
 * @param {number} R rádius nosu (zdvih středu nad spodkem)
 * @returns {boolean} posunuto?
 */
export function trimAirStart(p, stockTopAt, R) {
  if (![p.x, p.zStart, p.zEnd].every(Number.isFinite) || typeof stockTopAt !== 'function') return false;
  const dir = p.zEnd > p.zStart ? 1 : -1, len = Math.abs(p.zEnd - p.zStart);
  if (touches(stockTopAt, p.zStart, p.x, R)) return false;
  const H = 0.25;
  let prev = p.zStart;
  for (let d = H; d <= len + 1e-9; d += H) {
    const z = p.zStart + dir * d;
    if (touches(stockTopAt, z, p.x, R)) {
      let a = prev, b = z;
      for (let it = 0; it < 25; it++) { const m = (a + b) / 2; if (touches(stockTopAt, m, p.x, R)) b = m; else a = m; }
      if (Math.abs(a - p.zStart) < AIR_START_MIN) return false;
      p.zStart = a;
      return true;
    }
    prev = z;
  }
  return false;
}
