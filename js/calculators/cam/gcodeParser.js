import { getArcParams } from './camMath.js';
import { arcSignedR } from './arcSign.js';
import { state } from '../../state.js';
import { bulgeToArc, getRectCornersCCW } from '../../utils.js';
import { findLiveBlock } from './live/liveMarkers.js';
import { camEditorSubResolver } from './sinumerikInterp.js';
import { expandSinumerikAll } from './sinumerikCycles.js';
import { expandFanucAll } from './fanucCycles.js';
import { expandHeidenhain } from './heidenhainKlartext.js';
import { expandDinPlus } from './dinPlusInterp.js';
import { resolveDialect } from './ncDialect.js';

const TWO_PI = 2 * Math.PI;

// ── G-code parser (manual code → sim path) ─────────────────────
/** Mezera mezi číslem a další adresou (`G1X40.Z-2.` → `G1 X40. Z-2.`) – jen pro rozbor. */
// Volání bez pohybu os (simulace je přeskočí bez hlášení): výměna nástroje
// cyklem stroje, předvolba, vřeteno do kanálu, hlavní vřeteno, značky
// restartu programu, hlášení. Ostatní `JMÉNO(…)` = cyklus, který jede.
const NO_MOTION_CALLS = /^(L6|L_TOOL_PRECALL|GETD|RELEASE|GET|SETMS|H_CUT_MEM|MSG|SETAL|STOPRE|IF|WHILE|FOR|REPEAT|SPOS)$/;
const spaceWords = (s) => s.replace(/(?<=[\d.])(?=[A-Z])/g, ' ');

