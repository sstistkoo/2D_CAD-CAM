// ╔══════════════════════════════════════════════════════════════╗
// ║  OPERACE: ZÁVIT ZÁVITNÍKEM V OSE VŘETENA (po vrtání)          ║
// ╚══════════════════════════════════════════════════════════════╝
// Uživatel 7. 12. 2026: závitník do díry v ose soustruhu/karuselu. Je to krok
// za VRTÁNÍM V OSE (ops/drill.js): po vyvrtání díry výměna na závitník ze
// 🔧 Zásobníku (shape 'tap', jako u děr z výkresu – cam/live/liveTapTools.js)
// a závit do téže díry hlavním vřetenem. Díry z výkresu (poháněný nástroj)
// mají vlastní závitování (liveHoleExtras.js) – tady jen díra v ose.
//
// Zápis je ROZEPSANÝ (jako vrtání), simulátor ho přehraje bez interpretu cyklů:
//   pevné upnutí (synchronně) — Sinumerik `SPOS=0` + `G331 Z… K…` / `G332 Z… K…`
//                               (bez vyrovnávacího pouzdra, 840D standard),
//                               Fanuc `M29 S…` + `G84 Z… R0 F…` + `G80`
//                               (F = stoupání v G99 mm/ot);
//   plovoucí pouzdro          — `G1 Z… F=P` (mm/ot), reverz `M4`, `G1` ven, `M3`;
//                               Sinumerik s `G63` (override 100 %). Heidenhain
//                               vždy takto.
// Otáčky n = Vc závitníku · 1000 / (π · Ø), omezené LIMS; posuv = stoupání
// (mm/ot) — nikdy se nezaokrouhluje, jen otáčky.

import { threadByName, tapDepth, METRIC_THREADS } from '../../isoTaps.js';
import { magazineTaps } from '../live/liveTapTools.js';
import { toolCallWord } from '../toolCall.js';
import { getInsert } from '../inserts/index.js';

const f3 = (v) => (Math.abs(v) < 5e-4 ? 0 : v).toFixed(3);
const fmtP = (v) => String(Math.round(v * 10000) / 10000);
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const cz = (v) => String(Math.round(v * 100) / 100).replace('.', ',');

/** Závit k vrtáku Ø D: výslovně zvolený, jinak ten, jehož předvrtání je nejblíž (±0,3 mm). */
export function axisTapThread(prms, D) {
  const set = threadByName(prms.drillTapThread);
  if (set) return set;
  let best = null;
  for (const t of METRIC_THREADS) {
    const d = Math.abs(t.drill - D);
    if (d <= 0.3 + 1e-9 && (!best || d < Math.abs(best.drill - D))) best = t;
  }
  return best;
}

/**
 * Geometrie závitu v ose z geometrie vrtání `g` (drillGeom).
 * @returns {{on:boolean, ok:boolean, reason?:string, warn:string[], t?:object,
 *   tap?:{slot:number,name:string,D:number,pitch:number,vc:number}|null,
 *   depth?:number, zBottom?:number, rpm?:number, rigid?:boolean}}
 */
