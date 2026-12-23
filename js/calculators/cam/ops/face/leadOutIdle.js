// ČELNĚ: dojezd „bez schodků“, který nic neodebere, se odstřihne (pravidlo 5).
//
// Dojezd (`contourLeadOut`) šplhá po offsetu kontury od konce průchodu ke konci
// předchozí (mělčí) vrstvy a sloupává schod mezi nimi. U kulaté destičky ale
// schod často odebral už oblouk nosu předchozího průchodu — hlavně když průchod
// skončil o kus dál než ten předchozí (mez držáku / kontury se posouvá). Dojezd
// pak jede posuvem vzduchem (part-18-face-big-radius `N2380` 4,9 mm, `N3610`
// 3,0 mm, `N5980` 3,6 mm: nová plocha 0,01 mm² na 4,9 mm dráhy).
//
// Měří se jen geometrie drah: plocha, kterou stopa úseku dojezdu přidá k obálce
// vlastního průchodu, mělčích průchodů v okolí a jejich dojezdů. Úseky z KONCE
// dojezdu, které nepřidají skoro nic, se zahodí. Začátek se nechává, i kdyby
// byl vzduchem: navazuje na něj úsek, který řeže, a jinudy se tam nedojede.
// Úsek, jehož stopa celá leží nad PLÁNOVACÍM obrysem polotovaru (`stockLoop`,
// s přídavkem), jede vzduchem: dojezd nad už sraženým polotovarem (úsek po
// předchozím, odlitek Z −3,75 nad X 29,8) jinak „řezal“ 3 mm².

import { toolSweep, polyUnion, polyDifference, polyIntersect, polyArea } from '../../../../geom/geomCore.js';

/** Stejná mez jako P5 v `scripts/cam_rules_check.mjs` (mm² na mm dráhy = „nic neubral“). */
export const LEAD_IDLE_AREA_PER_MM = 0.01;
/**
 * Šum booleovských operací (Clipper2, přesnost 1e-4 na souřadnici) v ploše
 * pásu po dráze: obě hrany pásu se zaokrouhlí, tedy až ~1e-4 mm² na mm a hranu.
 * Přičítá se ke KAŽDÉMU porovnání s mezí — o úseku přesně na mezi pak
 * nerozhoduje poslední číslice (u7-VJ čelně: 0,23412 / 0,23420 proti 0,23412
 * podle polohy dílu, 18. 12. 2026).
 */
const AREA_NOISE_PER_MM = 2e-4;
/** Délka posuvu vzduchem, od které je to porušení P5 (). */
const AIR_RUN_P5 = 3;

// MÍSTNÍ SOUŘADNICE (18. 12. 2026, karusel zrcadlem čelně u1-SB): booleovské
// operace (Clipper2, přesnost 1e-4) dávaly u téže geometrie jinou plochu podle
// absolutní polohy dílu — nová plocha dojezdu 0,013 proti 0,022 mm² při prahu
// 0,019 (široké tělo SB). Měří se proto v soustavě s počátkem v Z průchodu.
const segPts = (s, z0 = 0) => [{ x: s.x1, z: s.z1 - z0 }, { x: s.x2, z: s.z2 - z0 }];
const leadPts = (lo, z0 = 0) => lo.flatMap((s, k) => (k ? [{ x: s.x2, z: s.z2 - z0 }] : segPts(s, z0)));

/**
 * Odstřihne nečinný konec dojezdů čelních průchodů.
 * @param {{ passes: any[], foot: {x:number,z:number}[]|null, faceLeft: boolean, step: number, stockLoop?: {x:number,z:number}[]|null, bodyWide?: boolean }} o
 * @returns {number} počet upravených dojezdů
 */
