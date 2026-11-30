// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – výplně a šrafy (objekty `fill`) do exportu SVG        ║
// ╚══════════════════════════════════════════════════════════════╝
//
// PNG kreslí výplně přes canvas (exportImage.js → drawHatch), SVG je do
// 30. 11. 2026 vynechávalo úplně. Tady se zapíšou přímo jako SVG prvky:
//  • plná výplň  → <path> se smyčkami, fill-rule evenodd, průhlednost obj.alpha
//    (výchozí 0,35 jako na plátně),
//  • šrafa       → čáry z hatchSegments() (stejné jako na plátně) ořezané
//    <clipPath> se smyčkami (clip-rule evenodd).
// Souřadnice skupiny jsou ve SVETĚ v mm s obrácenou osou Y: (x, −y). Volající
// ji umístí transformací (Maker.js) nebo vloží tak, jak je (záložní generátor,
// který v (x, −y) kreslí taky).

import { hatchSegments, defaultHatchStep } from '../render/hatch.js';
import { getObjectBounds } from '../render/bounds.js';

const NS = 'http://www.w3.org/2000/svg';
/** Nejmenší rozteč šraf ve vektoru [mm] – hustší se zředí celým násobkem jako na plátně. */
const MIN_STEP_MM = 0.5;
const fmt = (v) => String(Math.round(v * 1000) / 1000);
let clipSeq = 0;

/**
 * @param {Document} doc
 * @param {object[]} objects  už jen viditelné objekty (volající filtruje vrstvy)
 * @returns {{grp: Element, bounds: {minX:number,minY:number,maxX:number,maxY:number}|null}}
 *   bounds ve světě (mm, Y nahoru); null = žádná výplň
 */
export function buildSvgFills(doc, objects) {
  const el = (tag, attrs) => {
    const e = doc.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
    return e;
  };
  const grp = el('g', { id: 'výplně' });
  let bounds = null;
  for (const obj of objects) {
    if (!obj || obj.type !== 'fill' || !Array.isArray(obj.loops)) continue;
    const loops = obj.loops.filter((l) => Array.isArray(l) && l.length >= 3);
    if (!loops.length) continue;
    const d = loops.map((l) => l.map((p, i) => (i ? 'L' : 'M') + fmt(p.x) + ' ' + fmt(-p.y)).join(' ') + ' Z').join(' ');
    const color = obj.color || '#60a5fa';
    const b = getObjectBounds({ ...obj, loops });
    if (b) {
      bounds = bounds
        ? { minX: Math.min(bounds.minX, b.minX), minY: Math.min(bounds.minY, b.minY), maxX: Math.max(bounds.maxX, b.maxX), maxY: Math.max(bounds.maxY, b.maxY) }
        : { ...b };
    }
    if (obj.hatch && b) {
      const h = obj.hatch;
      const id = 'skica-hatch-' + (++clipSeq);
      const clip = el('clipPath', { id });
      clip.appendChild(el('path', { d, 'clip-rule': 'evenodd' }));
      grp.appendChild(clip);
      const angles = h.angle === 'cross' ? [45, 135] : [Number(h.angle) || 45];
      let step = h.step > 0 ? h.step : defaultHatchStep(loops);
      while (step < MIN_STEP_MM) step *= 2;
      const segs = [];
      for (const ang of angles) {
        for (const [p, q] of hatchSegments(b, ang, step)) segs.push(`M${fmt(p.x)} ${fmt(-p.y)}L${fmt(q.x)} ${fmt(-q.y)}`);
      }
      grp.appendChild(el('path', {
        d: segs.join(''), fill: 'none', stroke: color, 'stroke-width': '0.25',
        'stroke-opacity': fmt(Math.max(0.6, obj.alpha ?? 1)), 'clip-path': `url(#${id})`,
      }));
    } else {
      grp.appendChild(el('path', { d, fill: color, 'fill-opacity': fmt(obj.alpha ?? 0.35), 'fill-rule': 'evenodd', stroke: 'none' }));
    }
  }
  return { grp, bounds };
}
