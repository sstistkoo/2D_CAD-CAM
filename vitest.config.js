import { defineConfig, configDefaults } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // CAM testy pouští CELÝ pipeline nad .camprog fixtures — jeden běh trvá
    // jednotky až desítky sekund a při plné sadě (soubory běží paralelně) se
    // ještě natáhne. S výchozím limitem 5 s pak testy padaly PODLE VYTÍŽENÍ
    // STROJE, ne podle kódu: izolovaně prošly, v sadě ne. Přesně tak vypadala
    // „historická nestabilita" boolean-roughing-wiring (padal na 6,4 s).
    // Části testů se to obcházelo třetím argumentem `it(..., 120000)`;
    // tímhle to platí globálně a na nový test se nezapomene.
    testTimeout: 120000,
    hookTimeout: 120000,
    // DVA PROJEKTY (3. 12. 2026): CAM testy (`tests/cam*.test.js`) běží BEZ
    // izolace souborů — worker si CAM pipeline načte jednou a další soubory ho
    // použijí (dřív ~1 s načítání aplikace na každý soubor). Smí to, protože
    // `runCamProg` (tests/helpers/camHeadless.mjs) před každým výpočtem vrací
    // singleton `S` do výchozího stavu; ověřeno i v náhodném pořadí
    // (`--sequence.shuffle`). CAM sada: 211 s → 133 s, celá sada 363 → 290 s
    // (2 jádra, teplá mezipaměť). Ostatní testy (CAD, UI, globální stav modulů)
    // izolaci potřebují — bez ní jich 251 padá.
    projects: [
      { extends: true, test: { name: 'cam', include: ['tests/cam*.test.js'], isolate: false } },
      { extends: true, test: { name: 'ostatni', include: ['tests/**/*.test.js'], exclude: [...configDefaults.exclude, 'tests/cam*.test.js'] } },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
    },
  },
});
