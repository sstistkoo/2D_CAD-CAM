// ╔══════════════════════════════════════════════════════════════╗
// ║  PRŮCHOD NOŽŮ NA KARUSELU: úsek soustruhu → karusel „po X"     ║
// ╚══════════════════════════════════════════════════════════════╝
// Karusel hrubuje „↔ Čelně (po X)" v prohozených osách (cam/xzSwap.js):
// reálný díl se prohodí X ↔ Z, spočítá se podélným hrubováním soustruhu
// a výsledek se vrátí zpátky. Úsek soustruhu se tu proto převede OPAČNĚ —
// prohozením os na díl karuselu, jehož prohozený svět je zase ten úsek
// (posunutý v Z, aby poloměry karuselu nebyly záporné). Měří se tak celá
// karuselová cesta: prohození vstupu, mezí, emise G2/G3 i kontrola pravidel
// v prohozených osách.
//
// Co karusel neumí, se nepřenese (rozdíl proti soustruhu je záměrný):
//  - čelisti a koník soustruhu (osa Z) — na karuselu jsou to výšky;
//  - `depthCap` (X max jako strop kroku z „✂ Po úsecích") — na karuselu
//    plán úseků chybí a X max je stěna podle pravidla 12: takový úsek se
//    nepřevádí (odlitek, úsek 5: dráhy by nevznikly vůbec);
//  - mezní čáry (`guideLines`) a plán úseků (`opParts`) zahodí už swapState.
import { pathToFileURL } from 'url';
import { join } from 'path';

const BIG = 1e4;

/** Převodník; `root` = kořen repozitáře. */
export async function carouselConverter(root) {
  const { resolvePointsToAbsolute } = await import(pathToFileURL(join(root, 'js/calculators/cam/contourBuild.js')).href);
  // Body soustruhu → body karuselu: x = Z + posun (poloměr), z = X (výška).
  // Pořadí se obrací (jako swapPointsIn), typ pohybu a rádius patří k úseku DO bodu.
  const swapPts = (pts, shift) => {
    if (!Array.isArray(pts) || pts.length === 0) return [];
    const abs = resolvePointsToAbsolute(pts);
    const n = abs.length, out = [];
    for (let j = 0; j < n; j++) {
      const src = abs[n - 1 - j];
      const mv = j === 0 ? abs[0] : abs[n - j];
      const { xAbs, zAbs, rVal, ...rest } = src;
      out.push({ ...rest, type: mv.type, r: mv.r ?? 0, x: zAbs + shift, z: xAbs, mode: 'ABS' });
    }
    return out;
  };
  /**
   * @param {object} q úsek soustruhu (partProg), poloměrový režim
   * @returns {object|null} díl karuselu; null = převod nejde (průměrový režim, `depthCap`)
   */
  return function toCarousel(q) {
    const p = q.params || {};
    if (p.mode === 'DIAMON') return null;
    if (q.xLimits && q.xLimits.depthCap) return null;   // strop kroku karusel nezná (viz hlavička)
    let zMin = Infinity;
    for (const pts of [q.contourPoints, q.stockPoints]) {
      if (!Array.isArray(pts)) continue;
      for (const a of resolvePointsToAbsolute(pts)) if (Number.isFinite(a.zAbs)) zMin = Math.min(zMin, a.zAbs);
    }
    const shift = Number.isFinite(zMin) && zMin < 10 ? Math.ceil(10 - zMin) : 0;
    const zl = q.zLimits || {}, xl = q.xLimits || {};
    // Rozsah Z soustruhu → pás poloměrů karuselu.
    const zOn = zl.rangeActive && Number.isFinite(zl.rangeStart) && Number.isFinite(zl.rangeEnd);
    const xLimits = zOn ? {
      rangeXMin: Math.min(zl.rangeStart, zl.rangeEnd) + shift, rangeXMax: Math.max(zl.rangeStart, zl.rangeEnd) + shift,
      minActive: true, maxActive: true, active: true,
    } : { rangeXMin: null, rangeXMax: null, active: false };
    // X min / X max soustruhu → rozsah výšky karuselu (dno / strop).
    const xMinOn = xl.active !== false && xl.minActive && Number.isFinite(xl.rangeXMin);
    const xMaxOn = xl.active !== false && xl.maxActive && Number.isFinite(xl.rangeXMax);
    const zLimits = {
      ...zl, chuckActive: false, tailActive: false,
      rangeActive: xMinOn || xMaxOn,
      rangeStart: xMaxOn ? xl.rangeXMax : BIG, rangeEnd: xMinOn ? xl.rangeXMin : -BIG,
      ...(xl.afterPrev ? { afterPrev: true } : {}),
    };
    if (!zLimits.rangeActive) { zLimits.rangeStart = null; zLimits.rangeEnd = null; }
    delete zLimits.valleyFloor; delete zLimits.valleyStart;
    const STRAT = { longitudinal: 'face', face: 'longitudinal', zigzag: 'zigzag', copy: 'copy' };
    return {
      ...q,
      params: {
        ...p, machineStructure: 'carousel', carouselAlongX: true, mode: 'RADIUS', stockMode: 'casting',
        roughingStrategy: STRAT[p.roughingStrategy] || 'face',
        allowanceX: p.allowanceZ, allowanceZ: p.allowanceX,
        safeX: p.safeZ, safeZ: p.safeX,
      },
      contourPoints: swapPts(q.contourPoints, shift),
      stockPoints: swapPts(q.stockPoints, shift),
      borePoints: [], guideLines: [], opParts: [], activePart: undefined,
      flipX: q.flipZ, flipZ: q.flipX,
      zLimits, xLimits,
      manualGCode: '',
    };
  };
}

