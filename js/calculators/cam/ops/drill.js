// ╔═════════════════════════╗
// ║  OPERACE: VRTÁNÍ                ║
// ╚═════════════════════════╝
// Vrtání v ose soustruhu (X0) vrtákem (nástroj ⌀, inserts/drill.js).
// Samostatná operace s vlastním programem jako závit a upich: když je
// aktivní, generátor nedělá nic jiného a rovnou vrací hotové řádky.
//
// Cyklus se píše ROZEPSANĚ (G0/G1/G4), ne jako CYCLE83 / G83 / CYCL DEF 200:
// takový program jede na každém řídicím systému stejně, simulátor ho přehraje
// bez vlastního interpretu cyklů a v programu je vidět každý záběr.
//
//   Vyjíždění (G83)       — po každém záběru Q rychloposuvem z díry ven
//                           (odvod třísky), zpět rychloposuvem až `drillRetract`
//                           nad dno a dál posuvem.
//   Lámání třísky (G73)   — po každém záběru jen odskok o `drillRetract`.
//
// Hloubka se měří od Z čela (`drillZStart`) ve směru vrtání: zprava (výchozí)
// k −Z, zleva k +Z. „Na plný ⌀" přidá osovou délku špičky (pointLengthZ).
// Otáčky jsou konstantní (G97): v ose by G96 vyhnal vřeteno na LIMS.
//
// DÍRY Z VÝKRESU (uživatel 20. 10. 2026): jsou-li vybrané operace poháněných
// nástrojů (díry z CAD bokorysu, cam/live/), Vrtání vrtá JE — program je blok
// poháněných nástrojů (SPOS / osa C, liveGcode.buildLiveBlock) místo díry
// v ose; díra v ose se nekreslí ani neodebírá. „V ose" (drillSource 'axis')
// vrátí vrtání středové díry.

import { stockClearances } from '../camMath.js';
import { buildStockLoopRaw } from '../materialRemoval.js';
import { getInsert } from '../inserts/index.js';
import { buildControlTailLines } from '../controlDialect.js';
import { resolvePointsToAbsolute } from '../contourBuild.js';
import { polyIntersect } from '../../../geom/geomCore.js';
import { liveDrillFromCad } from '../live/liveModel.js';
import { buildLiveBlock } from '../live/liveGcode.js';
import { axisTapGeom, emitAxisTap } from './drillTap.js';
import { dwellLine, axisSpotGeom, axisReamGeom, emitAxisSpot, emitAxisReam, spotToolWord } from './drillExtras.js';
import { activeToolNumber, parseToolCall } from '../toolCall.js';

const num = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const f3 = (v) => (Math.abs(v) < 5e-4 ? 0 : v).toFixed(3);

/**
 * Z čela dílu na straně obrábění — kde díra začíná, když „Z čelo" není
 * zadané (`drillZStart` null). Zprava nejvyšší Z kontury, zleva nejnižší.
 * Výchozí Z0 vrtalo u dílu nakresleného od Z0 doprava od LEVÉHO konce přes
 * celý kus (nález uživatele 7. 10. 2026: čelo Z346, dno vyšlo Z−51,5).
 * @returns {number|null} null = kontura není
 */
export function drillAutoFaceZ(S) {
  const pts = resolvePointsToAbsolute((S && S.contourPoints) || []);
  if (!pts.length) return null;
  const zs = pts.map(p => p.zAbs);
  return (S.params && S.params.roughingSide) === 'left' ? Math.min(...zs) : Math.max(...zs);
}

/**
 * Geometrie vrtání z parametrů — sdílí emise i náhled/hlášky v UI.
 * `faceZ` = čelo dílu (drillAutoFaceZ), platí když Z čelo není zadané.
 * `stockLoop` = obrys polotovaru (buildStockLoopRaw) — z něj R rovina
 * (radiální rychloposuvy mimo celý polotovar) a místo, kde vrták v ose
 * VJEDE do materiálu: od něj se počítají záběry Q. Neobrobený odlitek před
 * čelem dílu je taky materiál — dřív se Q měřilo od čela dílu a první záběr
 * jel 22 mm odlitku + Q najednou (nález uživatele 7. 10. 2026, ⌀5: 5,6×⌀).
 * @returns {{ok:boolean, reason?:string, dir:number, zFace:number, zFaceAuto:boolean,
 *   zEntry:number, zR:number, zStockFace:number|null, zBottom:number, targets:number[],
 *   D:number, rpm:number, mode:'clear'|'break', retract:number, dwell:number, reach:number}}
 */
