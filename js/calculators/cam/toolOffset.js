// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – offset kontury o rádius plátku (+ přídavky)             ║
// ╚══════════════════════════════════════════════════════════════╝
//
// POZOR na záměnu: `js/calculators/contourOffset.js` je NĚCO JINÉHO — offset
// kontury pro „polotovar z kontury" na CAD straně (přídavek na plochu se
// sražením/zaoblením rohů). Tenhle modul řeší korekci na RÁDIUS PLÁTKU.
//
// „Syrový" (neořezaný) offset segmentů kontury na stranu vzduchu — kam dojede
// STŘED rádiusu plátku. Vytaženo z calculatePipeline.js, aby se dal spočítat
// VÍCKRÁT s různými přídavky:
//   • hrubovací offset  = R + Přídavek X/Z + Přídavek na hotovo  → dráhy,
//   • hotovní offset    = R (bez přídavků)                       → dokončování
//                                                                  a referenční
//                                                                  čára v náhledu.
//
// Výstup je pole segmentů PŘED ořezem — volající pouští `trimAndRemoveLoops`
// + `dropTinyArcs` (offset sousedních úseků se protíná / dělá smyčky).
//
// Souřadnice: CAM svět {x = poloměr, z = axiálně} v mm.

import { fitArcsToPolyline, getNormal } from './camMath.js';
import { bridgeNarrowNotches } from './narrowNotch.js';

/** Úhly začátku a konce oblouku rozvinuté podle G2/G3 (konec za začátkem ve směru `dir`). */
function arcSweep(seg) {
  const sA = Math.atan2(seg.p1.x - seg.cx, seg.p1.z - seg.cz);
  let eA = Math.atan2(seg.p2.x - seg.cx, seg.p2.z - seg.cz);
  if (seg.dir === 'G2' && eA > sA) eA -= 2 * Math.PI;
  if (seg.dir === 'G3' && eA < sA) eA += 2 * Math.PI;
  return [sA, eA];
}

/**
 * Vypuklý (OUTER) oblouk kontury — střed kružnice leží v materiálu, plátek
 * ho objíždí zvenku a vejde se k němu jakýkoli rádius. Dutý (INNER) oblouk
 * je zaoblení v osazení: plátek se do něj vejde, jen když R plátku ≤ R oblouku.
 * Rozhoduje geometrie, ne G2/G3 ani směr průchodu (viz komentář v buildRawOffsets).
 */
export function isOuterArc(seg) {
  const [sA, eA] = arcSweep(seg);
  const midArcX = seg.cx + Math.sin((sA + eA) / 2) * seg.r;
  const midAbsX = Math.abs(Number.isFinite(midArcX) ? midArcX : (seg.p1.x + seg.p2.x) / 2);
  return Math.abs(seg.cx) < midAbsX;
}

/**
 * Offset segmentů kontury o (tipR + přídavek) na stranu vzduchu.
 *
 * Úsečky se posouvají PO OSÁCH (aX v X, aZ v Z), oblouky změnou poloměru:
 * konvexní (OUTER) ven, konkávní (INNER) dovnitř. Při různém přídavku v X a Z
 * z oblouku vznikne ELIPSA — navzorkuje se a proloží zpět oblouky/úsečkami
 * (`fitArcsToPolyline`), jinak by konce nesedly na offsety sousedních úseček
 * a trimmer by z krátkých zbytků dělal trojúhelníkové artefakty.
 *
 * @param {Array} contourSegments segmenty kontury ({type:'line'|'arc'})
 * @param {number} tipR rádius plátku
 * @param {number} aX přídavek v X
 * @param {number} aZ přídavek v Z
 * @param {number} fin přídavek na hotovo (přičítá se do obou os)
 * @returns {{ rawOffsets: Array, incompleteCount: number }} neořezané offsety
 *          a počet segmentů, které geometricky nešly odsadit (poloosa ≤ 0).
 */
