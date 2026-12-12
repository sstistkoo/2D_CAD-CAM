// ╔══════════════════════════════════════════════════════════════╗
// ║  PRAVIDLO 7 — VRSTVA JEDE PŘES HRB VCELKU AŽ NA KONEC           ║
// ╚══════════════════════════════════════════════════════════════╝
// docs/cam-pravidla.md, pravidlo 7: „Každá vrstva jede až na konec, dokud
// nenarazí na hotovní konturu. Když kontura vystoupí (hrb), vrstva kopíruje
// její tvar a pokračuje dál až na konec."
//
// Ověřitelná podmínka (na skutečné dráze nástroje, ne na plánu):
//   Pro každý hrb — úsek offsetové dráhy nad hloubkou vrstvy X, za kterým
//   offset zase klesne pod X — a pro PRVNÍ vrstvu pod jeho vrcholem (žádná
//   jiná vrstva programu neleží mezi ní a vrcholem): když ta vrstva řeže
//   před hrbem i za ním, musí existovat SOUVISLÝ úsek dráhy z bodu na X před
//   hrbem do bodu na X za hrbem, který celou dobu kopíruje čáru
//   y(z) = max(X, offset(z)): nikde pod X (dojezd o vrstvu níž) a nikde nad ní
//   (odskok, výjezd nad polotovar).
//
// Nález uživatele 29. 9. 2026 (kulatá R 10, zleva, úsek 1): vrstva X 36,618
// jela vybráním, přes hrb a dojezdem po oblouku až na X 34,095 (`N960`), pak
// odjela; za hrbem ji dojel jiný průchod (`N1300 Z106.017`).

import { HUMP_TOP_TOL } from '../../js/calculators/cam/ops/long/humpOrder.js';

const HUG_BELOW = 0.05;   // mm pod vrstvou, co se ještě bere jako „na vrstvě"
const HUG_ABOVE = 0.15;   // mm nad čarou kopírování (numerika oblouků)

/**
 * @param sp        simPath (body { x, z, type })
 * @param offsetXAt offset dráhy (střed nosu) na z, null = mimo
 * @param opts.zigzag  Cik cak — hrb smí pokrýt i dvojice jízd (viz níž)
 * @param opts.xCap    strop dráhy středu nosu (📐 X max + zdvih nosu), null = bez stropu;
 *                     hrb s vrcholem nad ním vrstva přejet nesmí (pravidlo 12)
 * @returns [{ i, x, h0, h1, top }] — i = index pohybu, kde vrstva za hrbem začala zvlášť
 */
