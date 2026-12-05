// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Výrazy Heidenhain (Q-parametry) pro simulaci        ║
// ║  Q1 * 2 + 5, SIN(30), SQ Q2, (Q1 + QL3) / 2, 2 ^ 3 …        ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Vlastní rekurzivní sestup (bez eval — CSP) pro vzorce Q-parametrů TNC:
// + − * / ^, závorky, funkce SIN COS TAN ASIN ACOS ATAN SQRT SQ ABS INT FRAC
// LN LOG EXP NEG SGN (úhly ve stupních), konstanta PI. Funkce smí brát
// argument v závorce i bez ní (`SQ Q2`). Hodnoty Q, QL, QR dodá volající.
// Používá heidenhainKlartext.js.

const D = Math.PI / 180;
const q90 = (v) => { const q = v / 90; return Number.isInteger(q) ? ((q % 4) + 4) % 4 : -1; };

const FN = {
  SIN: (v) => { const k = q90(v); return k < 0 ? Math.sin(v * D) : [0, 1, 0, -1][k]; },
  COS: (v) => { const k = q90(v); return k < 0 ? Math.cos(v * D) : [1, 0, -1, 0][k]; },
  TAN: (v) => Math.tan(v * D),
  ASIN: (v) => Math.asin(v) / D,
  ACOS: (v) => Math.acos(v) / D,
  ATAN: (v) => Math.atan(v) / D,
  SQRT: Math.sqrt,
  SQ: (v) => v * v,
  ABS: Math.abs,
  INT: Math.trunc,
  FRAC: (v) => v - Math.trunc(v),
  LN: Math.log,
  LOG: Math.log10,
  EXP: Math.exp,
  NEG: (v) => -v,
  SGN: Math.sign,
};

const TOKEN = /\s*(?:(\d+\.?\d*|\.\d+)|(Q[LR]?\d+)|([A-Z]+)|([-+*/^()]))/y;

/**
 * Vyhodnotí vzorec Q-parametrů.
 * @param {string} expr
 * @param {(name: string) => number | undefined} lookup  hodnota Q5 / QL2 / QR1
 * @returns {number} NaN = nevyhodnotitelné
 */
export function evalHeid(expr, lookup) {
  const src = String(expr).toUpperCase();
  const toks = [];
  let pos = 0;
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) return NaN;
    pos = TOKEN.lastIndex;
    toks.push(m[1] ? { t: 'n', v: parseFloat(m[1]) } : m[2] ? { t: 'q', v: m[2] } : m[3] ? { t: 'w', v: m[3] } : { t: 'o', v: m[4] });
  }
  if (!toks.length) return NaN;
  let i = 0;
  const isO = (v) => toks[i] && toks[i].t === 'o' && toks[i].v === v;

  function atom() {
    const t = toks[i++];
    if (!t) throw new Error('end');
    if (t.t === 'n') return t.v;
    if (t.t === 'q') { const v = lookup(t.v); if (v === undefined) throw new Error('var'); return v; }
    if (t.t === 'o' && t.v === '(') { const v = add(); if (!isO(')')) throw new Error(')'); i++; return v; }
    if (t.t === 'w') {
      if (t.v === 'PI') return Math.PI;
      if (FN[t.v]) return FN[t.v](unary());
    }
    throw new Error('atom');
  }
  function power() {
    const b = atom();
    if (isO('^')) { i++; return Math.pow(b, unary()); }
    return b;
  }
  function unary() {
    if (isO('-')) { i++; return -unary(); }
    if (isO('+')) { i++; return unary(); }
    return power();
  }
  function mul() {
    let l = unary();
    while (isO('*') || isO('/')) { const op = toks[i++].v; const r = unary(); l = op === '*' ? l * r : l / r; }
    return l;
  }
  function add() {
    let l = mul();
    while (isO('+') || isO('-')) { const op = toks[i++].v; const r = mul(); l = op === '+' ? l + r : l - r; }
    return l;
  }
  try {
    const v = add();
    return i === toks.length && Number.isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}