export function parseManualGCodeToPath(code, prms, unflipArc, opts = {}) {
  // Parametry, skoky, smyčky a podprogramy se nejdřív „projedou" jako na
  // řízení (cam/sinumerikInterp.js, cam/fanucMacro.js, Klartext TNC
  // cam/heidenhainKlartext.js) — dál se čte rozbalený lineární program.
  // Program ze souboru může být v jiném dialektu, než je nastavený (cam/ncDialect.js)
  const dialect = resolveDialect(code, prms.controlSystem);
  const ctrl = dialect.ctrl;
  const subOpts = { resolveSub: opts.resolveSub ?? camEditorSubResolver() };
  const ex = (!ctrl || ctrl === 'sinumerik') ? expandSinumerikAll(code, subOpts, prms.mode === 'DIAMON' ? 0.5 : 1)
    : ctrl === 'fanuc' ? expandFanucAll(code, subOpts, prms.mode === 'DIAMON' ? 0.5 : 1)
    : ctrl === 'heidenhain' ? (expandHeidenhain(code, { ...subOpts, xScale: prms.mode === 'DIAMON' ? 0.5 : 1 }) ?? expandDinPlus(code, subOpts))
    : null;
  const lines = ex ? ex.lines : code.split('\n');
  /** @type {Array<any> & { unsimulated?: { line: number, name: string }[], ncWarnings?: { line: number, msg: string }[] }} */
  const path = [];
  // Startovní poloha = bezpečná poloha, ve STEJNÉ konvenci, v jaké se čtou
  // souřadnice z kódu níž (`DIAMON` → poloměr = X/2, jinak X je rovnou
  // poloměr). `safeX` se do G-kódu zapisuje doslova (`G0 X${prms.safeX}`),
  // takže dělit dvěma bezpodmínečně znamenalo, že v režimu POLOMĚR začínala
  // simulace na polovičním rádiusu — u velkého polotovaru rovnou UVNITŘ
  // materiálu, takže hned první přejezd do bezpečné polohy „prořízl" odlitek
  // (reálný nález na díle uživatele: oranžové zajetí u levého čela, 53 mm²,
  // ačkoli program začíná `G0 X150` nad polotovarem Ø219,8).
  // Stejná konvence jako `setPos(...)` na začátku generateAutoGCode.
  let currentX = (parseFloat(prms.safeX) || 0) / (prms.mode === 'DIAMON' ? 2 : 1);
  // `|| 0` stejně jako u safeX (a jako setPos v generateAutoGCode / emitFinish):
  // prázdné pole „Bezpečná poloha Z" dávalo `NaN`, ten se propsal do prvního
  // bodu dráhy a odtud do délky/času i do kolizního testu prvního bloku.
  let currentZ = parseFloat(prms.safeZ) || 0;
  let lastMoveType = 'G0';
  let incMode = false;   // G91
  // Modální stav posuvu/vřetene — přenáší se do bodů dráhy, aby simulace i
  // odhad času uměly jet REÁLNOU rychlostí (viz cam/feedRates.js).
  // Výchozí = to, co generátor zapisuje do hlavičky: posuv na otáčku
  // (G95/G99) a konstantní řezná rychlost (G96 S = Vc).
  let feedMode = 'G95', spindleMode = 'G96';
  let modalFeed = null, spindleVal = null, modalLims = null;
  // Každý bod dráhy si nese modální kontext svého řádku (posuv, otáčky) —
  // z něj se počítá reálná rychlost pohybu.
  const pushPt = (pt) => {
    if (Number.isFinite(modalFeed)) pt.feed = modalFeed;
    pt.feedMode = feedMode;
    pt.spindleMode = spindleMode;
    if (Number.isFinite(spindleVal)) pt.spindleVal = spindleVal;
    if (Number.isFinite(modalLims)) pt.lims = modalLims;
    path.push(pt);
    return pt;
  };
  path.push({ x: currentX, z: currentZ, type: 'G0' });
  // Blok poháněných nástrojů (vrtání/frézování s osou C, viz live/liveMarkers.js)
  // není soustružení: díra na roztečné kružnici by se jako X/Z pohyb rotačně
  // „vyřízla" po celém obvodu. Simulace řezu ho přeskakuje celý — ale jen
  // SPÁROVANÝ blok: bez koncové značky (ručně smazané) by jinak zmizel celý
  // zbytek programu.
  const live = findLiveBlock(lines);
  // Bezpečná poloha v konvenci dráhy (jako start výše) — cíl výjezdů stroje.
  const safeOf = { X: currentX, Z: currentZ };
  // Cykly stroje, které hýbou nástrojem a simulovat je neumíme (W_OTVHO1(…),
  // M_CENTROVANI(…)) — volající je ohlásí (calculatePipeline.js).
  const unsimulated = [];
  lines.forEach((line, idx) => {
    if (live && idx >= live.start && idx <= live.end) return;
    let clean = line.toUpperCase().trim();
    // ── PŘÍKAZY STROJE (program ze stroje uživatele, 3. 12. 2026) ──
    // Volání podprogramu/cyklu `JMÉNO(…)`: bez pohybu (výměna L6, GETD, SETMS,
    // značky restartu…) se přeskočí, ostatní cykly se ohlásí jako nesimulované.
    const call = clean.replace(/^N\d+\s*/, '').match(/^([A-Z_][A-Z0-9_]*)\s*\(/);
    // Slova adres před závorkou (`M3 (VRETENO)`, `G0(…)`, i bez mezer
    // `G1X40Z0(…)`, `M3S500(…)`) jsou kód + komentář Fanucu, ne volání cyklu.
    // Jméno cyklu (CYCLE95, W_OTVHO1) má písmena za sebou nebo `_` (5. 12. 2026).
    if (call && !/^[A-Z]\d*(?:[A-Z]\d+)*$/.test(call[1]) &&!NO_MOTION_CALLS.test(call[1])) { unsimulated.push({ line: idx, name: call[1] }); return; }
    if (!clean || clean.startsWith(';') || clean.startsWith('(') || clean.startsWith('%')) return;
    // Strip inline comments
    const semiIdx = clean.indexOf(';');
    if (semiIdx >= 0) clean = clean.substring(0, semiIdx).trim();
    // Sinumerik `X=AC(10)` = absolutně i v G91, `X=IC(5)` = přírůstkově i v G90 (jen ta osa).
    // Musí se přečíst před ořezáním komentáře `(`; číselné hodnoty dosadí sinumerikInterp.js.
    const absAxis = new Set();
    if (ctrl !== 'fanuc') {
      clean = clean.replace(/\b([XZ])\s*=\s*(AC|IC)\s*\(\s*([-+]?\d*\.?\d+)\s*\)/g, (m, ax, k, v) => {
        const n = v.replace(/^\+/, '');
        if (k === 'AC') { absAxis.add(ax); return `${ax}${n}`; }
        return `${ax === 'X' ? 'U' : 'W'}${n}`;
      });
    }
    const parenIdx = clean.indexOf('(');
    if (parenIdx >= 0) clean = clean.substring(0, parenIdx).trim();
    // DIN PLUS (Heidenhain ISO): komentář v hranatých závorkách `[NAJEZD X10]`
    if (ctrl === 'heidenhain') clean = clean.replace(/\[[^\]]*\]?/g, ' ').trim();
    if (!clean) return;
    // Text v uvozovkách je JMÉNO (nástroj `T="S16Q-SCLCR09"`), ne adresy: bez toho
    // se „S16" z názvu tyče četlo jako otáčky/řeznou rychlost 16 a celé vyvrtávání
    // se v simulaci plazilo 5 mm/min (nález uživatele 9. 10. 2026: „64× se mi
    // nezdá zrychlené") — stejně tak X/Z/F/R v názvu.
    clean = clean.replace(/"[^"]*"/g, '""');
    // Výjezd stroje: `G75` (pevný bod), `G0 SUPA …` (strojní souřadnice),
    // cykly `GO_HOME_Z1` / `GO_HOME_X1`. Skutečnou polohu (strojní data /
    // strojní souřadnice) simulace nezná → rychloposuv na BEZPEČNOU polohu
    // v pojmenovaných osách. Dřív `GO_HOME_X1` = pohyb na X1 (k ose!),
    // `G75 X1=0` = na X1, SUPA bral strojní souřadnice jako obrobku.
    const home = new Set();
    clean = clean.replace(/\bGO_HOME_([XZ])\d*\b/g, (m, ax) => { home.add(ax); return ' '; });
    // `G53 X1050` (Sinumerik i Fanuc) = strojní souřadnice v tomto bloku – dřív jel na
    // X1050 v obrobku; samotné `G53` (volba v hlavičce) bez osy zůstává bez pohybu.
    if (/\b(G75|SUPA)\b/.test(clean) || (/\bG53\b/.test(clean) && /\b[XZ][-+]?\d*\.?\d/.test(clean))) {
      for (const m of clean.matchAll(/\b([XZ])\d*\s*=?\s*[-+]?\d*\.?\d+/g)) home.add(m[1]);
      clean = '';
    }
    if (home.size) {
      if (home.has('X')) currentX = safeOf.X;
      if (home.has('Z')) currentZ = safeOf.Z;
      pushPt({ x: currentX, z: currentZ, type: 'G0', originalLineIdx: idx });
      return;
    }
    // Jména a návěští s podtržítkem (PROCUR_ACT1, CUT_MEM_10:,
    // NAME_OFF_MEAS_CAP=…) nejsou adresy — „Z1“ v nich není osa.
    clean = clean.replace(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*\b:?(\s*=\s*\S*)?/g, ' ');
    // Rozšířená adresa vřetena: `S1=280` → S280, `M1=3` → M3 (dřív otáčky 1).
    clean = clean.replace(/\b([SM])\d+\s*=\s*([-+]?\d*\.?\d+)/g, '$1$2');
    // Zápis bez mezer (Fanuc `G1X40Z0F.2`) → mezera před adresou: jinak `\bG1\b`
    // pohyb nepozná a celý program se simuloval rychloposuvem (kontrola 30. 11. 2026).
    clean = spaceWords(clean);
    const gMatch = clean.match(/\bG0?([0-3])\b/);
    // Řezání závitu (G33 Sinumerik/Heidenhain, G32 Fanuc) — pro simulaci
    // přímý řezný pohyb jako G1 (K/F na řádku je stoupání, ne oblouk).
    // Sinumerik G331/G332 = závitník pevně (ops/drillTap.js) – taky řezný pohyb.
    const thrMatch = !gMatch && (/\bG3[23]\b/.test(clean) || /\bG33[12]\b/.test(clean));
    // Fanuc G84 (závitník, M29 = pevně) z bodu R: na Z dna a zpět na výchozí Z.
    // Ostatní vrtací cykly (G83, G85…) se dál nesimulují.
    const tapCyc = !gMatch && !thrMatch && /\bG84\b/.test(clean);
    const type = (thrMatch || tapCyc) ? 'G1' : (gMatch ? 'G' + gMatch[1] : lastMoveType);
    // ── modální posuv / otáčky (rychlost pohybu, viz cam/feedRates.js) ──
    const limsMatch = clean.match(/LIMS\s*=\s*(\d+)/);
    if (limsMatch) modalLims = parseInt(limsMatch[1], 10);
    // Posuv: G95 (Sinumerik/Heidenhain) i G99 (Fanuc) = mm/ot, G94/G98 = mm/min.
    const fModeMatch = clean.match(/\bG9([4589])\b/);
    if (fModeMatch) feedMode = (fModeMatch[1] === '4' || fModeMatch[1] === '8') ? 'G94' : 'G95';
    const spModeMatch = clean.match(/\bG9([67])\b/);
    if (spModeMatch) spindleMode = 'G9' + spModeMatch[1];
    const sMatch = clean.match(/\bS(\d*\.?\d+)/);
    if (sMatch) {
      const sv = parseFloat(sMatch[1]);
      // Fanuc „G50 S…" a Sinumerik/DIN PLUS „G26 S…" = limit otáček (obdoba
      // LIMS), ne řezná rychlost.
      if (/\bG(50|26)\b/.test(clean)) modalLims = sv;
      else if (sv > 0) spindleVal = sv;
    }
    // G4 F… je prodleva (čas), ne posuv.
    if (!/\bG0?4\b/.test(clean)) {
      const fMatch = clean.match(/\bF(\d*\.?\d+)/);
      if (fMatch) modalFeed = parseFloat(fMatch[1]);
      // Sinumerik G33 K… = stoupání závitu, tj. posuv na otáčku.
      const kPitch = thrMatch ? clean.match(/\bK(\d*\.?\d+)/) : null;
      if (kPitch) modalFeed = parseFloat(kPitch[1]);
    }
    // X/Z = ABSOLUTNÍ adresa, U/W = PŘÍRŮSTKOVÁ (Fanuc). Do 15. 9. 2026 se
    // četly jednou třídou znaků (`[XU]`, `[ZW]`) a přírůstek se tedy bral jako
    // absolutní souřadnice. Nejvíc to bolelo na `G28 U0 W0`, které FANUC
    // hlavička i závěr vydávají (viz controlDialect.js): simulace z něj udělala
    // přejezd na ABSOLUTNÍ X0 Z0, tedy skrz celý obrobek do osy — a na konci
    // programu dokonce POSUVEM, protože se dědil modální G1. Falešné zajetí
    // v ⛔ panelu i nesmyslný odhad času a délky dráhy měl každý, kdo si
    // přepnul řídicí systém na Fanuc.
    const xMatch = clean.match(/X([-]?\d*\.?\d+)/);
    const zMatch = clean.match(/Z([-]?\d*\.?\d+)/);
    const uMatch = clean.match(/U([-]?\d*\.?\d+)/);
    const wMatch = clean.match(/W([-]?\d*\.?\d+)/);
    const rMatch = clean.match(/(?:R|CR=)([-]?\d*\.?\d+)/);
    const iMatch = clean.match(/I([-]?\d*\.?\d+)/);
    const kMatch = clean.match(/K([-]?\d*\.?\d+)/);
    let targetX = currentX, targetZ = currentZ, hasMove = false;
    // Přírůstek v ose X je stejná veličina jako X, takže v režimu DIAMON je
    // to taky PRŮMĚR (Fanuc: U = 2× radiální přírůstek).
    const xScale = prms.mode === 'DIAMON' ? 0.5 : 1;
    // G91 = X/Z jako přírůstky (Sinumerik/Heidenhain; typicky podprogram
    // zápichu `L20 P5`). Dřív se G91 ignorovalo a `G91 G1 Z-1.5` jelo na
    // absolutní Z-1,5. Fanuc (soustava A) má G90 jako cyklus, ne režim.
    if (ctrl !== 'fanuc') {
      if (/\bG91\b/.test(clean)) incMode = true;
      if (/\bG90\b/.test(clean)) incMode = false;
    }
    if (xMatch) { targetX = (incMode && !absAxis.has('X') ? currentX : 0) + parseFloat(xMatch[1]) * xScale; hasMove = true; }
    else if (uMatch) { targetX = currentX + parseFloat(uMatch[1]) * xScale; hasMove = true; }
    if (zMatch) { targetZ = (incMode && !absAxis.has('Z') ? currentZ : 0) + parseFloat(zMatch[1]); hasMove = true; }
    else if (wMatch) { targetZ = currentZ + parseFloat(wMatch[1]); hasMove = true; }
    if (gMatch || thrMatch) lastMoveType = type;
    if (hasMove) {
      if (type === 'G0' || type === 'G1') {
        pushPt({ x: targetX, z: targetZ, type, originalLineIdx: idx });
        if (tapCyc) { pushPt({ x: targetX, z: currentZ, type, originalLineIdx: idx }); targetZ = currentZ; }
      } else if (type === 'G2' || type === 'G3') {
        let arcR = rMatch ? parseFloat(rMatch[1]) : 0;
        if (!arcR && (iMatch || kMatch)) {
          const ci = iMatch ? parseFloat(iMatch[1]) : 0;
          const ck = kMatch ? parseFloat(kMatch[1]) : 0;
          arcR = Math.hypot(ci, ck);
        }
        if (arcR) {
          const p1 = { x: currentX, z: currentZ };
          const p2 = { x: targetX, z: targetZ };
          // Text už může mít G2/G3 prohozené kvůli flipX/flipZ (viz flipArc
          // v generateAutoGCode) — pro správný výpočet středu/směru oblouku
          // ve světových souřadnicích (a tedy správné zrcadlení v draw())
          // se musíme vrátit ke kanonickému smyslu otáčení.
          const effType = unflipArc ? (type === 'G2' ? 'G3' : 'G2') : type;
          // Střed zadaný I/K (přírůstek od počátku, v poloměru): přímo — z
          // poloměru hypot(I,K) by oblouk přes 180° (Fanuc, fanucArcIK.js)
          // vyšel kratší cestou na druhé straně.
          const arc = !rMatch && (iMatch || kMatch)
            ? { cx: currentX + (iMatch ? parseFloat(iMatch[1]) : 0), cz: currentZ + (kMatch ? parseFloat(kMatch[1]) : 0), r: arcR, error: false }
            : getArcParams(p1, p2, arcR, effType);
          if (!arc.error) {
            let sA = Math.atan2(p1.x - arc.cx, p1.z - arc.cz);
            let eA = Math.atan2(p2.x - arc.cx, p2.z - arc.cz);
            if (effType === 'G2' && eA > sA) eA -= 2 * Math.PI;
            if (effType === 'G3' && eA < sA) eA += 2 * Math.PI;
            // Počet vzorků úměrný délce oblouku (r·|úhel|), ne pevných 10 —
            // jinak by se degenerovaný mikro-oblouk (např. 0,02 mm) rozdělil
            // na 10 bodů a přehrávání simulace by na něm „zamrzlo".
            const arcLen = arc.r * Math.abs(eA - sA);
            const steps = Math.max(1, Math.min(48, Math.ceil(arcLen / 0.4)));
            for (let j = 1; j <= steps; j++) {
              const a = sA + (eA - sA) * (j / steps);
              const pt = { x: arc.cx + Math.sin(a) * arc.r, z: arc.cz + Math.cos(a) * arc.r, type, originalLineIdx: idx };
              if (j === 1) pt.arcParams = { cx: arc.cx, cz: arc.cz, r: arc.r, startAngle: sA, endAngle: eA, dir: type, tessSteps: steps };
              pushPt(pt);
            }
          } else {
            pushPt({ x: targetX, z: targetZ, type, originalLineIdx: idx });
          }
        } else {
          pushPt({ x: targetX, z: targetZ, type, originalLineIdx: idx });
        }
      }
      currentX = targetX; currentZ = targetZ;
    } else if (gMatch) {
      pushPt({ x: currentX, z: currentZ, type, originalLineIdx: idx });
    }
  });
  if (ex) {
    // Řádky rozbaleného programu → řádky původního textu (zvýraznění v editoru).
    for (const pt of path) if (pt.originalLineIdx != null) pt.originalLineIdx = ex.map[pt.originalLineIdx];
    for (const u of unsimulated) u.line = ex.map[u.line];
  }
  const ncWarnings = [...(dialect.note ? [{ line: -1, msg: dialect.note }] : []), ...(ex ? ex.warnings : [])];
  if (ncWarnings.length) path.ncWarnings = ncWarnings;
  if (unsimulated.length) path.unsimulated = unsimulated;
  return path;
}

