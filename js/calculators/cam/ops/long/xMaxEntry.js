// ╔══════════════════════════════════════════════════════════════╗
// ║  NÁJEZD PŘES ZBYTEK NAD 📐 X MAX (pravidlo 12)                  ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Uživatel 13. 12. 2026 (odlitek, úsek 5 „pod Ø57.4", X max 28,702): po
// úseku 4 zůstal na polotovaru límec X30,82 v Z9,5…0. Vrstva X27,566 pod
// ním (Z−2,7…−9,2) leží pod X max, ale dostat se k ní jde jen přes límec —
// rampa nožů DN/CL/VJ a nájezd kulatých do něj řízly nad X max. Oříznout
// začátek nájezdu na strop nejde (límec tam stojí, sjezd na nový začátek byl
// pod 52–90°). Přání: *„dej upozornění, že by došlo k překročení nastavení
// max v ose, s dotazem o zdvihnutí maximálního dojezdu v ose"*.
//
// Průchod, jehož nájezd (nájezd po obrysu a rampa) by řezal polotovar nad
// X max, se proto nevydá — a s ním i průchody, které na něj přímo navazují
// (`emitChainFrom`, `pocketReposition`). Nahlásí se upozornění se zónou
// a s hodnotou X max, na kterou by bylo potřeba strop zvednout
// (`raiseXMax`, tlačítko v panelu ⚠ — cam/sim/raiseXMax.js).
//
// Kůže tenčí než SKIN (nepřesnost po předchozím úseku s X min na téže čáře,
// odlitek: X28,75–28,8 nad X max 28,702) se nepočítá — jinak by se kvůli
// ní zahodily celé kapsy.

import { maxXAt } from '../../passHelpers.js';
import { segAt } from './leadOutHead.js';

const TOL = 0.02;
const SKIN = 0.2;     // mm polotovaru nad X max, které se ještě nepočítají
const STEP = 0.2;     // krok vzorkování nájezdu

/** Body nájezdu průchodu (nájezd po obrysu, pak rampa na začátek vrstvy). */
function entryPoints(p) {
  const pts = [];
  const li = Array.isArray(p.contourLeadIn) ? p.contourLeadIn : [];
  for (const s of li) {
    const len = s.type === 'arc' && Number.isFinite(s.r) ? Math.abs(s.r) * Math.PI : Math.hypot(s.x2 - s.x1, s.z2 - s.z1);
    const n = Math.max(1, Math.ceil(len / STEP - 1e-9));
    for (let i = 0; i <= n; i++) pts.push(segAt(s, i / n));
  }
  if (p.ramp && Number.isFinite(p.ramp.x0) && Number.isFinite(p.ramp.z0)) {
    const a = pts.length ? pts[pts.length - 1] : { x: p.ramp.x0, z: p.ramp.z0 };
    const b = { x: p.x, z: p.zStart };
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / STEP - 1e-9));
    for (let i = 0; i <= n; i++) pts.push({ x: a.x + (b.x - a.x) * i / n, z: a.z + (b.z - a.z) * i / n });
  }
  return pts;
}

/**
 * Nejvyšší vršek polotovaru nad X max, kterým by nájezd průchodu řezal
 * (střed nosu nad X max a spodek nosu `x − noseLift` pod vrškem), jinak null.
 */
export function entryCutOverXMax(p, stockSegs, xHi, noseLift = 0) {
  let top = null;
  for (const q of entryPoints(p)) {
    // Řeže spodní část nosu (střed dráhy `q.x`, spodek `q.x − noseLift`;
    // polygon: jen špička). Nad X max řeže, když ta část zasahuje do pásu
    // mezi X max a vrškem polotovaru — kulatá R3 na odlitku: střed X30,82,
    // spodek 27,82 pod X max, ale bok nosu v límci (vršek 29,55).
    const t = maxXAt(stockSegs, q.z);
    if (t === null || !(t > xHi + SKIN) || !(q.x - noseLift < t - TOL)) continue;
    top = top === null ? t : Math.max(top, t);
  }
  return top;
}

/**
 * Nájezd po obrysu, který začíná pod stropem (X max + zdvih nosu) a vystoupá
 * posuvem nad něj — přes límec, jehož offset s přídavkem leží nad X max
 * (odlitek ap 2, přídavek 1, úsek 5: kapsa za límcem X29,056 při X max 28,702;
 * uživatel 12. 12. 2026: „každý řezný pohyb nad stropem kromě odskoku").
 * Snížit ho na strop nejde, nos by vjel do přídavku; začít na vrcholu taky ne
 * (na límci leží materiál, sjezd by byl svislý). Sestupný nájezd shora (přes
 * hrb při „Nepřejíždět mezi hrby") se nepočítá. Vrací potřebné X max, jinak null.
 */
function leadInClimbsOverCeiling(p, ceil, noseLift) {
  if (!Array.isArray(p.contourLeadIn) || !p.contourLeadIn.length) return null;
  const pts = entryPoints({ contourLeadIn: p.contourLeadIn });
  if (!pts.length || pts[0].x > ceil + TOL) return null;
  let top = null;
  for (const q of pts) if (q.x > ceil + TOL) top = top === null ? q.x : Math.max(top, q.x);
  return top === null ? null : top - noseLift;
}

/**
 * Rampa, která začíná nad stropem (X max + zdvih nosu) a polotovar nad X max
 * neřeže (jede vzduchem, jinak by se průchod nevydal), začne až na stropu —
 * na téže přímce, takže řez se nemění; nad stropem nejede posuv (pravidlo 12).
 * Odlitek ap 6, úsek 5 nožem DN: kotva od hranice rozsahu na šikmém čele
 * X34,887 při X max 28,702.
 */
