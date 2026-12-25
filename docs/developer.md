# Vývojářská dokumentace SKICA

## Obsah
1. [Architektura aplikace](#architektura-aplikace)
2. [Bridge pattern – zprostředkovatel modulů](#bridge-pattern)
3. [Stav aplikace a undo/redo](#stav-aplikace-a-undo-redo)
4. [Renderování](#renderování)
5. [Datové typy objektů](#datové-typy-objektů)
6. [Přidání nového nástroje](#přidání-nového-nástroje)
7. [CAM pipeline](#cam-pipeline)
8. [DXF import/export](#dxf-importexport)
9. [Ukládání a načítání](#ukládání-a-načítání)
10. [UI a dialogy](#ui-a-dialogy)
11. [Testování](#testování)

---

## Architektura aplikace

SKICA je client-side SPA bez build steps. Všechno je vanilla JS s ES modulemi.

```
index.html
├── css/style.css          # Catppuccin theming
├── sw.js                  # Service Worker
├── manifest.json          # PWA manifest
├── js/
│   ├── app.js             # Vstupní bod aplikace (importuje side-effect moduly)
│   ├── state.js           # Globální stav, undo/redo, toast
│   ├── objects.js         # CRUD nad výkresovými objekty
│   ├── types.js           # JSDoc typové definice (neexportuje kód)
│   ├── constants.js       # Barvy, prahy, stavy
│   ├── bridge.js          # Zprostředkovatel mezi moduly (AutoCenter, store)
│   ├── geometry.js        # Rozcestník geometrie — exporty z geometry/*.js
│   ├── geometry/          # select, hitDistance, intersections, tangents,
│   │                      #   tangentCircles, linesOffset, transforms, fillet
│   ├── canvas.js          # Canvas 2D kontext, transformace
│   ├── render.js          # Plánování překreslení + rozcestník exportů z render/*.js
│   ├── render/            # common, bounds, axes, mirrorFills, objects, overlays,
│   │                      #   labels, primitives, view, text, constraints
│   ├── dxf.js             # DXF import + export
│   ├── cnc-calcs.js       # CNC kalkulačky (otáčky, střih, tolerance)
│   ├── toolLibrary.js     # Správa toolů
│   ├── stockTools.js      # Pomocné nástroje pro soustruh
│   ├── touch.js           # Touch ovládání
│   ├── ui.js              # Rozcestník UI — exporty z ui/*.js + kód při načtení
│   ├── ui/                # UI podle témat (importovat přes ui.js): notesDialog,
│   │                      #   calculator, trigCalc, launchers, colorPicker, gridAngleDialogs,
│   │                      #   nullPoint, drawingHistory, settingsDialog, intersectionList,
│   │                      #   layerList, objectList, cncJump, toolbar, statusButtons,
│   │                      #   helpTheme, properties/ (kostra index.js + line, arcCircle,
│   │                      #   rect, polyline, text)
│   ├── dialogs/           # Ovládací prvky
│   ├── tools/             # Registry nástrojů (handle*Click)
│   ├── calculators/       # CAM generátory, g-code, nápověda, ... │   ├── lib/                # Font loader (DXF text)
│   ├── storage/           # IndexedDB, export obrázku, autoSave
│   └── ai/                # AI panel + nastavení poskytovatelů
│   └── lib/                # Font loader (DXF text)
├── tests/                 # Vitest testy
└── scripts/               # Build utility (SW generování)
```

### Základní tok
1. `index.html` načte `js/app.js` jako ES module entry point
2. `app.js` importuje side-effect moduly: `render.js`, `objects.js`, `events.js`, `touch.js`, `dialogs.js` – tyto moduly se spustí hned při načtení a zaregistrují event listenery + bridge callbacks
3. Uživatel akce → handler v `tools/*.js` (volán z `events.js`)
4. Handler modifikuje `state.objects`
5. Volá `pushUndo()` pro historii
6. `renderAll()` překreslí canvas
7. `calculateAllIntersections()` přepočítá průsečíky

### Bridge pattern (`js/bridge.js`)

Problém: moduly jsou navzájem závislé (`state.js` → `objects.js` → `render.js` → `state.js`). ES modules nepovolují cykly v importech.

Řešení: `bridge.js` exportuje prázdný objekt s callbacky. Moduly se na sobě neimportují přímo, ale zapisují do `bridge` během inicializace:

```js
// js/events.js, js/ui.js, js/geometry.js, ...
import { bridge } from './bridge.js';
bridge.renderAll = renderAll;
bridge.calculateAllIntersections = () => calculateAllIntersections();
bridge.updateObjectList = () => updateObjectList();
// ...
```

`bridge.js` tedy slouží jako **dependency injection container**. Když potřebuješ zavolat `calculateAllIntersections()` z `objects.js`, nepoužij import, ale `bridge.calculateAllIntersections()`.

**Pravidlo:** Nikdy neimportuj přímo modul, který by vytvořil cyklus. Vždycky použij `bridge.XXX`.

Bridge se inicializuje při startu v:
- `js/events.js` – nástroje (`handleLineClick`, `measureSelection`, ...)
- `js/ui.js` – UI aktualizace (`updateObjectList`, `renderAll`, ...). Od 16. 10. 2026
  rozcestník — kód je v `js/ui/*.js` podle témat (`docs/plan-refaktoringu-ui.md`);
  `ui.js` má stejné exporty jako dřív a kód při načtení (bridge, listenery) v
  původním pořadí — moduly mají `initXxx()` a ui.js je volá. Panel vlastností:
  `js/ui/properties/index.js` (kostra) + větve podle typu (`line.js` …), které
  dostávají `ctx` (`obj`, `tbody`, `H`, `V`, pomocníci řádků). Nový kód do modulu
  svého tématu, v ui.js jen import / export / `initXxx()`. Zvenku importovat jen z `ui.js`, nikdy z `js/ui/*` (12 testů mockuje
  `../js/ui.js`). Moduly v `js/ui/` nemají kód při načtení — listenery věší
  `ui.js`. Hlídá `tests/ui-api.test.js` (exporty, bridge, pořadí listenerů).
- `js/geometry.js` – geometrické operace (`calculateAllIntersections`); od 16. 10. 2026
  rozcestník — kód je v `js/geometry/*.js` podle témat (výběr klikem, hit-test,
  průsečíky + odložený CNC export, tečny, tečné kružnice/Apollonius, přímky +
  offset, transformace, zaoblení/sražení). Importovat dál z `geometry.js`; nová
  funkce do modulu svého tématu a do seznamu exportů rozcestníku. Veřejné
  rozhraní hlídá `tests/geometry-api.test.js` (snapshot seznamu exportů).
- `js/touch.js` – mobilní tlačítka
- `js/storage/fileIO.js` a `js/storage/projectManager.js` – souborové dialogy

---

## Stav aplikace a undo/redo

### `state.js` – jádro aplikace

```js
import { state, pushUndo, showToast } from './state.js';
```

- `state.objects` – pole všech výkresových objektů
- `state.selected` – index vybraného objektu (`null` = nic)
- `state.tool` – aktuálně aktivní nástroj (`'select'`, `'line'`, `'arc'`, ...)
- `state.tempPoints` – dočasné body během kreslení (např. 1. bod úsečky)
- `state.undoStack` / `state.redoStack` – historie změn
- `state.nextId` – automatické ID pro nové objekty

### Undo/Redo API

```js
pushUndo();                              // Uloží snapshot do undoStack
state.undoStack;                         // Pole předchozích stavů
state.redoStack;                         // Pole pro redo
performUndo();                           // Vrátí zpět
```

Undo ukládá **celý snapshot** `state.objects` pomocí `deepClone()`. Max. velikost: `state.maxUndo` (default 50).

### Batch operace – `withUndoBatch`

```js
withUndoBatch(() => {
  addObject({...});
  addObject({...});
  // ...
});
```

Všechny změny uvnitř callbacku se zapíší jako **jeden** krok undo/red

### Toast notifikace

```js
showToast("Zpráva", 2000);  // 2s default
```

### Renderování (`js/render.js`)

```js
import { renderAll, renderAllDebounced } from './render.js';
```

- `renderAll()` – naplánuje překreslení přes `requestAnimationFrame` (debouncing).
- `renderAllDebounced(delay = 32)` – explicitní debounce pro rychlé UI změny.
- Volá se po každé změně `state.objects` (např. po `addObject`, `moveObject`, `calculateAllIntersections`).

Od 16. 10. 2026 je `render.js` jen jádro (`renderAll`/`renderAllDebounced`)
a rozcestník — kód kreslení žije v `js/render/*.js` podle témat:

| Modul | Obsah |
|-------|-------|
| `common.js` | `resolveObjectColor`, vazba kóty na body |
| `bounds.js` | `getObjectBounds`, `boundsOverlap`, viewport |
| `axes.js` | mřížka a osy |
| `mirrorFills.js` | náhled zrcadlení, výplně |
| `objects.js` | `renderObjects` – hlavní smyčka |
| `overlays.js` | mezery kontury, zvýraznění, výběr, snap |
| `labels.js` | šipky a popisky kót, čísla objektů/průsečíků |
| `primitives.js` | bod, úsečka, kružnice, oblouk, obdélník, polyline |
| `view.js` | cíl kreslení (plátno / export), kolizní obdélníky popisků |
| `text.js` | text (i po cestě), `drawTextOn`/`drawDimensionOn` pro export |
| `constraints.js` | značky vazeb, vodítko úhlového snapu |

Zvenku importovat jen z `render.js` (testy mockují `../js/render.js`). Nová
funkce patří do modulu svého tématu, veřejná navíc do seznamu exportů
rozcestníku. Sdílený stav (`_tv`, `_dimLabelRects`) mění jen `view.js`
(`_withView`, `resetDimLabelRects`); ostatní moduly ho jen čtou.

`canvas.js` poskytuje transformace mezi world a screen souřadnicemi:
- `worldToScreen(wx, wy)` → `{sx, sy}`
- `screenToWorld(sx, sy)` → `{wx, wy}`
- `applyZoomPan()` – aktuální zoom/pan

V rámci `renderAll()` dochází k:
1. `renderObjects()` – vykreslení všech objektů, dimenzí, snap bodů
2. `renderAxes()` – osy soustavy
3. `renderAngleSnapGuide()` – úhlové snap vodicí čáry
4. Volání bridge callbacků pro mobile (`updateMobileCancelBtn`, `updatePolylineButtons`, ...)

### Viewport culling

`getObjectBounds(obj)` vrací AABB objektu ve world souřadnicích. `render.js` používá to k vynechání objektů mimo canvas.

`calculateAllIntersections()` ze `geometry.js` přepočítává průsečíky a **zároveň volá** `bridge.renderAll()`, takže po její volání není potřeba další `renderAll()`.

---

## Datové typy objektů

Všechny typy jsou definovány v `js/types.js` jako JSDoc `@typedef` (neexportuje kód).

### Základní typy

| Typ | Vlastnosti |
|-----|------------|
| `LineObject` / `'constr'` | `x1, y1, x2, y2, dashed, lineStyle, finite, layer` |
| `CircleObject` | `cx, cy, r, layer` |
| `ArcObject` | `cx, cy, r, startAngle, endAngle, ccw, layer` |
| `RectObject` | `x1, y1, x2, y2, layer` |
| `PolylineObject` | `vertices: Point2D[], bulges: number[], closed, layer` |
| `TextObject` | `x, y, text, fontSize, fontFamily, rotation, pathMode, layer` |
| `PointObject` | `x, y, layer` |

### Speciální flagy
- `isDimension` – kótový objekt
- `isCoordLabel` – souřadnicové označení
- `isStock` – prut hrubý
- `isMeasureTemp` – dočasný měřicí objekt

### Typy čar (ČSN EN ISO 128)

Katalog je v `js/lineStyles.js` (`LINE_STYLES`), dialog nástroje ve
`js/dialogs/lineStyleDialog.js`, aktuální volba v `state.lineStyle`
(perzistence v `localStorage`, klíč `skica-line-style`).

- `obj.lineStyle` – klíč typu čáry; `objDash(obj)` / `objWidthMul(obj)` z něj
  odvodí vzor čárkování a násobek tloušťky. Objekty bez `lineStyle` si drží
  původní chování (`obj.dashed` / typ `'constr'` → `CONSTRUCTION_DASH`).
- **Pomocná čára** = objekt typu `'constr'` s `finite: true`. Typ `'constr'`
  je všude filtrován z kontury i z CAM (`gcodeParser`, `stockTools`,
  `fileIO`), takže osy, zakryté hrany a šrafy se neobrábějí. Bez `finite`
  jde o původní nekonečnou konstrukční čáru.
- Skutečná geometrie (souvislá tlustá) vzniká jako typ `'line'` na aktivní
  vrstvě a do CAM normálně vstupuje.
- DXF export typy čar nepřenáší (chybí tabulka `LTYPE`) – pomocné čáry se
  exportují jako běžné `LINE` ve své vrstvě.

### Sjednocený typ

```js
/** @typedef {PointObject|LineObject|CircleObject|ArcObject|RectObject|PolylineObject|DimensionObject|TextObject} DrawObject */
```

Každý objekt má také:
- `id` – unikátní ID (přiřazeno `addObject`)
- `name` – zobrazený název
- `color` – CSS barva (volitelné)
- `layer` – index vrstvy
- `skipIntersections` – (volitelné) pokud je `true`, objekt se nezapočítává do průsečíků (užitečné pro pomocné konstrukce)

---

## Přidání nového nástroje

Nástroje jsou moduly ve `js/tools/`. Každý exportuje handler funkci.

### 1. Vytvoř soubor

```js
// js/tools/myToolClick.js
import { state, showToast, pushUndo } from '../state.js';
import { addObject } from '../objects.js';

export function handleMyToolClick(wx, wy) {
  // 1. Zkontroluj stav
  // 2. Přidej objekt pomocí addObject()
  // 3. Volitelně volej showToast()
}
```

### 2. Zaregistruj v `js/tools/index.js`

```js
export { handleMyToolClick } from './myToolClick.js';
```

### 3. Přidej do ToolType v `js/types.js`

```js
'myTool'
```

### 4. Oblast UI

Toolbar tlačítka jsou definována v `index.html` nebo generována v `js/ui.js`.

### Příklad – jednoduchý nástroj (Line)

```js
// js/tools/lineClick.js
import { state, showToast } from '../state.js';
import { addObject } from '../objects.js';
import { startDrawing, finishDrawing } from './helpers.js';
import { showPostDrawLineDialog } from '../dialogs/postDrawDialog.js';

export function handleLineClick(wx, wy) {
  if (!state.drawing) {
    startDrawing(wx, wy, "Klepněte na koncový bod");
  } else {
    const tp = state.tempPoints[0];
    const lineObj = addObject({
      type: state.tool === "constr" ? "constr" : "line",
      x1: tp.x, y1: tp.y, x2: wx, y2: wy,
      name: `Úsečka ${state.nextId}`,
    });
    finishDrawing();
    if (lineObj) showPostDrawLineDialog(lineObj);
  }
}
```

### Pravidla pro nástroje, které objekty MĚNÍ (rozdělit, oříznout, spojit…)

Sdílené pomocníky v `js/objects.js` – nepsat znovu vlastní kopii:

- **`inheritedProps(obj)`** – část vzniklá úpravou převezme vrstvu, typ čáry,
  barvu a příznak polotovaru (`isStock`). Bez toho se z půlky čáry polotovaru
  stane kontura: `addObject({ ...inheritedProps(obj), type: 'line', … })`.
- **`removeOrphanDimensions()`** – po smazání/nahrazení objektu smaže kóty,
  jejichž zdroj (`sourceObjId`, `dimLine1Id/2Id`) už neexistuje.
- **`deletePolylineSegment(idx, segIdx)`** – smazání jednoho segmentu kontury
  (uzavřená se otevře, prostřední segment otevřené ji rozdělí).

U kontury (`polyline`) **nikdy neposouvat sdílený vrchol** jednoho segmentu –
patří i sousednímu segmentu a ten by se zdeformoval. Oříznutí řeší
`removePolylineSpan()` v `trimClick.js` (vyjme úsek, konturu rozdělí/otevře),
zaoblení rohu vkládá do kontury nový segment s bulge, prodloužit lze jen volný
konec otevřené kontury. Oblouky respektují `ccw === false` (po směru hodin).
Odkazy mezi objekty drž přes `id`, ne přes index do `state.objects` (indexy se
mění mazáním) – viz `getTextPathObject()` (`pathObjId`) v `utils.js`.

### Pattern: Akční tlačítko nad výběrem (bez `data-tool`)

Ne každý nástroj kreslí klikáním po plátně — některé jen zpracují aktuální
`state.selected`/`state.multiSelected` a vytvoří/upraví výsledek rovnou
(žádný `state.tool`, žádný `handleCanvasClick` case). Příklady: "Přídavek na
plochu" (`#btnAllowance` → `stockTools.js`), "Seřadit podle dráhy"
(`#btnSortContour`). Wiring je prosté tlačítko v `index.html` +
`element.addEventListener('click', …)` v `js/ui.js`, bez kroků 3–4 výše
(žádný `ToolType`/`data-tool`).

### Pattern: Pokročilý nástroj s více kroky

- Ukládej stav do `state.tempPoints` a `state.drawing`
- Používej `startDrawing()` / `finishDrawing()` z `tools/helpers.js` pro více-krokové nástroje
- Resetuj vnitřní stav při přepnutí toolu (volání `reset*State()`)
- Nevolej `calculateAllIntersections()` ručně z handleru – `addObject` ho volá automaticky. Pokud potřebuješ přepočítat průsečíky po skupinové operaci, použij `withUndoBatch()` nebo volání přímo.

### Příklad – pokročilý nástroj (Gear)

```js
// js/tools/gearClick.js
export function handleGearClick(wx, wy) {
  showGearDialog((params) => {
    const profile = generateFullGearProfile(params);
    profile.forEach(seg => addObject({
      ...seg,
      layer: state.activeLayer,
    }));
    showToast(`Zubové kolo z ${params.teeth} zuby přidáno`);
  });
}

export function resetGearState() {
  // žádný persistentní stav – dialog je modální
}
```

`bridge` callbacks pro toto tlačítko jsou registrované v `js/events.js`:
```js
bridge.gearFromSelection = gearFromSelection;
```

---

## CAM pipeline

CAM generátory jsou v `js/calculators/`.

> **Pravidla, která dráha musí splňovat, jsou v `docs/cam-pravidla.md`.**
> Tahle kapitola popisuje ARCHITEKTURU (který modul co dělá); ten dokument
> popisuje PODMÍNKY (jak se dráha smí generovat, kde smí začít vjezd, jaké
> jsou prahy hlídání, co je doložená mez). Před zásahem do hrubování si ho
> přečti — ušetří to opakování slepých uliček.

### Základní struktura

```
User selects CAM tool
    → js/tools/*Click.js volá calculator
    → js/calculators/*.js vygeneruje NC data
    → zobrazí se v overlaye (dialogFactory.js)
    → uživatel může exportovat / simulovat
```

### Klíčové moduly

| Modul | Účel |
|-------|------|
| `calculators/help.js` | In-app nápověda (G/M kódy, kalkulačky) – text je čistě český, příklady kódů. |
| `calculators/gcode.js` | Tabulky G/M kódů, dokumentace, příklady (používá i help overlay) |
| `calculators/sinumerikHub.js` | Hlavní hub pro generování Sinumerik 840D |
| `calculators/ctrlRefViewer.js` | Společné okno referenčních příruček (rozcestník, seznam s hledáním, ukázky) pro Fanuc a Heidenhain |
| `calculators/fanucHub.js`, `fanucRef*.js` | Příručka Fanuc 0i-T (G/M kódy, Makro B, ukázky) – rozcestník + data |
| `calculators/heidenhainHub.js`, `heidenhainRef*.js` | Příručka Heidenhain TNC 640 (Klartext, ISO, M, Q-parametry, cykly, ukázky) – rozcestník + data |
| `calculators/fanucOffsets.js` | Fanuc – nástroje: nastavení nože, korekce (geometrie, opotřebení, MEASURE, `G10`), dvě dráhy |
| `calculators/heidenhainTools.js` | Heidenhain – soustružnické nože (TOOLTURN.TRN, DXL/DZL/DRS, TO) |
| `calculators/sinumerikWear.js` | Sinumerik – opotřebení nástroje (hlavní skupina příručky Nástroje); data se importují do `sinumerikTools.js` |
| `calculators/sinumerikTools.js` | Sinumerik – nástroje a břity (data T/D, postupy, dva suporty, `$TC_DP`) – data + `openSinumerikTools()` |
| `calculators/sinumerikAlarms.js`, `fanucAlarms.js`, `heidenhainAlarms.js` | Alarmy a chybová hlášení (orientační přehledy) – data + `open*Alarms()`; okno přes `openRefList` |
| `calculators/camEditor.js` | Editor CAM strategií |
| `calculators/camSimulator.js` | Náhled obrysů obrábění |
| `calculators/contourOffset.js` | Offset kontur pro obrábění |
| `calculators/cam/residualTracker.js` | Model ZBYTKU se znalostí pořadí obrábění (polygony, `StockModel`). Strategie si vede levné výškové pole `cutFloorTab`; to ale neumí TUNEL — když zanoření/dojezd podjede pod stojícím materiálem, srazí celý sloupec na hloubku tunelu (změřeno 11–14 mm na `part-8` a `holder-casting-slanted-face`). |
| `calculators/cam/residualHolder.js` | Hlídání DRŽÁKU proti modelu zbytku (za příznakem `orderAwareHolder`). ZAPOJENÉ je `holderAreaAlongResidual` — nejhorší vnoření držáku podél VJEZDU zákroku, s odečteným vlastním řezem; tím se řeší zbylá vada nálezu 09 na `part-8`. `makeResidualClamp` (ořez Z-intervalu, shodné rozhraní jako `clamp` z `makeHolderClamp`) je otestovaný, ale NEZAPOJENÝ — jeho místo v `applyHolderClamp` bylo změřeno a zamítnuto |
| `calculators/cam/gcodeSync.js` | Pravidlo, kdy se po změně nastavení přepíše PROGRAM (`S.manualGCode`) a kdy jen NÁHLED — viz „CAM: náhled × program" níže |
| `calculators/thread.js` | Parametry závitů |
| `calculators/threadData.js` | Data pro generování závitů |
| `calculators/roughness.js` | Povrchová kvalita |
| `calculators/cutting.js` | Řezné podmínky |
| `calculators/tolerance.js` | Mezní údaje |
| `calculators/vkContour.js` | Editor VK (Volná kontura, FK-styl) – `renderVkTab()` (HTML) + `initVkTab(container, { picker })` (skládání G111/G11/G2/G3 syntaxe + volání vkSolver při vkládání prvku); okno staví `dialogs/combinedModal.js`. Bez DOM závislostí, aby šly čisté funkce testovat ve vitest `environment: 'node'`. `insertElementFromForm()` (uvnitř `initVkTab`) hlídá R vs. tětivu i pro oblouk se ZCELA známými souřadnicemi cíle (ten neprojde solverem – ten se volá jen na nedořešené prvky ve `pendingQueue`) – bez toho by `vkArcInWorld()` nesestrojitelný oblouk potichu nakreslil jako rovnou čáru. Kontrola je omezená na `pendingQueue.length === 0`, protože s nedořešenými prvky ve frontě `refPoint()` ukazuje na bod PŘED jejich dopočtem, ne na skutečný start tohoto oblouku |
| `calculators/vkPreviewRender.js` | Kreslení VK náhledu na CAD plátno (`bridge.renderVkPreview`) + ⤢ přizpůsobení pohledu (`bridge.fitVkPreviewView`) + čárkovaná nápověda tečného napojení (`drawTangentHint`). Oddělené od vkContour.js kvůli importu `canvas.js` |
| `calculators/vkNormalize.js` | Srovnání a kontrola VK zápisu: `normalizeVkLine/Text` (lidský zápis → kanonický, korektní řádek zůstane beze změny, řádek s chybou se nepřepisuje) + `issues` (`error`/`warn`, číslo řádku). `parseVkLine` ho volá na každý řádek, `commitVkToDrawing` a ⇄ Konvertovat se při `error` zastaví. Bez DOM (jen `renderVkIssues(box, text)` dostane element) |
| `calculators/vkCommit.js` | „📥 Vložit do výkresu" (`bridge.commitVkToDrawing`) – VK syntaxe → běžné objekty `line`/`arc` v `state.objects`. Čistá část `vkSegmentsToDrawObjects()` je bez DOM i bez `state` zápisu, takže jde testovat samostatně |
| `calculators/vkHelp.js` | Nápověda VK – přehled syntaxe a typových kombinací, líně vykreslená v editoru |
| `calculators/vkSolver.js` | Čistá geometrie pro dopočet „?" ve VK: roh dvou přímek/kuželů (kat. 1), jeden tečný oblouk daného R – 2 i 3prvkový řetězec, plus oblouk jako první prvek fronty přes `tangentArcEndOnRay()` (kat. 2), esíčko – dva tečné oblouky s daným bodem zlomu, nebo bez něj navázané na hotovou geometrii přes `twoTangentArcsFromDirection()` (kat. 3), netečné napojení na kružnici kolem VPOL (kat. 4); úsečka s PA a jednou souřadnicí konce dopočtená hned při vložení přes `solveAngleAndCoordinate()` (FK `FL X.. AN..`). Známá souřadnice u prvku bez PA je vždy jeho KONEC – `elementRay()` vede paprsek po ní, ne po kotvě. Počítá ve skutečné rovině **(Z, poloměr)**, viz níže. `chooseSolution()` je společné pravidlo výběru mezi víc řešeními (VPOL1/VPOL2, nebo auto při rozdílu ≥ `AUTO_PICK_MIN_RATIO`) |

### CAM: poháněné nástroje (`cam/live/`)

Vrtání a frézování poháněným nástrojem (osa C / SPOS / TRANSMIT) je mimo
soustružnickou pipeline — samostatná složka, `camSimulator.js` ji jen zavolá
(`initLiveTools`), `sim/drawCanvas.js` po vykreslení řezu volá `liveAfterDraw`.

| Soubor | Účel |
|--------|------|
| `live/liveModel.js` | Operace (`S.params.liveOps`), nastavení výstupu (`S.params.live`), pozice děr, dráha frézy (`millMoves`), kontrola zadání. Bez DOM |
| `faceView/faceReference.shoulderZs(…, withStock)` | Rozsah a značky posuvníku čela i přes konce polotovaru (`faceBar`, `faceView.setFaceZ`; CAM `liveCut.liveProfile` → `lo` / `hi` / `zsAll`, válcový polotovar z `stockFace` / `stockLength` jako `cylStock`); bez `withStock` jen hotová kontura (výchozí čelo, `materialSpan`) |
| `live/liveGcode.js` | `buildLiveBlock(prms)` → řádky bloku pro Sinumerik / Fanuc / Heidenhain, režimy `spos` / `caxis` / `transmit`, cykly × rozepsané pohyby. Bezpečná poloha vždy `G0 X` a pak `G0 Z` (ne šikmo — od čela zleva by vedla skrz díl); frézování přes osu C na Fanuc / Heidenhain píše úhel spojitě (bez skoku 360° → 0° v G1), Sinumerik `C=DC()`; posuv každého G1 X C = F · L(ΔX poloměrem, ΔC°, ΔZ) / L(mm) (stupně jako mm — Sinumerik `FGROUP(X, Z, C)` … `FGROUP()`). Tříska `op.chipMode` ('clear' / 'break', `chipBack`): CYCLE83 VARI 1 / 0, rozepsaně vyjetí × odskok, Fanuc G83/G87 jen poznámka (parametr RTR) |
| `live/liveMarkers.js` | Značky `>>> / <<< POHANENE NASTROJE`, vložení/náhrada/odebrání bloku v programu. Bez importů (čte ho parser) |
| `live/liveFaceView.js` | Pohled na čelo (řez v rovině Z, polotovar, značka C0 / +C podle kalibrace, díry), kroky přehrávání |
| `live/liveCut.js` | Řez v rovině Z: kontura / polotovar CAM → objekty CAD (x = Z, y = poloměr; oblouk = `arc`) → `profileAtZ`, `viewRadii`, `sectionAt`, `shoulderZs` z `faceView/faceReference.js`; značka řezu v řezu |
| `live/liveCutBar.js` | Lišta řezu v panelu (Z, posuvník s přichycením, strana pohledu, ⇥ Vrtat odsud → `api.startHere` = Z čela operace do čela) |
| `live/liveFaceNav.js` | Zoom (kolečko, pinch) a posun pohledu na čelo, dvojklik = vycentrovat; stav `{ zoom, panX, panY }` čte `drawFaceView` |
| `live/liveSection.js` | Díry v řezu na hlavním plátně jako v nárysu CAD: do čela ve výšce y = r·sin C (`faceSpans`; C 0°/180° na ose), do pláště sklopené (C 0°…180° nad osu, jinak pod — `lowerAngle`); se stavem obrábění vybarví úběr do dosažené hloubky |
| `live/liveCadSync.js` | Přenos děr a drážek z CAD sám při otevření CAM (`initLiveTools` → `cadSyncOps`): stejná cesta jako 📥 Z CAD, mění se jen při rozdílu geometrie (`cadOpsSignature`), bez kresby v CAD nic |
| `sim/drawLowerHalf.js` | Spodní polovina řezu (kontura `calc.worldPoints` a obrys polotovaru zrcadlené x → −x), když jsou operace poháněných nástrojů; volá `sim/drawCanvas.js` před vrstvou live |
| `live/liveMachining.js` | Simulace obrábění: `buildLiveTimeline` (body dráhy středu nástroje s reálným časem — posuv, rychloposuv `feedRates.rapidFeedMmMin`, natočení C, kroky vrtání, prodleva; operaci s chybným zadáním `liveOpProblems` přeskočí stejně jako NC blok), `liveStateAt` (nástroj, hloubky děr `op:díra`, stopy frézy, hotové operace), `createLivePlayer` (čas × `S.simSpeed`, rAF). Návrat při krokovém vrtání 0,3 mm nad dno jako NC `explicitDrill`. `livePanel.sync()` z `liveAfterDraw` naváže obrábění na konec soustružení (`S.simProgress` → 1 během přehrávání); dojel-li program, ▶/⏸ přehrávače dole (zachyceno v capture fázi) přehrávač vrtání pozastaví / pustí, nerestartuje program. `liveStateAt` vrací i `opSpan` (čas aktivní operace) |
| `live/liveSection.js` (průmět) | `sectBase(prms)` = úhel pohledu na čelo, který v řezu míří k +X (soustruh 90°, karusel 0° — jako nárys CAD), `sectHeight(a, r, base)` = r·cos(a − base), `lowerAt(a, base)`; `faceSpans(op, rot, base)`, vrták v řezu a dráhy (`liveNcSync.livePathSegments`) počítají stejně |
| `live/liveNcSync.js` | Přehrávání bloku: `liveCodeLine(lines, ops, mach)` → řádek G-kódu (blok číslovaný `[k]` přes vybrané operace; vrtání: `mach.step` 0 = najetí → řádek „díra n", v díře řádek cyklu, rozepsaně k-tý řádek pohybu díry podle `step` / `holeSteps` z `liveStateAt` — řádky navíc na začátku = najetí k plášti; frézování = poměr času na řádcích pohybu), `showLiveCodeLine` (třída `cam-sim-code-active` + posun editoru a „4 řádky" přes `deps.renderCodeMini` z camSimulator — ten je na stropu velikosti, proto bez něj; `livePanel.liveBusy(S)` → `drawCanvas` `f.liveBusy` → drawToolpath nekreslí nástroj soustružení), `liveMotionText` (údaj nad časem), `livePathSegments` + `drawLivePaths` (dráhy středu nástroje v řezu jako drawToolpath: bezpečná X → Z odjezdu → poloměr → do hloubky, `S.showSimPath`). Volá `livePanel` přes `CTRL.nc` z `liveAfterDraw`, jen je-li blok v programu |
| `live/liveChecks.js` | Kontrola operací proti tvaru dílu nad `liveProfile(S)`: materiál v rovině Z = mezikruží (`faceReference.materialAt`), stopa díry / kapsy / drážky = rozsah poloměrů. `checkLiveOp` → `{ issues: [{ sev: 'error'\|'warn', text }], marks: Map(díra → závažnost), sev }`, `checkLiveOps` (pamatuje si poslední výsledek). Kontroly: stopa v materiálu čela, hloubka (skrz / vývrt / obvod), Ø pláště radiální díry, bezpečná vzdálenost a odjezd proti osazení. Bez DOM, NC výstup nemění |
| `live/liveDrillTools.js` | Vrták pro díry mimo osu: `magazineDrills` / `pickDrill` (slot `shape: 'drill'`, Ø = 2·radius), `drillCutData` (n z Vc, F = f·n), `autoDrillTools` (jen vybrané a `autoTool !== false`; jen T, název, otáčky, posuv — hloubku, Q, třísku, prodlevu a bezp. vzd. nechá operaci; edituje je řádek skupiny v `liveDrillUi` (`data-livefield`) = formulář 🛠 Operace, pole středové díry `.cam-drill-axis` jsou při `liveDrillFromCad` skrytá), `toggleLiveGroup` (první klepnutí = jen tahle skupina), `addCatalogDrills` (HSS z `isoDrills.js`; slot staví `magSlots._isoMagSlot` předaný ze simulátoru jako `deps.isoMagSlot` — cam/live nesmí importovat cam/sim); test `live-drill-tools` |
| `ops/drill.js` (díry z výkresu) | `liveModel.liveDrillFromCad(prms)` (vybrané operace poháněných nástrojů a `drillSource !== 'axis'`; část Frézování vždy) → `emitDrill` vydá `liveGcode.buildLiveBlock` + konec programu místo díry v ose, `drillHoleLoop` → null (díra v ose se nekreslí ani neodebírá); otisk CAM shodný (fixtures nemají `liveOps`) |
| `live/liveModel.js` (druh části) | Vrtání × Frézování (22. 10. 2026): `liveKindOf(op)` ('mill' jen `kind: 'mill'`, navrtání a závit patří k vrtání), parametr části `liveKind` ('drill' / 'mill', nastaví `machTabTool.pickDrill`). `liveRunOps(prms)` = pohled PROGRAMU — u části s vrtákem vrátí operace druhého druhu jako `enabled: false` (indexy drží), bez `liveKind` všechny. Čtou ho `buildLiveBlock`, `liveDrillFromCad`, časová osa a řez v `livePanel` (přehrávač, `machState`, `CTRL.nc`, pohled na čelo); výběr skupin (zápis `liveOps`) dál přes `getLiveOps`. Test `mach-surface-mill-tab` |
| `sim/machTabTool.js` | Záložka obrábění → nástroj (`syncLiveDrillTool` + hook `S._syncLiveDrill`: nástroj části = vrták první vybrané skupiny děr z výkresu; volá `livePanel.commit`, klik na Vrtání s vrtákem jde přes `pickDrill`): `machTabPlan` (keep / tool / part — soustružení s programem → nová část přes `handleAddOperation({ noConfirm })`; Vrtání × Frézování mají týž nosič vrták, rozliší je `liveKind` části), `machTabClick` (vrták podle děr z výkresu + 📚, Frézování = `pickDrill(ctx, 'mill')` — frézy z 📚, `liveKind: 'mill'`; bez frézování z výkresu jen přepne záložku; závitový nůž + `threadActive`, upichovák, zpět soustružnický nůž `S._turnSlot`; existující část operace / soustružení přepne čipem, `opPartIndex` podle druhu), hook `S._machTabClick` pro panel ◎. camSimulator jen předá `_applyMagSlot`, `handleAddOperation`, `_isoMagSlot` v ctx; testy `drill-from-cad`, `mach-surface-mill-tab` |
| `sim/machSurface.js` | Přepínač **◯ Vnější / ◎ Vnitřní** pod Zleva / Zprava (místo záložky Vyvrt.). Nemá vlastní stav — `surfaceInner(prms, tab)` čte parametr operace záložky: Hrub. i Hot. = `boreActive` (Hot. navíc `finishOnly` = jen dokončení v díře, `cam/ops/bore.js` + `cam/ops/boreFinish.js`, pravidlo 13), Upich = `partOffInner` (zápich v díře, ⊚ Čelní = `partOffFace` přes `surfaceMode`, `cam/ops/grooveFace.js`; `cam/ops/grooveInner.js`, pole `sim/paramsGrooveHtml.js`, tyč `grooveEnsureBar` v `sim/knifeSlots.js`), Závit = `threadExternal === false`; `SURFACE_TABS` = hrub, hot, upich, zavit. `attachSurfaceEvents`: Hrub. vnitřní = zapnutí vyvrtávání (předvrtání + tyč přes `boreEnsurePreDrill` / `boreEnsureBar`, zapamatuje vnější nůž do `S._turnSlot`), vnější = vypnutí + návrat vnějšího nože (`_applyMagSlot`); Závit = `threadExternal` + hloubka profilu + výměna nože. `programInner` = čip ◎ v souhrnu Obrábění. Pole vyvrtávání v Hrub. kreslí `sim/paramsBoreHtml.js` |
| `live/liveDrillUi.js` | Sekce „Díry mimo osu" v záložce Vrtání (`paramsMachiningHtml.js` vloží prázdný `.cam-livedrill`, obsah doplní MutationObserver; přepnutí na záložku otevře pohled; *Co vrtat* = `drillSource` cad × axis, jen operace `liveKindOf` 'drill', ➕ vrták z 📚) a sekce *Co frézovat* v záložce Frézování (`.cam-livemill`, operace 'mill', ➕ fréza z 📚, ✣ Frézovat = `S._machTabClick('frez')`), 🔩 Vyvrtat = `S._machTabClick('vrt')` (hook z `sim/paramsEventsGeneral.js`) + ▶ přehrávač; klepnutí v pohledu na operaci druhého druhu části jen poradí záložku. Výběr skupiny = `op.enabled` (`liveModel.liveOpOn`; NC blok, časová osa i řez nevybrané vynechají) — klepnutí v pohledu přes `liveFaceNav` `onTap` → `liveFaceView.faceViewHit`. Pod seznamem jediné místo **Výstupu NC** (`liveSettingsUi.settingsHtml` v `<details class="cam-livedrill-nc">`, změna `[data-g]` → `applySettingChange` → `commit`; rozbalení se při překreslení zachová) — pod pohledem na čelo je jen souhrn a odkaz `data-live="nc-settings"` |
| `live/liveProgram.js` | Ruční 📝 Zapsat / 🗑 blok v programu (textarea, událost `input`, jen poslední část), stav pro editor; `stale()` = operace Vrtání má v programu jiný blok než operace → `livePanel.sync()` přegeneruje (`deps.applyChange`); test `live-program` |
| `live/liveOpForm.js` | HTML karty a formuláře operace v editoru 🛠 Operace (chyby zadání + nálezy `liveChecks`, tečka nálezu u karty) |
| `live/livePanel.js` | Panel ◎ (řez → řez + čelo → ◉ jen čelo), Z↔ lišta, ⤢ maximalizace (třída `cam-live-max`, jen ručně — editor ji nezapíná, řez zůstane vidět), výběr operace = řez na její `zTop`, `startHere` (ne u `fromCad`, Z je z CAD), editor operací, zápis bloku přes textarea programu (událost `input` → stejná cesta jako ruční úprava, ↩ přes `pushHistory`) |

Pravidla: `gcodeParser.parseManualGCodeToPath` obsah bloku **přeskakuje**
(díra na rozteči by se jako X/Z pohyb rotačně „vyřízla" po obvodu) a
`gcodeSync.pathInputsKey` klíče `live*` vynechává (úprava děr nepřepočítává
dráhy soustružení). Části programu (`opParts.js`) je sdílí (`SHARED_PARAM_KEYS`)
— díry patří dílu, ne části. Testy: `tests/cam-live-tools.test.js`.

### CAD: bokorys — pohled na čelo (`js/faceView/`)

| Soubor | Účel |
|--------|------|
| `faceView/faceLayer.js` | Vrstvy čel (`isFace`, `faceZ`, `faceSide`, `faceCurrent`, společný `origin`), `profileObjects()`, `faceDrawingsLocal()` (vůči středu čela, se Z a stranou; bez pomocných kružnic `isAuxCircle` = čárkovaná/čerchovaná), stav ◎ (`faceViewMode`). Bez UI |
| `faceView/facePattern.js` | ◎ Rozmístění děr → „◎ Do čela": díry (plná čára, `dashed: false` i při aktivním Typu čáry) + roztečná kružnice (`dashDot`, `skipIntersections`) do aktuálního čela jedním ↩ (`holePatternObjects`, `drawHolesToFace`). Kalkulačky volají `bridge.drawHolesToFace` (registruje `faceView.js`, vypnutý bokorys zapne); Kr.pole v čele: klik do prázdna = střed, tažení / 2. klik = roztečná kružnice (náhled v `render/objects.js`) → `openBoltCircleCalc({ cx, cy, pcd })`. Díry nesou `holeDepth` |
| `faceView/faceDepth.js` | Hloubka děr čela: `holeDepth` { mode: `through` (+ přesah, výchozí 0,3·Ø + 1; `stock: true` = materiál dílu NEBO polotovaru) / `depth` / `z` } → číslo (`resolveHoleDepth`; skrz = `materialDepth` — první souvislý materiál pod stopou díry ve směru vrtání, `materialSpan` i se vzduchem před ním, `faceReference.materialAt`). `faceDrawingsForCam()` = `faceDrawingsLocal()` + díry přes `holeForCam` (`depth`/`depthTag`, `zTop` = první materiál za čelem, když čelo stojí ve vzduchu — hloubka se pak měří od něj; skrz vč. polotovaru přes `stockSpan` — polotovar PŘED rovinou čela se vrtá taky, `start` < 0 → `zTop` na povrchu polotovaru, `throughStock: true` → `liveChecks.materialProbe(prof, true)` díl ∪ polotovar) a drážky (úsečky) přes `slotForCam` (`zTop` = první materiál pod osou drážky); volá `cam/live/livePanel` při 📥 Z CAD, `liveFromCad` dělí díry podle Ø + hloubky. Pole v kalkulačce: `calculators/holeDepthFields.js` |
| `faceView/faceFrontView.js` | Díry čel v nárysu (volá `render/objects.js` hned po podkladu): skryté hrany tence čárkovaně + osa díry (`holeFrontLines`, `frontHoles` — v prvním materiálu za čelem `faceDepth.materialSpan`, hloubka / do Z přes `resolveHoleDepth` od roviny čela, díra bez `holeDepth` = průchozí; cache podle `objectsHash`). Výška díry = svislá souřadnice v bokorysu (karusel vodorovná). Spodní polovinu nárysu kreslí `state.mirrorPreview` (`render/mirrorFills.js` čarou originálu, bez objektů čel; hrany přes osu `render/mirrorEdges.js`; SNAP na zrcadlo, hrany i díry `render/mirrorSnap.refSnapObjects` → `canvas.snapPt`) — zapne ho `facePattern.drawHolesToFace` (soustruh), `faceReference` pak vede řez a lištu pod ni |
| `tools/faceHoleClick.js`, `calculators/singleHole.js` | Nástroj **Díra** (`faceHole`): klepnutí do bokorysu → okno ◎ Díra do čela (X, Y vůči středu čela, polárně `holePolar`, Ø, hloubka z `holeDepthFields.js`) → `bridge.drawHolesToFace` s jednou dírou. Na mobilu na výšku ▴ vedle něj sbalí řádky lišty nad Více (`js/toolbarCollapse.js`, CSS si vkládá sám; mimo `js/ui/` — tam moduly nesmí mít kód při načtení) |
| `faceView/faceReference.js` | Podklad pod objekty (volá `render/objects.js`): profil v rovině čela (`profileAtZ`; polotovar za řezem `viewRadii(…, stock = true)`), značka řezu v nárysu, promítací čáry, kříž se stupnicí, kóty Ø; `computeFaceOrigin()` (vždy vpravo), `shoulderZs()`; data pro SNAP (`faceSnapPoints/Edge`, volá `canvas.snapPt`) a `hideMainAxisLabel` (`render/axes.js`) |
| `faceView/faceCutDrag.js` | Tažení značky řezu v nárysu (myš + dotyk, zachycovací fáze na `#canvasWrap`, mimo rozkreslený objekt; mimo Výběr jen konce za polotovarem — `cutHit(…, endsOnly)`); zásah počítá `faceReference.cutHit`, Z nastavuje `faceView.setFaceZ` |
| `faceView/faceView.js` | Tlačítka ◎ (horní lišta + plovoucí u 🔢), tři stavy, čela (nové, smazání, `setFaceZ`), přesun kreseb čel (i ve snímcích ↩/↪) |
| `faceView/faceBar.js` | Lišta čela (výběr, ➕, 🗑, Z, posuvník — tažení vlastní obsluhou pointer událostí `rangeValueAt`, `touch-action: none`, strana) v `#canvasWrap` pod nárysem: poloha a měřítko po každém vykreslení (`faceReference.onFaceDrawn`) pod veškerou kresbou nárysu mimo kruh bokorysu, i ve vrstvě čela (`drawnBounds`), a pod řezem přes největší průměr (`faceCutGeom().spanMax` / `loMax` — poloha nezávisí na Z; pod osou prázdno → řez jen nad osou, `loMax` = přesah 10 px), na soustruhu posuvník lícuje s osou Z (`faceBarGeom`); akce dostane z `faceView.js` přes `initFaceBar` (bez cyklu) |
| `cam/live/liveFromCad.js` | Kresby čel → operace poháněných nástrojů (kružnice → vrtání, úsečka → drážka) se `zTop` a `faceDir` čela; díra se `zTop` (holeForCam) vrtá od něj, jiný zTop = zvlášť operace se Z v názvu. Název z výkresu nese `autoName` — při dalším přenosu se generuje znovu, ručně přejmenovaný zůstane |

Kresba čela je obyčejná vrstva, takže ukládání, ↩ i export fungují bez
zásahu. Z profilu ji vyřazují `stockTools._contourObjects()` (kontrola
kontury) a `fileIO.runCncExport()` (přenos do CAM, CNC kód). Zapnutý
bokorys = aktuální čelo je viditelné (ostatní čela skrytá). Skrytá čela
nevstupují do průsečíků (`geometry/intersections.js`) a skryté vrstvy se
nechytají do SNAP bodů. Čelo zleva (`faceDir: -1`) vrtá v CAM ve směru +Z
(`liveModel.faceOut`). Testy: `tests/face-view.test.js`, `tests/face-hole-pattern.test.js`,
`tests/cam-live-tools.test.js`.

### Kontrola NC programu před exportem (`calculators/ncCheck.js`)

`checkNcProgram(code, ctrl)` projde **text** hotového programu (ne geometrii,
tu hlídá `cam/sim/collisionWarnings.js`) a vrátí `[{level, line, block, msg}]`.
Komentáře (`;` a u Fanucu `( )`) a řetězce `T="…"` se před čtením zahodí,
adresy se berou jen bez písmene před nimi (`LIMS` ≠ `S`, `DIAMOF` ≠ `M`).
Bloky s pevným bodem a referencí (`G75`, `G28`, `G74`, `G53`) a cykly Fanucu
se jako pohyb dráhy nečtou. Neznámé konstrukce (cykly, podprogramy) se
nehlásí: falešný poplach by naučil okno odklikávat.
`confirmNcExport()` se volá v simulátoru před 💾 stažením a kopií do schránky.
Test `tests/nc-check.test.js` staví program ze skutečné hlavičky a konce
(`controlDialect.js`), takže změna hlavičky, po které kontrola začne hlásit
čistý program, test shodí. Nové pravidlo = nový případ v testu + řádek
v `docs/user-guide.md` (Kontrola NC programu před uložením).

### CAM: náhled × program (`cam/gcodeSync.js`)

V CAM simulátoru žijí **dvě dráhy vedle sebe** a každá se obnovuje jinak:

| | zdroj | kdy se obnoví | co z ní vychází |
|---|---|---|---|
| **NÁHLED** | `S._cachedCalc` z `calculate()` | když se změní jeho vstupy (viz tři úrovně níž) | šrafování hrubovacích průchodů, offsetová čára, mezní čáry |
| **PROGRAM** | `S.manualGCode` (řetězec) | jen při vědomé regeneraci | editor, export (`generateGCode` ho jen rozseká na řádky), **simulovaná dráha `simPath` a hlídání kolizí** |

Program se tedy sám nepřepočítává. Odtud dva stavy, které drží `gcodeSync.js`:

- **`S.gcodeDirty`** — v programu je ruční zásah (textarea, CAM Editor, tažení
  uzlů dráhy, Prodl/Ořez, poznámka z CAD). Takový program **nikdy nepřepíše
  automatika**; jen „🔄 Dráhy", a to se předtím zeptá. Příznak se ukládá
  s programem (localStorage, `.camprog`, záznam části, poznámka na výkrese) —
  jinak by ochrana zmizela při první cestě přes CAD nebo po restartu.
- **`S.gcodeKey`** (`pathInputsKey`) — otisk vstupů, ze kterých program vznikl.
  Nesedí-li s aktuálním, jsou dráhy **neaktuální** a „🔄 Dráhy" to hlásí
  puntíkem. **Nic z `S.params` z něj není vyňaté** — `toolTipMirror` vyňatý byl
  („kosmetika náhledu"), ale od migrace na geometrické knihovny ho čte
  `buildInsertProfileSegments` → `insertWorldLoop` (úběr, validátor, držák,
  mezní čáry). Na tomhle otisku stojí i `calcCacheKey`, takže vynětí navíc
  znamenalo, že se po přepnutí NEPŘEPOČÍTAL ani plán. Měřeno na fixture
  `part-19-face-tilted-insert` (viz CHANGELOG 6. 9. 2026). Vyjímat parametr
  z otisku proto jen tehdy, když je doložené, že do geometrie nevstupuje.

**Jediné pravidlo obnovy** (`decideChange`, v panelu obálka `applyChange()`):
program se přegeneruje sám jen když **(a)** by změna jinak nebyla vidět — běží
nebo se mění *cyklový režim* (závit / upich; ty nemají vlastní náhled drah) —
**a zároveň (b)** program není `dirty`. Jinak se překreslí jen náhled.
`applyChange({ cycle: true })` předává změna samotného režimu (zapnutí/vypnutí
závitu, naklikání/zrušení upichnutí), kde se (a) posuzuje podle toho, že se
režim mění, ne podle toho, jestli je zrovna zapnutý.

#### Tři úrovně výpočtu náhledu (`fullUpdate()`)

Plán dráh stojí na reálném díle přes sekundu a `fullUpdate()` volá čtyřicítka
míst v panelu, takže se ROZHODUJE, kolik práce je potřeba:

| kdy | co se počítá | měřeno (part-11) |
|---|---|---|
| vstupy náhledu beze změny (`S._calcCacheKey`) | nic — jen se obnoví stopa programu | 0,3 ms |
| `previewDeferred()` — dráhy nejsou přepočítané (puntik u „🔄 Dráhy“) | `calculate(false, true)`: vše kromě hrubovacích průchodů | 49 ms |
| jinak (`recalcNow()`) | celý plán | 786 ms |
| tažení bodu na plátně | `calculate(true)` — jen kontura a polotovar | 1 ms |

- **Klíč keše není `pathInputsKey`.** `calcCacheKey()` přidává `S.operations`
  a naopak vynechává TEXT PROGRAMU: plán na něm nezávisí, vzniká z něj jen
  simulovaná stopa (`computeSimPath()` v `calculatePipeline.js`), která se
  při trefe v keši obnoví zvlášť. Bez toho by každé „🔄 Dráhy“ počítala
  plán dvakrát (jednou pro emisi, podruhé v následném `fullUpdate()`).
- **Každý zápis do `S._cachedCalc` vede přes `recalcNow()`** (nebo nastaví
  `S._calcCacheKey = null` u lehkého výpočtu při tažení) — jinak by v keši
  zůstal výsledek, který otisku neodpovídá.
- **Memoizace uvnitř `calculate()` byla zkoušena a zamítnuta** (27. 8. 2026):
  `pathInputsKey` nepokrývá všechny vstupy plánu a diagnostické seamy
  (`globalThis.__…`) se plní až za běhu — rozbila 9 souborů testů. Keš
  proto žije v PANELU, kde je výsledek jen náhled, ne v pipeline.

> **Nové ovládací prvky panelu volají `applyChange()`, ne `fullUpdate()`.**
> Dřív si to řešil každý po svém — „Booleovské hrubování" a „Hrubovat po
> regionech" program bez ptaní přepisovaly, zatímco stejně strategické
> „Čelně/Podélně" ne. Regenerace nezapisuje do historie a `saveState()` ji hned
> uloží, takže ruční úpravy mizely nenávratně.

Testy: `tests/cam-gcode-sync.test.js`.

### VK: jednotky osy X (past, na kterou pozor)

`vkSolver.js` počítá ve **skutečné rovině (Z, poloměr)** – R, PR i vzdálenosti
v něm znamenají reálné milimetry. Je to táž konvence jako ve zbytku appky
(CLAUDE.md: *„interně vždy poloměr, převod jen na hranici UI"*).

Převod dělá výhradně `vkContour.js`:

| kde | co | čím |
|---|---|---|
| formulář → solver | zobrazované jednotky → poloměr | `toSolverX()` = `inputX()` |
| solver → text/hláška | poloměr → zobrazované jednotky | `fromSolverX()` = `displayX()` |
| surový text G-kódu | uvnitř funkce si převod udělá volající | `inputX()` / `displayX()` na místě (`tangentPointOnRay`) |

**Historie:** solver dřív dostával X jako *průměr* a každá funkce s kruhovou
geometrií si ho měla sama vydělit dvěma. `intersectRayCircle` (kat. 4) to
dělala, tečná rodina (kat. 2/3) ne – osa X tam byla proti Z a R roztažená 2×,
oblouk tedy elipsa a dotykové body mimo. Rovina s neeuklidovskou osou X je
past, na kterou musí pamatovat každá nová funkce, takže se v solveru žádná
nepoužívá. Pokud přidáváš do `vkSolver.js` cokoli s poloměry nebo délkami,
**nic nepůlíš** – čísla už jsou fyzická.

### VK → geometrie výkresu

```
VK syntaxe → buildVkPreviewData() → segmenty { start, end, radius, direction }
           → vkSegmentsToDrawObjects()   (vkCommit.js – převod os a jednotek)
           → pushUndo() 1× → state.objects.push() → calculateAllIntersections()
```

Pravidla, na kterých ta cesta stojí:

- **Žádný `isVk` příznak.** Jakmile je prvek ve výkresu, je to obyčejný
  objekt `line`/`arc` – průsečíky, trim/fillet, DXF, CAM i export G-kódu
  fungují bez dalšího zásahu. Zpětná cesta „objekt → VK zápis" neexistuje.
- **Jeden `pushUndo()` na celou konturu** (jako `addPolylineAsSegments()`).
  `addObject()` se schválně nepoužívá – dělalo by undo snapshot a přepočet
  průsečíků pro každý segment zvlášť.
- **Nekomituje se** `type: 'ray'` (konstrukční paprsky G111/G0 s PA jsou
  pomůcka, ne geometrie), rozepsaný `isDraft` prvek z formuláře a nulové
  segmenty (úvodní `G0` = najetí na start).
- **Syntaxe s `?` se odmítne.** `buildVkPreviewData()` by nedopočtený prvek
  sbalilo na nulový segment a ten by z výkresu tiše zmizel – uživatel se
  místo toho pošle na „Konvertovat na ISO G-kód".
- **Oblouk se konstruuje až ve world souřadnicích** (`vkArcInWorld()` ve
  `vkContour.js`, sdílené s náhledem). R je v G-kódu skutečný poloměr;
  v rovině řešiče (X = průměr) by po převodu vyšla elipsa. `G2 → ccw:false`,
  `G3 → ccw:true` – stejně jako `parseGcodeToObjects()` v `storage/fileIO.js`.

### VK: kreslení klikáním (`state.tool === 'vkDraw'`)

Tlačítko **✏️** v záložce VK zapíná režim, kde klik do výkresu rovnou vloží
prvek. Je to **plnohodnotný nástroj CADu**, ne paralelní odběr kliku:

```
mousedown / tap → handleCanvasClick()  (events.js, resp. touch.js)
                → case 'vkDraw' → bridge.vkDrawPoint(wx, wy)
                → addPointFromCanvas() (vkContour.js, uvnitř initVkTab)
                → worldToVk() → pole X/Z → insertElementFromForm()
```

Proč nástroj, a ne druhý „nabitý" odběr jako 🎯 (`dialogs/canvasPick.js`):

- odběr kliku běží na události `click`, kdežto nástroje na `mousedown` –
  jeden klik by tedy zapsal bod do VK **a zároveň** nakreslil aktivním
  nástrojem. Jako nástroj je VK kreslení s ostatními vzájemně vylučující.
- dotyk, snap, ESC, přepínání z toolbaru i stavová lišta fungují zadarmo
  (`touch.js` volá tentýž `handleCanvasClick`).

Drátování a úklid – režim nesmí přežít okno, jinak by klikání nemělo kam psát:

| kdo | co dělá |
|---|---|
| `bridge.vkDrawPoint` | zapíše bod; registruje `initVkTab`, ruší `destroy()` |
| `bridge.vkDrawUndo` | krok zpět (⌫ v `events.js`, ➖ v okně) – `dropLastVkElementLine()` + resync řetězu z textu |
| `bridge.updateVkDrawButton` | sync tlačítka ✏️ se skutečným nástrojem; volá se z `renderAll()` (a `setTool()` končí `renderAll()`, takže tlačítko drží krok i při přepnutí z toolbaru) |
| `bridge.setTool` | `ui.js` – `vkContour.js` nemůže `ui.js` importovat (cyklus přes `combinedModal.js`) |
| `combinedModal.js` | přepnutí na záložku 🔢 → `stopDrawMode()` |
| `initVkTab().destroy()` | zavření okna → zpět na `select` + odregistrování bridge |
| `events.js` (ESC) | `vkDraw` → `select`, stejně jako `deleteObj`/`copyPlace` |

Syntaxi obou cest (✏️ i tlačítko ➕) skládají společné čisté funkce
`vkElementCommand()` (G0 pro první prvek, pak G11 / G2 / G3),
`vkChainHasElements()`, `buildVkElementLine()` a pro krok zpět
`dropLastVkElementLine()` – testy `tests/vk-draw-mode.test.js`.

**Gumová čára** je schválně rozdělená na dva kusy: `vkContour.js` publikuje
do `state.vkPreview.rubber` jen *nastavení* prvku (typ / směr / R) a dělá to
v `updateVkDrawButton()`, které volá `renderAll()`. Konec čáry si bere
`vkPreviewRender.js` ze `state.mouse` až při kreslení – `renderAll()` běží
při každém pohybu myši, takže čára jede s kurzorem, aniž by se kvůli ní
přepočítával celý náhled kontury (`buildVkPreviewData()`).

Krok zpět **nesmí sáhnout na `Ctrl+Z`**: globální UNDO patří výkresu
(`state.objects`), kde VK před „📥 Vložit do výkresu" nic nemá. Po odebrání
řádku se stav řetězu (`lastPoint`/`startPoint`/`chainStarted`) dopočítá
zpátky z textu (`syncChainFromCode()`), jinak by další klik navázal na bod,
který už v syntaxi není.

### CAM pipeline: Roughing/Finishing

1. Vyber profil (polyline) nebo definuj geometrii
2. `buildMachinableContour()` – připraví obráběný obrys
3. `calculateAllIntersections()` – přepočítá průsečíky
4. CAM strategie (`calculateRoughing()`, `calculateFinishing()`):
   - Rozdělí na úsečky/oblouky
   - Vytvoří traversy a řezné dráhy
   - Vrátí `contours: Contour[]` s `segments: Segment[]`
5. `gcode.js` / `sinumerikHub.js` – převede na NC program (subprogramy, hlavičky)

`calculators/contourOffset.js` – offset kontury pro zajištění rozměrů.
`calculators/camEditor.js` – editor CAM strategií.
`calculators/gcodeEditorShared.js` – kód společný CAM Editoru a CNC Editoru
(`cncEditor.js`): slovníky G/M kódů, zvýraznění syntaxe, ukládání, výchozí
hlavička, předpony sražení/zaoblení dle řídicího systému a `convertCornersToPaths`.
Rozdíly editorů se předávají volbami (CNC: X jako průměr, I/K, karusel/flip
→ G2/G3, čísla bez nul); test `tests/gcode-editor-corners.test.js`. Oprava
sdíleného chování patří sem, ne do jednoho z editorů.
`calculators/gcodeCoordConvert.js` – přepočet G90 ↔ G91 (tlačítko G90/G91)
pro oba editory; editor předá R-parametry z parseru (`getParamContext()`).
CNC Editor volá s `{ compact: true }` (G90/G91 jen při změně, zhuštěný zápis
z 3. 10. 2026), CAM Editor bez něj. Test `tests/gcode-coord-convert.test.js`.
`calculators/gcodeEditorHeader.js` – menu „Hlavička" obou editorů: HTML
formuláře, čtení formuláře do `headerCfg`, řádky hlavičky podle řízení
(Sinumerik STOPRE/LIMS, Fanuc T0101/G50 S, Heidenhain T.. M6) a vložení za
úvodní MSG. Modal, undo a `headerCfg` drží editor. Test `tests/gcode-editor-header.test.js`.
`calculators/gcodeEditorParser.js` – `CNCParser` (⚠ kontrola programu) a
`defaultParserConfig()` pro oba editory. `{ drawChecks: true }` (CNC Editor)
přidá kontroly pro kreslení: zděděné G0, oblouk bez R/I,K, osa dvakrát
(`checkModalMotion`) a položky arcFit/contJump/negX/tangency, které čte editor.
Bez nich (CAM Editor) se kontroly nespustí. Test `tests/gcode-editor-parser.test.js`.
`calculators/cncEditorHtml.js` – HTML šablony CNC Editoru (okno, rychlá lišta,
menu, kreslicí nástroje, text lišty řídicího systému); na stav editoru nesahají.
`calculators/camSimulator.js` – simulátor obrysů obrábění (`openCamSimulator`,
~8 400 ř. — orchestrace: `draw()`, event-handlery, UI editoru/parametrů/
zásobníku nástrojů + tenké wrappery `calculate()`/`generateAutoGCode()`/
`roughingKey()`/`convertGCodeControlSystem()` delegující do modulů níže).
Výpočetní jádro i čisté helpery jsou vytažené do `calculators/cam/`:

| Modul | Účel |
|-------|------|
| `cam/gcodeCollapse.js` | Post-úprava emise: slévá navazující přímé bloky do jednoho (nájezd + řez + doběh po jedné přímce = jeden `G1`). Na geometrii nesahá, každé sloučení ověřuje dopočtem polohy |
| `cam/calculatePipeline.js` | Výpočetní jádro `computeCalculation(S, …)` (bývalé `calculate()`) + `roughingKey`/`getRoughingOperations` — z kontury/parametrů staví dráhy, offsety, hrubovací průchody a simPath |
| `cam/gcodeEmit.js` | Emise G-kódu `generateAutoGCode(S, calc)` — po rozdělení podle operací už jen SDÍLENÉ EMISNÍ PROSTŘEDÍ: dva modely „kde je materiál", bezpečné rychloposuvy, `emitDescendX`/`emitBodyX`/… Vlastní operace volá z `ops/` (`thread`, `partOff`, `roughEmit`, `finishEmit`); dialekt řídicího systému reexportuje z `controlDialect.js`. Dojezd „bez schodků" ořezává na hranu materiálu `trimLeadOutToStock` — u kulaté (klíč `leadOutTrimNoseCircle`) podle celé kružnice nosu, jinak podle sloupce pod středem |
| `cam/camMath.js` | Základní geometrické primitivy (úsečka/oblouk, průsečíky, segmentové helpery) sdílené napříč CAM |
| `cam/contourBuild.js` | Pipeline "obráběné kontury" — `buildMachinableContour`, mosty/ořez smyček, `normalizeContourDirection`, `trimAndRemoveLoops` |
| `cam/gcodeParser.js` | Parsování ručního/importovaného G-kódu zpět na dráhu/konturu (včetně modálního F/S a G94…G99 do bodů dráhy) |
| `cam/feedRates.js` | Reálné rychlosti pohybu [mm/min] — otáčky v daném ⌀, posuv, rychloposuv, odhad času (`pathTimeSeconds`), ubíhající čas (`buildTimeProfile`/`elapsedAtProgress`) a posun přehrávání strojním časem (`advanceAlongPath`) |
| `cam/insertPreview.js` | Kreslení destičky + držáku (dialog "🔪 Geometrie") a HTML pole tvaru nástroje. Dva obrysy: `buildInsertProfileSegments` = ŘEZNÁ ČÁST (u polygonu trojúhelník špičky) — z ní žije výpočet (`insertWorldLoop`: úběr, `insertReachZ`, mezní čáry, odečet od kolize držáku); `buildInsertOutlineSegments` = CELÁ destička (kosočtverec/čtverec, u ε 60° trojúhelník, s R ve všech rozích; řezná část má na koncích hran ostré rohy a kreslí se oříznutá celým obrysem) JEN pro kreslení (simulace, Geometrie, 📐 CAD) — u závitového trojúhelník se zubem v každém rohu, hrana `threadingInsertEdgeMM(prms)` podle kódu destičky (11/16/22/27ER/IR, jinak `THREADING_INSERT_EDGE_MM` 16) (`threadingToothSegments` = pracovní zub), výpočet závitovou destičku nebere (`buildInsertProfileSegments` → `[]`); kreslí `drawPolygonInsert` / `drawThreadingInsert`. Zadní půlku do výpočtu nedávat: neřeže a sedí v držáku — jako řezná část pohnula `part-19` (měřeno 30. 9. 2026) |
| `cam/toolSlotPreview.js` | Náhled nože ze zásobníku (👁 Ukázat) — slot → `S.params` tvar (`paramsFromMagSlot`) + read-only okno nad `drawInsertAndHolderPreview` |
| `cam/camToolPicker.js` | Sdílená geometrie nástroje pro knihovnu nožů/zásobník (`getCamToolGeometry`/`applyCamToolGeometry`) |
| `magazineDefaults.js` (mimo `cam/`) | Výchozí nože 🔧 Zásobníku = ISO nože z katalogu (`ISO_DEFAULT_SET`, `isoDefaultKnives()`, vždy ruka R; dávají se jen do PRÁZDNÉHO zásobníku — první spuštění, reset; poslední nůž nejde smazat) + `migrateLegacyMagazine()`: v uloženém zásobníku nahradí NA MÍSTĚ staré nože z `DEFAULT_TOOL_MAGAZINE`, které mají nezměněnou geometrii (`sameKnifeGeometry` — bez řezných podmínek a ruky), shodné kopie nových nožů odebere a vrátí mapu indexů (camSimulator podle ní přenese aktivní slot, dokončovací nůž a části). `DEFAULT_TOOL_MAGAZINE` (cam/camToolPicker.js) je od 6. 10. 2026 jen historická reference — bere z ní `cam_sweep` a migrace, NEMĚNIT |
| `knifeThumb.js` (mimo `cam/`) | Malý SVG náhled nože (`knifeThumbSvg(prms)`) pro seznamy — 📚 katalog i řádek 🔧 Zásobníku (slot přes `paramsFromMagSlot`). Kreslí z týchž dat jako CAM: `buildInsertOutlineSegments`/`buildInsertProfileSegments` a `holderProfileLoop` (vlastní obrys i náhradní obdélník), ruka a `knifeAngle` jako `drawInsertAndHolderPreview`; výřez = destička + vrcholy držáku v jejím okolí |
| `isoToolCatalog.js` (mimo `cam/`) | 📚 ISO katalog nožů — typy držáků ISO 5608 × dřík × destička ISO 1832 → `buildIsoKnife()` vrátí záznam 🧰 Knihovny s `tool` = celý nůž (CAM_TOOL_KEYS). Natočení destičky z κr (podélně `θ = 180 − ε − κr`, čelně F/K `θ = κr − 90`), obrys držáku parametricky: dřík b × l1 posunutý o f1, hlava od spojnice konců hran destičky (`buildInsertProfileSegments` FA–FB), ale o `HOLDER_GEOM.edge` = 1 mm od obou břitů dovnitř; úleva boku na straně hlavní hrany 3°, na straně obrobené plochy (za vedlejší hranou) `HOLDER_GEOM.relief` = 20° (v3; s 3° hlava kolidovala se schody po zanořování — PSBNR na dílu uživatele 4 → 0 kolizí), neutrální 3° obě strany; kulatá: lůžko 0,5 mm od kružnice. f1 se měří od zadní strany dříku ke ŠPIČCE (nos), u stylu B `F1_STYLE_B` (DSBNR 2525M12 = 22). Roh hlavy NA břitu (verze 1 do 6. 10. 2026) se dotýkal zbytku po předchozím průchodu → hlídání držáku zkracovalo průchody do pily; verze 1 zůstává jen pro `upgradeIsoHolderProfile` (pozná starý obrys podle kódu držáku + VBD a vymění ho — camSimulator to volá při otevření CAM, u nože z knihovny a při načtení .camprog). UI záložky je `isoCatalogPanel.js` (volá ho `toolLibrary.js`). Je to DATA + UI, kód drah se na něj neptá — proto žije mimo `cam/` (test oddělení plátků by v něm jinak našel `toolShape`). Hlídá `tests/iso-tool-catalog.test.js`: každá kombinace → uzavřený jednoduchý obrys mimo řeznou část |
| `isoThreadInserts.js` (mimo `cam/`) | Závitové laydown destičky katalogu: 11/16/22/27ER, částečný profil A/AG/N/Q 60°/55° (rozsah stoupání `pMin`–`pMax`) a plný profil Tr 30° / Acme 29° (jedno stoupání). `isoThreadTooth` = zub pro CAM (`toolTipFlat` = dno závitu u plného profilu, `toolLength` = bok do hloubky závitu), `THREAD_FIT` = které velikosti jdou do dříku (hrana ≤ b). `threadInsertFitsPitch(vbdCode, P)`, `threadInsertFitsSide` (ER vnější / IR vnitřní) a `isoThreadInsertHint(úhel, P)` používá `autoPickToolFor` v camSimulator (nůž mimo katalog = jen podle úhlu). Hlídá `tests/iso-thread-inserts.test.js` (zub dosáhne do hloubky pro `pMax`, pokrytí tabulek závitů) |
| `cam/camDefaults.js` | Výchozí CAM parametry (`_defaultCamParams`) |
| `cam/threadHelpers.js` | Závitování a upichnutí — sdílená geometrie |
| `cam/partOffReach.js` | Dosah čepele upichováku z OBRYSU držáku (kde se obrys rozšíří za šířku plátku + 0,15 mm) → varování v `calculatePipeline.js`, když je polotovar hlubší než dosah (např. MGEHR 2525-5 sahá ~20 mm). Bez nového klíče nástroje; obrys bez rozšíření dosah neomezuje. Katalogová lišta `GD` (`isoToolCatalog.js`, dosah 32–65) staví čepel do plného `tmax`. Hlídá `tests/part-off-reach.test.js` |
| `cam/camSimulatorDialogs.js` | Vlastní confirm/offset/add-move dialogy |
| `cam/camSimulatorStyles.js` | CSS simulátoru (injektováno přes `<style>`) |
| `cam/sim/` | Kousky UI simulátoru vyňaté z `camSimulator.js` (rozdělení podle `docs/plan-rozdeleni-cam-simulatoru.md`): stav `S` a akce simulátoru dostávají parametrem, v simulátoru zůstane import + volání. `autoStock.js` = 🎯 Auto-rozměr válce + výchozí obrys „Vlastní tvar". `sendToCanvas.js` = ✕ → „📐 Zachovat a přenést" (kontura, polotovar, konstrukční čáry a skrytá poznámka s programem zpět do CAD). `tangentLineModal.js` = modal „📐 Tečna pod úhlem z oblouku" („+" režim, klik na oblouk). `insertSegmentModal.js` = modal „➕ Vložit segment za bod" (🎯 Přebrat souřadnice přes sdílený `canvasPick.handler`). `collisionWarnings.js` = továrny `createCollisionValidation` (⛔ validátor drah v panelu, okno „Nástroj je v materiálu") a `createHolderGougeView` (oranžová/červená stopa vnoření držáku) — vnitřní stav (debounce, klíč cache, instance HolderGouge) drží továrna. Kód drah z `cam/sim/` nic neimportuje (hlídá `cam-insert-isolation`). `snap.js` = továrna `createSnap` (SNAP jako v CAD, přichytávání tažené mezní čáry, úhlový snap; `getStockPlanOutline` = obrys, kde končí rychloposuv, sdílený s kreslením). `gcodeNodes.js` = továrna `createGcodeNodes` (úprava drah v G-kódu: uzly/úsečky pod kurzorem, zápis souřadnic, smazání/vložení pohybu; `getGSegmentAt` testuje i `cam-path-pick-arc`). `hitTest.js` = továrna `createHitTest` (bod/úsečka/oblouk pod kurzorem, úchopy upichnutí, mezní čáry Z/X, `clientToWorldCam`). `guideLines.js` = továrna `createGuideLines` (konstrukční čáry: ruční + automatické mezní, offset o rádius plátku, ⊢ Prodl / ⊣ Ořez, vložení bodu na konec čáry). Pořadí továren v simulátoru: gcodeNodes → hitTest → guideLines → snap (každá dostává funkce předchozích). `codeMini.js` = ▼ „4 řádky" spodního panelu G-kódu (prošlý, běžící, dva další bloky; `miniLineIdx` + `renderCodeMini`, test `code-mini`). `programSanity.js` = uložený program se souřadnicí mimo rozsah stroje (> 10 m, pozůstatek chyby generátoru do 27. 8. 2026) se při otevření zahodí a přegeneruje, ručně upravený jen upozorní. `paramsPanelsHtml.js` + `paramsMachiningHtml.js` = HTML záložky ⚙ Parametry (horní sekce / Obrábění s podzáložkami), `materials.js` = předvolby materiálů. `paramsEventsGeneral.js` + `paramsEventsMachining.js` = události téže záložky (ctx se sestaví při každém vykreslení; pomocné `applyParamChange`/`applyShapeChange`/… zůstávají v simulátoru — `applyShapeChange` vyřezává ze zdroje test `shape-preset-knife`, přesune se s Fází 4). `magSlots.js` = čisté funkce slotů 🔧 Zásobníku (výchozí slot, slot z exportu / ISO katalogu, výchozí sada T1–T7, změna tvaru slotu) — obyčejné exporty, protože se volají už při načítání stavu. `knives.js` = továrna `createKnives` (změny parametrů nástroje — `applyParamChange`, `applyShapeChange`, záložka obrábění podle nástroje, přepočet po výměně — a sloty zásobníku závislé na stavu: nůž ⇄ S.params, nůž tvaru, `autoPickToolFor`, vyvrtávací tyč/předvrtání, `flushMagSlotEdit`; obě skupiny se navzájem volají, proto jedna továrna; test `shape-preset-knife` ji staví nad stubem). Od 13. 10. večer je rozdělená: `paramChanges.js` (změny parametrů) + `knifeSlots.js` (sloty), `knives.js` je jen skládá a vzájemná volání předává líně. `threadPicker.js` = 🧵 výběr závitu z databáze (`THREAD_PICKER_TYPES`, továrna se staví při otevření okna). `toolFiles.js` = nůž jako soubor (💾/📂 geometrie), 🧰 Knihovna nad aktuálním nástrojem, otevření 🔪 Geometrie, menu a „💾 Uložit aktuální nástroj"; `magazineDialog.js` = okno 🔧 Zásobník. `toolGeometryDialog.js` = okno 🔪 Geometrie (továrna se staví při otevření okna — okno a Zásobník se volají navzájem). `holderCadDraw.js` = „📐 Kreslit držák na CAD plátně" z okna Geometrie (stav okna sdílený přes `geomUi`). `geomPopups.js` = popupy okna Geometrie (sražení rohu, natočení destičky / nože, strana obrysu držáku). `magSlots.upgradeIsoHolders(S, slots)` = oprava starého obrysu držáku ISO nožů (volá se při načítání → v simulátoru hoisted obal `_upgradeIsoHolders`). `drawCanvas.js` = kreslení plátna (bývalá `draw()`, Fáze 5): převod svět → obrazovka a vrstvy v pořadí `drawStock.js` (mřížka, osy, polotovar s úběrem, díry, hranice posuvu) → `drawContour.js` (kontura, trasování, rušení destičky, konstrukční a offsetové čáry) → `drawToolpath.js` (průchody, dráha programu, upichnutí, nástroj při simulaci) → `drawOverlays.js` (body, profil, úseky, meze, výběr, SNAP); vrstvy si nic nepřepisují. V simulátoru zůstal hoisted obal `draw()`, který kontext skládá při každém kreslení (aktuální `let` proměnné tažení a hoveru). Testy UI: `tests/sim-ui-*.test.js` nad harnessem `tests/helpers/simUi.mjs` (happy-dom, záznam kreslení) |
| `cam/roughingStrategies.js` | Registr hrubovacích strategií (podélně/čelně/zleva/cik cak/kopírovací) — jen mapa klíč → generátor |
| `cam/ops/copyRough.js`, `copyRoughIndex.js`, `copyRoughChip.js` | ≈ Kopírovací (pravidlo 23): offsety k × ap stejným aparátem jako dráha na přídavek (`buildCopyOffset`, `passCtx.copyOffset`), dynamický zbytek plánovacího polotovaru (po každém kusu − zametení destičky), dotaz stopy/držáku proti zbytku přes mřížku hran (`LoopIndex`), strmé sjezdy po mezní čáře (`shadowSteep`), stoupající čela shora dolů (`risingFaces`, `faceEntry`), bodce ekvidistanty pryč (`dropFoldBacks`), držák (`trimHolder`, na výsledném kusu znovu stopou po blocích `holderSweepEnd`), tříska ≤ ap (`splitThickChip`, měří jako `perpChip` v kontrole pravidel); průchody `type: 'zigzag'` s `copyPass` (emise `zigzagEmit.js`) |
| `cam/offsetStockEnd.js` | Kontura končí na spodním konci polotovaru (karusel na stole) → offset hrubování se protáhne svisle pod polotovar, ať vrstvy nejezdí pod dílem vzduchem; dokončovací offset se nemění |
| `cam/ops/zigzagRough.js`, `zigzagReverse.js`, `zigzagFloor.js`, `zigzagEmit.js` | Cik cak: Podélně + vrstvy za hrbolem končící ve vzduchu obrácené (ze vzduchu ke stěně), spodek u hranice úseku cik cak, průchod `type: 'zigzag'` s hotovými pohyby `moves` (emise, náhled, zrcadlení) |
| `cam/inserts/` | Pravidla PLÁTKU podle tvaru (`parting`, `polygon`, `round`, `threading`, `drill`) + `index.js` s `getInsert(prms)`. Vrták zapíná klíče `footprintIsOutline` (stopa = přesný obrys), `holderAxial` (pouzdro v ose za vyložením), `canDrill`, `pointLengthZ` — ostatní plátky je mají vypnuté |
| `cam/controlDialect.js` | Hlavička/závěr programu a převod mezi Sinumerik/Fanuc/Heidenhain. Importuje jen `toolCall.js` (sám bez importů), aby z něj mohly čerpat i moduly operací (jinak cyklus s `gcodeEmit.js`). Viz „Dialekt řídicího systému" níž |
| `cam/toolCall.js` | Volání nástroje podle dialektu: Sinumerik `T="jméno" D1 M6`, Fanuc `T0505`, Heidenhain `T5 M6`. Číslo = slot zásobníku (`activeToolNumber(S)`), převod jméno ↔ číslo přes `S.toolMagazine` (`convertToolCallLine`) |
| `cam/arcSign.js` | `arcSignedR(seg, x1, z1)` — poloměr oblouku se znaménkem pro `CR=`/`R`: záporný nad 180° |
| `cam/ops/thread.js` | OPERACE závitování — `emitThread()`, celý vlastní program. Vícechodý (`threadStarts` n): K/F = zdvih n·P, chod k startuje o k·P dál proti směru řezu, smyčka přísuv → všechny chody; otáčky G97 ≤ rychloposuv / zdvih. `threadStartShift: 'spindle'` = start ze stejného Z s úhlem k·360°/n (Sinumerik `SF=`, Fanuc `Q` v 0,001°; Heidenhain → posun v Z), chody v obráceném pořadí (SF je modální → poslední SF=0). `controlDialect` převádí SF= ↔ Q |
| `cam/ops/partOff.js` | OPERACE upichnutí — `emitPartOff()`, celý vlastní program |
| `cam/ops/grooveChamfer.js` | `chamferFinishPath` — dokončení zápichu se sražením 45° (souřadnice u podél osy od boku A, d hloubka od povrchu; roh destičky po posunutých čarách); volá grooveWide i grooveInner |
| `cam/ops/grooveWide.js` | pravidlo 17 — vnější zápich širší než destička: `grooveWideActive`, `grooveWidePlan(prms, partOffGeom)` (zápichy vedle sebe, dokončení bok → dno → bok); volá `emitPartOff` |
| `cam/stockHole.js` | `stockHoleRadiusAt(loop, z)` — stěna díry v polotovaru části (null = u osy plno, Infinity = vzduch); zápich v díře a náběh vnitřního závitu |
| `cam/holeGrooves.js` | zápichy ve stěně díry: `groovesInChain`, `chainWithoutGrooves` — zápich v díře z výkresu a polotovar jeho simulace (vyvrtávání nakreslený tvar bere celý, vybrání vyhrubuje po mezní čáru) |
| `cam/ops/grooveFace.js` | pravidlo 19 — čelní (axiální) zápich (Upich + ⊚ Čelní, `partOffFace`): `grooveFaceActive`, `grooveFaceGeom(prms, stock)` (rozsah ⌀ a dosah čepele z jména nože `isoFaceGrooveFromName`, osové zápichy vedle sebe, sražení `chamferFinishPath`), `emitGrooveFace` (volá `gcodeEmit.js` před vnitřní větví). Insert klíč `bodySweepZ` (±1 = tělo destičky natočené do osy Z, `inserts/parting.js`) čte `materialRemoval.js` pro stopu nože |
| `cam/ops/grooveInner.js` | OPERACE zápich v díře (Upich + ◎ Vnitřní, `partOffInner`) — `grooveInnerGeom()` (díra z `boreGeom`, zápichy vedle sebe, kontrola tyče `boreToolReach`/`boreFits` + bližší strana tyče vs. dosah), `emitGrooveInner()` přímo ve skutečných souřadnicích (výjezd před ústí i za čelo polotovaru); pravidlo 13 |
| `cam/ops/barOverhang.js` | `barOverhangNote(prms, depth)` — hlášení vyložení tyče > 4 × ⌀ (⌀ = `holderWidth` vnitřního nože); volá bore, grooveInner, thread |
| `cam/toolRadialFlip.js` | `radialFlip(prms)` — zápich v díře a vnitřní závit (`grooveInnerActive`, `threadInnerActive`; `toolReachAlongZ` = přesah nástroje za špičku pro výjezd z díry): `insertWorldLoop`, `toolFootprint(Visual)` a `holderWorldLoop` překlopí nástroj v X (ostří ven, tyč k ose); `calculatePipeline` u něj vnější obrys nehrubuje ani nedokončuje |
| `cam/sim/grooveSim.js` | `simStockArgs(S, calc)` — polotovar MÍNUS díra (odlitek; nakreslené zápichy zaplněné stěnou) pro úběr, validátor a `HolderGouge` při zápichu v díře / vnitřním závitu; jinak beze změny. `grooveOutline(S)` = čárkovaný náhled zápichu (drawStock.js) |
| `cam/sim/grooveCad.js` | zápich v díře z výkresu: `groovesInChain` / `groovesFromDrawing` (schod ven → rovné dno → schod zpět v řetězu díry), `chainWithoutGrooves`, tlačítka ✏ Z výkresu (`attachGrooveCadEvents`) |
| `cam/boreContour.js` | Tvar díry pro vyvrtávání z výkresu: `splitBoreFromSegments` vyjme díru NAPOJENOU na čelo (uzavřený řez — ústí = bod na čele, odkud čelo jde NAHORU a druhý segment do dílu; díra = vše od ústí na té straně, dokud leží pod horní hranou čela) — volá ji `calculatePipeline` hned po stavbě segmentů, takže vnější hrubování díru vynechá (body kontury zůstávají, mizí jen segmenty). `boreChainFromState` = samostatný řetěz `S.borePoints` (sekce `DIRA_START…DIRA_END` přenosu: `storage/fileIO.js` `_findBoreChain` — řetěz jedním koncem na čele, celý pod hlavním profilem; `gcodeParser.parseContourAndStockGCode` → `bore`), jinak napojená díra. Hlídají `tests/cam-bore-contour.test.js`, `tests/cnc-export-bore.test.js` |
| `cam/ops/borePreDrill.js` | VYVRTÁVÁNÍ Z PLNÉHO (9. 10. 2026) — `preDrillPlan(S)` vybere vrták ze zásobníku (zvolený `borePreDrillSlot`, jinak největší ⌀ ≤ 2·(r stěny − přídavek X − 1) s přednostním dosahem na dno; `catalogDrillFor` = rada z 📚 katalogu), hloubka špičky = dno + přídavek Z, plný ⌀ L0 = o délku špičky výš (`drillPointLength`). `applyPreDrillPlan(S)` (volá computeCalculation) zapíše `borePreDiameter/Depth/Tip`, bez předvrtání `borePreTip` nuluje. `emitBorePreDrilled()` (volá generateAutoGCode hned na začátku) vygeneruje program VRTÁNÍ (`preDrillParams`, ops/drill.js beze změny) a VYVRTÁVÁNÍ a spojí je `mergePrograms` jako části „➕ Operace" (výměna nástroje, STOPRE). Simulace: `preDrillSplitIndex` (první bod za značkou části `VYVRTAVANI`) — camSimulator `preDrillPhase/inPreDrill`: úsek vrtáku ve skutečném světě (úběr `preDrillRemoval`, ⛔ validátor s parametry vrtáku, kreslení vrtáku), úsek tyče v zrcadle jen ze své části dráhy (`boreLocalIdx`). Test `cam-bore-predrill` |
| `cam/startCheck.js` | `startInMaterial(prms, calc)` — nástroj (destička/vrták + držák) v prvním bodě dráhy proti polotovaru i nakreslenému dílu (kontura); volá ho `runCollisionValidation` v camSimulatoru (okno `showStartPopup` + ⛔ v panelu, jen při přechodu mimo → v materiálu; ne u vyvrtávání — zrcadlový svět). Validátor kolizí start neviděl: jede po blocích a u odlitku čárou nezná materiál. Hlídá `tests/cam-start-check.test.js` |
| `cam/ops/boreFloor.js` | DNO DÍRY ČELNĚ — fáze za podélným vyvrtáním z plného (jen `boreBottomLeft` ≠ null a nástroj `canBore`; jinak se modul nevolá). `boreFloorState()` = zrcadlový svět: polotovar = zbytek POD prstencem `Lcut` (prstenec + kužel + pod dnem, stěna díry mimo polotovar — plánovací obrys by jinak vyráběl materiál v pásu vůle), kontura = celá díra až za osu; `roughingStrategy:'face'`, `respectInsertGeometry:false` (guardy ops/face/* modelují polovinu zrcadla a kužel by zkrátil průchody) nahrazuje tloušťka vrstvy ≤ mezera tělesa tyče (`boreBodyGap`, profil x) − 0,2 a mřížka `evenLayer` dosedající na offset dna; X max = osa. `boreFloorBody()` (tělo programu, volá ho emitBore přes ctx), `boreFloorSplitIndex()` + `boreFloorSim()` pro simulaci (camSimulator `borePhases`: každá fáze svůj zrcadlový svět). Hlídá `tests/cam-bore-predrill.test.js` |
| `cam/ops/bore.js` | OPERACE vyvrtávání — pravidlo 13: vnitřní = zrcadlo vnějšího v X. strana `s` (+1 zprava, −1 zleva: vnitřní svět je vždy hrubování zprava, zleva se navíc překlopí Z — `unmirrorBoreLine(…, s)`, `mirrorZLimits`); `boreGeom()` (zadání; nástroj s klíčem destičky `canBore` — polygon, kulatá; Dmin: `boreFits`, dosah tyče k ose `boreToolReach`), `boreMirrorContour/Params/State()` postaví zrcadlový svět (stěna díry od čela dopředu — bez čela, aby malý rε nejezdil v pásmu vůle; za dnem kontura za pásmem vůle uvnitř předvrtání, jinak dojezd „bez schodků" jede posuvem vzduchem), dokončení (`boreFinish`) = vnější dokončení v zrcadle s `finishingSlot: null`, ořez na dno díry pomocným X max (`rangeXMax = R_ref − r0 + rε`, hlášky „Rozsah…" se filtrují) a `clampRapidsToSafeRadius` (G0 v díře nejdál na rIn); `emitBore()` na něm pustí `computeCalculation` + `generateAutoGCode` (předané v ctx — žádný cyklus importů), vyřízne tělo hrubování (od `simIdx === 0` po závěr) a `unmirrorBoreLine` vrátí X (k·R_ref − X′) a G2↔G3; po překlopení hlídá protější stěnu díry. `boreMirrorSim()` = táž dráha pro simulaci (úběr, validátor, HolderGouge, ContourGouge v zrcadle; camSimulator `boreSimFor` + `boreRemovalView`, odebraná oblast `boreRemovedLoops`). Předvrtání se špičkou (`borePreTip`, ops/borePreDrill.js): tyč podélně jen do hloubky plného ⌀ — v zrcadle falešné dno `Lcut = L0 + přídavek Z`, polotovar o 1 mm dál (`boreStockDepth`); zbylé dno hlásí `boreBottomLeft`. Past (změřeno 9. 10. 2026): kužel jako polotovar „odlitek" v zrcadle + vypnutá zeď X max → průchody přes osu a za dnem díry — zrcadlo nezná druhou stranu díry. Hlídá `tests/cam-bore.test.js` |
| `cam/ops/boreCopy.js` | ≈ Kopírovací v díře (pravidlo 23, uvnitř): `boreCopyAvailable/Wanted` (Hrub. + ◎ Vnitřní, zprava i zleva, soustruh i karusel — zrcadlo nese `boreWorld`, aby `enforceInsertStrategy` na karuselu bez Po X nepřepnula na podélné; strategie přes `roughingKey`), `drawnStockLoop(S)` (nakreslený polotovar), `coredHoleProfile` (předlitá díra → profil {z, r} jako `roughedProfile` u jen dokončení — polotovar zrcadla `finishStockPoints`), `coredBarModel` (aktuální díra rozšiřovaná řezy pro kontrolu tyče v `emitBore`). `boreGeom(prms, chain, stockLoop)` vrací `cored: true`, r0 = nejužší místo předlité díry; zrcadlo dostane `roughingStrategy: 'copy'`. Hlídá `tests/cam-bore-copy.test.js` |
| `cam/roughingKey.js` | `roughingKey`, `mirrorsWorldZ`, `enforceInsertStrategy` (vyčleněno z calculatePipeline.js, který je dál vyváží) — aby se na druh operace mohl ptát i modul, který pipeline importuje (bez cyklu) |
| `cam/ops/drill.js` | OPERACE vrtání v ose — `emitDrill()` (rozepsaný G83/G73 cyklus, G97), `drillGeom()` sdílí UI |
| `cam/ops/drillExtras.js` | Navrtání (`drillSpot`) a vystružení (`drillReam`) díry v ose — `axisSpotGeom/axisReamGeom`, `emitAxisSpot` (navrtávák nahradí T hlavičky, pak T vrtáku), `emitAxisReam` (výjezd posuvem), `dwellLine`. Nástroje `cam/holeTools.js` (`isReamerSlot`, `isPlainDrillSlot`, `magazineReamers`), UI `cam/sim/axisHoleUi.js` |
| `cam/ops/drillTap.js` | Závit závitníkem v ose po vrtání (`drillTap`) — `axisTapGeom()` (závit k ⌀ vrtáku, hloubka, závitník ze zásobníku přes `magazineTaps`), `emitAxisTap()`: Sinumerik SPOS+G331/G332, Fanuc M29+G84+G80, plovoucí G1 F=P/M4/M3. Parser simulace bere G331/G332 jako G1 a G84 jako dno+návrat. UI `cam/sim/axisTapUi.js` |
| `isoFaceGrooves.js` (mimo `cam/`) | Čelní zapichovací nože 📚 katalogu (skupina „Čelní zápichy" v `isoCatalogPanel.js`): `FACE_GROOVE_RANGES` (rozsah ⌀ čepele), `isoFaceGrooveWidths`, `buildIsoFaceGroove` (destička MGMN, `toolAngle −90`, obrys čepele + dříku), `isoFaceGrooveFromName` (`FGR2525-w-Aa-Ddmin-dmax`). Výběr v `autoPickToolFor('grooveface')` (`sim/knifeSlots.js`), pole `sim/paramsGrooveFaceHtml.js`, z výkresu `groovesInFace` (`cam/holeGrooves.js`) / `faceGroovesFromDrawing` (`sim/grooveCad.js`), v CAD `buildFaceGrooveProfile` (`tools/grooveClick.js`) |
| `isoInternalTools.js` (mimo `cam/`) | Vnitřní nože 📚 katalogu (skupina „Vnitřní (do díry)" v `isoCatalogPanel.js`, mimo `ISO_HOLDER_TYPES` jako vrtáky): ocelové vyvrtávací tyče `ISO_BARS` ⌀10–80 (⌀50–80 od 12. 10. 2026 pro karusel; `boreEnsureBar` v camSimulatoru z katalogu bere nejtlustší, co se vejde do předvrtání — nad ⌀63 díry tedy ⌀50) (l1, f špička → osa tyče, Dmin, IC destiček) × `ISO_INTERNAL_TYPES` (PCLNR/SCLCR, STFCR, PDUNR/SDUCR, PDQNR/SDQCR, SVUBR, závitový SNR s IR destičkou). Obrys = profilové souřadnice jako vnější nůž zrcadlený radiálně (+z = od špičky k ose tyče, tyč podél +x ven z díry), destička se stejným θ jako vnější nůž téhož κr. Hlava od spojnice FA–FB o `ISO_HOLDER_GEOM.edge` od břitů, spodek s úlevou `relief`, u strmé vedlejší hrany (D, V) vodorovně 1 mm za roh a dolů. Destičky, kódy, řezné podmínky a záznam bere z `isoToolCatalog.js` (`isoSizesByIc`, `isoInsertCode`, `isoKnifeRecord`…). `THREAD_BAR_FIT`, `isoBarFitsHole` a `isoInternalThreadHint` (rada podle předvrtané díry) používá `autoPickToolFor`. CAM vnitřní soustružení zatím neumí — nože jdou na vnitřní závit. Hlídá `tests/iso-internal-tools.test.js` (obrys mimo řeznou část, tyč ne pod špičkou, celý nůž < Dmin) |
| `isoDrills.js` | Vrtáky a navrtáváky 90°/120° pro 📚 katalog (karta Vrtáky v `isoCatalogPanel.js`, mimo `ISO_HOLDER_TYPES`) a výchozí T7 zásobníku — `buildIsoDrill({kind, diameter})`. Druhy `hss` / `hm` / `spot90` / `spot120` (`ISO_DRILL_KINDS`). **Předvrtání v CAM** (`ops/borePreDrill.js`) čte `isoPreDrillDiameters()` = PŮVODNÍ řadu HSS ⌀, ne `isoDrillDiameters('hss')` — doplnění katalogu o mezilehlé ⌀ nesmí změnit, který vrták CAM zvolí (a tím dráhy). Zapichovací MGMN 2–8 mm a radiusové MRMN (`ISO_RADIUS_GROOVE_INSERTS`, typ `GN`, plný rádius = šířka/2) jsou v `isoToolCatalog.js`. Testy: `tests/iso-catalog-additions.test.js` |
| `cam/ops/finish.js` | OPERACE dokončování, DRÁHA — `buildFinishPath()` (ořez hlídáním destičky i držáku), `finishPartingEnvelope()`, `clipFinishBand()` |
| `cam/ops/roughEmit.js` | OPERACE hrubování, EMISE — `emitRoughing(E)`; vrací `simCounter` a `holderShallowBodies`, které musí přetéct do dokončování |
| `cam/ops/finishEmit.js` | OPERACE dokončování, EMISE — `emitFinish(E)`; `E` je sdílené emisní prostředí (poloha nástroje, číslování bloků, model zbytku). Nájezdová rampa na začátek řetězu (`finLeadInRamp`) má přibližovací bod 2 mm nad cílem; s klíčem plátku `finishRampFromContact` (jen polygon, 9. 10. 2026) začne rampa v prvním bodě téže přímky (od cíle zpět), kde má nos pod sebou celou Vůli X a v pásu Vůle Z nic výš (`finRampStart`/`finMatX`) — k němu rychloposuv; žádný svislý posuv navíc (svislý dosed = ryska, `cam-finish-holder`); rampa aspoň průměr nosu (min. 1 mm) a jen když to ušetří ≥ 3 mm posuvu (test `cam-finish-ramp-short`) |
| `cam/materialRemoval.js` `insertExtent()` | Přesah OBRYSU destičky od programovaného bodu (`down`, `zNeg`, `zPos`) — pravidlo 16: čelisti, koník, X min, stěna pod X max a konec rozsahu Z platí pro obrys plátku. Čtou ho calculatePipeline (ořez Z-limity, `zLoCut` rozsahu, pás čelistí/koníku pro podélné hrubování `rangeForPasses`, ořez dokončování), gcodeEmit (`clipZGc`), finishEmit (`finRunOut` na `calc.rangeEndZ`), roughFace a roughLong |
| `cam/ops/roughFace.js` | Generátor průchodů — ČELNÍ hrubování; post-procesy jsou v `ops/face/` a volají se v POŘADÍ destička → hloubka vrstev → doběh úseku → držák. Klíč plátku `faceLayerNoseLead` (jen kulatá, 12. 10. 2026): skim vrstvy u čela se dělí od středu o R za plánovacím čelem (břit předbíhá střed), první vrstva nejdál na koníku minus zadní přesah plátku (`tailZ` v kontextu, `insertExtent`; platí pro všechny plátky), dojezd jen k předchozí vrstvě; dojezd, který ze zbytku nic neubere, zahodí emise (`faceLeadOutCuts` v roughEmit.js přes `rapidCutArea`). Test `cam-face-first-layer-nose` |
| `cam/ops/face/insertGuard.js` | `guardInsertFace()` — hlídání geometrie destičky čelně (polygon i upichovák) |
| `cam/ops/face/layerDepth.js` | `makeEnforceLayerDepth()` — vrstva nikdy nejde hlouběji než předchozí |
| `cam/ops/face/regionRunOut.js` | `makeRegionRunOut()` — doběh na konci úseku (natočená destička / upichovák) |
| `cam/ops/face/edgeTouch.js` | `makeEdgeTouchAt()` — mez dotyku čelního průchodu podle OBRYSU destičky (bod obrysu (dx, dz) řeže, dokud X + dx < vršek plánovací smyčky v řádku z + dz). Jen s klíčem plátku `faceLayerEdgeLead` (polygon, 16. 12. 2026): obrys sahá ve směru marche dál než kruh nosu (DN 62,5° o 7,2 mm), vrstvy u čela se v `roughFace.js` dělí od dotyku hrany (`edgeLeadF`) a stojí nosem nad čelem — dotyk, start rychloposuvu (`rapidToStart`) i hlídání (`planTouchAtE`) je musí znát. Test `cam-sweep-face` |
| `cam/ops/face/rangeStartBite.js` | Čelně: první vrstva slitá na mez startu 📐 rozsahu (`zStartLim`) — změří materiál od spodku nosu po hranici úseku a když je víc než ap, vypíše varování „Začátek 📐 rozsahu Z: první čelní vrstva vezme … mm“ (výjimka pravidla 3, kontrola z něj bere tloušťku jako u koníku / čelistí; 18. 12. 2026). |
| `cam/ops/face/roundShoulderLayers.js` | `roundShoulderZones()` — jen s klíčem plátku `faceShoulderChipLayers` (kulatá, 18. 12. 2026): u sestupu sousední vrstvy pod osazení změří, o kolik klesne vršek materiálu (polotovar − díl, minus to, co vzaly předchozí nosy a dojezdy; míra jako v kontrole pravidla 3) a nad max(ap, R) vrátí zónu pro hustší vrstvy (`regridZones`, volá obal `genFacePasses`). Sloupce až za konec předchozí vrstvy, vršek řezu podle stopy nástroje (`foot`, 22. 12. 2026). Testy `cam-sweep-face`, `cam-sweep-ap6-face` |
| `cam/ops/face/axisOvertravel.js` | Klíč plátku `facePastAxis` (polygon, 16. 12. 2026). `faceAxisOvertravel` = o kolik vrstva nad vrškem dílu přejede osu, aby výška obrysu destičky ve sloupcích u osy byla aspoň ap (za osou je zrcadlově týž materiál; strop max(2 × R, 3 mm), od 18. 12. kvůli VJ). `faceWallCovered` = pokryje vrstva sama stěnu rovnoběžnou s osou? Když ne (CB, SB), dojezd „bez schodků“ se v rohu neutíná. `faceAxisStubR` = poloměr čepu, který strop nechá (hlášení „Čep u osy“ se zónou). `leadOutPastAxis` = dojezd končící na ose přejede osu vodorovně (volá se až po úklidu nečinných konců). Testy `cam-sweep-face`, `cam-sweep-ap6-face` |
| `cam/ops/face/edgeChipLayers.js` | Hustší čelní vrstvy podél hranice, která jde k ose (16. 12. 2026, pravidlo 3). `marchEdgeSlope` = sklon spodní hrany na straně marche, `edgeChipZones` najde dvojice vrstev s Δz + tan θ·Δx > ap, `regridZones` pás rozdělí rovnoměrně (rozšíří ho o sousední vrstvy, aby nevznikla tenká, poslední vrstvu nechá) a `syncGrid` totéž přenese do `zListAll`. `genFacePasses` je obal: spočítá průchody, a když pás vyjde, výpočet zopakuje s `ctx.faceRegrid` (nejvýš 3×). Jen klíč `faceLayerEdgeLead`. Test `cam-sweep-face` |
| `cam/ops/face/holderGuard.js` | `makeHolderGuardFace()` — hlídání držáku u čelních průchodů. Dno průchodu, který dojel NA OSU (X ≤ 0), se do schodiště nepočítá — pod osou nic nestojí; jinak držák s hlavou pod úrovní špičky (PSKNR, PTFNR) končil u osy o hloubku hlavy dřív (6. 10. 2026, test `cam-face-holder-axis`) |
| `cam/ops/roughLong.js` | Generátor průchodů — PODÉLNÉ hrubování (zleva = totéž zrcadleně přes `zMirror`). Pomocné vrstvy jsou v `ops/long/` a skládají se v PEVNÉM pořadí: `runScan` → `depthTabs` → `residualGuard` → `holderFit` → `entryRamp` → `intervalScan`. Kulatá destička — POSLEDNÍ VRSTVA NA DNĚ (pravidlo 3, `collectFloors`): dna = vodorovné úseky offsetové dráhy a nejnižší body vydutých oblouků mezi hloubkou a poslední vrstvou; dno v MISCE (z obou stran stoupá offset k poslední vrstvě) se vloží do žebříku PŘED každou hloubku a jede jen ve svém okně (`floorWin`), dno mimo misku (plošina) až když hloubka pod ním nevydá nic — jinak ho objede dojezd „bez schodků“. Nájezd po kontuře se zkrátí na ocas pod mělčí vrstvou (`trimLeadInTails`), když jeho začátek leží na už projeté dráze. Intervaly před kotvou `zCap` se u kulaté nezahazují (kus, který celý projede dobírací řetěz ramp, se zahodí až po něm) |
| `cam/ops/shared.js` | Prahy a vůle sdílené oběma generátory (`HOLDER_FIT_TOL`, `ENTRY_FIT_TOL`, …) |
| `cam/ops/long/openPass.js` | `emitOpenInterval()` — první větev hloubkové smyčky: otevřený vjezd zprava. Kotvu rampy dostává v objektu `rampSt` (tělo má `return;` uprostřed). Dojezd „bez schodků" u strmé stěny jede z rohu rampou (`findSteepCorner` + `findRampOutTarget`); když rampa dosedne na STĚNU kontury (přejela nedosažitelný zápich), pokračuje dojezd za ní po obrysu — klíč plátku `leadOutPastRampWall` (jen polygon, 8. 10. 2026) |
| `cam/ops/long/pocketPass.js` | `emitPocketInterval()` — druhá větev: kapsa za bossem se zanořením rampou. Počítadla dostává v objektu `cnt`; `iv` je uvnitř `let`, protože se přepisuje. U kulaté destičky (`noseLiftX > 0`) kapsa bez nájezdu po kontuře zkusí rampu z povrchu (`noseEntryRamp`) i navázání na mělčí vrstvu (`chainFromPrev`) a vezme tu, která začne víc vpravo; takový průchod nese `rampEntryClear` (emise k němu sjede rychloposuvem podle kružnice nosu) |
| `cam/ops/long/segUtils.js` | Čisté funkce nad poli segmentů — bez vazby na stav generátoru |
| `cam/ops/long/runScan.js` | `makeRunScan()` — „stojí tam překážka?" a „kam až se dá jet rovně?"; závisí jen na offsetu kontury a siluetě, staví se PRVNÍ |
| `cam/ops/long/depthTabs.js` | `makeDepthTabs()` — výškové tabulky po 0,25 mm: povrch offsetové čáry, spodní hrana držáku, podlaha vyříznutá průchody |
| `cam/ops/long/residualGuard.js` | `makeResidualGuard()` — polygonový model zbytku (order-aware hlídání držáku); umí TUNEL, který výškové pole neumí. Každé místo, které VYDÁVÁ vrstvu, se musí ptát `entryHolderArea` / `residEntryArea` — sken intervalů zná jen hotovou konturu. Past (6. 10. 2026): bisekce „poslední (kratší) vrstva před nedosažitelnou hranicí" v roughLong.js se neptala a vracela vrstvy, které hloubková smyčka kvůli držáku zahodila (PCLNR u nedosažitelného údolí, test `cam-closing-layer-holder`) |
| `cam/ops/long/rule7Layers.js` → `continueChainBeyond` | Pravidlo 14: po `buildRegion` oblasti, jejíž poslední průchod končí u HRANICE ÚSEKU (`sectionLo` z roughLong.js — ne u ručního konce rozsahu 📐) a za ní pokračuje skutečný polotovar, sjíždí řetěz rampami po téže přímce o ap níž i za hranici — dokud krok něco ubere a nevezme víc než ap (`cutStats` z alreadyCut.js: plocha + největší tloušťka proti podlaze a krokům řetězu), nezajede do offsetu (zkrátí se na dno a skončí) a projde držák (`holderClamp`, `residEntryArea`). Průchody `chainBeyond` s nulovým tělem — jejich rampu zapisuje do modelu zbytku emise (`noteCutPass`) i plánovací podlaha (`notePassInto`); `retractRadial` = odjezd kolmo v X (ops/roughEmit.js). Emise ořezává jen čelisti/koník, ne rozsah |
| `cam/ops/finishSteep.js` | `splitSteepFinish()` — pravidlo 15: úsek dokončovací dráhy se rozdělí v místě, kde ve směru jízdy (zprava −Z, zleva +Z) začne klesat k ose strměji než `getEffectivePlungeAngle` (oblouk bisekcí, úsečka celá). Volá ho `buildFinishPath` (ops/finish.js) před hlídáním destičky/držáku: zachovaná část se dokončí, strmá jde do `finishUnreachablePath` se značkou `belowPlunge` (překážka pro rychloposuvy, v náhledu se nekreslí), za ní řetěz končí a `finRunOut` (finishEmit.js) dojede rovný průměr. Test `cam-finish-plunge-limit` |
| `cam/ops/long/realStock.js` | `makeRealStock()` — pravidlo 9 ve starém hloubkovém cyklu (klíč plátku `realStockLayers`, dnes jen polygon; kulatá to má v `rule7Layers.js`). Sloupcově (0,1 mm) měří, kolik SKUTEČNÉHO polotovaru (`buildStockLoopRaw`, bez vůle) dráha ubere — stopa = přesný obrys destičky (`toolFootprintVisual`, týž jako model úběru; samotná kružnice nosu nestačí, ostří před nosem bere klín). Na konci `genLongPasses` se průchod, který celou dráhou nic neubere, nevydá a konec dojezdu, který nic neubere nad vlastní dráhou průchodu, se ořízne (práh 0,01 mm² na mm jako kontrola P5); průchody svázané se sousedy (`noRetract`, `pocketReposition`, `cleanApproach`, `emitChainFrom`) se nemění. Past (7. 10. 2026): bisekce „poslední (kratší) vrstva" v roughLong.js brala `intervals[0]` za otevřený vjezd jen podle `firstOpen` — když kus vůle u horní meze vypadl (< `dzScan`), byl to interval ZA stěnou kontury a vznikla vrstva za koncem polotovaru s rampou přes celý díl; s klíčem se bere jen interval, ke kterému zprava nic neblokuje (test `cam-real-stock-layers`). Stěnu tam bere přísněji než `blockedAt` (offset nad X − 0,01): Clipperový sken a `blockedAt` se o setinu neshodnou a bisekce jinak vybrala vrstvu těsně pod plošinou, která jela jen v zápichu za ní. Klíč `closingLayerTracesFloor` (jen polygon): taková poslední vrstva nad údolím mělčím než ap skončí na jeho hraně a dál jede po obrysu přes dno (test `cam-floor-past-groove`, 8. 10. 2026) |
| `cam/ops/long/holderFit.js` | `makeHolderFit()` — „vejde se držák?" plošně nad tabulkami z `depthTabs.js`. Podlaha `cutFloorTab` (a vlastní řez zákroku) je v souřadnicích DRÁHY (střed nosu) — před srovnáním se siluetou polotovaru a spodkem držáku se snižuje o `noseLiftX` (kulatá = R), stejně jako `residTopSafe` v `entryRamp.js` |
| `cam/ops/long/entryRamp.js` | `makeEntryRamp()` — kde smí ZAČÍT a kam smí DOJET zanořovací rampa (kotva vjezdu, `findRampOutTarget`, `findSteepCorner`). `stockEntryRamp(X, z, { noseAware: true })` měří vjezd SPODKEM nosu a začátek rampy celou kružnicí nosu nad zbytkem — jen pro kapsy kulaté destičky, globálně ne (svislé sjezdy bokem nosu, P6) |
| `cam/ops/long/intervalScan.js` | `makeIntervalScan()` — hledání intervalů na hloubce; vždy booleovsky (zbytek polotovar − díl); klasický sken jen jako pojistka. Přepínače `booleanRoughing`/`regionRoughing`/`pathGenerator` zrušeny 24. 9. 2026 — jeden generátor |
| `cam/ops/long/holderTrim.js` | `makeHolderTrim()` — ořez sledování kontury (leadIn/leadOut) obálkou držáku |
| `cam/ops/long/plungeLines.js` | `makePlungeLines()` — paměť, kdo kudy už sjel po téže přímce zanoření |
| `cam/ops/long/cutRegistry.js` | Evidence PROJETÝCH ÚSEKŮ: `depthCutSpans`/`depthCutClampZ` (rovný řez na hloubce vrstvy) a `makeChainRegistry` (řetězy po kontuře). Čisté funkce nad `passes` — bez skrytého stavu. Přehled celé evidence viz `docs/cam-pravidla.md` |
| `cam/ops/long/regions.js` | Úseky podle pravidla 1 (docs/cam-pravidla.md) + jejich pořadí podle pravidla 8: po řadě od strany, odkud se obrábí (Ú1, Ú2, …; stejně jako „✂ Po úsecích"); úsek pod stěnou upichováku až po úseku nad ní |
| `cam/ops/long/sectionFeet.js` | Hranice úseků = pata čáry zanoření, která vyjede z materiálu (upichovák: pata strmé stěny, nad jejím vrcholem neplatí). Táž funkce pro generátor i `scripts/cam_rules_check.mjs` |
| `cam/ops/long/insertFlankGuard.js` | Hlídání boku destičky v podélném hrubování. „Pravá stěna kapsy" = rampa mělčího průchodu jen na dosah spodní hrany (`toolLength · sin(natočení)` od kotvy rampy) a ne za koncem průchodu; výška stěny od začátku rampy (`ramp.x0`) |
| `cam/ops/long/wallEntry.js` | `wallEntryLeadIn()` — pravidlo 10, bod 1: vjezd PO STĚNĚ od podlahy mělčí vrstvy (obyčejné, ne článku řetězu ramp), nejvýš pod úhlem zanoření a aspoň kus mírněji — jinak je to jen rampa. Zkouší se v `pocketPass.js` (otevřený interval) před rampou od polotovaru; končí-li na přímce zanoření, zařadí její pokračování pod vrstvou jako uzavírací rampu (`pendingRampCompletions`). `humpOrder.js` takový nájezd (`wallEntry`) nezahazuje |
| `cam/ops/long/humpMerge.js` | Vrstva pokračuje přes nízký hrb místo přerušení (zatím jen upichovák) |
| `cam/ops/long/pocketHumpSplit.js` | Pravidlo 7: dojezd kapsového průchodu končí po zahlazení schodku (mělčí vrstva / vrchol hrbu); přejezd přes hrb se vydá zvlášť a `orderByHumps` ho zařadí až za údolí |
| `cam/ops/long/leadInChain.js` | `makeLeadInChain()` — klíč plátku `leadInSteepToChain` (jen kulatá). Nájezd po kontuře, který by sjel do materiálu strměji než úhel zanoření (84° po čele) nebo k jehož začátku se musí zapíchnout, se přestaví na rampu ze začátku vrstvy o ap výš (řetěz ramp); vodorovný zasypaný začátek u konce polotovaru se nejdřív prodlouží dozadu do vzduchu (R + 1 mm). Měří proti podlaze průchodů PŘED ním v pořadí obrábění (`notePassInto`), ne proti stavu z plánování. Přestavěné vrstvy, které nic neuberou, vyřadí (`dropIdle`) |
| `cam/ops/long/rampOverCut.js` | `trimChainRampsOverCut()` — úplně na konci `genLongPasses`: první krok dobíracího řetězu ramp (`rampCompletion`, značka `__rampAnchor`) má rampu prodlouženou nahoru o ≤ ap podle polotovaru PŘED úsekem; tady se srazí na zbývající materiál podle podlahy průchodů, které se provedou PŘED ním (konečné pořadí i tvar — hlídání destičky posouvá kotvy ramp až po plánování). Když přímku nad kotvou už sjela mělčí vrstva, rampa začne na kotvě = tam, kde skončilo předchozí zanoření (pravidla 5 a 10.3) |
| `cam/ops/long/slopeTail.js` | `addSlopeTails()` — tenká poslední vrstva po svahu skloněném nejvýš pod úhlem zanoření (kužel na volném konci, stoupající dno), pod který další hloubka žebříku už nemá materiál (pravidla 3 a 14). Za vrstvu (i za vodorovný kus jejího dojezdu po kontuře) vloží uzavírací krok `slopeTail`: rampa z hladiny po offsetu dolů nejvýš o ap a nejvýš pod úhlem zanoření, pak průchod do konce úseku. Nevloží se, kde klín vzal jiný pohyb, nad dráhou nestojí polotovar (pravidlo 9), klín je hlubší než 1,5 ap, v zóně `pocketHolder` nebo když se nevejde držák; vkládá se až za navazující řetěz (`noRetract`, `pocketReposition`, `pocketClean`). Volá se v `genLongPasses` před `mergeLayersOverHump` |
| `cam/ops/long/buriedEntry.js` | `fixBuriedEntries()` — nad KONEČNÝM pořadím průchodů (konec `genLongPasses`, jen polygon): začátek rampy / nájezdu víc než 0,3 mm pod stojícím materiálem se posune dopředu na vybrané místo, nebo zpět po přímce zanoření k povrchu; jinak se vrstva nevydá (nejede-li pod ní hlubší) a nahlásí se zónou. Navázané kroky (`noRetract`, `pocketReposition`, `rampFeedFrom`…) nemění. U hranice 📐 rozsahu měří celý obrys destičky (pravidlo 11). Na začátku srovná hlavy dojezdů (`alignLeadOutHeads`, `leadOutHead.js`) |
| `cam/ops/shiftRampOffWedge.js` | `makeRampWedgeShift()` — při výpisu G-kódu posune rampu polygonu, jejíž sjezd bere bokem klín u stěny; posunutý začátek pod povrchem protáhne nahoru (`liftStart`) a vrstvy navazující na posunuté dosednutí začnou až od něj (`startAfterShiftedTip`); obojí volá `settleRampStart`. `followShiftedTip` posune navazující kroky řetězu, `chainStepLost` vynechá a nahlásí krok bez místa |
| `cam/ops/long/rule7Layers.js` | `genRule7Layers()` — klíč plátku `rule7Layers` (jen kulatá; `prms.rule7Layers = false` = starý postup). JEDEN postup pravidla 7 (docs/cam-pravidla.md, upřesnění 29. 9. 2026) místo kapes, dobírání a řetězů: vrstvy shora po ap přes celou oblast; první vrstva, která narazí na hrb/čelo, ho kopíruje a jede do konce; pak se rekurzivně dodělá oblast před dotekem až dolů, pak za ním. Vjezd v pevném pořadí: po stěně od mělčí vrstvy → ze vzduchu → rampou z místa, kde je sloupec volný (nikdy tam polotovar nebyl, nebo ho vybraly dřívější průchody — `floorAt`), přesný začátek mělčí vrstvy jen když sama vjela rampou (řetěz). Každý vjezd musí projít držákem (`holderClamp` + `residEntryArea` ≤ 0,05 mm²) a nesmí sáhnout do skutečného materiálu za začátkem oblasti (`outsideTouch`: plánovací obrys − vůle). Vrstvy na schodech (`flatsIn`; ne na vrcholu hrbu, který vrstva přejede) a poslední vrstva na dně; vrstva, která nic neubere, se nevydá. MATERIÁL = skutečný polotovar (`stockLoopRaw`, tabulka po 0,1 mm, jen uvnitř oblasti): začátek vrstvy, „vzduch" před vjezdem a volný sloupec; plánovací obrys s vůlí jen tam, kam se má dojet rychloposuvem (začátek rampy: nejvýš o vůli X pod ním) |
| `cam/ops/long/rule7FloorJoin.js` | `joinFloorToLayer()` — kulatá (`rule7Layers`): vrstva na dně/schodu, za kterou stěna (mezní čára 45°) sjíždí k další vrstvě žebříku, skončí tam, kde stěna ze dna sjíždí, a bez odskoku pokračuje sjezdem po stěně na hloubku ap (další vrstva dostane `contourLeadIn` od konce vrstvy na dně). Řetěz ramp v `rule7Layers.js` navazuje i na vjezd po stěně, který končí na přímce zanoření (`plungeLineEnd`), jen dokud rampa zasahuje skutečný polotovar. Vrstva na schodu má dno jen v okně plošiny, ale stěny vedle v celé délce, pokud vystoupají k mělčí vrstvě (`floorWindowRuns` — dojezd schodku dojede k ní). Průchod, za kterým další začíná přesně na jeho konci, jede bez odskoku (začátek se srovná o ≤ 0,01 mm) |
| `cam/ops/long/airPieces.js` | `splitPocketsAtAir()` — kapsa za hrbem přes vzduch → kusy se vjezdem ze vzduchu (pravidlo 7). U kulaté destičky dostává průsečíky polotovaru pro KRUŽNICI nosu (`stockCrossingsCircleAt` v `roughLong.js`: silueta rozšířená o R) a s `airLead` najede ze vzduchu i jediný kus materiálu, před kterým je začátek intervalu celý ve vzduchu — blok za stěnou, kde vrstva končí, bere bok nosu |
| `cam/ops/long/humpOrder.js` | `orderByHumps()` — pořadí podle pravidla 7 (nejdřív pravá strana hrbu). Přesunutému průchodu se nájezd po kontuře u kulaté destičky nezahodí celý: zůstane jeho ocas pod mělčí vrstvou (`leadInTail`, `tailStep`), zbytek by jel po obrobeném boku |
| `cam/ops/long/partingEnvelope.js` | Obálka plátku upichováku pro nájezdy/dojezdy |
| `cam/passHelpers.js` | Dotazy nad offsetem kontury pro strategie (`offsetXAt`, `traceOffsetPath`, `findLeadOutEndZ`, `findPocketExitZ`) — továrna `makePassHelpers(offsetPath)` |
| `cam/zMirror.js` | Zrcadlení CAM světa v ose Z (hrubování „zleva" = zrcadlo pravé strany) |
| `cam/toolOffset.js` | Offset kontury o rádius plátku + přídavky (`buildRawOffsets`) — hrubovací (`offsetPath`) i hotovní referenční (`finishRefPath`). Strana odsazení (konvexní ven × konkávní dovnitř) se určuje porovnáním středu kružnice se **středem oblouku**, ne tětivy — tětiva to nad rozvinem 180° obrátí, viz `tests/cam-arc-offset-side.test.js`. Nezaměňovat s `calculators/contourOffset.js` (CAD: polotovar z kontury) |
| `cam/narrowNotch.js` | Drážka užší než 2 × (R + přídavek): pro offset nahradí úseky drážky rohovými oblouky kolem jejích okrajů (`bridgeNarrowNotches`, volá `buildRawOffsets`) — dráha středu nosu jde po obloucích do hrotu, ne přes smyčku z ostrých rohů. Jen ostré vypouklé okraje mezi úsečkami, drážka celá pod spojnicí okrajů; test `tests/cam-narrow-notch-offset.test.js` |
| `cam/interferenceGuides.js` | Mezní čáry hlídání geometrie destičky (VŽDY rovná úsečka) |
| `cam/toolEnvelope.js` | Obálka držáku (kolizní zóna): `makeHolderClamp` = mez v ose Z pro PODÉLNÉ průchody, `holderBottomProfile` = spodní hrana držáku pro ČELNÍ (mez v hloubce X) |
| `cam/materialRemoval.js` | Vizuální úběr materiálu při simulaci |
| `cam/collisionValidator.js` | Validace kolizí držáku na hotové dráze |
| `cam/holderGouge.js` | Akumulátor kolizí držáku (oranžové varování) |
| `cam/contourGouge.js` | Zajetí nástroje do hotové kontury (červené varování) — odebraná část hotového dílu |
| `cam/opParts.js` | Skládání programu z více operací (částí) — záznam části, obrobený polotovar pro další operaci, složení celého programu |
| `cam/gcodeMerge.js` | Spojení programů do jednoho (`mergePrograms`) — sdíleno s frontou „SPOJ G-KÓD" v CAM Editoru |

#### Přehrávání v reálném čase (`cam/feedRates.js`)

Simulace při rychlosti **1× jede reálnou rychlostí stroje**, ne po bodech
dráhy. `S.simProgress` zůstává podílem 0..1 v INDEXECH `simPath` (na tom
stojí progress bar, krokování i zvýrazňování řádků), ale animační smyčka
ho posouvá funkcí `advanceAlongPath(simPath, progress, dtSec × simSpeed,
params)`, která spotřebovává skutečný čas segment po segmentu:

- `G0` → **Rychloposuv (G0)** z parametrů (`rapidFeed`, výchozí 6000 mm/min);
  do G-kódu se nezapisuje, slouží jen pro čas a přehrávání,
- `G95`/`G99` (mm/ot) → `F × n`, kde `n = Vc·1000/(π·⌀)` omezené `LIMS`
  (u osy tedy limit otáček stroje), `G97` bere `S` rovnou jako otáčky,
- `G94`/`G98` → `F` přímo v mm/min; řezný posuv je shora omezen rychloposuvem.

Modální `F`, `S`, `G94…G99` a `LIMS` sbírá do bodů dráhy
`parseManualGCodeToPath` — počítá se tedy z toho, co v kódu **opravdu je**
(včetně ručních úprav), ne z parametrů panelu. Stejná funkce
(`pathTimeSeconds`) pohání odhad ⏱ nad plátnem, takže čas programu a doba
přehrávání při 1× sedí. Ubíhající čas v živém overlayi se čte z
`buildTimeProfile` (kumulativní časy dráhy, cachované na referenci
`simPath`) + `elapsedAtProgress` — ne přepočtem celé dráhy každý snímek. Vedlejší efekt návrhu: hustě vzorkovaný oblouk už
simulaci nezpomalí — rozhoduje délka a rychlost, ne počet bodů.

#### Hrubování zleva = zrcadlo (`cam/zMirror.js`)

„→ Zleva" (`roughingSide: 'left'`) **nemá vlastní algoritmus** — podélně
(klíč strategie `backside`) ani čelně (klíč `face`, od 30. 9. 2026). Je to
přesné zrcadlo hrubování zprava, takže se místo druhé implementace překlopí
celý svět. O zrcadlení rozhoduje `mirrorsWorldZ(S)` (strana), ne
`roughingKey(S)` (ten vybírá jen algoritmus). Čelně zleva se dřív
nezrcadlilo a mělo vlastní levou větev v `genFacePasses` — jenže úhlový
rozsah destičky, mezní čáry a obrobitelná kontura se počítají PŘED
strategií a znají jen pravý nůž, takže se hlídalo zprava (díl uživatele:
468 mm² zajetí do hotového dílu). Větve `faceLeft` v `ops/roughFace.js`
a `ops/face/*.js` dnes z pipeline nedostávají `'left'`:

1. `computeCalculation()` hned na vstupu zrcadlí `z → −z` — konturu,
   polotovar, parametry polotovaru (`stockFace` ↔ `stockLength`) i Z-limity
   (čelisti ↔ koník, rozsah obrábění). Strana se přepne na `'right'`.
   **Pozor na `|| konstanta` nad rozměry polotovaru:** nula je u obou
   legitimní hodnota (Čelo v Z 0 je nejběžnější volba a UI ukládá vymazané
   číselné pole právě jako nulu — `applyParamChange`), a tenhle swap ji navíc
   přenese z Čela na Délku. `(parseFloat(prms.stockLength) || 100) * -1`
   v `genLongPasses` takhle plánovalo dráhy 100 mm za koncem materiálu
   (opraveno 25. 8. 2026, `tests/cam-stock-zero-dimension.test.js`).
   Chybí-li rozměr u odlitku, autorita je **silueta**, ne konstanta.
   Řetěz bodů se přitom i **obrací** (`mirrorPointChain`): offset úsečky se
   počítá z LEVÉ normály směru jízdy (`getNormal` = `{−dz, dx}`), takže leží
   vně jen u kontury kreslené od pravého čela doleva — a na téže konvenci
   stojí `normalizeContourDirection`. Bez obrácení by offsety ÚSEČEK spadly
   dovnitř dílu, zatímco oblouky (ty si stranu detekují z geometrie) by
   zůstaly venku. Typ pohybu a rádius patří k úseku DO bodu, proto se
   při obrácení posouvají o jedna; funkce je involuce, takže se stejnou
   funkcí i vrací (na tom stojí párování `calc.worldPoints[i]` ↔
   `S.contourPoints[i]` při tažení bodů v simulátoru).
2. Celý zbytek výpočtu běží **beze změny** — v zrcadle je to obyčejné
   hrubování zprava se standardním pravým nožem. Platí tedy i dosažitelnost
   destičky, mezní čáry, obálka držáku, kapsy, rampy a dojezdy bez schodků.
3. Před `return` se výsledek překlopí zpátky (`mirrorCalcZ`) a průchody
   dostanou `backside: true`. `simPath` se nezrcadlí — vzniká parsováním
   skutečného (reálného) G-kódu.

V emisi (`gcodeEmit.js`) drží směr jediná proměnná `zDir` (−1 zprava, +1
zleva): nájezd a odskok jdou proti směru řezu, dojezd „do vzduchu" po směru.
Čelní průchody nesou `faceLeft` (nastaví `mirrorPass`) — odskok a mez odskoku
`retractCapZ` míří k obrobené straně. Držák v emisi (`holderWorldLoop`)
i obrácené dokončování (`finishEmit.js`) se řídí `mirrorsWorldZ`.
Spotřebitelé, kteří pracují v reálném světě (kreslení plátku, `validateToolpath`,
`HolderGouge`), si nástroj zrcadlí sami přes vlastní příznak `backside`.

Konvence, na které to stojí (podrobně v hlavičce `zMirror.js`): úhel oblouku
`a = atan2(x − cx, z − cz)`, překlopení mapuje `a → π − a` a obrací smysl
(G2↔G3). Pole, jejichž pořadí je **konvence** (offsetPath v jízdním pořadí,
uzavřené smyčky), se navíc obracejí — smysl oblouku pak zůstává. Pole,
jejichž pořadí je **čas** (dráha nástroje: `contourLeadIn`/`contourLeadOut`),
se neobracejí a smysl oblouku se prohodí.

Paritu hlídá `tests/cam-backside-mirror.test.js`: týž díl „zleva" musí dát
identické průchody i G-kód jako geometricky zrcadlený díl „zprava" (až na
bezpečnou polohu, což je parametr stroje, ne geometrie dílu).

#### Kvadranty os (⇅ osa X / ⇄ osa Z) nejsou zrcadlo světa

Přepínače „Osa X" (`S.flipX`, X+ dolů = obrábění zespodu) a „Osa Z"
(`S.flipZ`) pod „Řídicí systém" s výpočtem drah **nic nedělají**. Svět je
vždy X = poloměr, Z = osa; kvadrant řeší jen:
- kreslení — `toScreen` (`vS`/`hS`) a zrcadlení plátku/držáku v `draw()`
  (strana obrábění XOR `flipZ` vodorovně, `flipX` svisle),
- výstup — prohození G2↔G3 při lichém počtu překlopení (`flipArc`
  v `gcodeEmit.js`, i v komentáři „oblouk G3") a zpětné prohození v parseru
  simulace (`parseManualGCodeToPath(…, flipX !== flipZ)`). Popisek `type`
  bodů simulace nese G2/G3 tak, jak je v textu; geometrie oblouku je
  kanonická a odběratelé z `type` čtou jen rychloposuv × řez.

Nic ve výpočtu (úhlový rozsah destičky, mez zanoření, obrys destičky
a držáku, validátor) proto nesmí `flipX`/`flipZ` číst — do 30. 9. 2026 to
`getToolClearanceRange`/`getPlungeGuardRange` dělaly a s X+ dolů hlídaly
jiný nůž. Hlídá `tests/cam-quadrants.test.js` (4 kvadranty = tytéž průchody,
mezní čáry, simulovaná dráha; G-kód jen G2↔G3).

**Přenos CAD ↔ CAM nese kanonickou geometrii** (10. 10. 2026). Kontura do
CAM (`runCncExport({ forCam: true })`, „→ CAM" z Trasování profilu
`getTraceGcode({ forCam: true })`) se píše v rovině CAM (Z vodorovně,
X svisle, G3 = proti směru hodin): **bez** prohození kvůli ⇅/⇄ (CAM konturu
čte `parseContourAndStockGCode` bez vracení) a **na karuselu s G2↔G3**, protože
svět výkresu (x = X, y = Z) je vůči rovině CAM převrácený. Zpět („📐 Kreslit",
`handleSendToCanvas`, i `buildStockPointsFromCanvas`) platí totéž obráceně
a osy výkresu se řídí **`state.machineType` z CAD**, ne pohledem „Karusel"
v CAM. Uvnitř CAD je text G-kódu „strojový" (prohozený `flipArc`) a čtečky ho
vracejí (`parseGcodeToObjects`, `analyzeDrawCode({ flip })`). Hlídá
`tests/cnc-export-chain.test.js` (4 kvadranty × soustruh/karusel).

**G2/G3 v CAD podle normy i na karuselu** (29. 11. 2026). Jediné pravidlo
`cadArcSwap()` / `cadArcCode()` v `js/arcSense.js`: smysl oblouku ve výkresu
se obrací při zrcadlení jedné osy (⇅/⇄) **a na karuselu** (výkres X–Z je
vůči normové rovině Z–X zrcadlo), obě obrácení se skládají. Platí pro panel
CNC, číselné zadání, kalkulačku rohu, CNC editor (`flip` v kontextu analýzy),
Trasování a „Vykreslit". Program v panelu má tak na karuselu stejné G2/G3 jako
CAM. VK (`vkArcInWorld`) a AI profil (`gcodeToProfile`) obracejí jen na
karuselu (zrcadlení dřív nečetly ani teď). Dřív CAD panel na karuselu psal
G3 = proti směru hodin na obrazovce, opačně než CAM. Hlídá
`tests/karusel-arc-iso.test.js`.

#### Části programu (operace)

Jedna kontura se dá obrobit na několik operací (hrubování → drážky → závit),
každou jiným nožem. Model v `camSimulator.js`:

- `S.opParts: Part[]` — pole částí, `S.activePart` = index té, které patří
  **živý stav** (`S.params`, `S.zLimits`, `S.xLimits`, `S.stockPoints`,
  `S.manualGCode`). Prázdné pole = klasický jednooperační režim, nic se
  nechová jinak než dřív.
- `Part = { id, name, gcode, params, zLimits, xLimits, stockPoints,
  selectedMaterial, activeMagazineSlot }` — `stockPoints` je polotovar
  **před** touto částí. Kontura (`S.contourPoints`) i konstrukční čáry jsou
  společné všem částem.
- `syncActivePart()` zapisuje živý stav do záznamu (volá se z `saveState()`
  i `pushHistory()`), `applyPartToState()` naopak. Parametry stroje/výkresu
  (`SHARED_PARAM_KEYS`: `machineStructure`, `controlSystem`, `mode`,
  `safeX`, `safeZ`) si část **nenese** — přebírají se z aktuálního stavu.
- `S.opView`: `'part'` = editace aktivní části, `'all'` = náhled celého
  složeného programu nad **původním** polotovarem z první části (G-kód jen
  ke čtení, `🔄 Dráhy` je zablokované).

Obrobený polotovar pro další operaci: `machinedStockPoints()` pustí
`MaterialRemoval` přes celou `calc.simPath` části a výslednou smyčku převede
`loopsToStockProfile()` zpět na otevřený profil (`stockPoints`, `stockMode:
'casting'`). Profil se nejdřív odsadí **ven** o `SIMPLIFY_EPS`, aby chyba
padla na stranu „víc materiálu" (nástroj pak nanejvýš řeže vzduch), a pak se
přes `fitArcsToPolyline()` proloží zpět **oblouky a delšími úsečkami** —
zbytek z Clipperu je mnohoúhelník, takže zaoblení by jinak skončila jako
stovky drobných G1. Body vycházejí rovnou s typem `G1`/`G2`/`G3`; rádius se
píše vždy jako **skutečný poloměr** (tak ho čte `resolvePointsToAbsolute` →
`rVal`), i v režimu DIAMON. Počet bodů je stropovaný (`MAX_STOCK_POINTS`) —
při překročení se tolerance fitu stupňuje.

**Pozor na ploché oblouky:** fit povoluje rozvin až ~169°, jenže profil se
ukládá jako body a znovu se z nich dopočítává střed (`getArcParams`). U
skoro-180° oblouku je tětiva blízko 2R, takže i zaokrouhlení souřadnic na µm
posune střed o řád víc, a spadne-li R pod polovinu tětivy, `getArcParams`
vrátí `error` a dokreslí půlkruh — vypadá to jako obrácený směr G2/G3. Proto
`splitWideArcs()` dělí oblouky na ≤ 90° (poloviny leží na téže kružnici, tvar
se nemění) a `arcSurvivesRounding()` každý oblouk po zaokrouhlení ověří; při
neshodě degraduje na úsečku (po rozdělení je tětiva jen setiny mm od
kružnice). Hlídá to `tests/cam-op-parts.test.js` → „oblouky odvozeného
polotovaru se nesmí obrátit".

Vazba na vykreslení: první část si drží `baseStockLoop` = obrys **původního**
polotovaru. `draw()` z něj staví `fillClipPath` i při `simProgress === 0`,
takže vybarvení z CAD nástroje „Vybarvit" zůstane odebrané i v dalších
operacích — materiál, který odjel v předchozí části, se na plátno nevrací.

Části přežívají cestu přes CAD: kontura přicházející z CAD je **nezahazuje**
(do CAM se chodí právě odtud, takže by rozdělení nepřežilo obnovení stránky).
Místo toho se porovná `S.opContourKey` (otisk kontury, se kterou části
vznikly, aktualizovaný v `saveState()`) a při neshodě se jen upozorní.
Polotovar překreslený v CAD se propíše do **první** části — ostatní se
odvozují z předchozí operace, ne z výkresu.

Ven (schránka, soubor, CAM Editor, `.camprog`) jde vždy `outputGCode()` =
celý složený program; `buildCombinedProgram()` používá `mergePrograms()`
z `cam/gcodeMerge.js`, který při **výměně nože** vypíše i nájezd do
referenčního bodu (`G75`/`G28`/`G74`) a startovní polohu, i když se oproti
předchozí části nemění (`TOOL_CHANGE_FORCED`).

#### Dialekt řídicího systému — místa, kde na něm záleží

Doplněno 10. 11. 2026 (podrobnosti v bodech 1–3 níž beze změny):

- **Volání nástroje** (`cam/toolCall.js`): Sinumerik jménem, Fanuc a
  Heidenhain **číslem slotu zásobníku** (`T0505` = nástroj 5 / korekce 5,
  `T5 M6`). Do té doby měly natvrdo `T0101`/`T1 M6`, takže spojený program
  s více noži nikdy nástroj nevyměnil. Předvrtání předává slot vrtáku
  (`activeMagazineSlot: plan.idx`). Převod mezi systémy mapuje jméno ↔ číslo
  přes `S.toolMagazine` v hlavičce i u výměn uvnitř programu.
- **Limit otáček**: Fanuc `G50 S` a Sinumerik `LIMS=` z pole Max. otáčky.
  Heidenhain ISO limit nepíše, hlavička na to upozorní komentářem.
- **Závit**: Fanuc `G32 … F`, ostatní `G33 … K`. Převod umí obojí, `LIMS=`
  v těle mimo Sinumerik odstraní.
- **Programovaný bod = střed rádiusu** (bez G41/G42). Hlavička to píše
  komentářem: korekce nástroje se musí měřit ke středu (poloha břitu 9).
- **Oblouk nad 180°** má záporné `CR=`/`R` (`arcSignedR`), jinak by ho
  stroj projel kratší cestou. **Fanuc** soustruh záporné R neumí: výstup
  generátoru i převod systému ho přepíšou na střed `I… K…` (přírůstek od
  počátku, I v poloměru) — `cam/fanucArcIK.js`, volá `fanucizeLines`
  a `convertGCodeControlSystem`; z Fanucu jinam se I/K vrací na `CR=`/`R`
  se znaménkem (Heidenhain ISO čte I/K jako absolutní střed). Simulátor
  bere I/K přímo jako střed, karusel prohazuje I↔K s osami (jen v G2/G3).
  Kde poloha není známá (po `G28`), zůstane `R-` a ncCheck hlásí `fanuc-neg-r`.
- **Závěr** všech systémů obsahuje `M9 M5`. Spojování (`mergePrograms`)
  u ne-posledních částí odebere celý závěrečný blok (`M9 M5 [G28] M30`);
  při výměně nože dopíše `M5 M9` samo a vřeteno s chlazením po výměně
  znovu zapne. `detectDialect` pozná Heidenhain (komentář hlavičky nebo
  `T5 M6` bez `T="…"`), aby nedostal sinumerikový `STOPRE`.

Sinumerik / Fanuc / Heidenhain ISO se v tomhle projektu liší jen ve třech
věcech, a všechny tři mají jedno místo v kódu:

1. **Styl komentáře.** Fanuc `( … )`, ostatní `; …` (`ctrlCmt`). Platí to
   i pro řádky, které si **dopisuje spojování částí** (`mergePrograms` —
   značka části, `M3`/`M8`/`M5`/`M9`): dialekt se tam odvodí z kódu první
   části (`detectDialect`), protože do CAM Editoru se nahrávají i cizí
   soubory, u kterých žádné `S.params` nejsou. `STOPRE` před výměnou nože
   je **sinumerikové slovo** — u Fanuca se nevypisuje.
   Fanucký komentář nesmí obsahovat závorku, uzavřela by ho dřív.
2. **Zápis poloměru oblouku.** `CR=` (Sinumerik) × `R` (ostatní) —
   `controlArcFormatter`, a v převodu `convertGCodeControlSystem`.
3. **Průměr × poloměr v ose X.** `DIAMON`/`DIAMOF` **existuje jen na
   Sinumeriku**. Fanuc i Heidenhain to řeší strojním parametrem (Fanuc
   č. 1006 bit 3), takže program si režim nemá jak vynutit — hlavička ho
   proto aspoň vysloví komentářem (`diaModeNote`) a u poloměrového zápisu
   varuje. Hodnoty samotné převádí `xDia` v `gcodeEmit.js`.

**Převod existujícího kódu** (`convertGCodeControlSystem`, volá se při
přepnutí „Řídicí systém") mění jen hlavičku, závěrečný `M30` blok a styl
komentářů/oblouků; dráhy a ruční úpravy nechává být. Hlavičku hledá podle
dělicího komentáře `; ---`, záložně podle prvního `G1/G2/G3`. **Když
nenajde ani jedno, hlavičku nevyměňuje** a celý text bere jako tělo — jinak
by program bez řezných pohybů (jen rychloposuvy a M-kódy) celý zmizel.

**Čtení zpátky** (`parseManualGCodeToPath`): `X`/`Z` jsou absolutní adresy,
`U`/`W` **přírůstkové** (Fanuc). V režimu DIAMON je `U` průměr stejně jako
`X`. Bez toho by fanucké `G28 U0 W0` z hlavičky i závěru vyšlo jako přejezd
na absolutní X0 Z0, tedy skrz obrobek do osy. Pokrývá
`tests/cam-dialect-parser.test.js`.

#### Konec hrubovacího průchodu: stěna vs. obálka držáku

`makeHolderClamp()` (`cam/toolEnvelope.js`) vrací **první vstup do zakázané
oblasti + `HOLDER_CLAMP_MARGIN` (0,1 mm)**. Zakázaná oblast je ale
`silueta offsetu ⊕ (−držák)`, takže obsahuje i samotnou siluetu — clamp proto
„najde překážku" i tam, kde průchod prostě končí **na stěně kontury**.
Rezerva patří DRŽÁKU, ne špičce (přídavek je už v offsetu), takže
`applyHolderClamp()` v `cam/ops/roughLong.js` zkracuje interval jen tehdy,
když **místo překážky** (`nz − HOLDER_CLAMP_MARGIN`) leží za koncem intervalu
o víc než řezná tolerance 0,01 mm (hranice po Clipperu a offsetová silueta se
liší v řádu 1e-3 mm). Bez toho končila každá vrstva 0,1 mm před offsetovou
čárou. Invariant hlídá `tests/cam-leadout-step.test.js`.

Dojezd „bez schodků" po **čelní (radiální) stěně** — dojezd stoupne v X víc,
než ujede v Z — se dělá jen se zapnutým `noStepRoughingFace` („i u čelního").
Rampované dojezdy strmých stěn a dokončení kapes tím neprochází (ujedou v Z
podstatně víc), takže pod ořízlou rampou nezůstane klín materiálu.

#### Čelní hrubování: střed nosu × povrch polotovaru

Dráha je vždy **střed rádiusové kružnice** špičky, ne řezný bod. Nos proto
sahá o `R` níž, než kam ukazuje souřadnice, a **stranou v ose Z také až o `R`**
(o `√(R²−dz²)` níž ve vzdálenosti `dz`). V `genFacePasses` z toho plynou tři
meze, které se nesmí zaměňovat za „povrch v tomhle Z":

| helper | co vrací | k čemu |
|---|---|---|
| `castingOuterOrNull(z)` | povrch odlitku, `null` mimo obrys | podklad pro ostatní |
| `xTouchAt(z)` | mez pro střed, nad níž nos **nic neodebere** (max `povrch+√(R²−dz²)` přes ±R) | filtr průsečíků + „řez vzduchem" |
| `rapidStartXAt(z,…)` | totéž + vůle, okno jen do **neobrobené** strany | výška nájezdu `pass.xStart` |

Pravidla, která z toho platí (každé z nich stálo reálnou vadu):

- Konec řezu (`xEnd`) se porovnává s `xTouchAt`, **nikdy** s `sRad` — jmenovitý
  průměr polotovaru je u odlitku jen jmenovka a bývá menší než skutečný obrys.
- Sjezd „na povrch" v emisi (`gcodeEmit.js`, větev `face`) jde na
  `max(xSurface, xEnd)` — pod cíl průchodu se **nesjíždí nikdy**; jinak nos
  sebere přídavek až na hotovou konturu.
- Okno pro nájezd se bere jen do neobrobené strany. Na obrobené straně už
  syrový obrys neplatí a clearance nad ním by hnala rychloposuv zbytečně nahoru.
- Evidence schodů pro hlídání držáku musí obsahovat i **pásy bez průchodu**
  (vypadlé už v generování) jako `raw` — jinak clamp pod nimi vidí vzduch,
  ačkoli tam stojí plná výška odlitku.

#### Dosah destičky × dosah držáku (čelně)

Dvě hlídání navazují a **každé platí jen na svém úseku**:

| úsek od špičky (osa Z) | co hlídá | sklon |
|---|---|---|
| 0 … `insertReachZ(prms)` | spodní hrana DESTIČKY | úhel natočení (např. 15°) |
| `insertBodyZ` … `hb.reach` | spodní hrana DRŽÁKU (`holderBottomProfile`) | dle nakresleného obrysu (typ. 20°) |

`insertReachZ` je povinná mez — hrana destičky za koncem břitu neexistuje.
Extrapolace „donekonečna" zvedla průchod o `dz·tan φ` i pro `dz` desítky mm
a přestala se obrábět celá levá polovina dílu.

Důsledek, který NENÍ chyba: u plochy rovnoběžné s osou Z (válec) nakloněná
destička nedojede na konturu — zadní hrana by pod ni zajela o `b·sin φ`.
Zůstane kužel a ⚠ panel to hlásí. Ta plocha patří podélnému hrubování.

#### Rychloposuv se ptá na DVĚ tělesa, ne na jedno

`safeRapidTo` (jediné hrdlo, kterým teče každý přejezd v emisi) testuje proti
živému modelu zbytku `rapidStock` **obojí**:

| co | funkce | proč nestačí to druhé |
|---|---|---|
| stopa DESTIČKY | `rapidHitsStock(x1,z1,x2,z2)` | špička může minout a držák přesto orat |
| obrys DRŽÁKU | `holderHitsRapid(x1,z1,x2,z2)` | držák je v Z tlustý a radiálně sahá stovky mm |

Práh je u obou 0,5 mm² — **týž, jaký používá `validateToolpath`**, a to je
záměr: generátor se musí ptát na totéž, na co se ptá kontrola, jinak
aplikace kolizi *najde*, ale generátor ji *neumí obejít*. Přesně tak vznikla
vada nalezená 13. 8. 2026 (`holder-region-roughing`: destička 0,0 mm², držák
135,3 mm²) — emise se řídila jen destičkou, nástroj po zanoření přejel v Z
napříč dílem v hloubce a teprve pak se zvedl. Správné pořadí je
**zvednout → přejet → sjet**; o to se stará větev `forceUp`.

Nezaměňovat s tím, co bylo 18. 7. 2026 zamítnuto: paralelní detekce nad
`passCutPts` (předemisní geometrie průchodu) se rozcházela se skutečně
vydaným `simPath` a dávala false positives. Ptát se smí jen na **konkrétní
právě emitovaný pohyb** — tedy na týž vstup, jaký uvidí validátor.

Hlídá to `tests/cam-collision-free.test.js` (plošně přes všechny fixtures).

#### Hloubka vrstev u natočené destičky (čelně)

Spodní hrana klesá od špičky k obrobené straně pod úhlem natočení, takže
**průchod nesmí jít hlouběji než předchozí vrstva**: ve vzdálenosti `dz` za ním
leží hrana o `dz·tan φ` níž. `enforceLayerDepth()` v `genFacePasses` to hlídá
nad HOTOVÝM seznamem průchodů a volá se **dvakrát** — před hlídáním držáku
(aby si držák počítal schody z konečných hloubek) a po něm (držák zvedá po
svém sklonu a pravidlo tím poruší). Obě hlídání smí hloubku jen zvedat, takže
se střídavým voláním nerozhoupou.

Dvě pravidla, bez kterých to hlásí stěnu tam, kde je vzduch:
- **osa není materiál** — dno pod ~0,5 mm znamená „za destičkou nic nezbylo",
  další vrstva smí taky až na X0;
- **pás bez průchodu je stojící materiál** — jde se po celé marche mřížce
  (`zList`), ne jen po existujících průchodech.

Syrový (neobrobený) pás se přitom měří jinak než hotová vrstva:
- **po celé šířce kroku**, ne jen ve svém mřížkovém Z — krok 3 mm mine dosah
  břitu (8,68 mm u b10/−15°) a zadní hrana pak plave až 0,7 mm POD povrchem;
- **proti OFFSETOVÉ ČÁŘE polotovaru** (`povrch + faceOffsetOut`), ne proti
  holému povrchu: programovaný bod je střed nosu, tělo destičky leží o offset
  níž a reálný nůž má hned za destičkou držák.
Hotová vrstva zůstává měřená svým `xEnd` — tam žádný offset nepatří.

Důsledek, který NENÍ chyba: na ploše rovnoběžné s osou vzniká kužel pod úhlem
destičky a po pár vrstvách hrubování vyjede nad polotovar. Tam už čelně není co
brát — ta plocha patří podélnému hrubování.

**Kužel se ale musí nechat DOJET ven.** Dřív march končil přesně na hraně
polotovaru (`marchEndZ`), takže kužel neměl kam dojet a na jeho konci zůstal
schodek, který by ještě jedna vrstva vzala. `faceRunOut` proto prodlouží marche
mřížku (`zList`) o offsetovou čáru polotovaru (rádius nosu + přídavek +
dokončovací přídavek) za konec polotovaru — vrstvy pokračují po kuželu až ven.

Dojezd se úplně vynechá tam, kde kontura stoupá pod ÚHLEM NATOČENÍ DESTIČKY:
schod tam nevzniká, spodní hrana ten tvar udělala už řezem, a dojezd by jen
třel po hotovém povrchu (na dílu uživatele 39 ze 45 dojezdů; úběr shodný na
0,01 mm²). Podmínka je „CELÝ na tom kuželu" — stačí jeden oblouk nebo úsek
s jiným sklonem a dojezd jede, protože tam schod zůstává.

Pravidlo „nikdy hlouběji než předchozí vrstva" platí i pro DOJEZD „bez
schodků": ten jede po kontuře k obrobené straně, takže by pod kužel spodní
hrany sjel úplně stejně (nález uživatele 19. 8. 2026: dojezd na X21,62, kužel
z předchozích vrstev na X22,32). Ořezává se proto proti dvěma limitům — kuželu
destičky a mezi držáku — a rozhoduje ten VYŠŠÍ. Obojí se ořezává USEKNUTÍM
úsečky v místě průsečíku, ne zahozením celého úseku: na strmém čele jde o jeden
úsek přes 23 mm v X a zahození celku tam nechávalo schodek. Oblouk se dál řeší
celý (ořez oblouku by změnil jeho střed i poloměr).

Dvě věci, které se přitom NEmění:
- **hloubka** — pravidlo „nikdy hlouběji než předchozí vrstva" platí dál, doběh
  jen přidává vrstvy dál v Z (každá o `ap·tan φ` mělčí);
- **„neobrábět vzduch"** — průchod, jehož konec vyjde nad mez dotyku nosu
  (`xTouchAt`), se pořád zahodí. Doběh tím sám přestane, jakmile kužel vyjede.

V zóně doběhu svislice obrys polotovaru MINE, takže `castingOuterAtZ` tam vrací
povrch na nejbližším Z, kde polotovar ještě je — ne jmenovitý `sRad` (ten u
odlitku bývá úplně jinde a nájezd i mez dotyku by skákaly o desítky mm). Jen
v zóně doběhu: bez něj se `sRad` chová přesně jako dřív.

Totéž platí na konci KAŽDÉHO ÚSEKU, ne jen celé marche — za stěnou nebo u čela
příruby úsek skončí a schodek zůstane stejně. `appendRegionRunOut()` přidá na
konec úseku **právě jednu** vrstvu s `xEnd = předchozí + krok·tan φ`.

**JEDNA vrstva místo dvou, když na to šířka záběru stačí.** Konec úseku
potřebuje dvě věci — odříznout proužek na HRANĚ materiálu a sjet po OFFSETOVÉ
ČÁŘE. Nos je na to úzký (stopa ≈ 2R = 1,6 mm) a musí to udělat na dvakrát;
UPICHOVÁK šířky 5 mm obojí zvládne najednou. Rozhoduje `insCover`
(= `toolLength` u upichováku, jinak `2R`): když `|zFar − zList[i]| ≤ insCover`,
vydá se jen ta vzdálenější vrstva. Na `part-19` (natočená destička) tedy zůstávají
dvě — vynechání prostřední tam nechalo celý prstenec 3,7 mm a 3 kolize.

Nájezd těch vrstev se počítá z povrchu pod **celým záběrem**
(`surfaceUnderInsert`), ne jen na programovaném Z: u čela příruby je za schodem
povrch 16,7, ale plátek leží tělem nad velkým čelem s povrchem 64,4. Bez toho
vyšel nájezd jen 1 mm nad koncem řezu (`G0 X47.376` → `G1 X46.376`) a přejezd
v Z se vedl pod offsetovou čarou.

**Syrový pás se v hlídání držáku měří na OFFSETOVÉ ČÁŘE.** `stairAt` vrací pro
Z-pásy BEZ průchodu `povrch + Přídavek X`, ne samotný povrch — odlitek může být
až u té čáry. Bez toho držák „projde“ 0,1 mm nad nakresleným povrchem a přitom
je 1 mm v pásu (dojezd prvního průchodu nového úseku: spodek držáku X16,85,
povrch 16,743, offsetová čára 17,74). HOTOVÉ dno průchodu zůstává svým `x` —
to je skutečný obrobený povrch, žádný přídavek tam nepatří (táž dělba jako
u `enforceLayerDepth`, viz bod 7 výš). **Cena je reálná:** průchody se zvednou
a ubere se o ~38 mm² míň (změřeno na třech dílech).

**POŘADÍ hlídání je součástí algoritmu.** Doběh se rozhoduje podle toho, jestli
na dalším Z ještě průchod JE („úsek pokračuje sám“) — a právě ty průchody
zahazuje hlídání držáku. Proto se `holderGuardFace()` volá **dvakrát**, doběh
běží mezi těmi voláními:

```
enforceLayerDepth()  →  holderGuardFace(false)  →  appendRegionRunOut()
                     →  holderGuardFace(true)   →  enforceLayerDepth()
```

Když doběh běžel jako první, viděl konce úseků o vrstvu (i o několik) dál, než
kam se reálně dojede, a na skutečné konce se už nikdo nevrátil. U natočené
destičky to vycházelo náhodou — `enforceLayerDepth()` je polygon-only a ty
průchody zahodilo dřív; u **upichováku** hloubka vrstev neběží vůbec, takže
zůstaly tři nedojeté konce (čelo příruby, konec úseku, levý konec — nález
uživatele 19. 8. 2026). Druhé volání není kosmetika: průchod přidaný za
držákem bez jeho kontroly jsou změřené 3 kolize (rapid@X66,2 Z195,0;
holder@X62,0 Z195,0; rapid@X64,0 Z197,0). Opakování je bezpečné ze stejného
důvodu jako u `enforceLayerDepth()` — clamp hloubku jen ZVEDÁ. Počítadla
varování (`holderAdjusted`/`holderDropped`/`holderTrimmed`) proto leží MIMO
funkci: druhé volání už obvykle nemá co zvedat, a s počítadly vevnitř by
⚠ z prvního volání zmizelo úplně (30 zkrácených + 16 vynechaných průchodů
přestalo být hlášeno).
Dvě pravidla, bez kterých to škodí:
- **kdy se nepřidá na mřížkové Z** — když `xEnd − povrch > délka břitu · tan φ`,
  destička nad materiálem VISÍ; hrana tam nedosáhne a jako první se materiálu
  dotkne druhá strana plátku a držák (změřeno na čele příruby: konec řezu 45 mm
  nad povrchem → validátor hlásil kolizi držáku i rychloposuvu). Tehdy se ale
  hledá **hrana materiálu** mezi mřížkovými Z (krok 0,05 mm) a vrstva se posadí
  za ni — co nejdál, ale ne dál než `2 · R nosu` od předchozího průchodu, aby se
  stopy nosů překryly. Bez toho zůstal na čele příruby nedojetý proužek 1,65 mm.
  Dvě meze, obě změřené: dál než `2 R` proužek jen podjede a zůstane tam celý;
  a posadit nos STŘEDEM rovnou na offsetovou čáru polotovaru nejde — validátor
  hlásí 3 kolize (destička i rychloposuv), o 0,5 mm blíž ještě jednu, protože
  držák jede nad ještě neodříznutým proužkem. Proto se za průchodem na hraně
  materiálu přidá DRUHÝ, jehož střed nosu po offsetové čáře sjede: pořadí to
  vyřeší (proužek je do té doby pryč) a offsetová čára je mez, kam až smí sahat
  skutečný odlitek — na jmenovitém kuse tedy neubere nic (změřeno: shodný úběr
  na 0,05 mm), na nadměrném ano;
- **co po sobě nechá** — do `done` (hloubka vrstev) i do `stair` (držák) patří
  jako SYROVÝ povrch, ne jako rovné dno na `xEnd`. Jeho konec leží na kuželu
  předchozího průchodu, tedy NAD povrchem; zapsat ho jako dno udělá falešnou
  stěnu a ta srazí začátek dalšího úseku (změřeno: úsek od Z29,932 celý vypadl).

Doběh platí pro **natočenou polygonovou destičku** i pro **upichovák**; u kulaté
nenatočené hrana za nosem netáhne, `faceRunOut` je 0 a výstup je bajtově shodný.
U upichováku je `toolAngle` 0, tedy `tanR` = 0 a vrstva navíc leží ve **stejné**
hloubce — přesto něco vezme, protože dojede dál v Z, kam se při marchování po
`ap` žádná mřížková vrstva nedostala. `tanR` se počítá jako
`max(0, −toolAngle)`: bez toho by kladný úhel (a u upichováku nula) dal
záporný tangens, tedy vrstvu HLOUBĚJI — pravidlo „nikdy hlouběji“ naruby.

#### Dojezd v ROHU a obálka upichováku

Dvě vady, které se u čelního hrubování upichovákem sčítaly do jedné divně
vypadající dráhy v rozích (nález uživatele 19. 8. 2026):

1. **Obálka plátku převzorkovávala rovné úsečky na tětivy.** U upichováku se
   dojezd nenahrazuje offsetem, ale `samplePartingEnvelope()` — dráhou bodu tak,
   aby prošlo CELÉ tělo plátku. Vzorkovalo se po 0,4 mm a **zlomy předlohy na
   mřížku nepadly**: rovné čelo Z138,785→139,523 (29,6 mm v X) vyšlo jako tři
   tětivy a poslední měla 4× větší sklon než čelo (`X9.943 Z139.807` místo
   Z139,523) — dráha z rovné offsetové čáry vyjela na stranu vzduchu. Funkce
   proto přijímá `breakZ`: vzorkovací mřížku doplní o Z zlomů vystopovaného
   dojezdu (`traceOffsetPath`) a kolineární redukce zbytek slije zpátky do jedné
   úsečky. Vzorků nemůže ubýt, takže se obálka nikde nesníží — jen zpřesní.
2. **Dojezd pokračoval po plášti, kde už schod nebyl.** Když po sloupnutí schodu
   kontura zahne do stěny ROVNOBĚŽNÉ S OSOU (konstantní X, pohyb jen v Z), nůž
   tam už jen tře. Dojezd se v tom rohu utne — ale **s přesahem 0,4 mm**, ne
   přesně v rohu: to není obráběcí pravidlo, ale numerická rezerva pro dynamický
   model polotovaru (`rapidStock`). Když dráha skončí přesně na rohu, stopy
   sousedních průchodů se jen DOTKNOU a v modelu zůstane JEHLA — na `part-16`
   zbytek na Z243,5 vyskočí z 10,41 na 16,17 mm (sousedí 11,06 a 9,67) a
   `finDeepCut` na ni zahodí CELÝ dokončovací úsek po kuželu: 19 mm²
   neobrobeného a falešné ⚠.

   Utne se **jen roh za sloupnutým schodem** (osový úsek na indexu ≥ 1). Dojezd,
   který je osový už od začátku, je jiný případ — tam žádný schod sloupnutý
   není a běh po plášti materiál ODEBÍRÁ: zahození všech = **+75 mm²** zbytku
   na `part-16` (včetně výjezdu po kuželu, který na osový úsek navazuje).
   Přesah se NEVÁŽE na rádius nosu: u kulaté destičky R8 by spolkl celý osový
   úsek a ořez by na `part-18` nikdy nenastal.
3. **Mezery v předloze obálky** (nález uživatele 8. 10. 2026,
   `projekt_2026-10-08 (1)`, test `cam-parting-face-gaps`). Vzorek obálky,
   pod jehož oknem plátku žádná předloha není (`partingEnvelopeAt` → null), se
   zahodí — a zbylé body pak spojila ROVNÁ ČÁRA přes mezeru:
   - **dokončování** (`finishPartingEnvelope`): kde hlídání držáku vynechalo
     úsek, jela obálka posuvem přes vynechané údolí (`N9550 G1 X7.675
     Z166.145`) a jako překážka rychloposuvů (`rapidBlockers`) vyhazovala
     přejezdy čelních průchodů pod sebou „nad konturu" (`G0 X69.277`). Obálka
     se teď staví po úsecích Z s předlohou (`partingEnvelopeRuns`, hranice
     0,02 mm dovnitř — na samé hranici `maxXAt` extrapoluje strmou úsečku
     o toleranci ±0,01 ven), každý další úsek je nový řetěz (`chainBreak`).
     Vzorkuje se TOUŽ mřížkou jako celek (`samplePartingEnvelope(…, grid)`),
     takže dráha bez mezery vyjde beze změny.
   - **dojezd „bez schodků" za čelem dílu** (`guardInsertFace`, zarovnání
     schodu za runem zkrácených průchodů): napojení ode dna zápichu vedlo
     šikmo k čelu (`N9300 G1 X31.866 Z-4.468`, pravý roh v přídavku). Dojezd
     po dně a pak podél čela by řezal bokem plátku přes celou výšku schodu,
     proto průchod odjede bez dojezdu a schod vezme hned za ním SVISLÝ ZÁPICH
     (`stairPlunge`) tam, kde tělo plátku dojede 0,02 mm před přídavek čela;
     rychloposuvem sjede až nad schod. U šikmého čela (`part-20`) pak zápich
     dojede po obálce nahoru jako dřív.
4. **Hlídání držáku u dokončování a odskoku** (díl `projekt_2026-10-08 (2)`):
   - `holderBlocks` (ops/finish.js) testuje offset úseku PŘED oříznutím
     (`trimAndRemoveLoops`). Ve vnitřním rohu offset přesahuje o rádius špičky
     do míst, kde by špička byla v sousední stěně — body, kde je špička blíž
     kontuře než `tipR − 0,02` (`tipInContour`), se do testu nepočítají.
     Jinak „celý, nebo vůbec" zahodí celý úsek kvůli místu, kam nástroj
     nikdy nepojede (dno X 8,743 u šikmého čela Z 138).
   - **Rovný průměr** (`finRunOut` / `finRunInZ`, ops/finishEmit.js) se ptá
     `finStraightOk`: zakázaná oblast špičky z `makeFinishTipGuard` (držák ×
     hotový díl, totéž co dokončovací úseky) a `finLeftoverHits` (držák ×
     nevyhrubovaný zbytek). Celý, nebo vůbec.
   - Šikmý odskok čelního průchodu (ops/roughEmit.js) u nástroje s rovným
     dnem (`flatSpanZ`) hlídá i pás, do kterého dno odskokem nově vjede,
     proti dnům UŽ PROJETÝCH průchodů; kde je mělčí soused, odjede se svisle.
   - Pozor: 0,5 mm „Rovný průměr" do vzduchu na konci řetězu NENÍ chyba
     k odstranění — na `part-9` přejede klínek polotovaru pod nosem za čelem
     a díky tomu jede výjezd rychloposuvem (bez něj `Výjezd materiálem posuvem`).

#### Náhled úběru: pás k offsetové čáře

`MaterialRemoval` bere volitelnou třetí hodnotu `{ planningOutline: true }` —
základem pak není syrová silueta, ale OFFSETOVÁ (vůlí-posunutá) čára
(`offsetStockLoop`). Přídavek X/Z (polo.) je v zadání právě proto, že odlitek
MŮŽE být větší, a dráhy se podle té čáry plánují (`planLoopRef`) — náhled ji
ale kreslil jen tečkovaně, takže rychloposuv za ni vypadal neškodně (nález
uživatele 19. 8. 2026). CAM simulátor proto drží DVA modely:

| model | základ | k čemu |
|---|---|---|
| `_removal` | syrová silueta | výplň polotovaru + parita pro mazání VYBARVENÍ |
| `_removalOuter` | offsetová čára | jen vybarvení pÁSU mezi oběma čarami |

**`toolSweep` zametá obrysem, ne po obrysu.** `minkowskiSumD` s otevřenou
dráhou vydá jen stopu HRANICE — chybí jí člen `A + b₀`. Na dlouhém úseku to
není vidět (hranice projde celým vnitřkem), na krátkém kroku ale zůstane
uprostřed neodebraný ostrůvek, který v modelu vypadá jako materiál (obrys
17 mm², krok 0,2 mm → zameteno 4,3 mm², tedy míň než obrys sám). Od 24. 8. 2026
se proto doplňuje obrys na oba konce úseku, orientovaný kladně (`NonZero` by
opačně orientovaný překryv vyrušil a udělal z něj díru). Kdo sahá na Minkowského
sumy v `geomCore.js`, ať to nerozbije zpátky: `toolSweep` i `minkowskiSolidSum`
musí vracet TĚLESO.

**Virtuální zvětšení držáku** — parametr `holderInflate` (mm, výchozí 0) plus
`holderInflateAll` (bool, výchozí `false` = jen k obráběné straně). Obrys se
zvětšuje v `holderWorldLoop` (`collisionValidator.js`), tedy na JEDINÉM místě,
odkud ho čtou všichni: `holderFitsAt`, `makeHolderClamp`, `HolderGouge`,
`validateToolpath` i mezní čáry. Proto to funguje — vůle jako *preference*
uvnitř algoritmu byla vyzkoušená a selhala obojím směrem (tvrdé zamítnutí
smazalo krček pod přírubou, měkká varianta byla no-op, protože kotva, o kterou
šlo, je vjezd regionu a hlídáním s vůlí neprochází).

Obrys se staví v KANONICKÉM rámu (`+z` = obráběná strana) a `backside`
zrcadlí až hotový výsledek — přídavek se tím překlápí se stranou hrubování
sám. Dvě strany jsou zakázané, obojí změřeno:

| kam | proč ne |
|---|---|
| pod úroveň hrotu (`x < 0`) | tam řeže destička; u upichováku leží spodní hrana držáku přímo na hrotu, takže by hlásil kolizi na každém řezu |
| na neobráběnou stranu | kolizi tam nejde vyřešit zkrácením průchodu (materiál stojí po celé délce řezu) a `makeHolderClamp` ji vědomě nemodeluje — nafouknutí o 1 mm dalo ⛔ 0 → 12 a úběr 4381 → 10310 mm² |

Jednostranné zvětšení posouvá vrcholy na obráběné straně PO JEJICH HRANĚ
(té, která k nim přichází z menšího `z`) — spodní profil držáku tak zůstane
na TÉŽE přímce a jen se prodlouží. Zametení obrysu ve směru `+z` (první
pokus) vypadá stejně, ale hranu POSUNE, a tím ji o `d · sklon` SRAZÍ
(0,365 mm na noži uživatele); `holderBottomProfile` z ní počítá hloubku
čelních průchodů, takže se každý o tolik ochudil. Varianta „dokola" je
`polyOffset` + clamp obou zakázaných stran. Klíč cache validátoru (`_validatedKey` v `camSimulator.js`)
oba parametry obsahuje — bez toho by se ⛔ panel po jejich změně nepřepočítal.

**Rychloposuv se zastaví PŘED offsetovou čarou** — parametr
„Stop rychlop. před čarou“ (`rapidFeedGap`, výchozní 1 mm; 0 = dosavadní
chování). Dosud platilo `rapidStopX` = Vůle + R nad SYROVÝM povrchem, což
znamená, že spodek nosu dosedl PŘESNĚ na offsetovou čaru — příjezd tedy končil
už v ní, ačkoli odlitek až u ní reálně být může. Na ŠIKMINĚ je to horší: čára
se posouvá KOLMO, takže v X leží výš než `povrch + Vůle`, a start vyšel až
0,43 mm POD ní. Měří se proto přímo proti plánovací smyčce:

| kde | mez |
|---|---|
| `rapidStopXAt` (gcodeEmit) | max(syrový zbytek + Vůle + R, plánovací zbytek + R + gap) |
| `rapidStartXAt` (čelní generátor) | totéž, navíc přes obalovou geometrii nosu (±R) |

Hodnota odvozená z offsetové smyčky se **kvantizuje nahoru na 0,01 mm**
(`quantizeUp`): Clipper není při zrcadlení v Z bitově přesný, takže totéž místo
vyšlo zleva a zprava o ~1 µm jinak — v emisi na 3 desetinná místa to dělalo
`X46.169` vs `X46.170` a padala parita zrcadlení (`tests/cam-backside-mirror`).

**Čelní přejezd v Z se testuje i proti PLÁNOVACÍMU zbytku.** Emise vede druhý
dynamický model `rapidStockPlan` — týž jako `rapidStock`, ale nad vůlí-posunutou
siluetou a ubíraný týžě řezem. `rapidHitsPlan()` se používá **jen** v `travelBlocked`
u čelního přejezdu: předtím se rozhodovalo proti syrovému zbytku, takže přejezd,
který syrový odlitek minul, ale offsetovou čaru projížděl, se povolil. Změřeno:
rychloposuvů v Z skrz pás **18 (22,2 mm²) → 0**, úběr beze změny.
Přepnout na plánovací model celý `rapidHitsStock` NEJDE: rozhoduje i o EXIT-SPLITu,
výjezdu posuvem a stropu zdvihu — změřeno, přepsáno všech 24 fixtures.

Stejné rozdělení má i **kolize držáku**: `HolderGouge` s `{ band: true }` vede
DVA disjunktní záznamy — `gouge` (vnoření do syrového materiálu, ORANŽOVÉ, jako
dosud) a `gougeBand` (vjezd do pásu k offsetové čáře, ČERVENÉ). Držák za
offsetovou čarou se předtím nevybarvil vůbec, i když na nadměrném odlitku naráží.
Pouhý DOTEK hranice se nepočítá: držák se pro test pásu zmenší o 0,05 mm
(`holderSlim`, týž trik jako `holderShrunk` v gcodeEmit.js) a slivery pod
0,02 mm² se zahazují — bez toho hlásil každý přejezd na rapid-safe X (leží
přesně na offsetové čáře) vjezd, změřeno 94 oblastí proti 18 skutečným.

### Zajetí do hotové kontury (`cam/contourGouge.js`)

Třetí vybarvení, ČERVENÉ **uvnitř dílu**: části hotového tvaru, které simulace
odebrala. Do 1. 9. 2026 vypadal řez pod konturou na plátně stejně jako
legitimní obrábění — materiál prostě zmizel (nález uživatele: *„simulace odebere
materiál, ale není zobrazeno, že to zajelo do hotovní kontury"*).

`ContourGouge` nepočítá vlastní stopu nástroje. Odpovídá ze **STEJNÉHO modelu,
jaký kreslí úběr**: `polyDifference(díl, MaterialRemoval.model.loops)`, kde díl
je `offsetSilhouetteLoop(contourSegments)` **zmenšená o 0,05 mm** (dokončovací
průchod jede PO kontuře a z definice se jí dotýká) a **oříznutá na syrový
polotovar** (kontura vyčnívající před polotovar nikdy materiálem nebyla).
Tím je zaručeno, že se vybarví přesně to, co uživatel vidí jako ukousnuté — ne
odpověď druhého, rozcházejícího se modelu nástroje. Akumulace je implicitní
(materiál se nevrací), výsledek se cachuje podle identity pole `model.loops`,
takže pan/zoom boolean operaci neopakuje.

Hlídání běží **vždy** — od 1. 9. 2026 nemá ani ono, ani kolize držáku přepínač
v panelu (tlačítko 🟧 `showHolderCollision` bylo odstraněno na přání uživatele:
kolize se nemá dát omylem vypnout). Model úběru se sdílí s vybarvením
(`_removal`); s vypnutým úběrem (přepínač ⛏ zrušen 25. 9. 2026, úběr je vždy zapnutý) si `ContourGouge` vede vlastní, jinak identický
(`_gougeRemoval`).

Pás se kreslí jako zbytek offsetového modelu, ale oříznutý na „mimo syrový
polotovar“ (`bandClip`, parita evenodd), a až po něm se překreslí jádro — odstín
jádra tak zůstává přesně jako dosud a navíc je vidět, kde končí nakreslený
odlitek. Offsetový model **nesmí** být základem toho hlavního: `_removal.baseLoop`
slouží i jako parita pro mazání vybarvení a jako obrys pro části programu —
s pásem by mazání začalo žrát i výplně NAD syrovým polotovarem (obrobek,
anotace). Ze stejného důvodu zůstávají na syrovém obrysu `validateToolpath`
i `opParts` — ty odpovídají na „narazil jsem FYZICKY?“ a „co zbylo pro další
operaci?“. Nulový Přídavek X i Z = čáry splývají a pás se nepočítá vůbec
(`stockClearanceIsZero`).

#### Dva modely nástroje pro úběr

`toolFootprint` (plánování + validace kolizí) je aproximace „stadion";
`toolFootprintVisual` (simulace úběru) je skutečný obrys destičky. Rozdělené
zůstávají schválně: skutečný obrys nakloněné destičky visí až `b·sin φ` POD
programovaným bodem, což `rapidStopX` (vůle + rádius nosu) neumí — výměna
obrysu i pro plánování jen vyrobí hlášení kolizí, která plánovač neobejde.
Sjednotit je až s hlídáním spodní hrany v rychloposuvech.

Kulatá destička (`footprintIsNoseOnly`) má v obou modelech tentýž stadion,
jen model úběru ho kreslí jemněji: klíč plátku `footprintChordTol` (0,02 mm)
předá `toolFootprint(prms, chordTol)` a půlkruh nosu dostane tolik úseček,
aby tětiva neodstoupila od kružnice víc než o 0,02 mm (R 10 → 25 místo 12).
S pevnými 12 úsečkami měla tětiva u R 10 průhyb 0,085 mm, zbytek v rohu byl
lomená čára a `fitArcsToPolyline` (tol. 0,05) ho do obrobeného polotovaru
pro „➕ Operace" nechal jako řadu G1. Plánování volá bez `chordTol` — dráhy
se nehnou (otisk 29 fixtures shodný).

Testy nad neexportovanými helpery jdou přes `tests/helpers/camInternals.mjs`
(text-surgery + přímé importy z `cam/*.js`); plný pipeline (`calculate()` +
`generateAutoGCode()`) přes `tests/helpers/camHeadless.mjs` — viz
`tests/cam-gcode-regression.test.js`.
`calculators/gcode.js` – databáze G/M kódů (syntaxe, příklady), používá se v help overlay i CAM generátorech.
`calculators/sinumerikHub.js` – hlavní hub pro generování Sinumerik 840D programů (subprogramy, hlavičky).
`calculators/thread.js` a `calculators/threadData.js` – parametry závitů.
`calculators/cutting.js` – řezné podmínky.

### Formát segmentu

```js
Segment {
  type: 'line' | 'arc',
  x, y, z,           // koncové pozice
  cx, cy,            // střed oblouku (pro arc)
  r,                 // poloměr
  startAngle, endAngle,
  feed: number,      // posuv
  speed: number,     // otáčky / řezná rychlost
  tool: number,      // číslo nástroje
  rapid: boolean,    // G0 vs G1
}
```

---

## DXF import/export

`js/dxf.js` (~1088 řádek).

### DXF Import

- Načítá textový DXF soubor
- Parsuje entity: `LINE`, `CIRCLE`, `ARC`, `LWPOLYLINE`, `POLYLINE`, `TEXT`, `INSERT`, `BLOCK`, `3DFACE`, `ELLIPSE`, `SPLINE`
- Mapuje DXF color index → CSS barvy (`ACI_COLORS`)
- Transformuje do `DrawObject[]`

### DXF Export

- Serializuje `state.objects` do DXF formátu
- Podpora základních 2D entit

### Omezení

- Ne všechny DXF prvky jsou podporovány
- Velký DXF může být pomalý (`MAX_ENTITIES = 10000`)

---

## Ukládání a načítání

| Modul | Účel |
|-------|------|
| `storage/autoSave.js` | Automatické ukládání do IndexedDB |
| `storage/settingsStore.js` | Nastavení aplikace zvlášť od výkresu (localStorage `skica-settings`, synchronně — stihne se i při `pagehide`): `SETTINGS_KEYS` + kontrola hodnot, `saveSettings` (volá `persistSettings` v ui.js, `saveProject`, skrytí/zavření stránky), `restoreSettings(currentProjectData)` při startu vždy, i když čtení IDB selže (chybějící klíče z výkresu = migrace starších dat). ABS/INC, `incReference` a nulový bod (`nullPointActive`/`nullPointAngle`) se obnovují spolu. Nové nastavení ve `state` přidat do jeho `SCHEMA`, jinak se neuloží. Test `settings-store` |
| `storage/projectManager.js` | CRUD projektů, seznamy |
| `storage/fileIO.js` | Import/export souborů |
| `storage/exportImage.js` | Export PNG / SVG (SVG geometrie přes Maker.js) |
| `storage/svgCanvasContext.js` | „Canvas" kreslící do SVG – kóty se do SVG kreslí stejným kódem jako na plátno (`drawDimensionOn` v render.js) |
| `idb.js` | Abstrakce nad IndexedDB (`getMeta`, `setMeta`, `migrateFromLocalStorage`) |

### IndexedDB

- Databáze: `skica-db`
| Store | Klíč | Hodnota |
|-------|------|---------|
| `projects` | projectName | `ProjectData` |
| `autosave` | `autosave` | `DrawObject[]` |

### `ProjectData` struktura

```js
{
  version: number,
  objects: DrawObject[],
  intersections: Point2D[],
  nextId: number,
  gridSize: number,
  coordMode: 'abs' | 'inc',
  layers: Layer[],
  activeLayer: number,
}
```

---

## UI a dialogy

### Panely

- `js/ui.js` – hlavní UI logika, panely, seznamy objektů
- `js/dialogs/` – jednotlivá dialogová okna
  - `combinedModal.js` – sloučené okno „Zadání objektu": záložky 📐 VK a
    🔢 Číselné zadání. Otevírá se přes `showCombinedModal('vk' | 'num')` a
    je to **jediný** vstup – všechny spouštěče (`btnNumInput`,
    `desktopNumInput`, `mobileNumInput`, klávesa `n`) míří sem.
    Záložky i ⤢ sedí v **liště okna** (`titlebarControlsHTML()`), ne nad
    formulářem – okno je na mobilu ukotvené dole a každý řádek navíc ubírá
    plochu plátnu. ⤢ řeší `fitViewForActiveTab()`: podle aktivní záložky
    volá `bridge.fitVkPreviewView` / `bridge.fitNumPreviewView`, se
    záchranou na `autoCenterView()`.
  - `numericalInput.js` – numerický vstup souřadnic: `renderNumericalTab()`
    (HTML) + `initNumericalTab(container, { picker })` (logika, vrací `{ destroy }`).
    Pole na ruční zápis G-kódu **není zrcadlo `#cncOutput`** (obsah drží
    localStorage, 🔄/Ctrl+Enter ho pouští přes `bridge.renderCncCodeToCanvas`
    – sdílená `applyGcodeText()`, ať tlačítko a zkratka nedělají dvě mírně
    odlišné věci), ale `createAnother()` do něj po každém **OK** připíše
    `appendGcodeForObject()` – řádek(y) pro právě vytvořený objekt ve
    stejném formátu, jaký appka vypisuje jinde (`bridge.formatAbsCoord()`,
    nová exportovaná funkce ve `storage/fileIO.js` – stejná konvence
    os/jednotek jako `runCncExport()`, ale bez vazby na INC režim).
    Bod/kružnice nejsou pohyb → zapíšou se jako komentář. Navazující
    `G00` se vynechává, když nový začátek sedí
    s koncem posledně připsaného řádku (closure `lastAppendedGcodeEnd`) –
    jinak by chain-kreslení „bod za bodem" bylo plné zbytečných rapidů.
    Shoda se počítá s tolerancí `1e-3`, ne `1e-6` – počáteční pole se
    přednaplňuje ze `state.numDialogChain` zaokrouhleně na 3 desetinná
    místa, takže i beze změny uživatelem vznikne při odeslání formuláře
    (zaokrouhlení tam a zpátky přes `safeEvalMath()`) rozdíl řádu `1e-4`;
    s `1e-6` řetěz „vypadával" už od druhé navazující úsečky (stejná
    tolerance a stejný důvod i u `joinsPrevious` v `createObject()`, kde
    se z tohohle stejného rozdílu nepoznával roh k zaoblení).
    **Past:** `lastAppendedGcodeEnd` (a `prevLineEnd` o kus níž) je
    closure proměnná – při KAŽDÉM otevření okna se zakládá znovu jako
    `null`, ale text v `#num-gcode` je z localStorage a zavření okna
    přežívá. Po načtení textu se proto obě OBNOVUJÍ přes
    `bridge.gcodeTextLastPoint(gcodeEl.value)` (stejný parser jako 🔄),
    ať appka po zavření/znovuotevření nezapomene, kam zápis dojíždí
    (jinak: zbytečné `G00` navíc + zaoblení/zkosení rohu nenajde roh
    k připojení).
    `createAnother()` po úspěšném vytvoření taky volá `autoCenterView()`
    (`canvas.js`) – bez toho při řetězení snadno vyjede kresba mimo výřez.
    **Zaoblení/zkosení rohu jedním krokem, rovnou jako G1+G2/G3:** u
    úsečky s existující `prevLineEnd` se v `cornerInlineFieldHTML()`
    zobrazí nepovinný řádek (přepínač `cornerInlineMode` + pole
    `#ncorner`). `createAnother()` po vytvoření volá
    `applyInlineCornerIfRequested(g)` – pokud je pole vyplněné a nová
    úsečka fakt naváže (`lastLineCorner` se nastaví v `createObject()`),
    zavolá `bridge.filletChamferAtCorner()` (skutečná trimovaná geometrie
    na plátně, stejná jako nástroj na plátně) a výsledek pošle do
    `applyCornerGcode()`. Když pole zůstane prázdné, `cornerToolsHTML()`
    (❌ NENÍ totéž jako `cornerInlineFieldHTML()` – ta druhá se ukazuje
    PŘED vytvořením, tahle AŽ PO) nabídne stejnou operaci jako záložní
    krok navíc (`applyCornerTool()`) – volá tytéž dvě funkce.

    `bridge.filletChamferAtCorner()` (a `applyFilletChamfer()`/
    `_applyTwoLines()`/`_applyLineAndArc()` pod ním, `tools/filletChamferClick.js`)
    teď VRACÍ geometrii spojovacího prvku (`{arc}` nebo `{line}` – stejný
    tvar jako `filletTwoLines()`/`chamferTwoLines()` v `geometry.js`), ne
    jen `true`/`false` (funkce dřív nic nevracely; `handleFilletChamferClick()`
    kontroluje jen truthiness, takže je to zpětně kompatibilní).
    `applyCornerGcode()` v `numericalInput.js` z ní zapíše PŘÍMO skutečnou
    G1+G2/G3 dráhu do ručního zápisu G-kódu – přesně to, co by appka
    napsala po stisku „⌒ Sražení/zaoblení → dráha" (`convertCornersToPaths()`)
    přímo v CNC Editoru, jen bez mezikroku s CHF=/RND= markerem (ten se
    v dřívější verzi téhle funkce psal – zavrženo, protože uživatel chtěl
    rovnou hotovou dráhu).

    Řádek, na který se dráha zapisuje, se hledá přes
    `findLineIndexEndingAt(wx, wy)` – porovná text řádku s
    `bridge.formatAbsCoord()` naformátovanou souřadnicí rohu, ne podle
    pořadí/indexu (to jednou způsobilo bug: zápis skončil na ŠPATNÉM
    řádku, protože `appendGcodeForObject()` mezitím pro DALŠÍ prvek
    přepsala „poslední připsaný index" na jednoduchém čítači) – spolehlivé
    bez ohledu na to, kolik řádků mezitím přibylo.

    **Past s pořadím bodů:** `filletTwoLines()` interně PŘEHAZUJE
    start/end úhel oblouku, aby zůstal MENŠÍ (minor arc, viz komentář „Ensure
    CCW sweep... is the minor arc" v `geometry.js`) – po tomhle přehození
    už nejde spolehnout na to, který z obou konců spojovacího prvku patří
    „straně před rohem" a který „za rohem". `applyCornerGcode()` to řeší
    porovnáním vzdálenosti k `line2FarPoint` (neořezaný vzdálený konec
    úsečky za rohem, dodá volající) – blíž k němu je vždycky strana ZA
    rohem, bez ohledu na interní pořadí. Stejná past a stejné řešení jako
    `convertCornersToPaths()` editorů (`js/calculators/gcodeEditorShared.js`).
    Ověřeno round-tripem: výstup `applyCornerGcode()` porovnaný ručně
    s výstupem `convertCornersToPaths()` pro tentýž roh – identická dráha.

    **Past se směrem G2/G3:** `filletTwoLines()` u výsledného oblouku
    VŮBEC nenastavuje `.ccw` (vrací jen `{type:'arc', cx, cy, r,
    startAngle, endAngle}`) – spoléhat na `arc.ccw !== false` proto vyjde
    vždycky `true` (žádná hodnota `!== false`), a appka by psala pořád
    stejné písmeno bez ohledu na skutečnou geometrii. Směr se počítá
    NEZÁVISLE křížovým součinem bodů před/za rohem kolem středu, přímo
    VE WORLD ROVINĚ (x,y) – stejná role, jakou má `parseGcodeToObjects()`
    (`storage/fileIO.js`) při zpětném čtení R-formátu oblouku (`ccw:
    thisMotion === 3` bráno přímo po `toCanvas()` – ta je jen přejmenování
    os podle machineType, ne zrcadlení, takže world ccw/cw sedí s G2/G3
    stejně pro soustruh i karusel).

    **Past č. 2 (odhalena až dodatečně, na karuselu):** první verze téhle
    opravy počítala křížový součin V G-KÓD ROVINĚ přes `toGcodePlane()`
    (world→G-kód osy), vzorcem okopírovaným z `convertCornersToPaths()`
    v CNC Editoru. Ten vzorec ale implicitně předpokládá roli Z=vodorovná
    osa/X=svislá osa – sedí to na soustruh (kde `toGcodePlane` osy
    PROHAZUJE, `gz=world x, gx=world y`), ale ne na karusel (kde
    `toGcodePlane` je 1:1, `gx=world x, gz=world y` – role gx/gz jsou
    OPAČNÉ než co vzorec čeká). Výsledek: u karuselu vyšel křížový součin
    s opačným znaménkem → G2/G3 obráceně, jen u karuselu (soustruh round-trip
    testem procházel, protože tam se role náhodou shodovaly). Počítáním
    přímo ve world rovině (bez převodu do G-kód roviny vůbec) odpadl důvod
    k případu-po-případu rozlišování a platí to pro oba typy stroje stejně.
    Ověřeno round-tripem (`originalArc` z `filletChamferAtCorner()` před
    zápisem vs. `reparsedArc` zpětně naparsovaný z vlastního zápisu přes
    🔄, přes `bridge.renderCncCodeToCanvas()`) – identické cx/cy/r na
    milimetry přesně, pro soustruh i karusel, včetně obou směrů (G02 i G03)
    a víc než jedné orientace rohu.

    `fitCadViewToNumPreview()` (⤢, přes `bridge.fitNumPreviewView`) dává
    přednost OBSAHU editoru před `state.numPreview` (živý náhled
    formuláře) – ten se tím, co se píše do editoru, vůbec nemění, takže
    slepé použití by po napsání/vykreslení G-kódu odskočilo na zastaralý
    bod z polí. Bounds editoru počítá `bridge.gcodeTextBounds()`
    (`storage/fileIO.js`) – stejný parser jako `parseGcodeToObjects()`
    (co používá 🔄), ale bez vedlejších účinků na plátno, takže jde rámovat
    i PŘED odesláním.

    Oblouk zadaný začátkem/koncem/R staví `arcFromEndpointsRadius()`
    (`js/utils.js`) – tutéž funkci používá i `parseGcodeToObjects()` pro
    `G02/G03 … R`, takže formulář a G-kód dají identický oblouk.
    Ručně psaný kód projde `normalizeGcodeText()` (`js/gcodeNormalize.js`) –
    parser tak nemusí znát lidské varianty zápisu (malá písmena, mezery,
    desetinná čárka, výrazy) a normalizace se dá testovat samostatně.
    `parseGcodeToObjects()` (`storage/fileIO.js`) vrací `{ objs, warnings }`
    (dřív jen pole `objs`) – `warnings` sbírá `G02/G03 … R` řádky, kde je R
    kratší než půlka vzdálenosti bodů (geometricky nesestrojitelné, dřív se
    tiše přeskočily beze stopy). Oba volající (`renderCncCodeToCanvas`,
    `importCncFile`) je hlásí toastem s číslem řádku a `console.warn` se
    všemi detaily naráz.
  - **Flexbox past: `.sn-help-details` má `overflow: hidden`** (kvůli
    zaobleným rohům jinde v appce). Ve flex sloupci to podle specifikace
    mění automatickou minimální výšku prvku na `0` – bez `flex-shrink: 0`
    by ho flexbox v tísni s klidem smrskl a OŘÍZL, místo aby nechal
    scrollovat obal. `.tab-scroll > * { flex-shrink: 0; }`
    (`css/style.css`) tohle plošně vypíná pro všechny přímé děti – platí
    pro obě záložky okna „Zadání objektu". Kdyby se `.tab-scroll` použil
    jinde s dítětem, které má vlastní `overflow`, hlídat totéž.
  - **`pointer-events` past: cokoli připojené přímo do `.calc-overlay`
    (sourozenec `.calc-window`, ne jeho potomek) zdědí
    `.calc-overlay-float { pointer-events: none }`** (schválně – plovoucí
    okno má nechat klikat na plátno pod sebou) a NEDOSTANE zpátky `auto`,
    protože ten přepíná jen `.calc-window`. Přesně tohle rozbilo popup
    kompasu rychlé volby úhlu (`wireAngleCompass()` v `numericalInput.js`
    ho appenduje do `root` = `.calc-overlay`) – byl neklikatelný a
    kompletně mimo hit-test (`elementsFromPoint` ho přeskakovalo, klik
    propadl na to, co bylo pod ním). Cokoli nového takhle připojovaného
    potřebuje vlastní `pointer-events: auto`.
  - **Z-index vrstvy plovoucích oken:** `.calc-overlay` (obyčejný modal)
    200, `.calc-overlay-float` (VK/Číselné zadání) 300, `.input-overlay`
    (`makeInputOverlay()` – offset/mirror/rotate/fillet…) 350. Skutečné
    rozhodovací dialogy s neprůhledným pozadím (`.input-overlay`) mají být
    NAD plovoucím oknem, i když ho vyvolá tlačítko UVNITŘ něj (např.
    ⌒/⌿ v číselném zadání) – jinak se dialog schová pod oknem, ze kterého
    vznikl.
  - `canvasPick.js` – sdílený jednorázový odběr kliku na CAD plátno (🎯
    „vybrat bod z výkresu"). Vědomě **mimo** `handleCanvasClick()`
    v `events.js`: tam by jeden klik zároveň zapsal souřadnici do
    formuláře a nakreslil aktivním nástrojem. Tlačítko odběr „nabije",
    další klik ho spotřebuje a odzbrojí – nástroje o ničem neví.
    Dotykový `touchend` visí na `document` v **zachytávací** fázi a čte
    `state.touchPrecision` (přesný zaměřovač z `touch.js`), aby se bod bral
    z křížku, ne z prstu – ve fázi AT_TARGET by obsluha plátna stihla
    zaměřovač schovat dřív.
  - `postDrawDialog.js` – dialog po kreslení
  - `gearPairDialog.js`, `threadDialog.js`, `grooveDialog.js` – specifické dialogy
  - `measure.js` – měření

### Dialogy pattern

```js
import { makeOverlay, onOverlayRemoved, makeDraggable } from '../dialogFactory.js';

const overlay = makeOverlay('typ', 'Nadpis', '<div>...</div>', 'moje-okno', {
  float: false,        // true = plovoucí okno bez tmavého pozadí
  closeOnEsc: true,    // u plovoucích oken dává smysl false (ESC patří nástroji)
  closeOnBackdrop: true,
});
if (!overlay) return;   // okno daného typu už je otevřené
onOverlayRemoved(overlay, () => { /* cleanup globálních listenerů */ });
```

`dialogFactory.js` vytvoří overlay + close button; `makeDraggable(win, handle)`
přidá tažení za lištu. `data-type` je zároveň **pojistka proti duplicitě** –
proto se třída `calc-overlay-float` jen PŘIDÁVÁ k `calc-overlay`, nikdy ji
nenahrazuje (jinak přestane fungovat i skrývání plovoucích oken
v `camSimulator.js`).

`closeOnEsc: false` nestačí samo o sobě – `events.js` má vlastní globální
ESC, který zavírá nejvyšší otevřený overlay. `makeOverlay` proto na takové
okno pověsí `data-keep-on-esc` a ten selektor v `events.js` vyřazuje.
Rozměry plovoucího okna patří na jeho vlastní třídu
(`.calc-overlay-float .moje-okno`), NIKDY se nepřepisuje
`.calc-overlay-float .calc-window` – ta patří plovoucí kalkulačce.

#### Focus polí × softwarová klávesnice (mobil)

Dialog po kreslení má hodnoty PŘEDVYPLNĚNÉ – uživatel je typicky jen potvrdí.
Automatický focus prvního pole (`inp.focus()` nebo atribut `autofocus`) ale
na mobilu okamžitě vysune softwarovou klávesnici; ta zakryje dialog i tlačítko
OK a uživatel ji musí nejdřív zavřít. Fokusuje se proto přes helper:

```js
import { focusInput } from '../dialogFactory.js';
focusInput(inp, { select: true });   // desktop: focus + select, dotyk: nic
```

`focusInput()` neudělá nic, když `isTouchDevice()` – médiový dotaz
`(pointer: coarse)`, tedy primární ukazovátko je prst. `makeOverlay()`
i `makeInputOverlay()` navíc na dotykovém zařízení strhnou atribut
`autofocus` JEŠTĚ PŘED vložením do DOM (po `appendChild` už je pozdě).
Klávesnice tak na mobilu vyjede teprve klepnutím na pole – a protože
`wireExprInputs()` při focusu obsah označí, psaní ho rovnou přepíše.
Na desktopu se nemění nic.

Výjimka jsou dialogy, jejichž JEDINÝ smysl je něco napsat (TEXT nástroj,
„Uložit jako", import G-kódu) – tam focus zůstává.

#### Dialog jako záložka sdíleného okna

Když má dialog žít vedle jiného v jednom okně (viz `combinedModal.js`),
rozdělí se na dvojici:

```js
export function renderMojeTab()          { return { html: '<div>…</div>' }; }
export function initMojeTab(container)   { /* listenery nad `container` */
  return { destroy() { /* odhlásit globální listenery */ }, refresh() {} };
}
```

Pravidla: `render*` je čistá funkce (žádný DOM, žádný stav), `init*` sahá
**jen** do předaného `container` (ne do `document`), stav drží v closure
(ne na elementu okna) a `destroy()` uklidí všechno, co viselo na
`window`/`document`/plátně. `refresh()` je volitelný – volá se po zobrazení
záložky (canvas má schovaný nulové rozměry). Celé okno (pro zavření nebo
dočasné skrytí) se hledá přes `container.closest('.calc-overlay')`.

---

## Testování

```bash
npm test              # Vitest (run once)
npm run test:cad      # bez CAM pipeline (~25 s) — výchozí mimo js/calculators/cam/**
npm run test:watch    # Watch mode
npm run test:coverage # s coverage
npm run lint          # ESLint — jen chyby (s cache, ~4 s)
npm run typecheck     # TypeScript nad JSDoc ve výpočetním jádru (~5 s, poprvé ~20 s)
npm run sw:check      # seznam assetů v sw.js × soubory (nic nezapisuje)
```

### Hlídače mimo běžné testy (běží v `test:cad`)

- **ESLint** (`eslint.config.js`, `tests/lint.test.js`). Jako CHYBA hlídá jen
  to, co je vždy bug: neexistující proměnná (`no-undef` — hlavně při stěhování
  kódu mezi soubory), zdvojený klíč / `case`, přepsaná konstanta či import…
  Stylistická pravidla (nepoužitá proměnná ap.) jsou jen varování —
  `npx eslint .` je ukáže, testy kvůli nim nepadají. Cizí knihovny
  (`lib/`, `js/lib/`) se nelintují.
- **Importy** (`tests/imports-resolve.test.js`): každý relativní import vč.
  dynamického `import('…')` vede na existující soubor s přesnou velikostí
  písmen (Windows ji toleruje, Linux / GitHub Pages ne).
- **DOM testy**: hlavička `// @vitest-environment happy-dom` (např.
  `tests/error-report.test.js`).
- **Vývojářské skripty** (`tests/dev-scripts.test.js`): `scripts/cam_debug.mjs`,
  `cam_face_debug.mjs` a `cam_gcode_repro.mjs` se spustí jako ručně a musí
  doběhnout, vypsat své oddíly a nenechat v `scripts/` dočasné soubory
  (do 13. 10. 2026 nepozorovaně padaly). `cam_gcode_repro` jede přes
  `tests/helpers/camHeadless.mjs`, takže `test:cad` zachytí i rozbitý headless
  běh CAM (~2 s). Nový skript, který čte zdroj aplikace, sem přidat.
- **Typová kontrola** (`scripts/typecheck.mjs`, `tsconfig.typecheck.json`,
  `tests/typecheck.test.js`). TypeScript (jen devDependency, aplikace se nemění)
  čte JSDoc v `js/calculators/cam/**`, `js/geom/**`, `js/geometry/**`. Soubory,
  které chyby měly už při zavedení (12. 11. 2026: 740 hlášek v 89 souborech,
  hlavně nepřesné JSDoc a DOM `.value` na `Element`), jsou v
  `scripts/typecheck-baseline.json` s povoleným počtem — ten smí jen klesat
  (`npm run typecheck -- --update`). Nový soubor v rozsahu musí být čistý.
  Config se schválně nejmenuje `tsconfig.json`, jinak by VS Code podtrhával i UI
  mimo rozsah. `js/types.js` má kvůli tomu `export {}` (jinak „is not a module").

### Nezávislý interpret NC programu (`tests/cam-nc-roundtrip*.test.js`, plná sada)

Generátor, simulace i kolizní testy počítají střed oblouku stejnou funkcí
(`getArcParams`) — kdyby se v ní nebo v prohazování G2/G3 spletly, spletou se
stejně a nic nespadne. `tests/helpers/ncInterpreter.mjs` čte vygenerovaný
program jako stroj, BEZ kódu aplikace (střed volí podle opsaného úhlu, ne
vzorcem kolmice), a pro každý díl × Sinumerik / Fanuc / Heidenhain hlídá:
(a) oblouk jde sestrojit (|R| ≥ půl tětivy − 0,005 mm, jinak alarm stroje),
(b) simulace jede tam, kam stroj (cíle bloků i body na obloucích, 0,001 mm),
(c) všechny tři systémy popisují tutéž dráhu. Z (b) plyne, že kolizní testy nad
`simPath` platí i pro stroj. Soustruh: všech 32 fixtures (~2,5 min);
`-variants`: výběr karuselů, flipX / flipZ, zleva, DIAMOF. Konvence: G2 = po
směru hodin v pohledu Z doprava, X nahoru; překlopení (flipX XOR flipZ) smysl
obrací; R < 0 = oblouk přes 180°. Program s I/K místo R interpret nahlásí —
při zavedení I/K ho rozšiř.

### GitHub Actions (`.github/workflows/testy.yml`)

Po pushi do `main` a u pull requestu běží `npm run test:cad` (Node 24, `npm ci`).
Plná sada `npm test` každou noc v 01:00 UTC (selhání → e-mail) a ručně:
Actions → Testy → Run workflow → „Plná sada". GitHub noční běh vypne po
60 dnech bez commitu (znovu zapnout tlačítkem „Enable workflow“).

### Hlášení chyb v aplikaci (`js/errorReport.js`)

Neošetřená chyba / promise rejection ukáže lištu „⚠ Něco se pokazilo“
s tlačítkem „📋 Zkopírovat pro Clauda“ (text chyby, místo, stack, verze
`APP_VERSION` z `constants.js`, prohlížeč — nic z výkresu). Šum prohlížeče
(ResizeObserver loop, „Script error.“, rozšíření) se ignoruje. Při změně
verze aplikace upravit `APP_VERSION` spolu s `package.json`.

### Struktura testů

```
tests/
├── geometry.test.js           # Geometrické operace
├── objects.test.js            # Správa objektů
├── dxf.test.js                # DXF import/export
├── cam-*.test.js              # CAM strategie a g-code regresní
├── gearPair.test.js           # Ozubení
├── state.test.js              # Stav aplikace
├── undoBatch.test.js          # Undo/Redo
├── ...
```

### Příklad testu

```js
import { describe, it, expect } from 'vitest';
import { addObject } from '../js/objects.js';
import { state } from '../js/state.js';

describe('objects', () => {
  it('adds line with id', () => {
    const obj = addObject({
      type: 'line', x1: 0, y1: 0, x2: 10, y2: 10,
    });
    expect(obj).not.toBeNull();
    expect(obj.id).toBeGreaterThan(0);
    expect(state.objects.length).toBe(1);
  });
});
```

> Poznámka: v testech používáme `fake-indexeddb` pro simulaci IndexedDB.

### Měření CAM drah napříč fixtures (`scripts/cam_sweep.mjs`)

Testy odpovídají „ano/ne". U zásahů do hrubování je ale potřeba i „za kolik" —
přísnější hlídání kolizí skoro vždy stojí ODEBRANÝ MATERIÁL a validátor ani
počet průchodů to neukáže. Na to je sweep:

```bash
node scripts/cam_sweep.mjs                       # celá sada (~60 s), obě varianty držáku
node scripts/cam_sweep.mjs part-8 range          # jen fixtures dle podřetězce
node scripts/cam_sweep.mjs --save=.cam-sweep-baseline.json   # před změnou
node scripts/cam_sweep.mjs --diff=.cam-sweep-baseline.json   # po změně
```

Pro každou fixture vydá úběr [mm²] a nálezy `validateToolpath` ve dvou
variantách držáku (`magazine` = nakreslený nůž z `DEFAULT_TOOL_MAGAZINE`
vnucený všem, `own` = sada jak je; `--holder=all` přidá `rect`) a ve dvou
standardech polotovaru (syrová silueta × offsetová čára). Běží jeden proces
na (fixture × varianta) — singleton `S` v `tests/helpers/camHeadless.mjs`
jinak kontaminuje mezi díly.



### Koho všeho se moje oprava dotkla? (`scripts/cam_fingerprint.mjs`)

Moduly v `cam/ops/` sdílejí DATA, ne jen soubory: `offsetXAt` čte 12 modulů,
do pole `passes` zapisuje 12 modulů, obálku držáku vidí 6. Oprava na jednom
místě se proto může projevit na dílu, o který vůbec nešlo — a rozdělení
generátoru do modulů ten dosah nezmenšilo, jen zpřehlednilo.

```bash
node scripts/cam_fingerprint.mjs --save=pred.json    # PŘED zásahem (~35 s)
# …oprava…
node scripts/cam_fingerprint.mjs --diff=pred.json    # PO zásahu
```

Vypíše, u kterých z 26 fixtures se PROGRAM změnil, a u každé první odlišný
řádek G-kódu (`--full` vypíše všechny). Je-li mezi nimi díl, kterého se oprava
týkat neměla, zasáhla něco sdíleného.

**Rozdíl proti sweepu:** sweep měří ÚBĚR a KOLIZE, tedy jestli je výsledek
DOBRÝ. Fingerprint měří SHODU PROGRAMU, tedy jestli se vůbec něco změnilo —
stejný úběr může vzniknout z jiné dráhy, což sweep neukáže. U refaktoringu
(přesun kódu beze změny chování) musí být otisk shodný BAJT PO BAJTU; tak se
28. 8. 2026 ověřovalo všech patnáct řezů při rozdělení generátoru.

Otisk je deterministický (ověřeno dvěma běhy po sobě). Z programu se vyhazuje
řádek `Datum:` — jinak by se lišil každý den.

---

## Checklist pro přidání feature

1. [ ] Přidej typ do `types.js`
2. [ ] Implementuj v `tools/<name>Click.js` nebo `calculators/<name>.js`
3. [ ] Zaregistruj export v `tools/index.js` nebo přímo v UI
4. [ ] Přidej UI tlačítko do `index.html` / `ui.js`
5. [ ] Přidej test do `tests/`
6. [ ] Spusť `npm test`
