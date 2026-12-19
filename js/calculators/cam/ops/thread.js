// ╔═════════════════════════╗
// ║  OPERACE: ZÁVITOVÁNÍ            ║
// ╚═════════════════════════╝
// Vyňato z `cam/gcodeEmit.js` (rozdělení podle OPERACÍ, plán §3.A).
// Samostatná operace s vlastním programem: když je aktivní, generátor
// nedělá nic jiného a rovnou vrací hotové řádky.

import { stockClearances } from '../camMath.js';
import { computeThreadPassCuts, threadProfileDepth } from '../threadHelpers.js';
import { buildControlTailLines } from '../controlDialect.js';
import { buildStockLoopRaw, toolFootprint } from '../materialRemoval.js';
import { holderWorldLoop } from '../collisionValidator.js';
import { toolReachAlongZ, safeRetractWords } from '../toolRadialFlip.js';
import { barOverhangNote } from './barOverhang.js';
import { boreGeom, boreToolReach } from './bore.js';
import { holeMinRadius } from './grooveInner.js';
import { stockHoleRadiusAt } from '../stockHole.js';
import { boreChainFromState } from '../boreContour.js';
import { rapidFeedMmMin } from '../feedRates.js';

/** Stoupání / zdvih do G-kódu: nejvýš 4 desetinná místa, bez nul navíc. */
const fmtNum = (v) => String(Math.round(v * 10000) / 10000);

/**
 * @param ctx  — { S, calc, prms, lines, addCmt, addN, note, arcR, flipArc }
 *             — sdílené emisní prostředí z `generateAutoGCode()`
 * @returns    hotové řádky programu
 */