function capRampAtCeiling(p, ceil, noseLift, stockSegs) {
  const r = p.ramp;
  if (!r || p.contourLeadIn || !Number.isFinite(r.x0) || !Number.isFinite(r.z0) || !(r.x0 > ceil + TOL) || !(p.x < ceil - TOL)) return;
  const u = (r.x0 - ceil) / (r.x0 - p.x), z0 = r.z0 + (p.zStart - r.z0) * u;
  // Nový začátek musí být ve vzduchu (kůže nad X max do SKIN se nepočítá jako
  // řez, ale svislý přísun do ní by zanořil kolmo — casting-cl-hump-pocket).
  const t = maxXAt(stockSegs, z0);
  if (t !== null && !(ceil - noseLift > t + TOL)) return;
  p.ramp = { ...r, x0: ceil, z0 };
}

/**
 * Vynechá průchody, jejichž nájezd by řezal polotovar nad 📐 X max, a nahlásí to.
 * @returns {number} počet vynechaných průchodů
 */
export function dropEntriesOverXMax(passes, { machiningRangeX, noseLift = 0, stockPathSegments, foundErrors = null }) {
  const xHi = machiningRangeX && machiningRangeX.xHi;
  if (!Number.isFinite(xHi) || !Array.isArray(passes) || !Array.isArray(stockPathSegments) || !stockPathSegments.length) return 0;
  let top = null, dropped = 0, chain = false, anyCut = false;
  const zones = [], landed = [];   // landed: kde by vynechané průchody stály
  // Průchod navazuje na vynechaný, když na něj jede řetězem (`emitChainFrom`,
  // `pocketReposition`) nebo když jeho rampa začíná tam, kde vynechaný
  // průchod stál (odlitek u5-DN: vrstva X23,566 rampou z X27,566 Z−2,7 —
  // bez ní by sjela k začátku rampy přes límec a vzala dvě vrstvy naráz).
  const near = (a, x, z) => Math.abs(a.x - x) < 0.05 && Math.abs(a.z - z) < 0.05;
  const fromDropped = (p) => {
    const r = p.rampFeedFrom || p.ramp;
    if (!r) return false;
    const x = Number.isFinite(r.x0) ? r.x0 : r.x, z = Number.isFinite(r.z0) ? r.z0 : r.z;
    return landed.some(a => near(a, x, z));
  };
  // Hlubší vrstva v kapse za límcem, k níž vedl jen vynechaný nájezd nad stropem
  // (`tAir`), se tam bez něj nedostane — zanořila by se z výšky (ap 2, přídavek 1, u5-DJ: 6,9 mm).
  const airPockets = [];
  const inAirPocket = (p) => Number.isFinite(p.zStart) && Number.isFinite(p.zEnd) && airPockets.some(a => {
    if (!(p.x < a.x - 0.01)) return false;
    const lo = Math.min(p.zStart, p.zEnd), hi = Math.max(p.zStart, p.zEnd);
    return lo >= a.zLo - 0.05 && hi <= a.zHi + 0.05;   // celá v kapse (vrstva přes kapsu z volného konce se nevynechá)
  });
  for (let k = 0; k < passes.length; k++) {
    const p = passes[k];
    if (!p || p.type !== 'long') { chain = false; continue; }
    const tCut = (p.contourLeadIn || p.ramp) ? entryCutOverXMax(p, stockPathSegments, xHi, noseLift) : null;
    const tAir = tCut === null ? leadInClimbsOverCeiling(p, xHi + noseLift, noseLift) : null;
    const t = tCut ?? tAir;
    if (tCut !== null) anyCut = true;
    const follows = (chain && (p.emitChainFrom || p.pocketReposition)) || fromDropped(p) || inAirPocket(p);
    if (t === null && !follows) { chain = false; capRampAtCeiling(p, xHi + noseLift, noseLift, stockPathSegments); continue; }
    if (t !== null) top = top === null ? t : Math.max(top, t);
    if ((tAir !== null || inAirPocket(p)) && Number.isFinite(p.zStart) && Number.isFinite(p.zEnd)) airPockets.push({ x: p.x, zLo: Math.min(p.zStart, p.zEnd), zHi: Math.max(p.zStart, p.zEnd) });
    if (Number.isFinite(p.zStart) && Number.isFinite(p.zEnd)) {
      zones.push({ zLo: Math.min(p.zStart, p.zEnd), zHi: Math.max(p.zStart, p.zEnd) });
      landed.push({ x: p.x, z: p.zStart }, { x: p.x, z: p.zEnd });
    }
    passes.splice(k, 1); k--; dropped++; chain = true;
  }
  if (dropped && Array.isArray(foundErrors)) {
    const raise = Math.ceil(top * 100 - 1e-7) / 100;
    foundErrors.push({
      type: 'warning', zones, raiseXMax: raise,
      msg: `📐 X max (pravidlo 12): nájezd na ${dropped === 1 ? 'vrstvu' : `${dropped} vrstvy`} by ${anyCut ? 'řezal polotovar' : 'jel po obrysu s přídavkem'} nad nastaveným X max ${+xHi.toFixed(3)} (${anyCut ? 'zbytek' : 'nájezd'} až X${raise.toFixed(2)}, Ø${(2 * raise).toFixed(2)}) — překročil by nastavení, ${dropped === 1 ? 'vrstva se nevydala' : 'vrstvy se nevydaly'}. Zvednout X max na ${raise.toFixed(2)}?`,
    });
  }
  return dropped;
}
