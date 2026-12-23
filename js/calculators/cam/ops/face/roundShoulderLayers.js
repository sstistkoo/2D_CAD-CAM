// Hustší čelní vrstvy kulaté destičky pod osazením (18. 12. 2026).
//
// Pod osazením (konec hřídele → kužel) vrstvy nad ním končí na hřídeli a sloupec
// pod osazením nevezme žádná. Nos první vrstvy pod osazením ho pak bere horní
// půlkou: výška = krok + to, co nos sahá nad střed, mínus to, co sebraly nosy
// předchozích vrstev. Výjimka pravidla 3 (uživatel 26. 11. 2026) dovoluje nejvýš
// rádius nosu; úzké kulaté to přesáhly (odlitek úsek 1: R3 5,17 mm, R5 5,90 mm
// při ap 4). Uživatel 18. 12. 2026: „zkusit omezit v generátoru" — v takovém pásu
// se vrstvy zhustí (krok úměrně menší), mřížka mimo pás se nemění.
//
// Odhad třísky je čistě geometrický: sloupce X pod nosem vrstvy, materiál
// polotovaru mezi spodkem jejího nosu a tím, kam sahaly nosy předchozích vrstev.

const TOL = 0.05;   // tolerance třísky (táž jako kontrola pravidel, TOL_AP)

/** Délka materiálu (uzavřená lomená čára {x, z}, sudé/liché) na čáře X = x mezi z0 a z1. */
function stockLenBetween(loop, x, z0, z1) {
  const zs = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    if ((a.x > x) === (b.x > x)) continue;
    zs.push(a.z + (b.z - a.z) * (x - a.x) / (b.x - a.x));
  }
  zs.sort((p, q) => p - q);
  const lo = Math.min(z0, z1), hi = Math.max(z0, z1);
  let len = 0;
  for (let k = 0; k + 1 < zs.length; k += 2) len += Math.max(0, Math.min(hi, zs[k + 1]) - Math.max(lo, zs[k]));
  return len;
}

// EDGE: sloupec přesně o R od nosu (mřížka sloupců je kotvená na q.xEnd, vrstvy
// po kroku) — o „sahá / nesahá" rozhodoval poslední bit a pás se hustil podle
// polohy dílu (karusel zrcadlem čelně u8-nR5, 18. 12. 2026). Táž tolerance platí
// pro nos v reach() i pro body dojezdů níž.
const EDGE = 1e-6;
/** Jak hluboko pod/nad střed sahá nos poloměru R ve vodorovné vzdálenosti d; null = nesahá. */
const noseDepth = (d, R) => (d <= R + EDGE ? Math.sqrt(Math.max(0, R * R - d * d)) : null);
/** Jak daleko pod/nad střed sahá nos (R) ve sloupci X = x u průchodu končícího na xEnd; null = nesahá. */
const reach = (x, xEnd, R) => (x >= xEnd ? R : noseDepth(xEnd - x, R));
/** Horní okraj stopy nástroje (`toolFootprint`, relativně k nosu) ve svislici xr; null = mimo. */
function footTop(foot, xr) {
  let hi = -Infinity;
  for (let i = 0; i < foot.length; i++) {
    const a = foot[i], b = foot[(i + 1) % foot.length];
    if (a.x === b.x || (a.x - xr) * (b.x - xr) > 0) continue;
    hi = Math.max(hi, a.z + (b.z - a.z) * (xr - a.x) / (b.x - a.x));
  }
  return hi > -Infinity ? hi : null;
}

/**
 * Pásy mřížky, kde kulatý nos pod osazením vezme víc než `lim` (zprava, march −Z).
 * @param {{passes:any[], from:number, step:number, rNose:number, stockLoop:{x:number,z:number}[]|null,
 *   partLoop?:{x:number,z:number}[]|null, lim:number, foot?:{x:number,z:number}[]|null}} o
 * @returns {{zA:number, zB:number, dz:number}[]}  formát `regridZones` (face/edgeChipLayers.js)
 */
