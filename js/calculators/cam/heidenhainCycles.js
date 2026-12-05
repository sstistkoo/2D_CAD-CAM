// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Soustružnické cykly TNC 640 pro simulaci            ║
// ║  811/812 osazení podélně, 821/822 čelně, 841/842 zápich      ║
// ║  radiálně, 851/852 axiálně, 831/832 závit, 880 odvalování    ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Volá heidenhainKlartext.js při CYCL CALL / M99. Cyklus se rozvine na
// ISO pohyby (G0/G1/G33) podle Q-parametrů z CYCL DEF. Je to PŘIBLIŽNÁ
// dráha pro náhled (hrubovací třísky, dokončení po obrysu, návrat do
// výchozího bodu), ne přesná kopie řízení: řízení např. dělí třísky
// rovnoměrně, zohledňuje šířku zapichovacího nože nebo výběh závitu.
// Výchozí bod cyklu = poloha nástroje při volání (jako na TNC).
//
// Souřadnice: Q491/Q493 = PRŮMĚR, Q463/Q473 = poloměr. Uvnitř se počítá
// ve skutečném poloměru r; zapsané X = r / xScale.

/** Cykly bez dráhy (natočení soustavy, kontroly…) — jen komentář, bez varování. */
export const SILENT_CYCLES = new Set([800, 801, 892, 1010, 1014, 1015]);

const fmt = (v) => String(Number(v.toFixed(4)) + 0);

/**
 * Rozvine soustružnický cyklus.
 * @param {number} num  číslo cyklu (811 …)
 * @param {(name: string) => number | undefined} Q  hodnota Q-parametru (undefined = nezadán)
 * @param {{ x: number | null, z: number | null, xScale: number, ox?: number, oz?: number }} ctx
 *   poloha nástroje (zapsané X, Z, už po posunutí) a posunutí nulového bodu ox/oz (zapsané)
 * @returns {{ lines: string[], warn?: string } | null}  null = cyklus simulace nezná
 */
