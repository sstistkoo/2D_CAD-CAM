// Audit 29. 11. 2026 – kód mimo CAM přidaný od minulého auditu.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const meta = new Map();
vi.mock('../js/idb.js', () => ({
  getMeta: vi.fn(async (k) => (meta.has(k) ? meta.get(k) : null)),
  setMeta: vi.fn(async (k, v) => { meta.set(k, v); }),
}));

import { objectExtremes } from '../js/geometry/extremePoints.js';
import { thumbSVG } from '../js/storage/projectThumb.js';
import { UL, carryUnderlay, clearUnderlay } from '../js/underlay/underlayDraw.js';
import { safeEvalMath } from '../js/utils.js';

describe('mocnina × unární mínus', () => {
  it('-2^2 = -4 jako v matematice, exponent se znaménkem funguje', () => {
    expect(safeEvalMath('-2^2')).toBe(-4);
    expect(safeEvalMath('(-2)^2')).toBe(4);
    expect(safeEvalMath('2^-1')).toBe(0.5);
    expect(safeEvalMath('2^3^2')).toBe(512);
    expect(safeEvalMath('3*-2')).toBe(-6);
    expect(safeEvalMath('--5')).toBe(5);
    expect(safeEvalMath('10-2^2')).toBe(6);
  });
});

describe('natočený obdélník', () => {
  // 20 × 10 kolem středu (0,0), natočený o 90° → svisle 20, vodorovně 10
  const rect = { type: 'rect', x1: -10, y1: -5, x2: 10, y2: 5, rotation: Math.PI / 2 };

  it('krajní body berou natočení', () => {
    const e = objectExtremes(rect);
    expect(e.maxX.x).toBeCloseTo(5, 9);
    expect(e.minX.x).toBeCloseTo(-5, 9);
    expect(e.maxY.y).toBeCloseTo(10, 9);
    expect(e.minY.y).toBeCloseTo(-10, 9);
  });

  it('náhled výkresu kreslí natočený obdélník (4 rohy, ne osový box)', () => {
    const svg = thumbSVG({ objects: [{ ...rect, rotation: Math.PI / 4 }] });
    const d = /<path d="([^"]+)"/.exec(svg)[1];
    expect(d.match(/[ML]/g)).toHaveLength(4);
    expect(d).not.toMatch(/[HV]/);
  });
});

describe('fotka podkladu jde s výkresem jen při Uložit jako / přejmenování', () => {
  const photo = { src: 'data:x', w: 1, h: 1, ox: 0, oy: 0, ux: 1, uy: 0, vx: 0, vy: 1, opacity: 0.5, visible: true };
  beforeEach(() => { meta.clear(); UL.u = null; UL.name = null; UL.loading = false; });

  it('Uložit jako z „Bez názvu" fotku přesune (nový výkres ji pak nemá)', async () => {
    UL.u = photo; UL.name = 'Bez názvu';
    meta.set('photoUnderlay:Bez názvu', photo);
    await carryUnderlay('Bez názvu', 'Hřídel');
    expect(UL.name).toBe('Hřídel');
    expect(meta.get('photoUnderlay:Hřídel')).toBe(photo);
    expect(meta.get('photoUnderlay:Bez názvu')).toBeNull();
  });

  it('Uložit jako z pojmenovaného výkresu fotku zkopíruje', async () => {
    UL.u = photo; UL.name = 'A';
    meta.set('photoUnderlay:A', photo);
    await carryUnderlay('A', 'B');
    expect(meta.get('photoUnderlay:A')).toBe(photo);
    expect(meta.get('photoUnderlay:B')).toBe(photo);
  });

  it('přepsání výkresu s fotkou výkresem bez fotky jeho fotku smaže', async () => {
    UL.u = null; UL.name = 'A';
    meta.set('photoUnderlay:B', photo);
    await carryUnderlay('A', 'B');
    expect(meta.get('photoUnderlay:B')).toBeNull();
  });

  it('nový výkres smaže fotku „Bez názvu" (zahozený výkres ji nepředá)', async () => {
    UL.u = photo; UL.name = 'Bez názvu';
    meta.set('photoUnderlay:Bez názvu', photo);
    await clearUnderlay('Bez názvu');
    expect(UL.u).toBeNull();
    expect(meta.get('photoUnderlay:Bez názvu')).toBeNull();
  });

  it('přejmenování neotevřeného výkresu fotku přesune', async () => {
    UL.name = 'Jiný';
    meta.set('photoUnderlay:Stará', photo);
    await carryUnderlay('Stará', 'Nová', true);
    expect(UL.name).toBe('Jiný');
    expect(meta.get('photoUnderlay:Nová')).toBe(photo);
    expect(meta.get('photoUnderlay:Stará')).toBeNull();
  });
});
