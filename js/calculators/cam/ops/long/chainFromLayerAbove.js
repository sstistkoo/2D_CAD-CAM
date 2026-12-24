// ╔══════════════════════════════════════════════════════════════╗
// ║  Vrstva bez rampy: navázat na začátek průchodu o vrstvu výš     ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Pojistka v `openPass.js` těsně před vynecháním vrstvy (`!rampOk`, zóna
// `noRamp`). Kotva řetězu tam zůstala na povrchu — mělčí vrstva vjela rampou
// z povrchu na posunutém vjezdu (větev `er`), která kotvu nepřepisuje — a rampa
// z povrchu by vzala víc než ap (pravidlo 3), takže vrstva vypadla. Mělčí
// průchod ale v témž intervalu začal a materiál nad svým začátkem vybral:
// odtud se smí zanořit o jednu vrstvu níž (pravidlo 14, týž vjezd jako `candC`).
// Ap 5 + přídavek X 0,1 / Z 0,5, úsek 2, DN (24. 12. 2026): vrstva X 9,23
// v drážce vypadla a dno X 9,843 zůstalo 3,95 mm nad přídavkem bez varování.
//
// Kotvu ve větvi `er` přepsat nejde: delší řetězy pak rozbily posun ramp
// z klínu v emisi (pocket-wall-at-plunge-angle, P6) a uzavírací krok
// (lathe-left-casting-slope-tail-chain, tenká vrstva). Tady jde jen o vrstvy,
// které by jinak vypadly.

/**
 * @param {object} o
 * @param {Array<object>} o.passes        dosavadní průchody
 * @param {number} o.currentX             hloubka vrstvy
 * @param {{zStart:number,zEnd:number}} o.iv  interval vrstvy
 * @param {number} o.step                 ap
 * @param {number} o.plungeTan            tan(úhel zanoření)
 * @param {(p:object) => number} o.holderAlong   držák podél rampy [mm²]
 * @param {Function|null} o.residEntry    zbytek proti vjezdu [mm²]
 * @param {number} o.entryTol             tolerance vjezdu (ENTRY_FIT_TOL)
 * @returns {{zStart:number, ramp:{x0:number,z0:number}}|null}
 */
export function chainFromLayerAbove({ passes, currentX, iv, step, plungeTan, holderAlong, residEntry, entryTol }) {
  if (!(plungeTan > 0) || !iv) return null;
  const dir = iv.zStart > iv.zEnd ? -1 : 1;
  const hi = Math.max(iv.zStart, iv.zEnd), lo = Math.min(iv.zStart, iv.zEnd);
  const cands = [];
  for (const q of passes) {
    if (!q || q.type !== 'long' || !Number.isFinite(q.x) || !Number.isFinite(q.zStart)) continue;
    if (!(q.x > currentX + 0.05 && q.x - currentX <= step + 0.05)) continue;
    const zC = q.zStart + dir * (q.x - currentX) / plungeTan;
    // Začátek mělčího průchodu v intervalu (nebo na jeho začátku) a dosednutí
    // před jeho koncem.
    if (!(q.zStart <= hi + 1e-6 && q.zStart >= lo - 1e-6)) continue;
    if (!(zC <= hi + 1e-6 && zC >= lo - 1e-6) || !(dir * (iv.zEnd - zC) > 0.5)) continue;
    cands.push({ zStart: zC, ramp: { x0: q.x, z0: q.zStart } });
  }
  // Nejbližší vrstva výš první (nejmenší krok dolů).
  cands.sort((a, b) => a.ramp.x0 - b.ramp.x0);
  for (const c of cands) {
    const p = { type: 'long', x: currentX, zStart: c.zStart, zEnd: iv.zEnd, ramp: c.ramp, blocked: true };
    if (holderAlong(p) > 0.05) continue;
    if (residEntry && residEntry(p, [], entryTol) > entryTol) continue;
    return c;
  }
  return null;
}
