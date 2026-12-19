// ╔════════════════════════════════════════════════════════════╗
// ║  UŽ VYŘÍZNUTO? — kolik by průchod uřízl NAVÍC proti dřívějším drahám  ║
// ╚════════════════════════════════════════════════════════════╝
// Podlaha `cutFloorTab` (ops/long/depthTabs.js) je v souřadnicích DRÁHY:
// v každém sloupci Z nejnižší střed nosu, který tudy projel. Materiál ale
// ubírá celý NOS, tedy kružnice o poloměru `noseLiftX` kolem té dráhy — a ta
// sahá i do sousedních sloupců. Sloupcové srovnání „dráha × dráha" proto
// u kulaté destičky nestačí: dojezd, který skončí na kraji polotovaru,
// vybere nosem i výběh za ním, ale v podlaze po něm zůstane jen jeden sloupec.
//
// Nález uživatele 23. 9. 2026 (kulatá R 10, levý konec dílu): vrstva
// X 39,566 sjede dojezdem po 45° na X 37,347 Z −7,997 a nos tím vybere celý
// výběh Z −8 … −9. Zbytek intervalu se přesto vydal jako „kapsa po kontuře"
// a kvůli ní se znovu objela celá plošina Z 9,5 … −4,4 — o vrstvu níž
// podruhé. Polygon (`noseLiftX = 0`) tohle nedělá.
//
// PTÁ SE NA CELÝ PRŮCHOD, ne jen na interval: u „kapsy po kontuře" často
// bere materiál právě NÁJEZD (šikmý sjezd po stěně), kdežto tělo leží
// v projetém. Kontrola jen těla to na `part-4/6/8/9` zahodila a stálo to
// 4–7 mm² na díl (změřeno 23. 9. 2026).
//
// Vrací PLOCHU (mm²) materiálu, který by dráha `segs` uřízla a který žádná
// dřívější dráha nevzala. Materiál = pod offsetovou čarou polotovaru
// (`stockTopTab`), tedy týž plánovací obrys jako všude jinde.

