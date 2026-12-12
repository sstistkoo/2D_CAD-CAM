// Odlitek uživatele, průchod nožů 12. 12. 2026, neutrální držák PDNNN (nůž DN).
//  - Úsek 2: rampa z čerstvé kotvy u hranice úseku nehlídala držák — zadní
//    část vjela do čela polotovaru za hranicí (28 mm², po posunu z klínu
//    15 mm²) a úvod šel 8,5 mm posuvem vzduchem (pravidla 2 a 5).
//    ops/long/anchorRampFit.js.
//  - Úsek 5: vrstvy X 11,57 a 8,58 v údolí Z 83…96 končily přední částí
//    držáku v levém svahu (1,3 a 7 mm²); zkrácení konce (frontHolderEnd.js)
//    je vynechalo, protože na ně navazovalo zanoření v kapse (pravidlo 2).
//  - Úsek 5: dojezd uzavíracího kroku (nextX = −∞) sjel přes límec po
//    hraniční čáře z X 31,57 na X 15,18 a vzal trojúhelník před čelem dílu
//    naráz (tříska 12,1 mm při ap 4, pravidlo 3). leadOutHead.js
//    `capLeadOutDescent`: sestup nejvýš o ap, zbytek vezme řetěz ramp.
//  - Úsek 5 (DN i VJ): klín u stěny pod rampou (slopeTail.js `wallLeadIns`),
//    dno u stěny za vrstvou (`wallLeadOut`) a první vrstva pod 📐 X max bez
//    dojezdu (roughLong `prevX` = strop pásu). Dojezd nesmí spárovat kusy přes
//    hrb, na jehož vrchol nevyjede (humpOrder.js) — jinak tříska 6 mm (VJ).
//  - Úsek 5 nožem PCLNR: celý úsek bez průchodu. Vynechaný otevřený vjezd
//    si zapsal „roh sjetý rampou" a kapsa za hrbem kvůli němu potlačila
//    emisi (openPass.js `rampedCorner`); nájezd kapsy pak začínal v
//    materiálu (kolmý zápich, pocketPass.js `leadInBuried`).
//  - Úsek 3 (začátek rozsahu Z107,236 na strmém svahu): klín u hranice
//    destička nedosáhne bez dotyku polotovaru za hranicí — nahlásí se
//    (boundaryWedge.js, pravidlo 11).
//  - Úsek 2 (konec rozsahu Z107,236, čára zanoření 62,5°): poslední vrstva
//    kapsy X33,23 měla okno 0,3 mm, další hloubka žádné — klín k čáře zanoření
//    zůstal. Uzavírací vrstva X32,78 vjíždí rampou po čáře (rangeEndClose.js).
//  - Úsek 5 (X max 28,702): dojezd po obrysu vyjel po stěně na límec X31,566
//    a jel po něm — nad X max. Utne se na stropu (leadOutHead.js
//    `capLeadOutsAtXMax`, pravidlo 12); pás za límcem, který dojezd dřív
//    vybíral (nůž DJ: Z−7,9…−3,7), se nahlásí zónou.
import { describe, it, expect } from 'vitest';
import { capLeadOutRise } from '../js/calculators/cam/ops/long/leadOutHead.js';
import { spawnSync } from 'child_process';
import { join } from 'path';

