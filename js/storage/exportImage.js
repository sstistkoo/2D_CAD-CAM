// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – SVG / PNG Export                                   ║
// ╚══════════════════════════════════════════════════════════════╝

import { state, showToast, fmtCoordLabel } from '../state.js';
import { COLORS, inkForBackground } from '../constants.js';
import { bulgeToArc, exportFileName, getRectCorners } from '../utils.js';
import { buildMakerModel } from '../dxf.js';
import { loadFont, isVectorTextAvailable } from '../lib/fontLoader.js';
import { objDash, objWidthMul } from '../lineStyles.js';
import { drawTextOn, drawDimensionOn, drawAutoDimensionOn } from '../render.js';
import { SvgCanvasContext } from './svgCanvasContext.js';
import { drawHatch } from '../render/hatch.js';
import { getObjectBounds } from '../render/bounds.js';
import { buildSvgFills } from './svgFills.js';

// ── Pomocné funkce ──

export function getObjectsBoundingBox() {   // export kvůli testu
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let hasObjects = false;
  // Rozsah oblouku: konce + kvadranty, které leží na oblouku.
  const addArc = (o) => {
    const sx = o.cx + o.r * Math.cos(o.startAngle), sy = o.cy + o.r * Math.sin(o.startAngle);
    const ex = o.cx + o.r * Math.cos(o.endAngle), ey = o.cy + o.r * Math.sin(o.endAngle);
    minX = Math.min(minX, sx, ex); maxX = Math.max(maxX, sx, ex);
    minY = Math.min(minY, sy, ey); maxY = Math.max(maxY, sy, ey);
    // oblouk po směru hodin = CCW od konce k začátku
    const [a0, a1] = o.ccw === false ? [o.endAngle, o.startAngle] : [o.startAngle, o.endAngle];
    for (const a of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
      if (!isAngleBetweenExport(a0, a1, a)) continue;
      const px = o.cx + o.r * Math.cos(a), py = o.cy + o.r * Math.sin(a);
      minX = Math.min(minX, px); maxX = Math.max(maxX, px);
      minY = Math.min(minY, py); maxY = Math.max(maxY, py);
    }
  };

  for (const obj of state.objects) {
    if (obj.isCamPathNote) continue;
    const layer = state.layers.find(l => l.id === obj.layer);
    if (layer && !layer.visible) continue;
    hasObjects = true;

    switch (obj.type) {
      case 'point':
        minX = Math.min(minX, obj.x); maxX = Math.max(maxX, obj.x);
        minY = Math.min(minY, obj.y); maxY = Math.max(maxY, obj.y);
        break;
      case 'line': case 'constr':
        minX = Math.min(minX, obj.x1, obj.x2); maxX = Math.max(maxX, obj.x1, obj.x2);
        minY = Math.min(minY, obj.y1, obj.y2); maxY = Math.max(maxY, obj.y1, obj.y2);
        break;
      case 'circle':
        minX = Math.min(minX, obj.cx - obj.r); maxX = Math.max(maxX, obj.cx + obj.r);
        minY = Math.min(minY, obj.cy - obj.r); maxY = Math.max(maxY, obj.cy + obj.r);
        break;
      case 'arc':
        addArc(obj);
        break;
      case 'rect':
        for (const c of getRectCorners(obj)) {
          minX = Math.min(minX, c.x); maxX = Math.max(maxX, c.x);
          minY = Math.min(minY, c.y); maxY = Math.max(maxY, c.y);
        }
        break;
      case 'polyline': {
        for (const v of obj.vertices) {
          minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
          minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
        }
        // Oblouky v polyline (bulge) se vyboulí za vrcholy – dřív je PNG uřízl.
        const n = obj.vertices.length, segs = obj.closed ? n : n - 1;
        for (let i = 0; i < segs; i++) {
          const b = obj.bulges && obj.bulges[i];
          const arc = b ? bulgeToArc(obj.vertices[i], obj.vertices[(i + 1) % n], b) : null;
          if (arc) addArc(arc);
        }
        break;
      }
      case 'fill':
        for (const loop of obj.loops || []) for (const v of loop) {
          minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
          minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
        }
        break;
      case 'text': {
        // Text po cestě leží u své cesty (ta je v rámečku sama). Volný text:
        // odhad rozměru (šířka znaku ≈ 0,6 výšky) jako kruh kolem kotvy –
        // vejde se i natočený.
        if (obj.pathMode && obj.pathMode !== 'none') break;
        const fs = obj.fontSize || 14;
        const len = (obj.text || '').length;
        const ext = Math.max(fs, len * (fs * 0.6 + (obj.letterSpacing || 0)));
        minX = Math.min(minX, obj.x - ext); maxX = Math.max(maxX, obj.x + ext);
        minY = Math.min(minY, obj.y - ext); maxY = Math.max(maxY, obj.y + ext);
        break;
      }
    }
  }

  if (!hasObjects) return { minX: -100, minY: -100, maxX: 100, maxY: 100 };
  return { minX, minY, maxX, maxY };
}

