// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Interpret DIN PLUS (CNC PILOT / MANUALplus) pro     ║
// ║  simulaci: proměnné #l #g #c, IF/WHILE/SWITCH, podprogramy   ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Výstup „Heidenhain“ ze SKICA je ISO/DIN PLUS bez proměnných — ten se
// nemění (vrací null). Program ze stroje s proměnnými se projede jako
// řízení a vydají se ISO řádky s dosazenými čísly:
//   #l1 = 10            lokální (#l, platí v programu/podprogramu),
//   #g1, #c1 = …        globální / kanálové,
//   G1 X(#l1*2) Z#g3    výraz v závorce nebo proměnná za adresou,
//   IF {…} / THEN / ELSE / ENDIF, WHILE {…} / ENDWHILE,
//   SWITCH {…} / CASE n / DEFAULT / ENDSWITCH,
//   L"JMENO" Q3 LA5 …   podprogram (Q = počet opakování, LA… = parametry
//                       dostupné jako #__la …), SUBROUTINE "JMENO" … RETURN
//                       v témže souboru, jinak ze souborů CAM Editoru.
// Podmínka smí být ve {}, () i bez závorek. Syntaxe podle dokumentace
// CNC PILOT 640, na programu ze stroje zatím neověřená.

const MAX_STEPS = 200000;
const MAX_OUT = 200000;
const MAX_DEPTH = 20;
const VAR = /#(?:__)?[A-Z]+\d*/;

/** Odstraní [komentář] a ; komentář, číslo bloku N… a převede na velká písmena. */
function lineCode(raw) {
  let s = raw.replace(/\[[^\]]*\]/g, ' ');
  const ci = s.indexOf(';');
  if (ci >= 0) s = s.slice(0, ci);
  return s.trim().toUpperCase().replace(/^N\s*\d+\s*/, '').trim();
}

const HAS_DIN = /#[LGC]\d|#__L[A-Z]|^(?:IF|WHILE|SWITCH|SUBROUTINE|UNTERPROGRAMM)\b|^L\s*"/m;

/** Obsahuje program proměnné nebo řídicí struktury DIN PLUS? */
export function isDinPlusProgram(code) {
  return HAS_DIN.test(code.split('\n').map(lineCode).join('\n'));
}

// ── Výrazy ─────────────────────────────────────────────────────────
const FN = { SIN: (a) => Math.sin(a * Math.PI / 180), COS: (a) => Math.cos(a * Math.PI / 180), TAN: (a) => Math.tan(a * Math.PI / 180),
  ASIN: (a) => Math.asin(a) * 180 / Math.PI, ACOS: (a) => Math.acos(a) * 180 / Math.PI, ATAN: (a) => Math.atan(a) * 180 / Math.PI,
  SQRT: Math.sqrt, SQR: Math.sqrt, ABS: Math.abs, ROUND: Math.round, TRUNC: Math.trunc, INT: Math.trunc, FRAC: (a) => a - Math.trunc(a),
  EXP: Math.exp, LN: Math.log, LOG: Math.log10 };

/**
 * Vyhodnotí výraz DIN PLUS (+ - * / ^, ==, !=, <>, <, >, <=, >=, AND/&&, OR/||, NOT/!, funkce).
 * @param {string} src @param {(name: string) => number} get
 * @returns {number} NaN = chyba
 */
