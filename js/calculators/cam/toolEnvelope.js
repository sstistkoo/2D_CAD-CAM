// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – obálka nástroje: zakázaná oblast špičky (Fáze 3a       ║
// ║  migrace na Clipper2, viz docs/geometry-libs-migration.md)   ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Konce hrubovacích průchodů se dnes určují jen dotykem ŠPIČKY s offsetem
// kontury — držák nad destičkou může u stoupající stěny (kužel, čelo bosse)
// vjet do materiálu, který v době průchodu ještě stojí. Tento modul to řeší
// množinově:
//
//   zakázaná oblast špičky F = překážka ⊕ (−obrys držáku)   (Minkowski)
//
// kde překážka = silueta offsetu kontury (materiál, který po hrubování
// zůstává — při globálním sweepu shora dolů je to přesně to, co nad
// aktuální hloubkou stojí v okamžiku každého průchodu). Špička se pak při
// skenu intervalů nesmí dostat dovnitř F — průchod se zkrátí na první
// vstup do F (s bezpečnostní rezervou).
//
// Souřadnice: CAM svět {x = poloměr, z = axiálně} v mm, jako offsetPath.

import { minkowskiSolidSum, polyIntersect, polyOffset, polyUnion } from '../../geom/geomCore.js';
import { holderWorldLoop } from './collisionValidator.js';
import { buildStockLoopRaw, insertWorldLoop, toolFootprintVisual } from './materialRemoval.js';
import { buildInsertProfileSegments } from './insertPreview.js';
import { getInsert } from './inserts/index.js';

/**
 * Silueta offsetu kontury jako uzavřená smyčka: navzorkuje segmenty
 * offsetPath (line/arc, jízdní pořadí — klesající Z) a uzavře profil
 * k ose X=0 na obou koncích. Null, když profil nedává smysl.
 */
export function offsetSilhouetteLoop(offsetPath) {
  const segs = (offsetPath || []).filter(s => s && !s.isDegenerate);
  if (segs.length === 0) return null;
  const pts = [];
  const push = (p) => {
    const l = pts[pts.length - 1];
    if (!l || Math.hypot(l.x - p.x, l.z - p.z) > 1e-6) pts.push({ x: p.x, z: p.z });
  };
  for (const seg of segs) {
    if (seg.type === 'line') {
      push(seg.p1); push(seg.p2);
    } else if (seg.type === 'arc') {
      let sA = seg.startAngle, eA = seg.endAngle;
      if (seg.dir === 'G2' && eA > sA) eA -= 2 * Math.PI;
      if (seg.dir === 'G3' && eA < sA) eA += 2 * Math.PI;
      const steps = Math.max(2, Math.min(48, Math.ceil(seg.r * Math.abs(eA - sA) / 0.4 - 1e-9)));
      for (let j = 0; j <= steps; j++) {
        const a = sA + (eA - sA) * (j / steps);
        push({ x: seg.cx + Math.sin(a) * seg.r, z: seg.cz + Math.cos(a) * seg.r });
      }
    }
  }
  if (pts.length < 2) return null;
  const first = pts[0], last = pts[pts.length - 1];
  if (Math.abs(last.x) > 1e-6) pts.push({ x: 0, z: last.z });
  if (Math.abs(first.x) > 1e-6) pts.push({ x: 0, z: first.z });
  return pts.length >= 3 ? pts : null;
}

// `insertWorldLoop` (obrys destičky ve světě) bydlí u ostatních obrysů
// nástroje v materialRemoval.js — sem se jen re-exportuje, ať zůstane
// dosavadní import cesta (a nevznikl cyklus materialRemoval → toolEnvelope).
export { insertWorldLoop } from './materialRemoval.js';

