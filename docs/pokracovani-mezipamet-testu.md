# Pokračování: mezipaměť CAM testů (stav 3. 12. 2026, odpoledne)

Zápis pro navázání práce v jiné session (např. Claude Code na webu / mobilu).

## Proč

`npm test` trval ~13 min (4 jádra). Rozbor časů po souborech (JSON reporter):

- **95 % času jsou CAM testy** (3093 s z 3271 s strojového času).
- **50 testových souborů prohání stejných 32 fixtures** (`tests/fixtures/cam/*.camprog`)
  celou CAM pipeline nezávisle na sobě → ~1600 výpočtů po ~2 s, každý díl ~50×.
- Nejdelší soubory: `cam-finish-holder` 320 s, `cam-nc-roundtrip` 282 s,
  `cam-rules-baseline` 252 s (jediný test).

## Co je hotové (commitnuté)

Mezipaměť výsledků v `tests/helpers/camHeadless.mjs` → `runCamProg()`:

- klíč = `sha1(v8.serialize(prog))` v adresáři `sha1(obsah js/** + helperu)`
  → po jakékoli změně kódu se vše počítá znovu;
- uloží se výsledek, skryté (neenumerovatelné) vlastnosti `calc`/`calcSim`
  (`_xz` karuselu po X) a všechny klíče `S` v jednom v8 grafu;
- umístění: `os.tmpdir()/skica-cam-cache/<hash kódu>/` (starší hashe se mažou);
- obchází se, když je zapnutý globální přepínač, který kód v `js/` čte
  (`globalThis.__DISABLE_HOLDER_CLAMP__`, `__DEPTH__`… – seznam se sbírá z kódu);
- `CAM_CACHE=0` → vypnuto (vždy čerstvý výpočet);
- `CAM_CACHE_VERIFY=1` → při zásahu spočítá i čerstvě a při rozdílu test shodí.

**Ověřeno:** celá sada v režimu `CAM_CACHE_VERIFY=1` se studenou mezipamětí
prošla – 425 souborů, 4285 testů, žádný rozdíl (běh 1256 s, protože ověřování
počítá vše dvakrát).

Rychlý pokus: `cam-axis-layer` 65 s (studená), pak `cam-ramp-chain` se stejnými
díly 9 s.

### Chyby nalezené po cestě (opravené)

1. `runCamProg` neresetoval klíče `S.params`, které nejsou ve výchozích ani ve
   fixture (`liveOps`, `toolInternal`, `holderAutoComplete`…) → prosakovaly
   z předchozího dílu, výsledek závisel na pořadí testů.
2. Mezipaměť: helper si sám nastavuje `__CAM_DOM_STUBS__` → obcházelo se vždy
   (opraveno: jen přepínače čtené kódem).
3. Klíč přes JSON měnil `Infinity` na `null` → kolize klíčů (opraveno v8).
4. `calc._xz` (karusel) je neenumerovatelné → v8.serialize ho zahodil
   (opraveno: ukládá se zvlášť a ověřuje).

### Druhé kolo (3. 12.) – změřeno a dotaženo

Časy v cloudu (2 jádra; doma 4 → doma rychlejší, poměry platí):

| běh | `npm test` |
|---|---|
| `CAM_CACHE=0` | 1310 s |
| studená mezipaměť (po změně `js/`) | 835 s (před opravou klíče 968 s) |
| teplá mezipaměť | 342 s (před opravou klíče 454 s) |
| `CAM_CACHE_VERIFY=1` (teplá) | 1326 s, vše prošlo |
| `npm run test:cad` | 147 s |

Teplý běh se netrefoval u 137 výpočtů – dvě příčiny, opraveno (`keyOf`, `remapIds`):

5. `v8.serialize(prog)` zapíše stejné číslo jednou jako int32, jindy jako double
   (vnitřní stav V8) → stejný vstup, jiný klíč. Klíč je teď kanonický JSON
   se značkami pro Infinity/NaN/-0/undefined.
6. Id bodů polotovaru z `Date.now()` (`machinedFor` v sim/xzSections.js,
   `autoStock`, `opParts.nextId`) → jiný klíč každý běh. V klíči se id ≥ 1e12
   nahradí pořadím výskytu; výsledek je kopíruje (`calc.stockWorldPoints[].id`),
   proto se při zásahu přemapují na id volajícího.

Kontrola po push (3. 12.): otisk kódu teď zahrnuje i `lib/` a `js/lib/`
(clipper2 importuje geomCore.js – dřív se po aktualizaci knihovny nepřepočítalo);
id v klíči podle pořadí velikosti, ne prvního výskytu.

Teď teplý běh: 1253 zásahů, 6 výpočtů mimo (cam-holder, vlastní přepínače),
18 přes globální přepínač. Pipeline v teplém běhu ≈ 70 s – zbytek času jsou
ostatní testy.

Nástroj: `CAM_CACHE_STATS=/tmp/s.tsv npm test` → `druh  soubor  ms` na volání;
souhrn `awk -F'\t' '{n[$1]++;t[$1]+=$3} END{for(k in n) print k,n[k],t[k]/1000}' /tmp/s.tsv`.

### Třetí kolo (3. 12. odpoledne) – časy po souborech, izolace

Teplý běh 363 s, ale součet časů souborů jen 256 s (2 workery → ideál ~130 s).
Rozdíl = start souboru: každý soubor v novém workeru znovu načte aplikaci
(~1 s × 428 souborů). Pipeline v teplém běhu ~70 s (1257 zásahů, 6 mimo).

- `--no-isolate` celá sada: 197 s, ale 251 testů padá (CAD/UI drží stav modulů).
- Jen `tests/cam*.test.js` bez izolace: 211 → 133 s, vše prošlo, i v náhodném
  pořadí (`--sequence.shuffle --sequence.seed=4242`).
- Zavedeno: `vitest.config.js` → projekty `cam` (isolate: false) a `ostatni`.
  Celá sada teplá 363 → 298 s, 4295 testů prošlo. Pozor: horní `include` se při
  `extends: true` s projektovým SPOJÍ (cam pak pustil všechno) — proto je jen v projektech.

Nejdelší soubory (teplá): `cam-rules-baseline` 50 s (child process, 76 dílů,
kontrola pravidel sama, ne pipeline), `sim-ui-carousel-sections` 11 s,
`cam-face-range` 9 s, `cam-collision-free` 9 s, `sim-ui-send-to-canvas` 8 s.

## CO ZBÝVÁ (začni tady)

1. Pravidlo před pushem: CLAUDE.md teď říká `npm test` s mezipamětí (ověřeno
   VERIFY). Potvrdit s uživatelem, případně občas `CAM_CACHE_VERIFY=1`.
2. Teplých 342 s rozebrat po souborech
   (`npx vitest run --reporter=json --outputFile=/tmp/w.json`). Minulý rozbor
   (před opravou): `cam-rules-baseline` 48 s (1 test, child process – mezipaměť
   z `runCamProg` tam nejde přes STATS, ověřit, jestli ji skript používá),
   `sim-ui-carousel-sections` 10 s, `cam-face-range` 10 s, `cam-collision-free` 9 s,
   `sim-ui-send-to-canvas` 8 s; součet všech souborů 364 s.
3. `cam-finish-holder` – teplý už jen ~4 s, studený 320 s; nic nutného.