export function trimIdleLeadOuts({ passes, foot, faceLeft, step, stockLoop = null, bodyWide = false }) {
  if (!foot || foot.length < 3 || !(step > 0)) return 0;
  const dir = faceLeft ? -1 : 1;   // směr k obrobené (mělčí) straně
  const face = passes.filter(p => p.type === 'face');
  let changed = 0;
  for (let i = 0; i < face.length; i++) {
    const p = face[i];
    const lo = p.contourLeadOut;
    if (!lo || lo.length === 0) continue;
    try {
      const z0 = p.z;
      const stockL = stockLoop ? stockLoop.map(q => ({ x: q.x, z: q.z - z0 })) : null;
      let cov = toolSweep(foot, [{ x: p.xStart, z: 0 }, { x: p.xEnd, z: 0 }]);
      // Mělčí průchody, které už jely (dřív v pořadí) a leží do dvou kroků.
      let shallower = false;
      for (let j = 0; j < i; j++) {
        const q = face[j], d = dir * (q.z - p.z);
        if (d < -0.02 || d > 2 * step + 0.02) continue;
        shallower = true;
        cov = polyUnion(cov, toolSweep(foot, [{ x: q.xStart, z: q.z - z0 }, { x: q.xEnd, z: q.z - z0 }]));
        if (q.contourLeadOut && q.contourLeadOut.length) cov = polyUnion(cov, toolSweep(foot, leadPts(q.contourLeadOut, z0)));
      }
      // Nová plocha každého úseku (v pořadí jízdy, obálka roste).
      const gain = [];
      for (const s of lo) {
        const len = Math.hypot(s.x2 - s.x1, s.z2 - s.z1);
        if (len < 1e-9) { gain.push({ len, a: 0 }); continue; }
        const sw = toolSweep(foot, segPts(s, z0));
        // Polotovar rozhoduje jen o úseku CELÉM nad ním (jasný vzduch). Ořez nové
        // plochy polotovarem ne: obálka `cov` je větší než skutečný úběr a dojezd
        // po 45° mezní čáře (part-23, 1,65 mm²) by vypadl.
        const lim = (LEAD_IDLE_AREA_PER_MM + AREA_NOISE_PER_MM) * Math.max(len, 1e-9);
        const hasStock = stockL && stockL.length > 2;
        let air = hasStock && Math.abs(polyArea(polyIntersect(sw, [stockL]))) < lim;
        // POLYGON: široké tělo (CB 12,9 mm) se šikmým dojezdem dotkne polotovaru,
        // i když NOVÁ plocha leží celá nad ním — dojezd po mezní čáře dosahu nad
        // podříznutím, odlitek pod ní (průchod nožů čelně 16. 12. 2026, úsek 10
        // CB/SB: 10,2 mm, nová plocha 0,93 mm², z toho v polotovaru 0,005 mm²;
        // úsek 5 SB/CL/WL). Tam rozhoduje nová plocha ořezaná polotovarem.
        // Kulatá ne (viz výš, part-23: S5 dojezd po 45° do konce mezní čáry).
        // PRVNÍ VRSTVA (žádný mělčí průchod v obálce): obálka je jen vlastní stopa,
        // větší než úběr být nemůže → rozhoduje taky nová plocha v polotovaru.
        // Dojezd zpět k mezi úseku nad pásem, který už obrobil dřívější úsek
        // (průchod nožů čelně, úsek 8 R3: 4,2 mm vzduchem po osazení Z 76,7).
        if (!air && hasStock && (bodyWide || !shallower) && Math.abs(polyArea(polyIntersect(polyDifference(sw, cov), [stockL]))) < lim) air = true;
        gain.push({ len, air, a: air ? 0 : Math.abs(polyArea(polyDifference(sw, cov))) });
        cov = polyUnion(cov, sw);
      }
      let keep = lo.length;
      // Úsek celý nad polotovarem delší než mez P5 (3 mm) uprostřed dojezdu: kus za
      // ním nestojí za posuv vzduchem — dojezd končí před ním (čelně úsek 8 R3).
      // Jen UPROSTŘED: vzduchovou hlavu dojezdu (nic před ní neřeže) převede emise
      // na rychloposuv (čelně ap 6, úsek 1 SB: G0 Z220,464 a pak G1 ke vrstvě).
      const cutAt = (k) => !gain[k].air && gain[k].a >= (LEAD_IDLE_AREA_PER_MM + AREA_NOISE_PER_MM) * Math.max(gain[k].len, 1e-9);
      const k5 = gain.findIndex((g, k) => g.air && g.len > AIR_RUN_P5 && (lo[k].type || 'line') === 'line' && gain.slice(0, k).some((_, j) => cutAt(j)));
      if (k5 >= 0) keep = k5;
      const idle = (k) => (lo[k].type || 'line') === 'line' && gain[k].a < (LEAD_IDLE_AREA_PER_MM + AREA_NOISE_PER_MM) * Math.max(gain[k].len, 1e-9);
      // Přesah za rohem (< 0,5 mm) je jen rezerva úseku před ním: jede-li ten
      // vzduchem (po dně, které vzal už předchozí průchod — průchod nožů čelně
      // 14. 12. 2026, 23 mm po dně Z 204), nedrží ho ani přesah, který pár
      // setin ubere.
      if (keep >= 2 && gain[keep - 1].len < 0.5 && idle(keep - 2)) keep--;
      // Jen úsečky: oblouk se tu měří tětivou (segPts) a ta u vypuklého tvaru
      // leží jinde než skutečná dráha — oblouk, který řeže, by mohl vypadnout.
      while (keep > 0 && idle(keep - 1)) keep--;
      // Krátký přesah za rohem (0,4 mm, roughFace.js „NEUTÍNAT PŘESNĚ V ROHU“)
      // je rezerva pro model polotovaru — zůstává, dokud zůstává úsek před ním.
      while (keep > 0 && keep < lo.length && gain[keep].len < 0.5) keep++;
      if (keep === lo.length) continue;
      if (keep > 0) p.contourLeadOut = lo.slice(0, keep); else delete p.contourLeadOut;
      changed++;
    } catch { /* geometrie selhala → dojezd beze změny */ }
  }
  return changed;
}
