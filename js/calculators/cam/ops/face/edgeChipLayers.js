// Hustší čelní vrstvy podél hranice, která se blíží k ose (16. 12. 2026).
//
// Polygon s předstihem hrany (`faceLayerEdgeLead`: CB/SB 15°, DN) má spodní
// hranu na straně marche skloněnou — dno průchodu za koncem vrstvy klesá
// o tan θ na mm ven od osy. Když další vrstva skončí o Δx blíž k ose (hranice
// obrábění jde šikmo dovnitř), její dno leží pod dnem předchozí o
// Δz + tan θ · Δx, ne o Δz. Odlitek uživatele, úsek 1, CB: konce po 1,072 mm
// na krok 4 → tříska 4,29 mm při ap 4 (pravidlo 3).
//
// Uživatel 16. 12. 2026: „hustší vrstvy" — v pásu podél takové hranice se
// vrstvy rozdělí rovnoměrně krokem ap / (1 + tan θ · Δx/Δz), aby tříska byla
// nejvýš ap. Mřížka mimo pás se nemění.
import { insertWorldLoop } from '../../toolEnvelope.js';

const TOL = 0.05;   // tolerance třísky (táž jako kontrola pravidel, TOL_AP)

/**
 * Sklon spodní hrany na straně marche (zprava −Z): hrana od nejvzdálenějšího
 * bodu obrysu k sousednímu vrcholu blíž nosu. dz na mm v X; 0 = nic.
 * @returns {{tan:number, span:number}}
 */
export function marchEdgeSlope(prms) {
  const loop = insertWorldLoop(prms, false);
  if (!loop || loop.length < 3) return { tan: 0, span: 0 };
  let k = 0;
  for (let i = 1; i < loop.length; i++) if (loop[i].z < loop[k].z) k = i;
  const v = loop[k];
  const a = loop[(k + loop.length - 1) % loop.length], b = loop[(k + 1) % loop.length];
  const n = a.x < b.x ? a : b;   // soused blíž nosu
  const dx = v.x - n.x;
  if (!(dx > 1e-6) || !(n.z - v.z > 1e-6)) return { tan: 0, span: 0 };
  return { tan: (n.z - v.z) / dx, span: dx };
}

/**
 * Pásy mřížky, kde tříska po hraně přesáhne ap.
 * @param {{passes:any[], from:number, step:number, tan:number, span:number}} o
 * @returns {{zA:number, zB:number, dz:number}[]}  zA = vrstva nad pásem (beze změny),
 *   zB = poslední vrstva pásu, dz = nejvyšší dovolený krok v pásu
 */
export function edgeChipZones({ passes, from, step, tan, span }) {
  if (!(tan > 1e-6)) return [];
  const fp = passes.slice(from).filter(p => p.type === 'face' && !p.runOut);
  const zones = [];
  for (let i = 1; i < fp.length; i++) {
    const p = fp[i - 1], q = fp[i];
    const dzL = Math.abs(p.z - q.z);
    if (!(dzL > 1e-6 && dzL <= step + 0.01)) continue;
    const dx = p.xEnd - q.xEnd;
    if (!(dx > 0.05)) continue;
    // Klín pod dnem předchozí vrstvy musí stát v materiálu (polotovar sahá za konec).
    if (!(Math.max(p.xSurface ?? -Infinity, q.xSurface ?? -Infinity) > p.xEnd + 0.5)) continue;
    const chip = dzL + tan * Math.min(dx, span);
    if (chip <= step + TOL) continue;
    const dz = step / (1 + tan * Math.min(dx, span) / dzL);
    const last = zones[zones.length - 1];
    if (last && Math.abs(last.zB - p.z) < 1e-6) { last.zB = q.z; last.dz = Math.min(last.dz, dz); }
    else zones.push({ zA: p.z, zB: q.z, dz });
  }
  return zones;
}

/**
 * Přepočítá mřížku v pásech `zones`: mezi zA a zB rovnoměrně krokem ≤ dz.
 * Pás se rozšíří o sousední vrstvy, dokud nové vrstvy nejsou aspoň
 * `minLayer` silné (minLayer = ap − 0,2) — přebytek jedné vrstvy rozložený jen do dvou by dal
 * tenkou vrstvu uprostřed (DN u1: 4,09 mm → 2 × 2,0, pravidlo 3).
 * Mění `list` na místě (pořadí marche zachováno).
 * @returns {{lo:number, hi:number}[]} přepočtené intervaly (pro `syncGrid`)
 */