/**
 * SKUTEČNÝ G-KÓD KARUSELU = PROHOZENÝ VÝPOČET. Kontrola pravidel měří
 * karusel v prohozených osách (výpočet `calc._xz`), reálný program ale
 * vzniká prohozením slov X ↔ Z a G2 ↔ G3 (swapGCodeText). Tady se ověří,
 * že dráha z reálného programu je po prohození os bod po bodu táž: koncové
 * body, smysl oblouků i jejich středy. Měřeno 12. 12. 2026: 99 variant
 * odlitku, 5751 bodů a 934 oblouků beze shody 0.
 * @returns {Promise<Array<{file:string, msg:string}>>} neshody (prázdné = v pořádku)
 */
export async function swapConsistency(root, files) {
  const { readFileSync } = await import('fs');
  const { runCamProg } = await import(pathToFileURL(join(root, 'tests/helpers/camHeadless.mjs')).href);
  const out = [];
  const TOL = 1e-3;
  for (const f of files) {
    const r = await runCamProg(JSON.parse(readFileSync(f, 'utf8')));
    const real = r.calcSim && r.calcSim.simPath, xz = r.calcSim && r.calcSim._xz && r.calcSim._xz.calc.simPath;
    if (!Array.isArray(real) || !Array.isArray(xz)) { out.push({ file: f, msg: 'chybí prohozený výpočet (calc._xz)' }); continue; }
    if (real.length !== xz.length) { out.push({ file: f, msg: `počet pohybů ${real.length} ≠ ${xz.length}` }); continue; }
    for (let i = 0; i < real.length; i++) {
      const a = real[i], b = xz[i];
      if (Math.hypot(a.x - b.z, a.z - b.x) > TOL) { out.push({ file: f, msg: `pohyb ${i}: X${a.x.toFixed(3)} Z${a.z.toFixed(3)} ≠ prohozené X${b.z.toFixed(3)} Z${b.x.toFixed(3)}` }); break; }
      if (a.type === 'G2' || a.type === 'G3') {
        const flip = b.type === (a.type === 'G2' ? 'G3' : 'G2');
        const ca = a.arcParams, cb = b.arcParams;
        const cOk = !ca || !cb || (Math.abs(ca.cx - cb.cz) < TOL && Math.abs(ca.cz - cb.cx) < TOL);
        if (!flip || !cOk) { out.push({ file: f, msg: `pohyb ${i}: oblouk ${a.type} ≠ prohozený ${b.type}${cOk ? '' : ' (střed)'}` }); break; }
      }
    }
  }
  return out;
}