// ── contour G-code parser (for initial import) ─────────────────
// ──────────────────────────────────────────────────────────────
// Konverze nakreslených „polotovar" objektů (isStock = true) na
// stockPoints pro CAM. Lines, arcs, polylines, rects → chain.
// ──────────────────────────────────────────────────────────────
export function buildStockPointsFromCanvas(camParams) {
  const stockObjs = state.objects.filter(o =>
    o.isStock && !o.isDimension && !o.isCoordLabel &&
    o.type !== 'constr' && o.type !== 'text' && o.type !== 'point'
  );
  if (stockObjs.length === 0) return [];

  // Rozložit polyline/rect na úsečky a oblouky, sjednotit s lines/arcs.
  /** @type {{p1:{x:number,y:number}, p2:{x:number,y:number}, type:'line'|'arc', cx?:number, cy?:number, r?:number, ccw?:boolean, long?:boolean}[]} */
  const segs = [];
  for (const obj of stockObjs) {
    if (obj.type === 'line') {
      segs.push({ p1: { x: obj.x1, y: obj.y1 }, p2: { x: obj.x2, y: obj.y2 }, type: 'line' });
    } else if (obj.type === 'arc') {
      const sa = obj.startAngle, ea = obj.endAngle;
      const p1 = { x: obj.cx + obj.r * Math.cos(sa), y: obj.cy + obj.r * Math.sin(sa) };
      const p2 = { x: obj.cx + obj.r * Math.cos(ea), y: obj.cy + obj.r * Math.sin(ea) };
      // p1 → p2 jde ve smyslu oblouku (ccw: false = po směru hodin, viz render).
      const ccw = obj.ccw !== false;
      const sweep = (((ccw ? ea - sa : sa - ea) % TWO_PI) + TWO_PI) % TWO_PI;
      segs.push({ p1, p2, type: 'arc', cx: obj.cx, cy: obj.cy, r: obj.r, ccw, long: sweep > Math.PI + 1e-6 });
    } else if (obj.type === 'polyline') {
      const vs = obj.vertices || [];
      const bs = obj.bulges || [];
      const count = obj.closed ? vs.length : vs.length - 1;
      for (let i = 0; i < count; i++) {
        const v1 = vs[i], v2 = vs[(i + 1) % vs.length];
        const b = bs[i] || 0;
        if (b !== 0) {
          const arc = bulgeToArc(v1, v2, b);
          // |bulge| > 1 ⇔ oblouk přes 180°
          if (arc) segs.push({ p1: { x: v1.x, y: v1.y }, p2: { x: v2.x, y: v2.y }, type: 'arc', cx: arc.cx, cy: arc.cy, r: arc.r, ccw: b > 0, long: Math.abs(b) > 1 + 1e-9 });
        } else {
          segs.push({ p1: { x: v1.x, y: v1.y }, p2: { x: v2.x, y: v2.y }, type: 'line' });
        }
      }
    } else if (obj.type === 'rect') {
      // Natočený obdélník přes skutečné rohy; nenatočený beze změny (min/max box)
      let c;
      if (obj.rotation) c = getRectCornersCCW(obj);
      else {
        const x1 = Math.min(obj.x1, obj.x2), x2 = Math.max(obj.x1, obj.x2);
        const y1 = Math.min(obj.y1, obj.y2), y2 = Math.max(obj.y1, obj.y2);
        c = [{x:x1,y:y1},{x:x2,y:y1},{x:x2,y:y2},{x:x1,y:y2}];
      }
      for (let i = 0; i < 4; i++) segs.push({ p1: c[i], p2: c[(i + 1) % 4], type: 'line' });
    } else if (obj.type === 'circle') {
      // Kružnice → dva půlkruhy (rozdělené vodorovně), aby vznikl uzavřený řetězec.
      const cx = obj.cx, cy = obj.cy, r = obj.r;
      const right = { x: cx + r, y: cy }, left = { x: cx - r, y: cy };
      segs.push({ p1: right, p2: left, type: 'arc', cx, cy, r, ccw: true });
      segs.push({ p1: left,  p2: right, type: 'arc', cx, cy, r, ccw: true });
    }
  }
  if (segs.length === 0) return [];

  // Seřadit do řetězce – propojit segmenty podle koncových bodů.
  // Tolerance 0.01 mm pokrývá výsledky offset+trim (zaokrouhlování v render).
  // Bi-directional walking: chain rozšiřujeme z obou konců, aby se vždy
  // sebraly všechny propojené segmenty bez ohledu na pořadí v state.objects.
  const tol = 0.01;
  const eq = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < tol;
  // Vyber startovní segment s nejvyšším X (pravá strana, blízko sklíčidla)
  // — vhodný startpoint pro polotovar v soustružnické konvenci.
  let bestIdx = 0, bestX = -Infinity;
  for (let i = 0; i < segs.length; i++) {
    const sx = Math.max(segs[i].p1.x, segs[i].p2.x);
    if (sx > bestX) { bestX = sx; bestIdx = i; }
  }
  const chain = [segs.splice(bestIdx, 1)[0]];
  let safety = segs.length * 2 + 5;
  let extended = true;
  while (segs.length > 0 && extended && safety-- > 0) {
    extended = false;
    // 1) Forward: navázat za konec
    const tail = chain[chain.length - 1].p2;
    let fIdx = -1, fRev = false;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (eq(s.p1, tail)) { fIdx = i; break; }
      if (eq(s.p2, tail)) { fIdx = i; fRev = true; break; }
    }
    if (fIdx !== -1) {
      const seg = segs.splice(fIdx, 1)[0];
      if (fRev) {
        const tmp = seg.p1; seg.p1 = seg.p2; seg.p2 = tmp;
        if (seg.type === 'arc') seg.ccw = !seg.ccw;
      }
      chain.push(seg);
      extended = true;
      continue;
    }
    // 2) Backward: navázat před začátek
    const head = chain[0].p1;
    let bIdx = -1, bRev = false;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (eq(s.p2, head)) { bIdx = i; break; }
      if (eq(s.p1, head)) { bIdx = i; bRev = true; break; }
    }
    if (bIdx !== -1) {
      const seg = segs.splice(bIdx, 1)[0];
      if (bRev) {
        const tmp = seg.p1; seg.p1 = seg.p2; seg.p2 = tmp;
        if (seg.type === 'arc') seg.ccw = !seg.ccw;
      }
      chain.unshift(seg);
      extended = true;
    }
  }

  // Inverzní mapování canvas → CNC (zrcadlí transformaci v handleSendToCanvas).
  // Osy výkresu určuje typ stroje v CAD, ne pohled „Karusel" v CAM — stejně
  // jako u kontury (runCncExport).
  const isDia = camParams.mode === 'DIAMON';
  const isKarusel = state.machineType === 'karusel';
  const fromCanvas = (cx, cy) => {
    const xRadius = isKarusel ? cx : cy;
    const z = isKarusel ? cy : cx;
    const X = isDia ? xRadius * 2 : xRadius;
    return { X, Z: z };
  };
  const round3 = v => Math.round(v * 1000) / 1000;

  // První bod = G0 na začátek řetězce.
  const pts = [];
  let id = Date.now() + 1000;
  const startCnc = fromCanvas(chain[0].p1.x, chain[0].p1.y);
  pts.push({ id: id++, type: 'G0', x: round3(startCnc.X), z: round3(startCnc.Z), r: 0, mode: 'ABS' });
  for (const seg of chain) {
    const endCnc = fromCanvas(seg.p2.x, seg.p2.y);
    if (seg.type === 'line') {
      pts.push({ id: id++, type: 'G1', x: round3(endCnc.X), z: round3(endCnc.Z), r: 0, mode: 'ABS' });
    } else if (seg.type === 'arc') {
      // V canvasu: CCW (ccw=true) = kladný smysl. Pro soustruh (Z→x, X→y) se smysl nemění;
      // u karuselu (X→x, Z→y) je prohození os ZRCADLENÍ (ne otočení), takže CCW
      // ve výkresu je v rovině CAM (Z vodorovně, X svisle) CW. V CAM: G3 = CCW, G2 = CW.
      const cnc = (seg.ccw !== isKarusel) ? 'G3' : 'G2';
      // Oblouk přes 180° = ZÁPORNÉ R (konvence G-kódu i getArcParams, viz
      // arcSign.js). Kladné R by z něj udělalo kratší oblouk na druhé straně.
      pts.push({ id: id++, type: cnc, x: round3(endCnc.X), z: round3(endCnc.Z), r: round3(seg.long ? -seg.r : seg.r), mode: 'ABS' });
    }
  }
  return pts;
}