export function regridZones(list, zones, minLayer = 0) {
  if (!zones || !zones.length || list.length < 2) return [];
  const near = (z) => list.findIndex(v => Math.abs(v - z) < 1e-6);
  const spans = [];
  for (const zn of zones) {
    let a = near(zn.zA), b = near(zn.zB);
    if (a < 0 || b < 0) continue;
    if (a > b) [a, b] = [b, a];
    spans.push({ a, b, dz: zn.dz });
  }
  spans.sort((u, v) => u.a - v.a);
  const merged = [];
  const nOf = (s) => Math.ceil(Math.abs(list[s.b] - list[s.a]) / s.dz - 1e-9);
  // Mez tloušťky: vrstvy mimo šikmou hranici berou přesně svou tloušťku, takže
  // musí mít aspoň `minLayer` (DN: dz 3,91 → 20 vrstev po 3,8 místo 19 po 4; rezerva 0,1 proti
  // „tenké vrstvě“ kontroly — konec vrstvy o 0,1 mm ven ubere hraně 0,06 mm).
  // Je-li sám krok `dz` pod ní, nejde to — mez se sníží v poměru `minLayer`/ap
  // (CB: dz 3,73 → aspoň 3,54; v pásu hrana přidá tan θ·Δx, tříska ~3,75).
  const thin = (s) => {
    const lim = s.dz >= minLayer + 0.05 ? minLayer : s.dz * minLayer / (minLayer + 0.2);
    return Math.abs(list[s.b] - list[s.a]) / nOf(s) < lim - 1e-9;
  };
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.a <= last.b) { last.b = Math.max(last.b, s.b); last.dz = Math.min(last.dz, s.dz); }
    else merged.push({ ...s });
    let cur = merged[merged.length - 1];
    // Poslední vrstva (konec marche / 📐 rozsahu) je ukotvená a krok k ní bývá
    // kratší — pás přes ni by ji rozprostřel na plný krok (DN u1: 2,5 → 3,7 mm
    // a tříska 4,74). Rozšiřuje se proto jen po předposlední, pak nahoru.
    const bMax = Math.max(cur.b, list.length - 2);
    while (thin(cur) && (cur.b < bMax || cur.a > 0)) {
      if (cur.b < bMax) cur.b++; else cur.a--;
      const prev = merged[merged.length - 2];
      if (prev && cur.a <= prev.b) {
        prev.a = Math.min(prev.a, cur.a); prev.b = Math.max(prev.b, cur.b); prev.dz = Math.min(prev.dz, cur.dz);
        merged.pop();
        cur = prev;
      }
    }
  }
  const out = [];
  const iv = merged.map(s => ({ lo: Math.min(list[s.a], list[s.b]), hi: Math.max(list[s.a], list[s.b]) }));
  let k = 0;
  for (const s of merged) {
    for (; k < s.a; k++) out.push(list[k]);
    const zA = list[s.a], zB = list[s.b], n = nOf(s);
    for (let i = 0; i < n; i++) out.push(zA + (zB - zA) * i / n);
    k = s.b;
  }
  for (; k < list.length; k++) out.push(list[k]);
  list.splice(0, list.length, ...out);
  return iv;
}

/**
 * Celá mřížka (`all`, hlídání držáku) dostane v intervalech `iv` přesně vrstvy
 * z `list` — jinak by se pás v delší mřížce roztáhl jinam a držák by vrstvu,
 * která v programu je, viděl jako syrový materiál (DN u1: konec X50,9 → 53,5).
 */
export function syncGrid(all, list, iv) {
  if (!iv.length || all === list) return;
  const inside = (z) => iv.some(v => z > v.lo - 1e-6 && z < v.hi + 1e-6);
  const dir = all.length > 1 ? Math.sign(all[1] - all[0]) || -1 : -1;
  const out = all.filter(z => !inside(z)).concat(list.filter(inside));
  out.sort((a, b) => dir * (a - b));
  all.splice(0, all.length, ...out);
}
