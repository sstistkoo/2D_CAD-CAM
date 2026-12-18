// ╔══════════════════════════════════════════════════════════════╗
// ║  PRŮCHOD NOŽŮ ZRCADLEM: úsek z druhé strany (zprava ↔ zleva)   ║
// ╚══════════════════════════════════════════════════════════════╝
// Hrubování zleva je TÝŽ výpočet v Z-zrcadle (cam/zMirror.js): pipeline
// vstup překlopí z → −z, spočítá ho jako obyčejné hrubování zprava a výsledek
// překlopí zpátky. Úsek soustruhu se tu proto překlopí v Z a strana se
// prohodí — díl zleva se tak počítá cestou zprava a naopak. Obě varianty
// musí dát ZRCADLOVĚ TÝŽ program (bod po bodu, G2 ↔ G3); každý rozdíl je
// místo, kde jedna strana něco zrcadlí jinak než druhá (zapomenuté pole,
// záplata jen pro jednu stranu).
//
// Překlápí se tytéž věci a týmiž funkcemi jako ve vstupu pipeline
// (calculatePipeline.js: mirrorParamsZ, mirrorZLimits, mirrorPointChain),
// navíc ruční mezní čáry (mirrorGuides). Meze X se nemění.
// Z-souřadnice jiných operací v parametrech (závit threadZ…, vrtání drillZ…,
// vyvrtávání boreZStart, upichnutí partOffZ) se NEpřeklápějí — průchod měří
// podélné hrubování a pipeline je při zrcadlení taky nepřeklápí.
import { pathToFileURL } from 'url';
import { join } from 'path';

/** Převodník; `root` = kořen repozitáře. */
export async function mirrorConverter(root) {
  const zm = await import(pathToFileURL(join(root, 'js/calculators/cam/zMirror.js')).href);
  const { resolvePointsToAbsolute } = await import(pathToFileURL(join(root, 'js/calculators/cam/contourBuild.js')).href);
  const pts = (p) => (Array.isArray(p) && p.length ? zm.mirrorPointChain(resolvePointsToAbsolute(p)) : p);
  /**
   * @param {object} q úsek soustruhu (partProg)
   * @returns {object} týž úsek z druhé strany
   */
  return function toMirror(q) {
    const p = q.params || {};
    return {
      ...q,
      params: {
        ...p, roughingSide: (p.roughingSide || 'right') === 'left' ? 'right' : 'left',
        stockFace: p.stockLength, stockLength: p.stockFace,
      },
      contourPoints: pts(q.contourPoints),
      stockPoints: pts(q.stockPoints),
      guideLines: zm.mirrorGuides(q.guideLines || []),
      zLimits: zm.mirrorZLimits(q.zLimits || {}),
      manualGCode: '',
    };
  };
}

/**
 * ZRCADLOVĚ TÝŽ PROGRAM. Dráha (simPath ze skutečného G-kódu) úseku a jeho
 * zrcadla se porovná bod po bodu: X stejné, Z opačné, oblouk G2 ↔ G3 se
 * středem v −Z. Hlásí se první rozdíl na dvojici.
 *
 * Tolerance: řezné pohyby 0,0015 mm (G-kód má tisíciny; mezivýsledek, který
 * v zrcadle vznikne jinými operacemi, se zaokrouhlí na sousední tisícinu).
 * Rychloposuvy 0,06 mm: emise běží v reálném světě a nájezd hledá místo
 * po krocích 0,05 mm (`noseFrontClear`, roughEmit.js) — kde spodek nosu leží
 * přesně na polotovaru, rozhodne o kroku zaokrouhlení (12. 12. 2026: 110
 * variant odlitku, 5 rychloposuvů o 0,001–0,05 mm, řez nikde).
 * Karusel (`swapped`): porovná se prohozený výpočet (calc._xz, svět soustruhu),
 * kde zrcadlo platí v Z kolem konstanty: oba převody na karusel posouvají
 * poloměr jinak (camSweepCarousel.mjs), takže Z_a + Z_b = posun_a + posun_b.
 * Konstanta se vezme z prvního ŘEZNÉHO pohybu (rychloposuvy mají toleranci 0,06). Bezpečná poloha
 * je tam poloměr karuselu = `safeX`. Že reálný G-kód = prohozený výpočet,
 * hlídá zvlášť swapConsistency.
 * @param {Array<[string, string]>} pairs [originál, zrcadlo] (.camprog)
 * @param {{swapped?: boolean}} [opts]
 * @returns {Promise<Array<{file:string, msg:string}>>} neshody (prázdné = v pořádku)
 */
