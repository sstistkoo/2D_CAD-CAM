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

/**
 * VZDUCH ZA KLÍNEM U HRANICE (12. 12. 2026, pravidla 10 a 11). Vrstva na
 * hranici rozsahu, kam rampa od hranice nedosáhne, se vynechávala CELÁ —
 * i když interval na její hloubce za klínem u hranice vede vzduchem a
 * materiál dál (kapsa) je odtud přístupný vodorovně. Odlitek uživatele,
 * úsek 5 nožem VNMG: vrstva X27,566 od Z107,24 (klín na strmém čele
 * polotovaru) přes vzduch nad údolím polotovaru Z~104…80 do kapsy Z80…67;
 * kapsa zůstala celá stát (zbytek až 19,4 mm) a s ní 4 hlubší vrstvy.
 * Vrací Z, kde po klínu začíná vzduch (aspoň AIR_START_MIN), za kterým
 * na téže hloubce ještě stojí materiál; jinak null. Klín [z, zStart]
 * zůstane a hlásí ho volající; začátek ve vzduchu dál hlídá openPass.js
 * (trimAirStart + svislý sjezd s přísným hlídáním držáku).
 * @param {{x:number, zStart:number, zEnd:number}} p interval vrstvy
 * @param {(z:number) => number|null} stockTopAt offsetová čára polotovaru
 * @param {number} R rádius nosu
 * @returns {number|null}
 */
export function airGapAfterWedge(p, stockTopAt, R) {
  if (![p.x, p.zStart, p.zEnd].every(Number.isFinite) || typeof stockTopAt !== 'function') return null;
  const dir = p.zEnd > p.zStart ? 1 : -1, len = Math.abs(p.zEnd - p.zStart);
  const H = 0.25;
  if (!touches(stockTopAt, p.zStart, p.x, R)) return null;   // začíná ve vzduchu: řeší trimAirStart
  let airFrom = null;
  for (let d = H; d <= len + 1e-9; d += H) {
    const z = p.zStart + dir * d;
    const t = touches(stockTopAt, z, p.x, R);
    if (!t && airFrom === null) airFrom = z;
    else if (t && airFrom !== null) {
      if (Math.abs(z - airFrom) >= AIR_START_MIN) return airFrom;
      airFrom = null;   // krátká mezera: pořád klín
    }
  }
  return null;
}
