// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Obrysové soustružnické cykly TNC 640 pro simulaci   ║
// ║  810 obrys podélně, 820 obrys čelně, 815 paralelně s obrysem ║
// ║  860 zapichování obrysu radiálně, 870 axiálně                 ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Obrys (hotový díl) přichází z heidenhainKlartext.js: úsek LBL (CYCL DEF 14)
// nebo program SEL CONTOUR projetý interpretem → prvky {line|arc} ve
// skutečných souřadnicích (x = poloměr) v nulovém bodě programu.
// Polotovar = oblast mezi výchozím bodem cyklu (poloha nástroje) a obrysem.
// PŘIBLIŽNÁ dráha pro náhled:
//   810/820 – třísky rovnoběžně s osou Z (810) / X (820) po Q463, každá
//             končí, kde narazí na obrys (+ přídavky Q483/Q484); zápichy
//             (Q487) se nehrubují, jako na TNC bez zanořování;
//   815     – průchody rovnoběžné s obrysem od přídavku polotovaru Q485
//   882     – simultánní hrubování: jako 815, jen hrubování (osa B se nekreslí)
//   883     – simultánní dokončování: jeden průchod po obrysu
//             (nebo od výchozího bodu) po Q463, ekvidistanta s ostrými rohy;
//   všechny – dokončení po obrysu posuvem Q505, návrat do výchozího bodu.
// Q499 = 1 obrátí obrys. Meze Q479/Q480/Q482 a hladký obrys Q506 se nekreslí.

/** @typedef {import('./heidenhainCorner.js').El} El */
/** @typedef {{ x: number, z: number }} Pt */

const fmt = (v) => String(Number(v.toFixed(4)) + 0);
const TWO_PI = 2 * Math.PI;

/** Body obrysu (oblouky po ≤ 5°). @param {Pt} start @param {El[]} els @returns {Pt[]} */
function tessellate(start, els) {
  const pts = [start];
  for (const el of els) {
    if (el.type === 'arc' && el.c) {
      const c = el.c, r = Math.hypot(el.p.x - c.x, el.p.z - c.z);
      const a0 = Math.atan2(el.p.x - c.x, el.p.z - c.z), a1 = Math.atan2(el.e.x - c.x, el.e.z - c.z);
      let sw = ((((el.ccw ? a1 - a0 : a0 - a1)) % TWO_PI) + TWO_PI) % TWO_PI;
      if (sw < 1e-9) sw = TWO_PI;
      const n = Math.max(1, Math.ceil(sw / (5 * Math.PI / 180)));
      for (let k = 1; k < n; k++) {
        const a = a0 + (el.ccw ? 1 : -1) * sw * k / n;
        pts.push({ x: c.x + r * Math.sin(a), z: c.z + r * Math.cos(a) });
      }
    }
    pts.push(el.e);
  }
  return pts;
}

/** Ekvidistanta lomené čáry ve vzdálenosti d (s = strana, ±1 k levé normále). */
function offsetPts(pts, d, s) {
  const nrm = [];
  for (let k = 0; k + 1 < pts.length; k++) {
    const dz = pts[k + 1].z - pts[k].z, dx = pts[k + 1].x - pts[k].x, l = Math.hypot(dz, dx) || 1;
    nrm.push({ x: s * dz / l, z: -s * dx / l });       // s × levá normála
  }
  if (!nrm.length) return pts.slice();
  return pts.map((p, k) => {
    const a = nrm[Math.max(0, k - 1)], b = nrm[Math.min(nrm.length - 1, k)];
    let n = { x: a.x + b.x, z: a.z + b.z };
    const l = Math.hypot(n.x, n.z);
    if (l < 1e-9) n = b; else n = { x: n.x / l, z: n.z / l };
    const cos = Math.max(0.3, n.x * b.x + n.z * b.z);
    return { x: p.x + n.x * d / cos, z: p.z + n.z * d / cos };
  });
}