export async function mirrorConsistency(root, pairs, opts = {}) {
  const sw = !!opts.swapped;
  const { readFileSync } = await import('fs');
  const { runCamProg } = await import(pathToFileURL(join(root, 'tests/helpers/camHeadless.mjs')).href);
  const out = [];
  const TOL = 1.5e-3, TOL_G0 = 0.06;
  let safeZ = 500;
  const path = async (f) => {
    const q = JSON.parse(readFileSync(f, 'utf8'));
    const sk = sw ? 'safeX' : 'safeZ';
    if (q.params && Number.isFinite(+q.params[sk])) safeZ = +q.params[sk];
    const r = await runCamProg(q);
    const c = sw ? r.calcSim && r.calcSim._xz && r.calcSim._xz.calc : r.calcSim;
    return c && Array.isArray(c.simPath) ? c.simPath : null;
  };
  // Bezpečná poloha (X500 Z500, camDefaults.js) je místo na stroji, ne geometrie
  // dílu: v programu zleva je táž, nezrcadlí se.
  let zSum = 0;
  const sameZ = (p, q, t) => Math.abs(p.z + q.z - zSum) <= t || (Math.abs(p.z - safeZ) <= t && Math.abs(q.z - safeZ) <= t);
  for (const [fa, fb] of pairs) {
    const a = await path(fa), b = await path(fb);
    if (!a || !b) { out.push({ file: fb, msg: 'chybí dráha (simPath)' }); continue; }
    const n = Math.min(a.length, b.length);
    if (sw) {
      const isSafe = (m) => Math.abs(m.z - safeZ) <= TOL_G0;
      const k = a.findIndex((m, i) => i < n && m.type !== 'G0' && b[i].type !== 'G0' && !isSafe(m) && !isSafe(b[i]));
      zSum = k >= 0 ? a[k].z + b[k].z : 0;
    }
    let bad = null;
    for (let i = 0; i < n && !bad; i++) {
      const p = a[i], q = b[i];
      const t = p.type === 'G0' && q.type === 'G0' ? TOL_G0 : TOL;
      if (Math.abs(p.x - q.x) > t || !sameZ(p, q, t)) {
        bad = `pohyb ${i}: X${p.x.toFixed(3)} Z${p.z.toFixed(3)} ≠ zrcadlo X${q.x.toFixed(3)} Z${(zSum - q.z).toFixed(3)}`;
      } else if (p.type !== q.type && !((p.type === 'G2' && q.type === 'G3') || (p.type === 'G3' && q.type === 'G2'))) {
        bad = `pohyb ${i}: ${p.type} ≠ zrcadlo ${q.type}`;
      } else if ((p.type === 'G2' || p.type === 'G3') && p.type === q.type) {
        bad = `pohyb ${i}: oblouk ${p.type} se v zrcadle neobrátil`;
      } else if (p.arcParams && q.arcParams && (Math.abs(p.arcParams.cx - q.arcParams.cx) > TOL || Math.abs(p.arcParams.cz + q.arcParams.cz - zSum) > TOL)) {
        bad = `pohyb ${i}: střed oblouku X${p.arcParams.cx.toFixed(3)} Z${p.arcParams.cz.toFixed(3)} ≠ zrcadlo`;
      }
    }
    if (!bad && a.length !== b.length) bad = `počet pohybů ${a.length} ≠ ${b.length} (shodných prvních ${n})`;
    if (bad) out.push({ file: fb, msg: bad });
  }
  return out;
}
