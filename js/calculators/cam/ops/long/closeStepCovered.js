// ╔══════════════════════════════════════════════════════════════╗
// ║  Uzavírací krok řetězu, jehož okno projedou běžné vrstvy       ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Uzavírací krok řetězu ramp (`finalPass`, roughLong.js) se hledá půlením mezi
// kotvou a další hloubkou, takže leží MIMO mřížku vrstev. Projede-li celé jeho
// okno hlubší běžná vrstva (nejvýš o Hloubku pod ním) a nad ní vrstva nejvýš
// o Hloubku výš, vezmou materiál samy po ap — krok by jel tence a hlubší vrstva
// pak znovu (ap 2 + přídavek 1, zleva úsek 6 DJ/TG: krok X15,993 mezi 17,455
// a 15,455, tenká vrstva 1,46 mm).

const TOL = 0.05;

const spans = (q, zLo, zHi, dz) => q && q.type === 'long' && Number.isFinite(q.x)
  && Number.isFinite(q.zStart) && Number.isFinite(q.zEnd)
  && Math.min(q.zStart, q.zEnd) <= zLo + TOL + dz && Math.max(q.zStart, q.zEnd) >= zHi - TOL - dz;

/**
 * Projedou okno kroku X `x` v Z `zA…zB` běžné vrstvy pod ním a nad ním po ap?
 * @param {Array} passes průchody úseku
 * @param {number} x hloubka kroku
 * @param {number} zA začátek okna (Z kotvy rampy — i pás pod rampou)
 * @param {number} zB konec okna
 * @param {number} step Hloubka (ap)
 * @param {number} [dz] krok skenu
 */
export function closeStepWindowLayered(passes, x, zA, zB, step, dz = 0) {
  if (!Array.isArray(passes) || !(step > 0) || !Number.isFinite(zA) || !Number.isFinite(zB)) return false;
  const zLo = Math.min(zA, zB), zHi = Math.max(zA, zB);
  const lay = passes.filter(q => spans(q, zLo, zHi, dz) && !q.rampCompletion && !q.slopeTail);
  return lay.some(q => q.x < x - 0.02 && q.x >= x - step - TOL
    && lay.some(r => r.x > x + 0.02 && r.x - q.x <= step + TOL));
}
