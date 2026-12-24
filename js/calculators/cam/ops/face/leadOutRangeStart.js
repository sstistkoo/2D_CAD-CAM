// ╔══════════════════════════════════════════════════════════════╗
// ║  Čelně: dojezd po stěně nesmí za start 📐 rozsahu Z            ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Dojezd „bez schodků" jede od konce vrstvy po stěně PROTI marchi, k mělčí
// vrstvě. První vrstva u startu rozsahu mělčí vrstvu nemá a dojezd stoupá celé
// ap — klidně za mez startu, kde stojí materiál sousedního úseku (pravidlo 16:
// meze platí pro obrys plátku). Odlitek, úsek 5, kulatá R3 čelně, ap 5 +
// přídavek X 0,1 / Z 0,5 (24. 12. 2026): oblouk do Z 104,726 → nos až na
// Z 107,676, 0,44 mm za startem Z 107,236, a radiální výjezd odtud projel
// materiálem za mezí (3,7 mm²). Dojezd se ořízne tam, kde by nos destičky
// přejel start rozsahu (roughFace.js: mez + R nosu). Mez vrstev (mez + záď
// destičky) to být nesmí: vrstva přímo na ní by přišla o celý dojezd a
// skončila v materiálu (ap 6, R3: P4).

/**
 * Ořízne dojezd v místě, kde přejde za `zLim` (sgn = směr marche: −1 zprava,
 * +1 zleva; za mezí = sgn·(z − zLim) < 0). Oblouk zůstane obloukem.
 * @param {Array} leadOut  úseky dojezdu v pořadí jízdy
 * @param {number} zLim    nejzazší Z programovaného bodu
 * @param {number} sgn     směr marche
 * @returns {Array} oříznutý dojezd (může být prázdný)
 */
export function clipFaceLeadOutAtRangeStart(leadOut, zLim, sgn) {
  if (!Array.isArray(leadOut) || !Number.isFinite(zLim)) return leadOut;
  const beyond = (z) => sgn * (z - zLim) < -1e-6;
  const out = [];
  for (const sg of leadOut) {
    if (beyond(sg.z1)) break;
    // Za mez se úsek dostane i uprostřed (oblouk), ne jen na konci.
    const N = sg.type === 'arc' ? 32 : 1;
    let tCut = null;
    for (let k = 1; k <= N; k++) {
      if (!beyond(segAt(sg, k / N).z)) continue;
      let lo = (k - 1) / N, hi = k / N;
      for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (beyond(segAt(sg, m).z)) hi = m; else lo = m; }
      tCut = lo;
      break;
    }
    if (tCut === null) { out.push(sg); continue; }
    if (tCut > 1e-6) out.push(subPart(sg, tCut));
    break;
  }
  return out;
}

function subPart(sg, t) {
  const p0 = segAt(sg, 0), p1 = segAt(sg, t);
  if (sg.type === 'arc' && Number.isFinite(p0.a) && Number.isFinite(p1.a))
    return { ...sg, x2: p1.x, z2: p1.z, startAngle: p0.a, endAngle: p1.a };
  return { ...sg, x2: p1.x, z2: p1.z };
}

// Bod úseku v parametru t (0…1); oblouk podle úhlů. Kopie ops/long/leadOutHead.js —
// ops/face a ops/long se navzájem neimportují (tests/cam-insert-isolation).
function segAt(s, t) {
  if (s.type === 'arc' && [s.cx, s.cz, s.r, s.startAngle, s.endAngle].every(Number.isFinite)) {
    let a1 = s.endAngle;
    if (s.dir === 'G2' && a1 > s.startAngle) a1 -= 2 * Math.PI;
    if (s.dir === 'G3' && a1 < s.startAngle) a1 += 2 * Math.PI;
    const a = s.startAngle + (a1 - s.startAngle) * t;
    return { x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r, a };
  }
  return { x: s.x1 + (s.x2 - s.x1) * t, z: s.z1 + (s.z2 - s.z1) * t };
}
