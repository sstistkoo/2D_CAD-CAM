// SJEZD NA ZAČÁTEK RAMPY BOKEM DO KLÍNU (audit CAM 25. 11. 2026, pravidlo 6):
// začátek rampy leží nad zbytkem jen pod NOSEM — plán i emise měří stopou
// nosu. Spodní hrana polygonu sahá za špičkou proti směru řezu a při svislém
// sjezdu zabere do klínu odlitku u stěny (pocket-wall-at-plunge-angle
// `N2440`: vrstva X16,978, sjezd na Z209,927, klín odlitku Z214–219,
// 4,32 mm² proti syrovému odlitku, pod nosem nic). Celá rampa se proto
// posune po směru řezu (po 0,25 mm), až sjezd (4 mm nad začátek rampy) celou
// destičkou z plánovacího zbytku neubere víc než 0,1 mm²; dosednutí musí
// zůstat aspoň 1 mm před koncem těla. Klín, ke kterému se nesmí, zůstane
// stát (jako stín čáry zanoření). Jen polygon.
//
// POSUN NESMÍ SKONČIT V MATERIÁLU (průchod nožů 25. 12. 2026, odlitek úsek 9
// TG, ap 1,5): v údolí pod mělčí vrstvou leží posunutý začátek 0,41 mm pod
// povrchem, `G1 X21.722` 90°. Rampa se proto prodlouží zpět po téže přímce,
// až nos vyjede ze skutečného zbytku. A krok po svahu, který začínal na dně
// před posunutým dosednutím (`G1 X20.832` 90°), začne až od něj.
import { polyArea, toolSweep } from '../../../geom/geomCore.js';
import { toolFootprint } from '../materialRemoval.js';

/**
 * @param {object} o
 * @param {object} o.prms parametry CAM
 * @param {Array<any>|null} [o.notes] kam přidat hlášení o vynechaném kroku
 * @param {string} o.shape tvar destičky
 * @param {any} o.planStock plánovací zbytek (s offsetem polotovaru)
 * @param {any} o.realStock skutečný zbytek
 * @param {number} o.plungeTan tan úhlu zanoření
 * @param {(x1:number,z1:number,x2:number,z2:number)=>(number|null)} o.planCutArea úběr celé destičky z plánovacího zbytku
 */