/**
 * SJEDNOCENÁ zakázaná oblast ŠPIČKY pro celý nástroj (Fáze 2b/3 migrace):
 * F_all = (obstacle ⊕ −držák) ∪ (obstacle ⊕ −destička). Držák hlídá kolizi
 * dříku, destička přidává kolizi TĚLA (nekruhové tvary / upichovák šířky b).
 * Aktivní břit zůstává řeznou referencí sám od sebe — mezní čára se bere jako
 * HRANICE dosažitelné oblasti (komplement F_all), ne jako bodová kolize, takže
 * hrana destičky přirozeně vytyčí obráběný povrch a tělo jen tlačí hranici ven.
 * TĚLO MIMO AKTIVNÍ BŘIT: tělo destičky se přidá jen pro tvary, jejichž bok
 * NEMÁ ÚLEV (závlek) a v úzké kapse tedy REÁLNĚ naráží — konkrétně UPICHOVÁK
 * (`parting`, plný bok šířky b). Soustružnický POLYGON má zadní hrany
 * uvolněné úlevem (řežou načisto, netřou) — nakreslený klín úlev nemodeluje,
 * takže by složení celého těla falešně ubíralo legitimní průchody; polygon
 * proto zůstává na analytické hraně (jako dřív). Kulatá destička je celá
 * aktivní nos → tělo žádné. Obrys těla se ještě morfologicky OTEVŘE o rádius
 * R (eroze −R + dilatace +R) — odstraní se aktivní nos (rohové rádiusy),
 * zbudou jen boky. Stejná úvaha jako opening překážky v makeHolderClamp.
 *
 * Vrací { forbidden, reachX } — reachX = max radiální dosah nástroje pod
 * špičkou (pro vzorkování hranice). forbidden=[] a reachX=0, když není co hlídat.
 */
// Jestli se TĚLO (bok bez úlevu) počítá do kolizní oblasti, říká plátek sám
// (`bodyInCollisionEnvelope`) — dřív to byla množina tvarů přímo tady.

export function buildToolForbiddenRegion(obstacleLoops, prms, { backside = false } = {}) {
  const holder = holderWorldLoop(prms, backside);
  const insert = getInsert(prms).bodyInCollisionEnvelope
    ? insertWorldLoop(prms, backside) : null;
  const holderParts = [], insertParts = [];
  let reachX = 0;
  if (holder) {
    holderParts.push(...buildTipForbiddenRegion(obstacleLoops, holder));
    reachX = Math.max(reachX, ...holder.map(p => p.x));
  }
  if (insert) {
    // Otevření o R odstraní aktivní řezný nos; zbyde jen tělo (šířka b).
    const R = Math.max(parseFloat(prms.toolRadius) || 0, 0.05);
    const body = polyOffset(polyOffset([insert], -R, 'miter'), R, 'miter');
    for (const bodyLoop of body) {
      insertParts.push(...buildTipForbiddenRegion(obstacleLoops, bodyLoop));
      reachX = Math.max(reachX, ...bodyLoop.map(p => p.x));
    }
  }
  if (holderParts.length === 0 && insertParts.length === 0) return { forbidden: [], reachX: 0 };
  // Sjednotit JEN když skutečně přispěly OBA zdroje (držák i tělo destičky) —
  // jinak vracet syrové smyčky beze změny reprezentace: kulatá destička (bez
  // těla) tak dá PŘESNĚ původní hranici držáku (polyUnion by jinak zbytečně
  // přeskládal vrcholy a rozkýval vzorkování hranice → falešná regrese).
  const forbidden = (holderParts.length && insertParts.length)
    ? polyUnion([...holderParts, ...insertParts], [])
    : [...holderParts, ...insertParts];
  return { forbidden, reachX: Math.max(reachX, 0) };
}

/**
 * PŘEKÁŽKA pro obálku nástroje z profilové čáry: silueta ∩ polotovar,
 * volitelně morfologicky otevřená o `openR`.
 *
 * Průnik s polotovarem: kontura může přesahovat polotovar (kužel nad
 * průměrem tyče, úseky za délkou) — tam žádný materiál nestojí a držák
 * tam smí. Zároveň normalizuje případná samoprotnutí siluety
 * (nemonotónní profil s kapsami), která by Minkowského sumu zkazila.
 * Bez polotovaru fallback na čistou siluetu.
 *
 * Vrací pole smyček, nebo null když silueta nedává smysl / po otevření
 * nic nezbude (celá překážka byla jen slupka).
 *
 * `dropX` — o kolik se silueta POSUNE DOLŮ v X, než se z ní staví překážka.
 * Slouží k převodu čáry vedené STŘEDEM NOSU na POVRCH, když spotřebitel
 * pracuje ve světových souřadnicích (viz `makeHolderClamp`). Posouvá se
 * svisle, ne po normále: u kuželů a svislých stěn tím zůstane silueta na
 * bezpečné straně (výš / širší v Z), než skutečný povrch.
 */
