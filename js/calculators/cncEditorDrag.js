// ╔══════════════════════════════════════════════════════════════╗
// ║  CNC Editor – zmenšené okno na PC přetahovat za titulek         ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Uživatel 7. 12. 2026: na PC je zmenšený editor (⇲) zbytečně široký přes celý
// spodek obrazovky a nejde posunout. Na PC (myš: hover + pointer fine, ne
// telefon naležato) je teď užší okno vpravo dole (css/cnc-compact.css) a dá se
// přetáhnout za titulek. Poloha se drží jako posun left/top (okno má position:
// relative) – NE transform: ten by udělal z okna rámec pro vnitřní okna s
// position: fixed (oblouk, úhel…) a po přetažení by se necentrovala na
// obrazovku. Posun se omezuje na obrazovku, aby titulek nikdy neutekl mimo.
// Přes celý displej (⇱) se posun ruší.
//
// CNC Editor z pravého panelu a CAM Editor (uživatel 7. 12. 2026): na PC taky
// úzké okno bez ztmavení, plátno za ním volné (`setupPcFloat`, třída cne-pc-float).
//
// Kontrola 7. 12.: plátno za plovoucím editorem jde ovládat, ale Esc (zrušit
// rozkreslený prvek) zavíral editor. Esc teď zavře plovoucí editor jen
// s kurzorem v něm; jinak patří nástroji (events.js). Poloha přetaženého okna
// se pamatuje pro každý editor zvlášť (localStorage) a při otevření se vrátí.

import { onOverlayRemoved } from '../dialogFactory.js';

/** PC s myší (ne dotykový telefon / tablet, ne telefon naležato). */
export const isDesktopPointer = () =>
  typeof matchMedia === 'function' &&
  matchMedia('(hover: hover) and (pointer: fine) and (min-height: 501px)').matches;

/**
 * Přetahování zmenšeného okna editoru za titulek.
 * @param {HTMLElement} overlay  overlay editoru (.cne-overlay-draw)
 * @param {HTMLElement} win      okno (.cnc-editor-window)
 * @returns {{ reset: () => void, restore: () => void }}
 *   reset = vrátit okno na výchozí místo, restore = zapamatovanou polohu
 */
export function setupCompactDrag(overlay, win) {
  const handle = win?.querySelector('.calc-titlebar');
  let dx = 0, dy = 0;
  const set = () => { win.style.left = dx ? dx + 'px' : ''; win.style.top = dy ? dy + 'px' : ''; };
  const reset = () => { dx = 0; dy = 0; set(); };
  if (!handle) return { reset, restore: () => {} };
  const KEY = 'skica_cne_pos_' + (overlay.dataset.type || 'editor');

  const active = () => (overlay.classList.contains('cne-compact') || overlay.classList.contains('cne-pc-float')) && isDesktopPointer();
  // Titulek musí zůstat na obrazovce (aspoň 60 px šířky a celá výška titulku).
  const clamp = () => {
    win.style.left = win.style.top = '';
    const r = win.getBoundingClientRect(), h = handle.getBoundingClientRect().height || 30;
    dx = Math.min(Math.max(dx, 60 - r.right), innerWidth - 60 - r.left);
    dy = Math.min(Math.max(dy, -r.top), innerHeight - h - r.top);
    set();
  };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify([dx, dy])); } catch { /* bez úložiště */ } };
  // Zapamatovaná poloha; omezit na obrazovku až po rozvržení okna.
  const restore = () => {
    if (!active()) return;
    let p = null;
    try { p = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* poškozené → výchozí */ }
    if (!Array.isArray(p) || !p.every(Number.isFinite)) return;
    [dx, dy] = p;
    set();
    requestAnimationFrame(clamp);
  };

  handle.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !active() || e.target.closest('button')) return;
    e.preventDefault();
    const sx = e.clientX - dx, sy = e.clientY - dy;
    handle.style.cursor = 'grabbing';
    const move = (ev) => { dx = ev.clientX - sx; dy = ev.clientY - sy; set(); };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      handle.style.cursor = '';
      clamp();
      save();
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });
  // Po zmenšení okna prohlížeče okno nesmí zůstat mimo obrazovku.
  const onResize = () => { if (active() && (dx || dy)) clamp(); };
  // Esc mimo plovoucí editor (kurzor na plátně) patří nástroji: na dobu jedné
  // události se overlay označí data-keep-on-esc – globální Esc v events.js ho
  // přeskočí a zruší rozkreslený prvek, makeOverlay ho nezavře.
  let marked = false;   // značku dal tenhle handler (ne makeOverlay closeOnEsc: false)
  const unmark = () => { if (marked) { delete overlay.dataset.keepOnEsc; marked = false; } };
  const onEscCapture = (e) => {
    if (e.key !== 'Escape' || !active()) return;
    if (win.contains(/** @type {Node} */ (e.target))) { unmark(); return; }
    if (overlay.dataset.keepOnEsc) return;
    overlay.dataset.keepOnEsc = '1';
    marked = true;
    setTimeout(unmark, 0);
  };
  addEventListener('resize', onResize);
  document.addEventListener('keydown', onEscCapture, true);
  onOverlayRemoved(overlay, () => {
    removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onEscCapture, true);
  });
  return { reset, restore };
}

/**
 * Editor programu (CNC z pravého panelu, CAM) na PC: úzké okno vpravo dole bez
 * ztmavení – plátno za ním jde ovládat – a přetahovat za titulek.
 * Na dotykových zařízeních se nic nemění.
 * @param {HTMLElement} overlay  overlay editoru (.calc-overlay)
 */
export function setupPcFloat(overlay) {
  if (!overlay || !isDesktopPointer()) return;
  overlay.classList.add('cne-pc-float');
  setupCompactDrag(overlay, overlay.querySelector('.cnc-editor-window')).restore();
}
