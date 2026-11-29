// ╔══════════════════════════════════════════════════════════════╗
// ║  Volba „Nepřejíždět mezi hrby" — kde působí (UI a ✂ Po úsecích)  ║
// ╚══════════════════════════════════════════════════════════════╝
// Na druh operace se kód drah neptá (tests/cam-insert-isolation.test.js) —
// v cam/ to dělá jen rozcestník calculatePipeline.js (stejná podmínka u
// `stockValleys`). Pořadí kroků staví cam/ops/sections/humpFirst.js.

/** Podélné hrubování na soustruhu — jen tam volba působí. */
export function humpFirstApplies(prms) {
  if (!prms || prms.xzSwapped || prms.machineStructure === 'carousel') return false;
  return (prms.roughingStrategy || 'longitudinal') === 'longitudinal';
}

/** Je volba zapnutá a působí? */
export const humpFirstOn = (prms) => !!prms && prms.humpFirst === true && humpFirstApplies(prms);

/**
 * „🔄 Dráhy" se zapnutou volbou jede jako „✂ Po úsecích" (uživatel 29. 11.
 * 2026: „Dráhy jako Po úsecích"), když díl má údolí polotovaru, které úseky
 * opravdu rozdělí (krok „pod dnem údolí" s `depthCap`, ops/sections/humpFirst.js).
 * Bez údolí zůstane jeden program. Části z „➕ Operace" ani jedna část programu
 * z úseků (náhled části, ne celého programu) se nepřepisují.
 * @param {object} prms  S.params
 * @param {any[]|undefined} steps  kroky sectionSteps(calc).steps
 * @param {{hasParts: boolean, fromSections: boolean, allView: boolean}} o
 */
export function refreshBySections(prms, steps, { hasParts, fromSections, allView }) {
  if (!humpFirstOn(prms) || (hasParts && !(fromSections && allView))) return false;
  return Array.isArray(steps) && steps.some((s) => s && Number.isFinite(s.depthCap));
}