function isAngleBetweenExport(start, end, angle) {
  // Normalize angles to [0, 2PI]
  const TAU = Math.PI * 2;
  const s = ((start % TAU) + TAU) % TAU;
  const e = ((end % TAU) + TAU) % TAU;
  const a = ((angle % TAU) + TAU) % TAU;
  if (s <= e) return a >= s && a <= e;
  return a >= s || a <= e;
}

/** Je barva (#rrggbb) světlá? Podle relativního jasu. */
function isLightColor(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex || '');
  if (!m) return true;
  const [r, g, b] = m.slice(1).map(h => parseInt(h, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5;
}

function getObjColor(obj) {
  const layer = state.layers.find(l => l.id === obj.layer);
  const layerColor = layer ? layer.color : COLORS.primary;
  if (obj.type === 'constr' && !obj.color) return COLORS.construction;
  return obj.color || layerColor;
}

// ── Kóty v exportu (PNG i SVG) ──

/**
 * Měřítko kót v exportu v px/mm. Kóty mají písmo, šipky a odsazení v px
 * (jako na plátně), takže potřebují „zoom" – stejný jako rozlišení PNG 1×:
 * delší strana výkresu ≈ 800 px, mez 2–20 px/mm.
 */
function dimPixPerMm(geoMax) {
  return Math.min(Math.max(2, 800 / Math.max(geoMax, 1)), 20);
}

/** Viditelnost objektu v exportu – stejná pravidla jako renderObjects na plátně. */
function isExportVisible(obj) {
  if (obj.isCamPathNote) return false; // skrytá poznámka s CAM G-kódem
  const layer = state.layers.find(l => l.id === obj.layer);
  if (layer && !layer.visible) return false;
  if (obj.isDimension || obj.isCoordLabel) {
    if (state.showDimensions === 'none') return false;
    if (state.showDimensions === 'intersections' && obj.isDimension) return false;
  }
  return true;
}

/** Automatické popisy rozměrů (R/⌀…) – plátno je kreslí jen v režimech „Vše" a „Kóty". */
function showAutoDims() {
  return (state.showDimensions === 'all' || state.showDimensions === 'dimensions')
    && !state.showObjectNumbers;
}

/** Barvy popisků podle pozadí obrázku (ne podle tématu aplikace). */
function inkFor(background) {
  return inkForBackground(isLightColor(background === 'dark' ? COLORS.bgDark : '#ffffff'));
}

/**
 * Kóty a automatické popisy jako SVG skupina v dokumentu `doc`. Kreslí je
 * tentýž kód jako plátno (render.js) přes SvgCanvasContext. Souřadnice uvnitř
 * skupiny jsou px prostor (x·k, −y·k) – volající ji umístí transformací.
 * @returns {{grp: Element, bounds: {minX:number,minY:number,maxX:number,maxY:number}|null}}
 *   bounds = rozsah kót ve světě (mm, Y nahoru); null = žádné kóty
 */
function buildSvgDimensions(doc, k, background) {
  const grp = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
  grp.setAttribute('id', 'kóty');
  const sc = new SvgCanvasContext(doc, grp);
  const view = { w2s: (x, y) => [x * k, -y * k], zoom: k, ink: inkFor(background), labelRects: [] };
  const auto = showAutoDims();
  for (const obj of state.objects) {
    if (!isExportVisible(obj)) continue;
    sc.save();
    if (obj.isDimension || obj.isCoordLabel) {
      sc.strokeStyle = sc.fillStyle = getObjColor(obj);
      sc.lineWidth = 1;
      sc.setLineDash([]);
      drawDimensionOn(sc, obj, view);
    } else if (auto && obj.type !== 'constr') {
      drawAutoDimensionOn(sc, obj, view);
    }
    sc.restore();
  }
  const bb = sc.bounds;
  if (!grp.childNodes.length || !isFinite(bb.minX)) return { grp, bounds: null };
  return { grp, bounds: { minX: bb.minX / k, maxX: bb.maxX / k, minY: -bb.maxY / k, maxY: -bb.minY / k } };
}

/**
 * Maker.js kóty do SVG nedává – doplní je a rozšíří viewBox, aby se popisky
 * neořízly. Mapování Maker.js: svg = (x·s + Ox, −y·s + Oy), kde s a origin
 * vrací toSVG zpět do předaných `opts`.
 */
function addDimensionsToMakerSvg(svgStr, mk, model, opts, background, fillObjs = []) {
  const ext = mk.measure.modelExtents(model);
  if (!ext) return svgStr;
  const s = opts.scale || 1;
  const [Ox, Oy] = opts.origin || [-ext.low[0] * s, ext.high[1] * s];
  const doc = new DOMParser().parseFromString(svgStr, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) return svgStr;
  const k = dimPixPerMm(Math.max(ext.width, ext.height));
  // Výplně a šrafy (Maker.js je nezná) pod geometrii – svgFills.js
  const fills = buildSvgFills(doc, fillObjs);
  const dims = buildSvgDimensions(doc, k, background);
  if (!dims.bounds && !fills.bounds) return svgStr;
  if (fills.bounds) {
    fills.grp.setAttribute('transform', `matrix(${s} 0 0 ${s} ${Ox} ${Oy})`);
    root.insertBefore(fills.grp, root.firstChild);
  }
  if (dims.bounds) {
    dims.grp.setAttribute('transform', `matrix(${s / k} 0 0 ${s / k} ${Ox} ${Oy})`);
    root.appendChild(dims.grp);
  }
  const bounds = [dims.bounds, fills.bounds].filter(Boolean).reduce((a, b) => ({
    minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY),
  }));
  const pad = 12 / k; // okraj 12 px kolem popisků
  const minX = Math.min(ext.low[0], bounds.minX) - pad, maxX = Math.max(ext.high[0], bounds.maxX) + pad;
  const minY = Math.min(ext.low[1], bounds.minY) - pad, maxY = Math.max(ext.high[1], bounds.maxY) + pad;
  const W = (maxX - minX) * s, H = (maxY - minY) * s;
  const r3 = v => Math.round(v * 1000) / 1000;
  root.setAttribute('viewBox', [minX * s + Ox, -maxY * s + Oy, W, H].map(r3).join(' '));
  const unit = String(root.getAttribute('width') || '').replace(/^[-+\d.e]+/i, '');
  root.setAttribute('width', r3(W) + unit);
  root.setAttribute('height', r3(H) + unit);
  return new XMLSerializer().serializeToString(doc);
}