/**
 * Rozvine obrysový cyklus 810 / 815 / 820 / 860 / 870 / 882 / 883.
 * @param {number} num
 * @param {(name: string) => number | undefined} Q
 * @param {{ x: number | null, z: number | null, xScale: number, ox?: number, oz?: number }} ctx
 * @param {{ start: Pt, els: El[] }} contour  v nulovém bodě programu (skutečný poloměr)
 * @returns {{ lines: string[], warn?: string }}
 */
export function expandContourCycle(num, Q, ctx, contour) {
  const q = (n, d) => { const v = Q(n); return v == null || Number.isNaN(v) ? d : v; };
  const ox0 = ctx.ox ?? 0, oz0 = ctx.oz ?? 0;
  const out = [];
  const xz = (p) => `X${fmt(p.x / ctx.xScale + ox0)} Z${fmt(p.z + oz0)}`;
  const g0 = (p) => out.push(`G0 ${xz(p)}`);
  const g1 = (p, f) => out.push(`G1 ${xz(p)}${f != null ? ` G95 F${fmt(f)}` : ''}`);
  if (ctx.x == null || ctx.z == null) return { lines: [], warn: `Cyklus ${num}: neznámá poloha nástroje při volání – vynecháno.` };
  if (!contour.els.length) return { lines: [], warn: `Cyklus ${num}: obrys je prázdný – vynecháno.` };
  const P0 = { x: (ctx.x - ox0) * ctx.xScale, z: ctx.z - oz0 };

  let { start, els } = contour;
  if (q('Q499', 0) === 1) {
    start = els.at(-1).e;
    els = els.slice().reverse().map((el) => (el.type === 'arc' ? { ...el, p: el.e, e: el.p, ccw: !el.ccw } : { ...el, p: el.e, e: el.p }));
  }
  // 882 simultánní hrubování = jen hrubování (bez Q215), průchody jako 815
  const op = num === 882 ? 1 : q('Q215', 0), rough = op === 0 || op === 1, finish = op !== 1;
  const sc = Math.abs(q('Q460', 2)), ap = Math.abs(q('Q463', 2)) || 2;
  const f = q('Q478', 0.3), ff = q('Q505', f);
  const ox = q('Q483', 0) / 2, oz = q('Q484', 0);
  const pts = tessellate(start, els);

  if (num === 883) {
    // Simultánní dokončování: jeden průchod po obrysu posuvem Q505. Naklápění osy B
    // (Q556/Q557), prodloužení obrysu Q558/Q559 a zbylé přídavky Q565/Q566 se nekreslí.
    const sx = Math.sign(P0.x - start.x) || 1, e = els.at(-1).e;
    const ex = Math.sign(P0.x - e.x) || sx;
    g0({ x: start.x + sx * sc, z: start.z }); g1(start, ff);
    for (const el of els) {
      if (el.type === 'arc' && el.c) out.push(`${el.ccw ? 'G3' : 'G2'} ${xz(el.e)} I${fmt(el.c.x - el.p.x)} K${fmt(el.c.z - el.p.z)}`);
      else g1(el.e, null);
    }
    g0({ x: e.x + ex * sc, z: e.z });
    out.push(`G0 X${fmt(P0.x / ctx.xScale + ox0)}`, `G0 Z${fmt(P0.z + oz0)}`);
    const left = q('Q565', 0) || q('Q566', 0) ? ' Přídavky Q565/Q566 se nekreslí (dráha jde na hotový obrys).' : '';
    return { lines: out, warn: `Cyklus 883: simultánní dokončování – simulace kreslí jen dráhu po obrysu, naklápění osy B se nesimuluje.${left}` };
  }

  if (num === 860 || num === 870) {
    // Zapichování po obrysu: 860 radiálně (zápich v X, krok v Z), 870 axiálně (zápich v Z, krok v X).
    // Šířku nože simulace nezná → krok = Q463 (výchozí 2 mm); každý zápich končí tam, kde
    // svislice zápichu poprvé narazí na obrys (+ přídavek), pak dokončení po obrysu.
    const ax = num === 870;
    const A = (p) => (ax ? p.z : p.x), B = (p) => (ax ? p.x : p.z);
    const mk = (a, b) => (ax ? { x: b, z: a } : { x: a, z: b });
    const As = pts.map(A), Bs = pts.map(B);
    const aMax = Math.max(...As), aMin = Math.min(...As), bMin = Math.min(...Bs), bMax = Math.max(...Bs);
    const a0 = A(P0);
    const da = a0 >= (aMax + aMin) / 2 ? 1 : -1;
    const aS = (da > 0 ? aMax : aMin) + da * sc;
    const oa = ax ? oz : ox, fp = q('Q488', f);
    /** Obrys na svislici B = b, nejblíž straně nástroje; null = mimo obrys. */
    const hit = (b) => {
      let best = null;
      for (let k = 0; k + 1 < pts.length; k++) {
        const b1 = B(pts[k]), b2 = B(pts[k + 1]);
        if (Math.abs(b2 - b1) < 1e-9 || (b - b1) * (b - b2) > 0) continue;
        const a = A(pts[k]) + (A(pts[k + 1]) - A(pts[k])) * (b - b1) / (b2 - b1);
        if (best == null || da * (a - best) > 0) best = a;
      }
      return best;
    };
    if (rough && bMax - bMin > 1e-6) {
      const n = Math.max(1, Math.ceil((bMax - bMin) / ap - 1e-9)), e = Math.min(1e-3, (bMax - bMin) / 4);
      for (let k = 0; k <= n; k++) {
        const b = bMax - (bMax - bMin) * k / n;
        const h = hit(Math.min(bMax - e, Math.max(bMin + e, b)));
        if (h == null || da * (aS - (h + da * oa)) <= 1e-6) continue;
        g0(mk(aS, b)); g1(mk(h + da * oa, b), fp); g0(mk(aS, b));
      }
    }
    if (finish) {
      g0(mk(aS, B(start))); g1(start, ff);
      for (const el of els) {
        if (el.type === 'arc' && el.c) out.push(`${el.ccw ? 'G3' : 'G2'} ${xz(el.e)} I${fmt(el.c.x - el.p.x)} K${fmt(el.c.z - el.p.z)}`);
        else g1(el.e, null);
      }
      g0(mk(aS, B(els.at(-1).e)));
    }
    out.push(`G0 X${fmt(P0.x / ctx.xScale + ox0)}`, `G0 Z${fmt(P0.z + oz0)}`);
    return { lines: out, warn: Q('Q463') == null ? `Cyklus ${num}: šířka zapichovacího nože neznámá – zápichy po 2 mm (zadej Q463), přibližně.` : undefined };
  }

  // Abstraktní osy: a = přísuv, b = směr třísky (810/815: a = X, b = Z; 820: a = Z, b = X)
  const tr = num === 820;
  const A = (p) => (tr ? p.z : p.x), B = (p) => (tr ? p.x : p.z);
  const mk = (a, b) => (tr ? { x: b, z: a } : { x: a, z: b });
  const a0 = A(P0);
  const As = pts.map(A), aMax = Math.max(...As), aMin = Math.min(...As);
  const da = a0 >= aMax - 1e-6 ? 1 : a0 <= aMin + 1e-6 ? -1 : (a0 - (aMax + aMin) / 2 >= 0 ? 1 : -1);
  const bd = Math.sign(B(pts.at(-1)) - B(pts[0])) || -1;
  const bs = B(pts[0]) - bd * sc;
  const [oa, ob] = tr ? [oz, ox] : [ox, oz];
  const rp = pts.map((p) => mk(A(p) + da * oa, B(p) - bd * ob));     // obrys + přídavek
  let warn;

  if (rough && num !== 815 && num !== 882) {
    // Úrovně třísek: rovnoměrně mezi výchozím bodem a úrovněmi bodů obrysu (jako TNC dělí
    // třísku), aby každá plocha obrysu rovnoběžná s třískou dostala vlastní průchod.
    const flat = rp.slice(1).filter((p, j) => Math.abs(A(p) - A(rp[j])) < 1e-6 && Math.abs(B(p) - B(rp[j])) > 1e-6).map(A);
    flat.push(da > 0 ? Math.min(...rp.map(A)) : Math.max(...rp.map(A)));
    const levels = [...new Set(flat.filter((v) => da * (a0 - v) > 1e-6).map((v) => Number(v.toFixed(6))))]
      .sort((u, v) => da * (a0 - u) - da * (a0 - v));
    const passes = [];
    let prev = a0;
    for (const lev of levels) {
      const gap = da * (prev - lev), n = Math.max(1, Math.ceil(gap / ap - 1e-9));
      for (let j = 1; j <= n && passes.length < 10000; j++) passes.push(prev - da * gap * j / n);
      prev = lev;
    }
    for (const a of passes) {
      if (da * (A(rp[0]) - a) > 1e-6) continue;                        // obrys začíná nad třískou
      let bc = B(rp.at(-1));
      for (let j = 1; j < rp.length; j++) {
        const u = da * (A(rp[j]) - a);
        if (u > 1e-6) {
          const v = da * (A(rp[j - 1]) - a), t = v === u ? 1 : v / (v - u);
          bc = B(rp[j - 1]) + (B(rp[j]) - B(rp[j - 1])) * t;
          break;
        }
      }
      if (bd * (bc - B(rp[0])) <= 1e-6) continue;
      g0(mk(a, bs)); g1(mk(a, bc), f); g0(mk(a + da * sc, bc)); g0(mk(a + da * sc, bs));
    }
  } else if (rough) {
    // 815 / 882: ekvidistanty od přídavku polotovaru Q485 (bez něj od výchozího bodu) k obrysu
    let side = 0;
    // Levá normála úseku má složku X = dz; ven z dílu (k výchozímu bodu, ±X) míří strana s
    for (let k = 0; k + 1 < pts.length; k++) side += (pts[k + 1].z - pts[k].z) * da;
    const s = side >= 0 ? 1 : -1;
    const depth = q('Q485', 0) > 0 ? q('Q485', 0) : Math.max(0, ...pts.map((p) => da * (a0 - p.x)));
    if (!(q('Q485', 0) > 0)) warn = `Cyklus ${num} bez přídavku polotovaru Q485 – průchody od výchozího bodu (přibližně).`;
    const ov = Math.max(ox, 0);
    for (let d = depth - ap, k = 0; k < 1000; k++, d -= ap) {
      const dd = Math.max(ov, d);
      const path = offsetPts(pts, dd, s);
      g0({ x: path[0].x, z: path[0].z - bd * sc });
      for (const p of path) g1(p, f);
      const last = path.at(-1);
      g0({ x: last.x + da * sc, z: last.z }); g0({ x: last.x + da * sc, z: path[0].z - bd * sc });
      if (dd <= ov + 1e-9) break;
    }
  }

  if (finish) {
    g0(mk(A(start), bs)); g1(start, ff);
    for (const el of els) {
      if (el.type === 'arc' && el.c) out.push(`${el.ccw ? 'G3' : 'G2'} ${xz(el.e)} I${fmt(el.c.x - el.p.x)} K${fmt(el.c.z - el.p.z)}`);
      else g1(el.e, null);
    }
    const e = els.at(-1).e;
    g0(mk(A(e) + da * sc, B(e)));
  }
  out.push(`G0 X${fmt(P0.x / ctx.xScale + ox0)}`, `G0 Z${fmt(P0.z + oz0)}`);   // návrat do výchozího bodu
  if (num === 882) warn = ['Cyklus 882: simultánní hrubování – simulace kreslí průchody rovnoběžné s obrysem, naklápění osy B se nesimuluje.', warn].filter(Boolean).join(' ');
  return { lines: out, warn };
}