export function buildObstacleLoops(path, prms, { stockPathSegments = null, openR = 0, dropX = 0 } = {}) {
  const silhouette0 = offsetSilhouetteLoop(path);
  if (!silhouette0) return null;
  const silhouette = dropX > 0
    ? silhouette0.map(p => ({ x: Math.max(0, p.x - dropX), z: p.z }))
    : silhouette0;
  let obstacleLoops = [silhouette];
  const stockLoop = buildStockLoopRaw(prms, stockPathSegments || []);
  if (stockLoop) {
    const clipped = polyIntersect([silhouette], polyOffset([stockLoop], 0.1, 'miter'));
    if (clipped.length > 0) obstacleLoops = clipped;
  }
  if (openR > 0) {
    const eroded = polyOffset(obstacleLoops, -openR, 'miter');
    if (eroded.length === 0) return null;   // celá překážka je jen slupka
    obstacleLoops = polyOffset(eroded, openR, 'miter');
  }
  return obstacleLoops.length > 0 ? obstacleLoops : null;
}

/** Držák v ose Z celý mezi krajními body destičky (úzký držák). */
function holderInInsertShadow(holder, prms, backside) {
  const ins = insertWorldLoop(prms, backside);
  if (!ins || ins.length < 3) return false;
  const zs = holder.map(p => p.z), iz = ins.map(p => p.z);
  return Math.min(...zs) > Math.min(...iz) + 1e-6 && Math.max(...zs) < Math.max(...iz) - 1e-6;
}
function shrinkObstacle(loops, r) {
  if (!loops) return null;
  const out = polyOffset(loops, -r, 'round');
  return out.length > 0 ? out : null;
}

/**
 * Zakázaná oblast ŠPIČKY pro daný obrys nástroje relativně ke špičce
 * (typicky držák z holderWorldLoop): F = obstacle ⊕ (−toolLoop).
 * Špička uvnitř F ⇔ nástroj protíná překážku.
 */
export function buildTipForbiddenRegion(obstacleLoops, toolLoop) {
  const reflected = toolLoop.map(p => ({ x: -p.x, z: -p.z }));
  let out = [];
  for (const obstacle of obstacleLoops) {
    if (!obstacle || obstacle.length < 3) continue;
    out = out.concat(minkowskiSolidSum(obstacle, reflected));
  }
  return out;
}

// Bezpečnostní rezerva obálky držáku (mm): o kolik dřív než na hraně
// zakázané oblasti se průchod zastaví. Platí pro DRŽÁK (těleso nástroje) —
// ne pro špičku na offsetové čáře, kam průchod dojet SMÍ (přídavek je už
// v offsetu). Kdo clamp volá, musí umět obojí rozlišit (viz applyHolderClamp
// v roughingStrategies.js), jinak by každý průchod končil o rezervu dřív
// než na kontuře.
export const HOLDER_CLAMP_MARGIN = 0.1;

/**
 * Jak daleko v ose Z sahá DESTIČKA od programovaného bodu k obrobené straně.
 *
 * Hlídání spodní hrany destičky (čelně, viz genFacePasses) tuhle mez POTŘEBUJE:
 * hrana klesá od špičky pod úhlem natočení, ale jen po délku břitu — za koncem
 * destičky žádná hrana není a přebírá to hlídání DRŽÁKU (holderBottomProfile).
 * Bez meze se přímka extrapoluje donekonečna a stěna vzdálená desítky mm
 * zvedne průchod o desítky mm (reálný nález: 15° × 33 mm = +8,8 mm, celá levá
 * polovina dílu se přestala obrábět).
 *
 * @returns {number} dosah v mm (0 = destička k obrobené straně nesahá / neznámý tvar)
 */
export function insertReachZ(prms, backside = false) {
  const loop = insertWorldLoop(prms, backside);
  if (!loop || loop.length < 3) return 0;
  return Math.max(0, ...loop.map(p => p.z));
}

