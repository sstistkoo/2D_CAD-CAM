// ╔══════════════════════════════════════════════════════════════╗
// ║  Kopírovací hrubování v díře (ops/boreCopy.js + ops/bore.js)   ║
// ╚══════════════════════════════════════════════════════════════╝
// Pravidlo 23, doplněk „Uvnitř (předlitá díra)" (schválil uživatel 7. 12. 2026):
// zrcadlo vnějšího kopírovacího hrubování v ose X; polotovar díry =
// nakreslený polotovar (předlitá díra), jinak předvrtání; tyč se musí vejít
// do AKTUÁLNÍ díry. První verze: soustruh, zprava, Hrub. + ◎ Vnitřní.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { runCamProg } from './helpers/camHeadless.mjs';
import { buildIsoInternalKnife } from '../js/calculators/isoInternalTools.js';
import { boreMirrorState } from '../js/calculators/cam/ops/bore.js';
import { boreCopyAvailable } from '../js/calculators/cam/ops/boreCopy.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = mkdtempSync(join(tmpdir(), 'skica-bore-copy-'));
const P = (pts) => pts.map(([z, x], i) => ({ id: i + 1, type: i ? 'G1' : 'G0', x, z, r: 0, mode: 'ABS' }));
// Hotová díra: sražení v ústí, ⌀40 do Z−15, schod, ⌀30 do Z−30, dno k ⌀25.
const BORE = [[0, 21], [-1, 20], [-15, 20], [-15, 15], [-30, 15], [-30, 12.5]];
const OUTER = [[0, 30], [-40, 30], [-40, 0]];
const CONNECTED = [...[...BORE].reverse(), ...OUTER];
// Odlitek ⌀64 s předlitou dírou ⌀34 do Z−14 a ⌀26 do Z−32 (napojená na čelo).
const CORED = [[-32, 13], [-14, 13], [-14, 17], [1, 17], [1, 32], [-41, 32], [-41, 0]];

const bar16 = buildIsoInternalKnife('BCL', { bar: 16 }).tool;
const base = {
  mode: 'RADIUS', speed: 180, feed: 0.2, depthOfCut: 1.5, retractDistance: 1, allowanceX: 0.3, allowanceZ: 0.1,
  noStepRoughing: true, stockMode: 'casting', safeX: 50, safeZ: 5, controlSystem: 'sinumerik', ...bar16,
  boreActive: true, boreSource: 'cad', borePreDiameter: 25, borePreDepth: 35, roughingStrategy: 'copy',
};
const state = (over = {}, stock = CORED) => ({ __camprog: 1, params: { ...base, ...over }, contourPoints: P(CONNECTED), stockPoints: P(stock) });

