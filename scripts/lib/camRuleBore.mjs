// VYVRTÁVÁNÍ v kontrole pravidel (scripts/cam_rules_check.mjs).
// Díra se počítá v ZRCADLE (pravidlo 13: vnitřní = zrcadlo vnějšího v X,
// ops/bore.js) — všechna pravidla platí tam, „k ose" = ven z materiálu díry.
// Ve skutečném světě kontrola měřila díru jako vnější díl a hlásila
// nesmysly (kopírovací v díře: 40 porušení, v zrcadle 0 — 7. 12. 2026).
// Měří se tedy zrcadlový svět: jeho program je přesně to, z čeho emise
// vyvrtávání vyřízne tělo a překlopí ho zpátky (emitBore). Mimo měření
// zůstává: dopočet po překlopení (rozdělení prvního nájezdu, rychloposuvy
// na bezpečný poloměr díry, kontrola tyče proti protější stěně — tu dělá
// emitBore sám) a předvrtání vrtákem.
//
// ČELNÍ DOBRÁNÍ DNA (ops/boreFloor.js, předvrtání se špičkou) je vlastní fáze
// s vlastním zrcadlovým světem (čelně) — kontrola ji měří jako samostatnou
// položku `soubor.camprog#dno` (--fixtures ji přidá u děr, kde se dno dobírá).
import { pathToFileURL } from 'url';
import { join } from 'path';

/**
 * @param root kořen repa
 * @param prog načtený .camprog
 * @param phase null = vyvrtávání, 'dno' = čelní dobrání dna
 * @returns {Promise<null | {fail:string} | {prog:object, label:string}>}
 *   null = není vyvrtávání; fail = díra / dno se nevydá (důvod)
 */
export async function boreMirrorProg(root, prog, phase = null) {
  const p = prog && prog.params;
  if (!p || !p.boreActive) return phase ? { fail: 'není vyvrtávání' } : null;
  if (phase === 'dno') return floorProg(root, prog);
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

const stateOf = (prog) => ({ ...prog, zLimits: prog.zLimits || {}, xLimits: prog.xLimits || {} });
const progOf = (S, prog) => ({ __camprog: 1, params: S.params, contourPoints: S.contourPoints, stockPoints: S.stockPoints,
  zLimits: S.zLimits, xLimits: S.xLimits, guideLines: [], flipX: prog.flipX, flipZ: prog.flipZ });

async function floorProg(root, prog) {
  const { boreFloorState } = await import(pathToFileURL(join(root, 'js/calculators/cam/ops/boreFloor.js')).href);
  const { g, S3, reason } = boreFloorState(stateOf(prog));
  if (!S3) return { fail: reason || 'dno díry se nedobírá' };
  return { prog: progOf(S3, prog), label: `čelní dobrání dna díry ⌀${g.D} × ${g.L}${g.s < 0 ? ' zleva' : ''} — měřeno v zrcadle díry, N… = program fáze dna` };
}

/** Dobírá se u dílu dno díry čelně? (--fixtures přidá položku `#dno`) */
export async function hasBoreFloor(root, prog) {
  if (!prog || !prog.params || !prog.params.boreActive) return false;
  const { boreFloorState } = await import(pathToFileURL(join(root, 'js/calculators/cam/ops/boreFloor.js')).href);
  return !!boreFloorState(stateOf(prog)).S3;
}