/**
 * SPODNÍ HRANA držáku vůči špičce, měřená k OBROBENÉ straně.
 *
 * Pro ČELNÍ hrubování nejde použít `makeHolderClamp` — ten řeší opačnou
 * úlohu (na dané hloubce X hledá, kam až v Z smí průchod dojet), zatímco
 * čelní průchod má Z dané a hledá se HLOUBKA X. V profilové rovině je to
 * ale táž geometrie z druhé strany: v axiální vzdálenosti `d` od špičky
 * leží nejnižší bod držáku o `bottomAt(d)` výš (radiálně) než špička, a
 * průchod smí jít jen tak hluboko, aby pod držákem všechno prošlo:
 *
 *     x_špička + bottomAt(d) ≥ výška materiálu na (z + dir·d)
 *
 * `d` se měří VŽDY kladně k obrobené straně (zprava +Z, zleva −Z) —
 * zrcadlení řeší volající znaménkem `dir`, obrys je v obou případech týž.
 *
 * NEobrobená strana (část držáku před špičkou, typicky u výchozího
 * obdélníkového modelu ±Tloušťka/2) se vědomě nemodeluje: tam kolizi
 * NELZE vyřešit zkrácením průchodu (materiál stojí po celé délce řezu,
 * nezávisle na hloubce) — je to vlastnost nakresleného nože, ne dráhy,
 * a hlásí ji až validátor drah nad hotovým programem.
 *
 * @returns {{reach:number, bottomAt:(d:number)=>number|null}|null}
 *   `reach` = jak daleko v ose Z držák od špičky sahá; `bottomAt` vrací
 *   null mimo tento dosah. Null = není co hlídat (žádný držák).
 */
export function holderBottomProfile(prms) {
  const loop = holderWorldLoop(prms, false);   // +z = k obrobené straně
  if (!loop || loop.length < 3) return null;
  const reach = Math.max(...loop.map(p => p.z));
  if (!(reach > 1e-6)) return null;
  const bottomAt = (d) => {
    if (d < -1e-9 || d > reach + 1e-9) return null;
    let lo = null;
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const a = loop[i], b = loop[(i + 1) % n];
      if ((a.z <= d && b.z >= d) || (b.z <= d && a.z >= d)) {
        const dz = b.z - a.z;
        const x = Math.abs(dz) < 1e-12 ? Math.min(a.x, b.x) : a.x + (b.x - a.x) * ((d - a.z) / dz);
        if (lo === null || x < lo) lo = x;
      }
    }
    return lo;
  };
  return { reach, bottomAt };
}

/**
 * Pohotový konstruktor pro calculate(): z parametrů (držák) a offsetPath
 * (silueta) postaví clamp funkci pro scanIntervals, nebo vrátí null,
 * když není co hlídat (bez držáku / bez profilu).
 *
 * Vrácená funkce clamp(X, zStart, zEnd, { mainStair }) → nové zEnd | null:
 *   - zEnd beze změny, když špička na celém intervalu do F nevstoupí,
 *   - první vstup do F (s rezervou `margin`), když vstoupí uprostřed,
 *   - null, když už začátek intervalu leží ve F (průchod vynechat).
 *
 * SCHODY (mainStair): silueta popisuje jen FINÁLNÍ materiál — zkrácené
 * mělčí průchody ale nechávají stát schody NAD ní, do kterých by držák
 * hlubších průchodů najel (a každé zkrácení schod dál zvětšuje). Proto
 * si clamp přes noteMainEnd() pamatuje skutečné konce mělčích průchodů
 * hlavní stěny a hlubší průchod drží levou hranu držáku před nimi:
 * z_tip ≥ zEnd_mělčí + (vzdálenost špička→levá stěna držáku) + rezerva,
 * pro každý schod ve výškovém rozsahu držáku. resetStair() nuluje
 * evidenci (nový region / nová operace).
 */
/** Nejnižší Z obrysu `poly` v pásu x ∈ [x0, x1] (null = obrys pás mine). */
export function minZInXBand(poly, x0, x1) {
  let m = null;
  const take = (z) => { if (m === null || z < m) m = z; };
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if (a.x >= x0 && a.x <= x1) take(a.z);
    for (const xb of [x0, x1]) {
      if ((a.x - xb) * (b.x - xb) < 0) take(a.z + (b.z - a.z) * (xb - a.x) / (b.x - a.x));
    }
  }
  return m;
}

