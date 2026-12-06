// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Rozpoznání dialektu NC programu pro simulaci        ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Program ze souboru může být pro jiný řídicí systém, než je nastavený
// v aplikaci (Fanuc nahraný při nastaveném Sinumeriku…). Přepnout systém
// v aplikaci nepomůže: přepnutí program PŘEVÁDÍ na syntaxi nového systému.
// Simulace proto program přečte interpretem dialektu, ve kterém je napsaný.
//
// Opatrně: nastavení se přebije, jen když program nese znaky jiného dialektu
// a ŽÁDNÝ znak nastaveného. Program vygenerovaný SKICA (znaky nastaveného
// systému, nebo žádné) se čte jako dřív.

import { isKlartext } from './heidenhainKlartext.js';
import { isDinPlusProgram } from './dinPlusInterp.js';

/** Jednoznačné znaky dialektů (na řádku bez komentáře). */
const MARKS = {
  fanuc: [
    /^\s*O\d{1,5}\b/m,                    // číslo programu O1234
    /#\d+\s*=/,                            // proměnná makra #1=
    /\bM98\s*P/,                           // volání podprogramu
    /\bG65\s*P/,                           // makro
    /\bG7[0-6]\b[^\n]*\bP\d+[^\n]*\bQ\d+/, // cyklus G71 P… Q…
    /\b(?:IF|WHILE)\s*\[/,                 // makro B
    /\bG28\s*U0?\b/,                       // referenční bod U0 W0
  ],
  sinumerik: [
    /^\s*%_N_\w+_(?:MPF|SPF)\b/m,          // archiv ze stroje
    /\bR\d+\s*=/,                          // R-parametr
    /\bDEF\s+(?:REAL|INT|BOOL)\b/,
    /^\s*(?:N\d+\s*)?PROC\s+\w/m,
    /\bCYCLE\d{2,3}\s*\(/,
    /\bDIAMO[NF]\b/,
    /\bLIMS\s*=/,
    /\bGOTO[FB]\b/,
    /\b(?:M17|RET)\s*$/m,
    /\b[XZ]\s*=\s*(?:AC|IC)\s*\(/,
  ],
};

const LABEL = { sinumerik: 'Sinumerik', fanuc: 'Fanuc', heidenhain: 'Heidenhain' };

/**
 * Text bez komentářů (Fanuc `( )`, Sinumerik/Heidenhain `;`) – aby znaky z poznámek neplatily.
 * Závorka hned za jménem je volání (`CYCLE95(`, `AC(`, `SIN(`), ne komentář – dřív se mazala
 * a znaky Sinumeriku `CYCLE…(` a `X=AC(` nikdy neplatily.
 */
function stripComments(code) {
  return code.split('\n').map((l) => l.replace(/;.*$/, '').replace(/(^|[^A-Za-z0-9_])\([^)]*\)?/g, '$1 ')).join('\n').toUpperCase();
}

/** Počet znaků jednotlivých dialektů v programu. */
export function dialectScores(code) {
  const s = stripComments(code);
  const sc = { sinumerik: 0, fanuc: 0, heidenhain: 0 };
  for (const k of /** @type {('fanuc' | 'sinumerik')[]} */ (['fanuc', 'sinumerik'])) for (const re of MARKS[k]) if (re.test(s)) sc[k]++;
  if (isKlartext(code)) sc.heidenhain += 3;
  else if (isDinPlusProgram(code)) sc.heidenhain += 2;
  return sc;
}

/**
 * Dialekt, kterým se program přečte v simulaci.
 * @param {string} code
 * @param {string | undefined} set  nastavený řídicí systém (prms.controlSystem)
 * @returns {{ ctrl: string, note?: string }}
 */
export function resolveDialect(code, set) {
  const cur = set || 'sinumerik';
  const sc = dialectScores(code);
  if (sc[cur] > 0) return { ctrl: cur };
  const best = Object.entries(sc).filter(([k]) => k !== cur).sort((a, b) => b[1] - a[1]);
  if (!best.length || best[0][1] === 0 || (best[1] && best[1][1] === best[0][1])) return { ctrl: cur };
  const det = best[0][0];
  return {
    ctrl: det,
    note: `Program je napsaný pro ${LABEL[det]}, nastavený je ${LABEL[cur] ?? cur} – simulace ho čte jako ${LABEL[det]}. `
      + 'Řídicí systém v aplikaci nepřepínej (přepnutí program převede na jinou syntaxi).',
  };
}
