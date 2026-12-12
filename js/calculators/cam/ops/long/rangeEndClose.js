// ╔══════════════════════════════════════════════════════════════╗
// ║  KAPSA U KONCE ROZSAHU: uzavírací vrstva nad hranicí hrubování ║
// ╚══════════════════════════════════════════════════════════════╝
// Pravidlo 3: „Jediná vrstva, která smí být tenčí, je ta poslední — a ta se
// udělá vždy." Kapsa mezi hranicí hrubování (offset / čára zanoření, pravidlo 1)
// a koncem 📐 rozsahu Z se zužuje k hloubce, kde hranice protne konec rozsahu.
// Žebřík hloubek jde po celém ap: poslední vrstva kapsy má okno jen pár desetin
// mm a další hloubka už žádné — uzavírací bisekce v roughLong.js bere jen
// vrstvy otevřené zprava, kapsu ne. Pod poslední vrstvou tak zůstal klín až
// k hranici a bok destičky ho protáhl po svahu.
//
// Nález 12. 12. 2026 (průchod nožů zrcadlem): odlitek, úsek 2 nožem PDNNN,
// konec rozsahu Z107,236 (střed nosu Z114,393), čára zanoření 62,5°. Poslední
// vrstva X33,23 (okno Z114,69…114,39), čára na konci rozsahu X32,67 — pás
// Z107,3…115 stál 0,23 mm nad hranicí hrubování.
//
// Uzavírací vrstva leží těsně nad hranicí: tam, kde je okno ke konci rozsahu
// dlouhé `MIN_BODY` (jako u ostatních vrstev, kratší se nevydává). Hranice pod
// ní nesmí nikde vystoupit nad vrstvu (jinak by řízla hotový tvar) a vrstva je
// nejvýš o ap pod poslední (pravidlo 3, tříska). Vjíždí rampou po hranici
// od začátku poslední vrstvy kapsy: přímka rampy nesmí být strmější než úhel
// zanoření (pravidlo 6) a hranice pod ní nesmí vystoupit nad ni (vypouklý
// oblouk offsetu by rampa ukrojila, pravidlo 1).

const MIN_BODY = 0.06;   // nejkratší tělo vrstvy [mm]
const TOL = 1e-3;

/**
 * @param {Array} passes průchody generátoru (mění se na místě — vloží se za kapsu)
 * @param {object} o
 * @param {number} o.zLo konec rozsahu (dolní mez Z středu nosu, souřadnice generátoru)
 * @param {(z:number) => (number|null)} o.offsetXAt hranice hrubování v Z
 * @param {number} o.step hloubka záběru ap
 * @param {number} o.plungeTan tangens dovoleného úhlu zanoření (ΔX / ΔZ)
 * @returns {number} počet vložených vrstev
 */
export function closePocketsAtRangeEnd(passes, { zLo, offsetXAt, step, plungeTan }) {
  if (!Array.isArray(passes) || !Number.isFinite(zLo) || typeof offsetXAt !== 'function' || !(step > 0) || !(plungeTan > 0)) return 0;
  const atEnd = (q) => q && q.type === 'long' && Number.isFinite(q.x) && Math.abs(q.zEnd - zLo) < TOL;
  let n = 0;
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (!atEnd(p) || p.ramp || p.contourLeadOut || !(p.zStart - p.zEnd > 0)) continue;
    // Hloubší vrstva u konce rozsahu už je → tahle není poslední.
    if (passes.some(q => atEnd(q) && q.x < p.x - TOL)) continue;
    // Vrstva začíná na hranici (kapsa) a hranice na konci rozsahu leží níž.
    const oS = offsetXAt(p.zStart), oE = offsetXAt(zLo + TOL);
    if (oS === null || oE === null || Math.abs(oS - p.x) > 0.05 || !(oE < p.x - 0.05)) continue;
    const zS = zLo + MIN_BODY;
    const xc = offsetXAt(zS);
    if (xc === null || !(xc < p.x - 0.05) || p.x - xc > step + TOL) continue;
    // Hranice pod vrstvou (konec rozsahu … zS) nesmí vystoupit nad ni.
    let clear = true;
    for (let k = 0; k <= 8 && clear; k++) {
      const o = offsetXAt(zLo + (zS - zLo) * k / 8);
      if (o !== null && o > xc + TOL) clear = false;
    }
    if (!clear) continue;
    // Rampa (p.x, p.zStart) → (xc, zS): sklon nejvýš úhel zanoření a hranice
    // pod přímkou rampy (offset nad ní = ukrojený hotový tvar).
    const dzR = p.zStart - zS;
    if (!(dzR > TOL) || (p.x - xc) / dzR > plungeTan * (1 + 1e-3)) continue;
    for (let k = 1; k < 16 && clear; k++) {
      const z = zS + dzR * k / 16, o = offsetXAt(z);
      if (o !== null && o > xc + (p.x - xc) * k / 16 + TOL) clear = false;
    }
    if (!clear) continue;
    // Vjezd RAMPOU po hranici od začátku kapsy (pravidlo 6): kolmý sjezd na
    // novou hloubku by se zapíchl do klínu pod vrstvou (P6, 90°).
    passes.splice(i + 1, 0, { type: 'long', x: xc, zStart: zS, zEnd: p.zEnd, blocked: p.blocked,
      ramp: { x0: p.x, z0: p.zStart }, rangeEndClose: true });
    n++;
    i++;
  }
  return n;
}
