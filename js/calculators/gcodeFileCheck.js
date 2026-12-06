// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Kontrola souboru otevíraného v editoru G-kódu       ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Editory otevřou soubor s libovolnou příponou (Fanuc .nc / bez přípony, Heidenhain .h).
// Omylem vybraný binární soubor (obrázek, .zip, .exe) by editor zaplnil nesmysly:
// pozná se podle znaku NUL, řídicích znaků nebo náhradních znaků z nevalidního UTF-8
// (pár náhradních znaků = české komentáře v cp1250, to projde).
export function binaryFileError(name, text) {
  const s = String(text).slice(0, 8000);
  if (!s) return null;
  let ctl = 0, bad = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0) return `Soubor ${name} není textový program (binární data) – neotevřen.`;
    if (c < 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13) ctl++;
    else if (c === 0xFFFD) bad++;
  }
  return ctl > s.length * 0.01 || bad > s.length * 0.1 ? `Soubor ${name} není textový program (binární data) – neotevřen.` : null;
}

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' };
const unescapeHtml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1));
  return ENT[e.toLowerCase()] ?? m;
});

/**
 * Programy z HTML přehledu (výpis ze stroje / zálohovacího programu): nadpis se jménem
 * souboru a pod ním `<pre>` s textem programu – `<h3>MPF_1.MPF</h3><pre>…</pre>`.
 * @returns {Record<string, string> | null}  null = není to takový přehled
 */
export function programsFromHtmlReport(text) {
  if (!/<pre[\s>]/i.test(text) || !/<\/h\d>/i.test(text)) return null;
  /** @type {Record<string, string>} */
  const out = {};
  for (const m of text.matchAll(/<h\d[^>]*>((?:(?!<\/?h\d)[\s\S])*?)<\/h\d>\s*<pre[^>]*>([\s\S]*?)<\/pre>/gi)) {
    const name = unescapeHtml(m[1].replace(/<[^>]*>/g, '')).trim().replace(/\s+/g, '_');
    const code = unescapeHtml(m[2].replace(/<[^>]*>/g, '')).replace(/^\s*\n/, '').trimEnd();
    if (name && code) out[name] = code;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Obsah souboru otevřeného v editoru → programy. Zná balíček SKICA (oddíly
 * `HLAVNÍ PROGRAM: …` / `PODPROGRAM: …` mezi řádky `=====`), HTML přehled programů
 * a obyčejný program (jméno = jméno souboru).
 * @param {string} name @param {string} text
 * @returns {{ error: string } | { error?: undefined, programs: Record<string, string>, first: string }}
 */
export function programsFromFile(name, text) {
  const bin = binaryFileError(name, text);
  if (bin) return { error: bin };
  const html = programsFromHtmlReport(text);
  // Hlavní program napřed, i když je v přehledu až za podprogramy
  if (html) { const k = Object.keys(html); return { programs: html, first: k.find((n) => /\.MPF$/i.test(n)) ?? k[0] }; }
  /** @type {Record<string, string>} */
  const programs = {};
  let cName = '', cCode = '';
  for (const sec of text.split(/^={5,}\r?$/m)) {
    const t = sec.trim();
    if (!t) continue;
    const hm = t.match(/(?:HLAVNÍ PROGRAM|PODPROGRAM)[^:]*:\s*(\S+)/i);
    if (hm) {
      if (cName && cCode) programs[cName] = cCode.trim();
      cName = hm[1].trim(); cCode = '';
    } else cCode += t + '\n';
  }
  if (cName && cCode) programs[cName] = cCode.trim();
  if (!Object.keys(programs).length) {
    if (!text.trim()) return { error: `Soubor ${name} je prázdný.` };
    programs[name || 'IMPORT.MPF'] = text;
  }
  return { programs, first: Object.keys(programs)[0] };
}
