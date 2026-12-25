// ╔══════════════════════════════════════════════════════════════╗
// ║  Uzavírací krok řetězu ramp, který už vzalo zanoření vrstvy    ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Řetěz dorampování (`rampCompletion`, roughLong.js) vzniká dřív, než
// `humpOrder.js` nahradí nájezd po kontuře vrstvy v kapse za hrbem zanořením
// shora po přímce zanoření (`leadInDropped`). Kontrola „tuhle hloubku už někdo
// jede" proto to zanoření nevidí. Leží-li hlubší vrstva (nejvýš o jednu Hloubku
// pod krokem) se zanořením po téže přímce, které začíná na rampě kroku nebo
// před ní, a dojede aspoň tam, kam krok, vzala celý klín kroku — krok by jel
// vzduchem. Odlitek, ap 2 + přídavek 1, úsek 2 DJ: kroky X38,299 a 36,299 po
// zanoření vrstev 37,23 a 35,23 (P5, 3,8 mm). Krok za vynechaným pak najede
// jako první (zvenku), ne `pocketReposition` z místa, kde nástroj nestojí.

const TOL = 0.05;
const SAMPLES = 8;

/**
 * Z přímky vjezdu vrstvy `q` ve výšce `h`: zanoření shora (`leadInDropped`,
 * neomezené nahoru), vjezd shora (bez rampy a nájezdu) nebo rampa, která sahá aspoň do `h` (ap 2, u2-TG: vrstvy
 * 37,23 a 35,23 rampou po téže přímce jako kroky). Jinak null.
 */
function lineZAt(q, h, dir, plungeTan) {
  if (q.leadInDropped && !q.ramp) return q.zStart - dir * (h - q.x) / plungeTan;
  if (!q.ramp && !q.contourLeadIn) return q.zStart;   // vjezd shora vzduchem
  const r = q.ramp;
  if (!r || !Number.isFinite(r.x0) || !Number.isFinite(r.z0) || !(r.x0 > q.x + 1e-6) || r.x0 < h - TOL) return null;
  return q.zStart + (r.z0 - q.zStart) * (h - q.x) / (r.x0 - q.x);
}

/**
 * Vynechá (na místě) uzavírací kroky, jejichž klín už vzalo zanoření hlubší vrstvy.
 * @param {Array} list průchody v pořadí jízdy
 * @param {{step?:number, plungeTan?:number, stockTopAt?:((z:number)=>number|null)|null}} [o] Hloubka (ap),
 *   tan úhlu zanoření a vršek polotovaru (offsetová čára; nad ním je vzduch)
 * @returns {number} počet vynechaných kroků
 */
export function dropCompletionCoveredByPlunge(list, { step, plungeTan, stockTopAt = null } = {}) {
  if (!Array.isArray(list) || !(step > 0) || !(plungeTan > 0)) return 0;
  let dropped = 0;
  for (let n = 0; n < list.length; n++) {
    const s = list[n];
    if (!s || !s.rampCompletion || !s.ramp || !Number.isFinite(s.ramp.x0) || !Number.isFinite(s.ramp.z0)) continue;
    const dir = Math.sign(s.zStart - s.ramp.z0);
    if (!dir) continue;
    // Klín kroku po výšce: dole (u X kroku) ho musí vzít hlubší vrstva, která dojede
    // aspoň tam, kam krok; výš kterákoli vrstva nejvýš o Hloubku pod danou výškou,
    // jejíž vjezd v té výšce leží na rampě kroku nebo před ní.
    const zs = (h) => s.zStart + (s.ramp.z0 - s.zStart) * (h - s.x) / (s.ramp.x0 - s.x);
    // Nad polotovarem (začátek rampy kroku ve vzduchu) není co brát (u2-TG: rampa od X42,5).
    const air = (h) => { if (typeof stockTopAt !== 'function') return false; const t = stockTopAt(zs(h)); return t === null || h >= t - 0.01; };
    const cutAt = (h, bottom) => (!bottom && air(h)) || list.some((q, m) => {
      if (!(m < n && q && q.type === 'long' && !q.rampCompletion && Number.isFinite(q.x)
        && Number.isFinite(q.zStart) && Number.isFinite(q.zEnd))) return false;
      // Výš musí vrstva dojet aspoň za rampu kroku v té výšce (krátká vrstva před krokem klín nevezme).
      if (bottom ? !(q.x < s.x - 1e-6 && (q.zEnd - s.zEnd) * dir >= -TOL) : !(q.x <= h + 1e-6 && (q.zEnd - zs(h)) * dir >= -TOL)) return false;
      if (!(q.leadInDropped && !q.ramp) && q.x < h - step - TOL) return false;   // zanoření shora jede po přímce od povrchu
      const zAt = lineZAt(q, h, dir, plungeTan);
      return zAt !== null && (zAt - zs(h)) * dir <= TOL;
    });
    let covered = cutAt(s.x, true);
    for (let k = 1; covered && k <= SAMPLES; k++) covered = cutAt(s.x + (s.ramp.x0 - s.x) * k / SAMPLES, false);
    if (!covered) continue;
    const next = list[n + 1];
    if (next && next.pocketReposition && next.rampFeedFrom
        && Math.abs(next.rampFeedFrom.x - s.x) < 1e-6 && Math.abs(next.rampFeedFrom.z - s.zStart) < 1e-6) {
      delete next.pocketReposition; delete next.rampFeedFrom;
    }
    if (n > 0 && list[n - 1]) delete list[n - 1].noRetract;
    list.splice(n, 1); n--; dropped++;
  }
  return dropped;
}