export function drillGeom(prms, { faceZ = null, stockLoop = null } = {}) {
  const ins = getInsert(prms);
  const D = 2 * Math.max(num(prms.toolRadius, 0), 0);
  const dir = prms.roughingSide === 'left' ? 1 : -1;
  const zFaceSet = prms.drillZStart !== null && prms.drillZStart !== '' && Number.isFinite(parseFloat(prms.drillZStart));
  const zFace = zFaceSet ? parseFloat(prms.drillZStart) : (Number.isFinite(faceZ) ? faceZ : 0);
  // „Dno Z" (drillZEnd) má přednost před hloubkou: vrtá se do zadaného Z.
  const zEndSet = prms.drillZEnd !== null && prms.drillZEnd !== undefined && prms.drillZEnd !== '' && Number.isFinite(parseFloat(prms.drillZEnd));
  const depth = zEndSet ? Math.max(0, dir * (parseFloat(prms.drillZEnd) - zFace)) : Math.max(0, num(prms.drillDepth, 0));
  const total = depth + (prms.drillDepthFullDia ? ins.pointLengthZ : 0);
  const zBottom = zFace + dir * total;
  const back = (a, b) => (dir < 0 ? Math.max(a, b) : Math.min(a, b));   // dál od díry (ven)
  // R rovina (odtud posuv, sem výjezdy) nesmí ležet v polotovaru ani v pásu
  // vůle před ním — polotovar končí až na offsetové čáře (odlitek může být
  // větší, rozhodnutí uživatele 20. 8. 2026), takže rychloposuv k čelu se
  // zastaví na ní a zbytek jede posuvem. Bere se CELÝ polotovar: radiální
  // přejezd do osy vede přes všechny poloměry.
  let zR = zFace - dir * Math.max(0.1, num(prms.drillClearance, 2));
  let zEntry = zFace, zStockFace = null;
  const D0 = 2 * Math.max(num(prms.toolRadius, 0), 0);
  if (stockLoop && stockLoop.length >= 3) {
    const zs = stockLoop.map(p => p.z);
    zStockFace = dir < 0 ? Math.max(...zs) : Math.min(...zs);
    zR = back(zR, zStockFace - dir * stockClearances(prms).z);
    // Vjezd do materiálu V OSE: polotovar v pásu ⌀ vrtáku (u odlitku může
    // čelo v ose ležet jinde než nejvzdálenější bod obrysu).
    const r = Math.max(D0 / 2, 0.05), far = 1e5;
    let band = [];
    try { band = polyIntersect([stockLoop], [[{ x: -r, z: -far }, { x: r, z: -far }, { x: r, z: far }, { x: -r, z: far }]]); } catch { band = []; }
    let bz = band.flat().map(p => p.z);
    // Odlitek nakreslený jen ČÁROU (obrys bez plochy) nemá v pásu ⌀ žádný
    // průnik — čelo v ose je pak z bodů obrysu uvnitř pásu. Bez toho by se Q
    // měřilo od čela dílu a první záběr jel celý odlitek najednou.
    if (!bz.length) bz = stockLoop.filter(p => Math.abs(p.x) <= r + 1e-6).map(p => p.z);
    if (bz.length) zEntry = back(zFace, dir < 0 ? Math.max(...bz) : Math.min(...bz));
  }
  const Q = Math.max(0, num(prms.drillPeck, 0));
  const totalCut = Math.abs(zBottom - zEntry);
  const targets = [];
  if (Q > 0) for (let d = Q; d < totalCut - 1e-6 && targets.length < 5000; d += Q) targets.push(zEntry + dir * d);
  targets.push(zBottom);
  const lims = parseInt((prms.machineType || '').match(/LIMS=(\d+)/)?.[1]) || 2000;
  const rpm = D > 0 ? Math.max(10, Math.min(lims, Math.round(num(prms.speed, 25) * 1000 / (Math.PI * D)))) : 0;
  const g = {
    ok: true, dir, zFace, zFaceAuto: !zFaceSet, zEntry, zR, zStockFace, zBottom, targets, D, rpm,
    mode: prms.drillChipMode === 'break' ? 'break' : 'clear',
    retract: Math.max(0.1, num(prms.drillRetract, 1)),
    dwell: Math.max(0, num(prms.drillDwell, 0)),
    reach: ins.holderSeatZ,   // vyložení — kam až smí vrták do díry
  };
  if (!ins.canDrill) return { ...g, ok: false, reason: 'Nastroj neni vrtak — vrtani vyzaduje nastroj ⌀ vrtak (Nastroj → tvar ⌀). Drahy nevygenerovany.' };
  if (!(D > 0)) return { ...g, ok: false, reason: 'Prumer vrtaku je 0 — drahy nevygenerovany.' };
  if (!(total > 0)) return { ...g, ok: false, reason: 'Hloubka vrtani je 0 — drahy nevygenerovany.' };
  return g;
}

