// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – CYCLE93 (zápich) a CYCLE97 (závit) Sinumerik        ║
// ║  pro simulaci programu ze stroje                             ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Volá sinumerikCycles.js s argumenty už dosazenými interpretem. Vrací řádky
// G-kódu (zapsané souřadnice, X jako v programu) od polohy nástroje před cyklem
// zpět do ní. Dráha je PŘIBLIŽNÁ (náhled), ne kopie řízení.
//
// CYCLE93(SPD, SPL, WIDG, DIAG, STA1, ANG1, ANG2, RCO1, RCO2, RCI1, RCI2, FAL1, FAL2, IDEP, DTB, VARI, _VRT)
//   SPD/SPL výchozí bod (SPD jako X), WIDG šířka, DIAG hloubka (poloměr), FAL1 přídavek
//   dna, FAL2 boků. Směr zápichu podle STA1 (0° = do válce v X, 90° = do čela v Z),
//   vnější/vnitřní podle polohy nástroje. VARI určuje jen stranu, na kterou se šířka
//   od SPL/SPD odměří: 1–4 ke kladné ose, 5–8 k záporné (tabulka VARI je v příručce jen
//   jako obrázek – NEOVĚŘENO na stroji). Šířku nože simulace nezná: zápichy vedle sebe
//   po nejvýš 2 mm. Úhly boků ANG1/ANG2 a sražení RCO/RCI se nekreslí.
// CYCLE97(PIT, MPIT, SPL, FPL, DM1, DM2, APP, ROP, TDEP, FAL, IANG, NSP, NRC, NID, VARI, NUMT, _VRT)
//   (příručka 840D Cycles PGZ 04.00, kap. 4.7): DM1/DM2 průměr, TDEP hloubka (poloměr),
//   APP náběh před SPL, ROP výběh za FPL, NRC hrubovacích a NID jalových průchodů,
//   VARI 1/3 vnější, 2/4 vnitřní; 1–2 konstantní přísuv, 3–4 konstantní průřez třísky.
//   Kužel nad 45° = čelní závit (nesimuluje se). Vícechodý závit (NUMT) se kreslí jednou.

const fmt = (v) => String(Number(v.toFixed(4)) + 0);
const ok = (v) => Number.isFinite(v);
/** Stoupání metrického závitu hrubého podle velikosti (MPIT 3…60). */
const MPIT = { 3: 0.5, 4: 0.7, 5: 0.8, 6: 1, 8: 1.25, 10: 1.5, 12: 1.75, 14: 2, 16: 2, 18: 2.5, 20: 2.5, 22: 2.5, 24: 3, 27: 3, 30: 3.5, 33: 3.5, 36: 4, 39: 4, 42: 4.5, 45: 4.5, 48: 5, 52: 5, 56: 5.5, 60: 5.5 };

/**
 * @typedef {{ x: number, z: number, xs: number, feed: number | null }} Ctx
 *   x, z = zapsaná poloha nástroje před cyklem, xs = poloměr / zapsané X
 */

/** @param {Ctx} ctx */
function writer(ctx) {
  const out = [];
  const X = (r) => `X${fmt(r / ctx.xs)}`, Z = (z) => `Z${fmt(z)}`;
  return {
    out,
    g0: (r, z) => out.push(['G0', r != null ? X(r) : '', z != null ? Z(z) : ''].filter(Boolean).join(' ')),
    g1: (r, z, f) => out.push(['G1', r != null ? X(r) : '', z != null ? Z(z) : '', f != null ? `F${fmt(f)}` : ''].filter(Boolean).join(' ')),
    g33: (r, z, k) => out.push(['G33', r != null ? X(r) : '', Z(z), `K${fmt(k)}`].filter(Boolean).join(' ')),
    back: () => { out.push(`G0 ${X(ctx.x * ctx.xs)}`, `G0 ${Z(ctx.z)}`); },
  };
}

/**
 * CYCLE93 – zápich.
 * @param {number[]} a @param {Ctx} ctx
 * @returns {{ lines: string[], warn?: string } | { lines: null, warn: string }}
 */