// ── SVG Export (Maker.js) ──

/** Vrátí jen objekty z viditelných vrstev. */
function visibleObjects() {
  return state.objects.filter(obj => {
    const layer = state.layers.find(l => l.id === obj.layer);
    return !(layer && !layer.visible);
  });
}

/**
 * Export SVG přes makerjs.exporter.toSVG. Y se NEneguje – `toSVG` si osu Y
 * obrátí sám a data jsou už Y-nahoru.
 *
 * Pokud projekt obsahuje text a font ještě není načtený, čekáme na něj –
 * text se pak v SVG vykreslí jako vektorové cesty (konzistentně s DXF
 * exportem) místo Maker.js caption.
 */
async function exportSVG(background) {
  const objs = visibleObjects();
  const hasText = objs.some(o => o && o.type === 'text');
  if (hasText && !isVectorTextAvailable()) {
    try { await loadFont(); } catch (e) { /* fallback uvnitř objToMakerModel */ }
  }

  const built = buildMakerModel(objs, {
    target: 'svg',
    getColor: (o) => getObjColor(o),
  });

  // Fallback na původní DOM generátor, pokud Maker.js není dostupný / prázdný model.
  if (!built) {
    exportSVGLegacy(background);
    return;
  }

  const { mk, model, layerOptions } = built;
  const bg = background === 'transparent'
    ? null
    : (background === 'dark' ? COLORS.bgDark : '#ffffff');
  const svgAttrs = bg ? { style: `background:${bg}` } : {};

  const svgOpts = {
    useSvgPathOnly: false,   // zachová barvy po vrstvách (layerOptions)
    layerOptions,
    svgAttrs,
    stroke: COLORS.primary,
    strokeWidth: '0.5mm',
    fill: 'none',
  };
  const svgStr = addDimensionsToMakerSvg(mk.exporter.toSVG(model, svgOpts), mk, model, svgOpts, background,
    objs.filter(o => o && o.type === 'fill' && isExportVisible(o)));

  const blob = new Blob([svgStr], { type: 'image/svg+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = exportFileName('svg');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);   // hned po click() by stahování na mobilu / Firefoxu zrušilo
  const note = hasText && isVectorTextAvailable() ? ' (text → vektor)' : '';
  showToast(`SVG exportováno${note}`);
}

// ── SVG Export (původní DOM generátor – fallback) ──

function exportSVGLegacy(background) {
  const bb = getObjectsBoundingBox();
  const padX = (bb.maxX - bb.minX) * 0.1 || 10;
  const padY = (bb.maxY - bb.minY) * 0.1 || 10;
  const vx = bb.minX - padX;
  const vy = -(bb.maxY + padY); // flip Y for SVG
  const vw = (bb.maxX - bb.minX) + 2 * padX;
  const vh = (bb.maxY - bb.minY) + 2 * padY;

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('xmlns', ns);
  svg.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
  svg.setAttribute('width', Math.round(vw));
  svg.setAttribute('height', Math.round(vh));

  // Background
  let bgRect = null;
  if (background !== 'transparent') {
    bgRect = document.createElementNS(ns, 'rect');
    bgRect.setAttribute('x', vx);
    bgRect.setAttribute('y', vy);
    bgRect.setAttribute('width', vw);
    bgRect.setAttribute('height', vh);
    bgRect.setAttribute('fill', background === 'dark' ? COLORS.bgDark : '#ffffff');
    svg.appendChild(bgRect);
  }
  // Výplně a šrafy pod ostatní objekty – svgFills.js kreslí ve stejném (x, −y) mm
  svg.appendChild(buildSvgFills(document, state.objects.filter(o => o.type === 'fill' && isExportVisible(o))).grp);

  // Objects (kóty se kreslí zvlášť níž – stejným kódem jako na plátně)
  for (const obj of state.objects) {
    if (!isExportVisible(obj) || obj.isDimension || obj.isCoordLabel) continue;

    const color = getObjColor(obj);
    // viewBox je v mm → tloušťka v mm (jako Maker.js export: 0,5 mm), ne 1,5 mm
    const strokeW = (obj.type === 'constr' ? 0.25 : 0.5) * objWidthMul(obj);
    const dash = objDash(obj).join(',');

    switch (obj.type) {
      case 'point': {
        const g = document.createElementNS(ns, 'g');
        const c = document.createElementNS(ns, 'circle');
        c.setAttribute('cx', obj.x);
        c.setAttribute('cy', -obj.y);
        c.setAttribute('r', 2);
        c.setAttribute('fill', color);
        g.appendChild(c);
        // crosshair
        const l1 = document.createElementNS(ns, 'line');
        l1.setAttribute('x1', obj.x - 4); l1.setAttribute('y1', -obj.y);
        l1.setAttribute('x2', obj.x + 4); l1.setAttribute('y2', -obj.y);
        l1.setAttribute('stroke', color); l1.setAttribute('stroke-width', '1');
        g.appendChild(l1);
        const l2 = document.createElementNS(ns, 'line');
        l2.setAttribute('x1', obj.x); l2.setAttribute('y1', -obj.y - 4);
        l2.setAttribute('x2', obj.x); l2.setAttribute('y2', -obj.y + 4);
        l2.setAttribute('stroke', color); l2.setAttribute('stroke-width', '1');
        g.appendChild(l2);
        svg.appendChild(g);
        break;
      }
      case 'line': case 'constr': {
        const el = document.createElementNS(ns, 'line');
        el.setAttribute('x1', obj.x1); el.setAttribute('y1', -obj.y1);
        el.setAttribute('x2', obj.x2); el.setAttribute('y2', -obj.y2);
        el.setAttribute('stroke', color);
        el.setAttribute('stroke-width', strokeW);
        el.setAttribute('fill', 'none');
        if (dash) el.setAttribute('stroke-dasharray', dash);
        svg.appendChild(el);
        break;
      }
      case 'circle': {
        const el = document.createElementNS(ns, 'circle');
        el.setAttribute('cx', obj.cx); el.setAttribute('cy', -obj.cy);
        el.setAttribute('r', obj.r);
        el.setAttribute('stroke', color);
        el.setAttribute('stroke-width', strokeW);
        el.setAttribute('fill', 'none');
        if (dash) el.setAttribute('stroke-dasharray', dash);
        svg.appendChild(el);
        break;
      }
      case 'arc': {
        // Oblouk po směru hodin (ccw === false) = CCW oblouk od konce k začátku
        const [a0, a1] = obj.ccw === false ? [obj.endAngle, obj.startAngle] : [obj.startAngle, obj.endAngle];
        const sx = obj.cx + obj.r * Math.cos(a0);
        const sy = obj.cy + obj.r * Math.sin(a0);
        const ex = obj.cx + obj.r * Math.cos(a1);
        const ey = obj.cy + obj.r * Math.sin(a1);
        let sweep = a1 - a0;
        if (sweep < 0) sweep += Math.PI * 2;
        const largeArc = sweep > Math.PI ? 1 : 0;
        // In SVG Y is flipped, so sweep direction is inverted
        const d = `M ${sx} ${-sy} A ${obj.r} ${obj.r} 0 ${largeArc} 0 ${ex} ${-ey}`;
        const el = document.createElementNS(ns, 'path');
        el.setAttribute('d', d);
        el.setAttribute('stroke', color);
        el.setAttribute('stroke-width', strokeW);
        el.setAttribute('fill', 'none');
        if (dash) el.setAttribute('stroke-dasharray', dash);
        svg.appendChild(el);
        break;
      }
      case 'rect': {
        // Rohy přes getRectCorners – respektuje natočení (rotation)
        const el = document.createElementNS(ns, 'polygon');
        el.setAttribute('points', getRectCorners(obj).map(c => `${c.x},${-c.y}`).join(' '));
        el.setAttribute('stroke', color);
        el.setAttribute('stroke-width', strokeW);
        el.setAttribute('fill', 'none');
        if (dash) el.setAttribute('stroke-dasharray', dash);
        svg.appendChild(el);
        break;
      }
      case 'polyline': {
        const n = obj.vertices.length;
        if (n < 2) break;
        const segCount = obj.closed ? n : n - 1;
        let d = `M ${obj.vertices[0].x} ${-obj.vertices[0].y}`;
        for (let i = 0; i < segCount; i++) {
          const p2 = obj.vertices[(i + 1) % n];
          const b = obj.bulges[i] || 0;
          if (b === 0) {
            d += ` L ${p2.x} ${-p2.y}`;
          } else {
            const arc = bulgeToArc(obj.vertices[i], p2, b);
            if (arc) {
              const largeArc = Math.abs(4 * Math.atan(Math.abs(b))) > Math.PI ? 1 : 0;
              const sweepFlag = b > 0 ? 0 : 1;
              d += ` A ${arc.r} ${arc.r} 0 ${largeArc} ${sweepFlag} ${p2.x} ${-p2.y}`;
            } else {
              d += ` L ${p2.x} ${-p2.y}`;
            }
          }
        }
        if (obj.closed) d += ' Z';
        const el = document.createElementNS(ns, 'path');
        el.setAttribute('d', d);
        el.setAttribute('stroke', color);
        el.setAttribute('stroke-width', strokeW);
        el.setAttribute('fill', 'none');
        if (dash) el.setAttribute('stroke-dasharray', dash);
        svg.appendChild(el);
        break;
      }
    }

  }

  // Kóty (skupina v px prostoru → zpět do světa: svg = (x, −y))
  const k = dimPixPerMm(Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY));
  const dims = buildSvgDimensions(document, k, background);
  if (dims.bounds) {
    dims.grp.setAttribute('transform', `scale(${1 / k})`);
    svg.appendChild(dims.grp);
    const pad = 12 / k;
    const x0 = Math.min(vx, dims.bounds.minX - pad), y0 = Math.min(vy, -dims.bounds.maxY - pad);
    const x1 = Math.max(vx + vw, dims.bounds.maxX + pad), y1 = Math.max(vy + vh, -dims.bounds.minY + pad);
    svg.setAttribute('viewBox', `${x0} ${y0} ${x1 - x0} ${y1 - y0}`);
    svg.setAttribute('width', Math.round(x1 - x0));
    svg.setAttribute('height', Math.round(y1 - y0));
    if (bgRect) {
      bgRect.setAttribute('x', x0); bgRect.setAttribute('y', y0);
      bgRect.setAttribute('width', x1 - x0); bgRect.setAttribute('height', y1 - y0);
    }
  }

  // Serialize and download
  const serializer = new XMLSerializer();
  const svgStr = '<?xml version="1.0" encoding="UTF-8"?>\n' + serializer.serializeToString(svg);
  const blob = new Blob([svgStr], { type: 'image/svg+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = exportFileName('svg');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);   // hned po click() by stahování na mobilu / Firefoxu zrušilo
  showToast('SVG exportováno');
}

// ── PNG Export ──

function exportPNG(scale, background) {
  const geo = getObjectsBoundingBox();
  // Rozlišení 1× = měřítko kót (dimPixPerMm): delší strana ≈ 800 px. Dřív
  // pevně 2 px/mm – díl 60 mm měl 120 px a popisky kót (v px) ho přerostly.
  const geoMax = Math.max(geo.maxX - geo.minX, geo.maxY - geo.minY, 1);
  let basePixPerUnit = dimPixPerMm(geoMax);

  // Popisky mají velikost v px → do světa podle rozlišení. Souřadnicový
  // štítek (drawPoint): odkaz 30 px, polička 40 px, text ~0,6 výšky písma/znak.
  const bb = { ...geo };
  for (const obj of state.objects) {
    if (!obj.isCoordLabel || obj.type !== 'point' || !isExportVisible(obj)) continue;
    const k = basePixPerUnit;
    const dimSize = Math.min(21, Math.max(10, 7 + k * 4));
    const textPx = 0.6 * dimSize * fmtCoordLabel(obj.x, obj.y).length;
    const ex = obj.x + (obj.dimLeadDX ?? 30 / k), ey = obj.y + (obj.dimLeadDY ?? 30 / k);
    const far = ex + (ex >= obj.x ? 1 : -1) * (40 + textPx) / k;
    bb.minX = Math.min(bb.minX, ex, far); bb.maxX = Math.max(bb.maxX, ex, far);
    bb.minY = Math.min(bb.minY, ey); bb.maxY = Math.max(bb.maxY, ey + (dimSize + 6) / k);
  }
  // Okraj: 5 % + 40 px (popisky kót a šipky přesahují geometrii)
  const padX = (bb.maxX - bb.minX) * 0.05 + 40 / basePixPerUnit;
  const padY = (bb.maxY - bb.minY) * 0.05 + 40 / basePixPerUnit;
  const worldW = (bb.maxX - bb.minX) + 2 * padX;
  const worldH = (bb.maxY - bb.minY) + 2 * padY;
  // Strana nejvýš 16 000 px – větší canvas prohlížeč neuloží (toBlob → null)
  basePixPerUnit = Math.min(basePixPerUnit, 16000 / (Math.max(worldW, worldH) * scale));
  const canvasW = Math.ceil(worldW * basePixPerUnit * scale);
  const canvasH = Math.ceil(worldH * basePixPerUnit * scale);

  const offCanvas = document.createElement('canvas');
  offCanvas.width = canvasW;
  offCanvas.height = canvasH;
  const g = offCanvas.getContext('2d');

  // Background
  if (background === 'transparent') {
    g.clearRect(0, 0, canvasW, canvasH);
  } else {
    g.fillStyle = background === 'dark' ? COLORS.bgDark : '#ffffff';
    g.fillRect(0, 0, canvasW, canvasH);
  }

  // Transform: world → offscreen pixel coords
  const zoom = basePixPerUnit * scale;
  const panX = -bb.minX * zoom + padX * zoom;
  const panY = bb.maxY * zoom + padY * zoom;

  function w2s(wx, wy) {
    return [wx * zoom + panX, -wy * zoom + panY];
  }

  // Výplně pod ostatní objekty (stejně jako drawFills na plátně: smyčky jako
  // jedna cesta s pravidlem evenodd, průhlednost obj.alpha)
  for (const obj of state.objects) {
    if (obj.type !== 'fill' || !obj.loops || !obj.loops.length) continue;
    const layer = state.layers.find(l => l.id === obj.layer);
    if (layer && !layer.visible) continue;
    const path = new Path2D();
    for (const loop of obj.loops) {
      if (loop.length < 3) continue;
      loop.forEach((p, i) => { const [sx, sy] = w2s(p.x, p.y); i ? path.lineTo(sx, sy) : path.moveTo(sx, sy); });
      path.closePath();
    }
    const hb = obj.hatch && getObjectBounds(obj);
    if (hb) {
      drawHatch(g, obj, path, hb, w2s, zoom);
      continue;
    }
    g.save();
    g.globalAlpha = obj.alpha ?? 0.35;
    g.fillStyle = obj.color || '#60a5fa';
    g.fill(path, 'evenodd');
    g.restore();
  }

  // Kóty a automatické popisy kreslí tentýž kód jako plátno (render.js).
  // Ten pracuje v px (písmo, šipky, odsazení), proto se kreslí v základním
  // měřítku 1× a celé se zvětší podle rozlišení – 2×/4× pak vypadá stejně,
  // jen ostřeji. Popisky mají barvu podle POZADÍ obrázku, ne podle tématu.
  const dimView = {
    w2s: (x, y) => { const [a, b] = w2s(x, y); return [a / scale, b / scale]; },
    zoom: zoom / scale,
    ink: inkFor(background),
    labelRects: [],
  };
  const inBaseScale = (fn) => { g.save(); g.scale(scale, scale); try { fn(); } finally { g.restore(); } };
  const autoDims = showAutoDims();

  // Render all visible objects
  for (const obj of state.objects) {
    if (!isExportVisible(obj)) continue;

    if (obj.isDimension || obj.isCoordLabel) {
      inBaseScale(() => {
        g.strokeStyle = g.fillStyle = getObjColor(obj);
        g.lineWidth = 1;
        g.setLineDash([]);
        drawDimensionOn(g, obj, dimView);
      });
      continue;
    }

    const color = getObjColor(obj);
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineWidth = 1.5 * scale * objWidthMul(obj);
    g.setLineDash(objDash(obj).map(d => d * scale));

    switch (obj.type) {
      case 'point': {
        const [sx, sy] = w2s(obj.x, obj.y);
        g.beginPath(); g.arc(sx, sy, 3 * scale, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.moveTo(sx - 6 * scale, sy); g.lineTo(sx + 6 * scale, sy);
        g.moveTo(sx, sy - 6 * scale); g.lineTo(sx, sy + 6 * scale); g.stroke();
        break;
      }
      case 'line': case 'constr': {
        const [sx1, sy1] = w2s(obj.x1, obj.y1);
        const [sx2, sy2] = w2s(obj.x2, obj.y2);
        g.beginPath(); g.moveTo(sx1, sy1); g.lineTo(sx2, sy2); g.stroke();
        break;
      }
      case 'circle': {
        const [sx, sy] = w2s(obj.cx, obj.cy);
        const r = obj.r * zoom;
        g.beginPath(); g.arc(sx, sy, r, 0, Math.PI * 2); g.stroke();
        break;
      }
      case 'arc': {
        const [sx, sy] = w2s(obj.cx, obj.cy);
        const r = obj.r * zoom;
        // Oblouk po směru hodin (ccw === false) = CCW oblouk od konce k začátku
        const [a0, a1] = obj.ccw === false ? [obj.endAngle, obj.startAngle] : [obj.startAngle, obj.endAngle];
        g.beginPath(); g.arc(sx, sy, r, -a1, -a0); g.stroke();
        break;
      }
      case 'rect': {
        // Rohy přes getRectCorners – respektuje natočení (rotation)
        const pts = getRectCorners(obj).map(c => w2s(c.x, c.y));
        g.beginPath();
        g.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < 4; k++) g.lineTo(pts[k][0], pts[k][1]);
        g.closePath();
        g.stroke();
        break;
      }
      case 'polyline': {
        const n = obj.vertices.length;
        if (n < 2) break;
        const segCount = obj.closed ? n : n - 1;
        for (let i = 0; i < segCount; i++) {
          const p1 = obj.vertices[i];
          const p2 = obj.vertices[(i + 1) % n];
          const b = obj.bulges[i] || 0;
          const [sx1, sy1] = w2s(p1.x, p1.y);
          const [sx2, sy2] = w2s(p2.x, p2.y);
          if (b === 0) {
            g.beginPath(); g.moveTo(sx1, sy1); g.lineTo(sx2, sy2); g.stroke();
          } else {
            const arc = bulgeToArc(p1, p2, b);
            if (arc) {
              const [scx, scy] = w2s(arc.cx, arc.cy);
              const sr = arc.r * zoom;
              g.beginPath(); g.arc(scx, scy, sr, -arc.endAngle, -arc.startAngle, b < 0); g.stroke();
            }
          }
        }
        break;
      }
      case 'text':
        // Stejný kód jako na plátně (rotace, mezery, text po cestě) – jen
        // do tohoto canvasu a bez značek pro výběr
        drawTextOn(g, obj, { w2s, zoom, color: () => color });
        break;
    }
    g.setLineDash([]);
    // Automatické popisy rozměrů (R/⌀ kružnice a oblouku, obdélník…) jako na plátně
    if (autoDims && obj.type !== 'constr') inBaseScale(() => drawAutoDimensionOn(g, obj, dimView));
  }

  offCanvas.toBlob((blob) => {
    if (!blob) { showToast('Chyba při generování PNG'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${state.projectName || 'skica'}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);   // hned po click() by stahování na mobilu / Firefoxu zrušilo
    showToast('PNG exportováno');
  }, 'image/png');
}

// ── Dialog ──

/** Otevře dialog pro export obrázku (PNG). */
export function showExportImageDialog() {
  const overlay = document.createElement('div');
  overlay.className = 'input-overlay';
  overlay.innerHTML = `
    <div class="input-dialog">
      <h3>🖼 Export obrazu</h3>
      <label>Formát:</label>
      <select id="expFormat">
        <option value="svg">SVG (vektorový)</option>
        <option value="png">PNG (rastrový)</option>
      </select>
      <div id="pngOptions">
        <label>Rozlišení PNG:</label>
        <select id="expScale">
          <option value="1">1× (standardní)</option>
          <option value="2" selected>2× (vysoké)</option>
          <option value="4">4× (velmi vysoké)</option>
        </select>
      </div>
      <label>Pozadí:</label>
      <select id="expBg">
        <option value="dark">Tmavé (${COLORS.bgDark})</option>
        <option value="white">Bílé</option>
        <option value="transparent">Průhledné</option>
      </select>
      <div class="btn-row">
        <button class="btn-cancel" id="expCancel">Zrušit</button>
        <button class="btn-ok" id="expOk">Exportovat</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const fmtSel = overlay.querySelector('#expFormat');
  const pngOpts = overlay.querySelector('#pngOptions');
  fmtSel.addEventListener('change', () => {
    pngOpts.style.display = fmtSel.value === 'png' ? '' : 'none';
  });

  overlay.querySelector('#expOk').addEventListener('click', () => {
    const format = fmtSel.value;
    const bg = overlay.querySelector('#expBg').value;
    const scale = parseInt(overlay.querySelector('#expScale')?.value || '2');
    overlay.remove();
    if (format === 'svg') {
      exportSVG(bg);
    } else {
      exportPNG(scale, bg);
    }
  });
  overlay.querySelector('#expCancel').addEventListener('click', () => overlay.remove());
  // Propagace keydown prevence
  overlay.querySelectorAll('select').forEach(sel => {
    sel.addEventListener('keydown', e => e.stopPropagation());
  });
}
