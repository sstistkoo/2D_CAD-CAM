// Výměna nástroje cyklem výrobce stroje `L6("jméno")` (Sinumerik, parametr
// toolChangeL6; karusel uživatele 3. 12. 2026). Najetí G75 a STOPRE zůstávají,
// místo `T="…" D1 M6` je L6. Dráhy se nesmí změnit, kontrola NC musí L6 brát
// jako volání nástroje a převod/spojování ho musí poznat.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runCamProg } from './helpers/camHeadless.mjs';
import { toolCallWord, parseToolCall, convertToolCallLine } from '../js/calculators/cam/toolCall.js';
import { classifyHeaderLine } from '../js/calculators/cam/gcodeMerge.js';
import { checkNcProgram } from '../js/calculators/ncCheck.js';
import { buildLiveBlock } from '../js/calculators/cam/live/liveGcode.js';

const base = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'cam', 'part-1.camprog'), 'utf8'));
const toolMagazine = [{ slot: 3, name: 'HRUBOVAK' }, { slot: 5, name: 'DOKONCOVAK' }];
const code = (l) => l.replace(/^\s*N\d+\s*/, '').replace(/;.*$/, '').trim();

describe('L6 – slovo volání nástroje', () => {
  it('toolCallWord / parseToolCall', () => {
    expect(toolCallWord('sinumerik', { name: 'PART_PROBE' }, { l6: true })).toBe('L6("PART_PROBE")');
    expect(toolCallWord('sinumerik', { name: 'PART_PROBE' })).toBe('T="PART_PROBE" D1 M6');
    // Fanuc/Heidenhain L6 neznají – volba se jich netýká.
    expect(toolCallWord('fanuc', { num: 5 }, { l6: true })).toBe('T0505');
    expect(parseToolCall('N120 L6("PART_PROBE") ; výměna')).toMatchObject({ name: 'PART_PROBE', match: 'L6("PART_PROBE")' });
    // Zakomentované předvolání není volání nástroje.
    expect(parseToolCall(';L_TOOL_PRECALL("PART_PROBE")')).toBeNull();
  });

  it('převod mezi systémy: L6 ↔ T číslem', () => {
    expect(convertToolCallLine('L6("DOKONCOVAK")', 'fanuc', toolMagazine)).toBe('T0505');
    expect(convertToolCallLine('T0505', 'sinumerik', toolMagazine, { l6: true })).toBe('L6("DOKONCOVAK")');
  });

  it('spojování částí: L6 je výměna nástroje', () => {
    expect(classifyHeaderLine('L6("HRUBOVAK")').map(([k]) => k)).toContain('tool');
  });

  it('poháněné nástroje: L6 místo T="…" D1 M6', () => {
    const prms = { controlSystem: 'sinumerik', mode: 'DIAMON', safeX: 300, safeZ: 200, toolChangeL6: true,
      liveOps: [{ id: 1, kind: 'drill', on: true, name: 'Vrtání', toolName: 'VRTAK8', toolNo: 7, d: 8, depth: 10, x: 0, z: 0 }] };
    const out = buildLiveBlock(prms).join('\n');
    if (out.includes('VRTAK8')) {
      expect(out).toMatch(/L6\("VRTAK8"\)/);
      expect(out).not.toMatch(/T="VRTAK8"/);
    }
  });
});

describe('L6 – celý program', () => {
  const run = (l6) => runCamProg({ ...base, toolMagazine,
    params: { ...base.params, controlSystem: 'sinumerik', doFinishing: true, finishingSlot: 1, toolChangeL6: l6 } });

  it('hlavička i výměna na dokončovák: G75 X, G75 Z, STOPRE, L6; bez M6; dráhy beze změny', async () => {
    const [a, b] = await Promise.all([run(true), run(false)]);
    const lines = a.gcode.split('\n').map(code).filter(Boolean);
    expect(lines.some((l) => /\bM0?6\b/.test(l) || /\bT="/.test(l))).toBe(false);
    const calls = lines.filter((l) => /^L6\("/.test(l));
    expect(calls.length).toBeGreaterThanOrEqual(2); // hlavička + dokončovák
    const i = lines.findIndex((l) => l === 'L6("DOKONCOVAK")');
    expect(i).toBeGreaterThan(0);
    expect(lines.slice(i - 3, i).map((l) => l.split(' ').slice(0, 2).map((w, k) => (k ? w[0] : w)).join(' ')))
      .toEqual(['G75 X', 'G75 Z', 'STOPRE']);
    // Simulace jede stejně jako s T="…" D1 M6.
    expect(a.calcSim.simPath).toEqual(b.calcSim.simPath);
    // Kontrola NC: L6 je volání nástroje (žádné „chybí nástroj").
    const sev = checkNcProgram(a.gcode, 'sinumerik').map((f) => f.msg || f.text || String(f));
    expect(sev.filter((m) => /nástroj/i.test(m))).toEqual([]);
  }, 300000);
});
