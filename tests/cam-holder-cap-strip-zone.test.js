// ╔══════════════════════════════════════════════════════════════╗
// ║  Polygon: pás před kotvou zanoření posunutou držákem se hlásí  ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Audit CAM 28. 11. 2026 (zbytek na dně, údolí Z145–195): vjezd vrstvy na
// hranici úseku se posune na kotvu, kam se vejde držák (`holderEntryCapZ`).
// Polygon pás mezi hranicí a kotvou zahodí — dřív bez zóny i bez varování.
// Teď ho `capStripZone` (ops/long/skipZones.js) přidá k zónám držáku a
// varování „NEOBROBENO" ho nese. G-kód beze změny.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { runCamProg } from './helpers/camHeadless.mjs';
import { capStripZone } from '../js/calculators/cam/ops/long/skipZones.js';

const here = dirname(fileURLToPath(import.meta.url));
const load = (p) => JSON.parse(readFileSync(join(here, p), 'utf8'));

describe('capStripZone', () => {
  it('zapíše jen část pásu, kde nad hloubkou stojí polotovar', () => {
    const out = [];
    // polotovar nad X10 jen v Z 5…12
    capStripZone(out, (z) => (z >= 5 && z <= 12 ? 15 : 8), 0.5, 0, 20, 10);
    expect(out).toEqual([{ zLo: 5, zHi: 12, x: 10 }]);
  });
  it('pás kratší než 1 mm ani vzduch nezapíše', () => {
    const out = [];
    capStripZone(out, () => 8, 0.5, 0, 20, 10);
    capStripZone(out, (z) => (z === 3 ? 15 : null), 0.5, 0, 20, 10);
    expect(out).toEqual([]);
  });
});

describe('polygon: údolí za bossem (polygon-section2-ramp-chain)', () => {
  it('varování NEOBROBENO nese pás X11,73 od konce řetězu ramp k bossu Z195', async () => {
    const r = await runCamProg(load('fixtures/cam-cases/polygon-section2-ramp-chain.camprog'));
    const w = r.errors.find(e => e && typeof e === 'object' && /NEOBROBENO/.test(e.msg));
    expect(w && Array.isArray(w.zones)).toBe(true);
    expect(w.zones.some(q => Math.abs(q.x - 11.73) < 0.05 && q.zLo < 157 && q.zHi > 194)).toBe(true);
  }, 120000);
});
