// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Interpret programu Fanuc (makro B) pro simulaci     ║
// ║  #proměnné, IF/GOTO/THEN, WHILE…DO/END, M98, G65, M99        ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Dvojče sinumerikInterp.js pro Fanuc: program se „projede" jako řízení a
// vrátí se ROZBALENÝ lineární program (čísla místo #proměnných) s mapou na
// řádky původního textu.
//
// Podprogramy: `M98 P1234` (1×), `M98 P1234 L3` / `K3` (3×), starý zápis
// `M98 P31234` (3× O1234), `M98 <JMENO>`; makro `G65 P9010 A1 B2 L2`
// s argumenty do lokálních proměnných (A=#1, B=#2, …, Z=#26). Návrat `M99`,
// `M99 P50` = návrat na blok N50 volajícího. Hledá se 1) ve stejném textu
// (sekce `O1234` / `<JMENO>`), 2) přes `resolveSub('O1234')` — soubory CAM
// Editoru (O1234, O01234.NC, 1234.TXT…).
//
// Program bez maker a podprogramů se nemění (vrací null).

import { evalFanuc } from './fanucExpr.js';

const MAX_STEPS = 200000;
const MAX_OUT = 200000;
const MAX_DEPTH = 10;       // Fanuc: 10 úrovní (podprogramy + makra)
const HEADER = /^\s*(?:O(\d+)|<([^>]+)>)/i;
/** Argumenty G65 → lokální proměnné (adresy G, L, N, O, P nejsou argumenty). */
const ARG = { A: 1, B: 2, C: 3, I: 4, J: 5, K: 6, D: 7, E: 8, F: 9, H: 11, M: 13, Q: 17, R: 18, S: 19, T: 20, U: 21, V: 22, W: 23, X: 24, Y: 25, Z: 26 };

const progName = (n) => 'O' + parseInt(n, 10);

/** Kód řádku: bez komentářů ( ), velkými, bez čísla bloku a mazání bloku `/`. */
function lineInfo(raw) {
  let s = raw.replace(/\([^)]*\)?/g, ' ').trim().toUpperCase();
  let block = null, m;
  if (s.startsWith('/')) s = s.slice(1).trim();
  if ((m = /^N(\d+)\s*/.exec(s))) { block = parseInt(m[1], 10); s = s.slice(m[0].length); }
  if (s.startsWith('%') || HEADER.test(s)) s = '';
  return { code: s, cs: s.replace(/\s+/g, ''), block };
}

/** Obsah hranaté závorky od `s[i] === '['` → [vnitřek, index za `]`]. */
function bracketAt(s, i) {
  let d = 0;
  for (let k = i; k < s.length; k++) {
    if (s[k] === '[') d++;
    else if (s[k] === ']' && --d === 0) return [s.slice(i + 1, k), k + 1];
  }
  return [s.slice(i + 1), s.length];
}

/** Hodnota adresy od pozice i: `-#12`, `#[…]`, `[…]` nebo číslo → [text, konec]. */
function valueAt(s, i) {
  let k = i;
  if (s[k] === '-' || s[k] === '+') k++;
  if (s[k] === '[') return [s.slice(i, bracketAt(s, k)[1]), bracketAt(s, k)[1]];
  if (s[k] === '#') {
    k++;
    if (s[k] === '[') { const e = bracketAt(s, k)[1]; return [s.slice(i, e), e]; }
    while (k < s.length && /\d/.test(s[k])) k++;
    return [s.slice(i, k), k];
  }
  while (k < s.length && /[\d.]/.test(s[k])) k++;
  return [s.slice(i, k), k];
}

