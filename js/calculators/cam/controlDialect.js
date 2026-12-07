// ╔════════════════════════════════════════╗
// ║  DIALEKT ŘÍDICÍHO SYSTÉMU (hlavička, závěr, převod)   ║
// ╚════════════════════════════════════════╝
// Vyňato z `cam/gcodeEmit.js` (rozdělení podle OPERACÍ, plán §3.A).
// Sinumerik / Fanuc / Heidenhain — JEDINÉ místo, kde se dialekty liší.
// Importuje jen `toolCall.js` a `fanucArcIK.js` (oba bez importů), proto z něj smí čerpat i moduly
// operací (`ops/thread.js`, `ops/partOff.js`) bez rizika cyklu.
//
// POZOR: `ctrlCmt` MUSÍ zůstat function declaration (ne const) — headless
// test harness ho zachytává přes hoisting (viz tests/helpers/camHeadless.mjs).

import { toolCallWord, convertToolCallLine, parseToolCall, toolNumberForName, toolNameForNumber } from './toolCall.js';
import { fanucArcIK, convertArcWords } from './fanucArcIK.js';   // bez importů – cyklus nehrozí

// ── Hlavička/závěr programu podle řídicího systému ────────────
// Sdíleno mezi generateAutoGCode() (čerstvé generování z kontury) a
// convertGCodeControlSystem() (rychlý převod existujícího — i ručně
// upraveného — kódu při přepnutí řídicího systému v panelu Parametry).
// Jediné místo, kde se hlavičky/závěry jednotlivých systémů definují.
// Function declaration (ne const) — musí být hoistnutá i přes early-return
// capture v headless test harnessu (tests/helpers/camHeadless.mjs), který
// vrací hned po zachycení referencí, ještě před vykonáním const inicializací.
// Fanuc: závorky uvnitř textu se zahodí — první `)` komentář ukončí a zbytek
// by řízení četlo jako kód (např. „HRUBOVANI (CELNI)" → alarm).
export function ctrlCmt(ctrl) {
  return (text) => ctrl === 'fanuc' ? `( ${fanucAscii(String(text).replace(/[()]/g, ''))} )` : `; ${text}`;
}

// FANUC: JEN ASCII (audit 21. 11. 2026). Mnoho Fanuců při načtení přes kartu
// nebo RS232 hlásí neplatný znak, nebo text komolí — „( Metrický vstup )".
// Diakritika se zbaví háčků/čárek, pár běžných znaků se přepíše, zbytek pryč.
// Kód (adresy, čísla) je ASCII vždy, takže se může převést celý řádek.
const FANUC_CHAR_MAP = { '–': '-', '—': '-', '×': 'x', '°': ' st', '²': '2', '³': '3', '⌀': 'D', 'Ø': 'D', 'ø': 'D',
  '≈': '~', '…': '...', '→': '->', '←': '<-', '±': '+-', '·': '.', '„': '"', '“': '"', '”': '"', '‚': "'", '‘': "'", '’': "'", 'µ': 'u' };
export function fanucAscii(line) {
  if (typeof line !== 'string' || !/[^\x00-\x7F]/.test(line)) return line;
  return line.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x00-\x7F]/g, (ch) => FANUC_CHAR_MAP[ch] ?? '');
}

