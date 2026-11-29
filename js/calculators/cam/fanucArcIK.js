// ╔════════════════════════════════════════╗
// ║  FANUC: OBLOUK PŘES 180° STŘEDEM I/K                   ║
// ╚════════════════════════════════════════╝
// Fanuc pro soustruhy (T) záporné R neumí: oblouk přes 180° zadaný `R-…`
// odmítne, nebo ho projede kratší cestou na druhé straně (uživatel 29. 11.
// 2026 schválil převod na I/K). I/K = přírůstek od POČÁTKU oblouku ke středu,
// I vždy v POLOMĚRU (i při průměrovém zápisu X), K v Z.
//
// Převádí se nad hotovým textem programu (všechny emitory i převod systému),
// proto se tu sleduje poloha nástroje z X/Z/U/W. Kde poloha není jistá (po
// G28, cyklus, prodleva…), blok zůstane a ncCheck ho nahlásí.
// Smysl oblouku: text může mít G2/G3 prohozené kvůli flipX/flipZ (`unflip`,
// stejně jako parseManualGCodeToPath) — střed se počítá v kanonickém smyslu.
// Bez importů (controlDialect.js musí zůstat lehký).

/** G-kódy, po kterých poloha zůstává známá (nepohybové / obyčejné pohyby). */
const KEEP_G = new Set([0, 1, 2, 3, 17, 18, 19, 20, 21, 40, 41, 42, 54, 55, 56, 57, 58, 59, 80, 96, 97, 98, 99]);

const fmt = (v) => { const s = (Math.abs(v) < 5e-4 ? 0 : v).toFixed(3); return s; };

