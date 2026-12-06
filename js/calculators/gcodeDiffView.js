// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Okno „Porovnat programy“ v editorech G-kódu         ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Aktuální program proti jinému načtenému programu nebo souboru (verze upravená
// na stroji × originál). Rozdíl řádků počítá gcodeDiff.js; klik na řádek
// aktuálního programu na něj v editoru skočí. Volají camEditor.js a cncEditor.js.

import { diffPrograms, diffHunks } from './gcodeDiff.js';
import { programsFromFile } from './gcodeFileCheck.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * @param {HTMLElement} host  prvek okna editoru (vnitřní okna mají position:absolute)
 * @param {{ programs: Record<string, string>, currentFile: string, current: string,
 *           jump?: (line: number) => void, toast?: (msg: string) => void }} o
 */
export function openProgramCompare(host, o) {
  const others = Object.keys(o.programs).filter((n) => n !== o.currentFile);
  const modal = document.createElement('div');
  modal.className = 'cne-inner-modal';
  modal.innerHTML = `<div class="cne-im-card cne-diff-card">
    <div class="cne-im-title">Porovnat programy<button class="cne-im-close" data-d="close" title="Zavřít">✕</button></div>
    <div class="cne-diff-head">
      <span>Aktuální: <b>${esc(o.currentFile || 'program v editoru')}</b> ↔</span>
      <select data-d="with">${others.length ? others.map((n) => `<option>${esc(n)}</option>`).join('') : '<option value="">(jiný program není načtený)</option>'}</select>
      <button class="cne-im-btn" data-d="file" title="Porovnat se souborem (verze ze stroje, záloha…)">📂 Soubor…</button>
    </div>
    <div class="cne-diff-head">
      <label><input type="checkbox" data-d="ignN" checked> bez čísel bloků N</label>
      <label><input type="checkbox" data-d="ignC"> bez komentářů</label>
    </div>
    <div class="cne-diff-sum" data-d="sum"></div>
    <div class="cne-diff-list" data-d="list"></div>
    <input type="file" data-d="input" style="display:none">
  </div>`;
  host.appendChild(modal);
  const q = (k) => /** @type {any} */ (modal.querySelector(`[data-d="${k}"]`));
  /** @type {{ name: string, code: string } | null} */
  let other = others.length ? { name: others[0], code: o.programs[others[0]] } : null;

  const render = () => {
    if (!other) { q('sum').textContent = 'Vyber program nebo otevři soubor k porovnání.'; q('list').innerHTML = ''; return; }
    const r = diffPrograms(o.current, other.code, { ignoreN: q('ignN').checked, ignoreComments: q('ignC').checked });
    const A = o.current.split('\n'), B = other.code.split('\n');
    q('sum').innerHTML = !r.removed && !r.added
      ? `✅ Programy jsou shodné (s ${esc(other.name)}).`
      : `Rozdíl proti <b>${esc(other.name)}</b>: <span class="cne-diff-del-t">− ${r.removed} ř. jen v aktuálním</span>, <span class="cne-diff-add-t">+ ${r.added} ř. jen v porovnávaném</span>`;
    q('list').innerHTML = diffHunks(r.ops).map((h) => {
      if (h.t === 'gap') return `<div class="cne-diff-row gap">⋯ ${h.n} shodných ř.</div>`;
      const cls = h.t === '-' ? 'del' : h.t === '+' ? 'add' : 'ctx';
      const text = h.t === '+' ? B[h.b] : A[h.a];
      const na = h.a != null ? h.a + 1 : '', nb = h.b != null ? h.b + 1 : '';
      return `<div class="cne-diff-row ${cls}"${h.a != null ? ` data-line="${h.a}" title="Skočit na řádek ${na}"` : ''}>`
        + `<span class="n">${na}</span><span class="n">${nb}</span><span class="m">${h.t === '=' ? ' ' : h.t === '-' ? '−' : '+'}</span>`
        + `<span class="t">${esc(text)}</span></div>`;
    }).join('');
  };

  modal.addEventListener('click', (ev) => {
    const t = /** @type {HTMLElement} */ (ev.target);
    if (t === modal || t.closest('[data-d="close"]')) { modal.remove(); return; }
    if (t.closest('[data-d="file"]')) { q('input').click(); return; }
    const row = t.closest('[data-line]');
    if (row && o.jump) { o.jump(+row.dataset.line); modal.remove(); }
  });
  q('with').addEventListener('change', () => { const n = q('with').value; if (n) { other = { name: n, code: o.programs[n] }; render(); } });
  q('ignN').addEventListener('change', render);
  q('ignC').addEventListener('change', render);
  q('input').addEventListener('change', () => {
    const f = q('input').files[0];
    q('input').value = '';
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const r = programsFromFile(f.name, String(reader.result));
      if (r.error) { o.toast?.(r.error); return; }
      // Přehled / balíček s víc programy: stejnojmenný program jako aktuální, jinak hlavní
      const nm = o.currentFile && o.currentFile in r.programs ? o.currentFile : r.first;
      other = { name: f.name === nm ? f.name : `${f.name} › ${nm}`, code: r.programs[nm] };
      render();
    };
    reader.readAsText(f);
  });
  render();
  return modal;
}