export function emitThread(ctx) {
  const { S, calc, prms, lines, addCmt, addN, note, arcR, flipArc } = ctx;
  let simCounter = 0;
// ── ZÁVITOVÁNÍ (záložka Závit) ── průchody G33 (Sinumerik/Heidenhain)
// / G32 (Fanuc) s degresivním radiálním přísuvem (√(i/n) — konstantní
// průřez třísky) + jiskřící průchody. Vnější závit: přísuv z ⌀D dolů na
// ⌀(D−2H); vnitřní: z předvrtané díry ⌀(D−2H) nahoru na ⌀D. Otáčky se
// pro závitování přepnou na konstantní (G97) — G96 by měnil otáčky s X
// a stoupání by „uteklo".
  const P = Math.max(0.01, parseFloat(prms.threadPitch) || 1);
  const Dnom = Math.max(0.1, parseFloat(prms.threadDiameter) || 10);
  const H = Math.max(0.01, parseFloat(prms.threadDepth) || threadProfileDepth(prms.threadType, P, prms.threadExternal !== false));
  const ext = prms.threadExternal !== false;
  const zStart = parseFloat(prms.threadZStart) || 0;
  const zEnd = isFinite(parseFloat(prms.threadZEnd)) ? parseFloat(prms.threadZEnd) : zStart - 10;
  const runIn = Math.max(0, parseFloat(prms.threadRunIn) || 0);
  const runOut = Math.max(0, parseFloat(prms.threadRunOut) || 0);
  const spring = Math.max(0, Math.round(parseFloat(prms.threadSpringPasses)) || 0);
  const cuts = computeThreadPassCuts(H, parseFloat(prms.threadPasses) || 0);
  const xd = (v) => prms.mode === 'DIAMON' ? (v * 2).toFixed(3) : v.toFixed(3);
  // Směr řezu: od zStart k zEnd (typicky zprava doleva, Z klesá).
  const dirZ = zEnd < zStart ? -1 : 1;
  const z0 = zStart - dirZ * runIn;        // start s náběhem (rozběh posuvu)
  // Vícechodý závit (uživatel 7. 12. 2026): n chodů, zdvih L = n·P jde do K/F.
  // Chod k (0…n−1) začíná o k·P DÁL proti směru řezu — G33/G32 startuje vždy
  // na stejné značce vřetena, takže posun startu v Z o P = pootočení o 360°/n.
  // Funguje na každém řídicím systému (bez SF=/Q). Náběh se tím jen prodlouží.
  // Volba „natočením vřetena" (threadStartShift = 'spindle', uživatel 7. 12.):
  // všechny chody ze stejného Z, chod k s úhlem startu k·360°/n — Sinumerik
  // `SF=`, Fanuc `Q` (tisíciny stupně). Heidenhain → zůstává posun v Z.
  const starts = Math.max(1, Math.min(12, Math.round(parseFloat(prms.threadStarts)) || 1));
  const lead = P * starts;
  const ctrl = prms.controlSystem === 'fanuc' ? 'fanuc' : prms.controlSystem === 'heidenhain' ? 'heidenhain' : 'sinumerik';
  const bySpindle = starts > 1 && prms.threadStartShift === 'spindle' && ctrl !== 'heidenhain';
  const zStartShift = (k) => bySpindle ? 0 : k * P;
  const startAngle = (k) => Math.round(k * 360 / starts * 1000) / 1000;   // [°]
  // Sinumerik SF= platí i po bloku (zapíše se do nastavovacích dat) → chody
  // natočením jedou od posledního k prvnímu, poslední G33 má vždy SF=0.
  const chodOrder = Array.from({ length: starts }, (_, k) => bySpindle ? starts - 1 - k : k);
  const z0Far = z0 - dirZ * zStartShift(starts - 1);   // nejvzdálenější start (poslední chod)
  const zCut = zEnd + dirZ * runOut;       // konec s výběhem
  // Kuželový závit 1:k — poloměr povrchu se mění podél dráhy řezu:
  // slopeR = Δr na 1 mm (Δ⌀ = 1/k na 1 mm). Průchod jede G33 s X i Z
  // (synchronizovaná kuželová interpolace), stoupání zůstává podél Z.
  const taper = parseFloat(prms.threadTaperRatio) || 0;
  const slopeR = taper !== 0 ? 1 / (2 * taper) : 0;
  const distOf = (z) => (z - zStart) / dirZ;                 // vzdálenost podél řezu od Z startu
  const rBase = ext ? Dnom / 2 : Dnom / 2 - H;               // povrch (vnější) / předvrtaná díra (vnitřní) na Z startu
  const rSurfAt = (z) => rBase + slopeR * distOf(z);
  // Konstantní otáčky pro závit: n = Vc·1000/(π·D), omezeno LIMS.
  const lims = parseInt((prms.machineType || '').match(/LIMS=(\d+)/)?.[1]) || 2000;
  let rpm = Math.max(10, Math.min(lims, Math.round((parseFloat(prms.speed) || 100) * 1000 / (Math.PI * Dnom))));
  // Posuv při závitu = zdvih × otáčky [mm/min]; nad rychloposuvem stroje osa
  // nestačí (u vícechodého závitu je zdvih n× větší) → otáčky snížit.
  const fMax = rapidFeedMmMin(prms);
  let rpmNote = null;
  if (lead * rpm > fMax) {
    const capped = Math.max(1, Math.floor(fMax / lead));
    rpmNote = `Otáčky sníženy z ${rpm} na ${capped} ot/min: posuv zdvih ${fmtNum(lead)} × ${rpm} = ${Math.round(lead * rpm)} mm/min je nad rychloposuvem stroje ${Math.round(fMax)} mm/min.`;
    rpm = capped;
  }
  const clr = Math.max(0.5, stockClearances(prms).x) + 1;
  const rMinor = Dnom / 2 - H;             // poloměr dna profilu (vnější) / předvrtané díry (vnitřní)
  // Odskok mezi průchody musí minout povrch po CELÉ délce (u kužele
  // rozhoduje větší/menší konec).
  const rSurfMax = Math.max(rSurfAt(z0Far), rSurfAt(zCut));
  const rSurfMin = Math.min(rSurfAt(z0Far), rSurfAt(zCut));
  let rClear = ext ? rSurfMax + clr : Math.max(0.2, rSurfMin - clr);
  // Vnitřní (pravidlo 13): tyč se musí vejít — na odskoku nesmí protější strana
  // tyče k protější stěně díry (validátor ji v polovičním řezu nevidí). Jen
  // u vnitřního nože (katalog / příznak) — vlastní nůž obrys tyče nepopisuje.
  let fitErr = null;
  if (!ext && prms.toolInternal === true) {
    const reach = boreToolReach(prms);
    rClear = Math.max(rClear, reach - rSurfMin + 0.2);
    if (rClear > rSurfMin - 0.2) {
      fitErr = `Tyč se do díry ⌀${(2 * rSurfMin).toFixed(2)} nevejde (pravidlo 13): sahá ${reach.toFixed(1)} mm od špičky — vyber tenčí tyč.`;
    }
  }
  // Způsob přísuvu: radiální (kolmý) / boční po boku profilu / střídavý.
  // Boční = start průchodu se posune v Z o hloubka·tan(ε/2) — G33 drží
  // synchronizaci se vřetenem, takže posun startu posouvá řez v drážce
  // na bok profilu (řeže jen jedna strana špičky). Střídavý znaménko
  // posunu střídá — boky se řežou střídavě (rovnoměrné opotřebení).
  const infeed = prms.threadInfeed === 'flank' || prms.threadInfeed === 'alternate' ? prms.threadInfeed : 'radial';
  const infTan = Math.tan(((parseFloat(prms.threadAngle) || 60) / 2) * Math.PI / 180);
  const zShiftOf = (cum, i) => infeed === 'radial' ? 0
    : infeed === 'flank' ? cum * infTan
    : (i % 2 === 0 ? 1 : -1) * cum * infTan;
  // G33/G32: stoupání K (Sinumerik/Heidenhain ISO) vs. F (Fanuc);
  // kuželový průchod má v bloku i cílové X.
  // Fanuc: zdvih vždy s desetinnou tečkou (`F6.`) — bez parametru DPI by
  // celé číslo mohl číst v nejmenších přírůstcích (jako X/Z, controlDialect.js).
  const fanucLead = /[.]/.test(fmtNum(lead)) ? fmtNum(lead) : fmtNum(lead) + '.';
  const thrLine = (z, rTo, k = 0) => {
    const xWord = taper !== 0 ? ` X${xd(rTo)}` : '';
    const a = startAngle(k);
    return prms.controlSystem === 'fanuc'
      ? `G32 Z${z.toFixed(3)}${xWord} F${fanucLead}${bySpindle ? ` Q${Math.round(a * 1000)}` : ''}`
      : `G33 Z${z.toFixed(3)}${xWord} K${fmtNum(lead)}${bySpindle ? ` SF=${fmtNum(a)}` : ''}`;
  };
  const infeedLabel = { radial: 'radialni prisuv', flank: 'bocni prisuv', alternate: 'stridavy prisuv' }[infeed];
  const startsLabel = starts > 1
    ? `, ${starts} chody, zdvih ${fmtNum(lead)}, ${bySpindle ? `start natocenim po ${fmtNum(startAngle(1))}°` : `start posunem Z po ${fmtNum(P)}`}`
    : '';
  if (starts > 1 && prms.threadStartShift === 'spindle' && !bySpindle) {
    const msg = 'Heidenhain: chody natočením vřetena program neumí – použit posun startu v Z.';
    addCmt(`! ${msg}`);
    if (S.genNotes) S.genNotes.push({ type: 'warning', msg: `Závit: ${msg}` });
  }
  addCmt(`--- ZAVITOVANI ${prms.threadName || `⌀${Dnom}×${P}`} (${ext ? 'vnejsi' : 'vnitrni'}, H=${H.toFixed(3)}, ${cuts.length} pruchodu, ${infeedLabel}${taper !== 0 ? `, kuzel 1:${Math.abs(taper)}` : ''}${startsLabel}) ---`);
  if (rpmNote) {
    addCmt(`! ${rpmNote}`);
    if (S.genNotes) S.genNotes.push({ type: 'warning', msg: `Závit: ${rpmNote}` });
  }
  if (!ext && rMinor <= 0.05) {
    addCmt(`! Vnitrni zavit: prumer diry ⌀${(rMinor * 2).toFixed(3)} <= 0 — zkontroluj ⌀D a hloubku H. Drahy nevygenerovany.`);
  } else if (fitErr) {
    addCmt(`! ${fitErr}`);
    if (S.genNotes) S.genNotes.push({ type: 'warning', msg: `Vnitřní závit: ${fitErr}` });
  } else {
    addN(`G97 S${rpm}${note('', 'Konstantní otáčky pro závit')}`);
    // Vnitřní (pravidlo 13, 22. 10. 2026): do díry jen přes ústí — před ústí
    // i čelo polotovaru, k ose na odskok, teprve pak na Z startu; ven stejně.
    let zOut = null, zFrontOut = null;
    if (!ext) {
      let stock = null;
      try { stock = buildStockLoopRaw(prms, calc && calc.stockPathSegments); } catch { stock = null; }
      const zs = (stock || []).map(q => q.z);
      const zFront = dirZ < 0 ? Math.max(z0Far, ...zs) : Math.min(z0Far, ...zs);   // ústí = proti směru řezu
      // Vyložení tyče (jen hlášení): konec závitu od čela polotovaru (ústí).
      const zMouth = zs.length ? (dirZ < 0 ? Math.max(...zs) : Math.min(...zs)) : zStart;
      const ovh = barOverhangNote(prms, Math.abs(zCut - zMouth));
      if (ovh) { addCmt(`! ${ovh}`); if (S.genNotes) S.genNotes.push({ type: 'warning', msg: `Vnitřní závit: ${ovh}` }); }
      // Náběh v díře (jen hlášení, pravidlo 13): kus náběhu za ústím, kde je
      // díra užší než ⌀D — poslední průchody by tam nožem najely do stěny.
      // Ústí = čelo DÍLU (kontura), ne polotovaru — přídavek na čele se zarovná.
      const cz = ((calc && calc.contourSegments) || []).flatMap(sg => [sg.p1 && sg.p1.z, sg.p2 && sg.p2.z]).filter(Number.isFinite);
      const zPart = cz.length ? (dirZ < 0 ? Math.max(...cz) : Math.min(...cz)) : zMouth;
      const runInNote = threadRunInNote(prms, S, { z0: z0Far, zStart, zMouth: zPart, dirZ, Dnom, rMinor, stock });
      if (runInNote) { addCmt(`! ${runInNote}`); if (S.genNotes) S.genNotes.push({ type: 'warning', msg: `Vnitřní závit: ${runInNote}` }); }
      // + kam nástroj sahá za špičku do díry (tyč SNR přečnívá destičku).
      const back = prms.roughingSide === 'left';
      const ext2 = toolReachAlongZ([holderWorldLoop(prms, back), toolFootprint(prms)], dirZ);
      zOut = zFront - dirZ * (clr + 1 + ext2); zFrontOut = zFront;
      simCounter += 1; addN(`G0 Z${zOut.toFixed(3)}${note('', 'Před ústí díry')}`, simCounter);
      simCounter += 1; addN(`G0 X${xd(rClear)}${note('', 'K ose')}`, simCounter);
      simCounter += 1; addN(`G0 Z${z0.toFixed(3)}${note('', 'Nájezd před závit (náběh)')}`, simCounter);
    } else {
      simCounter += 1; addN(`G0 X${xd(rClear)} Z${z0.toFixed(3)}${note('', 'Nájezd před závit (náběh)')}`, simCounter);
    }
    let prevCum = 0;
    // Jeden průchod: přejezd na start (Z s bočním posunem), přísuv v X
    // (na kuželu dle povrchu v místě startu), G33 na konec, odskok.
    const onePass = (cum, zShift, label, k = 0) => {
      const z0i = z0 - dirZ * (zShift + zStartShift(k));
      const rFrom = ext ? rSurfAt(z0i) - cum : rSurfAt(z0i) + cum;
      const rTo = ext ? rSurfAt(zCut) - cum : rSurfAt(zCut) + cum;
      simCounter += 1; addN(`G0 Z${z0i.toFixed(3)}`, simCounter);
      simCounter += 1; addN(`G0 X${xd(rFrom)}${note('', label)}`, simCounter);
      simCounter += 1; addN(thrLine(zCut, rTo, k), simCounter);
      simCounter += 1; addN(`G0 X${xd(rClear)}${note('', 'Odskok')}`, simCounter);
    };
    // Vícechodý: po každém přísuvu všechny chody (stejné opotřebení a profil
    // všech chodů), teprve pak další přísuv.
    const chod = (k) => starts > 1 ? `, chod ${k + 1}/${starts}` : '';
    cuts.forEach((cum, i) => {
      for (const k of chodOrder) {
        onePass(cum, zShiftOf(cum, i), `Průchod ${i + 1}/${cuts.length}${chod(k)} (ap ${(cum - prevCum).toFixed(3)})`, k);
      }
      prevCum = cum;
    });
    // Jiskřící průchody na plné hloubce — boční posun jako poslední
    // řezný průchod, ať jedou ve stejné stopě.
    const springShift = zShiftOf(H, cuts.length - 1);
    for (let s = 0; s < spring; s++) {
      for (const k of chodOrder) onePass(H, springShift, `Jiskřící průchod ${s + 1}${chod(k)}`, k);
    }
    if (zOut !== null) { simCounter += 1; addN(`G0 Z${zOut.toFixed(3)}${note('', 'Ven z díry')}`, simCounter); }
    safeRetractWords(prms, zFrontOut, dirZ < 0 ? 1 : -1).forEach((w, i, a) => addN(`G0 ${w}${i === a.length - 1 ? note('', 'Bezpečná poloha') : ''}`));
    addN(`G96 S${prms.speed}${note('', 'Zpět konst. řezná rychlost')}`);
    buildControlTailLines(prms.controlSystem).forEach(line => addN(line));
  }
  addCmt('--- KONTURA (Pro referenci) ---');
  S.contourPoints.forEach(p => {
    const cmd = (p.type === 'G2' || p.type === 'G3') ? flipArc(p.type) : p.type;
    let line = `${cmd} X${(parseFloat(p.x) || 0)} Z${(parseFloat(p.z) || 0)}`;
    if (p.type === 'G2' || p.type === 'G3') line += ` ${arcR(p.r)}`;
    addCmt(line);
  });
  return lines;
}

