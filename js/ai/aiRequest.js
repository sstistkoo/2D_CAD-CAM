// ╔══════════════════════════════════════════════════════════════╗
// ║  AI – odeslání dotazu: časový limit, české chybové hlášky      ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Uživatel 7. 12. 2026: Gemini nabízí v seznamu i modely, které s bezplatným
// klíčem nejdou (429 = bez kvóty, 404 = pro nové účty vypnutý), a anglická
// hláška nebyla srozumitelná. Modely „preview“ navíc před odpovědí dlouho
// přemýšlejí, takže bez počítadla to vypadalo, že se nic neděje.

/** Jak dlouho nejvýš čekat na odpověď AI [ms]. */
export const AI_TIMEOUT_MS = 180000;

/** Česká nápověda k HTTP stavu odpovědi AI (prázdná, když žádná není). */
export function aiStatusHint(status) {
  if (status === 404) return 'Model není s tímto klíčem dostupný (vypnutý nebo neexistuje) – vyber v ⚙ Nastavení jiný.';
  if (status === 429) return 'Vyčerpaná kvóta: model nemá ve free úrovni kvótu, nebo došel limit za minutu/den – zkus jiný model (např. Flash Lite) nebo chvíli počkej.';
  if (status === 401 || status === 403) return 'Klíč byl odmítnut – zkontroluj API klíč v ⚙ Nastavení.';
  if (status === 400) return 'Poskytovatel dotaz odmítl (neplatný klíč, model nebo obrázek).';
  if (status === 500 || status === 503) return 'Poskytovatel je přetížený nebo nedostupný – zkus to za chvíli.';
  return '';
}

/** Chyba odpovědi AI: česká nápověda + původní text poskytovatele. */
export function aiHttpError(provider, status, detail) {
  const hint = aiStatusHint(status);
  return new Error(`${provider} HTTP ${status}${hint ? ' – ' + hint : ''}${detail ? ' (' + detail + ')' : ''}`);
}

/** fetch s časovým limitem; po vypršení česká chyba místo věčného čekání. */
export async function fetchWithTimeout(url, opts, ms = AI_TIMEOUT_MS) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } catch (e) {
    if (ctl.signal.aborted) throw new Error(`AI neodpověděla do ${Math.round(ms / 1000)} s – zkus to znovu nebo jiný (rychlejší) model.`);
    throw new Error('Spojení s AI selhalo: ' + (e?.message || e));
  } finally {
    clearTimeout(t);
  }
}

/** Proč Gemini vrátil prázdnou odpověď (blokace, limit tokenů…). */
export function geminiEmptyReason(j) {
  const block = j?.promptFeedback?.blockReason;
  if (block) return `Gemini dotaz zablokoval (${block}).`;
  const fin = j?.candidates?.[0]?.finishReason;
  if (fin === 'MAX_TOKENS') return 'Gemini došel limit délky odpovědi (MAX_TOKENS) – zkus jiný model.';
  if (fin && fin !== 'STOP') return `Gemini nevrátil text (důvod: ${fin}).`;
  return 'AI vrátila prázdnou odpověď – zkus to znovu nebo jiný model.';
}
