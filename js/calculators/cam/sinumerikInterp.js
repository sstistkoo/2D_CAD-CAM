// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Interpret programu Sinumerik pro simulaci           ║
// ║  R-parametry, DEF, IF/WHILE/FOR/LOOP/REPEAT, GOTO, podprogr. ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Simulace (gcodeParser.js) čte program řádek po řádku. Program ze stroje ale
// počítá (R1=…, X=R1*2), skáče (GOTOF, IF … GOTOB), opakuje (WHILE, FOR,
// REPEAT) a volá podprogramy (L123 P3, KONTURA, PROC … RET). Tenhle modul
// program „projede" jako řízení a vrátí ROZBALENÝ program — čistě lineární
// řádky s čísly místo výrazů — plus mapu, ze kterého řádku původního textu
// každý pochází (zvýraznění v editoru dál ukazuje na skutečný řádek).
//
// Podprogramy se hledají: 1) ve stejném textu (sekce archivu `%_N_L10_SPF`,
// bloky `PROC JMENO(…)` za hlavním programem), 2) přes `resolveSub(jméno)`
// — výchozí jsou soubory načtené v CAM Editoru (.SPF/.MPF).
// Řádky z jiného souboru se mapují na řádek s voláním.
//
// Program bez čehokoli z toho se nemění (vrací null) — vygenerované
// programy CAM tudy projdou beze změny.

import { evalSin } from './sinumerikExpr.js';

const MAX_STEPS = 200000;   // provedené řádky (pojistka proti zacyklení)
const MAX_OUT = 200000;     // vydané řádky
const MAX_DEPTH = 16;       // vnoření podprogramů (Sinumerik: 16 úrovní)
/** Podprogramy stroje, které v souborech nebývají (výměna nástroje…) — bez hlášení. */
const QUIET_SUBS = /^(L6|L_TOOL_PRECALL|GETD|RELEASE|GET|SETMS|H_CUT_MEM|MSG|SETAL|STOPRE|SPOS)$/;
const HEADER = /^\s*%_N_([A-Z0-9_]+)_(MPF|SPF)\b/;
const HEADER_SHORT = /^\s*%([A-Z_][A-Z0-9_]*)\.(MPF|SPF)\s*$/;
const PROC_RE = /^PROC\s+([A-Z_][A-Z0-9_]*)\s*(?:\(([^)]*)\))?/;
const IDENT = /^[A-Z_$][A-Z0-9_]*/;
const PLAIN_NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)$/;

/** Komentář `;` mimo uvozovky pryč. */
function stripComment(raw) {
  let q = false;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '"') q = !q;
    else if (raw[i] === ';' && !q) return raw.slice(0, i);
  }
  return raw;
}

/** Kód řádku (velkými, bez komentáře) + návěští a číslo bloku. */
function lineInfo(raw) {
  let s = stripComment(raw).trim().toUpperCase();
  let label = null, block = null, m;
  for (let k = 0; k < 2; k++) {
    if ((m = /^N(\d+)\s*/.exec(s))) { block = m[1]; s = s.slice(m[0].length); }
    if ((m = /^([A-Z_][A-Z0-9_]+):(?!=)\s*/.exec(s))) { label = m[1]; s = s.slice(m[0].length); }
  }
  if (s.startsWith('%') || s.startsWith('(')) s = '';
  return { code: s, label, block };
}

