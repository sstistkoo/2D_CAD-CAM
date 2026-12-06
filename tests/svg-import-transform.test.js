// @vitest-environment happy-dom
// Import SVG 6. 12. 2026: atribut transform, <ellipse>, eliptický oblouk A, bulges Bézierovy kontury.
import { describe, it, expect } from 'vitest';
import { parseSVGDocument, parseSVGTransform, transformWorldObject } from '../js/storage/svgImport.js';
import { parseSVGPath } from '../js/storage/svgPath.js';

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const near = (a, b) => expect(a).toBeCloseTo(b, 6);

describe('import SVG – transform', () => {
  it('translate na <g> posune vnořené objekty (Y výkresu je obrácená)', () => {
    const [c] = parseSVGDocument(svg('<g transform="translate(10,20)"><circle cx="1" cy="2" r="3"/></g>'));
    expect(c.type).toBe('circle');
    near(c.cx, 11); near(c.cy, -22); near(c.r, 3);
  });

  it('vnořené transformace se skládají (rodič × dítě)', () => {
    const [l] = parseSVGDocument(svg('<g transform="translate(100 0)"><line x1="0" y1="0" x2="1" y2="0" transform="scale(10)"/></g>'));
    near(l.x1, 100); near(l.x2, 110); near(l.y1, 0); near(l.y2, 0);
  });

  it('rotate(90) otočí úsečku a zachová oblouk jako oblouk se správným směrem', () => {
    const [l] = parseSVGDocument(svg('<line x1="0" y1="0" x2="10" y2="0" transform="rotate(90)"/>'));
    near(l.x2, 0); near(l.y2, -10);   // SVG (0,10) → svět (0,−10)
    const arc = { type: 'arc', cx: 0, cy: 0, r: 5, startAngle: 0, endAngle: Math.PI / 2, ccw: true };
    const t = transformWorldObject(arc, parseSVGTransform('rotate(90)'));
    expect(t.type).toBe('arc');
    expect(t.ccw).toBe(true);
    // SVG rotate(90) = ve světě otočení o −90°
    near(Math.cos(t.startAngle), Math.cos(-Math.PI / 2)); near(Math.sin(t.startAngle), -1);
  });

  it('zrcadlo scale(-1,1) obrátí směr oblouku i znaménko bulges', () => {
    const m = parseSVGTransform('scale(-1 1)');
    const arc = transformWorldObject({ type: 'arc', cx: 0, cy: 0, r: 1, startAngle: 0, endAngle: 1, ccw: true }, m);
    expect(arc.ccw).toBe(false);
    const pl = transformWorldObject({ type: 'polyline', vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }], bulges: [0.5], closed: false }, m);
    expect(pl.bulges).toEqual([-0.5]);
  });

  it('nerovnoměrné měřítko: kružnice → uzavřená kontura elipsy', () => {
    const [e] = parseSVGDocument(svg('<circle cx="0" cy="0" r="1" transform="scale(2,1)"/>'));
    expect(e.type).toBe('polyline');
    expect(e.closed).toBe(true);
    expect(e.bulges.length).toBe(e.vertices.length);
    near(Math.max(...e.vertices.map(v => v.x)), 2);
    near(Math.max(...e.vertices.map(v => v.y)), 1);
  });

  it('otočený obdélník → uzavřená kontura, posunutý zůstane obdélníkem', () => {
    const [r1] = parseSVGDocument(svg('<rect x="0" y="0" width="4" height="2" transform="translate(1 1)"/>'));
    expect(r1).toMatchObject({ type: 'rect' });
    near(r1.x1, 1); near(r1.x2, 5); near(r1.y1, -3); near(r1.y2, -1);
    const [r2] = parseSVGDocument(svg('<rect x="0" y="0" width="4" height="2" transform="rotate(30)"/>'));
    expect(r2.type).toBe('polyline');
    expect(r2.vertices.length).toBe(4);
  });

  it('matrix() a skewX() se načtou', () => {
    expect(parseSVGTransform('matrix(1 2 3 4 5 6)')).toEqual([1, 2, 3, 4, 5, 6]);
    const m = parseSVGTransform('skewX(45)');
    near(m[2], 1);
  });
});

describe('import SVG – elipsa a eliptický oblouk', () => {
  it('<ellipse> → kontura, se stejnými poloosami → kružnice', () => {
    const [e, c] = parseSVGDocument(svg('<ellipse cx="10" cy="0" rx="5" ry="2"/><ellipse cx="0" cy="0" rx="3" ry="3"/>'));
    expect(e.type).toBe('polyline');
    near(Math.max(...e.vertices.map(v => v.x)), 15);
    near(Math.min(...e.vertices.map(v => v.y)), -2);
    expect(c).toMatchObject({ type: 'circle', r: 3 });
  });

  it('A s rx ≠ ry jde po elipse a končí v cílovém bodě', () => {
    const [pl] = parseSVGPath('M 10 0 A 10 5 0 0 1 -10 0');
    expect(pl.type).toBe('polyline');
    const v = pl.vertices;
    near(v[0].x, 10); near(v.at(-1).x, -10);
    // půlelipsa přes kladné SVG y (sweep 1) → svět y záporné, vrchol −5
    near(Math.min(...v.map(p => p.y)), -5);
    expect(pl.bulges.length).toBe(v.length - 1);
  });

  it('Bézierova kontura má n − 1 hodnot bulges', () => {
    const [pl] = parseSVGPath('M 0 0 C 0 10 10 10 10 0');
    expect(pl.bulges.length).toBe(pl.vertices.length - 1);
  });
});
