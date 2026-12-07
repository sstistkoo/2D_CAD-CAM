// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – rychlý dotaz „zasáhne obrys zbytek?“ (kopírovací hrub.) ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Kopírovací hrubování (ops/copyRough.js) se na každém vzorku dráhy ptá,
// jestli stopa nástroje (nebo držák) se středem nosu v bodě c zasáhne
// zbývající polotovar. Minkowského součet celého zbytku na každý průchod
// stál na dílu s údolími 3–40 s; tady se zbytek jednou zaindexuje (hrany
// v mřížce, pruhy po X pro test bodu) a dotaz projde jen hrany v okolí.
//
// Obrys zasáhne zbytek ⇔ některý jeho vrchol leží ve zbytku, nebo se
// některá jeho hrana kříží s hranou zbytku (oba jsou mnohoúhelníky).

const CELL = 2;     // mřížka hran [mm]
const BIN = 1;      // pruhy po X pro paprsek [mm]

function segCross(a, b, c, d) {
  const d1x = b.x - a.x, d1z = b.z - a.z, d2x = d.x - c.x, d2z = d.z - c.z;
  const den = d1x * d2z - d1z * d2x;
  if (Math.abs(den) < 1e-12) return false;
  const t = ((c.x - a.x) * d2z - (c.z - a.z) * d2x) / den;
  const u = ((c.x - a.x) * d1z - (c.z - a.z) * d1x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

export class LoopIndex {
  /** @param {{x:number,z:number}[][]} loops */
  constructor(loops) {
    /** @type {{a:{x:number,z:number}, b:{x:number,z:number}}[]} */
    this.edges = [];
    this.grid = new Map();
    this.bins = new Map();
    this.stamp = 0;
    this.seen = [];
    this.gb = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };   // meze mřížky
    for (const l of loops) {
      if (!l || l.length < 3) continue;
      for (let i = 0; i < l.length; i++) {
        const a = l[i], b = l[(i + 1) % l.length];
        const e = this.edges.length;
        this.edges.push({ a, b });
        this.seen.push(0);
        const x0 = Math.floor(Math.min(a.x, b.x) / CELL), x1 = Math.floor(Math.max(a.x, b.x) / CELL);
        const z0 = Math.floor(Math.min(a.z, b.z) / CELL), z1 = Math.floor(Math.max(a.z, b.z) / CELL);
        const gb = this.gb;
        gb.x0 = Math.min(gb.x0, x0); gb.x1 = Math.max(gb.x1, x1); gb.z0 = Math.min(gb.z0, z0); gb.z1 = Math.max(gb.z1, z1);
        for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
          const k = gx * 100003 + gz;
          let arr = this.grid.get(k);
          if (!arr) { arr = []; this.grid.set(k, arr); }
          arr.push(e);
        }
        const b0 = Math.floor(Math.min(a.x, b.x) / BIN), b1 = Math.floor(Math.max(a.x, b.x) / BIN);
        for (let bx = b0; bx <= b1; bx++) {
          let arr = this.bins.get(bx);
          if (!arr) { arr = []; this.bins.set(bx, arr); }
          arr.push(e);
        }
      }
    }
  }

  get empty() { return this.edges.length === 0; }

  /** Bod ve zbytku (sudá–lichá, paprsek po +Z). */
  inside(p) {
    const arr = this.bins.get(Math.floor(p.x / BIN));
    if (!arr) return false;
    let n = 0;
    for (const e of arr) {
      const { a, b } = this.edges[e];
      if ((a.x > p.x) === (b.x > p.x)) continue;
      const z = a.z + (b.z - a.z) * (p.x - a.x) / (b.x - a.x);
      if (z > p.z) n++;
    }
    return (n & 1) === 1;
  }

  /**
   * Obrys `poly` (vůči středu) posunutý do c zasáhne zbytek?
   * @param {{x:number,z:number}[]} poly
   * @param {{x:number,z:number}} c
   * @param {{x0:number,x1:number,z0:number,z1:number}} box rámeček `poly`
   */
  hits(poly, c, box) {
    if (this.empty) return false;
    const P = poly.map((p) => ({ x: p.x + c.x, z: p.z + c.z }));
    for (const p of P) if (this.inside(p)) return true;
    this.stamp++;
    // Jen buňky, kde vůbec nějaké hrany jsou (dlouhý držák sahá daleko mimo).
    const gb = this.gb;
    const gx0 = Math.max(gb.x0, Math.floor((box.x0 + c.x) / CELL)), gx1 = Math.min(gb.x1, Math.floor((box.x1 + c.x) / CELL));
    const gz0 = Math.max(gb.z0, Math.floor((box.z0 + c.z) / CELL)), gz1 = Math.min(gb.z1, Math.floor((box.z1 + c.z) / CELL));
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const arr = this.grid.get(gx * 100003 + gz);
      if (!arr) continue;
      for (const e of arr) {
        if (this.seen[e] === this.stamp) continue;
        this.seen[e] = this.stamp;
        const { a, b } = this.edges[e];
        for (let i = 0; i < P.length; i++) {
          if (segCross(a, b, P[i], P[(i + 1) % P.length])) return true;
        }
      }
    }
    return false;
  }
}

/** Rámeček obrysu. */
export function polyBox(poly) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of poly) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  return { x0, x1, z0, z1 };
}