export function makeHolderClamp(prms, offsetPath, { backside = false, margin = HOLDER_CLAMP_MARGIN, stockPathSegments = null } = {}) {
  const holder = holderWorldLoop(prms, backside);
  if (!holder) return null;
  // Morfologický OPENING (eroze + dilatace o dosah špičky R + max přídavek):
  // tenké slupky finálního povrchu (tloušťka ≲ 2×dosah, např. přídavkový
  // pás nad čelem) dokončí špička a držáku reálně nevadí — z překážky se
  // vyfiltrují. Tlusté stěny (kužely, bossy), kam držák skutečně narazí,
  // opening zachová včetně polohy jejich hran.
  const openR = Math.max(
    (parseFloat(prms.toolRadius) || 0)
    + Math.max(parseFloat(prms.allowanceX) || 0, parseFloat(prms.allowanceZ) || 0)
    + (parseFloat(prms.finishAllowance) || 0) + 0.1,
    0.3);
  // ── PŘEKÁŽKA MUSÍ BÝT VE SVĚTĚ, NE V SOUŘADNICÍCH DRÁHY (18. 9. 2026) ───
  // `offsetPath` vede STŘEDEM NOSU, kdežto `holder` (holderWorldLoop) je
  // obrys ve SVĚTĚ, posazený na programovaný bod. Držák se tedy porovnával
  // se siluetou nafouknutou o `noseLiftX` — u kulaté R 10 o CELÝCH 10 mm.
  // Podmínka „spodní hrana držáku nad materiálem" se tím zpřísnila na „STŘED
  // NOSU nad materiálem": v údolí vedle hrbu Ø100 tak žebřík hloubek skončil
  // přesně na úrovni hrbu (nález uživatele 18. 9. 2026 — „vrstvy po ap mají
  // jít až dolů, ne jen pár": v úseku Z 172…230 vypadlo 14 z 22 hloubek).
  // Polygon/upichovák/závitník mají `noseLiftX = 0`, takže se jich to nikdy
  // netýkalo — přesně ten vzorec „kulatá rozbitá, polygon čistý"
  // (docs/cam-plan-2026-09-15.md §0).
  //
  // ODEČÍTÁ SE JEN `noseLiftX`, ne celý `tipR + přídavek`. Zbytek nafouknutí
  // je VĚDOMÁ rezerva statického modelu: silueta je jen DOLNÍ odhad toho, co
  // v okamžiku průchodu stojí (co ještě nikdo neodebral, model nezná).
  // Zkoušeno i naostro (překážka = povrch + přídavek, tedy `tipR` pryč): na
  // sadě 29 fixtures z toho bylo 7 kolizí / 1 027 mm² (part-11-zleva-casting
  // 806 mm², range-end-leadout 175 mm², part-13-zleva-flange 43 mm²) —
  // a ty díly kulatou destičku vůbec nemají. Rezervu proto nechat.
  const noseLiftX = Math.max(0, getInsert(prms).noseLiftX || 0);
  // DRŽÁK VE STÍNU DESTIČKY (úzký držák, narrowHolders.js, 1. 11. 2026):
  // držák je v ose Z z obou stran užší než destička, takže kam by narazil
  // do strany, tam by dřív narazila destička. Rezerva o R do strany (silueta
  // středu nosu) by ho jen odsunula od stěny — vrstvy u stěny končily o
  // 2,5 mm dřív než se SRSCR téhož R. Silueta se proto zmenší o R dokola
  // (≈ kontura + přídavek), místo posunu dolů. Ostatní držáky beze změny.
  const shadowed = noseLiftX > 0 && holderInInsertShadow(holder, prms, backside);
  const obstacleLoops = shadowed
    ? shrinkObstacle(buildObstacleLoops(offsetPath, prms, { stockPathSegments, openR }), noseLiftX)
    : buildObstacleLoops(offsetPath, prms, { stockPathSegments, openR, dropX: noseLiftX });
  if (!obstacleLoops) return null;
  const forbidden = buildTipForbiddenRegion(obstacleLoops, holder);
  if (forbidden.length === 0) return null;
  // Bbox držáku pro schodovou podmínku (u obdélníku přesný, u vlastního
  // obrysu konzervativní): hwLeft = špička→levá stěna, výšky [hLo, hHi].
  const hwLeft = -Math.min(...holder.map(p => p.z));
  const hLo = Math.min(...holder.map(p => p.x));
  const hHi = Math.max(...holder.map(p => p.x));
  let stair = [];   // { xLo, xHi, zEnd } — PLÁTKY (STAIR_DH) materiálu od mělčích konců
  // PŘESNÝ OBRYS DRŽÁKU U SCHODU (uživatel 24. 11. 2026): o kolik smí špička
  // za konec mělčí vrstvy = nejlevější bod té ČÁSTI obrysu, která leží ve
  // výškách schodu — ne celého držáku (bbox). U vlastního obrysu (PCLNR)
  // bbox vrstvy zbytečně zkracoval: long-pclnr-valley konce po 3,772 mm
  // a validátor s přesným obrysem kolizi neviděl ani 6 mm za koncem.
  const stairReach = (s, X) => {
    const m = minZInXBand(holder, s.xLo - X, s.xHi - X);
    return m === null ? hwLeft : Math.max(0, -m);
  };
  // ── KLÍNY SE UBÍRAJÍ (kontrola 3. 12. 2026) ──
  // Schod si dřív pamatoval celý klín mělčí vrstvy navždy. Natočená destička
  // ale náběžnou hranou ubírá i materiál NAD svou vrstvou (PCLNR na
  // long-pclnr-valley: řezná část sahá 3,7 mm před špičku ve výšce 10,6 mm),
  // takže klíny vyšších vrstev hlubší průchody postupně odvezou — validátor
  // (postupný model materiálu) tam kolizi nevidí. Podmínka je přesto držela
  // a konce vrstev u stěny ustupovaly o ~0,4 mm na vrstvu (zbytek 11,6 mm).
  // Teď je schod rozdělený na plátky výšky STAIR_DH a každý hlavní průchod
  // plátky nad sebou zkrátí o dosah ŘEZNÉ části destičky (`toolFootprintVisual`,
  // táž stopa, kterou validátor odebírá materiál). Mez pro DRŽÁK zůstává
  // přísná — do zbylého materiálu nesmí ani o kousek (to by byla kolize).
  const foot = toolFootprintVisual(prms);
  const footLeft = (h) => minZInXBand(foot, h, h);   // levý okraj řezné části ve výšce h nad špičkou
  const STAIR_DH = 0.25;
  const clamp = (X, zStart, zEnd, opts = {}) => {
    let nz = clampZTowardNegative(forbidden, X, zStart, zEnd, margin);
    const dbg = globalThis.__HOLDER_CLAMP_DEBUG__;
    if (nz === null) {
      if (dbg) console.log(`[clamp] X=${X.toFixed(2)} [${zStart.toFixed(2)}..${zEnd.toFixed(2)}] → NULL (start ve F)`);
      return null;
    }
    const nzSil = nz;
    if (opts.mainStair && hwLeft > 0) {
      for (const s of stair) {
        if (s.xHi <= X + hLo || s.xLo >= X + hHi) continue;   // mimo výšky držáku
        const lim = s.zEnd + stairReach(s, X) + margin;
        if (lim > nz) nz = lim;
      }
      if (nz >= zStart) {
        if (dbg) console.log(`[clamp] X=${X.toFixed(2)} [${zStart.toFixed(2)}..${zEnd.toFixed(2)}] → NULL (stair, sil→${nzSil.toFixed(2)})`);
        return null;
      }
    }
    if (dbg && nz > zEnd + 1e-9) console.log(`[clamp] X=${X.toFixed(2)} [${zStart.toFixed(2)}..${zEnd.toFixed(2)}] → ${nz.toFixed(2)} (sil→${nzSil.toFixed(2)}${nz !== nzSil ? ', stair' : ''})`);
    return nz;
  };
  // Každý hlavní průchod (zkrácený i nezkrácený): plátky schodů nad ním ubere
  // řezná část destičky — jela od `zStart` k `zEnd`, levý okraj ve výšce h je
  // z + footLeft(h). Zkrácený konec (`clamped`) navíc založí nový schod.
  clamp.noteMainEnd = (xLo, xHi, zEnd, zStart = Infinity, clamped = true) => {
    for (const s of stair) {
      if (s.xLo < xHi - 1e-6) continue;
      const a = footLeft(s.xLo - xLo), b = footLeft(s.xHi - xLo);
      if (a === null || b === null) continue;
      const e = Math.max(a, b);                 // konzervativně: plátek celý ubraný jen po méně sahající okraj
      if (zStart + e < s.zEnd) continue;        // průchod začal až za schodem — nic z něj neubral
      if (zEnd + e < s.zEnd) s.zEnd = zEnd + e;
    }
    if (!clamped) return;
    for (let lo = xLo; lo < xHi - 1e-9; lo += STAIR_DH) stair.push({ xLo: lo, xHi: Math.min(xHi, lo + STAIR_DH), zEnd });
  };
  // Bodový test proti „schodům": stojí-li v pásu výšek držáku materiál, který
  // mělčí vrstva kvůli držáku nechala stát (konec `zEnd`, vlevo od něj), smí
  // špička nejvýš na `zEnd + hwLeft + rezerva` — táž mez jako `mainStair`.
  // Pro DOJEZD po kontuře (holderTrim.js): statická překážka zbytek nezná
  // a dojezd hlubší vrstvy pod ním jel skrz (audit 21. 11. 2026).
  clamp.stairForbidden = (x, z) => {
    if (!(hwLeft > 0)) return false;
    for (const s of stair) {
      if (s.xHi <= x + hLo || s.xLo >= x + hHi) continue;
      if (z < s.zEnd + stairReach(s, x) + margin) return true;
    }
    return false;
  };
  clamp.resetStair = () => { stair = []; };
  // Bodový test (tvrdá oblast) — konce otevřených průchodů.
  clamp.isForbidden = (x, z) => pointInForbidden(forbidden, x, z);
  // MĚKKÁ zakázaná oblast pro sledování kontury (leadIn/leadOut) a
  // dokončování: překážka erodovaná o dalších (openR + 1) mm. Trasy po
  // stěnách „drhnou" držákem jen o přídavkovou slupku (~R + přídavek) —
  // to guides v2 vědomě tolerují (dno kapsy musí zůstat dosažitelné);
  // masivní kolize s TĚLEM dílu (čelo u osy, boss) blokuje i po erozi.
  const softObstacle = polyOffset(obstacleLoops, -(openR + 1.0), 'miter');
  const forbiddenSoft = softObstacle.length > 0
    ? buildTipForbiddenRegion(softObstacle, holder) : [];
  clamp.isForbiddenSoft = (x, z) => forbiddenSoft.length > 0 && pointInForbidden(forbiddenSoft, x, z);
  // Komponentový ořez pro KAPSOVÉ intervaly (vstup u stěny zakázaný,
  // vnitřek dosažitelný — držák se do široké kapsy vejde): vrací
  // { zStart, zEnd } první povolené komponenty, nebo null.
  clamp.span = (X, zStart, zEnd) => clampSpanTowardNegative(forbidden, X, zStart, zEnd, margin);
  return clamp;
}