export function evalDin(src, get) {
  const toks = [];
  const re = /\s*(#(?:__)?[A-Z]+\d*|\d+\.?\d*|\.\d+|[A-Z]+|==|!=|<>|<=|>=|&&|\|\||[-+*/^()<>!{}])/gy;
  const s = src.toUpperCase();
  let m;
  re.lastIndex = 0;
  while (re.lastIndex < s.length) {
    const at = re.lastIndex;
    if (!(m = re.exec(s))) { if (s.slice(at).trim() === '') break; return NaN; }
    toks.push(m[1] === '{' ? '(' : m[1] === '}' ? ')' : m[1]);
  }
  let p = 0;
  const peek = () => toks[p];
  const or = () => { let v = and(); while (peek() === 'OR' || peek() === '||') { p++; const b = and(); v = (v || b) ? 1 : 0; } return v; };
  const and = () => { let v = not(); while (peek() === 'AND' || peek() === '&&') { p++; const b = not(); v = (v && b) ? 1 : 0; } return v; };
  const not = () => { if (peek() === 'NOT' || peek() === '!') { p++; return not() ? 0 : 1; } return cmp(); };
  const cmp = () => {
    const a = sum(), op = peek();
    if (!['==', '!=', '<>', '<', '>', '<=', '>='].includes(op)) return a;
    p++; const b = sum();
    const r = op === '==' ? Math.abs(a - b) < 1e-9 : op === '!=' || op === '<>' ? Math.abs(a - b) >= 1e-9
      : op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
    return r ? 1 : 0;
  };
  const sum = () => { let v = prod(); while (peek() === '+' || peek() === '-') { const o = toks[p++], b = prod(); v = o === '+' ? v + b : v - b; } return v; };
  const prod = () => { let v = pow(); while (peek() === '*' || peek() === '/') { const o = toks[p++], b = pow(); v = o === '*' ? v * b : v / b; } return v; };
  const pow = () => { const v = unary(); if (peek() === '^') { p++; return v ** pow(); } return v; };
  const unary = () => { if (peek() === '-') { p++; return -unary(); } if (peek() === '+') { p++; return unary(); } return atom(); };
  const atom = () => {
    const t = toks[p++];
    if (t == null) return NaN;
    if (t === '(') { const v = or(); if (toks[p++] !== ')') return NaN; return v; }
    if (/^[\d.]/.test(t)) return parseFloat(t);
    if (t[0] === '#') return get(t);
    if (t === 'PI') return Math.PI;
    if (FN[t]) { if (toks[p] !== '(') return NaN; return FN[t](atom()); }
    return NaN;
  };
  const v = or();
  return p === toks.length ? v : NaN;
}

// ── Interpret ─────────────────────────────────────────────────────
const fmt = (v) => String(Number(v.toFixed(4)) + 0);

function prepare(lines) {
  const code = lines.map(lineCode);
  const subs = new Map();
  let mainEnd = code.length;
  code.forEach((c, i) => {
    const m = /^(?:SUBROUTINE|UNTERPROGRAMM)\s+"([^"]+)"/.exec(c);
    if (m) { subs.set(m[1], i); if (mainEnd === code.length) mainEnd = i; }
  });
  // Párování IF/ELSE/ENDIF, WHILE/ENDWHILE, SWITCH/CASE/DEFAULT/ENDSWITCH
  const pair = new Map(), stack = [];
  code.forEach((c, i) => {
    const k = (/^[A-Z]+/.exec(c) || [''])[0];
    if (k === 'IF' || k === 'WHILE' || k === 'SWITCH') stack.push({ k, i, cases: [] });
    else if (k === 'ELSE' && stack.at(-1)?.k === 'IF') stack.at(-1).els = i;
    else if ((k === 'CASE' || k === 'DEFAULT') && stack.at(-1)?.k === 'SWITCH') stack.at(-1).cases.push(i);
    else if ((k === 'ENDIF' || k === 'ENDWHILE' || k === 'ENDSWITCH') && stack.length) {
      const b = stack.pop();
      pair.set(b.i, { end: i, els: b.els, cases: b.cases });
      if (b.els != null) pair.set(b.els, { end: i });
      for (const ci of b.cases) pair.set(ci, { end: i, sw: b.i });
      pair.set(i, { start: b.i });
    }
  });
  return { lines, code, subs, mainEnd, pair };
}

/**
 * Projede program DIN PLUS s proměnnými.
 * @param {string} code
 * @param {{ resolveSub?: (name: string) => string | null }} [opts]
 * @returns {{ lines: string[], map: number[], warnings: { line: number, msg: string }[] } | null}
 */
