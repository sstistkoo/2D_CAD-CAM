// ╔══════════════════════════════════════════════════════════════╗
// ║  OPERACE: NAVRTÁNÍ a VYSTRUŽENÍ díry v ose (kolem vrtání)     ║
// ╚══════════════════════════════════════════════════════════════╝
// Uživatel 7. 12. 2026. Kroky VRTÁNÍ V OSE (ops/drill.js), pořadí v programu:
//   navrtávák → vrták → výstružník → závitník (ops/drillTap.js).
//
// NAVRTÁNÍ (`drillSpot`): navrtávák ze 🔧 Zásobníku (isSpotSlot), nejmenší
//   s ⌀ ≥ ⌀ sražení = ⌀ vrtáku + 2·sražení. Hloubka = ⌀sražení/2 / tan(σ/2)
//   od místa, kde vrták vjíždí do materiálu (g.zEntry — u neobrobeného
//   odlitku od něj). Jeden zátah, krátká prodleva. Navrtávák NAHRADÍ nástroj
//   v hlavičce programu (bez výměny navíc), po navrtání výměna na vrták.
// VYSTRUŽENÍ (`drillReam`): výstružník (holeTools.isReamerSlot) s ⌀ o 0,05–0,8
//   větším než vrták (nejbližší). Hloubka = válcová část díry (do špičky
//   vrtáku nesmí — tam je plný materiál). Posuv dolů i VÝJEZD POSUVEM (G85),
//   rychloposuv ven by stěnu poškrábal.
// Zápis rozepsaně (G0/G1/G4), jako vrtání — simulace ho přehraje.

import { magazineSpots } from '../live/liveTapTools.js';
import { spotDepth } from '../live/liveHoleExtras.js';
import { magazineReamers } from '../holeTools.js';
import { toolCallWord } from '../toolCall.js';
import { getInsert } from '../inserts/index.js';
import { isoDrillDiameters } from '../../isoDrills.js';

const f3 = (v) => (Math.abs(v) < 5e-4 ? 0 : v).toFixed(3);
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const cz = (v) => String(Math.round(v * 1000) / 1000).replace('.', ',');
const limsOf = (prms) => parseInt((prms.machineType || '').match(/LIMS=(\d+)/)?.[1]) || 2000;
const rpmFor = (prms, vc, D) => Math.max(10, Math.min(limsOf(prms), Math.round(vc * 1000 / (Math.PI * D))));
/** Doporučený přídavek na vystružení [mm na ⌀]. */
export const reamAllowance = (D) => (D <= 5 ? 0.2 : D <= 20 ? 0.3 : 0.5);
const SPOT_DWELL = 0.3;

/** Prodleva v dialektu (jako ops/drill.js). */
export function dwellLine(ctrl, sec) {
  if (ctrl === 'fanuc') return `G04 P${Math.round(sec * 1000)}`;
  if (ctrl === 'heidenhain') return `G04 F${sec}`;
  return `G4 F${sec}`;
}

/** Navrtání z geometrie vrtání `g` (drillGeom). */
export function axisSpotGeom(prms, g, magazine) {
  if (!prms.drillSpot) return { on: false, ok: false };
  if (!g || !g.ok) return { on: true, ok: false, reason: 'Navrtání: nejdřív musí jít vrtání.' };
  const chamfer = Math.max(0, num(prms.drillSpotChamfer) ?? 0.5);
  const spotD = Math.round((g.D + 2 * chamfer) * 1000) / 1000;
  const spots = magazineSpots(magazine).filter(x => x.D >= spotD - 0.01).sort((a, b) => a.D - b.D || a.slot - b.slot);
  const spot = spots[0] || null;
  if (!spot) {
    const catD = isoDrillDiameters('spot90').find(d => d >= spotD - 0.01) ?? null;
    return { on: true, ok: false, spotD, catD,
      reason: `Navrtání: v 🔧 Zásobníku chybí navrtávák ⌀ ≥ ${cz(spotD)} (⌀ vrtáku + 2 × sražení ${cz(chamfer)})${catD ? ' (➕ přidá ho z 📚 katalogu)' : ''}.` };
  }
  const depth = spotDepth(spotD, spot.angle);
  return { on: true, ok: true, spot, spotD, depth, zBottom: g.zEntry + g.dir * depth,
    rpm: rpmFor(prms, spot.vc, spot.D), feed: spot.f };
}

