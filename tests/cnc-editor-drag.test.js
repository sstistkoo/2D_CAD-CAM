// @vitest-environment happy-dom
// CNC Editor (js/calculators/cncEditorDrag.js), uživatel 7. 12. 2026: na PC
// se zmenšené okno přetahuje za titulek; přes celý displej ani na dotyku ne.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setupCompactDrag, setupPcFloat } from '../js/calculators/cncEditorDrag.js';
import { makeOverlay } from '../js/dialogFactory.js';

let desktop = true;
beforeEach(() => {
  desktop = true;
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({ matches: desktop }));
  document.body.innerHTML = `<div class="calc-overlay cne-overlay-draw cne-compact">
    <div class="cnc-editor-window"><div class="calc-titlebar"><h3>CNC</h3><button class="calc-close-btn">x</button></div></div></div>`;
});

const els = () => {
  const overlay = document.querySelector('.calc-overlay');
  const win = overlay.querySelector('.cnc-editor-window');
  // okno 400×300 vpravo dole na obrazovce 1920×1080 (posun se přičte)
  win.getBoundingClientRect = () => {
    const l = 1500 + (parseFloat(win.style.left) || 0), t = 760 + (parseFloat(win.style.top) || 0);
    return { left: l, top: t, right: l + 400, bottom: t + 300, width: 400, height: 300 };
  };
  overlay.querySelector('.calc-titlebar').getBoundingClientRect = () => ({ height: 30 });
  return { overlay, win, handle: overlay.querySelector('.calc-titlebar') };
};
const pos = (w) => `${w.style.left || '0'} ${w.style.top || '0'}`;
const drag = (el, x0, y0, x1, y1) => {
  el.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: x0, clientY: y0, bubbles: true }));
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: x1, clientY: y1 }));
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: x1, clientY: y1 }));
};

describe('CNC Editor: zmenšené okno na PC přetahovat', () => {
  beforeEach(() => { Object.assign(window, { innerWidth: 1920, innerHeight: 1080 }); });

  it('tah za titulek posune okno', () => {
    const { overlay, win, handle } = els();
    setupCompactDrag(overlay, win);
    drag(handle, 1600, 770, 1100, 370);
    expect(pos(win)).toBe('-500px -400px');
  });

  it('titulek neuteče z obrazovky (nahoru ani doprava)', () => {
    const { overlay, win, handle } = els();
    setupCompactDrag(overlay, win);
    drag(handle, 1600, 770, 3000, -500);
    expect(pos(win)).toBe('360px -760px');   // vlevo 1860 = šířka − 60, nahoře 0
  });

  it('přes celý displej, na dotyku a za tlačítkem ✕ se netáhne; reset vrátí místo', () => {
    const { overlay, win, handle } = els();
    const d = setupCompactDrag(overlay, win);
    drag(handle.querySelector('button'), 1600, 770, 1100, 370);
    expect(pos(win)).toBe('0 0');
    desktop = false; drag(handle, 1600, 770, 1100, 370);
    expect(pos(win)).toBe('0 0');
    desktop = true; overlay.classList.remove('cne-compact'); drag(handle, 1600, 770, 1100, 370);
    expect(pos(win)).toBe('0 0');
    overlay.classList.add('cne-compact'); drag(handle, 1600, 770, 1500, 770);
    expect(pos(win)).toBe('-100px 0');
    d.reset();
    expect(pos(win)).toBe('0 0');
  });

  it('editor programu (pravý panel, CAM): na PC úzké okno bez ztmavení a táhne se; na dotyku nic', () => {
    const { overlay, win, handle } = els();
    overlay.classList.remove('cne-compact');
    desktop = false; setupPcFloat(overlay);
    expect(overlay.classList.contains('cne-pc-float')).toBe(false);
    desktop = true; setupPcFloat(overlay);
    expect(overlay.classList.contains('cne-pc-float')).toBe(true);
    drag(handle, 1600, 770, 1300, 570);
    expect(pos(win)).toBe('-300px -200px');
  });

  it('Esc s kurzorem na plátně editor nezavře (patří nástroji), v editoru ano', () => {
    document.body.innerHTML = '';
    const ov = makeOverlay('cam-editor', 'CAM', '<textarea></textarea>', 'cnc-editor-window');
    setupPcFloat(ov);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(ov.isConnected).toBe(true);
    ov.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(ov.isConnected).toBe(false);
  });

  it('přetažená poloha se zapamatuje a při dalším otevření vrátí (pro každý editor zvlášť)', () => {
    const { overlay, win, handle } = els();
    overlay.dataset.type = 'cam-editor';
    overlay.classList.remove('cne-compact');
    setupPcFloat(overlay);
    drag(handle, 1600, 770, 1300, 570);
    expect(JSON.parse(localStorage.getItem('skica_cne_pos_cam-editor'))).toEqual([-300, -200]);
    win.style.left = win.style.top = '';
    setupPcFloat(overlay);
    expect(pos(win)).toBe('-300px -200px');
    expect(localStorage.getItem('skica_cne_pos_cnc-editor')).toBe(null);
  });
});