// FANUC: DESETINNÁ TEČKA U SOUŘADNIC (audit 21. 11. 2026).
// Fanuc bez parametru 3401#0 (DPI) čte číslo bez tečky v nejmenším přírůstku
// (0,001 mm): `G0 X500 Z500` = X0,5 Z0,5 mm → rychloposuvem do dílu.
// Proto každé nenulové celé číslo u X/Z/U/W/I/K/R dostane tečku (`X500.`).
// Nula je nula i bez tečky (`G28 U0 W0` zůstává). Komentáře v závorkách se
// nemění; S/T/P/M/N/G/F se nedotýká (P u G04 jsou ms, S otáčky, celá čísla).
// Idempotentní — lze volat opakovaně (generování, převod, slučování).
const FANUC_INT_AXIS = /(?<![A-Z_#])([XZUWIKR])(-?)(\d+)(?![\d.])/gi;
export function fanucDecimalPoints(line) {
  if (typeof line !== 'string' || !/[XZUWIKR]-?\d/i.test(line)) return line;
  const fix = (code) => code.replace(FANUC_INT_AXIS, (m, a, s, d) => (/^0+$/.test(d) ? m : `${a}${s}${d}.`));
  let inCmt = false;   // za `;` je komentář až do konce řádku
  return line.split(/(\([^)]*\)?)/).map((part) => {
    if (inCmt || part.startsWith('(')) return part;
    const i = part.indexOf(';');
    if (i < 0) return fix(part);
    inCmt = true;
    return fix(part.slice(0, i)) + part.slice(i);
  }).join('');
}

/** Řádek pro Fanuc: jen ASCII a souřadnice s desetinnou tečkou. */
export function fanucLine(line) { return fanucDecimalPoints(fanucAscii(line)); }

/**
 * Výstup generátoru (řádky `{text}` nebo řetězce) pro Fanuc (fanucLine,
 * oblouky přes 180° na I/K — fanucArcIK.js); ostatní beze změny.
 * @param {boolean} [unflip] G2/G3 v textu prohozené (S.flipX !== S.flipZ)
 */
export function fanucizeLines(prms, out, unflip = false) {
  if (!prms || prms.controlSystem !== 'fanuc' || !Array.isArray(out)) return out;
  out = fanucArcIK(out, { dia: prms.mode === 'DIAMON', unflip });
  return out.map((l) => (typeof l === 'string' ? fanucLine(l)
    : l && typeof l.text === 'string' ? { ...l, text: fanucLine(l.text) } : l));
}

// FANUC: RÁMEC SOUBORU `%` … `%` A ČÍSLO PROGRAMU `O…` (audit 21. 11. 2026).
// Do paměti řízení (karta, RS232, USB) Fanuc program bez `%` na začátku/konci
// a bez `O`-čísla často nenačte. Přidává se až při VÝSTUPU (schránka,
// soubor — camSimulator.js), ne do textu v editoru: slučování částí,
// převod systému i simulace pracují s tělem programu. Idempotentní.
export function fanucProgramFrame(code, ctrl, num = 1) {
  if (ctrl !== 'fanuc' || typeof code !== 'string' || !code.trim()) return code;
  const lines = code.replace(/\r\n/g, '\n').replace(/\s+$/, '').split('\n');
  const first = lines.findIndex((l) => l.trim());
  if (lines[first].trim() !== '%') lines.splice(first, 0, '%');
  const iPct = lines.findIndex((l) => l.trim() === '%');
  const next = lines.slice(iPct + 1).find((l) => l.trim());
  if (!/^\s*O\d+/i.test(next || '')) lines.splice(iPct + 1, 0, `O${String(Math.max(1, Math.min(9999, num | 0))).padStart(4, '0')} ( SKICA )`);
  if (lines[lines.length - 1].trim() !== '%') lines.push('%');
  return lines.join('\n');
}

// PRŮMĚR × POLOMĚR U SYSTÉMŮ BEZ DIAMON/DIAMOF.
// Souřadnice X se podle `prms.mode` emitují buď jako průměr (DIAMON), nebo
// jako poloměr (DIAMOF) — viz `xDia` v gcodeEmit.js. Sinumerik to v hlavičce
// vysloví slovem DIAMON/DIAMOF, jenže Fanuc ani Heidenhain ISO na to žádný
// G-kód nemají: rozhoduje strojní parametr (u Fanuca č. 1006 bit 3 pro osu X).
// Program tedy nemá jak si režim vynutit a při nesouladu by se všechny
// radiální rozměry lišily dvojnásobně. Zapíše se proto alespoň do hlavičky,
// v jakém zápisu je psaný — a když je to poloměr (nezvyklý případ, který na
// soustruhu nikdo nečeká), řekne se to důrazně.
//
// Bez závorek uvnitř textu: Fanuc komentář vymezuje právě jimi a vnořené
// zavření by ho ukončilo dřív, takže by zbytek věty spadl do kódu.
function diaModeNote(ctrl, prms) {
  if (prms.mode === 'DIAMON') return 'X = PRŮMĚR, diametrální zápis';
  const where = ctrl === 'fanuc' ? 'parametr 1006 bit 3' : 'strojní parametr';
  return `POZOR: X = POLOMĚR, řízení musí být v radiálním režimu, ${where}`;
}

// Limit otáček z „LIMS=…" v machineType (pole Max. otáčky) — stejné čtení jako
// machineLimitRpm ve feedRates.js; tady bez importu (viz hlavička souboru).
// Do 10. 11. 2026 měl Fanuc natvrdo G50 S2000 a uživatelský limit ignoroval.
function headerLimitRpm(prms) {
  const v = parseInt(String((prms && prms.machineType) || '').match(/LIMS\s*=\s*(\d+)/i)?.[1], 10);
  return Number.isFinite(v) && v > 0 ? v : 2000;
}

// Programovaný bod = STŘED RÁDIUSU destičky (dráhy jsou o R odsazené, bez
// G41/G42). Nástroj změřený na teoretickou špičku by vyrobil díl o R vedle
// (v X o 2R na průměru) — proto to hlavička musí říct.
const NOSE_CENTER_NOTE = 'Dráhy = STŘED rádiusu destičky, bez G41/G42 - korekce měřit ke středu, poloha břitu 9';

/**
 * @param {{name?:string, num?:number}} [tool] nástroj programu; Fanuc/Heidenhain
 *   volají číslem (slot zásobníku), Sinumerik jménem. Bez něj = prms.toolName / T1.
 */
/**
 * Pořadí os při výjezdu na bod výměny (uživatel 3. 12. 2026): KARUSEL nejdřív
 * Z (smykadlo nahoru z obrobku), pak X — jako cykly stroje `GO_HOME_Z1`,
 * `GO_HOME_X1`; SOUSTRUH nejdřív X (od obrobku), pak Z.
 * Karusel „po X“ (xzSwap.js) generuje v prohozeném světě jako soustruh
 * a osy v textu prohodí až na konci — tím vyjde Z, X sám.
 * @returns {['X','Z']|['Z','X']}
 */
export function retractAxes(prms) {
  return prms && prms.machineStructure === 'carousel' ? ['Z', 'X'] : ['X', 'Z'];
}

export function buildControlHeaderLines(ctrl, prms, flipX, flipZ, tool) {
  const cmt = ctrlCmt(ctrl);
  const lims = headerLimitRpm(prms);
  const tl = { name: (tool && tool.name) || (prms && prms.toolName), num: tool && tool.num };
  const tWord = toolCallWord(ctrl, tl, { l6: !!(prms && prms.toolChangeL6) });
  const tNum = tWord.match(/^T(\d+)/)?.[1] || '';
  const note = (text) => ` ${cmt(text)}`;
  const names = { sinumerik: 'SINUMERIK 840D', fanuc: 'FANUC', heidenhain: 'HEIDENHAIN ISO' };
  const lines = [];
  // Stroj v hlavičce (uživatel 3. 11. 2026): karusel má osy prohozené, program pro
  // soustruh by na něm jel jinam. Prohozený svět karuselu po X opraví emitSwapped.
  const machine = prms && prms.machineStructure === 'carousel' ? 'KARUSEL' : 'SOUSTRUH';
  lines.push(cmt(`Vygenerovaný kód ${names[ctrl] || names.sinumerik} - ${machine}`));
  lines.push(cmt(`Datum: ${new Date().toLocaleDateString()}`));
  if (flipX) lines.push(cmt('Obrábění zespodu (X+ dolů) – G2/G3 prohozeny'));
  if (flipZ) lines.push(cmt('Otočená osa Z (Z+ vlevo) – G2/G3 prohozeny'));
  lines.push(cmt(NOSE_CENTER_NOTE));
  // Uživatel 1. 12. 2026: pracuje jen na Sinumeriku, Heidenhain výstup nikdo
  // na stroji neověřil. Je to syntaxe DIN PLUS (CNC PILOT 640 / MANUALplus 620:
  // G26 S, G96 S); TNC 640 soustruží přes FUNCTION TURNDATA SPIN … SMAX.
  if (ctrl === 'heidenhain') lines.push(cmt('POZOR: syntaxe DIN PLUS (CNC PILOT / MANUALplus), na stroji neověřeno – pro TNC 640 neplatí'));

  if (ctrl === 'fanuc') {
    lines.push(`G21${note('Metrický vstup')}`, `G40${note('Zrušení kompenzace')}`);
    lines.push(`G99${note('Posuv mm/ot')}`, `G18${note('Rovina ZX')}`);
    lines.push(cmt(diaModeNote(ctrl, prms)));
    lines.push(`G28 U0 W0${note('Referenční bod')}`, `G50 S${lims}${note('Max otáčky')}`);
    lines.push(`G96 S${prms.speed} M3${note('Konst. řezná rychlost')}`);
    lines.push(`${tWord}${note(`Nástroj ${parseInt(tNum.slice(0, 2), 10)} / Korekce ${parseInt(tNum.slice(2), 10)}`)}`, `M8${note('Chlazení ZAP')}`);
  } else if (ctrl === 'heidenhain') {
    lines.push(`G18${note('Rovina ZX')}`, `G90${note('Absolutní')}`);
    lines.push(`G71${note('Metrický systém')}`, `G54${note('Nulový bod')}`);
    lines.push(cmt(diaModeNote(ctrl, prms)));
    // G26 S = omezení otáček v DIN PLUS (CNC PILOT 640 / MANUALplus 620), musí
    // platit před G96 — jinak u osy vřeteno vyletí na maximum stroje.
    lines.push(`G26 S${lims}${note('Max otáčky')}`);
    lines.push(`G96 S${prms.speed} M3${note('Řezná rychlost')}`);
    lines.push(`${tWord}${note(`Nástroj ${tNum}`)}`, 'M8');
  } else {
    lines.push(`G18${note('Rovina ZX')}`, `G90${note('Absolutní programování')}`);
    lines.push(`G54${note('Posunutí počátku')}`, `G95${note('Posuv na otáčku')}`);
    const [a1, a2] = retractAxes(prms);
    const safe = { X: prms.safeX, Z: prms.safeZ };
    lines.push(`G75 ${a1}${safe[a1]}${note('Najetí na pevný bod stroje')}`, `G75 ${a2}${safe[a2]}`);
    lines.push(`LIMS=${lims}${note('Limit otáček')}`);
    lines.push(`G96 S${prms.speed} ${prms.machineType}${note('Konst. řezná rychlost')}`);
    lines.push(`${prms.mode === 'DIAMON' ? 'DIAMON' : 'DIAMOF'}${note(prms.mode === 'DIAMON' ? 'Programování průměru' : 'Programování poloměru')}`);
    lines.push(`${tWord}${note('Výměna nástroje')}`);
    lines.push(`M3${note('Vřeteno CW')}`, `M8${note('Chlazení ZAP')}`);
  }
  return lines;
}

export function buildControlTailLines(ctrl) {
  const cmt = ctrlCmt(ctrl);
  if (ctrl === 'fanuc') return ['M9', 'M5', 'G28 U0 W0', `M30 ${cmt('Konec programu')}`];
  if (ctrl === 'heidenhain') return ['M9', 'M5', 'M30'];
  return ['M9', 'M5', `M30 ${cmt('Konec programu')}`];
}

export function controlArcFormatter(ctrl) {
  return ctrl === 'sinumerik'
    ? (r => `CR=${(parseFloat(r) || 0).toFixed(3)}`)
    : (r => `R${(parseFloat(r) || 0).toFixed(3)}`);
}

// Přečísluje N-bloky (stejná konvence jako "Přečíslovat N-bloky" v CAM
// Editoru) — řádkům bez N doplní, komentáře nechá beze změny. Jediná
// implementace: renumberLines (gcodeMerge.js) ji jen volá.
// Kontrola 30. 11. 2026: číslo programu Fanuc (O1000) a řádky Heidenhain
// Klartext (začínají číslem řádku „0 BEGIN PGM") N nedostanou a skoky na čísla
// bloků (Fanuc GOTO 7 / M99 P5, Sinumerik GOTOB N20) se přepíšou na nová čísla
// – dřív po přečíslování mířily na neexistující blok.
export function renumberGCodeLines(lines, start = 10, step = 10) {
  let n = start;
  const renamed = new Map();                       // staré číslo bloku → nové
  const out = lines.map(line => {
    const t = line.trim();
    if (!t || t.startsWith(';') || t.startsWith('(')) return line;
    const old = line.match(/^\s*N(\d+)/i);
    if (old) {
      const k = parseInt(old[1], 10);
      if (!renamed.has(k)) renamed.set(k, n);
      line = line.replace(/^\s*N\d+/i, 'N' + n);
      n += step;
    } else if (/^[A-Z]/i.test(t) && !/^O\d/i.test(t) && !t.toUpperCase().startsWith('MSG')) {
      line = 'N' + n + ' ' + line;
      n += step;
    }
    return line;
  });
  if (!renamed.size) return out;
  const to = (num, pre) => (renamed.has(parseInt(num, 10)) ? pre + renamed.get(parseInt(num, 10)) : null);
  return out.map(line => {
    const ci = line.indexOf(';');
    const code = ci === -1 ? line : line.slice(0, ci);
    const fixed = code
      .replace(/\b(GOTO[FBC]?\s+)N(\d+)\b/gi, (m, g, num) => to(num, g + 'N') ?? m)     // Sinumerik
      .replace(/\b(GOTO\s*)(\d+)\b/gi, (m, g, num) => to(num, g) ?? m)                  // Fanuc makro B
      .replace(/\b(M99\s*P)(\d+)\b/gi, (m, g, num) => to(num, g) ?? m);                 // Fanuc návrat na blok
    return ci === -1 ? fixed : fixed + line.slice(ci);
  });
}

// ── Rychlý převod existujícího G-kódu mezi řídicími systémy ──────
// Volá se při přepnutí "Řídicí systém" v panelu Parametry: hlavička a
// závěr programu (M30 blok) se přegenerují pro nový systém, střední
// část — skutečné dráhy, posuvy, i ruční úpravy uživatele — zůstává
// beze změny, jen se převede styl komentářů (; ↔ ( )) a zápis oblouku
// (CR=... ↔ R...) na řádcích s G2/G3. Chce-li uživatel dráhy přegenerovat
// od nuly z kontury, použije tlačítko "🔄 Dráhy" jako dřív.
// Volání nástroje (hlavička i výměny uvnitř) se převádí jméno ↔ číslo přes
// zásobník `magazine` (S.toolMagazine) — viz toolCall.js.
export function convertGCodeControlSystem(code, oldCtrl, newCtrl, prms, flipX, flipZ, magazine) {
  if (!code || !code.trim() || oldCtrl === newCtrl) return code;
  const lines = code.replace(/\r\n/g, '\n').split('\n');

  // Konec hlavičky: dělicí komentář "--- ... ---" (obě varianty stylu),
  // jinak záložně první řezný/kruhový pohyb G1/G2/G3.
  let bodyStart = lines.findIndex(l => /^\s*[;(]\s*-{2,}/.test(l));
  // Když se hlavička nedá rozpoznat ANI podle dělicího komentáře, ANI podle
  // prvního řezného pohybu, NENÍ co vyměnit — celý text je pak tělo a nová
  // hlavička se nepředřazuje. Do 15. 9. 2026 se v tom případě `bodyStart`
  // nastavil na `lines.length`, takže tělo vyšlo prázdné a převod (pouhé
  // přepnutí „Řídicí systém" v panelu Parametry) uživateli SMAZAL celý
  // program — stačilo, aby v něm nebyl žádný G1/G2/G3 (např. jen rychloposuvy
  // a M-kódy) a chyběl dělicí komentář.
  let headerFound = true;
  if (bodyStart === -1) {
    bodyStart = lines.findIndex(l => /\bG[123]\b/i.test(l.replace(/^\s*N\d+\s*/i, '').replace(/[;(].*$/, '')));
    if (bodyStart === -1) { bodyStart = 0; headerFound = false; }
  }
  const body = lines.slice(bodyStart);
  // Nástroj programu = první volání nástroje ve staré hlavičce.
  const isCmtLine = (l) => /^\s*[;(]/.test(l);
  const oldTc = lines.slice(0, bodyStart).filter(l => !isCmtLine(l)).map(parseToolCall).find(Boolean);
  const headTool = oldTc ? (() => {
    const num = oldTc.num || toolNumberForName(oldTc.name, magazine) || undefined;
    return { num, name: oldTc.name || (num && toolNameForNumber(num, magazine)) || undefined };
  })() : undefined;

  // Konec programu: poslední M30 + bezprostředně předcházející M5/M9/G28
  // (typický závěrečný blok — viz buildControlTailLines).
  let tailStart = -1;
  for (let i = body.length - 1; i >= 0; i--) {
    if (/^\s*(N\d+\s*)?M30\b/i.test(body[i])) { tailStart = i; break; }
  }
  const tailEnd = tailStart === -1 ? -1 : tailStart + 1;
  while (tailStart > 0) {
    const prevClean = body[tailStart - 1].replace(/^\s*N\d+\s*/i, '').replace(/[;(].*$/, '').trim().toUpperCase();
    if (/^M[59]$/.test(prevClean) || /^G28\b/.test(prevClean)) tailStart--;
    else break;
  }
  const hasTail  = tailStart !== -1;
  const middle   = hasTail ? body.slice(0, tailStart) : body;
  const trailing = hasTail ? body.slice(tailEnd) : [];

  const convLine = (line) => {
    let out = isCmtLine(line) ? line : convertToolCallLine(line, newCtrl, magazine, { l6: !!(prms && prms.toolChangeL6) });
    if (oldCtrl !== 'fanuc' && newCtrl === 'fanuc') {
      // Závorky z textu pryč (jako ctrlCmt): `; Výjezd (čelo)` → `( Výjezd (čelo) )`
      // by první `)` komentář ukončil a „ )" by řízení četlo jako kód.
      out = out.replace(/;\s*(.*)$/, (_, t) => {
        const s = t.replace(/[()]/g, '').trim();
        return s ? `( ${s} )` : '';
      });
    } else if (oldCtrl === 'fanuc' && newCtrl !== 'fanuc') {
      out = out.replace(/\(\s*(.*?)\s*\)\s*$/, (_, t) => t.trim() ? `; ${t.trim()}` : '');
    }
    // Závit (ops/thread.js): Fanuc `G32 … F stoupání`, ostatní `G33 … K stoupání`.
    // Bez převodu by na Fanucu zůstal G33 (na soustruhu jiný význam / alarm).
    if (newCtrl === 'fanuc' && oldCtrl !== 'fanuc' && /\bG33\b/i.test(out)) {
      // Zdvih s tečkou (F6.), úhel startu vícechodého závitu SF=° → Q v 0,001°.
      out = out.replace(/\bG33\b/i, 'G32').replace(/\bK(\d*\.?\d+)/i, (_, v) => `F${v}${v.includes('.') ? '' : '.'}`)
        .replace(/\bSF\s*=\s*(\d*\.?\d+)/i, (_, a) => `Q${Math.round(parseFloat(a) * 1000)}`);
    } else if (oldCtrl === 'fanuc' && newCtrl !== 'fanuc' && /\bG32\b/i.test(out)) {
      out = out.replace(/\bG32\b/i, 'G33').replace(/\bF(\d*\.?\d+)\.?/i, 'K$1');
      // Q u G32 = úhel startu (0,001°) → SF=. Nezahazovat ani pro Heidenhain:
      // bez úhlu by chody vícechodého závitu tiše jely v jedné stopě.
      out = out.replace(/\bQ(\d+)\b/i, (_, q) => `SF=${parseInt(q, 10) / 1000}`);
    }
    // LIMS= je jen Sinumerik (např. `G96 S… LIMS=…` u výměny na dokončovací nůž);
    // limit ostatních systémů nese hlavička (Fanuc G50).
    if (newCtrl !== 'sinumerik') out = out.replace(/\s*\bLIMS\s*=\s*\d+/i, '');
    if (/\bG0?[23]\b/i.test(out)) {
      if (oldCtrl === 'sinumerik' && newCtrl !== 'sinumerik') out = out.replace(/\bCR=(-?[\d.]+)/i, 'R$1');
      else if (oldCtrl !== 'sinumerik' && newCtrl === 'sinumerik') out = out.replace(/\bR(-?[\d.]+)\b/i, 'CR=$1');
    }
    // Prodleva (vrtání, ops/drill.js): Sinumerik `G4 F s`, Heidenhain
    // `G04 F s`, Fanuc `G04 P ms` — X/U by Fanuc i simulace četly jako osu.
    // Fanuc umí i `G04 X s` / `G04 U s` (ruční programy) — Sinumerik by X
    // v bloku G4 odmítl, proto se převede taky.
    const dwellS = (() => {
      const f = out.match(/\bG0?4\s+F(\d*\.?\d+)/i);
      if (f) return parseFloat(f[1]);
      const p = out.match(/\bG0?4\s+P(\d+)/i);
      if (p) return parseInt(p[1], 10) / 1000;
      const x = oldCtrl === 'fanuc' ? out.match(/\bG0?4\s+[XU](\d*\.?\d+)/i) : null;
      return x ? parseFloat(x[1]) : null;
    })();
    if (dwellS !== null) {
      const word = newCtrl === 'fanuc' ? `G04 P${Math.round(dwellS * 1000)}`
        : newCtrl === 'heidenhain' ? `G04 F${dwellS}` : `G4 F${dwellS}`;
      out = out.replace(/\bG0?4\s+[FPXU]\d*\.?\d+/i, word);
    }
    // Fanuc: celé souřadnice s tečkou (`X500` by Fanuc bez DPI četl jako 0,5 mm).
    if (newCtrl === 'fanuc') out = fanucLine(out);
    return out;
  };

  const newHeader = headerFound ? buildControlHeaderLines(newCtrl, prms, flipX, flipZ, headTool) : [];
  const newTail = hasTail ? buildControlTailLines(newCtrl) : [];

  let assembled = [...newHeader, ...middle.map(convLine), ...newTail, ...trailing.map(convLine)];
  // Oblouky přes 180°: Fanuc neumí R- → I/K; z Fanucu jinam I/K zpět na R/CR=
  // se znaménkem (Heidenhain ISO čte I/K jako ABSOLUTNÍ střed — fanucArcIK.js).
  const arcOpt = { dia: prms && prms.mode === 'DIAMON', unflip: !!flipX !== !!flipZ };
  if (newCtrl === 'fanuc') assembled = convertArcWords(assembled, { ...arcOpt, to: 'ik' });
  else if (oldCtrl === 'fanuc') assembled = convertArcWords(assembled, { ...arcOpt, to: 'r', rWord: newCtrl === 'sinumerik' ? 'CR=' : 'R' });
  const fixed = newCtrl === 'fanuc' ? assembled.map(fanucLine) : assembled;
  return renumberGCodeLines(fixed, 10, 10).join('\n');
}