/**
 * Zakázaná oblast špičky pro DOKONČOVÁNÍ (bodový test `isForbidden`).
 *
 * Nesmí se použít clamp z makeHolderClamp: ten staví překážku ze siluety
 * HRUBOVACÍHO offsetu (kontura + R + přídavek) — tedy z dráhy STŘEDU
 * špičky, ne z materiálu. Hrubovací průchody po ní jezdí ZVENČÍ (dotyk =
 * mez), takže je to pro ně správná hranice, ale dokončovací dráha leží
 * z definice UVNITŘ (kontura + R, tj. o celý přídavek pod ní). A protože
 * obrys držáku obsahuje počátek (špičku), platí F ⊇ překážka → tvrdý test
 * označí za kolizi KAŽDÝ dokončovací úsek a dokončování z programu úplně
 * zmizí (nebyla to bezpečnost, byla to záměna soustav).
 *
 * Překážka tady = SKUTEČNÝ materiál v době dokončování: silueta finální
 * kontury ∩ polotovar. Špička na dokončovací dráze je od ní vzdálená
 * přesně o rádius destičky, takže projde vše, kde se držák do materiálu
 * reálně nevejde (čelo u osy, klín za bossem) — a jen to.
 *
 * Přídavková slupka (~0,4 mm), která na neodjetých místech ještě stojí,
 * se úmyslně nemodeluje: dokončovací špička ji sundává před sebou a
 * držák skrz ni projíždí i dnes (stejná úvaha jako morfologický opening
 * u hrubovacího clampu). Zbytky polotovaru, kam se hrubování nedostalo,
 * pak zachytí až validátor drah (⛔ panel) nad reálným úběrem.
 *
 * Vrací { isForbidden } nebo null, když není co hlídat.
 */