export function buildRawOffsets(contourSegments0, tipR, aX, aZ, fin) {
  const rawOffsets = [];
  let incompleteCount = 0;
  // Drážka užší než nos → rohové oblouky kolem jejích okrajů (narrowNotch.js).
  const contourSegments = bridgeNarrowNotches(contourSegments0, tipR + aX + fin, tipR + aZ + fin);
  for (let i = 0; i < contourSegments.length; i++) {
    const seg = contourSegments[i];
    /** @type {any} */
    let offSeg = null;
    if (seg.cornerArc) {
      // Rohový oblouk (poloměr 0, úhly nese sám): offset = oblouk / elipsa
      // poloměru R + přídavek kolem okraje drážky.
      const rx = tipR + aX + fin, rz = tipR + aZ + fin;
      const sA = seg.startAngle, eA = seg.endAngle;
      if (Math.abs(rx - rz) < 1e-9) {
        offSeg = { type: 'arc', cx: seg.cx, cz: seg.cz, r: rx, dir: seg.dir, refP1: seg.p1, refP2: seg.p2, startAngle: sA, endAngle: eA, notchArc: true };
      } else {
        const steps = Math.max(4, Math.min(256, Math.ceil(Math.abs(eA - sA) / Math.sqrt(8 * 0.002 / Math.max(rx, rz)) - 1e-9)));
        const pts = [];
        for (let j = 0; j <= steps; j++) {
          const a = sA + (eA - sA) * (j / steps);
          pts.push({ x: seg.cx + Math.sin(a) * rx, z: seg.cz + Math.cos(a) * rz });
        }
        for (const fs of fitArcsToPolyline(pts, 0.02)) rawOffsets.push(fs);
      }
    } else if (seg.type === 'line') {
      const n = getNormal(seg.p1, seg.p2);
      const tx = n.x * (tipR + aX + fin);
      const tz = n.z * (tipR + aZ + fin);
      offSeg = { type: 'line', p1: { x: seg.p1.x + tx, z: seg.p1.z + tz }, p2: { x: seg.p2.x + tx, z: seg.p2.z + tz } };
    } else if (seg.type === 'arc') {
      // Autodetekce směru z geometrie — nezávisle na G2/G3 z exportu.
      // Důvod: pokud byl arc nakreslen s "obrácenou" CW/CCW volbou
      // (canvas má flipnutou Y), export má prohozený G2/G3 a offset by
      // se pak posílal na špatnou stranu.
      // OUTER (konvexní): |center.x| < |midpoint.x| → offset ven.
      // INNER (konkávní): |center.x| > |midpoint.x| → offset dovnitř.
      //
      // MĚŘÍ SE STŘED OBLOUKU, NE STŘED TĚTIVY. Tětiva leží mezi středem
      // kružnice a obloukem jen do rozvinu 180°; přesně na 180° splyne
      // se středem kružnice (rozdíl = 0) a nad 180° se převáží na DRUHOU
      // stranu. Vypuklý půlkulový hrb (konce i střed kružnice na stejném X)
      // se tak klasifikoval jako konkávní a offset šel opačným směrem —
      // změřeno na r 5 s R 0,8: dráha vyšla r 4,200 místo r 5,800, tedy
      // 1,6 mm POD hotovou konturu. Střed oblouku leží od středu kružnice
      // vždy na straně vypuklosti, takže rozhodne i nad 180°.
      //
      // Pro rozviny < 180° je to BITOVĚ TÁŽ odpověď jako dřív: oba body
      // leží na stejné polopřímce ze středu (tětiva blíž o cos(rozvin/2) > 0),
      // takže mají stejné znaménko odchylky. Mění se výhradně ≥ 180°.
      //
      // `dir` se tu používá jen k rozvinutí úhlů (který z dvojice oblouků to
      // je), ne ke straně odsazení: `reverseSeg` prohazuje start↔konec A
      // překlápí G2↔G3 zároveň, takže střed oblouku vyjde stejně v obou
      // směrech průchodu. Autodetekce zůstává nezávislá na směru jízdy.
      const [sA, eA] = arcSweep(seg);
      const isOuter = isOuterArc(seg);
      // Per-axis offset stejně jako u úseček: bod oblouku s normálou
      // (sin a, cos a) se posouvá o (R+aX) v X a (R+aZ) v Z → poloosy.
      const rx = isOuter ? seg.r + tipR + aX + fin : seg.r - (tipR + aX + fin);
      const rz = isOuter ? seg.r + tipR + aZ + fin : seg.r - (tipR + aZ + fin);
      // Pouze geometricky nemožné (poloosa <= 0) zahodíme. Malé ale kladné
      // je legitimní — nástroj sleduje miniaturní oblouk kolem rohu.
      if (Math.min(rx, rz) <= 0.05) { incompleteCount++; offSeg = null; }
      else if (Math.abs(rx - rz) < 1e-9) {
        const startAngle = Math.atan2(seg.p1.x - seg.cx, seg.p1.z - seg.cz);
        const endAngle = Math.atan2(seg.p2.x - seg.cx, seg.p2.z - seg.cz);
        offSeg = { type: 'arc', cx: seg.cx, cz: seg.cz, r: rx, dir: seg.dir, refP1: seg.p1, refP2: seg.p2, startAngle, endAngle };
      } else {
        // Elipsu navzorkovat (hustě, chord error << tol) a proložit zpět
        // oblouky/úsečkami (tol 0,02) — G-kód zůstane kompaktní (G2/G3).
        // sA/eA jsou spočítané výš (rozvin je potřeba i pro OUTER/INNER).
        const rMax = Math.max(rx, rz);
        const dTheta = Math.sqrt(8 * 0.002 / rMax);
        const steps = Math.max(4, Math.min(256, Math.ceil(Math.abs(eA - sA) / dTheta - 1e-9)));
        const pts = [];
        for (let j = 0; j <= steps; j++) {
          const a = sA + (eA - sA) * (j / steps);
          pts.push({ x: seg.cx + Math.sin(a) * rx, z: seg.cz + Math.cos(a) * rz });
        }
        const fitted = fitArcsToPolyline(pts, 0.02);
        fitted.forEach((fs, fi) => {
          if (fi === 0 && seg.chainBreak) fs.chainBreak = true;
          rawOffsets.push(fs);
        });
        offSeg = null;   // segmenty už jsou vložené
      }
    }
    if (offSeg) {
      if (seg.chainBreak) offSeg.chainBreak = true;
      rawOffsets.push(offSeg);
    }
  }
  return { rawOffsets, incompleteCount };
}