/** Rozdělí řádek na kód (před prvním komentářem) a zbytek. */
function splitCode(line) {
  const m = /[(;]/.exec(line);
  return m ? [line.slice(0, m.index), line.slice(m.index)] : [line, ''];
}

/**
 * Střed oblouku z počátku, konce, poloměru se znaménkem (< 0 = přes 180°) a
 * kanonického směru — stejný vzorec jako camMath.getArcParams.
 */
function arcCenter(p1, p2, r, dir) {
  const dx = p2.x - p1.x, dz = p2.z - p1.z, d2 = dx * dx + dz * dz, d = Math.sqrt(d2);
  if (!(d > 1e-9)) return null;
  const R = Math.abs(r);
  const h = Math.sqrt(Math.max(0, R * R - d2 / 4));
  let sign = dir === 'G3' ? -1 : 1;
  if (r < 0) sign = -sign;
  return { x: (p1.x + p2.x) / 2 + sign * h * (-dz / d), z: (p1.z + p2.z) / 2 + sign * h * (dx / d) };
}

/** Úhel oblouku > 180° (konvence CAM: atan2(x − cx, z − cz), G2 = úhel klesá). */
function isLong(p1, p2, c, dir) {
  const a0 = Math.atan2(p1.x - c.x, p1.z - c.z), a1 = Math.atan2(p2.x - c.x, p2.z - c.z);
  let d = a1 - a0;
  if (dir === 'G2') { while (d > 0) d -= 2 * Math.PI; } else { while (d < 0) d += 2 * Math.PI; }
  return Math.abs(d) > Math.PI + 1e-6;
}

/**
 * Projde řádky programu a přepíše oblouky.
 * @param {string[]} lines
 * @param {{ dia?: boolean, unflip?: boolean, to: 'ik' | 'r', rWord?: string }} opt
 *   to 'ik' = Fanuc: `R-` → `I K`; to 'r' = z Fanucu jinam: `I K` → `R`/`CR=` se znaménkem
 * @returns {string[]}
 */
export function convertArcWords(lines, { dia = false, unflip = false, to, rWord = 'R' }) {
  const xs = dia ? 0.5 : 1;
  let x = NaN, z = NaN, motion = null;
  return lines.map((line) => {
    if (typeof line !== 'string') return line;
    const [code, rest] = splitCode(line);
    const c = code.toUpperCase().replace(/^\s*N\d+\s*/, '');
    if (!/[A-Z]/.test(c)) return line;
    const gs = [...c.matchAll(/(?<![A-Z_#])G0*(\d+)(?:\.\d+)?/g)].map((m) => +m[1]);
    for (const g of gs) if (g <= 3) motion = g;
    const word = (a) => { const m = new RegExp(`(?<![A-Z_#])${a}\\s*=?\\s*([-+]?(?:\\d+\\.?\\d*|\\.\\d+))`).exec(c); return m ? parseFloat(m[1]) : null; };
    // Prodleva (X/U = čas), reference, posun souřadnic, cykly: poloha neznámá
    if (gs.some((g) => !KEEP_G.has(g))) {
      if (gs.includes(50)) {                            // G50 X Z = nastavení polohy (G50 S = jen otáčky)
        const vx = word('X'), vz = word('Z');
        if (vx !== null) x = vx * xs;
        if (vz !== null) z = vz;
      } else if (!gs.includes(4)) { x = NaN; z = NaN; }
      return line;
    }
    const X = word('X'), Z = word('Z'), U = word('U'), W = word('W');
    const nx = X !== null ? X * xs : U !== null ? x + U * xs : x;
    const nz = Z !== null ? Z : W !== null ? z + W : z;
    if (X === null && Z === null && U === null && W === null) return line;
    let outCode = code;
    if ((motion === 2 || motion === 3) && Number.isFinite(x) && Number.isFinite(z) && Number.isFinite(nx) && Number.isFinite(nz)) {
      const dir = (motion === 2) !== unflip ? 'G2' : 'G3';
      const p1 = { x, z }, p2 = { x: nx, z: nz };
      if (to === 'ik') {
        const m = /(?<![A-Z_#])(?:R|CR\s*=)\s*(-(?:\d+\.?\d*|\.\d+))/i.exec(code);
        const r = m ? parseFloat(m[1]) : NaN;
        const cen = r < 0 ? arcCenter(p1, p2, r, dir) : null;
        if (cen) outCode = code.slice(0, m.index) + `I${fmt(cen.x - x)} K${fmt(cen.z - z)}` + code.slice(m.index + m[0].length);
      } else if (word('R') === null && !/CR\s*=/i.test(c)) {
        const I = word('I'), K = word('K');
        if (I !== null || K !== null) {
          const cen = { x: x + (I || 0), z: z + (K || 0) };
          const r = Math.hypot(cen.x - x, cen.z - z);
          if (r > 1e-9) {
            const signed = isLong(p1, p2, cen, dir) ? -r : r;
            let placed = false;                         // první z I/K → R, druhé pryč
            outCode = code.replace(/\s*(?<![A-Z_#])([IK])\s*([-+]?(?:\d+\.?\d*|\.\d+))/gi,
              () => (placed ? '' : (placed = true, ` ${rWord}${fmt(signed)}`)));
          }
        }
      }
    }
    x = nx; z = nz;
    return outCode === code ? line : outCode + rest;
  });
}

/**
 * Fanuc: oblouky přes 180° na I/K. Řádky jako řetězce nebo `{text}`.
 * @param {any[]} out
 * @param {{ dia?: boolean, unflip?: boolean }} opt
 * @returns {any[]}
 */
export function fanucArcIK(out, opt) {
  if (!Array.isArray(out) || !out.some((l) => /R\s*=?\s*-\d|CR\s*=\s*-/i.test(typeof l === 'string' ? l : l && l.text))) return out;
  const texts = out.map((l) => (typeof l === 'string' ? l : l && typeof l.text === 'string' ? l.text : null));
  const conv = convertArcWords(texts.map((t) => t ?? ''), { ...opt, to: 'ik' });
  return out.map((l, i) => (texts[i] === null || conv[i] === texts[i] ? l : typeof l === 'string' ? conv[i] : { ...l, text: conv[i] }));
}