export function checkHumpContinuity(sp, offsetXAt, { zigzag = false, xCap = null } = {}) {
  const out = [];
  // Vrstvy = hloubky vodorovných posuvů delších než 1 mm; směr jízdy z nich.
  const depthSet = new Map();
  let zMin = Infinity, zMax = -Infinity, dirSum = 0;
  for (let i = 1; i < sp.length; i++) {
    const a = sp[i - 1], b = sp[i];
    if (b.type === 'G0') continue;
    zMin = Math.min(zMin, a.z, b.z); zMax = Math.max(zMax, a.z, b.z);
    if (Math.abs(b.x - a.x) < 1e-6 && Math.abs(b.z - a.z) > 1) {
      depthSet.set(b.x.toFixed(3), b.x);
      dirSum += Math.sign(b.z - a.z) * Math.abs(b.z - a.z);
    }
  }
  const depths = [...depthSet.values()].sort((p, q) => q - p);
  if (depths.length === 0 || !Number.isFinite(zMin)) return out;
  const dir = dirSum >= 0 ? 1 : -1;
  const H = 0.25;
  const hugY = (x, z) => { const o = offsetXAt(z); return o === null ? x : Math.max(x, o); };
  const onLayer = (p, x) => Math.abs(p.x - x) <= HUG_BELOW;

  for (const x of depths) {
    // Hrby na hloubce x (offset nad x, z obou stran pod ní).
    const humps = [];
    let run = null, seenBelow = false;
    for (let z = zMin; z <= zMax + 1e-9; z += H) {
      const o = offsetXAt(z);
      const above = o !== null && o > x + HUMP_TOP_TOL;
      if (above) {
        if (!run && seenBelow) run = { h0: z, h1: z, top: o };
        else if (run) { run.h1 = z; run.top = Math.max(run.top, o); }
      } else {
        if (run) { humps.push(run); run = null; }
        seenBelow = true;
      }
    }
    for (const h of humps) {
      // Jen PRVNÍ vrstva pod vrcholem. Počítá se i vrstva těsně pod ním (do
      // 0,05 mm, kde se hrb pro ni za hrb nepovažuje): ta hrb přejede skoro
      // naplocho a je to ONA, kdo na hrb narazí (pravidlo 7 bod 2). Další
      // vrstva už patří k „dodělat stranu před hrbem" a údolí za ním — bez
      // toho se hlásilo přerušení u vrstvy, která přes hrb jet nemá
      // (round-r10-valley-holder: vrchol X60,58, vrstva 60,545 hrb přejela
      // `N390 G1 X60.581`, hlášena byla 58,045; audit 22. 11. 2026).
      if (depths.some(d => d > x + 1e-3 && d < h.top + 1e-3)) continue;
      // Vrchol nad stropem 📐 X max: kopírovat hrb by znamenalo jet nad X max
      // (pravidlo 12), vrstva se na něm přerušit MUSÍ (odlitek uživatele,
      // úsek 5 s X max 28,702, hrb X 31,57 — 12. 12. 2026).
      if (Number.isFinite(xCap) && h.top > xCap + HUMP_TOP_TOL) continue;
      const before = (p) => dir > 0 ? p.z < h.h0 : p.z > h.h1;
      const after = (p) => dir > 0 ? p.z > h.h1 : p.z < h.h0;
      // Řeže vrstva z obou stran hrbu?
      const idxBefore = [], idxAfter = [];
      for (let i = 1; i < sp.length; i++) {
        const a = sp[i - 1], b = sp[i];
        if (b.type === 'G0' || !onLayer(a, x) || !onLayer(b, x) || Math.abs(b.z - a.z) < 0.5) continue;
        if (before(a) && before(b)) idxBefore.push(i);
        if (after(a) && after(b)) idxAfter.push(i);
      }
      if (idxBefore.length === 0 || idxAfter.length === 0) continue;
      // Souvislý úsek od konce vrstvy před hrbem až na POSUV PO VRSTVĚ za hrbem
      // (vodorovně ≥ 0,5 mm) — pouhé protnutí úrovně X cestou dolů (dojezd
      // po oblouku o vrstvu níž) se za pokračování vrstvy nepočítá.
      // V čase dopředu i POZPÁTKU: obrácená vrstva Cik cak (pravidlo 20) jede
      // přes hrb opačným směrem — ze vzduchu za hrbem ke stěně před ním.
      let ok = false;
      for (const i0 of idxBefore) {
        for (let k = i0 + 1; k < sp.length; k++) {
          const p = sp[k], q = sp[k - 1];
          if (p.x < x - HUG_BELOW || p.x > hugY(x, p.z) + HUG_ABOVE) break;
          if (p.type !== 'G0' && onLayer(p, x) && onLayer(q, x) && after(p) && after(q)
              && Math.abs(p.z - q.z) >= 0.5) { ok = true; break; }
        }
        if (ok) break;
        for (let k = i0 - 1; k >= 1; k--) {
          const p = sp[k - 1], q = sp[k];
          if (q.type === 'G0' || p.x < x - HUG_BELOW || p.x > hugY(x, p.z) + HUG_ABOVE) break;
          if (onLayer(p, x) && onLayer(q, x) && after(p) && after(q)
              && Math.abs(p.z - q.z) >= 0.5) { ok = true; break; }
        }
        if (ok) break;
      }
      // CIK CAK (pravidlo 20): vrstva zepředu hrb kopíruje a skončí na něm,
      // kus za hrbem vezme OBRÁCENÁ vrstva ze vzduchu ke stěně, která vyjede
      // na hrb a pokračuje po offsetu přes vršek. Hrb je přejetý, když se
      // obě souvislé jízdy po čáře kopírování potkají (mezera ≤ 0,5 mm).
      // Karusel ap6 `N1590` (vrstva Z155,062 přes plošinu X236,9–294,2 do
      // X238,82, obrácená z X223,96 do X238,60), left-valley `N1910`
      // (průchod 29 do Z55,47, obrácený průchod 39 po plošině do Z55,89).
      if (!ok && zigzag) {
        const u = (p) => p.z * dir;
        const hug = (p) => !(p.x < x - HUG_BELOW || p.x > hugY(x, p.z) + HUG_ABOVE);
        // Jak daleko (v u) se od řezu na vrstvě dostane souvislá jízda po čáře.
        const reach = (i0, sgn) => {
          let best = sgn > 0 ? -Infinity : Infinity;
          const take = (p) => { best = sgn > 0 ? Math.max(best, u(p)) : Math.min(best, u(p)); };
          for (let k = i0; k < sp.length; k++) { if (sp[k].type === 'G0' || !hug(sp[k])) break; take(sp[k]); }
          for (let k = i0 - 1; k >= 0; k--) { if (sp[k + 1].type === 'G0' || !hug(sp[k])) break; take(sp[k]); }
          return best;
        };
        const fromBefore = Math.max(...idxBefore.map((i) => reach(i, +1)));
        const fromAfter = Math.min(...idxAfter.map((i) => reach(i, -1)));
        if (fromBefore >= fromAfter - 0.5) ok = true;
      }
      if (!ok) out.push({ i: idxAfter[0], x, h0: h.h0, h1: h.h1, top: h.top });
    }
  }
  return out;
}