export function makeFinishTipGuard(prms, contourPath, { backside = false, stockPathSegments = null } = {}) {
  const holder = holderWorldLoop(prms, backside);
  if (!holder) return null;
  // Malý opening jen kvůli numerické normalizaci siluety (samoprotnutí,
  // orientace smyček) — ne kvůli filtrování slupek; ty tu nejsou.
  const obstacleLoops = buildObstacleLoops(contourPath, prms, { stockPathSegments, openR: 0.05 });
  if (!obstacleLoops) return null;
  const forbidden = buildTipForbiddenRegion(obstacleLoops, holder);
  if (forbidden.length === 0) return null;
  return { isForbidden: (x, z) => pointInForbidden(forbidden, x, z) };
}

/**
 * Bodový test: leží špička (x, z) uvnitř zakázané oblasti? Even-odd
 * parita paprskem podél +z (stejné half-open pravidlo jako clamp sken).
 */
export function pointInForbidden(forbiddenLoops, x, z) {
  let parity = 0;
  for (const loop of forbiddenLoops) {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length];
      if ((p.x <= x) === (q.x <= x)) continue;
      const zc = p.z + ((x - p.x) / (q.x - p.x)) * (q.z - p.z);
      if (zc > z) parity ^= 1;
    }
  }
  return parity === 1;
}

