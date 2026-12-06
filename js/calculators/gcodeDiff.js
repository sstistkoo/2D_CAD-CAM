// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Porovnání dvou verzí NC programu (rozdíl řádků)     ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Program ručně upravený na stroji proti originálu: které bloky se změnily.
// Řádky se porovnávají normalizované (bez mezer, velkými, X10.0 = X10.; volitelně
// bez čísel bloků N a bez komentářů), prázdné řádky se nepočítají. Rozdíl počítá
// Myersův algoritmus (nejkratší posloupnost úprav). Okno: gcodeDiffView.js.

/**
 * Řádek pro porovnání.
 * @param {string} line
 * @param {{ ignoreN?: boolean, ignoreComments?: boolean }} [o]
 */
export function normalizeLine(line, o = {}) {
  let s = String(line);
  if (o.ignoreComments) s = s.replace(/\([^)]*\)?/g, ' ').replace(/;.*$/, '');
  s = s.replace(/\s+/g, '').toUpperCase();
  if (o.ignoreN) s = s.replace(/^(\/?)N\d+/, '$1');
  // Desetinná čísla: 10.0 / 10. → 10, 0.50 → 0.5, .5 → 0.5 (celá čísla beze změny – T0101)
  s = s.replace(/(^|[^\d.])\.(\d)/g, (m, a, d) => `${a}0.${d}`).replace(/(\d+)\.(\d*?)0*(?![\d])/g, (m, a, b) => (b ? `${a}.${b}` : a));
  return s;
}

/** Nejkratší skript úprav (Myers) mezi poli a, b; null = příliš odlišné (víc než `limit` úprav). */
function myers(a, b, limit) {
  const n = a.length, m = b.length, max = n + m, off = max + 1;
  const v = new Int32Array(2 * max + 3);
  /** @type {Int32Array[]} */
  const trace = [];
  let done = false;
  for (let d = 0; d <= max && !done; d++) {
    if (d > limit) return null;
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { done = true; break; }
    }
  }
  /** @type {{ t: '=' | '-' | '+', a?: number, b?: number }[]} */
  const ops = [];
  let x = n, y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const V = trace[d], get = (k) => V[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1;
    const prevX = get(prevK), prevY = prevX - prevK;
    while (x > prevX && y > prevY) { ops.push({ t: '=', a: x - 1, b: y - 1 }); x--; y--; }
    if (d > 0) { if (x === prevX) ops.push({ t: '+', b: y - 1 }); else ops.push({ t: '-', a: x - 1 }); }
    x = prevX; y = prevY;
  }
  return ops.reverse();
}

/**
 * Rozdíl dvou programů po řádcích.
 * @param {string} textA  aktuální program
 * @param {string} textB  porovnávaný program
 * @param {{ ignoreN?: boolean, ignoreComments?: boolean }} [o]
 * @returns {{ ops: { t: '=' | '-' | '+', a?: number, b?: number }[], removed: number, added: number }}
 *   a / b = index řádku v původním textu A / B (od 0)
 */
export function diffPrograms(textA, textB, o = {}) {
  const pick = (t) => {
    const rows = [];
    String(t).split('\n').forEach((l, i) => { const s = normalizeLine(l, o); if (s) rows.push({ s, i }); });
    return rows;
  };
  const A = pick(textA), B = pick(textB);
  let p = 0;
  while (p < A.length && p < B.length && A[p].s === B[p].s) p++;
  let q = 0;
  while (q < A.length - p && q < B.length - p && A[A.length - 1 - q].s === B[B.length - 1 - q].s) q++;
  const midA = A.slice(p, A.length - q), midB = B.slice(p, B.length - q);
  const mid = myers(midA.map((r) => r.s), midB.map((r) => r.s), 2000)
    ?? [...midA.map((_, k) => ({ t: /** @type {'-'} */ ('-'), a: k })), ...midB.map((_, k) => ({ t: /** @type {'+'} */ ('+'), b: k }))];
  const ops = [];
  for (let k = 0; k < p; k++) ops.push({ t: '=', a: A[k].i, b: B[k].i });
  for (const op of mid) ops.push({ t: op.t, a: op.a != null ? midA[op.a].i : undefined, b: op.b != null ? midB[op.b].i : undefined });
  for (let k = q; k > 0; k--) ops.push({ t: '=', a: A[A.length - k].i, b: B[B.length - k].i });
  return { ops: /** @type {any} */ (ops), removed: ops.filter((r) => r.t === '-').length, added: ops.filter((r) => r.t === '+').length };
}

/**
 * Úseky rozdílu s `context` shodnými řádky kolem změn; mezi úseky `{ t: 'gap', n }`
 * (počet vynechaných shodných řádků).
 * @param {{ t: string, a?: number, b?: number }[]} ops
 */
export function diffHunks(ops, context = 2) {
  const keep = ops.map(() => false);
  ops.forEach((r, k) => {
    if (r.t === '=') return;
    for (let j = Math.max(0, k - context); j <= Math.min(ops.length - 1, k + context); j++) keep[j] = true;
  });
  const out = [];
  let skipped = 0;
  ops.forEach((r, k) => {
    if (keep[k]) { if (skipped) out.push({ t: 'gap', n: skipped }); skipped = 0; out.push(r); } else skipped++;
  });
  if (skipped && out.length) out.push({ t: 'gap', n: skipped });
  return out;
}
