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
  return { head, tail };
}