// Parser řádků G-kódu do bodů {type, x, z, r, mode} v daném rozsahu řádků.
// `startLine` inclusive, `endLine` exclusive. Polohu/typ trackujeme lokálně,
// aby polotovarová sekce nebyla ovlivněna posledním bodem kontury.
// `mode` = zápis X ('DIAMON' průměr / jinak poloměr) — potřeba jen pro střed
// oblouku z I/K; řádek DIAMON/DIAMOF v textu ho přepíše.
export function _parseGCodeRange(lines, startLine, endLine, idBase, mode = 'DIAMON') {
  const pts = [];
  let currentType = 'G1', idCounter = idBase, lastX = 100, lastZ = 0;
  let xDiv = mode === 'DIAMON' ? 2 : 1;
  for (let i = startLine; i < endLine; i++) {
    const line = lines[i];
    let clean = (line || '').toUpperCase().trim();
    if (!clean || clean.startsWith(';') || clean.startsWith('(') || clean.startsWith('%')) continue;
    // Komentář ZA kódem se musí odříznout stejně jako v parseManualGCodeToPath.
    // Bez toho se souřadnice četly i z textu komentáře — `G0 Z2 ; najedeme nad
    // X50` dalo bod X50 Z2 místo pouhého Z2 (import kontury z G-kódu).
    const semiIdx = clean.indexOf(';');
    if (semiIdx >= 0) clean = clean.substring(0, semiIdx).trim();
    const parenIdx = clean.indexOf('(');
    if (parenIdx >= 0) clean = clean.substring(0, parenIdx).trim();
    if (!clean) continue;
    clean = spaceWords(clean);                          // `G2X50Z-15R5` jako výše
    if (/\bDIAMON\b/.test(clean)) xDiv = 2;
    else if (/\bDIAMOF\b/.test(clean)) xDiv = 1;
    const gMatch = clean.match(/\bG0?([0-3])\b/);
    if (gMatch) currentType = 'G' + gMatch[1];
    // Číslo i s úvodní tečkou (`Z-.5`, `X.8` — běžný fanucovský zápis) i s
    // koncovou (`X10.`). Dřív `\d+` vyžadovalo číslici před tečkou, takže
    // `Z-.5` se tiše nepřečetlo a bod zůstal na předchozím Z.
    const NUM = '(-?(?:\\d+\\.?\\d*|\\.\\d+))';
    const xMatch = clean.match(new RegExp('X' + NUM));
    const zMatch = clean.match(new RegExp('Z' + NUM));
    const rMatch = clean.match(new RegExp('(?:R|CR=)' + NUM));
    const iMatch = clean.match(new RegExp('I' + NUM));
    const kMatch = clean.match(new RegExp('K' + NUM));
    if (xMatch || zMatch) {
      const newX = xMatch ? parseFloat(xMatch[1]) : lastX;
      const newZ = zMatch ? parseFloat(zMatch[1]) : lastZ;
      let rVal = rMatch ? parseFloat(rMatch[1]) : 0;
      if (!rVal && (iMatch || kMatch) && (currentType === 'G2' || currentType === 'G3')) {
        // I/K = přírůstek od začátku oblouku ke středu, I vždy v POLOMĚRU
        // (Fanuc; Sinumerik 840D i pod DIAMON), X podle zápisu (průměr/poloměr).
        // Ze středu se pozná oblouk přes 180° → záporné R (konvence getArcParams
        // a G-kódu). Dřív kladné R = vždy kratší oblouk na opačné straně.
        const ci = iMatch ? parseFloat(iMatch[1]) : 0;
        const ck = kMatch ? parseFloat(kMatch[1]) : 0;
        const x1 = lastX / xDiv, cx = x1 + ci, cz = lastZ + ck;
        rVal = arcSignedR({ r: Math.hypot(ci, ck), dir: currentType, cx, cz, x2: newX / xDiv, z2: newZ }, x1, lastZ);
      }
      pts.push({ id: idCounter++, type: currentType, x: newX, z: newZ, r: rVal, mode: 'ABS' });
      lastX = newX; lastZ = newZ;
    }
  }
  return pts;
}

