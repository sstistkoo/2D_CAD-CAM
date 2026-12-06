// ╔══════════════════════════════════════════════════════════════╗
// ║  Import SVG: dokument → objekty výkresu                        ║
// ╚══════════════════════════════════════════════════════════════╝
// Vyňato ze storage/fileIO.js (6. 12. 2026). Osa Y se otáčí (SVG má Y dolů,
// výkres nahoru): world_y = −svg_y. Parser atributu `d` je v svgPath.js.
//
// 6. 12. 2026: atribut `transform` (matrix/translate/scale/rotate/skewX/skewY,
// i vnořený přes <g>) a element <ellipse>. Dřív se transformace tiše
// ignorovala (Inkscape jimi posouvá celé vrstvy) a elipsa se vynechala.
// Podobnost (posun, otočení, stejné měřítko, zrcadlo) zachová oblouky a
// kružnice; nerovnoměrné měřítko/zkosení je převede na konturu z úseček.

import { parseSVGPath } from './svgPath.js';
import { bulgeToArc } from '../utils.js';

/** Počet úseček na celou elipsu / kružnici převedenou na konturu. */
const ELLIPSE_STEPS = 72;

const IDENTITY = [1, 0, 0, 1, 0, 0];

/** [a b c d e f] × [a b c d e f] (SVG: x' = a·x + c·y + e, y' = b·x + d·y + f). */
function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/** Atribut `transform` → matice (v souřadnicích SVG). */
export function parseSVGTransform(str) {
  let m = IDENTITY;
  if (!str) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let t;
  while ((t = re.exec(str))) {
    const a = (t[2].match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || []).map(Number);
    const rad = (v) => (v || 0) * Math.PI / 180;
    let n = null;
    switch (t[1]) {
      case 'matrix': if (a.length >= 6) n = a.slice(0, 6); break;
      case 'translate': n = [1, 0, 0, 1, a[0] || 0, a[1] || 0]; break;
      case 'scale': { const sx = a.length ? a[0] : 1; n = [sx, 0, 0, a.length > 1 ? a[1] : sx, 0, 0]; break; }
      case 'rotate': {
        const r = rad(a[0]), c = Math.cos(r), s = Math.sin(r);
        n = [c, s, -s, c, 0, 0];
        if (a.length >= 3) n = mul(mul([1, 0, 0, 1, a[1], a[2]], n), [1, 0, 0, 1, -a[1], -a[2]]);
        break;
      }
      case 'skewX': n = [1, 0, Math.tan(rad(a[0])), 1, 0, 0]; break;
      case 'skewY': n = [1, Math.tan(rad(a[0])), 0, 1, 0, 0]; break;
    }
    if (n) m = mul(m, n);
  }
  return m;
}

const isIdentity = (m) => m.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-12);

/** Uzavřená kontura elipsy (svět): střed + vektory poloos u, v. */
function ellipsePolyline(cx, cy, u, v) {
  const vertices = [];
  for (let k = 0; k < ELLIPSE_STEPS; k++) {
    const t = 2 * Math.PI * k / ELLIPSE_STEPS, c = Math.cos(t), s = Math.sin(t);
    vertices.push({ x: cx + u.x * c + v.x * s, y: cy + u.y * c + v.y * s });
  }
  return { type: 'polyline', vertices, bulges: new Array(vertices.length).fill(0), closed: true };
}

/** Body oblouku (bez počátečního) – na převod do kontury z úseček. */
function arcPoints(cx, cy, r, a0, a1, ccw) {
  let sweep = a1 - a0;
  if (ccw) { while (sweep <= 0) sweep += 2 * Math.PI; } else { while (sweep >= 0) sweep -= 2 * Math.PI; }
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / (2 * Math.PI) * ELLIPSE_STEPS));
  const pts = [];
  for (let k = 1; k <= n; k++) {
    const t = a0 + sweep * k / n;
    pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
  }
  return pts;
}

/**
 * Použije matici SVG na objekt ve světových souřadnicích. Svět = SVG se
 * zrcadlenou osou Y, takže matice se konjuguje: W = F·M·F, F = diag(1, −1).
 * Vrací nový objekt (nebo týž při identitě).
 */