const cz2 = (v) => String(Math.round(v * 100) / 100).replace('.', ',');

/**
 * Náběh vnitřního závitu ve stěně díry (pravidlo 13, jen hlášení, schválil
 * uživatel 23. 10. 2026): úsek náběhu od Z startu proti směru řezu, který
 * leží za ústím (v materiálu), a díra je tam užší než ⌀D závitu — nůž by
 * v posledních průchodech najel do stěny. Díra = díra nakreslená ve výkresu
 * (✏), jinak díra v polotovaru části (obrobený předchozími částmi), jinak
 * předvrtání závitu ⌀(D − 2H). Parametry vyvrtávání ne — mají výchozí
 * hodnoty i tam, kde se nevyvrtává.
 * @returns text hlášení, nebo null
 */
export function threadRunInNote(prms, S, { z0, zStart, zMouth, dirZ, Dnom, rMinor, stock = null }) {
  // Úsek náběhu v materiálu: od Z startu k ústí (nebo k začátku náběhu, je-li blíž).
  const zIn = dirZ < 0 ? Math.min(z0, zMouth) : Math.max(z0, zMouth);
  if (!(dirZ < 0 ? zIn > zStart + 1e-6 : zIn < zStart - 1e-6)) return null;
  let chain = null;
  try { const src = prms.boreSource === 'cad' && S ? boreChainFromState(S) : null; chain = src ? src.segs : null; } catch { chain = null; }
  let r = null;
  if (chain) {
    try { r = holeMinRadius(boreGeom(prms, chain), zStart, zIn, 0); } catch { r = null; }
  }
  if (r === null && stock) {
    // Díra v polotovaru: nejužší místo na úseku náběhu (null = u osy plno).
    let m = Infinity;
    const n = Math.max(1, Math.ceil(Math.abs(zIn - zStart) / 0.25 - 1e-9));
    for (let i = 0; i <= n && m !== null; i++) {
      // Bez samotného Z startu — tam závit začíná (u vybrání tam leží jeho schod).
      const rs = stockHoleRadiusAt(stock, zStart + (zIn - zStart) * Math.max(i / n, 0.01));
      m = rs === null ? null : Math.min(m, rs);
    }
    r = m === Infinity ? null : m;
  }
  if (r === null) r = rMinor;
  if (r >= Dnom / 2 - 1e-3) return null;
  return `Náběh závitu Z ${cz2(zIn)} až Z ${cz2(zStart)} leží v díře ⌀${cz2(2 * r)} — nůž by v posledních průchodech najel do stěny (⌀${cz2(Dnom)}). Před závitem musí být vybrání aspoň ⌀${cz2(Dnom)} (Upich + ◎ Vnitřní), nebo závit začni na ústí.`;
}