// Kompatibilní wrapper – jen kontura (žádné STOCK_START/END značky).
export function parseContourGCode(text, { mode = 'DIAMON' } = {}) {
  const lines = text.split('\n');
  return _parseGCodeRange(lines, 0, lines.length, Date.now(), mode);
}

// Rozdělí G-kód podle značek STOCK_START / STOCK_END do dvou sekcí.
// Vrací { contour: pts[], stock: pts[] }. Pokud značky chybí, vrátí jen konturu.
export function parseContourAndStockGCode(text, { mode = 'DIAMON' } = {}) {
  const lines = text.split('\n');
  let stockStart = -1, stockEnd = lines.length;
  // Díra pro vyvrtávání nakreslená jako SAMOSTATNÝ řetěz (storage/fileIO.js,
  // cam/boreContour.js) — sekce DIRA_START…DIRA_END; do kontury nepatří.
  let boreStart = -1, boreEnd = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const u = (lines[i] || '').toUpperCase();
    if (u.includes('STOCK_START')) stockStart = i;
    else if (u.includes('STOCK_END') && stockStart !== -1 && stockEnd === lines.length) stockEnd = i;
    else if (u.includes('DIRA_START')) boreStart = i;
    else if (u.includes('DIRA_END') && boreStart !== -1 && boreEnd === lines.length) boreEnd = i;
  }
  const idBase = Date.now();
  const bore = boreStart === -1 ? [] : _parseGCodeRange(lines, boreStart + 1, boreEnd, idBase + 200000, mode);
  const contourEnd = Math.min(stockStart === -1 ? lines.length : stockStart, boreStart === -1 ? lines.length : boreStart);
  const contour = _parseGCodeRange(lines, 0, contourEnd, idBase, mode);
  const stock = stockStart === -1 ? [] : _parseGCodeRange(lines, stockStart + 1, stockEnd, idBase + 100000, mode);
  return { contour, stock, bore };
}
