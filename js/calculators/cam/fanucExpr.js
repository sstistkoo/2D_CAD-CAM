// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Výrazy Fanuc makra B pro simulaci programu          ║
// ║  #1, #[#2+1], [#1*2+5], SIN[30], [#1 GT 0] AND [#2 NE #0] …  ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Vlastní rekurzivní sestup (bez eval — CSP). Závorky výrazu jsou HRANATÉ
// (kulaté jsou u Fanucu komentář). Proměnné dodá volající přes
// `getVar(číslo)`; prázdná proměnná (#0, nepředaný argument) je `null`:
// v aritmetice platí jako 0, v EQ/NE se od nuly liší (jako na řízení).
// Úhly ve stupních, ATAN vrací 0–360°. Používá fanucMacro.js.

const D = Math.PI / 180;
const q90 = (v) => { const q = v / 90; return Number.isInteger(q) ? ((q % 4) + 4) % 4 : -1; };
const atanDeg = (a, b) => { const v = Math.atan2(a, b) / D; return v < 0 ? v + 360 : v; };

const FN = {
  SIN: (v) => { const k = q90(v); return k < 0 ? Math.sin(v * D) : [0, 1, 0, -1][k]; },
  COS: (v) => { const k = q90(v); return k < 0 ? Math.cos(v * D) : [1, 0, -1, 0][k]; },
  TAN: (v) => Math.tan(v * D),
  ASIN: (v) => Math.asin(v) / D,
  ACOS: (v) => Math.acos(v) / D,
  SQRT: Math.sqrt,
  SQR: Math.sqrt,
  ABS: Math.abs,
  // Fanuc zaokrouhluje podle absolutní hodnoty: FIX[-1.2] = -1, FUP[-1.2] = -2, ROUND[-1.5] = -2
  ROUND: (v) => Math.sign(v) * Math.round(Math.abs(v)),
  RND: (v) => Math.sign(v) * Math.round(Math.abs(v)),
  FIX: Math.trunc,
  FUP: (v) => Math.sign(v) * Math.ceil(Math.abs(v)),
  LN: Math.log,
  EXP: Math.exp,
};
const CMP = ['EQ', 'NE', 'GT', 'GE', 'LT', 'LE'];

const TOKEN = /\s*(?:(\d+\.?\d*|\.\d+)|([A-Z]+)|([-+*/#[\],]))/y;

function tokenize(src) {
  const out = [];
  let pos = 0;
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) throw new Error('token');
    pos = TOKEN.lastIndex;
    if (m[1]) out.push({ t: 'n', v: parseFloat(m[1]) });
    else if (m[2]) out.push({ t: 'w', v: m[2] });
    else out.push({ t: 'o', v: m[3] });
  }
  return out;
}

/**
 * Vyhodnotí výraz Fanuc makra B.
 * @param {string} expr
 * @param {(n: number) => number | null} getVar  hodnota #n (null = prázdná)
 * @returns {number | null} číslo, null = prázdná hodnota, NaN = chyba
 */
export function evalFanuc(expr, getVar) {
  let toks;
  try { toks = tokenize(String(expr).toUpperCase()); } catch { return NaN; }
  if (!toks.length) return NaN;
  let i = 0;
  const isO = (v) => toks[i] && toks[i].t === 'o' && toks[i].v === v;
  const isW = (v) => toks[i] && toks[i].t === 'w' && toks[i].v === v;
  const expect = (v) => { if (!isO(v)) throw new Error(v); i++; };
  const num = (v) => (v == null ? 0 : v);

  function bracket() { expect('['); const v = orExpr(); expect(']'); return v; }
  function atom() {
    const t = toks[i];
    if (!t) throw new Error('end');
    if (t.t === 'n') { i++; return t.v; }
    if (isO('[')) return bracket();
    if (isO('#')) {
      i++;
      let n;
      if (isO('[')) n = num(bracket());
      else if (toks[i] && toks[i].t === 'n') n = toks[i++].v;
      else throw new Error('#');
      n = Math.round(n);
      return n === 0 ? null : getVar(n);
    }
    if (t.t === 'w') {
      i++;
      if (t.v === 'ATAN') {
        expect('[');
        const a = num(orExpr());
        if (isO(',')) { i++; const b = num(orExpr()); expect(']'); return atanDeg(a, b); }
        expect(']');
        if (isO('/') && toks[i + 1]?.v === '[') { i++; return atanDeg(a, num(bracket())); }
        return Math.atan(a) / D;
      }
      if (t.v === 'POW') { expect('['); const a = num(orExpr()); expect(','); const b = num(orExpr()); expect(']'); return Math.pow(a, b); }
      if (FN[t.v]) return FN[t.v](num(bracket()));
    }
    throw new Error('atom');
  }
  function unary() {
    if (isO('-')) { i++; const v = unary(); return v == null ? null : -v; }
    if (isO('+')) { i++; return unary(); }
    return atom();
  }
  function mul() {
    let l = unary();
    for (;;) {
      if (isO('*')) { i++; l = num(l) * num(unary()); }
      else if (isO('/')) { i++; l = num(l) / num(unary()); }
      else if (isW('MOD')) { i++; l = num(l) % num(unary()); }
      else return l;
    }
  }
  function add() {
    let l = mul();
    while (isO('+') || isO('-')) { const op = toks[i++].v; const r = num(mul()); l = op === '+' ? num(l) + r : num(l) - r; }
    return l;
  }
  function cmp() {
    let l = add();
    while (toks[i] && toks[i].t === 'w' && CMP.includes(String(toks[i].v))) {
      const op = toks[i++].v;
      const r = add();
      let res;
      if (op === 'EQ' || op === 'NE') {
        const eq = (l == null || r == null) ? l == r : Math.abs(l - r) < 1e-9;
        res = op === 'EQ' ? eq : !eq;
      } else {
        const a = num(l), b = num(r);
        res = op === 'GT' ? a > b : op === 'GE' ? a >= b : op === 'LT' ? a < b : a <= b;
      }
      l = res ? 1 : 0;
    }
    return l;
  }
  function andExpr() { let l = cmp(); while (isW('AND')) { i++; const r = cmp(); l = num(l) && num(r) ? 1 : 0; } return l; }
  function orExpr() {
    let l = andExpr();
    for (;;) {
      if (isW('OR')) { i++; const r = andExpr(); l = num(l) || num(r) ? 1 : 0; }
      else if (isW('XOR')) { i++; const r = andExpr(); l = !num(l) !== !num(r) ? 1 : 0; }
      else return l;
    }
  }

  try {
    const v = orExpr();
    if (i !== toks.length) return NaN;
    return v == null || Number.isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}