/** Pohyby těla vyvrtávání { x (poloměr), z, g }. */
function moves(gcode) {
  const out = [];
  let x = null, z = null, on = false;
  for (const l of gcode.split('\n')) {
    if (l.includes('VYVRTAVANI')) on = true;
    if (!on) continue;
    if (/\bM30\b/.test(l)) break;
    const code = l.split(/[;(]/)[0];
    const mx = code.match(/X(-?\d*\.?\d+)/), mz = code.match(/Z(-?\d*\.?\d+)/), mg = code.match(/\bG0?([0-3])\b/);
    if (mx) x = parseFloat(mx[1]);
    if (mz) z = parseFloat(mz[1]);
    if (mg && (mx || mz)) out.push({ x, z, g: +mg[1] });
  }
  return out;
}
/** Poloměr stěny hotové díry ve skutečném Z (bez sražení). */
const wallR = (z) => (z > -15 ? 20 : 15);

describe('kopírovací hrubování v díře', () => {
  it('z předlité díry: program se vydá, jede kopírovací průchody a nezajede za stěnu', async () => {
    const r = await runCamProg(state());
    expect(r.gcode).toMatch(/VYVRTAVANI .*KOPIROVACI z predlite diry/);
    expect(r.gcode).not.toMatch(/nevejde/);
    // Varování vnějšího obrysu se při vyvrtávání neukazují (uživatel 7. 12. 2026).
    const outer = (r.errors || []).filter((e) => e && e.type === 'warning' && !/^Vyvrtávání/.test(e.msg));
    expect(outer).toEqual([]);
    const m = moves(r.gcode);
    const cuts = m.filter((q) => q.g === 1 && q.z < -0.5 && q.z > -30);
    expect(cuts.length).toBeGreaterThan(10);
    // Střed nosu nejvýš na stěně − přídavek − rε.
    const rN = parseFloat(bar16.toolRadius) || 0;
    for (const q of cuts) expect(q.x).toBeLessThanOrEqual(wallR(q.z) - base.allowanceX - rN + 0.02);
    // Rychloposuvy v díře nejdál u osy předlité díry (nikdy šikmo přes stěnu).
    for (const q of m.filter((q) => q.g === 0 && q.z < -0.5)) expect(q.x).toBeLessThan(21);
  }, 120000);

  it('zrcadlový svět = vnější kopírovací hrubování bez porušení pravidel', () => {
    const S = state();
    S.zLimits = {};
    const { g, S2 } = boreMirrorState(S);
    expect(g.cored).toBe(true);
    expect(S2.params.roughingStrategy).toBe('copy');
    // Kontrola pravidel měří u vyvrtávání sama v zrcadle (scripts/lib/camRuleBore.mjs).
    const file = join(TMP, 'cored.camprog');
    writeFileSync(file, JSON.stringify(state()));
    const out = execFileSync(process.execPath, [join(ROOT, 'scripts/cam_rules_check.mjs'), file], { encoding: 'utf8', maxBuffer: 1 << 24 });
    expect(out).toMatch(/kopírovací z předlité díry .* měřeno v zrcadle díry/);
    expect(out).toMatch(/CELKEM porušení: 0/);
  }, 120000);

  it('podélné vyvrtávání předlitou díru nebere (beze změny, z předvrtání)', async () => {
    const r = await runCamProg(state({ roughingStrategy: 'longitudinal' }));
    expect(r.gcode).toMatch(/VYVRTAVANI .* z predvrtani/);
  }, 120000);

  it('předlitá díra mělčí než hotová: nevydá se a řekne proč', async () => {
    const r = await runCamProg(state({}, [[-20, 13], [-14, 13], [-14, 17], [1, 17], [1, 32], [-41, 32], [-41, 0]]));
    expect(r.gcode).toMatch(/nesahá do hloubky díry/);
    expect(moves(r.gcode).filter((q) => q.g === 1).length).toBe(0);
  }, 120000);

  it('přepínač ≈ Kopírovací pro hrubování díry (zprava i zleva, soustruh i karusel), ne pro jen dokončení', () => {
    expect(boreCopyAvailable(base)).toBe(true);
    expect(boreCopyAvailable({ ...base, roughingSide: 'left' })).toBe(true);
    expect(boreCopyAvailable({ ...base, machineStructure: 'carousel', carouselAlongX: false })).toBe(true);
    expect(boreCopyAvailable({ ...base, finishOnly: true })).toBe(false);
    expect(boreCopyAvailable({ ...base, boreActive: false })).toBe(false);
  });

  /** Tělo hrubování (od hlavičky po konec programu) bez čísel bloků. */
  const roughBody = (g) => g.slice(g.indexOf('HRUBOVANI'), g.indexOf('M30')).split('\n').map((l) => l.replace(/^N\d+\s+/, ''));

  it('zleva = zrcadlo zprava v Z (díl, polotovar i program)', async () => {
    const fz = (a) => a.map(([z, x]) => [-z, x]);
    const left = { __camprog: 1, params: { ...base, roughingSide: 'left', safeZ: -5 },
      contourPoints: P([...[...fz(BORE)].reverse(), ...fz(OUTER)]), stockPoints: P(fz(CORED)) };
    const r = await runCamProg(state());
    const l = await runCamProg(left);
    expect(l.gcode).toMatch(/KOPIROVACI z predlite diry/);
    const negZ = (s) => s.replace(/Z(-?)(\d*\.?\d+)/g, (_, m, v) => (Number(v) === 0 ? `Z${v}` : `Z${m ? '' : '-'}${v}`));
    expect(roughBody(l.gcode)).toEqual(roughBody(r.gcode).map(negZ));
  }, 120000);

  it('karusel bez Po X = tentýž program jako soustruh (díra je tentýž svět)', async () => {
    const r = await runCamProg(state());
    const c = await runCamProg(state({ machineStructure: 'carousel', carouselAlongX: false }));
    expect(c.gcode).toMatch(/KOPIROVACI z predlite diry/);
    expect(roughBody(c.gcode)).toEqual(roughBody(r.gcode));
  }, 120000);
});