export function makeRampWedgeShift({ prms, notes = null, shape, planStock, realStock, plungeTan, planCutArea }) {
  /** @type {Array<{x:number,z0:number,z1:number}>} posunuté rampy: na jejich špičku navazuje další krok řetězu */
  const shiftedTips = [];
  let noseFoot = null;
  const noseCut = (stock, x, z) => {
    noseFoot = noseFoot || toolFootprint(prms);
    return Math.abs(polyArea(stock.collide(toolSweep(noseFoot, [{ x: x + 4, z }, { x, z }]))));
  };
  // Jen to, co ubere destička MIMO stopu nosu (nos sjíždí na začátek rampy
  // podle plánu — i do pásu přídavku polotovaru, pravidlo 9).
  const sideCut = (x, z) => {
    const a = planCutArea(x + 4, z, x, z);
    if (a === null) return null;
    try { return a - noseCut(planStock, x, z); } catch { return null; }
  };
  // Posunutý začátek pod povrchem → zpět nahoru po přímce rampy.
  const liftStart = (r0, r, x, zS, side, zDir) => {
    if (!realStock) return r;
    try {
      if (noseCut(realStock, r.x0, r.z0) - noseCut(realStock, r0.x0, r0.z0) < 0.1) return r;
      const tan = (r.x0 - x) / Math.abs(zS - r.z0);
      if (!(tan > 1e-3)) return r;
      for (let d = 0.1; d < 0.25 * 200; d += 0.1) {
        const q = { ...r, x0: r.x0 + tan * d, z0: r.z0 - zDir * d };
        const s = sideCut(q.x0, q.z0);
        if (s === null || s > side + 0.5) return r;
        if (noseCut(realStock, q.x0, q.z0) < 0.05) return q;
      }
    } catch { /* bez modelu zbytku zůstane posun */ }
    return r;
  };
  // Hlava posunuté rampy po přímce, kterou už vyřízla vrstva nad ní, se nejede
  // (pravidlo 5; ap 1, úsek 9 TG: 3,7 mm vzduchem) — jen úsek od 1 mm.
  const trimHead = (r, x, zS, side) => {
    if (!realStock) return r;
    const len = Math.hypot(r.x0 - x, r.z0 - zS), n = Math.floor(len / 0.1);
    let best = r;
    try {
      noseFoot = noseFoot || toolFootprint(prms);
      for (let k = 10; k < n; k++) {
        const t = k * 0.1 / len, q = { ...r, x0: r.x0 + (x - r.x0) * t, z0: r.z0 + (zS - r.z0) * t };
        const cut = Math.abs(polyArea(realStock.collide(toolSweep(noseFoot, [{ x: r.x0, z: r.z0 }, { x: q.x0, z: q.z0 }]))));
        if (cut > 0.01 * k * 0.1 || noseCut(realStock, q.x0, q.z0) > 0.05) break;
        const s = sideCut(q.x0, q.z0);
        if (s === null || s > side + 0.1) break;
        best = q;
      }
    } catch { /* bez modelu zbytku se nezkracuje */ }
    return best;
  };
  /** Posune rampu z klínu; true = posunuto. */
  const shiftRampOffWedge = (pass, zDir) => {
    if (shape !== 'polygon' || !planStock) return false;
    const r = pass.ramp;
    if (!r || !Number.isFinite(r.x0) || !Number.isFinite(r.z0)) return false;
    // Záběr mimo nos klesá, jak se sjezd vzdaluje od klínu; posune se tam,
    // kde už neklesá (zbyde jen stálý dotek pásu přídavku, pocket-wall 0,83),
    // a jen když tím klesne aspoň o 0,5 mm² (tolerance doteku bokem, P6).
    const a0 = sideCut(r.x0, r.z0);
    if (a0 === null || a0 <= 0.5) return false;
    let prev = a0;
    for (let k = 1; k <= 200; k++) {
      const dz = -zDir * 0.25 * k;   // po směru řezu (zprava: −Z)
      const zl = pass.zStart - dz;
      if (zDir * (zl - pass.zEnd) > -1) return false;
      const a = sideCut(r.x0, r.z0 - dz);
      if (a === null) return false;
      if (prev - a < 0.01) {
        if (a0 - a < 0.5) return false;
        pass.ramp = trimHead(liftStart(r, { ...r, z0: r.z0 - dz }, pass.x, zl, a, zDir), pass.x, zl, a);
        shiftedTips.push({ x: pass.x, z0: pass.zStart, z1: zl });
        pass.zStart = zl;
        return true;
      }
      prev = a;
    }
    return false;
  };
  /**
   * Rampa začínající na dně vrstvy v místě, odkud se její dosednutí posunulo:
   * krok po svahu (`slopeTail`) začne až na novém dosednutí, vejde-li se úhel
   * zanoření; jinak se posune celá i se svým dosednutím (ap 1, úsek 6 TG:
   * `G1 X16.454` 90° o 1 mm před vrstvou nad ní).
   */
  const startAfterShiftedTip = (pass, zDir) => {
    const r = pass.ramp;
    if (shape !== 'polygon' || !r || pass.rampFeedFrom || !(plungeTan > 0)) return false;
    const t = shiftedTips.find(q => Math.abs(q.x - r.x0) < 1e-3 && zDir * (r.z0 - q.z0) > -1e-3 && zDir * (q.z1 - r.z0) > 1e-3);
    if (!t) return false;
    if (!pass.slopeTail || zDir * (pass.zStart - t.z1) < (r.x0 - pass.x) / plungeTan) {
      const zl = pass.zStart + t.z1 - r.z0;
      if (zDir * (pass.zEnd - zl) < 1) return false;
      const own = shiftedTips.find(q => q.x === pass.x && Math.abs(q.z1 - pass.zStart) < 1e-6);   // už posunutá z klínu
      if (own) own.z1 = zl; else shiftedTips.push({ x: pass.x, z0: pass.zStart, z1: zl });
      pass.zStart = zl;
    }
    pass.ramp = { ...r, z0: t.z1 };
    return true;
  };
  /** Nejdřív z klínu u stěny, pak až za posunuté dosednutí vrstvy nad ní; true = posunuto. */
  const settleRampStart = (pass, zDir) => {
    const a = shiftRampOffWedge(pass, zDir), b = startAfterShiftedTip(pass, zDir);
    return a || b;
  };
  // KROK ŘETĚZU ZA POSUNUTOU RAMPOU navazuje na NOVOU špičku — ke staré by sjel
  // kolmo nevybraným klínem (ap 1, úsek 8: VJ `G1 X8.739` 90°, tříska 3,9 mm;
  // DJ a TG `G1 X13.739` 90°, posun se nepřenášel přes další krok řetězu).
  const MIN_BODY = 0.5;   // kratší vrstva za posunutou rampou se nevydá [mm]
  const lost = [];        // špičky nevydaných kroků
  const near = (t, f) => Math.abs(t.x - f.x) < 1e-3 && Math.abs(t.z0 - f.z) < 1e-3;
  const tipOf = (pass) => (pass.rampFeedFrom && pass.ramp ? shiftedTips.find(t => near(t, pass.rampFeedFrom)) : null);
  /** Posune krok řetězu za posunutou špičkou; vrací posun v Z (0 = beze změny). */
  const followShiftedTip = (pass, zDir) => {
    const t = tipOf(pass);
    if (!t) return 0;
    const d = t.z1 - t.z0;
    if (!(zDir * (pass.zEnd - pass.zStart - d) > MIN_BODY)) return 0;
    shiftedTips.push({ x: pass.x, z0: pass.zStart, z1: pass.zStart + d });
    pass.rampFeedFrom = { ...pass.rampFeedFrom, z: t.z1 };
    pass.ramp = { ...pass.ramp, z0: pass.ramp.z0 + d };
    pass.zStart += d;
    return d;
  };
  /**
   * Na krok řetězu už za posunutou špičkou není místo (nebo se nevydal krok nad
   * ním) → nevydá se a zbytek se nahlásí (pravidlo 6).
   */
  const chainStepLost = (pass, prev) => {
    if (shape !== 'polygon' || pass.type !== 'long' || !pass.rampFeedFrom || !pass.ramp || (prev && prev.noRetract)) return false;
    const zDir = pass.backside ? 1 : -1, t = tipOf(pass);
    const noRoom = t && !(zDir * (pass.zEnd - pass.zStart - (t.z1 - t.z0)) > MIN_BODY);
    if (!noRoom && !lost.some(q => near(q, pass.rampFeedFrom))) return false;
    lost.push({ x: pass.x, z0: pass.zStart });
    if (notes) {
      const zs = [pass.ramp.z0, pass.zStart, pass.zEnd];
      notes.push({ type: 'warning', zones: [{ zLo: Math.min(...zs), zHi: Math.max(...zs), x: pass.x }],
        msg: `Vjezd (pravidlo 6): nejnižší krok kapsy vynechán — za rampou posunutou od stěny na něj nezbylo místo. Zbytek dobere dokončení nebo jiný nástroj.` });
    }
    return true;
  };
  return { followShiftedTip, chainStepLost, settleRampStart };
}
