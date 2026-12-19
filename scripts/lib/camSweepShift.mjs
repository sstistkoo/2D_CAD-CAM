// ╔══════════════════════════════════════════════════════════════╗
// ║  POSUN DÍLU V Z: program nesmí záviset na absolutní poloze    ║
// ╚══════════════════════════════════════════════════════════════╝
// Týž úsek posunutý v Z o `d` musí dát týž program posunutý o `d`. Každý
// rozdíl je místo, kde výsledek závisí na absolutní poloze dílu: mřížka kotvená
// jinde než na dílu, tolerance na hraně, zaokrouhlení booleovských operací
// (Clipper2, 1e-4) v absolutních souřadnicích. Takové chyby odhalil průchod nožů
// na karuselu zrcadlem (18. 12. 2026: u2-VJ, u7, u9-CB, čelně u1-SB, u8-nR5) —
// zrcadlo na karuselu díl posune, protože oba převody posouvají poloměr jinak.
// Na soustruhu se tytéž chyby vyvolají prostým posunem, rychleji a bez karuselu.
//
// Posouvá se všechno, co je geometrie dílu v Z: kontura, polotovar, ruční
// mezní čáry, meze Z (čelisti, koník, rozsah 📐) a čelo polotovaru
// (stockFace = pravý konec, stockLength = −levý konec). Bezpečná poloha
// (safeZ) je místo na stroji, neposouvá se.
import { pathToFileURL } from 'url';
import { join } from 'path';

/** Převodník; `root` = kořen repozitáře. */
export async function shiftConverter(root) {
  const { resolvePointsToAbsolute } = await import(pathToFileURL(join(root, 'js/calculators/cam/contourBuild.js')).href);
  /**
   * @param {object} q úsek soustruhu (partProg)
   * @param {number} d posun v Z [mm]
   * @returns {object} týž úsek posunutý o d
   */
  return function toShifted(q, d) {
    const p = q.params || {};
    const pts = (a) => (Array.isArray(a) && a.length
      ? resolvePointsToAbsolute(a).map(({ xAbs, zAbs, rVal, ...r }) => ({ ...r, x: xAbs, z: zAbs + d, mode: 'ABS' }))
      : a);
    const num = (v) => (Number.isFinite(+v) && v !== null && v !== '' ? +v + d : v);
    const line = (l) => (l ? { p1: { ...l.p1, z: l.p1.z + d }, p2: { ...l.p2, z: l.p2.z + d } } : l);
    const zl = { ...(q.zLimits || {}) };
    for (const k of ['chuck', 'tail', 'rangeStart', 'rangeEnd']) zl[k] = num(zl[k]);
    return {
      ...q,
      params: { ...p, stockFace: +p.stockFace + d, stockLength: +p.stockLength - d },
      contourPoints: pts(q.contourPoints),
      stockPoints: pts(q.stockPoints),
      guideLines: (q.guideLines || []).map(g => ({
        ...g, z1: num(g.z1), z2: num(g.z2),
        via: Array.isArray(g.via) ? g.via.map(v => ({ ...v, z: v.z + d })) : g.via,
        ...(g.offRough ? { offRough: line(g.offRough) } : {}),
        ...(g.offFinish ? { offFinish: line(g.offFinish) } : {}),
      })),
      zLimits: zl,
      manualGCode: '',
    };
  };
}

/**
 * TÝŽ PROGRAM PO POSUNU. Dráhy (simPath ze skutečného G-kódu) se porovnají bod
 * po bodu: X stejné, Z o `d` dál, týž typ pohybu, střed oblouku posunutý.
 * Tolerance jako u zrcadla (camSweepMirror.mjs): řez 0,0015 mm (tisíciny
 * G-kódu), rychloposuv 0,06 mm (nájezd hledá místo po 0,05 mm).
 * Střed oblouku si parser dopočítá z koncových bodů zaokrouhlených na tisíciny
 * a z CR — u krátkého oblouku velkého poloměru (tětiva 0,4 mm, R 15,2) to
 * posune střed o 0,004 mm, když posun dílu nemá tři desetinná místa (0,0371).
 * Tolerance středu proto roste s poměrem 2R / tětiva; záměna krátkého a dlouhého
 * oblouku (střed o ~2R jinde) i jiný poloměr se odhalí dál.
 * @param {object} a úsek (partProg s nožem), @param {object} b týž posunutý o d
 * @returns {Promise<string|null>} první rozdíl, null = shodné
 */
export async function shiftConsistency(root, a, b, d) {
  const { runCamProg } = await import(pathToFileURL(join(root, 'tests/helpers/camHeadless.mjs')).href);
  const TOL = 1.5e-3, TOL_G0 = 0.06;
  const safeZ = Number.isFinite(+(a.params || {}).safeZ) ? +a.params.safeZ : 500;
  const path = async (q) => {
    const r = await runCamProg(q);
    return r.calcSim && Array.isArray(r.calcSim.simPath) ? r.calcSim.simPath : null;
  };
  const pa = await path(a), pb = await path(b);
  if (!pa || !pb) return 'chybí dráha (simPath)';
  if (pa.length < 3) return 'prázdný program';
  const sameZ = (p, q, t) => Math.abs(q.z - p.z - d) <= t || (Math.abs(p.z - safeZ) <= t && Math.abs(q.z - safeZ) <= t);
  const n = Math.min(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const p = pa[i], q = pb[i];
    const t = p.type === 'G0' && q.type === 'G0' ? TOL_G0 : TOL;
    if (Math.abs(p.x - q.x) > t || !sameZ(p, q, t)) {
      return `pohyb ${i}: X${p.x.toFixed(3)} Z${p.z.toFixed(3)} ≠ po posunu X${q.x.toFixed(3)} Z${(q.z - d).toFixed(3)}`;
    }
    if (p.type !== q.type) return `pohyb ${i}: ${p.type} ≠ po posunu ${q.type}`;
    const tc = p.arcParams && i > 0 ? TOL * Math.max(1, 2 * p.arcParams.r / Math.max(1e-6, Math.hypot(p.x - pa[i - 1].x, p.z - pa[i - 1].z))) : TOL;
    if (p.arcParams && q.arcParams && (Math.abs(p.arcParams.r - q.arcParams.r) > TOL
      || Math.abs(p.arcParams.cx - q.arcParams.cx) > tc || Math.abs(q.arcParams.cz - p.arcParams.cz - d) > tc)) {
      return `pohyb ${i}: střed oblouku X${p.arcParams.cx.toFixed(3)} Z${p.arcParams.cz.toFixed(3)} ≠ po posunu`;
    }
  }
  return pa.length === pb.length ? null : `počet pohybů ${pa.length} ≠ ${pb.length} (shodných prvních ${n})`;
}
