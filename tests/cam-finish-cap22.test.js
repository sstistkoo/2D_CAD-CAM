// Pravidlo 22 (30. 11. 2026): dokončování ubere v průměru nejvýš 2× přídavek.
// `chipThickness` = úběr ÷ (délka + šířka stopy napříč pohybem) — sdílí ho
// generátor (přepínač finishCapAllowance) i kontrola P22.
import { describe, it, expect } from 'vitest';
import { chipThickness, makeFinCap22 } from '../js/calculators/cam/ops/finishCap22.js';
import { StockModel } from '../js/geom/geomCore.js';

const R = 10;
const circle = Array.from({ length: 64 }, (_, k) => ({ x: R * Math.cos(2 * Math.PI * k / 64), z: R * Math.sin(2 * Math.PI * k / 64) }));
const rect = (x0, x1, z0, z1) => [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];

describe('chipThickness', () => {
  it('dlouhý pohyb ≈ úběr ÷ délka', () => {
    // 100 mm podél, slupka 0,5 mm: úběr ≈ 0,5 · (100 + 20)
    const t = chipThickness(0.5 * 120, [{ x: 0, z: 100 }, { x: 0, z: 0 }], circle);
    expect(t).toBeCloseTo(0.5, 2);
  });
  it('krátký nájezd širokým nosem nevyjde jako tlustá tříska', () => {
    // Nájezd 2,8 mm, nos R10 sebere slupku 0,5 mm celou šířkou (≈ 20 mm)
    const t = chipThickness(0.5 * 20, [{ x: 2, z: 2 }, { x: 0, z: 0 }], circle);
    expect(t).toBeLessThan(0.5 + 1e-9);
    expect(10 / Math.hypot(2, 2)).toBeGreaterThan(3);   // „úběr ÷ délka" by hlásil 3,5 mm
  });
});

describe('makeFinCap22', () => {
  // Díl X ≤ 20, po hrubování zbyl materiál do X 20,5 (přídavek 0,5) a mezi
  // Z 40–60 navíc schod do X 24.
  const part = rect(-1, 20, -50, 150);
  const stock = new StockModel([[
    { x: -1, z: -50 }, { x: 20.5, z: -50 }, { x: 20.5, z: 40 }, { x: 24, z: 40 },
    { x: 24, z: 60 }, { x: 20.5, z: 60 }, { x: 20.5, z: 150 }, { x: -1, z: 150 },
  ]]);
  const cap = Math.max(2 * 0.5, 0.5) + 0.2;
  const path = (z1, z2) => [{ x: 30, z: z1 }, { x: 30, z: z2 }];   // střed nosu = 20 + R

  it('úsek po přídavku projde, úsek přes schod 4 mm ne', () => {
    const c = makeFinCap22({ rapidStock: stock, rapidFoot: circle, partLoop: part, cap });
    expect(c.over(path(140, 80))).toBe(false);
    expect(c.over(path(70, 30))).toBe(true);
  });
  it('bez modelu nebo nástroje nic nehlídá', () => {
    expect(makeFinCap22({ rapidStock: null, rapidFoot: circle, partLoop: part, cap })).toBeNull();
  });
});