/** Vystružení z geometrie vrtání `g`. */
export function axisReamGeom(prms, g, magazine) {
  if (!prms.drillReam) return { on: false, ok: false, warn: [] };
  const warn = [];
  if (!g || !g.ok) return { on: true, ok: false, warn, reason: 'Vystružení: nejdřív musí jít vrtání.' };
  const fit = magazineReamers(magazine).filter(x => x.D - g.D > 0.05 - 1e-9 && x.D - g.D <= 0.8 + 1e-9)
    .sort((a, b) => a.D - b.D || a.slot - b.slot);
  const ream = fit[0] || null;
  if (!ream) {
    const catD = isoDrillDiameters('ream').find(d => d - g.D > 0.05 - 1e-9 && d - g.D <= 0.8 + 1e-9) ?? null;
    return { on: true, ok: false, warn, catD,
      reason: `Vystružení: v 🔧 Zásobníku chybí výstružník ⌀${cz(g.D + 0.1)}–${cz(g.D + 0.8)} (vrták ⌀${cz(g.D)} + přídavek)${catD ? ` (➕ přidá ⌀${cz(catD)} z 📚 katalogu)` : ''}.` };
  }
  const allow = Math.round((ream.D - g.D) * 1000) / 1000, rec = reamAllowance(ream.D);
  if (allow < 0.1 - 1e-9 || allow > rec + 0.15 + 1e-9) {
    warn.push(`Vystružení ⌀${cz(ream.D)}: přídavek ${cz(allow)} mm na ⌀ je ${allow < 0.1 ? 'malý (výstružník se smýká)' : 'velký (výstružník se přetíží)'} — doporučeno asi ${cz(rec)} mm (vrták ⌀${cz(ream.D - rec)}).`);
  }
  const tip = getInsert(prms).pointLengthZ || 0;
  const cyl = Math.abs(g.zBottom - g.zFace) - tip;
  const set = num(prms.drillReamDepth);
  const depth = set !== null && set > 0 ? set : cyl;
  if (!(depth > 0)) return { on: true, ok: false, warn, reason: 'Vystružení: díra nemá válcovou část.' };
  if (depth > cyl + 1e-6) warn.push(`Vystružení: hloubka ${cz(depth)} mm sahá pod válcovou část díry (${cz(cyl)} mm) — výstružník by řezal plný materiál ve špičce vrtáku.`);
  return { on: true, ok: true, warn, ream, depth, allow, zBottom: g.zFace + g.dir * depth,
    rpm: rpmFor(prms, ream.vc, ream.D), feed: ream.f };
}

/**
 * Navrtání na začátku programu: navrtávák místo nástroje hlavičky (řádek
 * `lines[toolLine]`), navrtání, výměna na vrták. `add(text, sim)`.
 */
export function emitAxisSpot({ prms, g, sg, add, note, drillTool }) {
  const ctrl = ['fanuc', 'heidenhain'].includes(prms.controlSystem) ? prms.controlSystem : 'sinumerik';
  add(`G97 S${sg.rpm} M3${note('', `Navrtání ⌀${cz(sg.spotD)} (σ ${sg.spot.angle}°)`)}`);
  add(`G0 Z${f3(g.zR)}${note('', 'R rovina před čelem')}`, true);
  add(`G0 X0${note('', 'Do osy')}`, true);
  add(`G1 Z${f3(sg.zBottom)} F${sg.feed}${note('', 'Navrtání')}`, true);
  add(`${dwellLine(ctrl, SPOT_DWELL)}${note('', 'Prodleva – čisté sražení')}`);
  add(`G0 Z${f3(g.zR)}`, true);
  add(`G0 X${prms.safeX}${note('', 'Bezpečná poloha')}`, true);
  add(`G0 Z${prms.safeZ}`, true);
  if (ctrl === 'sinumerik') add('STOPRE');
  add(`${toolCallWord(ctrl, drillTool, { l6: !!prms.toolChangeL6 })}${note('', 'Vrták')}`);
}

/** Slovo volání navrtáváku pro hlavičku (nahradí vrták). */
export function spotToolWord(prms, sg) {
  const ctrl = ['fanuc', 'heidenhain'].includes(prms.controlSystem) ? prms.controlSystem : 'sinumerik';
  return toolCallWord(ctrl, { num: sg.spot.slot, name: sg.spot.name }, { l6: !!prms.toolChangeL6 });
}

/** Vystružení po vrtání (z bezpečné polohy zpět do ní). */
export function emitAxisReam({ prms, g, rg, add, note }) {
  const ctrl = ['fanuc', 'heidenhain'].includes(prms.controlSystem) ? prms.controlSystem : 'sinumerik';
  if (ctrl === 'sinumerik') add('STOPRE');
  add(`${toolCallWord(ctrl, { num: rg.ream.slot, name: rg.ream.name }, { l6: !!prms.toolChangeL6 })}${note('', `Výstružník ⌀${cz(rg.ream.D)}`)}`);
  add(`G97 S${rg.rpm} M3${note('', `Vystružení ⌀${cz(rg.ream.D)} (přídavek ${cz(rg.allow)})`)}`);
  add(`G0 Z${f3(g.zR)}${note('', 'R rovina před čelem')}`, true);
  add(`G0 X0${note('', 'Do osy')}`, true);
  add(`G1 Z${f3(rg.zBottom)} F${rg.feed}${note('', 'Vystružení')}`, true);
  add(`G1 Z${f3(g.zR)} F${rg.feed}${note('', 'Výjezd posuvem')}`, true);
  add(`G0 X${prms.safeX}${note('', 'Bezpečná poloha')}`, true);
  add(`G0 Z${prms.safeZ}`, true);
}
