// Kontrola pravidel CAM — ZÁPICH V DÍŘE a VNITŘNÍ ZÁVIT (pravidlo 13).
//
// Obě operace se emitují ve SKUTEČNÝCH souřadnicích s nástrojem obráceným
// radiálně (ostřím ven, tyč k ose — cam/toolRadialFlip.js). Obecná měření
// kontroly (vrstvy hrubování, vnější polotovar, neotočený nůž) na ně
// nesedí: hlásila desítky „kolizí" po stovkách mm² a třísku 35 mm u závitu
// (9. 12. 2026). Tady se měří jen to, co pravidla 13 a 17 pro tyto operace
// říkají, nad polotovarem s dírou tak, jak ho vidí simulace (`simStockArgs`):
//
//  • P2 kolize — validátor (destička i tyč otočené radiálně).
//  • P13 šikmý rychloposuv v díře — „nikdy šikmo z/do bezpečné polohy přes
//    stěnu díry": G0, který mění X i Z, s koncem za čelem polotovaru.
//  • Zápich (pravidlo 17, v díře zrcadlo podle pravidla 13):
//    – P17 krok zápichů nad 0,8 × šířka destičky,
//    – P17 úběr mimo zápich (za dnem, před bokem u ústí, za druhým bokem;
//      tolerance 0,05 mm od hrany, 0,01 mm²),
//    – P17 zápich nedobraný (jen s dokončením: zbytek v obdélníku zápichu
//      nad 0,05 mm průměrně na šířku — rohový rádius destičky se nepočítá).

import { pathToFileURL } from 'url';
import { join } from 'path';

const imp = (root, p) => import(pathToFileURL(join(root, p)).href);

/** Je program zápich v díře / vnitřní závit? */
export async function isInnerOp(root, params) {
  const { radialFlip } = await imp(root, 'js/calculators/cam/toolRadialFlip.js');
  return radialFlip(params);
}

/**
 * @param root kořen repa
 * @param r výsledek runCamProg ({ calcSim, S, gcode })
 * @returns {Promise<{label:string, rows:{label:string, items:string[]}[]}>}
 */