/** Rozdělí text na sekce (hlavní program, podprogramy) a spáruje bloky. */
function prepare(lines) {
  const info = lines.map(lineInfo);
  const sections = [{ name: '', type: 'MPF', start: 0, end: lines.length, params: [], hasCode: false }];
  for (let i = 0; i < lines.length; i++) {
    const up = lines[i].toUpperCase();
    const h = HEADER.exec(up) || HEADER_SHORT.exec(up);
    const cur = sections[sections.length - 1];
    if (h) {
      cur.end = i;
      sections.push({ name: h[1], type: h[2], start: i + 1, end: lines.length, params: [], hasCode: false });
      continue;
    }
    const p = PROC_RE.exec(info[i].code);
    if (p) {
      const params = (p[2] || '').split(',').map((a) => a.replace(/=.*$/, '').trim().split(/\s+/).pop()).filter(Boolean);
      if (cur.name && !cur.hasCode) { cur.start = i + 1; cur.params = params; }
      else {
        cur.end = i;
        sections.push({ name: p[1], type: 'SPF', start: i + 1, end: lines.length, params, hasCode: false });
      }
      continue;
    }
    if (info[i].code) cur.hasCode = true;
  }
  // Párování strukturovaných bloků (jeden průchod, zásobník).
  const pair = new Map();        // otevírací řádek → { else?, end }
  const openOf = new Map();      // ELSE/konec → otevírací řádek
  const stack = [];
  const CLOSE = { ENDIF: 'IF', ENDWHILE: 'WHILE', ENDFOR: 'FOR', ENDLOOP: 'LOOP', UNTIL: 'REPEAT' };
  info.forEach(({ code }, i) => {
    const kw = (IDENT.exec(code) || [''])[0];
    const isOpen = (kw === 'IF' && !/\bGOTO[FBC]?\b/.test(code)) || kw === 'WHILE' || kw === 'FOR'
      || kw === 'LOOP' || (kw === 'REPEAT' && code === 'REPEAT');
    if (isOpen) { stack.push({ kw, i }); pair.set(i, { end: -1 }); return; }
    if (kw === 'ELSE') {
      const top = stack[stack.length - 1];
      if (top && top.kw === 'IF') { pair.get(top.i).else = i; openOf.set(i, top.i); }
      return;
    }
    if (CLOSE[kw]) {
      const top = stack[stack.length - 1];
      if (top && top.kw === CLOSE[kw]) { stack.pop(); pair.get(top.i).end = i; openOf.set(i, top.i); }
    }
  });
  return { lines, info, sections, pair, openOf };
}