export function transformWorldObject(obj, m) {
  if (isIdentity(m)) return obj;
  const [a, b, c, d, e, f] = [m[0], -m[1], -m[2], m[3], m[4], -m[5]];
  const P = (x, y) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
  const V = (x, y) => ({ x: a * x + c * y, y: b * x + d * y });
  const det = a * d - b * c;
  const s = Math.sqrt(Math.abs(det));
  const tol = 1e-9 * Math.max(1, s);
  const similar = det > 0
    ? Math.abs(a - d) < tol && Math.abs(b + c) < tol
    : Math.abs(a + d) < tol && Math.abs(b - c) < tol;
  const angle = (t) => { const w = V(Math.cos(t), Math.sin(t)); return Math.atan2(w.y, w.x); };

  switch (obj.type) {
    case 'line': {
      const p1 = P(obj.x1, obj.y1), p2 = P(obj.x2, obj.y2);
      return { ...obj, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
    }
    case 'circle': {
      const ctr = P(obj.cx, obj.cy);
      if (similar) return { ...obj, cx: ctr.x, cy: ctr.y, r: obj.r * s };
      return ellipsePolyline(ctr.x, ctr.y, V(obj.r, 0), V(0, obj.r));
    }
    case 'arc': {
      const ccw = obj.ccw !== false;
      if (similar) {
        const ctr = P(obj.cx, obj.cy);
        return { ...obj, cx: ctr.x, cy: ctr.y, r: obj.r * s,
          startAngle: angle(obj.startAngle), endAngle: angle(obj.endAngle), ccw: det > 0 ? ccw : !ccw };
      }
      const p0 = { x: obj.cx + obj.r * Math.cos(obj.startAngle), y: obj.cy + obj.r * Math.sin(obj.startAngle) };
      const vertices = [p0, ...arcPoints(obj.cx, obj.cy, obj.r, obj.startAngle, obj.endAngle, ccw)].map(p => P(p.x, p.y));
      return { type: 'polyline', vertices, bulges: new Array(vertices.length - 1).fill(0), closed: false };
    }
    case 'rect': {
      const corners = [[obj.x1, obj.y1], [obj.x2, obj.y1], [obj.x2, obj.y2], [obj.x1, obj.y2]].map(([x, y]) => P(x, y));
      if (Math.abs(b) < tol && Math.abs(c) < tol) {
        const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
        return { ...obj, x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
      }
      return { type: 'polyline', vertices: corners, bulges: [0, 0, 0, 0], closed: true };
    }
    case 'polyline': {
      const src = obj.vertices, n = src.length, bulges = obj.bulges || [];
      const segs = obj.closed ? n : n - 1;
      if (similar || bulges.every(v => !v)) {
        return { ...obj, vertices: src.map(p => P(p.x, p.y)),
          bulges: Array.from({ length: segs }, (_, i) => (bulges[i] || 0) * (det > 0 ? 1 : -1)) };
      }
      // Nepodobná transformace: oblouky kontury → úsečky.
      const out = [{ ...src[0] }];
      for (let i = 0; i < segs; i++) {
        const p1 = src[i], p2 = src[(i + 1) % n];
        const arc = bulges[i] ? bulgeToArc(p1, p2, bulges[i]) : null;
        if (arc) out.push(...arcPoints(arc.cx, arc.cy, arc.r, arc.startAngle, arc.endAngle, arc.ccw));
        else out.push({ ...p2 });
      }
      if (obj.closed) out.pop();   // poslední bod = první
      const vertices = out.map(p => P(p.x, p.y));
      return { ...obj, vertices, bulges: new Array(obj.closed ? vertices.length : vertices.length - 1).fill(0) };
    }
  }
  return obj;
}

function parseSVGPointsList(str) {
  const nums = str.trim().split(/[\s,]+/).map(Number).filter(n => !isNaN(n));
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
  return pts;
}

/** Číselný atribut i s jednotkou („10mm", „5px"); chybějící/neplatný = 0. */
function svgNum(el, name) {
  const v = parseFloat(el.getAttribute(name));
  return Number.isFinite(v) ? v : 0;
}

/** Objekty jednoho elementu ve světě, BEZ jeho transformace. */
function elementObjects(el, tag) {
  switch (tag) {
    case 'line': {
      const x1 = svgNum(el, 'x1'), y1 = -svgNum(el, 'y1');
      const x2 = svgNum(el, 'x2'), y2 = -svgNum(el, 'y2');
      return Math.hypot(x2 - x1, y2 - y1) > 1e-6 ? [{ type: 'line', x1, y1, x2, y2 }] : [];
    }
    case 'circle': {
      const r = svgNum(el, 'r');
      return r > 0 ? [{ type: 'circle', cx: svgNum(el, 'cx'), cy: -svgNum(el, 'cy'), r }] : [];
    }
    case 'ellipse': {
      const rx = svgNum(el, 'rx'), ry = svgNum(el, 'ry');
      if (!(rx > 0 && ry > 0)) return [];
      const cx = svgNum(el, 'cx'), cy = -svgNum(el, 'cy');
      if (Math.abs(rx - ry) < 1e-9) return [{ type: 'circle', cx, cy, r: rx }];
      return [ellipsePolyline(cx, cy, { x: rx, y: 0 }, { x: 0, y: ry })];
    }
    case 'rect': {
      const x = svgNum(el, 'x'), y = svgNum(el, 'y');
      const w = svgNum(el, 'width'), h = svgNum(el, 'height');
      return w > 0 && h > 0 ? [{ type: 'rect', x1: x, y1: -(y + h), x2: x + w, y2: -y }] : [];
    }
    case 'polyline':
    case 'polygon': {
      const pts = parseSVGPointsList(el.getAttribute('points') || '');
      if (pts.length < 2) return [];
      const vertices = pts.map(p => ({ x: p.x, y: -p.y }));
      const closed = tag === 'polygon';
      return [{ type: 'polyline', vertices, bulges: new Array(closed ? vertices.length : vertices.length - 1).fill(0), closed }];
    }
    case 'path':
      return parseSVGPath(el.getAttribute('d') || '');
  }
  return [];
}

/**
 * Text SVG → objekty výkresu. `addObj` dostane každý objekt (doplní id,
 * hladinu, jméno); vrací pole objektů v pořadí dokumentu.
 */
export function parseSVGDocument(svgText, addObj = () => {}) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const objs = [];
  function walk(el, parentM) {
    const tag = (el.tagName || '').toLowerCase().replace(/^svg:/, '');
    // Kořenový <svg> transform nemá (viewBox se zatím neuplatňuje, jako dřív).
    const m = tag === 'svg' ? parentM : mul(parentM, parseSVGTransform(el.getAttribute('transform')));
    if (tag === 'g' || tag === 'svg') {
      for (const child of el.children) walk(child, m);
      return;
    }
    for (const o of elementObjects(el, tag)) {
      const t = transformWorldObject(o, m);
      addObj(t);
      objs.push(t);
    }
  }
  walk(doc.documentElement, IDENTITY);
  return objs;
}
