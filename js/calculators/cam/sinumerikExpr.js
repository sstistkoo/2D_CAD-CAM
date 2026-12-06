// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Výrazy Sinumeriku pro simulaci programu             ║
// ║  R1*2+5, SIN(30), (R2>0) AND (R3<>1), 7 DIV 2, R[R1+1] …     ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Vlastní rekurzivní sestup (bez eval — CSP): aritmetika, porovnání
// (== <> < > <= >=, výsledek 1/0), logika (NOT AND XOR OR), DIV/MOD a funkce
// Sinumeriku (úhly ve stupních). Hodnoty proměnných dodá volající přes
// `lookup(jméno)` — R-parametry, DEF proměnné, formální parametry PROC.
// Používá sinumerikInterp.js.

const D = Math.PI / 180;
/** Násobky 90° přesně (SIN(180) = 0, ne 1,2e-16). */
const q90 = (v) => { const q = v / 90; return Number.isInteger(q) ? ((q % 4) + 4) % 4 : -1; };

const FN1 = {
  SIN: (v) => { const k = q90(v); return k < 0 ? Math.sin(v * D) : [0, 1, 0, -1][k]; },
  COS: (v) => { const k = q90(v); return k < 0 ? Math.cos(v * D) : [1, 0, -1, 0][k]; },
  TAN: (v) => Math.tan(v * D),
  ASIN: (v) => Math.asin(v) / D,
  ACOS: (v) => Math.acos(v) / D,
  ATAN: (v) => Math.atan(v) / D,
  SQRT: Math.sqrt,
  ABS: Math.abs,
  POT: (v) => v * v,
  TRUNC: Math.trunc,
  ROUND: (v) => Math.sign(v) * Math.round(Math.abs(v)),   // půlka od nuly: ROUND(-2.5) = -3
  ROUNDUP: Math.ceil,
  LN: Math.log,
  EXP: Math.exp,
};
const FN2 = {
  ATAN2: (a, b) => Math.atan2(a, b) / D,
  MINVAL: Math.min,
  MAXVAL: Math.max,
  POT: (a, b) => Math.pow(a, b),
};
const CONSTS = { TRUE: 1, FALSE: 0, PI: Math.PI, '$PI': Math.PI };

const TOKEN = /\s*(?:(\d+\.?\d*(?:EX[-+]?\d+)?|\.\d+(?:EX[-+]?\d+)?)|("[^"]*")|(\$?[A-Z_][A-Z0-9_]*)|(==|<>|<=|>=|[-+*/(),<>[\]]))/y;

function tokenize(src) {
  const out = [];
  TOKEN.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) throw new Error('token');
    pos = TOKEN.lastIndex;
    if (m[1]) out.push({ t: 'n', v: parseFloat(m[1].replace('EX', 'E')) });
    else if (m[2]) out.push({ t: 's', v: m[2] });
    else if (m[3]) out.push({ t: 'i', v: m[3] });
    else out.push({ t: 'o', v: m[4] });
  }
  return out;
}

/**
 * Vyhodnotí výraz Sinumeriku.
 * @param {string} expr
 * @param {(name: string) => number | undefined} lookup  hodnota proměnné (R5, MOJE_X…)
 * @returns {number} NaN = nevyhodnotitelné (neznámá proměnná, chyba syntaxe…)
 */
export function evalSin(expr, lookup) {
  let toks;
  try { toks = tokenize(String(expr).toUpperCase()); } catch { return NaN; }
  if (!toks.length) return NaN;
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v) => toks[i] && toks[i].t !== 'n' && toks[i].v === v;
  const expect = (v) => { if (!isOp(v)) throw new Error(v); i++; };
  const bool = (b) => (b ? 1 : 0);

  function atom() {
    const t = toks[i++];
    if (!t) throw new Error('end');
    if (t.t === 'n') return t.v;
    if (t.t === 's') throw new Error('str');
    if (t.v === '(') { const v = orExpr(); expect(')'); return v; }
    if (t.t !== 'i') throw new Error('op');
    const name = t.v;
    // R[výraz] — nepřímý R-parametr
    if (name === 'R' && isOp('[')) {
      i++; const n = orExpr(); expect(']');
      const v = lookup('R' + Math.trunc(n));
      if (v === undefined) throw new Error('var');
      return v;
    }
    if (isOp('(')) {
      i++;
      const args = [orExpr()];
      while (isOp(',')) { i++; args.push(orExpr()); }
      expect(')');
      if (args.length === 1 && FN1[name]) return FN1[name](args[0]);
      if (args.length === 2 && FN2[name]) return FN2[name](args[0], args[1]);
      throw new Error('fn');
    }
    const v = lookup(name);
    if (v !== undefined) return v;
    if (name in CONSTS) return CONSTS[name];
    throw new Error('var');
  }
  function unary() {
    if (isOp('-')) { i++; return -unary(); }
    if (isOp('+')) { i++; return unary(); }
    if (peek()?.t === 'i' && peek().v === 'NOT') { i++; return bool(!unary()); }
    return atom();
  }
  function mul() {
    let l = unary();
    for (;;) {
      const t = peek();
      if (!t || t.t === 'n') return l;
      if (t.v === '*') { i++; l *= unary(); }
      else if (t.v === '/') { i++; l /= unary(); }
      else if (t.v === 'DIV') { i++; l = Math.trunc(l / unary()); }
      else if (t.v === 'MOD') { i++; l %= unary(); }
      else return l;
    }
  }
  function add() {
    let l = mul();
    while (isOp('+') || isOp('-')) { const op = toks[i++].v; const r = mul(); l = op === '+' ? l + r : l - r; }
    return l;
  }
  function cmp() {
    let l = add();
    for (;;) {
      const t = peek();
      if (!t || t.t !== 'o' || !['==', '<>', '<', '>', '<=', '>='].includes(String(t.v))) return l;
      i++;
      const r = add();
      l = bool(t.v === '==' ? Math.abs(l - r) < 1e-9 : t.v === '<>' ? Math.abs(l - r) >= 1e-9
        : t.v === '<' ? l < r : t.v === '>' ? l > r : t.v === '<=' ? l <= r : l >= r);
    }
  }
  const word = (w) => peek()?.t === 'i' && peek().v === w;
  function andExpr() { let l = cmp(); while (word('AND')) { i++; const r = cmp(); l = bool(l && r); } return l; }
  function xorExpr() { let l = andExpr(); while (word('XOR')) { i++; const r = andExpr(); l = bool(!!l !== !!r); } return l; }
  function orExpr() { let l = xorExpr(); while (word('OR')) { i++; const r = xorExpr(); l = bool(l || r); } return l; }

  try {
    const v = orExpr();
    if (i !== toks.length) return NaN;
    return Number.isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}
