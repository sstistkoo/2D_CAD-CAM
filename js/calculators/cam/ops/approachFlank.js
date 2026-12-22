// ╔══════════════════════════════════════════════════════════════╗
// ║  SVISLÝ SJEZD VEDLE ČELA: BOK DESTIČKY NESMÍ ŘEZAT (pravidlo 6) ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Vrstva, která začíná u čela materiálu, sjíždí na hloubku svisle o Vůli Z + R
// před ním (`rapidStopZ`, roughEmit.js). Spodek nosu je tam ve vzduchu, ale
// boční hrana natočené destičky sahá před nos — čím hlubší sjezd, tím dál.
// Průchod nožů s ap 6 (odlitek, úsek 6 zleva, DNMG natočená o 62,5°): sjezd
// o 2,93 mm na Z193,231 ubral bokem z čela po vrstvě výš 0,63 mm² — kolmé
// zanoření, které plátek s úhlem zanoření 63° nesmí (s ap 4 je sjezd mělčí
// a hrana čela nedosáhne).
//
// Nájezd se proto odsune od čela (po 0,25 mm, nejvýš o MAX_SHIFT), dokud svislý
// sjezd celým obrysem nástroje ubere ze zbytku nejvýš toleranci doteku bokem
// (PLUNGE_TOL, táž jako kontrola P6). Odsunutá poloha nesmí stát ve stěně ani
// s držákem v materiálu (`ok`); jinak zůstane původní.

const STEP = 0.25;
const MAX_SHIFT = 6;
const PLUNGE_TOL = 0.5;   // mm² — dotek bokem bez řezu (cam_rules_check PLUNGE_MIN_CUT)

/**
 * @param {object} o
 * @param {number} o.zApproach   navržená Z sjezdu
 * @param {number} o.zDir        směr řezu v Z (+1 / −1); odsouvá se proti němu
 * @param {number} o.xFrom       X, odkud se sjíždí
 * @param {number} o.xTo         hloubka průchodu
 * @param {(pts:Array<{x:number,z:number}>) => number|null} o.cutArea  úběr tahu ze zbytku [mm²]
 * @param {(z:number) => boolean} o.ok   smí sjezd stát na z (stěna, držák, meze)
 * @param {(z:number) => number} o.clip  ořez na meze Z
 * @returns {number} Z sjezdu
 */
export function shiftApproachOffFlank({ zApproach, zDir, xFrom, xTo, cutArea, ok, clip }) {
  if (!(xFrom > xTo + 1e-6) || typeof cutArea !== 'function') return zApproach;
  const cuts = (z) => { const a = cutArea([{ x: xFrom, z }, { x: xTo, z }]); return a !== null && a > PLUNGE_TOL; };
  if (!cuts(zApproach)) return zApproach;
  for (let d = STEP; d <= MAX_SHIFT + 1e-9; d += STEP) {
    const z = clip(zApproach - zDir * d);
    if (Math.abs(z - (zApproach - zDir * d)) > 1e-6) break;   // narazil na mez Z
    if (!ok(z)) break;
    if (!cuts(z)) return z;
  }
  return zApproach;
}
