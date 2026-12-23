// Průchod nožů s jinými parametry než výchozími (19. 12. 2026): odlitek
// v 10 úsecích s ap 2,5 a přídavkem X/Z 0,5 (výchozí průchod má ap 4, přídavek 0).
// Úsek 6 zleva, nůž VJ — kapsa Z 138…205 se dnem X 6,744 / 8,743:
//  - dobrání kapsy („kapsa bez schodků") mělo nájezd ořízlý obálkou držáku až
//    na dno u Z 149,146; vrstvy tam začaly rampou od hranice rozsahu až za ním,
//    takže emise sjela svisle 13 mm do odlitku (`G1 X10.243`, P6) a držák
//    narazil do zbytku u meze rozsahu (2× 26,6 mm²) — ops/long/pocketCornerBuried.js
//    `dropBuriedEntryPrefix`;
//  - uzavírací krok po svahu (ops/long/slopeTail.js) jel X 8,264 po celém dně,
//    které průchod kapsy právě vzal o 0,02 mm hlouběji (P5, 36,7 mm).
// Úsek 9 DN: dva uzavírací kroky z různých vrstev na téže hloubce X 20,747
// (druhý vzduchem). Úsek 5 TG: krok na dno údolí, které už prošel dojezd po
// oblouku G2 (takenBefore bral oblouk tětivou), a zbytek za límcem nad X max
// bez varování (ops/long/xMaxCrest.js).
// Úsek 2 nR3: výstup po stěně 3,1 mm, který ubere jen cíp po nosu předchozí
// vrstvy (0,02 mm²), se nejede (roughEmit.js `leadOutRestInAir`, práh P5).
// Úsek 8 VJ: rampa z povrchu odlitku začínala pod dnem mělčí vrstvy
// (`G1 X16.925` 90°, ops/long/entryRamp.js `underCutFloor`) a vrstva X 9,739
// jela znovu po uzavíracím kroku na téže hloubce (slopeTail.js `dropSameDepthLayers`).
// Úsek 1 čelně: vypuklý roh čela a válce X 9,117 objížděl průsečíkem offsetů
// (0,35 mm v rohu) — oblouk kolem vrcholu (ops/face/convexCorners.js); 45°
// mezní čára u nR5 se nezaobluje. Úsek 1 čelně DN: výjezd poslední vrstvy po přímce
// příjezdu rychloposuvem (gcodeEmit `liftClearLine`); úsek 5 DN: vrstva celá ve
// vzduchu až k dojezdu začíná rychloposuvem u konce (face/rapidStartLower.js).
// Úsek 6 podélně: DN — uzavírací krok nad krokem končícím o 1 mm dřív (šikmá
// mez) naváže rampou (slopeTail.js); nR3 — vrstvu na schodu zastíní dojezd
// další vrstvy, mezera 0,01 mm mezi tělem a dojezdem (rule7FloorJoin.js `lowXAt`).
// Úsek 3: klín u konce rozsahu Z, kam destička kvůli přesahu před nos nesmí
// (ops/long/rangeEndWedge.js, pravidlo 16); úsek 5 CB: roh za límcem 0,26 mm
// (xMaxCrest.js práh 0,1). Úsek 6 RD: první hloubka mřížky nad skutečným
// polotovarem vynechaná, další brala 2,552 mm — mřížka se posune (rule7Layers.js).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { partProg } from '../scripts/lib/camRuleParts.mjs';
import { runCamProg } from './helpers/camHeadless.mjs';
import { validateToolpath } from '../js/calculators/cam/collisionValidator.js';
import { buildIsoKnife } from '../js/calculators/isoToolCatalog.js';
import { buildNarrowKnife } from '../js/calculators/narrowHolders.js';