export function expandCycle(num, Q, ctx) {
  const q = (n, d) => { const v = Q(n); return v == null || Number.isNaN(v) ? d : v; };
  const ox0 = ctx.ox ?? 0, oz0 = ctx.oz ?? 0;
  // Uvnitř cyklu souřadnice v nulovém bodě programu (Q492… se k němu vztahují)
  const X = (r) => `X${fmt(r / ctx.xScale + ox0)}`;
  const Z = (z) => `Z${fmt(z + oz0)}`;
  const out = [];
  const g0 = (r, z) => out.push(['G0', r != null ? X(r) : '', z != null ? Z(z) : ''].filter(Boolean).join(' '));
  const g1 = (r, z, f) => out.push(['G1', r != null ? X(r) : '', z != null ? Z(z) : '', f != null ? `G95 F${fmt(f)}` : ''].filter(Boolean).join(' '));
  const R0 = ctx.x != null ? (ctx.x - ox0) * ctx.xScale : null, Z0 = ctx.z != null ? ctx.z - oz0 : null;
  const known = R0 != null && Z0 != null;
  const back = () => { if (known) { g0(R0, null); g0(null, Z0); } };

  const op = q('Q215', 0), sc = Math.abs(q('Q460', 2));
  const rough = op === 0 || op === 1, finish = op !== 1;
  const f = q('Q478', 0.3), ff = q('Q505', f);
  // Přídavek pro hrubování (Q483 je na průměr); dokončení jde na hotový rozměr
  const ox = q('Q483', 0) / 2, oz = q('Q484', 0);
  const ap = Math.abs(q('Q463', 2)) || 2;
  const step = (cur, to, s) => (cur > to ? Math.max(to, cur - s) : Math.min(to, cur + s));
  const extra = num === 812 || num === 822 || num === 842 || num === 852
    ? 'Rozšířený cyklus: úhly, sražení a zaoblení obrysu simulace vynechá (kreslí základní tvar).' : undefined;

  if (num === 811 || num === 812 || num === 821 || num === 822) {
    if (!known) return { lines: [], warn: `Cyklus ${num}: neznámá poloha nástroje při volání – vynecháno.` };
    const r1 = q('Q491', 0) / 2, z1 = q('Q492', 0), r2 = q('Q493', 0) / 2, z2 = q('Q494', 0);
    if (num === 811 || num === 812) {
      // Obrys: (r1, z1) → podél Z do (r1, z2) → čelem do (r2, z2). Třísky podél Z.
      const dir = Math.sign(R0 - r1) || 1, zd = Math.sign(z2 - z1) || -1;
      const zs = z1 - zd * sc, rt = r1 + dir * ox, ze = z2 - zd * oz;
      g0(null, zs);
      if (rough) {
        let cur = R0;
        while (dir * (cur - rt) > 1e-6) {
          cur = step(cur, rt, ap);
          g0(cur, null); g1(null, ze, f); g0(cur + dir * sc, null); g0(null, zs);
        }
      }
      if (finish) { g0(r1, zs); g1(null, z2, ff); g1(r2, null, ff); g0(r2 + dir * sc, null); }
    } else {
      // Obrys: (r1, z1) → čelem do (r2, z1) → podél Z do (r2, z2). Třísky podél X.
      const xd = Math.sign(r2 - r1) || -1, zd = Math.sign(Z0 - z1) || 1;
      const xs = r1 - xd * sc, zt = z1 + zd * oz, re = r2 - xd * ox;
      g0(xs, null);
      if (rough) {
        let cur = Z0;
        while (zd * (cur - zt) > 1e-6) {
          cur = step(cur, zt, ap);
          g0(null, cur); g1(re, null, f); g0(null, cur + zd * sc); g0(xs, null);
        }
      }
      if (finish) { g0(xs, z1); g1(r2, null, ff); g1(null, z2, ff); g0(r2 - xd * sc, null); }
    }
    back();
    return { lines: out, warn: extra };
  }

  if (num === 841 || num === 842 || num === 851 || num === 852) {
    const r1 = q('Q491', 0) / 2, z1 = q('Q492', 0), r2 = q('Q493', 0) / 2, z2 = q('Q494', 0);
    if (num === 841 || num === 842) {
      // Radiální zápich mezi z1 a z2 do průměru Q493; zápichy po šířce Q463.
      const dir = Math.sign(r1 - r2) || 1, rs = r1 + dir * sc;
      if (rough) {
        for (let z = z1, k = 0; k < 1000; k++) {
          g0(rs, z); g1(r2 + dir * ox, null, f); g0(rs, null);
          if (Math.abs(z - z2) < 1e-6) break;
          z = step(z, z2, ap);
        }
      }
      if (finish) { g0(rs, z1); g1(r2, null, ff); g1(null, z2, ff); g1(r1, null, ff); g0(rs, null); }
    } else {
      // Axiální zápich mezi průměry Q491 a Q493 do hloubky Z = Q494.
      const zd = Math.sign(z2 - z1) || -1, zs = z1 - zd * sc;
      if (rough) {
        for (let r = r1, k = 0; k < 1000; k++) {
          g0(r, zs); g1(null, z2 - zd * oz, f); g0(null, zs);
          if (Math.abs(r - r2) < 1e-6) break;
          r = step(r, r2, ap);
        }
      }
      if (finish) { g0(r1, zs); g1(null, z2, ff); g1(r2, null, ff); g1(null, z1, ff); g0(null, zs); }
    }
    back();
    return { lines: out, warn: extra };
  }

  if (num === 831 || num === 832) {
    // Závit podélně: G33 třísky do hloubky Q473 (konstantní průřez, Q468 = 1 konstantní hloubka).
    const dir = q('Q471', 0) === 1 ? -1 : 1, r = q('Q491', 0) / 2, p = q('Q472', 0), h = Math.abs(q('Q473', 0));
    const z1 = q('Q492', 0), z2 = q('Q494', 0), zd = Math.sign(z2 - z1) || -1, zs = z1 - zd * sc;
    if (!(p > 0) || !(h > 0)) return { lines: [], warn: `Cyklus ${num}: chybí stoupání Q472 nebo hloubka Q473 – vynecháno.` };
    const n = q('Q475', 0) > 0 ? Math.round(q('Q475', 0)) : Math.max(1, Math.ceil(h / ap));
    const air = Math.max(0, Math.round(q('Q476', 0)));
    const constDepth = q('Q468', 0) === 1;
    for (let k = 1; k <= n + air; k++) {
      const d = k > n ? h : constDepth ? h * k / n : h * Math.sqrt(k / n);
      g0(r + dir * sc, zs); g0(r - dir * d, null);
      out.push(`G33 ${Z(z2)} K${fmt(p)}`);
      g0(r + dir * sc, null); g0(null, zs);
    }
    back();
    return { lines: out, warn: num === 832 ? 'Cyklus 832: kužel a výběh závitu simulace vynechá.' : undefined };
  }

  if (num === 880) {
    // Odvalovací frézování ozubení: v rovině XZ jen záběry frézy do hloubky zubu,
    // každý průchod podél Z od Q551 do Q552. Rotace obrobku a frézy se nekreslí.
    const m = Math.abs(q('Q540', 0)), zn = Math.abs(q('Q541', 0));
    if (!(m > 0)) return { lines: [], warn: 'Cyklus 880: chybí modul Q540 – vynecháno.' };
    const beta = q('Q544', 0) * Math.PI / 180;
    const ra = q('Q542', 0) > 0 ? q('Q542', 0) / 2 : (zn > 0 ? m * zn / Math.cos(beta) / 2 + m : null);
    if (ra == null) return { lines: [], warn: 'Cyklus 880: chybí průměr Q542 i počet zubů Q541 – vynecháno.' };
    const rf = Math.max(0, ra - 2 * m - Math.abs(q('Q543', 0.25 * m)));
    const sgn = q('Q550', 0) === 1 ? -1 : 1, rs = ra + sc;
    const z1 = q('Q551', 0), z2 = q('Q552', 0);
    const levels = [];
    if (rough) for (let r = ra; r - (rf + ox) > 1e-6;) { r = Math.max(rf + ox, r - ap); levels.push([r, f]); }
    if (finish) levels.push([rf, ff]);
    for (const [r, fr] of levels) {
      g0(sgn * rs, z1); g0(sgn * r, null); g1(null, z2, fr); g0(sgn * rs, null);
    }
    back();
    return { lines: out, warn: 'Cyklus 880: odvalovací frézování – simulace kreslí jen záběry frézy do hloubky zubu v rovině XZ (bez rotace obrobku a tvaru zubu).' };
  }
  return null;
}