export function expandDinPlus(code, opts = {}) {
  if (!isDinPlusProgram(code)) return null;
  const main = prepare(code.split('\n'));
  const out = [], map = [], warnings = [];
  const glob = new Map(), extCache = new Map(), warned = new Set();
  let steps = 0, halted = false;
  const warn = (line, msg) => { if (warnings.length < 30 && !warnings.some((w) => w.msg === msg)) warnings.push({ line, msg }); };

  const loadSub = (name) => {
    if (!extCache.has(name)) {
      const t = opts.resolveSub ? opts.resolveSub(name) : null;
      extCache.set(name, typeof t === 'string' ? prepare(t.split('\n')) : null);
    }
    return extCache.get(name);
  };

  function run(src, from, to, loc, fixed, depth) {
    const origOf = (i) => fixed ?? i;
    const get = (n) => {
      const key = n.toUpperCase();
      const store = /^#(L|__L)/.test(key) ? loc : glob;
      if (!store.has(key)) {
        if (!warned.has(key)) { warned.add(key); warn(-1, `Proměnná ${n.toLowerCase()} není v programu přiřazena – počítám 0 (na stroji může mít jinou hodnotu).`); }
        return 0;
      }
      return store.get(key);
    };
    const ev = (e, i) => { const v = evalDin(e, get); if (Number.isNaN(v)) warn(origOf(i), `Výraz „${e.trim()}“ nelze vyhodnotit.`); return v; };
    const emit = (t, i) => { if (out.length >= MAX_OUT) { halted = true; warn(origOf(i), 'Rozbalený program je příliš dlouhý – simulace zkrácena.'); return; } out.push(t); map.push(origOf(i)); };
    const comment = (i) => emit('; ' + src.lines[i].trim(), i);
    const cond = (s, i) => ev(s.replace(/\bTHEN\s*$/, ''), i);
    /** Adresa s výrazem: X(#l1*2), Z{…}, X#l1, X-#g2 → číslo. */
    const subst = (s, i) => {
      let r = '', k = 0;
      while (k < s.length) {
        const m = /^([A-Z])(\s*)([-+]?)(?=[({#])/.exec(s.slice(k));
        if (m && (k === 0 || !/[A-Z0-9_#]/.test(s[k - 1]))) {
          let j = k + m[0].length, e;
          if (s[j] === '(' || s[j] === '{') {
            let d = 0, q = j;
            for (; q < s.length; q++) { if ('({'.includes(s[q])) d++; else if (')}'.includes(s[q]) && --d === 0) break; }
            e = s.slice(j, q + 1); j = q + 1;
          } else {
            const v = VAR.exec(s.slice(j));
            if (!v || v.index !== 0) { r += s[k++]; continue; }
            e = v[0]; j += e.length;
          }
          const v = ev(e, i);
          r += m[1] + fmt(m[3] === '-' ? -v : v);
          k = j; continue;
        }
        r += s[k++];
      }
      return r;
    };

    let pc = from;
    while (pc < to && !halted) {
      if (++steps > MAX_STEPS) { halted = true; warn(origOf(pc), 'Program se zřejmě zacyklil – simulace zastavena.'); break; }
      const i = pc, c = src.code[i];
      pc = i + 1;
      if (!c) { emit(src.lines[i], i); continue; }
      const k = (/^[A-Z]+/.exec(c) || [''])[0];
      const pr = src.pair.get(i);
      let m;
      if ((m = /^(#(?:__)?[A-Z]+\d*)\s*=\s*(.+)$/.exec(c))) {
        const v = ev(m[2], i), key = m[1];
        if (!Number.isNaN(v)) (/^#(L|__L)/.test(key) ? loc : glob).set(key, v);
        comment(i); continue;
      }
      if (k === 'IF') { comment(i); if (pr && !cond(c.slice(2), i)) pc = (pr.els ?? pr.end) + 1; continue; }
      if (k === 'THEN' || k === 'ENDIF' || k === 'ENDSWITCH') { comment(i); continue; }
      if (k === 'ELSE') { comment(i); if (pr) pc = pr.end + 1; continue; }
      if (k === 'WHILE') { comment(i); if (pr && !cond(c.slice(5), i)) pc = pr.end + 1; continue; }
      if (k === 'ENDWHILE') { comment(i); if (pr) pc = pr.start; continue; }
      if (k === 'SWITCH') {
        comment(i);
        if (!pr) continue;
        const v = ev(c.slice(6), i);
        let target = pr.end, def = null;
        for (const ci of pr.cases) {
          const cc = src.code[ci];
          if (/^DEFAULT/.test(cc)) { def = ci; continue; }
          if (cc.slice(4).split(',').some((x) => Math.abs(ev(x, ci) - v) < 1e-9)) { target = ci; break; }
        }
        if (target === pr.end && def != null) target = def;
        pc = target + 1; continue;
      }
      if (k === 'CASE' || k === 'DEFAULT') { comment(i); if (pr) pc = pr.end + 1; continue; }
      if (k === 'BREAK') { comment(i); continue; }
      if (k === 'RETURN') { comment(i); return; }
      if (k === 'SUBROUTINE' || k === 'UNTERPROGRAMM') { comment(i); return; }
      if ((m = /^L\s*"([^"]+)"(.*)$/.exec(c))) {
        comment(i);
        const name = m[1], rest = m[2];
        const rep = /\bQ\s*(\d+)/.exec(rest);
        const n = rep ? +rep[1] : 1;
        const args = new Map();
        for (const a of rest.matchAll(/\b(L[A-Z])\s*(\(.*?\)|[-+]?[\d.]+|#(?:__)?[A-Z]+\d*)/g)) args.set('#__' + a[1], ev(a[2], i));
        if (depth >= MAX_DEPTH) { warn(origOf(i), `L"${name}": překročeno vnoření ${MAX_DEPTH} úrovní.`); continue; }
        const at = src.subs.get(name);
        const ext = at == null ? loadSub(name) : null;
        if (at == null && !ext) { warn(origOf(i), `Podprogram ${name} nenalezen – v simulaci chybí (načti ho v CAM Editoru).`); continue; }
        for (let r = 0; r < n && !halted; r++) {
          if (at != null) run(src, at + 1, src.code.length, new Map(args), fixed, depth + 1);
          else run(ext, 0, ext.code.length, new Map(args), fixed ?? i, depth + 1);
        }
        continue;
      }
      if (/^(?:END|ENDE)$/.test(c)) { comment(i); if (depth === 0) halted = true; return; }
      const line = /#|[A-Z]\s*[-+]?[({]/.test(c) ? subst(src.lines[i].replace(/\[[^\]]*\]/g, '').replace(/;.*$/, '').trim().toUpperCase(), i) : src.lines[i];
      emit(line, i);
      if (/\bM0*(2|30)\b/.test(c)) { if (depth === 0) halted = true; return; }
    }
  }

  run(main, 0, main.mainEnd, new Map(), null, 0);
  return { lines: out, map, warnings };
}