export function axisTapGeom(prms, g, magazine) {
  if (!prms.drillTap) return { on: false, ok: false, warn: [] };
  const warn = [];
  const fail = (reason, extra = {}) => ({ on: true, ok: false, reason, warn, ...extra });
  if (!g || !g.ok) return fail('Závit: nejdřív musí jít vrtání.');
  const t = axisTapThread(prms, g.D);
  if (!t) return fail(`Závit: k vrtáku ⌀${cz(g.D)} není metrický závit (předvrtání ±0,3 mm) — vyber závit ručně.`);
  if (g.D >= t.d - 1e-6) return fail(`Závit ${t.name}: vrták ⌀${cz(g.D)} je stejný nebo větší než závit — díra by byla bez závitu.`, { t });
  if (Math.abs(g.D - t.drill) > 0.3 + 1e-9) warn.push(`Závit ${t.name}: předvrtání má být ⌀${cz(t.drill)}, vrták je ⌀${cz(g.D)}.`);
  // Válcová (plná ⌀) hloubka vyvrtané díry — závitník nesmí do špičky.
  const tip = getInsert(prms).pointLengthZ || 0;
  const cyl = Math.abs(g.zBottom - g.zFace) - tip;
  const auto = tapDepth(t.pitch, { depth: cyl });
  const set = num(prms.drillTapDepth);
  const depth = set !== null && set > 0 ? set : auto;
  if (!(depth > 0)) return fail(`Závit ${t.name}: díra je na závit příliš mělká (válcová část ${cz(cyl)} mm, potřeba víc než 3·P = ${cz(3 * t.pitch)} mm).`, { t });
  if (depth > cyl - t.pitch + 1e-6) warn.push(`Závit ${t.name}: hloubka ${cz(depth)} mm sahá do špičky díry (válcová část ${cz(cyl)} mm) — závitník narazí, nech aspoň 2·P rezervu.`);
  const tap = magazineTaps(magazine).find(x => Math.abs(x.D - t.d) <= 0.01 && Math.abs(x.pitch - t.pitch) <= 1e-3) || null;
  if (!tap) return fail(`Závit ${t.name}: v 🔧 Zásobníku chybí závitník ${t.name} (➕ přidá ho z 📚 katalogu).`, { t, depth });
  const lims = parseInt((prms.machineType || '').match(/LIMS=(\d+)/)?.[1]) || 2000;
  const rpm = Math.max(10, Math.min(lims, Math.round((tap.vc || 8) * 1000 / (Math.PI * t.d))));
  const rigid = prms.drillTapRigid !== false && prms.controlSystem !== 'heidenhain';
  return { on: true, ok: true, warn, t, tap, depth, zBottom: g.zFace + g.dir * depth, rpm, rigid };
}

/**
 * Řádky závitu (bez N): z bezpečné polohy výměna na závitník, závit, zpět do
 * bezpečné polohy. `add(text, sim)` zapisuje řádek; `sim` = pohyb pro simulátor.
 */
export function emitAxisTap({ prms, g, tg, add, note }) {
  const ctrl = ['fanuc', 'heidenhain'].includes(prms.controlSystem) ? prms.controlSystem : 'sinumerik';
  const { t, tap, rpm, zBottom, rigid } = tg;
  const P = t.pitch, zR = g.zR;
  const pF = ctrl === 'fanuc' && !fmtP(P).includes('.') ? fmtP(P) + '.' : fmtP(P);
  if (ctrl === 'sinumerik') add('STOPRE');
  add(`${toolCallWord(ctrl, { num: tap.slot, name: tap.name }, { l6: !!prms.toolChangeL6 })}${note('', `Závitník ${t.name}`)}`);
  add(`G97 S${rpm} M3${note('', `Závit ${t.name}×${fmtP(P)} ${rigid ? 'pevně (synchronně)' : 'v plovoucím pouzdře'}`)}`);
  add(`G0 Z${f3(zR)}${note('', 'R rovina před čelem')}`, true);
  add(`G0 X0${note('', 'Do osy')}`, true);
  if (rigid && ctrl === 'sinumerik') {
    add(`SPOS=0${note('', 'Vřeteno do polohové regulace')}`);
    add(`G331 Z${f3(zBottom)} K${fmtP(P)} S${rpm}${note('', 'Závit – pevné upnutí')}`, true);
    add(`G332 Z${f3(zR)} K${fmtP(P)}${note('', 'Výjezd se závitu (reverz)')}`, true);
    add(`M3 S${rpm}${note('', 'Vřeteno zpět do otáček')}`);
  } else if (rigid && ctrl === 'fanuc') {
    add(`M29 S${rpm}${note('', 'Synchronní závitování')}`);
    add(`G84 Z${f3(zBottom)} R0 F${pF}${note('', 'Závit – pevné upnutí, F = stoupání (G99)')}`, true);
    add(`G80${note('', 'Konec cyklu')}`);
  } else {
    const g63 = ctrl === 'sinumerik' ? ' G63' : '';
    add(`G1${g63} Z${f3(zBottom)} F${pF}${note('', 'Závit – plovoucí pouzdro, F = stoupání')}`, true);
    add(`M4${note('', 'Reverz – výjezd ze závitu')}`);
    add(`G1${g63} Z${f3(zR)} F${pF}`, true);
    add(`M3${note('', 'Zpět chod vpřed')}`);
  }
  add(`G0 X${prms.safeX}${note('', 'Bezpečná poloha')}`, true);
  add(`G0 Z${prms.safeZ}`, true);
}