export function makeAlreadyCut({ T, noseLiftX }) {
  const R = Math.max(noseLiftX || 0, 0);
  const floorTab = () => {
    if (T.activeFloorTab) return T.activeFloorTab;
    T.syncCutFloor();
    return T.cutFloorTab;
  };
  // Spodní bod nosu se středem ve výšce x0 ve vodorovné vzdálenosti d.
  // Dosah je aspoň PŮL SLOUPCE: u polygonu (R = 0) by jinak bod dráhy, který
  // neleží přesně na sloupci tabulky, nezasáhl žádný a dráha by „nic
  // neuřízla" — tak vyšlo 0 mm² u průchodu, který na `part-8` bere 4 mm².
  const reachZ = Math.max(R, T.DZ_CAP / 2);
  const noseLow = (x0, d) => (d > reachZ + 1e-9 ? null : x0 - Math.sqrt(Math.max(R * R - d * d, 0)));
  // Odmocniny noseLow pro vzdálenosti k·DZ (sloupce tabulky) — cutStats je
  // volá ±R/DZ krát na každý sloupec dráhy (výkon, 29. 11. 2026). Stejný
  // výraz jako noseLow, výsledek bajtově shodný; NaN = mimo dosah.
  let liftKey = null, liftArr = null;
  const liftTable = (dz, reach) => {
    if (liftKey === `${dz}|${reach}`) return liftArr;
    liftArr = new Float64Array(reach + 1);
    for (let k = 0; k <= reach; k++) {
      const d = k * dz;
      liftArr[k] = d > reachZ + 1e-9 ? NaN : Math.sqrt(Math.max(R * R - d * d, 0));
    }
    liftKey = `${dz}|${reach}`;
    return liftArr;
  };

  // Body dráhy po nejvýš `h` — oblouk po úhlu (tětiva by u R 10 vedla pod
  // oblouk), úsečka lineárně.
  const samplePath = (segs, h) => {
    const pts = [];
    for (const s of segs) {
      if (s.type === 'arc' && Number.isFinite(s.startAngle) && Number.isFinite(s.endAngle)
          && Number.isFinite(s.cx) && Number.isFinite(s.r)) {
        const n = Math.max(1, Math.ceil(Math.abs(s.endAngle - s.startAngle) * s.r / h - 1e-9));
        for (let k = 0; k <= n; k++) {
          const a = s.startAngle + (s.endAngle - s.startAngle) * (k / n);
          pts.push({ x: s.cx + Math.sin(a) * s.r, z: s.cz + Math.cos(a) * s.r });
        }
      } else if ([s.x1, s.z1, s.x2, s.z2].every(Number.isFinite)) {
        const n = Math.max(1, Math.ceil(Math.hypot(s.x2 - s.x1, s.z2 - s.z1) / h - 1e-9));
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          pts.push({ x: s.x1 + (s.x2 - s.x1) * t, z: s.z1 + (s.z2 - s.z1) * t });
        }
      }
    }
    return pts;
  };

  // Nejnižší bod nosu dráhy `segs` v každém sloupci tabulky, kam dosáhne.
  const lowMap = (segs, tabLen) => {
    const { capZ0, DZ_CAP } = T;
    const iOf = (z) => Math.round((z - capZ0) / DZ_CAP);
    const rem = new Map();
    for (const p of samplePath(segs, DZ_CAP / 2)) {
      const iA = Math.max(0, iOf(p.z - reachZ)), iB = Math.min(tabLen - 1, iOf(p.z + reachZ));
      for (let i = iA; i <= iB; i++) {
        const low = noseLow(p.x, Math.abs(capZ0 + i * DZ_CAP - p.z));
        if (low === null) continue;
        const cur = rem.get(i);
        if (cur === undefined || low < cur) rem.set(i, low);
      }
    }
    return rem;
  };

  // Plocha i NEJVĚTŠÍ TLOUŠŤKA (ve sloupci) materiálu, který dráha `segs`
  // uřízne a který žádná dřívější dráha nevzala. `opts.topAt` = jiná výška
  // materiálu než plánovací obrys (rule7Layers.js: skutečný polotovar bez
  // vůle); `opts.floorSegs` = dráha brána jako už projetá navíc k podlaze
  // vydaných průchodů (krok řetězu proti krokům před ním). Null = nejde měřit.
  const cutStats = (segs, opts = {}) => {
    const tab = floorTab();
    const { capZ0, DZ_CAP } = T;
    const stockTopTab = typeof opts.topAt === 'function' ? opts.topAt : T.stockTopTab;
    if (!tab || !Number.isFinite(capZ0) || !Array.isArray(segs) || segs.length === 0) return null;
    const rem = lowMap(segs, tab.length);
    if (rem.size === 0) return null;
    const extra = Array.isArray(opts.floorSegs) && opts.floorSegs.length ? lowMap(opts.floorSegs, tab.length) : null;
    const reach = Math.ceil(reachZ / DZ_CAP);
    const lift = liftTable(DZ_CAP, reach);
    let area = 0, maxThick = 0;
    for (const [i, r] of rem) {
      const top = stockTopTab(capZ0 + i * DZ_CAP);
      if (top === null || r >= top) continue;
      // Kam až už ve sloupci dřívější dráhy vybraly (nejnižší bod jejich nosů).
      // Totéž co noseLow(tab[j], |j − i|·DZ_CAP), jen s předpočtenou odmocninou.
      let cut = Infinity;
      for (let j = Math.max(0, i - reach); j <= Math.min(tab.length - 1, i + reach); j++) {
        const t = tab[j];
        if (!Number.isFinite(t)) continue;
        const s = lift[j > i ? j - i : i - j];
        if (s !== s) continue;                       // NaN = mimo dosah nosu (noseLow → null)
        const low = t - s;
        if (low < cut) cut = low;
      }
      if (extra) { const e = extra.get(i); if (e !== undefined && e < cut) cut = e; }
      // Pod osou (X < 0) materiál není — spodek nosu R 10 u osy tam sahá
      // (střed X 5,595 → −4,4) a pás pod osou se počítal jako řez: u vrstev
      // za čelem konce dílu 29 mm² místo skutečných 0,15 (29. 9. 2026).
      const thick = Math.min(top, cut) - Math.max(r, 0);
      if (thick > 0) { area += thick * DZ_CAP; if (thick > maxThick) maxThick = thick; }
    }
    return { area, maxThick };
  };
  const newCutArea = (segs, opts = {}) => {
    const st = cutStats(segs, opts.topAt ? { topAt: opts.topAt } : {});
    return st ? st.area : Infinity;
  };
  return { newCutArea, cutStats };
}
