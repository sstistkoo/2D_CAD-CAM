// ╔══════════════════════════════════════════════════════════════╗
// ║  Záložka Vrtání (v ose) – blok „Závit závitníkem"             ║
// ╚══════════════════════════════════════════════════════════════╝
// Uživatel 7. 12. 2026. Geometrii a G-kód počítá ops/drillTap.js; tady jen
// pole (zapnout, závit, hloubka, pevně / plovoucí) a ➕ závitník z 📚
// katalogu do 🔧 Zásobníku (stejně jako u děr z výkresu, liveTapTools.js).

import { METRIC_THREADS } from '../../isoTaps.js';
import { addCatalogTapsSpots } from '../live/liveTapTools.js';
import { axisTapGeom, axisTapThread } from '../ops/drillTap.js';
import { _isoMagSlot } from './magSlots.js';

const cz = (v) => String(Math.round(v * 1000) / 1000).replace('.', ',');

/**
 * HTML bloku. `g` = drillGeom (vrtání), `escHTML` z panelu.
 * @returns {string}
 */
export function axisTapHtml(prms, S, g, escHTML) {
  const on = !!prms.drillTap;
  let html = `<div class="cam-sim-checkbox-row" style="margin-top:6px" data-tooltip="Po vyvrtání díry v ose výměna na závitník ze 🔧 Zásobníku a závit do téže díry hlavním vřetenem (G97 n z Vc závitníku, posuv = stoupání).">
      <input type="checkbox" id="cam-sim-drill-tap" ${on ? 'checked' : ''}>
      <span>Ⓜ Po vrtání závit závitníkem</span>
    </div>`;
  if (!on) return html;
  const auto = !prms.drillTapThread;
  const autoT = axisTapThread({ ...prms, drillTapThread: '' }, g.D);
  const rigid = prms.drillTapRigid !== false;
  const heid = prms.controlSystem === 'heidenhain';
  const tg = axisTapGeom(prms, g, S.toolMagazine);
  html += `<div class="cam-sim-row">
      <div class="cam-sim-field" style="flex:2"><label title="Metrický závit. Auto = podle ⌀ vrtáku (předvrtání ±0,3 mm).">Závit</label>
        <select data-tapthread style="width:100%">
          <option value="" ${auto ? 'selected' : ''}>Auto${autoT ? ` (${autoT.name})` : ' – nenalezen'}</option>
          ${METRIC_THREADS.map(t => `<option value="${t.name}" ${prms.drillTapThread === t.name ? 'selected' : ''}>${t.name} · P${cz(t.pitch)} · předvrtat ⌀${cz(t.drill)}</option>`).join('')}
        </select></div>
      <div class="cam-sim-field"><label title="Hloubka závitu od Z čela. Prázdné = válcová část díry − 2·P (závitník nesmí do špičky).">Hloubka závitu</label><input type="number" step="0.5" min="0" data-p="drillTapDepth" value="${prms.drillTapDepth ?? ''}" placeholder="${tg.depth ? `auto ${cz(tg.depth)}` : 'auto'}"></div>
    </div>`;
  if (!heid) {
    html += `<div class="cam-sim-toggle-row">
      <button data-taprigid="1" class="${rigid ? 'cam-sim-active' : ''}" title="Závitník v pevném upnutí, vřeteno synchronně: ${prms.controlSystem === 'fanuc' ? 'M29 S… + G84 … G80' : 'SPOS=0 + G331 / G332'}. Stroj musí umět synchronní závitování.">⟳ Pevně (synchronně)</button>
      <button data-taprigid="0" class="${!rigid ? 'cam-sim-active' : ''}" title="Závitník ve vyrovnávacím (plovoucím) pouzdře: G1 na hloubku F = stoupání, M4 reverz, G1 ven, M3${prms.controlSystem === 'fanuc' ? '' : ' (s G63)'}.">↕ Plovoucí pouzdro</button>
    </div>`;
  }
  const msgs = [...tg.warn, ...(tg.ok ? [] : [tg.reason])].filter(Boolean);
  if (tg.ok) {
    html += `<small class="cam-sim-info-box" style="display:block;margin-top:4px">Ⓜ T${tg.tap.slot} ${escHTML(tg.tap.name || '')} · ${tg.t.name}×${cz(tg.t.pitch)} · hloubka ${cz(tg.depth)} (dno Z${cz(tg.zBottom)}) · G97 S${tg.rpm} · ${tg.rigid ? 'pevně' : 'plovoucí pouzdro'}${heid ? ' (Heidenhain jen plovoucí)' : ''}</small>`;
  }
  if (msgs.length) {
    html += `<small class="cam-sim-info-box" style="display:block;margin-top:4px;color:#fab387">⚠ ${msgs.map(escHTML).join('<br>⚠ ')}</small>`;
  }
  if (!tg.ok && tg.t && !tg.tap && tg.depth !== undefined) {
    html += `<button data-act="axistap-add" data-thread="${tg.t.name}" class="cam-sim-btn cam-sim-btn-gray" style="margin-top:4px">➕ Přidat závitník ${tg.t.name} z 📚 do Zásobníku</button>`;
  }
  return html;
}

/** Události bloku (volá paramsEventsMachining). */
export function attachAxisTapEvents({ tabBody, S, applyChange, pushHistory }) {
  const cb = tabBody.querySelector('#cam-sim-drill-tap');
  if (cb) cb.addEventListener('change', () => { S.params.drillTap = cb.checked; applyChange(); });
  const sel = tabBody.querySelector('[data-tapthread]');
  if (sel) sel.addEventListener('change', () => { S.params.drillTapThread = sel.value; applyChange(); });
  tabBody.querySelectorAll('[data-taprigid]').forEach(btn => btn.addEventListener('click', () => {
    const v = btn.dataset.taprigid === '1';
    if ((S.params.drillTapRigid !== false) === v) return;
    S.params.drillTapRigid = v;
    applyChange();
  }));
  const add = tabBody.querySelector('[data-act="axistap-add"]');
  if (add) add.addEventListener('click', () => {
    if (pushHistory) pushHistory();
    addCatalogTapsSpots(S.toolMagazine, [{ kind: 'tap', thread: add.dataset.thread }], _isoMagSlot);
    applyChange();
  });
}