const ROOT = join(__dirname, '..');
const FIX = (n) => join(ROOT, 'tests', 'fixtures', 'cam-cases', `${n}.camprog`);
const rules = (f) => {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'cam_rules_check.mjs'), f, '--all'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};
const unmarked = (out) => out.split('\n').filter(l => /^ {6}(Z |N\d+:)/.test(l) && !/\[/.test(l));

describe('odlitek, neutrální držák PDNNN: bez kolize držáku', () => {
  it('úsek 2: kotva u hranice — bez kolize, bez posuvu vzduchem, zbytky nahlášené', () => {
    const out = rules(FIX('lathe-right-casting-anchor-holder'));
    expect(out).toMatch(/P2 kolize: 0/);
    expect(out).toMatch(/P5 posuv vzduchem: 0/);
    // Kapsa u konce rozsahu Z107,24 dostane uzavírací vrstvu nad čárou zanoření
    // (ops/long/rangeEndClose.js) — dřív pás Z107,3…115 0,23 mm nad hranicí.
    expect(unmarked(out)).toEqual([]);
  }, 300000);

  it('úsek 5: vrstvy v údolí končí před svahem, dojezd na konci bez třísky nad ap', () => {
    const out = rules(FIX('lathe-right-casting-front-holder-chain'));
    expect(out).toMatch(/P2 kolize: 0/);
    expect(out).toMatch(/P3 tříska větší než ap: 0/);
    expect(unmarked(out)).toEqual([]);
  }, 300000);

  it('úsek 5, nůž VJ: zbytky u stěn dojeté, žádná tříska nad ap, hrb nad X max se nehlásí', () => {
    const out = rules(FIX('lathe-right-casting-groove-slope-wall'));
    expect(out).toMatch(/P3 tříska větší než ap: 0/);
    expect(out).toMatch(/P5 posuv vzduchem: 0/);
    expect(out).toMatch(/P7 vrstva přes hrb vcelku až na konec: 0/);
    expect(unmarked(out)).toEqual([]);
    // Kapsa Z53…81 za klínem u hranice se obrobí (vjezd ze vzduchu, airStart.js
    // `airGapAfterWedge`): dřív zůstala celá, zbytek až 19,4 mm.
    const sizes = out.split('\n').map(l => /^ {6}Z .*až ([\d.]+) mm/.exec(l)).filter(Boolean).map(m => +m[1]);
    expect(Math.max(...sizes)).toBeLessThan(10);
  }, 300000);

  it('úsek 5 nožem PCLNR: kapsa za hrbem Z18…50 se obrobí, bez kolmého zápichu', () => {
    const out = rules(FIX('lathe-right-casting-cl-hump-pocket'));
    expect(out).toMatch(/P2 kolize: 0/);
    expect(out).toMatch(/P6 zanoření strměji než dovoleno: 0/);
    expect(unmarked(out)).toEqual([]);
    const spans = out.split('\n').map(l => /^ {6}Z ([-\d.]+)…([-\d.]+):/.exec(l)).filter(Boolean).map(m => [+m[1], +m[2]]);
    expect(spans.filter(([a, b]) => a < 50 && b > 20)).toEqual([]);
  }, 300000);

  it('úsek 5, nůž DJ: dojezd se zastaví na X max, pás za límcem je nahlášený', () => {
    const out = rules(FIX('lathe-right-casting-xmax-leadout'));
    expect(out).toMatch(/P2 kolize: 0/);
    expect(out).toMatch(/Z -[78]\.\d…-3\.\d: .*\[varování: za X max\]/);
    expect(unmarked(out)).toEqual([]);
  }, 300000);

  it('capLeadOutRise: úsečka i oblouk se utnou přesně na stropu', () => {
    const lo = [
      { type: 'line', x1: 20, z1: 30, x2: 20, z2: 20 },
      { type: 'line', x1: 20, z1: 20, x2: 30, z2: 10 },
      { type: 'line', x1: 30, z1: 10, x2: 30, z2: 0 },
    ];
    const removed = [];
    expect(capLeadOutRise(lo, 25, removed)).toBe(true);
    expect(lo).toHaveLength(2);
    expect(lo[1].x2).toBeCloseTo(25, 3);
    expect(lo[1].z2).toBeCloseTo(15, 3);
    expect(removed).toHaveLength(2);
    // Oblouk se středem (0, 0), r = 10, od úhlu 0 (x 0, z 10) do π/2 (x 10, z 0).
    const arc = [{ type: 'arc', cx: 0, cz: 0, r: 10, startAngle: 0, endAngle: Math.PI / 2, x1: 0, z1: 10, x2: 10, z2: 0 }];
    expect(capLeadOutRise(arc, 5)).toBe(true);
    expect(arc[0].x2).toBeCloseTo(5, 3);
    expect(arc[0].endAngle).toBeCloseTo(Math.PI / 6, 3);
    expect(capLeadOutRise([{ type: 'line', x1: 0, z1: 5, x2: 4, z2: 0 }], 5)).toBe(false);
  });

  it('úsek 3: klín u začátku rozsahu se nahlásí (pravidlo 11)', () => {
    const out = rules(FIX('lathe-right-casting-range-start-wedge'));
    expect(out).toMatch(/P2 kolize: 0/);
    expect(out).toMatch(/Z 10[56]\.\d…107\.\d: .*\[varování: hranice\]/);
    expect(unmarked(out)).toEqual([]);
  }, 300000);
});
