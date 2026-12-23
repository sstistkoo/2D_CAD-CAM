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
  // Dojezd vrstvy končí ROVNÝM dojetím na její hloubce až na konec rozsahu
  // (openPass „dodělat vrstvu“, ap 6 u2-DN: X37,23 Z116,68 → 114,39): začátek
  // té rovné jízdy leží na hranici = začátek vrstvy v kapse.
  const runToEnd = (q) => {
    const L = q && q.type === 'long' && Number.isFinite(q.x) ? q.contourLeadOut : null;
    const s = Array.isArray(L) && L.length ? L[L.length - 1] : null;
    return s && s.type === 'line' && Math.abs(s.x1 - q.x) < TOL && Math.abs(s.x2 - q.x) < TOL
      && Math.abs(s.z2 - zLo) < TOL && s.z1 - s.z2 > 0 ? s.z1 : null;
  };
  let n = 0;
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    const zRun = runToEnd(p);
    // Poslední vrstva ŘETĚZU RAMP na konci rozsahu (ap 1, u2-VJ 23. 12. 2026:
    // X26,23 rampou na Z108,47, další hloubka už se k mezi nevejde) — začíná na
    // čáře zanoření, ne na hranici; uzavře ji kratší krok po téže čáře.
    const chainP = zRun === null && atEnd(p) && !!p.ramp && !p.contourLeadOut && p.zStart - p.zEnd > 0;
    if (zRun === null && !chainP && (!atEnd(p) || p.ramp || p.contourLeadOut || !(p.zStart - p.zEnd > 0))) continue;
    const zA = zRun ?? p.zStart;   // začátek vrstvy v kapse = kotva rampy
    // Hloubší vrstva u konce rozsahu už je → tahle není poslední.
    if (passes.some(q => (atEnd(q) || runToEnd(q) !== null) && q.x < p.x - TOL)) continue;
    // Vrstva začíná na hranici (kapsa) a hranice na konci rozsahu leží níž.
    const oS = offsetXAt(zA), oE = offsetXAt(zLo + TOL);
    if (oS === null || oE === null || (!chainP && Math.abs(oS - p.x) > 0.05) || !(oE < p.x - 0.05)) continue;
    const zS = zLo + MIN_BODY;
    const xc0 = offsetXAt(zS);
    const xc = chainP && xc0 !== null ? Math.max(xc0, p.x - step, p.x - (zA - zS) * plungeTan) : xc0;   // řetěz: nejvýš o ap a pod úhlem zanoření
    if (xc === null || !(xc < p.x - 0.05) || p.x - xc > step + TOL) continue;
    // Hranice pod vrstvou (konec rozsahu … zS) nesmí vystoupit nad ni.
    let clear = true;
    for (let k = 0; k <= 8 && clear; k++) {
      const o = offsetXAt(zLo + (zS - zLo) * k / 8);
      if (o !== null && o > xc + TOL) clear = false;
    }
    if (!clear) continue;
    // Rampa (p.x, zA) → (xc, zS): sklon nejvýš úhel zanoření a hranice
    // pod přímkou rampy (offset nad ní = ukrojený hotový tvar).
    const dzR = zA - zS;
    if (!(dzR > TOL) || (p.x - xc) / dzR > plungeTan * (1 + 1e-3)) continue;
    for (let k = 1; k < 16 && clear; k++) {
      const z = zS + dzR * k / 16, o = offsetXAt(z);
      if (o !== null && o > xc + (p.x - xc) * k / 16 + TOL) clear = false;
    }
    // Vypouklá hranice nad přímkou (oblouk offsetu přechází v čáru zanoření,
    // ap 6 u2-DN: o 0,24 mm) → vjezd PO HRANICI, kde je nejvýš tak strmá jako
    // čára zanoření.
    const alongEdge = clear ? null : traceEdge(offsetXAt, zA, zS, p.x, xc, plungeTan);
    const xL = alongEdge ? alongEdge[alongEdge.length - 1].x2 : xc;
    if (!clear && !alongEdge) continue;
    // Vjezd RAMPOU po hranici od začátku kapsy (pravidlo 6): kolmý sjezd na
    // novou hloubku by se zapíchl do klínu pod vrstvou (P6, 90°).
    passes.splice(i + 1, 0, { type: 'long', x: xL, zStart: zS, zEnd: zLo, blocked: p.blocked,
      ...(alongEdge ? { contourLeadIn: alongEdge } : { ramp: { x0: p.x, z0: zA } }), rangeEndClose: true });
    n++;
    i++;
  }
  return n;
}

// Lomená čára z (x0, zA) k (xc, zS) po ~0,1 mm v Z: z kotvy klesá nejvýš pod
// úhlem zanoření a nikdy ne pod hranici. Hranice strmější než úhel zanoření
// (u2-DN 63,2° proti 62,5°) → cíl o kus výš: vrstva jede na X konce čáry.
// null, když hranice nad cestu vystoupí.
function traceEdge(offsetXAt, zA, zS, x0, xc, plungeTan) {
  const n = Math.max(4, Math.ceil((zA - zS) / 0.1));
  const segs = [];
  let px = x0, pz = zA;
  for (let k = 1; k <= n; k++) {
    const z = zA - (zA - zS) * k / n;
    const e = offsetXAt(z);
    const o = e === null ? null : Math.max(k === n ? xc : e, px - (pz - z) * plungeTan);
    if (o === null || o > px + TOL) return null;
    if ((px - o) / (pz - z) > plungeTan * (1 + 1e-2)) return null;
    segs.push({ type: 'line', x1: px, z1: pz, x2: o, z2: z });
    px = o; pz = z;
  }
  return segs;
}
