// ╔══════════════════════════════════════════════════════════════╗
// ║  ODLOŽENÉ ZANOŘENÍ: ROZDĚLENÍ REGIONU NA head / tail          ║
// ╚══════════════════════════════════════════════════════════════╝
//
// `roughLong.js` přesouvá odložená zanoření (`__deferEntry`) na konec
// regionu — „co je nahoře, má přednost“. Průchod, který na odložený průchod
// NAVAZUJE (uzavírací krok řetězu zanoření: rampa nebo `rampFeedFrom`
// začíná přesně na začátku těla předchůdce), ale odložený není, by zůstal
// vpředu a jel dřív než jeho předchůdce.
//
// Nález 11. 12. 2026 (odlitek uživatele, úsek zleva Z 118…74, PCBNR):
// uzavírací krok X10,689 zůstal před odloženými vrstvami X18,905 / 14,905 /
// 10,905, osiřel a `relinkOrphanChainSteps` z něj udělal samostatnou rampu
// z X14,689 — pod bok kuželu, který ty vrstvy teprve vezmou: tříska 12 mm
// a výjezd materiálem posuvem (pravidla 3 a 5).
//
// Navazující průchod proto jde do `tail` hned za svého předchůdce (i celý
// řetěz takových průchodů).

/** Tolerance kotvy řetězu (mm) — kotva se kopíruje z předchůdce. */
const LINK_TOL = 0.01;

/** Začíná rampa / přesun průchodu `p` na začátku těla průchodu `q`? */
function chainsFrom(p, q) {
  if (!p || !q || !Number.isFinite(q.x) || !Number.isFinite(q.zStart)) return false;
  const at = (a) => a && Math.abs(a.x - q.x) <= LINK_TOL && Math.abs(a.z - q.zStart) <= LINK_TOL;
  return at(p.rampFeedFrom) || (p.ramp && at({ x: p.ramp.x0, z: p.ramp.z0 }));
}

/** Kolik mm okna Z `zLo…zHi` průchod `q` (tělo + dojezd) NEprojede v `x` nebo hloub. */
function missedOf(q, x, zLo, zHi) {
  const segs = [[q.x, q.zStart, q.x, q.zEnd], ...(q.contourLeadOut || []).map(s => [s.x1, s.z1, s.x2, s.z2])];
  let len = 0;
  for (const [x1, z1, x2, z2] of segs) {
    if (Math.max(x1, x2) > x + 0.02) continue;
    len += Math.max(0, Math.min(zHi, Math.max(z1, z2)) - Math.max(zLo, Math.min(z1, z2)));
  }
  return zHi - zLo - len;
}

/**
 * ODLOŽENÝ KROK, KTERÝ PŘEDJEDE VRSTVA POD NÍM (25. 12. 2026, pravidlo 5).
 * Uzavírací krok řetězu nad hrbem je odložený, vrstva o kus níž z `head` ale
 * přejede dojezdem po kontuře nízký hrb a sveze celé jeho okno i s rampou:
 * ap 1,5 + přídavek 0,2, úsek 5 SB — vrstva X 27,566 přes hrb X 28,256 a po
 * ní krok X 28,297 jel 53 mm vzduchem. Krok neubere nic, vynechá se; jet před
 * vrstvou by ji nechal tenkou (0,73 mm, pravidlo 3). Jen samostatný krok
 * (nic na něj nenavazuje ani on na nic).
 */
function dropOverrunSteps(head, tail) {
  for (let k = tail.length - 1; k >= 0; k--) {
    const p = tail[k];
    if (!p || p.type !== 'long' || !p.ramp || !p.entryRangeRamp || p.noRetract || p.pocketReposition || p.rampFeedFrom || p.emitChainFrom
        || !Number.isFinite(p.zStart) || !Number.isFinite(p.zEnd)) continue;
    if (tail.some(q => q !== p && (chainsFrom(q, p) || chainsFrom(p, q)))) continue;
    const zLo = Math.min(p.zEnd, p.ramp.z0), zHi = Math.max(p.zEnd, p.ramp.z0);
    if (head.some(q => q && q.type === 'long' && Number.isFinite(q.x) && q.x < p.x - 0.02
        && Array.isArray(q.contourLeadOut) && q.contourLeadOut.length > 0 && missedOf(q, p.x, zLo, zHi) <= 0.5)) tail.splice(k, 1);
  }
}

/**
 * Rozdělí průchody regionu na neodložené (`head`) a odložené (`tail`),
 * průchody navazující na odložený přesune za předchůdce do `tail`.
 * Smaže značku `__deferEntry`.
 * @param {Array} passes
 * @param {number} regionMark první index regionu
 * @returns {{head: Array, tail: Array}}
 */
export function splitDeferred(passes, regionMark) {
  const head = [], tail = [];
  for (let i = regionMark; i < passes.length; i++) {
    const p = passes[i];
    (p.__deferEntry ? tail : head).push(p);
    delete p.__deferEntry;
  }
  for (let moved = true; moved && tail.length > 0;) {
    moved = false;
    for (let i = 0; i < head.length; i++) {
      const p = head[i];
      if (!p || p.type !== 'long') continue;
      const k = tail.findIndex(q => q && q.type === 'long' && chainsFrom(p, q));
      if (k < 0) continue;
      head.splice(i, 1);
      tail.splice(k + 1, 0, p);
      moved = true;
      break;
    }
  }
  dropOverrunSteps(head, tail);
  return { head, tail };
}