function prepare(lines) {
  const info = lines.map(lineInfo);
  const sections = [{ name: '', start: 0, end: lines.length, hasCode: false, header: -1 }];
  lines.forEach((raw, i) => {
    const h = HEADER.exec(raw.replace(/^\s*N\d+\s*/i, ''));
    if (h && !/^\s*O\d+\s*=/.test(raw)) {
      sections[sections.length - 1].end = i;
      sections.push({ name: h[1] != null ? progName(h[1]) : h[2].trim().toUpperCase(), start: i + 1, end: lines.length, hasCode: false, header: i });
    } else if (info[i].code) sections[sections.length - 1].hasCode = true;
  });
  // WHILE […] DOm ↔ ENDm
  const endOf = new Map(), openOf = new Map(), stack = [];
  info.forEach(({ cs }, i) => {
    let m;
    if ((m = /^(?:WHILE\[.*\])?DO(\d+)$/.exec(cs))) stack.push({ id: m[1], i });
    else if ((m = /^END(\d+)$/.exec(cs))) {
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].id === m[1]) { endOf.set(stack[k].i, i); openOf.set(i, stack[k].i); stack.splice(k); break; }
      }
    }
  });
  return { lines, info, sections, endOf, openOf };
}

const fmt = (v) => String(Number(v.toFixed(5)) + 0);

/**
 * Projede program jako řízení Fanuc (makro B).
 * @param {string} code
 * @param {{ resolveSub?: (name: string) => string | null }} [opts]
 * @returns {{ lines: string[], map: number[], warnings: { line: number, msg: string }[] } | null}
 */