export function roundShoulderZones({ passes, from, step, rNose, stockLoop, partLoop = null, lim, foot = null }) {
  const R = rNose;
  if (!(R > 0) || !stockLoop || stockLoop.length < 3) return [];
  const fp = passes.slice(from).filter(p => p.type === 'face' && !p.runOut);
  const zones = [];
  for (let i = 1; i < fp.length; i++) {
    const p = fp[i - 1], q = fp[i];
    const dzL = p.z - q.z;
    if (!(dzL > 1e-6 && dzL <= step + 0.01)) continue;
    if (!(q.xEnd < p.xEnd - 0.05)) continue;          // jen sestup (pod osazením)
    const prev = fp.slice(0, i).filter(j => j.z > q.z + 1e-6);
    // Dojezdy „bez schodků" předchozích vrstev jedou po kontuře i sloupcem pod
    // osazením — co jejich nos sebral, další vrstva už nebere (bez nich odhad
    // přestřelil a hustil i pásy, které výjimka pokrývá: part-23 R10 +30 průchodů).
    const leadPts = [];
    for (const j of prev) for (const sg of j.contourLeadOut || []) {
      const m = Math.max(1, Math.ceil(Math.hypot(sg.x2 - sg.x1, sg.z2 - sg.z1) / 0.25 - 1e-9));
      for (let t = 0; t <= m; t++) leadPts.push({ x: sg.x1 + (sg.x2 - sg.x1) * t / m, z: sg.z1 + (sg.z2 - sg.z1) * t / m });
    }
    // Sloupce od nosu vrstvy až za konec předchozí (sražení 45° u1-nR3 ap 6:
    // předchozí vrstva končí o 6 mm dál, tříska 6,42 mm v X 50,8–52,3 mimo ±R).
    const xHiC = Math.max(q.xEnd + R, p.xEnd + R);
    const n = Math.max(2, Math.ceil((xHiC - q.xEnd + R) / 0.25 - 1e-9));
    const cols = [];
    for (let k = 0; k <= n; k++) {
      const x = q.xEnd - R + (xHiC - q.xEnd + R) * k / n;
      const hq = reach(x, q.xEnd, R);
      if (hq === null) { cols.push(0); continue; }
      // Vršek řezu = horní okraj STOPY (tělo nad nosem bere sloupec výš než
      // kruh nosu; táž stopa jako model úběru a kontrola).
      const ft = foot ? footTop(foot, x - q.xEnd) : null;
      const tq = ft !== null ? Math.max(hq, ft) : hq;
      let prevLow = Infinity;                          // kam sahaly nosy předchozích vrstev
      for (const j of prev) {
        const hj = reach(x, j.xEnd, R);
        if (hj !== null && j.z - hj < prevLow) prevLow = j.z - hj;
      }
      for (const c of leadPts) {
        const d = Math.abs(x - c.x);
        const h = noseDepth(d, R);
        if (h !== null && c.z - h < prevLow) prevLow = c.z - h;
      }
      // Materiál = polotovar BEZ dílu (smyčka polotovaru díl obsahuje).
      const mat = (z0, z1) => Math.max(0, stockLenBetween(stockLoop, x, z0, z1) - (partLoop ? stockLenBetween(partLoop, x, z0, z1) : 0));
      const top = Math.min(prevLow, q.z + tq);
      // Táž míra jako kontrola pravidel: tříska = o kolik klesne VRŠEK materiálu
      // ve sloupci. Zůstane-li nad nosem materiál (sloupec pod osazením výš než
      // nos), vršek se nehne a tloušťka se tu nepočítá (bez toho odhad bral celý
      // průřez nosu a hustil pásy, které výjimka pokrývá — part-23 R10).
      if (prevLow > q.z + tq + 0.01 && mat(q.z + tq, Math.min(prevLow, q.z + tq + 50)) > 0.01) { cols.push(0); continue; }
      cols.push(top > q.z - hq ? mat(q.z - hq, top) : 0);
    }
    // Tříska = tloušťka, která vydrží aspoň přes dva sousední sloupce (jako kontrola).
    let chip = 0;
    for (let k = 0; k + 1 < cols.length; k++) chip = Math.max(chip, Math.min(cols[k], cols[k + 1]));
    if (chip <= lim + TOL) continue;
    const dz = dzL * lim / chip;
    const last = zones[zones.length - 1];
    if (last && Math.abs(last.zB - p.z) < 1e-6) { last.zB = q.z; last.dz = Math.min(last.dz, dz); }
    else zones.push({ zA: p.z, zB: q.z, dz });
  }
  return zones;
}