/**
 * Ořez intervalu na PRVNÍ povolenou komponentu od zStart (obě strany):
 * pro KAPSY, kde je vstup u stěny zakázaný (držák nad okrajem), ale
 * vnitřek dosažitelný — vrací { zStart, zEnd } zmenšené o rezervu,
 * nebo null, když v intervalu žádná povolená komponenta není.
 */
export function clampSpanTowardNegative(forbiddenLoops, X, zStart, zEnd, margin = 0.1) {
  const crossings = [];
  let insideAtStart = 0;
  for (const loop of forbiddenLoops) {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length];
      if ((p.x <= X) === (q.x <= X)) continue;
      const z = p.z + ((X - p.x) / (q.x - p.x)) * (q.z - p.z);
      if (z > zStart) insideAtStart ^= 1;
      else if (z >= zEnd - 1e-9) crossings.push(z);
    }
  }
  crossings.sort((a, b) => b - a);   // shora dolů (směr jízdy −Z)
  let state = insideAtStart === 1;
  let sNew = state ? null : zStart;
  let eNew = zEnd;
  for (const c of crossings) {
    if (state) { sNew = c - margin; state = false; }   // výstup z F → začátek
    else { eNew = c + margin; break; }                 // vstup do F → konec
  }
  if (sNew === null || sNew - eNew < 0.2) return null;
  return { zStart: Math.min(zStart, sNew), zEnd: Math.max(zEnd, eNew) };
}

/** Tolerance „start leží na hranici zakázané oblasti" [mm] (clampZTowardNegative). */
const START_ON_EDGE = 5e-4;

/**
 * Ořez intervalu špičky na vodorovné přímce x = X při jízdě od zStart
 * (vyšší Z) k zEnd (nižší Z) proti zakázané oblasti (pole smyček,
 * even-odd parita = sjednocení). Vrací nové zEnd (≥ původní), nebo null
 * když je zakázaný už začátek intervalu.
 */
export function clampZTowardNegative(forbiddenLoops, X, zStart, zEnd, margin = 0.1) {
  // Průsečíky hran s přímkou x = X (half-open pravidlo proti dvojímu
  // započtení vrcholů) + parita napravo od zStart = uvnitř/venku.
  const crossings = [];
  let parityAtStart = 0;
  for (const loop of forbiddenLoops) {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length];
      if ((p.x <= X) === (q.x <= X)) continue;
      const z = p.z + ((X - p.x) / (q.x - p.x)) * (q.z - p.z);
      // Hrana procházející PŘÍMO začátkem (do START_ON_EDGE) se bere jako nad
      // ním: start na hranici F je venku, když F leží nad ním; leží-li F pod
      // ním, parita ho dá dovnitř a výsledek je null jako dosud (vstup hned na
      // startu). Bez tolerance o tom rozhodoval šum: rampa kulaté R 10 dosedá
      // na 45° hranu oblasti držáku, start byl 6e-5 mm uvnitř a řetěz ramp se
      // přetrhl (round-r10-left-floor-chain, 19. 12. 2026 po zpřesnění
      // Minkowského součtu v geom/geomCore.js).
      if (z > zStart - START_ON_EDGE) parityAtStart ^= 1;
      else if (z >= zEnd - 1e-9) crossings.push(z);
    }
  }
  if (parityAtStart === 1) return null;          // start uvnitř F
  if (crossings.length === 0) return zEnd;       // celý interval volný
  // První vstup do F ve směru jízdy (−Z) = největší z průsečíků pod zStart
  const firstEntry = Math.max(...crossings);
  const clamped = firstEntry + margin;
  if (clamped >= zStart) return null;            // po rezervě nezbylo nic
  return Math.max(zEnd, clamped);
}