export async function innerOpCheck(root, r) {
  const { MaterialRemoval } = await imp(root, 'js/calculators/cam/materialRemoval.js');
  const { validateToolpath } = await imp(root, 'js/calculators/cam/collisionValidator.js');
  const { simStockArgs } = await imp(root, 'js/calculators/cam/sim/grooveSim.js');
  const { threadInnerActive } = await imp(root, 'js/calculators/cam/toolRadialFlip.js');
  const { getInsert } = await imp(root, 'js/calculators/cam/inserts/index.js');
  const { polyIntersect, polyArea } = await imp(root, 'js/geom/geomCore.js');

  const P = r.S.params;
  const path = r.calcSim.simPath;
  const thread = threadInnerActive(P);
  const s = (P.roughingSide || 'right') === 'left' ? -1 : 1;   // zleva: nástroj zrcadlený v Z (jako simulace, backside)
  const [sp, segs] = simStockArgs(r.S, r.calcSim);
  const rm = new MaterialRemoval(sp, segs);
  const rows = [];

  // P2 — kolize (validátor jako simulace).
  const coll = rm.valid ? validateToolpath(path, sp, segs, { backside: s < 0, planStock: true }) : [];
  rows.push({ label: 'P2 kolize', items: coll.map(q => `${q.kind} ${q.area.toFixed(1)} mm² @X${q.x.toFixed(2)} Z${q.z.toFixed(2)}`) });

  // Čelo polotovaru (ústí díry): nejvyšší Z polotovaru zprava, nejnižší zleva.
  const before = rm.valid ? rm.model.loops.map(l => l.map(q => ({ ...q }))) : [];
  let zFront = null;
  for (const l of before) for (const q of l) if (zFront === null || s * q.z > s * zFront) zFront = q.z;
  const inside = (q) => zFront !== null && s * (q.z - zFront) < -1e-6;

  // P13 — šikmý rychloposuv v díře.
  const diag = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (b.type !== 'G0') continue;
    if (Math.abs(b.x - a.x) > 1e-6 && Math.abs(b.z - a.z) > 1e-6 && (inside(a) || inside(b))) {
      diag.push(`X${a.x.toFixed(3)} Z${a.z.toFixed(3)} → X${b.x.toFixed(3)} Z${b.z.toFixed(3)}`);
    }
  }
  rows.push({ label: 'P13 šikmý rychloposuv v díře', items: diag });

  let label = thread ? `vnitřní závit ${P.threadName || ''} — měřeno ve skutečném světě (nástroj otočený radiálně)`
    : 'zápich v díře — měřeno ve skutečném světě (nástroj otočený radiálně)';

  if (!thread) {
    const w = getInsert(P).widthZ || 0;
    const zA = parseFloat(P.partOffZ);
    const W = Math.max(0, parseFloat(P.grooveWidth) || 0) || w;
    const zB = zA - s * W;
    const rBot = parseFloat(P.grooveBottomX) || 0;
    const z0 = Math.min(zA, zB), z1 = Math.max(zA, zB);
    label = `zápich v díře Z${zA}…${zB}, dno r${rBot}, destička ${w} mm — měřeno ve skutečném světě (nástroj otočený radiálně)`;

    // P17 — krok zápichů: radiální pohyby VEN (aspoň 0,5 mm), Z různá.
    const zs = [];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      if (b.type === 'G0' || !(b.x - a.x > 0.5) || Math.abs(b.z - a.z) > 0.01) continue;
      if (!zs.some(z => Math.abs(z - b.z) < 0.01)) zs.push(b.z);
    }
    zs.sort((p, q) => p - q);
    const step = [];
    for (let i = 1; i < zs.length; i++) {
      if (zs[i] - zs[i - 1] > 0.8 * w + 1e-6) step.push(`Z${zs[i - 1].toFixed(3)} → Z${zs[i].toFixed(3)}: ${(zs[i] - zs[i - 1]).toFixed(3)} mm (smí ${(0.8 * w).toFixed(3)})`);
    }
    rows.push({ label: 'P17 krok zápichů nad 0,8 × šířka destičky', items: step });

    // Úběr po celém programu.
    const over = [], left = [];
    if (rm.valid && Number.isFinite(zA) && rBot > 0) {
      rm.advanceTo(path, path.length - 1);
      const after = rm.model.loops;
      const box = (x0, x1, za, zb) => [{ x: x0, z: za }, { x: x1, z: za }, { x: x1, z: zb }, { x: x0, z: zb }];
      const area = (loops, b) => { try { return Math.abs(polyArea(polyIntersect(loops, [b]))); } catch { return 0; } };
      const removedIn = (b) => area(before, b) - area(after, b);
      const R = rBot + 100, Zn = Math.min(z0, zFront ?? z0) - 200, Zf = Math.max(z1, zFront ?? z1) + 200;
      const zNear = s > 0 ? z1 : z0, zFar = s > 0 ? z0 : z1;
      const parts = [
        ['za dnem', box(rBot + 0.05, R, Zn, Zf)],
        ['před bokem u ústí', s > 0 ? box(0, R, zNear + 0.05, Zf) : box(0, R, Zn, zNear - 0.05)],
        ['za druhým bokem', s > 0 ? box(0, R, Zn, zFar - 0.05) : box(0, R, zFar + 0.05, Zf)],
      ];
      for (const [name, b] of parts) {
        const a = removedIn(b);
        if (a > 0.01) over.push(`${name}: ${a.toFixed(2)} mm²`);
      }
      // Nedobraný zápich (jen s dokončením): stěna díry v místě zápichu =
      // nejvyšší materiál PŘED programem pod dnem zápichu ve sloupci zápichu.
      const doFinish = !!P.doFinishing && ((parseFloat(P.finishAllowance) || 0) > 1e-6 || (parseFloat(P.grooveChamfer) || 0) > 0);
      if (doFinish) {
        const g = box(0, rBot, z0, z1);
        const rest = area(after, g);
        if (rest / Math.max(W, 1e-6) > 0.05) left.push(`zbytek ${rest.toFixed(2)} mm² (⌀ ${(rest / W).toFixed(3)} mm na šířku)`);
      }
    }
    rows.push({ label: 'P17 úběr mimo zápich', items: over });
    rows.push({ label: 'P17 zápich nedobraný', items: left });
  }
  return { label, rows };
}