/** Rozdělí text čárkami na nejvyšší úrovni závorek. */
function splitTop(s) {
  const out = []; let d = 0, q = false, cur = '';
  for (const ch of s) {
    if (ch === '"') q = !q;
    if (!q && (ch === '(' || ch === '[')) d++;
    if (!q && (ch === ')' || ch === ']')) d--;
    if (ch === ',' && d === 0 && !q) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Konec výrazu od pozice `i`: první mezera na nejvyšší úrovni závorek. */
function exprEnd(s, i) {
  let d = 0;
  for (; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(' || ch === '[') d++;
    else if (ch === ')' || ch === ']') d--;
    else if (/\s/.test(ch) && d <= 0) break;
  }
  return i;
}

const fmt = (v) => String(Number(v.toFixed(5)) + 0);

/**
 * Projede program jako řízení Sinumerik.
 * @param {string} code
 * @param {{ resolveSub?: (name: string) => string | null }} [opts]
 * @returns {{ lines: string[], map: number[], warnings: { line: number, msg: string }[], cycles: { name: string, args: number[], contour: string[] }[] } | null}
 *   null = program nic z toho nepoužívá, čte se tak, jak je
 */
export function expandSinumerik(code, opts = {}) {
  const main = prepare(code.split('\n'));
  const mainSec = main.sections.find((s) => s.type === 'MPF' && s.hasCode) || main.sections.find((s) => s.hasCode) || main.sections[0];
  const out = [], map = [], warnings = [];
  /** CYCLE93/95/97: argumenty (+ obrys u CYCLE95); rozvine je sinumerikCycles.js. @type {{ name: string, args: number[], contour: string[] }[]} */
  const cycles = [];
  const R = new Map(), warnedR = new Set();
  const extCache = new Map();
  let steps = 0, halted = false, endAt = -1;   // endAt = řádek M30 hlavního programu

  const warn = (line, msg) => {
    if (warnings.length < 30 && !warnings.some((w) => w.msg === msg)) warnings.push({ line, msg });
  };

  function findSub(name, src) {
    for (const s of src === main ? [main] : [src, main]) {
      const sec = s.sections.find((x) => x.name === name && x !== mainSec);
      if (sec) return { src: s, sec };
    }
    if (!extCache.has(name)) {
      let found = null;
      const text = opts.resolveSub ? opts.resolveSub(name) : null;
      if (typeof text === 'string') {
        const s = prepare(text.split('\n'));
        const sec = s.sections.find((x) => x.name === name) || s.sections.find((x) => x.hasCode) || s.sections[0];
        found = { src: s, sec };
      }
      extCache.set(name, found);
    }
    return extCache.get(name);
  }

  function run(src, from, to, frame, fixed, depth, isMain) {
    const origOf = (i) => (fixed ?? i);
    const lookup = (name) => {
      if (/^R\d+$/.test(name)) {
        if (!R.has(name) && !warnedR.has(name)) {
          warnedR.add(name);
          warn(-1, `${name} není v programu přiřazen – počítám 0 (na stroji může mít jinou hodnotu).`);
        }
        return R.get(name) ?? 0;
      }
      return frame.vars.get(name);
    };
    const ev = (expr, i) => {
      const v = evalSin(expr, lookup);
      if (Number.isNaN(v)) warn(origOf(i), `Výraz „${expr.trim()}“ nelze vyhodnotit.`);
      return v;
    };
    const isVar = (n) => /^R\d+$/.test(n) || /^R\[.*\]$/.test(n) || frame.vars.has(n);
    const setVar = (n, v, i) => {
      if (Number.isNaN(v)) return;
      const ind = /^R\[(.*)\]$/.exec(n);
      if (ind) { const k = ev(ind[1], i); if (Number.isFinite(k)) R.set('R' + Math.trunc(k), v); return; }
      if (/^R\d+$/.test(n)) R.set(n, v); else frame.vars.set(n, v);
    };
    const emit = (text, i) => {
      if (out.length >= MAX_OUT) { halted = true; warn(origOf(i), 'Rozbalený program je příliš dlouhý – simulace zkrácena.'); return; }
      out.push(text); map.push(origOf(i));
    };
    const findLabel = (lbl, i, dir) => {
      const hit = (k) => src.info[k].label === lbl || (/^N\d+$/.test(lbl) && src.info[k].block === lbl.slice(1));
      if (dir !== 'B') for (let k = i + 1; k < to; k++) if (hit(k)) return k;
      if (dir !== 'F') for (let k = i - 1; k >= from; k--) if (hit(k)) return k;
      return -1;
    };
    /** Výrazy v adresách → čísla (X=R1*2 → X20, X=IC(5) → U5). */
    const subst = (c, i) => {
      const strs = [];
      const masked = c.replace(/"[^"]*"/g, (m) => { strs.push(m); return `"${strs.length - 1}"`; });
      let res = '', pos = 0;
      const re = /(?<![A-Z0-9_$])([A-Z]{1,8}\d*)\s*=\s*/g;
      let m;
      while ((m = re.exec(masked))) {
        const eStart = m.index + m[0].length;
        const eEnd = exprEnd(masked, eStart);
        let expr = masked.slice(eStart, eEnd);
        re.lastIndex = eEnd;
        if (!expr || expr.startsWith('"')) continue;
        const name = m[1];
        const icac = /^(IC|AC)\((.*)\)$/.exec(expr);
        if (icac) expr = icac[2];
        if (PLAIN_NUMBER.test(expr) && !icac) continue;
        const v = ev(expr, i);
        if (!Number.isFinite(v)) continue;
        let rep;
        if (icac && icac[1] === 'IC') rep = name === 'X' ? `U${fmt(v)}` : name === 'Z' ? `W${fmt(v)}` : `${name}=IC(${fmt(v)})`;
        // AC v ose zůstává AC: parser ji bere absolutně i v G91 (jen tu osu)
        else if (icac && (name === 'X' || name === 'Z')) rep = `${name}=AC(${fmt(v)})`;
        else rep = name.length === 1 ? `${name}${fmt(v)}` : `${name}=${fmt(v)}`;
        res += masked.slice(pos, m.index) + rep;
        pos = eEnd;
      }
      res += masked.slice(pos);
      return res.replace(/"(\d+)"/g, (_, k) => strs[+k]);
    };
    /** Přiřazení R…/proměnných na řádku provede a vrátí zbytek řádku. */
    const doAssignments = (c, i) => {
      let rest = '', pos = 0, any = false;
      const re = /(?<![A-Z0-9_$\]])(R\d+|R\[[^\]]*\]|[A-Z_][A-Z0-9_]*)\s*=(?!=)\s*/g;
      let m;
      while ((m = re.exec(c))) {
        if (!isVar(m[1])) continue;
        const eStart = m.index + m[0].length;
        // Výraz do další mezery; když to nestačí (R1=R2 + 5), až k dalšímu přiřazení.
        let eEnd = exprEnd(c, eStart);
        let v = evalSin(c.slice(eStart, eEnd), lookup);
        if (Number.isNaN(v)) {
          const nx = /\s+(?=(?:R\d+|R\[[^\]]*\]|[A-Z_][A-Z0-9_]*)\s*=(?!=))/g;
          nx.lastIndex = eStart;
          const n = nx.exec(c);
          const alt = n ? n.index : c.length;
          if (alt > eEnd) { const v2 = evalSin(c.slice(eStart, alt), lookup); if (!Number.isNaN(v2)) { v = v2; eEnd = alt; } }
        }
        if (Number.isNaN(v)) ev(c.slice(eStart, eEnd), i);
        setVar(m[1], v, i);
        rest += c.slice(pos, m.index);
        pos = eEnd; re.lastIndex = eEnd; any = true;
      }
      return any ? (rest + c.slice(pos)).trim() : c;
    };
    const callSub = (name, args, count, i) => {
      const target = findSub(name, src);
      if (!target) return false;
      if (depth >= MAX_DEPTH) { warn(origOf(i), `Podprogram ${name}: překročeno vnoření ${MAX_DEPTH} úrovní.`); return true; }
      const n = count == null ? 1 : Math.max(0, Math.trunc(count));
      const sub = target.sec;
      for (let k = 0; k < n && !halted; k++) {
        const vars = new Map();
        sub.params.forEach((p, j) => { if (j < args.length && Number.isFinite(args[j])) vars.set(p, args[j]); });
        const nf = fixed ?? (target.src === main ? null : i);
        run(target.src, sub.start, sub.end, { vars, forOn: new Set() }, nf, depth + 1, false);
      }
      return true;
    };

    /** Obrys CYCLE95: úsek `ANF:END` nebo podprogram, projetý interpretem (R-parametry dosazené). */
    const captureContour = (npp, i) => {
      if (depth >= MAX_DEPTH) { warn(origOf(i), `CYCLE95: obrys ${npp} – překročeno vnoření.`); return null; }
      let go;
      const lm = /^([A-Z_][A-Z0-9_]*)\s*:\s*([A-Z_][A-Z0-9_]*)$/.exec(npp);
      if (lm) {
        const a = src.info.findIndex((f) => f.label === lm[1]);
        const b = a >= 0 ? src.info.findIndex((f, k) => k >= a && f.label === lm[2]) : -1;
        if (a < 0 || b < 0) { warn(origOf(i), `CYCLE95: obrys ${npp} – návěští nenalezeno.`); return null; }
        go = () => run(src, a, b + 1, frame, fixed, depth + 1, false);
      } else {
        const t = findSub(npp, src);
        if (!t) { warn(origOf(i), `CYCLE95: obrys ${npp} nenalezen (načti ho v CAM Editoru nebo přidej za program).`); return null; }
        const nf = fixed ?? (t.src === main ? null : i);
        go = () => run(t.src, t.sec.start, t.sec.end, { vars: new Map(), forOn: new Set() }, nf, depth + 1, false);
      }
      const n0 = out.length, h0 = halted;
      go();
      const lines = out.splice(n0);
      map.splice(n0);
      halted = h0;
      return lines;
    };

    let pc = from;
    while (pc < to && !halted) {
      if (++steps > MAX_STEPS) { halted = true; warn(origOf(pc), 'Program se zřejmě zacyklil – simulace zastavena.'); break; }
      const i = pc;
      const raw = src.lines[i];
      const c0 = src.info[i].code;
      pc = i + 1;
      if (!c0) { emit(raw, i); continue; }
      const kw = (IDENT.exec(c0) || [''])[0];
      const pr = src.pair.get(i);
      let m;

      // ── řízení toku ──
      if (kw === 'IF' && (m = /^IF\s*(.+?)\s+(GOTO[FBC]?)\s+([A-Z_0-9]+)\s*$/.exec(c0))) {
        if (ev(m[1], i)) {
          const t = findLabel(m[3], i, m[2].slice(4));
          if (t >= 0) pc = t;
          else if (m[2] !== 'GOTOC') { warn(origOf(i), `Návěští ${m[3]} nenalezeno.`); break; }
        }
        continue;
      }
      if (kw === 'IF') { if (!ev(c0.slice(2), i) && pr) pc = pr.else != null ? pr.else + 1 : pr.end + 1; continue; }
      if (kw === 'ELSE') { const o = src.openOf.get(i); if (o != null) pc = src.pair.get(o).end + 1; continue; }
      if (kw === 'ENDIF' || kw === 'LOOP' || (kw === 'REPEAT' && c0 === 'REPEAT')) continue;
      if (kw === 'WHILE') { if (!ev(c0.slice(5), i) && pr) pc = pr.end + 1; continue; }
      if (kw === 'ENDWHILE') { const o = src.openOf.get(i); if (o != null) pc = o; continue; }
      if (kw === 'ENDLOOP') { const o = src.openOf.get(i); if (o != null) pc = o + 1; continue; }
      if (kw === 'UNTIL') { const o = src.openOf.get(i); if (o != null && !ev(c0.slice(5), i)) pc = o + 1; continue; }
      if (kw === 'FOR' && (m = /^FOR\s+(\S+?)\s*=\s*(.+?)\s+TO\s+(.+)$/.exec(c0))) {
        if (!frame.forOn.has(i)) { setVar(m[1], ev(m[2], i), i); frame.forOn.add(i); }
        if (!(lookup(m[1]) <= ev(m[3], i)) && pr) { frame.forOn.delete(i); pc = pr.end + 1; }
        continue;
      }
      if (kw === 'ENDFOR') {
        const o = src.openOf.get(i);
        const fm = o != null && /^FOR\s+(\S+?)\s*=/.exec(src.info[o].code);
        if (fm) { setVar(fm[1], (lookup(fm[1]) ?? 0) + 1, i); pc = o; }
        continue;
      }
      if (/^GOTO[FBC]?$/.test(kw) && (m = /^(GOTO[FBC]?)\s+([A-Z_0-9]+)/.exec(c0))) {
        const t = findLabel(m[2], i, m[1].slice(4));
        if (t >= 0) { pc = t; continue; }
        if (m[1] !== 'GOTOC') { warn(origOf(i), `Návěští ${m[2]} nenalezeno.`); break; }
        continue;
      }
      if ((kw === 'REPEAT' || kw === 'REPEATB') && (m = /^(REPEATB?)\s+([A-Z_0-9]+)(?:\s+([A-Z_0-9]+))?(?:\s+P\s*=?\s*(\S+))?\s*$/.exec(c0))) {
        const n = m[4] ? Math.trunc(ev(m[4], i)) : 1;
        const s = findLabel(m[2], i, kw === 'REPEATB' ? '' : 'B');
        if (s < 0) { warn(origOf(i), `Návěští ${m[2]} nenalezeno.`); continue; }
        let e;
        if (kw === 'REPEATB') e = s + 1;
        else if (m[3]) { const t = findLabel(m[3], s, 'F'); e = t >= 0 ? t + 1 : i; }
        else { e = i; for (let k = s + 1; k < i; k++) if (src.info[k].label === 'ENDLABEL') { e = k + 1; break; } }
        for (let k = 0; k < n && !halted; k++) run(src, s, e, frame, fixed, depth, isMain);
        continue;
      }
      if (kw === 'DEF') {
        const d = /^DEF\s+(?:REAL|INT|BOOL|CHAR|STRING\[\d+\]|AXIS|FRAME)\s+(.+)$/.exec(c0);
        if (d) for (const part of splitTop(d[1])) {
          const a = /^([A-Z_][A-Z0-9_]*)(?:\[[^\]]*\])?\s*(?:=\s*(.+))?$/.exec(part);
          if (a) frame.vars.set(a[1], a[2] != null ? ev(a[2], i) : 0);
        }
        continue;
      }
      if (/(?:^|\s)(M17|RET)(?:\s|$)/.test(c0)) {
        const rest = c0.replace(/(?:^|\s)(M17|RET)(?=\s|$)/, ' ').trim();
        if (rest) emit(subst(rest, i), i);
        return 'ret';
      }
      if (/(?:^|\s)M0?(30|2)(?:\s|$)/.test(c0)) {
        emit(raw, i);
        if (isMain && fixed == null && src === main) { halted = true; endAt = i; }
        else if (isMain) halted = true;
        return 'ret';
      }

      // ── přiřazení a volání podprogramu ──
      const c = doAssignments(c0, i);
      if (!c) continue;
      if ((m = /^(CYCLE9[357])\s*\((.*)\)\s*$/.exec(c))) {
        // Soustružnické cykly: tu se dosadí argumenty (a u CYCLE95 najde obrys), dráhu počítá sinumerikCycles.js
        const args = splitTop(m[2]);
        const num = (a) => (a === '' || a == null ? NaN : evalSin(a, lookup));
        let cap = null;
        if (m[1] === 'CYCLE95') {
          cap = captureContour((args[0] || '').replace(/^"|"$/g, '').trim(), i);
          if (!cap) { emit(raw, i); continue; }    // parser ho ohlásí jako nesimulovaný
        }
        cycles.push({ name: m[1], args: (m[1] === 'CYCLE95' ? args.slice(1) : args).map(num), contour: cap ?? [] });
        emit(`;@CYC ${cycles.length - 1}`, i);
        continue;
      }
      if ((m = /^P?CALL\s+"?([A-Z_][A-Z0-9_]*)"?\s*$/.exec(c))) {
        if (!callSub(m[1], [], 1, i)) warn(origOf(i), `Podprogram ${m[1]} nenalezen – v simulaci chybí.`);
        continue;
      }
      if ((m = /^(L\d+)(?:\s+P\s*=?\s*(\S+))?\s*$/.exec(c))) {
        const cnt = m[2] != null ? ev(m[2], i) : null;
        if (!callSub(m[1], [], cnt, i)) {
          if (!QUIET_SUBS.test(m[1])) warn(origOf(i), `Podprogram ${m[1]} nenalezen – v simulaci chybí (načti ho v CAM Editoru nebo přidej za program).`);
          emit(raw, i);
        }
        continue;
      }
      if ((m = /^([A-Z_][A-Z0-9_]*)\s*\((.*)\)\s*(?:P\s*=?\s*(\S+))?$/.exec(c)) && !QUIET_SUBS.test(m[1]) && findSub(m[1], src)) {
        const args = splitTop(m[2]).map((a) => (a === '' ? NaN : evalSin(a, lookup)));
        callSub(m[1], args, m[3] != null ? ev(m[3], i) : null, i);
        continue;
      }
      if ((m = /^([A-Z_][A-Z0-9_]*)(?:\s+P\s*=?\s*(\S+))?$/.exec(c)) && /[A-Z_]{2}/.test(m[1]) && !QUIET_SUBS.test(m[1]) && findSub(m[1], src)) {
        callSub(m[1], [], m[2] != null ? ev(m[2], i) : null, i);
        continue;
      }

      // ── obyčejný řádek: výrazy na čísla ──
      const sc = subst(c, i);
      emit(sc === c0 ? raw : sc, i);
    }
    return 'end';
  }

  run(main, mainSec.start, mainSec.end, { vars: new Map(), forOn: new Set() }, null, 0, true);
  // Za M30 jen komentáře a prázdné řádky (kód za koncem řízení nečte) — beze změny.
  if (endAt >= 0) for (let k = endAt + 1; k < mainSec.end; k++) if (!main.info[k].code) { out.push(main.lines[k]); map.push(k); }

  const changed = out.length !== main.lines.length || out.some((t, k) => t !== main.lines[k] || map[k] !== k);
  return changed || warnings.length || cycles.length ? { lines: out, map, warnings, cycles } : null;
}

/**
 * Výchozí zdroj podprogramů: soubory načtené v CAM Editoru (localStorage).
 * Jméno bez přípony, velikost písmen nerozhoduje (L10 = L10.SPF).
 * @returns {(name: string) => string | null}
 */
export function camEditorSubResolver() {
  let progs = null;
  try {
    if (typeof localStorage !== 'undefined') {
      const d = JSON.parse(localStorage.getItem('skica-cam-editor-data') || 'null');
      if (d && d.programs && typeof d.programs === 'object') progs = d.programs;
    }
  } catch { /* poškozené úložiště = bez podprogramů */ }
  // Číslo programu Fanuc: O1234 = O01234 = 1234 (soubor O01234.NC, 1234.TXT…).
  const norm = (s) => { const m = /^O?0*(\d+)$/.exec(s); return m ? 'O' + (+m[1]) : s; };
  return (name) => {
    if (!progs) return null;
    const want = norm(name);
    for (const [file, text] of Object.entries(progs)) {
      if (typeof text !== 'string') continue;
      if (norm(file.toUpperCase().replace(/\.[A-Z0-9]+$/, '')) === want) return text;
    }
    return null;
  };
}
