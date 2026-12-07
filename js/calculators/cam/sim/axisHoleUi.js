// ╔══════════════════════════════════════════════════════════════╗
// ║  Záložka Vrtání (v ose) – navrtání a vystružení               ║
// ╚══════════════════════════════════════════════════════════════╝
// Uživatel 7. 12. 2026. Geometrii a G-kód počítá ops/drillExtras.js; tady jen
// zaškrtávátka, pole a ➕ chybějící nástroj z 📚 katalogu do 🔧 Zásobníku.

import { axisSpotGeom, axisReamGeom } from '../ops/drillExtras.js';
import { buildIsoDrill } from '../../isoDrills.js';
import { _isoMagSlot } from './magSlots.js';

const cz = (v) => String(Math.round(v * 1000) / 1000).replace('.', ',');
const info = (t, warn) => `<small class="cam-sim-info-box" style="display:block;margin-top:4px${warn ? ';color:#fab387' : ''}">${t}</small>`;

/** Navrtání (nad vrtáním). */
export function axisSpotHtml(prms, S, g, escHTML) {
  let html = `<div class="cam-sim-checkbox-row" data-tooltip="Před vrtáním navrtávák ze 🔧 Zásobníku: důlek a sražení hrany ⌀ vrtáku + 2 × sražení (vrták se v důlku vede přesně). Navrtávák nahradí nástroj v hlavičce, po navrtání výměna na vrták.">
      <input type="checkbox" id="cam-sim-drill-spot" ${prms.drillSpot ? 'checked' : ''}>
      <span>◉ Před vrtáním navrtat</span>
    </div>`;
  if (!prms.drillSpot) return html;
  const sg = axisSpotGeom(prms, g, S.toolMagazine);
  html += `<div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Sražení hrany díry [mm] — ⌀ navrtání = ⌀ vrtáku + 2 × sražení">Sražení</label><input type="number" step="0.1" min="0" data-p="drillSpotChamfer" value="${prms.drillSpotChamfer ?? 0.5}"></div>
    </div>`;
  if (sg.ok) html += info(`◉ T${sg.spot.slot} ${escHTML(sg.spot.name || '')} · ⌀${cz(sg.spotD)} hloubka ${cz(sg.depth)} · G97 S${sg.rpm} · F${sg.feed}`);
  else {
    html += info(`⚠ ${escHTML(sg.reason)}`, true);
    if (sg.catD) html += `<button data-act="axisspot-add" data-d="${sg.catD}" class="cam-sim-btn cam-sim-btn-gray" style="margin-top:4px">➕ Přidat navrtávák ⌀${cz(sg.catD)} z 📚 do Zásobníku</button>`;
  }
  return html;
}

/** Vystružení (pod vrtáním). */
export function axisReamHtml(prms, S, g, escHTML) {
  let html = `<div class="cam-sim-checkbox-row" style="margin-top:6px" data-tooltip="Po vrtání výstružník ze 🔧 Zásobníku (⌀ o 0,05–0,8 mm větší než vrták, nejbližší). Posuv dolů i výjezd posuvem.">
      <input type="checkbox" id="cam-sim-drill-ream" ${prms.drillReam ? 'checked' : ''}>
      <span>⊘ Po vrtání vystružit</span>
    </div>`;
  if (!prms.drillReam) return html;
  const rg = axisReamGeom(prms, g, S.toolMagazine);
  html += `<div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Hloubka vystružení od Z čela. Prázdné = válcová část díry (do špičky vrtáku ne).">Hloubka vystružení</label><input type="number" step="0.5" min="0" data-p="drillReamDepth" value="${prms.drillReamDepth ?? ''}" placeholder="${rg.depth ? `auto ${cz(rg.depth)}` : 'auto'}"></div>
    </div>`;
  if (rg.ok) html += info(`⊘ T${rg.ream.slot} ${escHTML(rg.ream.name || '')} · ⌀${cz(rg.ream.D)} (přídavek ${cz(rg.allow)}) · hloubka ${cz(rg.depth)} · G97 S${rg.rpm} · F${rg.feed}`);
  const msgs = [...rg.warn, ...(rg.ok ? [] : [rg.reason])];
  if (msgs.length) html += info(`⚠ ${msgs.map(escHTML).join('<br>⚠ ')}`, true);
  if (!rg.ok && rg.catD) html += `<button data-act="axisream-add" data-d="${rg.catD}" class="cam-sim-btn cam-sim-btn-gray" style="margin-top:4px">➕ Přidat výstružník ⌀${cz(rg.catD)} z 📚 do Zásobníku</button>`;
  return html;
}

/** Další volné T v zásobníku. */
const freeT = (mag) => (mag || []).reduce((m, s) => Math.max(m, parseInt(s && s.slot, 10) || 0), 0) + 1;

/** Události obou bloků (volá paramsEventsMachining). */
export function attachAxisHoleEvents({ tabBody, S, applyChange, pushHistory }) {
  const cb = (id, key) => {
    const el = tabBody.querySelector(id);
    if (el) el.addEventListener('change', () => { S.params[key] = el.checked; applyChange(); });
  };
  cb('#cam-sim-drill-spot', 'drillSpot');
  cb('#cam-sim-drill-ream', 'drillReam');
  const addBtn = (act, kind) => {
    const b = tabBody.querySelector(`[data-act="${act}"]`);
    if (b) b.addEventListener('click', () => {
      if (pushHistory) pushHistory();
      S.toolMagazine.push(_isoMagSlot(buildIsoDrill({ kind, diameter: parseFloat(b.dataset.d) }), freeT(S.toolMagazine)));
      applyChange();
    });
  };
  addBtn('axisspot-add', 'spot90');
  addBtn('axisream-add', 'ream');
}
