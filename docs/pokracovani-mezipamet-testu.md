# Pokračování: mezipaměť CAM testů (stav 3. 12. 2026)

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

## CO ZBÝVÁ (začni tady)

1. **Změřit čas `npm test`** – studená a teplá mezipaměť:
   ```bash
   rm -rf "$(node -e "process.stdout.write(require('os').tmpdir())")/skica-cam-cache"
   time npm test          # studená (realita po změně kódu)
   time npm test          # teplá
   time CAM_CACHE=0 npm test   # srovnání bez mezipaměti
   ```
   Pozor: v cloudu (Linux) je jiný počet jader než doma (4) → čísla
   porovnávej jen mezi sebou na tomtéž stroji.
2. Podle výsledku **upravit CLAUDE.md** (časy v sekci Příkazy; `test:cad`
   tam uvádí „~10 s“, ve skutečnosti 3–5 min) a doplnit `CAM_CACHE` /
   `CAM_CACHE_VERIFY`.
3. Rozhodnout s uživatelem pravidlo před pushem: `npm test` s mezipamětí
   (ověřeno, že dává totéž), nebo jednou za čas `CAM_CACHE_VERIFY=1`.
4. Když teplý běh nebude výrazně rychlejší: zjistit časy po souborech
   (`npx vitest run --reporter=json --outputFile=...`) – testy, které
   prog před výpočtem upravují (každá varianta = nový klíč), nebo volají
   `scripts/cam_rules_check.mjs` přes child process (`cam-rules-baseline`
   252 s – tam se mezipaměť taky použije, ale 76 fixtures z `cam-cases`
   jsou jiné než 32 z `cam`).
5. Další kandidát: `cam-finish-holder` (320 s, 26 testů) – zjistit, co
   v něm trvá, když ne pipeline.
