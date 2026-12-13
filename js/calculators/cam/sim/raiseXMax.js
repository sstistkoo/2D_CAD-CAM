// ╔══════════════════════════════════════════════════════════════╗
// ║  ⚠ panel: „Zvednout X max na …" u nájezdu přes zbytek nad X max  ║
// ╚══════════════════════════════════════════════════════════════╝
// Uživatel 13. 12. 2026: *„dej upozornění, že by došlo k překročení nastavení
// max v ose, s dotazem o zdvihnutí maximálního dojezdu v ose"*. Generátor
// (ops/long/xMaxEntry.js) vrstvu, ke které by se jelo přes polotovar nad
// 📐 X max, nevydá a k upozornění přidá `raiseXMax` — hodnotu, na kterou by
// bylo potřeba X max zvednout. Tady se z ní udělá tlačítko; klik udělá totéž
// co ruční přepsání pole „Rozsah X max" (cam/sim/paramsEventsGeneral.js).

import { escapeHtml } from '../../../htmlEscape.js';

/** Položka seznamu ⚠: text upozornění, u `raiseXMax` s tlačítkem. */
export function warnItemHtml(e) {
  const msg = (e && e.msg) || e;
  if (!e || !Number.isFinite(e.raiseXMax)) return `<li>${msg}</li>`;
  const v = e.raiseXMax.toFixed(2);
  return `<li>${msg} <button type="button" class="cam-sim-btn cam-sim-btn-green" data-act="raise-xmax" data-v="${escapeHtml(v)}" title="Nastaví Rozsah X max (∅/2) na ${escapeHtml(v)} a přepočítá dráhy (jde vzít zpět)">Zvednout X max na ${escapeHtml(v)}</button></li>`;
}

/** Naváže tlačítka „Zvednout X max" v panelu ⚠. */
export function bindRaiseXMax(root, { S, pushHistory, applyChange }) {
  for (const btn of root.querySelectorAll('[data-act="raise-xmax"]')) {
    btn.addEventListener('click', () => {
      const v = parseFloat(btn.dataset.v);
      if (!Number.isFinite(v)) return;
      if (typeof pushHistory === 'function') pushHistory();
      S.xLimits = { ...S.xLimits, rangeXMax: v, maxActive: true, active: true };
      applyChange();
    });
  }
}