/**
 * Obrys vrtané díry (x = poloměr, z): válec ⌀ od čela po konec válcové části
 * a kužel špičky do osy — pro čárkovaný náhled a úběr materiálu.
 * @returns {Array<{x:number,z:number}>|null}
 */
export function drillHoleLoop(prms, g) {
  if (!g || !g.ok || liveDrillFromCad(prms)) return null;   // díry z výkresu: v ose se nevrtá
  const r = g.D / 2, tip = getInsert(prms).pointLengthZ || 0;
  const zCyl = g.zBottom - g.dir * tip;
  return [{ x: 0, z: g.zFace }, { x: r, z: g.zFace }, { x: r, z: zCyl }, { x: 0, z: g.zBottom }];
}


/**
 * @param ctx  — { S, calc, prms, lines, addCmt, addN, note, arcR, flipArc }
 *             — sdílené emisní prostředí z `generateAutoGCode()`
 * @returns    hotové řádky programu
 */
export function emitDrill(ctx) {
  const { S, calc, prms, lines, addCmt, addN, note, arcR, flipArc } = ctx;
  if (liveDrillFromCad(prms)) {
    // Díry z výkresu: blok poháněných nástrojů (vlastní T, otáčky, polohování
    // osy C) a konec programu. Blok nese své značky — panel ◎ ho v programu
    // najde a simulace ho přehraje v pohledu na čelo i v řezu.
    // Část Frézování (liveKind 'mill') má v bloku jen frézy (liveModel.liveRunOps).
    addCmt(prms.liveKind === 'mill' ? '--- FREZOVANI Z VYKRESU (pohaneny nastroj) ---' : '--- VRTANI DER Z VYKRESU (pohaneny nastroj) ---');
    buildLiveBlock(prms).forEach(text => lines.push({ text, simIdx: null }));
    buildControlTailLines(prms.controlSystem).forEach(line => addN(line));
    return lines;
  }
  let simCounter = 0;
  const stock = buildStockLoopRaw(prms, calc && calc.stockPathSegments);
  const g = drillGeom(prms, { faceZ: drillAutoFaceZ(S), stockLoop: stock });
  const label = { clear: 'vyjizdeni', break: 'lamani trisky' }[g.mode];
  addCmt(`--- VRTANI ⌀${g.D} (hloubka ${Math.abs(g.zBottom - g.zFace).toFixed(3)}, ${g.targets.length} zaber${g.targets.length > 1 ? `u, ${label}` : ''}) ---`);
  if (!g.ok) {
    addCmt(`! ${g.reason}`);
  } else {
    const { dir, zR, zBottom, targets } = g;   // R rovina mimo polotovar — viz drillGeom
    // Vyložení: špička na dně, pouzdro začíná o `reach` dál od díry.
    if (g.zStockFace !== null && S.genNotes) {
      const inside = (g.zStockFace - zBottom) * -dir;   // jak hluboko pod čelem polotovaru je špička
      if (inside > g.reach + 1e-6) {
        S.genNotes.push({ type: 'warning', msg: `Vrtání: díra sahá ${inside.toFixed(1)} mm pod čelo polotovaru, ale vyložení vrtáku je jen ${g.reach.toFixed(1)} mm — do čela narazí sklíčidlo/pouzdro. Prodlužte vyložení nebo zkraťte hloubku.` });
      }
    }
    // Krok s vlastním nástrojem: hlášky + `add(text, sim)` s čítačem simulace.
    const stepAdd = (text, sim) => { if (sim) { simCounter += 1; addN(text, simCounter); } else addN(text); };
    const warnAll = (msgs) => msgs.forEach(msg => { addCmt(`! ${msg}`); if (S.genNotes) S.genNotes.push({ type: 'warning', msg }); });
    // Navrtání (ops/drillExtras.js): navrtávák místo nástroje hlavičky, pak vrták.
    const sg = axisSpotGeom(prms, g, S.toolMagazine);
    if (sg.on && !sg.ok) warnAll([sg.reason]);
    if (sg.ok) {
      const ti = lines.findIndex(l => l && typeof l.text === 'string' && !/^\s*[;(]/.test(l.text) && parseToolCall(l.text));
      const word = spotToolWord(prms, sg);
      if (ti >= 0) lines[ti].text = `${(lines[ti].text.match(/^N\d+\s*/) || [''])[0]}${word}${note('', 'Navrtávák (vrták až po navrtání)')}`;
      addCmt(`--- NAVRTANI ⌀${sg.spotD} (hloubka ${f3(sg.depth)}) ---`);
      if (ti < 0) { if (!['fanuc', 'heidenhain'].includes(prms.controlSystem)) addN('STOPRE'); addN(word); }
      emitAxisSpot({ prms, g, sg, note, add: stepAdd, drillTool: { name: prms.toolName, num: activeToolNumber(S) } });
      addCmt('--- VRTANI ---');
    }
    addN(`G97 S${g.rpm}${note('', 'Konstantní otáčky pro vrtání')}`);
    simCounter += 1; addN(`G0 Z${f3(zR)}${note('', 'R rovina před čelem (mimo polotovar)')}`, simCounter);
    simCounter += 1; addN(`G0 X0${note('', 'Do osy')}`, simCounter);
    let prev = null;
    targets.forEach((t, i) => {
      if (prev !== null) {
        if (g.mode === 'clear') {
          simCounter += 1; addN(`G0 Z${f3(zR)}${note('', 'Vyjetí – odvod třísky')}`, simCounter);
          simCounter += 1; addN(`G0 Z${f3(prev - dir * g.retract)}${note('', 'Zpět nad dno')}`, simCounter);
        } else {
          simCounter += 1; addN(`G0 Z${f3(prev - dir * g.retract)}${note('', 'Odskok – lámání třísky')}`, simCounter);
        }
      }
      simCounter += 1; addN(`G1 Z${f3(t)} F${prms.feed}${note('', targets.length > 1 ? `Vrtání ${i + 1}/${targets.length}` : 'Vrtání')}`, simCounter);
      prev = t;
    });
    if (g.dwell > 0) addN(`${dwellLine(prms.controlSystem, g.dwell)}${note('', 'Prodleva na dně')}`);
    simCounter += 1; addN(`G0 Z${f3(zR)}${note('', 'Vyjetí z díry')}`, simCounter);
    // Nejdřív radiálně ven, pak v Z — zleva by šikmý přejezd na bezpečnou
    // polohu (ta bývá vpravo) vedl skrz díl.
    simCounter += 1; addN(`G0 X${prms.safeX}${note('', 'Bezpečná poloha')}`, simCounter);
    simCounter += 1; addN(`G0 Z${prms.safeZ}`, simCounter);
    // Vystružení (ops/drillExtras.js): výstružník, výjezd posuvem.
    const rg = axisReamGeom(prms, g, S.toolMagazine);
    if (rg.on) {
      warnAll(rg.warn);
      if (!rg.ok) warnAll([rg.reason]);
      else {
        addCmt(`--- VYSTRUZENI ⌀${rg.ream.D} (hloubka ${f3(rg.depth)}) ---`);
        emitAxisReam({ prms, g, rg, note, add: stepAdd });
      }
    }
    // Závit závitníkem do téže díry (ops/drillTap.js, uživatel 7. 12. 2026)
    const tg = axisTapGeom(prms, g, S.toolMagazine);
    if (tg.on) {
      warnAll(tg.warn);
      if (!tg.ok) warnAll([tg.reason]);
      else {
        addCmt(`--- ZAVIT ZAVITNIKEM ${tg.t.name} (hloubka ${f3(tg.depth)}, ${tg.rigid ? 'pevne upnuti' : 'plovouci pouzdro'}) ---`);
        emitAxisTap({ prms, g, tg, note, add: stepAdd });
      }
    }
    addN(`G96 S${prms.speed}${note('', 'Zpět konst. řezná rychlost')}`);
    buildControlTailLines(prms.controlSystem).forEach(line => addN(line));
  }
  addCmt('--- KONTURA (Pro referenci) ---');
  S.contourPoints.forEach(p => {
    const cmd = (p.type === 'G2' || p.type === 'G3') ? flipArc(p.type) : p.type;
    let line = `${cmd} X${(parseFloat(p.x) || 0)} Z${(parseFloat(p.z) || 0)}`;
    if (p.type === 'G2' || p.type === 'G3') line += ` ${arcR(p.r)}`;
    addCmt(line);
  });
  return lines;
}