const PROJ = join(__dirname, 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog');

function part(u, id, face = false) {
  const prog = JSON.parse(readFileSync(PROJ, 'utf8'));
  for (const o of prog.opParts) Object.assign(o.params, { depthOfCut: 2.5, allowanceX: 0.5, allowanceZ: 0.5 });
  const q = partProg(prog, u);
  const k = id === 'nR3' || id === 'nR5' ? buildNarrowKnife({ kind: 'round', radius: +id.slice(2) }) : buildIsoKnife(id, {});
  q.params = { ...q.params, ...k.tool, toolName: k.name, ...(face ? { roughingStrategy: 'face' } : {}) };
  return q;
}

describe('průchod nožů ap 2,5 + přídavek 0,5: úsek 6 nožem VJ', () => {
  let run = null;
  const getRun = async () => (run ??= await runCamProg(part(6, 'VJ')));

  it('dobrání kapsy nesjíždí do odlitku a držák nenarazí (validátor, planStock)', async () => {
    const r = await getRun();
    const issues = validateToolpath(r.calcSim.simPath, r.params, r.calcSim.stockPathSegments,
      { planStock: true, backside: true });
    expect(issues.map(i => ({ k: i.kind, x: +(i.x || 0).toFixed(2), z: +(i.z || 0).toFixed(2), a: +(i.area || 0).toFixed(2) }))).toEqual([]);
    const L = String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
    expect(L.some(l => /^G1 X10\.243 F/.test(l)), 'svislý sjezd na X10.243').toBe(false);
  }, 120000);

  it('uzavírací krok nad dnem kapsy, které už jel hlubší průchod, se nevydá', async () => {
    const { calc } = await getRun();
    const deep = calc.passes.filter(p => p.type === 'long' && Math.abs(p.x - 8.244) < 0.005 && !p.pocketClean);
    expect(deep.length).toBeGreaterThan(0);
    expect(calc.passes.some(p => p.type === 'long' && p.slopeTail && Math.abs(p.x - 8.264) < 0.005)).toBe(false);
  }, 120000);
});

describe('průchod nožů ap 2,5 + přídavek 0,5: uzavírací krok po svahu a X max', () => {
  it('úsek 9 DN: na hloubce X 20,747 jen jeden uzavírací krok', async () => {
    const { calc } = await runCamProg(part(9, 'DN'));
    const tails = calc.passes.filter(p => p.type === 'long' && p.slopeTail && Math.abs(p.x - 20.747) < 0.005);
    expect(tails.length).toBe(1);
  }, 120000);

  it('úsek 5 TG: krok na dno údolí po dojezdu obloukem se nevydá; zbytek za límcem nahlášen', async () => {
    const r = await runCamProg(part(5, 'TG'));
    expect(r.calc.passes.some(p => p.type === 'long' && p.slopeTail && Math.abs(p.x - 20.747) < 0.005)).toBe(false);
    const w = (r.errors || []).find(e => e && /^📐 X max \(pravidlo 12\): za vrškem/.test(e.msg));
    expect(w, 'varování za vrškem nad X max').toBeTruthy();
    expect(w.zones.some(z => z.zLo < -7 && z.zHi > -7.5)).toBe(true);
  }, 120000);
});

describe('průchod nožů ap 2,5 + přídavek 0,5: dojezd a vjezd u svahu', () => {
  it('úsek 2 nR3: výstup po stěně, který nic neubere, se nejede', async () => {
    const r = await runCamProg(part(2, 'nR3'));
    const L = String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
    expect(L.some(l => /^G1 X41\.686 Z141\.133/.test(l)), 'dojezd vrstvy X 39,73').toBe(true);
    expect(L.some(l => /^G1 X42\.230 Z138\.083/.test(l)), 'výstup po stěně vzduchem').toBe(false);
  }, 120000);

  it('úsek 8 VJ: rampa nezačíná pod dnem mělčí vrstvy; X 9,739 jen jednou', async () => {
    const r = await runCamProg(part(8, 'VJ'));
    const L = String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
    expect(L.some(l => /^G1 X16\.925 F/.test(l)), 'svislý sjezd pod dno vrstvy X 17,239').toBe(false);
    const ramp = r.calc.passes.find(p => p.type === 'long' && Math.abs(p.x - 14.739) < 0.005 && p.ramp);
    expect(ramp.ramp.x0).toBeGreaterThan(17.2);
    expect(r.calc.passes.filter(p => p.type === 'long' && Math.abs(p.x - 9.739) < 0.005).length).toBe(1);
  }, 120000);
});

describe('průchod nožů ap 2,5 + přídavek 0,5: úsek 1 čelně, vypuklé rohy', () => {
  it('CL: vrstva Z 346,432 dojede k oblouku kolem rohu čela a válce', async () => {
    const r = await runCamProg(part(1, 'CL', true));
    const L = String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
    const i = L.findIndex(l => /^G1 X10\.203 F/.test(l));
    expect(i, 'konec vrstvy na oblouku').toBeGreaterThan(0);
    expect(L[i + 1]).toMatch(/^G2 X9\.276 Z346\.889 CR=1\.500/);
  }, 120000);

  it('nR5: 45° mezní čára u rohu X 50,081 zůstává (nezaobluje se)', async () => {
    const r = await runCamProg(part(1, 'nR5', true));
    const L = String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
    // 22. 12. 2026: pás hustších vrstev podle stopy nástroje (roundShoulderLayers.js) — rozteč 2,188, dřív 2,143.
    expect(L.some(l => /^G1 X53\.752 Z216\.745/.test(l))).toBe(true);
  }, 120000);
});

describe('průchod nožů ap 2,5 + přídavek 0,5: čelně DN', () => {
  it('úsek 1: výjezd poslední vrstvy po přímce příjezdu rychloposuvem; vrstvy pásu značené', async () => {
    const r = await runCamProg(part(1, 'DN', true));
    expect(String(r.gcode)).not.toMatch(/G1 X66\.180 F[\d.]+ ; Výjezd materiálem posuvem/);
    expect(r.calc.passes.some(p => p.type === 'face' && p.edgeChipBand)).toBe(true);
  }, 120000);

  it('úsek 5: vrstva Z 73,25 začíná rychloposuvem u konce (dojezd po oblouku)', async () => {
    const r = await runCamProg(part(5, 'DN', true));
    const L = String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
    const i = L.findIndex(l => /^G1 X25\.407 F/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L[i - 1]).toMatch(/^G0 X26\.5/);
  }, 120000);
});

describe('průchod nožů ap 2,5 + přídavek 0,5: úsek 6 podélně, tenké vrstvy', () => {
  it('DN: uzavírací krok X 10,245 navazuje rampou na krok X 8,264 (bez tenké vrstvy po celé délce)', async () => {
    const r = await runCamProg(part(6, 'DN'));
    const L = String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
    expect(L.some(l => /^G1 Z190\.584/.test(l)), 'krok X 10,245 až do Z 190,584').toBe(false);
    const i = L.findIndex(l => /^G1 X10\.245 Z164\.584/.test(l));
    expect(i).toBeGreaterThan(0);
    expect(L.slice(i + 1, i + 4).some(l => /^G1 X8\.264 Z166\.584/.test(l))).toBe(true);
  }, 120000);

  it('nR3: vrstva na schodu X 33,876 vypadne — plošinu vezme dojezd vrstvy X 33,173', async () => {
    const r = await runCamProg(part(6, 'nR3'));
    expect(r.calc.passes.some(p => p.type === 'long' && Math.abs(p.x - 33.876) < 0.005)).toBe(false);
    expect(String(r.gcode)).toMatch(/G1 X33\.856 Z204\.050/);
  }, 120000);
});

describe('průchod nožů ap 2,5 + přídavek 0,5: hlášení zbytku u mezí rozsahu', () => {
  it('úsek 3 DN: klín u konce rozsahu Z (pravidlo 16) se nahlásí se zónou', async () => {
    const r = await runCamProg(part(3, 'DN'));
    const w = (r.errors || []).find(e => e && /^Konec 📐 rozsahu Z \(pravidlo 16\)/.test(e.msg));
    expect(w, 'varování u konce rozsahu').toBeTruthy();
    expect(w.zones.some(q => q.zLo < 42.5 && q.zHi > 45)).toBe(true);
  }, 120000);

  it('úsek 3 CL: vrstvy dojedou ke konci rozsahu — bez varování', async () => {
    const r = await runCamProg(part(3, 'CL'));
    expect((r.errors || []).some(e => e && /^Konec 📐 rozsahu Z/.test(e.msg))).toBe(false);
  }, 120000);

  it('úsek 5 CB: roh u čela polotovaru za límcem (0,26 mm) hlásí X max', async () => {
    const r = await runCamProg(part(5, 'CB'));
    const w = (r.errors || []).find(e => e && /^📐 X max \(pravidlo 12\): za vrškem/.test(e.msg));
    expect(w && w.zones.some(q => q.zLo < -7.9 && q.zHi > -8.1)).toBe(true);
  }, 120000);
});

describe('průchod nožů ap 2,5 + přídavek 0,5: úsek 6 kulatá R6, první vrstva pod vynechanou', () => {
  it('RD: mřížka se posune nahoru, první vrstva X 49,531 místo X 48,673 (tříska ≤ ap)', async () => {
    const r = await runCamProg(part(6, 'RD'));
    const L = String(r.gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
    expect(L.some(l => /^G0 X49\.531$/.test(l))).toBe(true);
    expect(L.some(l => /^G0 X48\.673$/.test(l))).toBe(false);
  }, 120000);
});

describe('průchod nožů ap 2,5 + přídavek 0,5: zrcadlo čelně', () => {
  it('úsek 2 R6 čelně: zleva týž příjezd vrstvy Z ∓120,603 jako zprava (vzorek na stěně zbytku)', async () => {
    const { mirrorConverter } = await import('../scripts/lib/camSweepMirror.mjs');
    const toMirror = await mirrorConverter(join(__dirname, '..'));
    const R = part(2, 'RD', true);
    const L = toMirror(R);
    const lines = async (q, z) => {
      const g = String((await runCamProg(q)).gcode).split('\n').map(l => l.replace(/^N\d+\s*/, '').trim());
      const i = g.findIndex(l => l === `G0 Z${z}`);
      return g.slice(i + 1, i + 3);
    };
    const a = await lines(R, '120.603'), b = await lines(L, '-120.603');
    expect(a.length).toBe(2);
    expect(b.map(l => l.replace('Z-', 'Z').replace('G3 ', 'G2 '))).toEqual(a);
  }, 240000);
});