export function groove93(a, ctx) {
  const [SPD, SPL, WIDG, DIAG, STA1, ANG1, ANG2, RCO1, RCO2, RCI1, RCI2, FAL1, FAL2, , , VARI] = a;
  if (!ok(SPD) || !ok(SPL) || !(WIDG > 0) || !(DIAG > 0)) return { lines: null, warn: 'CYCLE93: chybí SPD, SPL, šířka WIDG nebo hloubka DIAG – vynecháno.' };
  const sta = ok(STA1) ? STA1 : 0;
  const radial = Math.abs(Math.sin(sta * Math.PI / 180)) < Math.SQRT1_2;   // zápich do válce (přísuv v X)
  const v = ok(VARI) ? Math.trunc(Math.abs(VARI)) % 10 : 0;
  const wdir = v >= 5 ? -1 : 1;
  const r0 = SPD * ctx.xs, z0 = SPL, R = ctx.x * ctx.xs;
  // Abstraktní osy: a = přísuv (do hloubky), b = šířka
  const A0 = radial ? r0 : z0, B0 = radial ? z0 : r0;
  const toolA = radial ? R : ctx.z;
  const out = toolA >= A0 ? 1 : -1;                  // nástroj na kladné straně → hloubka do záporné
  const mk = (aa, bb) => (radial ? [aa, bb] : [bb, aa]);
  const w = writer(ctx);
  const f = ctx.feed;
  const fal1 = ok(FAL1) ? Math.abs(FAL1) : 0, fal2 = ok(FAL2) ? Math.abs(FAL2) : 0;
  const aS = A0 + out * 1, aB = A0 - out * DIAG;
  const b1 = B0, b2 = B0 + wdir * WIDG;
  const lo = Math.min(b1, b2) + fal2, hi = Math.max(b1, b2) - fal2;
  const n = Math.max(1, Math.ceil((hi - lo) / 2 - 1e-9));
  for (let k = 0; k <= n; k++) {
    const b = hi > lo ? lo + (hi - lo) * k / n : (lo + hi) / 2;
    w.g0(...mk(aS, b)); w.g1(...mk(aB + out * fal1, b), k === 0 ? f : null); w.g0(...mk(aS, null));
    if (hi <= lo) break;
  }
  // Dokončení: bok 1, dno, bok 2
  w.g0(...mk(aS, b1)); w.g1(...mk(aB, b1)); w.g1(...mk(aB, b2)); w.g1(...mk(A0, b2)); w.g0(...mk(aS, null));
  w.back();
  const extra = [ANG1, ANG2, RCO1, RCO2, RCI1, RCI2].some((q) => ok(q) && q !== 0) ? ' Úhly boků a sražení/zaoblení se nekreslí.' : '';
  const tilt = Math.abs(sta % 90) > 1e-6 ? ' Šikmý obrys (STA1) se kreslí jako osový.' : '';
  return { lines: w.out, warn: `CYCLE93: zápich přibližně – šířka nože neznámá (zápichy po nejvýš 2 mm), strana šířky podle VARI neověřena.${extra}${tilt}` };
}

/**
 * CYCLE97 – řezání závitu.
 * @param {number[]} a @param {Ctx} ctx
 * @returns {{ lines: string[], warn?: string } | { lines: null, warn: string }}
 */
export function thread97(a, ctx) {
  const [PIT, MPIT_, SPL, FPL, DM1, DM2, APP, ROP, TDEP, FAL, , , NRC, NID, VARI, NUMT] = a;
  let pitch = ok(PIT) && PIT > 0 ? PIT : null;
  if (pitch == null && ok(MPIT_)) {
    const key = Object.keys(MPIT).map(Number).reduce((b, k) => (Math.abs(k - MPIT_) < Math.abs(b - MPIT_) ? k : b), 3);
    pitch = MPIT[key];
  }
  if (!(pitch > 0) || !ok(SPL) || !ok(FPL) || !ok(DM1) || !(TDEP > 0)) return { lines: null, warn: 'CYCLE97: chybí stoupání, SPL/FPL, průměr DM1 nebo hloubka TDEP – vynecháno.' };
  const v = ok(VARI) && VARI >= 1 && VARI <= 4 ? Math.trunc(VARI) : 1;
  const inner = v === 2 || v === 4, constSection = v >= 3;
  const r1 = DM1 * ctx.xs, r2 = (ok(DM2) ? DM2 : DM1) * ctx.xs;
  const len = FPL - SPL;
  if (Math.abs(len) < 1e-9 || Math.atan2(Math.abs(r2 - r1), Math.abs(len)) > Math.PI / 4 + 1e-9) {
    return { lines: null, warn: 'CYCLE97: čelní závit (kužel nad 45°) simulace nekreslí – vynecháno.' };
  }
  const dir = Math.sign(len), slope = (r2 - r1) / len;
  const rAt = (z) => r1 + slope * (z - SPL);
  const zs = SPL - dir * (ok(APP) ? Math.abs(APP) : 0), ze = FPL + dir * (ok(ROP) ? Math.abs(ROP) : 0);
  const s = inner ? 1 : -1;                          // směr do materiálu (vnější k ose)
  const h = Math.abs(TDEP), fal = ok(FAL) ? Math.min(Math.abs(FAL), h) : 0;
  const n = ok(NRC) && NRC >= 1 ? Math.trunc(NRC) : Math.max(1, Math.ceil((h - fal) / 0.25));
  const depths = [];
  for (let k = 1; k <= n; k++) depths.push((h - fal) * (constSection ? Math.sqrt(k / n) : k / n));
  if (fal > 0) depths.push(h);
  for (let k = 0; k < (ok(NID) ? Math.max(0, Math.trunc(NID)) : 0); k++) depths.push(h);
  const w = writer(ctx);
  const taper = Math.abs(r2 - r1) > 1e-9;
  for (const d of depths) {
    w.g0(rAt(zs) - s * 1, zs); w.g0(rAt(zs) + s * d, null);
    w.g33(taper ? rAt(ze) + s * d : null, ze, pitch);
    w.g0(rAt(ze) - s * 1, null); w.g0(null, zs);
  }
  w.back();
  return { lines: w.out, warn: ok(NUMT) && NUMT > 1 ? `CYCLE97: vícechodý závit (${NUMT} chody) se kreslí jako jeden.` : undefined };
}
