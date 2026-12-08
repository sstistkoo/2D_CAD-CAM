// VYVRTÁVÁNÍ v kontrole pravidel (scripts/cam_rules_check.mjs).
// Díra se počítá v ZRCADLE (pravidlo 13: vnitřní = zrcadlo vnějšího v X,
// ops/bore.js) — všechna pravidla platí tam, „k ose" = ven z materiálu díry.
// Ve skutečném světě kontrola měřila díru jako vnější díl a hlásila
// nesmysly (kopírovací v díře: 40 porušení, v zrcadle 0 — 7. 12. 2026).
// Měří se tedy zrcadlový svět: jeho program je přesně to, z čeho emise
// vyvrtávání vyřízne tělo a překlopí ho zpátky (emitBore). Mimo měření
// zůstává: dopočet po překlopení (rozdělení prvního nájezdu, rychloposuvy
// na bezpečný poloměr díry, kontrola tyče proti protější stěně — tu dělá
// emitBore sám), předvrtání vrtákem a čelní dobrání dna.
import { pathToFileURL } from 'url';
import { join } from 'path';

/**
 * @param root kořen repa
 * @param prog načtený .camprog
 * @returns {Promise<null | {fail:string} | {prog:object, label:string}>}
 *   null = není vyvrtávání; fail = díra se nevydá (důvod z boreGeom)
 */
export async function boreMirrorProg(root, prog) {
  const p = prog && prog.params;
  if (!p || !p.boreActive) return null;
  const { boreMirrorState } = await import(pathToFileURL(join(root, 'js/calculators/cam/ops/bore.js')).href);
  const S = { ...prog, zLimits: prog.zLimits || {}, xLimits: prog.xLimits || {} };
  const { g, S2 } = boreMirrorState(S);
  if (!S2) return { fail: g.reason || 'díra se nevydá' };
  const kind = g.finish ? 'jen dokončení' : g.cored ? 'kopírovací z předlité díry' : g.copy ? 'kopírovací z předvrtání' : 'podélně z předvrtání';
  return {
    prog: { __camprog: 1, params: S2.params, contourPoints: S2.contourPoints, stockPoints: S2.stockPoints,
      zLimits: S2.zLimits, xLimits: S2.xLimits, guideLines: [], flipX: prog.flipX, flipZ: prog.flipZ },
    label: `vyvrtávání ${kind} ⌀${g.D} × ${g.L}${g.s < 0 ? ' zleva' : ''} — měřeno v zrcadle díry (x′ = R_ref − r), N… = zrcadlový program`,
  };
}