export function expandFanuc(code, opts = {}) {
  const main = prepare(code.split('\n'));
  const mainSec = main.sections.find((s) => s.hasCode) || main.sections[0];
  // Hlavní program běží od začátku textu, je-li první (`%`, `O0001` projdou beze změny).
  const mainFrom = main.sections.indexOf(mainSec) <= 1 && !main.sections[0].hasCode ? 0 : mainSec.start;
  const out = [], map = [], warnings = [];
  const common = new Map(), warnedVar = new Set(), extCache = new Map();
  let steps = 0, halted = false, endAt = -1;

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
        found = { src: s, sec: s.sections.find((x) => x.name === name) || s.sections.find((x) => x.hasCode) || s.sections[0] };
      }
      extCache.set(name, found);
    }
    return extCache.get(name);
  }

  /** @returns {{ ret: true, p?: number } | undefined} */
  function run(src, from, to, locals, fixed, depth, isMain) {
    const origOf = (i) => (fixed ?? i);
    const getVar = (n) => {
      if (n >= 1 && n <= 33) return locals.get(n) ?? null;
      if (common.has(n)) return common.get(n);
      if (!warnedVar.has(n)) {
        warnedVar.add(n);
        warn(-1, n >= 1000 ? `Systémová proměnná #${n} – simulace ji nezná, počítám prázdnou.`
          : `#${n} není v programu přiřazena – počítám prázdnou (na stroji může mít hodnotu).`);
      }
      return null;
    };
    const ev = (expr, i) => {
      const v = evalFanuc(expr, getVar);
      if (Number.isNaN(v)) warn(origOf(i), `Výraz „${expr}“ nelze vyhodnotit.`);
      return v;
    };
    const setVar = (n, v, i) => {
      if (Number.isNaN(v)) return;
      if (n === 3000) { warn(origOf(i), `Alarm makra #3000=${v ?? ''} – simulace zastavena.`); halted = true; return; }
      if (n >= 1 && n <= 33) { if (v == null) locals.delete(n); else locals.set(n, v); }
      else if (n >= 100 && n < 1000) { if (v == null) common.delete(n); else common.set(n, v); }
      // #1000+ (systémové: zprávy #3006, výstupy…) se v simulaci nepíšou.
    };
    const emit = (text, i) => {
      if (out.length >= MAX_OUT) { halted = true; warn(origOf(i), 'Rozbalený program je příliš dlouhý – simulace zkrácena.'); return; }
      out.push(text); map.push(origOf(i));
    };
    const findBlock = (n, i) => {
      for (let k = i + 1; k < to; k++) if (src.info[k].block === n) return k;
      for (let k = from; k <= i; k++) if (src.info[k].block === n) return k;
      return -1;
    };
    /** Adresy s proměnnou / výrazem → čísla (X#24 → X40, Z[#26-1] → Z-6). */
    const subst = (c, i) => {
      let res = '', k = 0, changed = false;
      while (k < c.length) {
        const ch = c[k];
        if (/[A-Z]/.test(ch) && !/[A-Z]/.test(c[k - 1] || '')) {
          let j = k + 1;
          while (c[j] === ' ') j++;
          const sign = c[j] === '-' || c[j] === '+';
          const at = sign ? j + 1 : j;
          if (c[at] === '#' || c[at] === '[') {
            const [txt, e] = valueAt(c, j);
            const v = ev(txt, i);
            if (Number.isFinite(v)) { res += ch + fmt(v); k = e; changed = true; continue; }
            // Prázdná proměnná: Fanuc adresu vynechá (G90 X#1 = G90), NE X0.
            if (v === null) { k = e; changed = true; continue; }
          }
        }
        res += ch; k++;
      }
      return changed ? res : null;
    };
    /** `#n=výraz` nebo `#[výraz]=výraz` (i za THEN). */
    const assign = (s, i) => {
      let target, rest;
      if (s[1] === '[') { const [inner, e] = bracketAt(s, 1); target = ev(inner, i); rest = s.slice(e); }
      else { const m = /^#(\d+)/.exec(s); if (!m) return false; target = +m[1]; rest = s.slice(m[0].length); }
      if (!rest.startsWith('=')) return false;
      if (Number.isFinite(target)) setVar(Math.round(target), ev(rest.slice(1), i), i);
      return true;
    };
    const callSub = (name, count, newLocals, i) => {
      const target = findSub(name, src);
      if (!target) { warn(origOf(i), `Podprogram ${name} nenalezen – v simulaci chybí (načti ho v CAM Editoru nebo přidej za program).`); return -1; }
      if (depth >= MAX_DEPTH) { warn(origOf(i), `Podprogram ${name}: překročeno vnoření ${MAX_DEPTH} úrovní.`); return -1; }
      const nf = fixed ?? (target.src === main ? null : i);
      for (let k = 0; k < count && !halted; k++) {
        const r = run(target.src, target.sec.start, target.sec.end, newLocals ? new Map(newLocals) : locals, nf, depth + 1, false);
        if (r && r.p != null) { const t = findBlock(r.p, i); if (t >= 0) return t; warn(origOf(i), `M99 P${r.p}: blok N${r.p} nenalezen.`); }
      }
      return -1;
    };

    let pc = from;
    while (pc < to && !halted) {
      if (++steps > MAX_STEPS) { halted = true; warn(origOf(pc), 'Program se zřejmě zacyklil – simulace zastavena.'); break; }
      const i = pc;
      const raw = src.lines[i];
      const { code: c, cs } = src.info[i];
      pc = i + 1;
      if (!cs) { emit(raw, i); continue; }
      let m;

      if (cs[0] === '#') { if (!assign(cs, i)) emit(raw, i); continue; }
      if (cs.startsWith('IF[')) {
        const [cond, e] = bracketAt(cs, 2);
        const rest = cs.slice(e);
        const ok = ev(cond, i);
        if ((m = /^GOTO(.+)$/.exec(rest))) {
          if (ok) { const n = ev(m[1], i); const t = Number.isFinite(n) ? findBlock(Math.round(n), i) : -1; if (t >= 0) pc = t; else { warn(origOf(i), `GOTO ${m[1]}: blok nenalezen.`); break; } }
        } else if ((m = /^THEN(.+)$/.exec(rest))) {
          if (ok && !assign(m[1], i)) warn(origOf(i), `IF … THEN ${m[1]}: simulace umí jen přiřazení.`);
        }
        continue;
      }
      if ((m = /^GOTO(.+)$/.exec(cs))) {
        const n = ev(m[1], i); const t = Number.isFinite(n) ? findBlock(Math.round(n), i) : -1;
        if (t >= 0) { pc = t; continue; }
        warn(origOf(i), `GOTO ${m[1]}: blok nenalezen.`); break;
      }
      if (cs.startsWith('WHILE[')) {
        const [cond] = bracketAt(cs, 5);
        if (!ev(cond, i)) { const e = src.endOf.get(i); if (e != null) pc = e + 1; }
        continue;
      }
      if (/^DO\d+$/.test(cs)) continue;
      if (/^END\d+$/.test(cs)) { const o = src.openOf.get(i); if (o != null) pc = o; continue; }
      if (/^G6[67]/.test(cs)) { warn(origOf(i), 'Modální makro G66/G67 simulace neumí.'); continue; }

      // Volání podprogramu / makra (pohyb na stejném řádku jede napřed).
      // `cs` je bez mezer: před M98 smí být číslice (G0X10M98P1000).
      if ((m = /(M98|G65)(?!\d)/.exec(cs.replace(/<[^>]*>/g, '')))) {
        const isMacro = m[1] === 'G65';
        const pm = /P(<[^>]+>|\d+|#\d+|\[[^\]]*\])/.exec(cs) || /<([^>]+)>/.exec(cs);
        // Počet opakování: G65 jen L (K je argument #6), M98 L nebo K; jméno <…> se neprohledává
        const lm = (isMacro ? /L(\d+)/ : /[LK](\d+)/).exec(cs.replace(/<[^>]*>/g, ''));
        let name = null, count = lm ? parseInt(lm[1], 10) : 1;
        if (pm) {
          const p = pm[1];
          if (p.startsWith('<') || !/^[\d#[]/.test(p)) name = p.replace(/[<>]/g, '');
          else if (/^\d+$/.test(p)) {
            if (!isMacro && !lm && p.length > 4) { count = parseInt(p.slice(0, -4), 10) || 1; name = progName(p.slice(-4)); }
            else name = progName(p);
          } else { const v = ev(p, i); if (Number.isFinite(v)) name = progName(String(Math.round(v))); }
        }
        let newLocals = null;
        if (isMacro) {
          newLocals = new Map();
          const argSrc = cs.replace(/^.*?G65/, '').replace(/<[^>]*>/g, '');   // jméno <A1> není argument A
          for (let k = 0; k < argSrc.length;) {
            const L = argSrc[k];
            if (/[A-Z]/.test(L)) {
              const [txt, e] = valueAt(argSrc, k + 1);
              if (ARG[L] && txt) { const v = ev(txt, i); if (Number.isFinite(v)) newLocals.set(ARG[L], v); }
              k = Math.max(e, k + 1);
            } else k++;
          }
        } else {
          const motion = cs.replace(/M98|P(<[^>]+>|\d+|#\d+|\[[^\]]*\])|[LK]\d+/g, '');
          if (/[XZUW]/.test(motion)) emit(subst(motion, i) ?? motion, i);
        }
        if (!name) { warn(origOf(i), 'Volání podprogramu bez čísla programu P.'); continue; }
        const t = callSub(name, count, newLocals, i);
        if (t >= 0) pc = t;
        continue;
      }
      if (/M99(?!\d)/.test(cs.replace(/<[^>]*>/g, ''))) {
        const rest = cs.replace(/M99(P\d+)?/, '');
        if (/[XZUW]/.test(rest)) emit(subst(rest, i) ?? rest, i);
        if (isMain) { halted = true; return undefined; }   // M99 v hlavním = opakování programu → konec simulace
        const p = /M99P(\d+)/.exec(cs);
        return { ret: true, p: p ? parseInt(p[1], 10) : undefined };
      }
      if (/M(30|0?2)(?!\d)/.test(cs.replace(/<[^>]*>/g, ''))) {
        emit(raw, i);
        halted = true;
        if (isMain && fixed == null && src === main) endAt = i;
        return undefined;
      }
      const sc = subst(c, i);
      emit(sc ?? raw, i);
    }
    return undefined;
  }

  run(main, mainFrom, mainSec.end, new Map(), null, 0, true);
  // Za M30 jen komentáře a `%` (kód za koncem řízení nečte) — beze změny.
  if (endAt >= 0) for (let k = endAt + 1; k < mainSec.end; k++) if (!main.info[k].cs) { out.push(main.lines[k]); map.push(k); }

  const changed = out.length !== main.lines.length || out.some((t, k) => t !== main.lines[k] || map[k] !== k);
  return changed || warnings.length ? { lines: out, map, warnings } : null;
}
