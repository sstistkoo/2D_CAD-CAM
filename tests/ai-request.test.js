// AI – odeslání dotazu (js/ai/aiRequest.js), uživatel 7. 12. 2026:
// Gemini 429 (Pro bez kvóty ve free úrovni) a 404 (2.5 Flash pro nové účty
// vypnutý) chodily anglicky; myslící model „preview“ čekal bez známky života.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { aiStatusHint, aiHttpError, fetchWithTimeout, geminiEmptyReason } from '../js/ai/aiRequest.js';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('AI dotaz: české hlášky a časový limit', () => {
  it('404 a 429 mají českou nápovědu, původní text zůstane', () => {
    expect(aiStatusHint(404)).toMatch(/není s tímto klíčem dostupný/);
    expect(aiStatusHint(429)).toMatch(/kvóta/);
    expect(aiStatusHint(418)).toBe('');
    const e = aiHttpError('Gemini', 429, 'You exceeded your current quota');
    expect(e.message).toMatch(/^Gemini HTTP 429 – Vyčerpaná kvóta/);
    expect(e.message).toMatch(/\(You exceeded your current quota\)$/);
  });

  it('prázdná odpověď Gemini řekne proč', () => {
    expect(geminiEmptyReason({ promptFeedback: { blockReason: 'SAFETY' } })).toMatch(/zablokoval \(SAFETY\)/);
    expect(geminiEmptyReason({ candidates: [{ finishReason: 'MAX_TOKENS' }] })).toMatch(/MAX_TOKENS/);
    expect(geminiEmptyReason({ candidates: [{ finishReason: 'STOP' }] })).toMatch(/prázdnou odpověď/);
  });

  it('po vypršení limitu skončí českou chybou, ne věčným čekáním', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (_u, o) => new Promise((_, rej) => {
      o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const p = fetchWithTimeout('https://x', {}, 5000);
    const check = expect(p).rejects.toThrow(/neodpověděla do 5 s/);
    await vi.advanceTimersByTimeAsync(5001);
    await check;
  });

  it('odpověď v limitu projde beze změny', async () => {
    const res = { ok: true };
    vi.stubGlobal('fetch', async () => res);
    await expect(fetchWithTimeout('https://x', {}, 5000)).resolves.toBe(res);
  });
});
