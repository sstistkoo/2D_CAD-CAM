// ╔══════════════════════════════════════════════════════════════╗
// ║  Vjezd na hraně odlitku ze vzduchu — bez rampy (pravidlo 10/2)  ║
// ╚══════════════════════════════════════════════════════════════╝
// U odlitku leží vjezd do vrstvy na průsečíku s polotovarem (`passEntryZ`),
// ne na kraji okna (`effZMax`). roughLong.js takový vjezd bral jako „umělou
// hranici" (`entryZ !== effZMax` → `entryCapped`) a vynucoval rampu — a když
// mělčí vrstva vjela rampou, další se na ni řetězila (pocketReposition).
//
// Díl uživatele (karusel Od středu, ap 4, 11. 11. 2026): šikmá stěna odlitku
// X557→597 nad V-údolím S10–S11. Z174 vjela malou rampou po povrchu, Z170…155
// pak řetězem ramp 15° od X572 doprava a pod rampovou čarou zůstal klín
// X557–628 × Z105–175. Vrstvy Z126 a níž jely pod ním až ke stěně a držák
// klínem projel (12 nálezů, až 1132 mm²). Nad hranou je přitom vzduch až
// nahoru — vjezd ze vzduchu vodorovně (pravidlo 10, bod 2) má přednost před
// rampou (bod 3).
//
// Vjezd se pustí bez rampy jen když: odlitek; vjezd posunul jen průsečík
// polotovaru (ne rozsah 📐 ani hranice regionu); povrch nad vjezdem je pod
// BŘITEM (sloupec nad nosem vybraný / bez polotovaru — stejný práh jako
// výjimka pro hranici regionu v roughLong.js); a vejde se držák.

/**
 * @returns {boolean} true = vjezd ze vzduchu, rampa netřeba (`noRampNeeded`)
 */
export function castingAirEntry({ prms, entryZ, effZMax, rangeCapped, regionCapped, currentX, noseLift, surfAt, holderFits, chainBefore = false }) {
  if (!prms || prms.stockMode !== 'casting') return false;
  // Běží-li ŘETĚZ RAMP z mělčí vrstvy a jeho kotva leží PŘED vjezdem, bere
  // materiál před vjezdem (nedosažitelný kus od kraje okna) on — přímý vjezd
  // by ho odřízl. Karusel od středu takový řetěz nemá (blok před mezerou bere
  // vrstva sama od osy), tam vjezd ze vzduchu platí dál.
  // Díl uživatele 12. 11. 2026 (soustruh zleva, PSBNR): řetěz z X178/Z250 skončil
  // a v Z99–595 zůstalo 87 mm místo 37 mm (`N1450 G1 Z446.980` byl poslední).
  if (chainBefore) return false;
  if (rangeCapped || regionCapped) return false;
  if (!(Math.abs(entryZ - effZMax) > 1e-9)) return false;
  const surf = typeof surfAt === 'function' ? surfAt(entryZ) : null;
  if (surf === null || !Number.isFinite(surf)) return false;
  if (surf > currentX - (noseLift || 0) + 0.05) return false;
  return typeof holderFits === 'function' ? !!holderFits(entryZ, currentX) : false;
}

/**
 * Vjezd posunutý na kotvu rampy (`holderEntryCapZ`), těsně před kterou je
 * vzduch: vrstva vjede ze vzduchu vodorovně — pravidlo 10, bod 2 má přednost
 * před rampou (bod 3). Hledá od kotvy směrem ke kraji okna (+Z v soustavě
 * dráhy, nejvýš `reach` mm) nejbližší Z, kde je povrch zřetelně pod břitem
 * a vejde se držák; vrstva odtud musí jít řezat (otevřený interval).
 *
 * Odlitek uživatele 11. 12. 2026 (úsek zleva Z 118…74, PCBNR, ap 4): vrstva
 * X18,905 vjela rampou z kotvy Z101, kde nad ní stálo 0,2 mm, a o 0,5 mm
 * vedle byl vzduch. Pod rampou zůstal klín a vrstva X14,905 brala 4,23 mm.
 * @returns {{ z: number, intervals: Array }|null}
 */
export function airEntryBeforeAnchor({ prms, zCap, zMax, currentX, noseLift, surfAt, holderFits, scanAt, dz = 0.1, reach = 2 }) {
  if (!prms || prms.stockMode !== 'casting') return null;
  if (typeof surfAt !== 'function' || typeof holderFits !== 'function' || typeof scanAt !== 'function') return null;
  const zTop = Math.min(zMax, zCap + reach);
  for (let z = zCap + dz; z <= zTop + 1e-9; z += dz) {
    const s = surfAt(z);
    // Vzduch = povrch zřetelně POD břitem (o 0,05 mm), ne „zhruba na úrovni vrstvy“.
    if (s !== null && Number.isFinite(s) && s > currentX - (noseLift || 0) - 0.05) continue;
    if (!holderFits(z, currentX)) return null;
    const sc = scanAt(z);
    return sc && sc.firstOpen && sc.intervals.length > 0 ? { z, intervals: sc.intervals } : null;
  }
  return null;
}
