# Pravidla generování hrubovacích drah

> **Jediný platný zdroj pravidel.** Každé pravidlo je jedna jednoznačná
> podmínka, kterou jde automaticky ověřit na hotovém programu. Program je
> správně, právě když splní všechna schválená pravidla. Platí stejně pro
> každou destičku; obrábění zleva je zrcadlo zprava.
>
> Pravidla schvaluje uživatel. Neschválené je označené **NÁVRH**.

---

## Pravidlo 1 — Úseky ✅ schváleno

**Díl se rozdělí na úseky. Úsek končí tam, kde čára zanoření vyjede
z materiálu.**

- Čára zanoření vede od kontury šikmo nahoru pod úhlem zanoření.
- Hranice úseku leží na **patě** té čáry (kde začíná na kontuře).
- Čára, která z materiálu nevyjede, díl nedělí.
- Materiál = polotovar až po **offsetovou čáru** (nakreslený polotovar +
  Přídavek X/Z polotovaru), stejně jako v pravidle 9 (uživatel 31. 10. 2026:
  „udělat, že materiál je až po tu offsetovou čáru"). Hranice úseku leží tam,
  kde čára zanoření vyjede z offsetové čáry, a vrch úseku je na ní.
- **Údolí polotovaru — KARUSEL a SOUSTRUH CIK CAK** (schválil uživatel 4. 11. 2026, karusel: „zprava doleva
  by první úsek měl být z S7 X557 a pak ta druhá část"): když vrch polotovaru
  (offsetová čára) klesne a zase stoupne víc než o ap a žádná hranice od čáry
  zanoření v tom údolí není, úsek končí na **konci dna údolí polotovaru na
  straně začátku obrábění** (pata stěny, ze které se do údolí sjíždí — S7).
  Úsek nad touto hranicí jede **celý až na dno** jako každý jiný (uživatel
  5. 11. 2026: „z pravé strany nedělit a jet až dolů"); jen **vlevo od
  prvního hrbu u hranice** (kde pod dnem údolí stojí materiál dalšího úseku)
  nejede pod výšku dna údolí („má to jít jenom k S7, ne až dolů"). To pod
  ní vezme další úsek — spodek až ke stěně hrbu i za hranicí (pravidlo 20),
  kapsy zprava doleva. `ops/sections/stockValleys.js`, `orderSteps`,
  `dropBelowValleyFloor` (zigzagValley.js). Na soustruhu jen u Cik cak, zprava i zleva (uživatel 5. 11. 2026: „přidej
  to teda na ten soustruh v tom cik cak"); ostatní soustruh ne — odlitek
  tam kopíruje díl a „údolí" má skoro všude, hranice navíc změnily ✂ Po
  úsecích u 27 soustruhových fixtures a zleva přidaly kolize (kontrola
  5. 11. 2026). Zleva schválil uživatel 5. 11. 2026 („ano zapni“): vrstva
  jinak přeskočila rychloposuvem nad kusem do další oblasti. Přepínač `stockValleys` v calculatePipeline.js.
- **Údolí polotovaru — SOUSTRUH PODÉLNĚ, jen s volbou „Nepřejíždět mezi hrby“**
  (uživatel 12. 11. 2026: *„bral by se napřed ten první hrb a zanořovalo se
  až do hloubky [dna údolí]. Pak by se dodělal ten druhý hrb a teprve pak by
  se dodělalo to zanořování od toho bodu, ať to tam ten druhý hrb nepřeruší,
  a to zanoření může jít až úplně dolů“*). Hranice na dně údolí polotovaru
  jako výš; ✂ Po úsecích pak obrábí: úsek před údolím **jen po výšku dna
  údolí**, úsek za údolím **jen po výšku dna údolí**, potom **oba úseky
  vcelku pod dnem údolí** (vrstvy jen do výšky dna, mřížka hloubek celého
  úseku), pak další úseky. Žádná vrstva tak nepřejíždí rychloposuvem z hrbu
  na hrb. Dokončení jede jednou na konci. Výchozí vypnuto (`prms.humpFirst`),
  bez volby se nic nemění. **I „🔄 Dráhy"** (uživatel 29. 11. 2026: „Dráhy jako
  Po úsecích"): se zapnutou volbou a údolím, které úseky rozdělí, generují
  totéž jako ✂ Po úsecích; bez takového údolí jeden program jako dřív
  (`refreshBySections`, `cam/sim/humpFirstOption.js`). `ops/sections/humpFirst.js`,
  `tests/cam-hump-first-sections.test.js`.
- Jiné dělení neexistuje — **nikdy** uprostřed údolí kontury ani uprostřed hrbu.
- **Upichovák podélně nehrubuje** (rozhodnutí uživatele 25. 9. 2026) —
  hrubuje se jím jen čelně, tvar objede dokončení. Úseky proto nemá.

## Pravidlo 2 — Držák se musí vejít ✅ schváleno

**Nástroj smí být jen tam, kde se vejde držák.**

- Obrys držáku = nakreslený obrys + „Virt. zvětšení držáku" (na straně
  obrábění, nebo dokola podle přepínače).
- V pásu od hrotu po okraj držáku na straně obrábění nesmí nic sahat výš
  než spodek držáku — ani díl, ani materiál, který v tu chvíli stojí.
- Kontroluje se každá poloha: nájezd, řez, dojezd.
- **Hlídá se celý držák, i část PŘED hrotem ve směru jízdy** (neutrální
  držáky SRDCN, PDNNN: tělo ±12,5 mm kolem hrotu). Na konci vrstvy a na
  dojezdu po kontuře nesmí přední část vjet do materiálu, který tam
  v tu chvíli stojí (za hranicí rozsahu, stěna) — vrstva / dojezd skončí
  dřív. *(Rozšířeno 11. 12. 2026, schválil uživatel.)*
- **Čelně platí totéž** (13. 12. 2026): čelní průchod jede radiálně a před
  hrotem (strana dalších vrstev) stojí materiál v plné výšce. Přední část
  neutrálního držáku se hlídá proti syrovému polotovaru a kontuře; průchod
  se zkrátí, nebo vynechá, a upozornění to řekne (`ops/face/holderFront.js`).
  Držák, který před destičku nepřesahuje (upichovák), se nehlídá.
- Kde se držák nevejde, dráha začne/skončí dřív a zbytek se nahlásí.
- **Uzavírací krok řetězu** (rampa od kotvy, 22. 12. 2026) se vydá, jen když
  držák podél rampy nevjede do SKUTEČNÉHO polotovaru víc než 0,5 mm²
  (zbytek po dosavadních průchodech oříznutý na polotovar bez vůle — pás vůle
  není materiál). Ap 6, úsek 9 WL: kolize 11,3 mm². `ops/roughLong.js`
  `closeRamp`, `ops/long/residualGuard.js`.

## Pravidlo 3 — Hloubka záběru (ap) ✅ schváleno

**Každá vrstva má přesně ap, jak je zadané. Jediná vrstva, která smí být
tenčí, je ta poslední — a ta se udělá vždy.**

- Na dně ani na schodu nesmí zůstat víc než přídavek.
- **Výjimka (volba „i u čelního“, uživatel 29. 11. 2026):** se zaškrtnutým
  „Hrub. bez schodků“, ale bez „i u čelního“, vrstva u stěny, která stoupá
  víc do X než do Z (čelní stěna), nedojíždí po stěně. Schod na ní zůstává
  pro čelní operaci nebo dokončování. Se zaškrtnutým „i u čelního“ platí
  pravidlo 3 beze změny. `isFaceLeadOut` v `cam/ops/long/openPass.js`;
  kontrola: štítek „schod čelní stěny“, `tests/cam-rules-face-stair.test.js`.
- Tenčí vrstva mezi dvěma plnými je chyba.
- Rampa ani vjezd nesmí vzít víc než jednu vrstvu naráz.
- Kde generátor vrstvu vynechal (držák, kolmý vjezd, kapsa bez vjezdu),
  hlubší vrstva pod jejím materiálem nejede: rovná část skončí tam, kde by
  nad ní stálo víc než ap; skončila-li by tak už rampa, průchod vypadne;
  nahlásí se se zónou (pravidlo 10). Při 0° to platilo už dřív
  (`plungeZero.js`), od 9. 12. 2026 při každém úhlu jen pod zónou vynechané
  vrstvy (`ops/long/skippedLayerClip.js`; odlitek uživatele zleva přes
  kapsu: tříska 12 mm při ap 4, `lathe-left-pocket-under-skipped`).
- Polička nad vrstvou, na kterou vrstva vyjede po stěně, se dobere dojezdem
 „bez schodků“ — stopa offsetu začíná na hloubce vrstvy, ne u paty stěny
 (10. 12. 2026, odlitek zleva pod kuželem: držák u paty zahodil celý dojezd;
 `ops/long/segUtils.js` `startLeadOutAtDepth`, `lathe-left-shelf-under-cone`).
- Polička u stěny na začátku vrstvy, za kterou kontura spadne na nižší dno,
 dostane vrstvu na dně jako plošina: hloubka pod ní ji podjede, hloubka nad
 ní tam polotovar nemusí mít (22. 12. 2026, odlitek úsek 6 DN zleva s ap 6:
 polička X10,04 Z140–164 pod šikmým odlitkem, pás 6,6 mm). Jen kde polotovar
 leží mezi poličkou a předchozí hloubkou a držák se se špičkou na poličce
 vejde; nad předchozí hloubkou ho nevzal držák a zbytek hlásí varování (`ops/long/floorLayers.js` `plateauFloors`,
 `tests/cam-sweep-ap6.test.js`).
- Kapsa mezi hranicí hrubování a koncem 📐 rozsahu Z se zužuje k místu, kde
 hranice protne konec rozsahu. Poslední vrstva kapsy se udělá i tam: těsně
 nad hranicí, rampou po hranici (12. 12. 2026, odlitek úsek 2 nožem PDNNN:
 vrstva X33,23 měla okno 0,3 mm, další hloubka žádné — pás Z107…115 stál
 0,23 mm nad hranicí; `ops/long/rangeEndClose.js`). Totéž, když poslední vrstva
 kapsy končí rovným dojetím na své hloubce až na konec rozsahu (22. 12. 2026,
 ap 6 úsek 2 DN: X37,23 → klín 4,4 mm); je-li hranice nad přímkou rampy
 vypouklá, vjíždí se po ní nejvýš pod úhlem zanoření a vrstva leží tam, kam
 vjezd dosáhne.
- První hloubka oblasti (nad ní není vrstva ani 📐 X max) dojede jako kapsa
 po obrysu nahoru o ap — tam by ležela vrstva nad ní (22. 12. 2026, ap 6
 úsek 9 DN zleva: zbytek 3,25 mm na stěně údolí; `ops/long/pocketPass.js`
 `attachStepLeadOut`).
- **Výjimka (uživatel 23. 11. 2026):** první vrstva pod tenčím polotovarem
  smí být tenčí. Vrstvy jedou v jedné mřížce úseku; kde polotovar leží níž,
  první vrstva pod ním vyjde tenčí (lathe-zigzag-left-10 `N240` 1 mm při
  ap 8). Platí pro samostatný průchod i pro vrstvu, která dál jede pod
  vrstvou nad sebou (zčásti pod předchozí vrstvou, zčásti pod tenčím nebo
  šikmým polotovarem — lathe-face-casting-axial `N5680`). Přeložení mřížky
  by ušetřilo nejvýš jeden krátký průchod a měnilo sdílený výpočet vrstev.
- **Výjimka — cik cak v úzkém V (uživatel 24. 11. 2026):** kde se rampa
  o ap pod úhlem zanoření do další vrstvy nevejde (V se dolů zužuje), vloží
  se mezivrstvy, aby rampa pod úhlem zanoření vešla — vrstvy tam smí být
  tenčí (lathe-zigzag-left-10: mezivrstva X49,657 mezi X55 a X47).
  `ops/zigzagFloor.js` `fitRampLayers`.
- **Výjimka — čelně u šikmé hranice (uživatel 16. 12. 2026, „hustší vrstvy“):**
  když konce vrstev jdou po hranici k ose a spodní hrana destičky je
  skloněná (CB/SB 15°, DN), hrana bere Δz + tan θ · Δx (odlitek úsek 1, CB:
  4,29 mm při ap 4). V pásu podél takové hranice se vrstvy rozdělí
  rovnoměrně tak, aby tříska byla nejvýš ap — vrstvy tam smí být tenčí
  (nejméně ap − 0,2, je-li krok sám menší, úměrně). Poslední vrstva marche
  zůstává na svém místě. `cam/ops/face/edgeChipLayers.js`,
  `tests/cam-sweep-face.test.js`. Průchody pásu nesou `edgeChipBand` a kontrola
  pravidel je jako „tenkou vrstvu uprostřed“ nehlásí (20. 12. 2026).
- **Tolerance — polygon, první vrstva (uživatel 23. 11. 2026):** mřížka
  vrstev počítá se středem nosu, destička řeže o rádius nosu níž. První
  vrstva pod polotovarem proto smí vzít až ap + rádius nosu (part-4: 2,7 mm
  při ap 2,5 a R 1,2). Další vrstvy jsou od sebe přesně ap.
- **Výjimka — čelní hrubování (uživatel 23. 11. 2026):** pás nad čelem mezi
  offsetovou čarou polotovaru (pravidlo 9) a první vrstvou mřížky se dělí
  rovnoměrně (face-cylinder Z51 → 49,5 → 48 po 1,5 při ap 2), ne na plnou
  vrstvu a tenký zbytek. Platí i pro víc vrstev po téže rozteči (22. 12. 2026,
  ap 6 úsek 1 DN: pás 8,9 mm na 2 × 4,45 pod vrstvou na mezi).
- **Výjimka — kulatá čelně pod osazením (uživatel 26. 11. 2026):** první
  kroky sestupu pod úhlem zanoření (pravidlo 6) hned pod osazením smí vzít
  víc než ap, nejvýš rádius nosu. Vrstvy nad nimi kvůli osazení nedojely
  a krok bere horní půlkou nosu sloupec pod osazením (part-23 R10 9,2 mm
  při ap 4, part-18 R8 5,6 / 4,9 / 3,5 mm při ap 3; další kroky už ap).
  Menší záběr by chtěl krok v X ~0,2 mm (≈ 20× víc průchodů); zkrácení
  průchodů se řetězí a nechá velký zbytek (zkoušeno a vráceno). Aplikace
  varuje („Zanoření do plného materiálu … zkráceno“).
  Platí i pro sestup **pod mezí držáku** (uživatel 16. 12. 2026): vrstvy
  zkrácené držákem nedojely a poslední vrstva u konce 📐 rozsahu, před kterou
  už materiál není, jede hlouběji (odlitek úsek 1, RD R6: 2 mm níž, 5,01 mm
  při ap 4). Mělčí vrstva je ta nejbližší nad ní, i když leží blíž než ap.
  Odhad třísky pro hustší pás měří sloupce až za konec předchozí vrstvy
  a vršek řezu bere ze stopy nástroje (tělo nad nosem), jako model úběru
  (22. 12. 2026, ap 6 úsek 1 R3 pod sražením 45°: 6,42 mm → hustší pás).
  Zbytek nad vrstvou zkrácenou držákem, který by vzala horní půlka jejího
  nosu, leží v zóně varování držáku (ap 6 úsek 7 RD zleva: 5,06 mm).
  Sestup je i drobný (od 0,01 mm, 23. 12. 2026): na strmé části nosu přidá
  i malý posun konce víc než toleranci (ap 1 úsek 1: RD 0,085 mm pod mezí
  držáku → 1,14 mm, R5 0,049 mm pod stěnou → 1,07 mm).
- **Výjimka — roh čela u osy (kulatá podélně, uživatel 25. 12. 2026):** hrot
  u osy na čele smí zůstat do max(1,25 mm, R·sin α + 0,2), α = odklon čela od
  kolmice k ose; bere ho dokončení do X0 / čelní operace. Další vrstva by
  ubrala zlomek mm² (ap 1,5 + přídavek 0,2, úsek 1 R5: 1,22 mm, 0,21 mm²).
  Kontrola: štítek „roh čela u osy“.
- **Čep u osy (čelně):** vrstva nad vrškem dílu přejede osu, aby obrys
  destičky pokryl sloupec u osy celou výškou vrstvy; strop přejezdu
  max(2 × R, 3 mm) určil uživatel 18. 12. 2026. Čep, který strop nechá, se
  hlásí („Čep u osy: …“, zóna). Dojezd po čele, který končí na ose, přejede osu
  vodorovně o týž přejezd, když čelo v pásu přejezdu nesahá nad konec dojezdu
  (22. 12. 2026, ap 6 úsek 1 DJ/TG: čep 3,2 mm nad kuželovým čelem). Po zrcadle
  kuželového čela ne: klesá strměji, než smí vedlejší břit (pravidlo 6).
  `ops/face/axisOvertravel.js`.
- **Výjimka — první čelní vrstva u meze koníku / čelistí (uživatel 28. 11. 2026):**
  plátek nesmí za mez a obrys sahá za střed nosu, takže blíž k čelu se vrstva
  postavit nedá a první vrstva vezme víc než ap (round-r10-face-small-fillet
  R10 u koníku Z79,37: 10,5 mm při ap 4). Smí nejvýš tolik, kolik hlásí
  varování aplikace („Koník Z …: první čelní vrstva vezme … mm“). Řešení je
  v nastavení (mez, menší destička), ne v dráze.
  Totéž platí u **hranice 📐 rozsahu na začátku úseku** (uživatel 18. 12. 2026):
  za hranici plátek nesmí (pravidlo 11), vrstvy blíž k ní se slijí do jedné na
  mezi a ta vezme víc než ap, když čelo polotovaru leží těsně za hranicí
  (odlitek úsek 7 zleva, RD R6: 5,03 mm při ap 4). Varování „Začátek 📐 rozsahu Z:
  první čelní vrstva vezme … mm“.

---

## Pravidlo 4 — Začátek a konec vrstvy ✅ schváleno

**Vrstva začíná a končí jen tam, kde začíná nebo končí její materiál
(u stěny, na hraně polotovaru, na hranici úseku). Nikdy uprostřed hrbu ani
uprostřed rovné plochy.**

## Pravidlo 5 — Posuv jen v materiálu ✅ schváleno

**Posuvem (G1) se jede jen tam, kde se řeže. Přes vzduch a přes už
obrobené místo se jede rychloposuvem nad materiálem.**

- Axiální úsek dojezdu „bez schodků“, který celý leží v už vybraném
  (dynamický zbytek plnou stopou destičky, práh 0,01 mm²), jede `G0 Z` —
  geometrie se nemění (22. 12. 2026, ap 6 úsek 5 DN: 33,7 mm údolím, které
  vybrala vrstva nad ním po obrysu; `gcodeEmit.js` `emitLeadOutLine`).
- Čelně: úvodní úsečka dojezdu na kuželu destičky (vybrala ji hrana už při
  řezu vrstvy) jede `G0`. Když stěna stoupá od osy a `G0 Z` v X konce řezu by
  vjel do dílu, jede se nejdřív `G0 X` zpět po vybrané vrstvě na X konce úsečky,
  pak `G0 Z` o 0,5 před její konec a zbytek posuvem. Obě rychlé dráhy se měří
  rozdílově skutečným obrysem destičky proti oběma zbytkům (22. 12. 2026, ap 6
  čelně úsek 1 SB: 3,8 mm; `ops/roughEmit.js` `emitFaceLeadOutHeadRapid`).
- Podélně: úvodní úsečka dojezdu se nahradí rychloposuvem v X a posledními 0,5 mm
  posuvem, když to, co náhradní dráha nevezme, je pod prahem tohoto pravidla
  (0,01 mm² na mm; dřív 0,005). Ap 6 úsek 2 RD: výstup po stěně 6 mm, kterou
  vybrala kružnice nosu R6, ubral 0,039 mm² (`emitLeadOutHeadRapid`).
- Sestup na hloubku před rampou (`emitFeedToDepth`) se zapisuje do modelu
  zbytku emise. Bez toho rampa za ním „řezala“ roh, který vzal už sestup,
  a jela posuvem vzduchem (ap 6 úsek 8 R5 zleva: 3,7 mm; `gcodeEmit.js`).

## Pravidlo 6 — Zanoření do plného materiálu ✅ schváleno

**Do plného materiálu se zanořuje pod úhlem z nastavení „Úhel zanoření".
Kolmo jen tehdy, když je v nastavení kolmo (90°).**

- **Polygon: plátek nesmí řezat dvěma stranami najednou.** Řeže jen přední
  (hlavní) hrana a špička. Žádný posuv k ose — rampa, zanoření ani sjíždění
  po kontuře dolů — nesmí být strmější než spodní (vedlejší) hrana plátku,
  jinak by řezala i ona. Platí při zanořování i při podélném hrubování, ať
  je v nastavení cokoli. Materiál, kam by musela sáhnout spodní hrana,
  zůstane stát a nahlásí se.
- **Kulatá:** přednastaveno 45°; smí i kolmo, pokud je tak nastaveno.
- **Cik cak — jáma (uživatel 24. 11. 2026):** do vrstvy, ve které má střed
  nosu na rampu méně než 1 mm (jáma na dně užší než nos), se rampa pod úhlem
  zanoření nevejde ani s mezivrstvami — tam smí sjezd strměji.
- **Kulatá u strmé stěny kolmo** (uživatel 11. 11. 2026: *„v místech, kde je
  potřeba, nastavit ten úhel 90°"*): u stěny strmější než úhel zanoření se
  do vrstvy sjede po stěně kolmo (nos po offsetu stěny), jinde platí úhel
  zanoření. Hrubování se proto neřídí mezní čárou zanoření, dokončování ano
  (pravidlo 15). Bez toho u stěny zůstal klín (karusel: až 63 mm). Zapíná
  ho přepínač „Kolmo u strmé stěny" (`prms.wallPlunge`, výchozí VYPNUTO —
  mění vrstvy pravidla 7 a s ním 11. 11. 2026 neprošly řetězy ramp
  pravidla 14 a údolí kulaté R10). Jen podélné hrubování (karusel: Čelně po
  X); klíč plátku `wallPlunge`; při 0° se nezanořuje vůbec. Kontrola: P6 bere sjezd po hrubovacím offsetu dílu jako
  „po stěně". `cam/ops/long/rule7Layers.js`, `tests/cam-round-wall-plunge.test.js`.
- **Čelně (kulatá)** — upřesnění uživatele 13. 10. 2026: krok do strany je ap,
  takže i do plného materiálu jde průchod nejvýš o ap·tan(úhel zanoření) pod
  dno předchozí vrstvy (při 45° o ap) a další zase o ap níž — ne kolmo, jinak
  hrozí vylomení držáku s plátkem. Kde je vedle vzduch (čelo, osa, za koncem
  polotovaru), mez neplatí. `cam/ops/face/plungeDescent.js`.
- **Upichovák:** kolmo (to je jeho normální zanoření).
- **0° = bez zanořování** (pokyn uživatele 28. 9. 2026, schváleno 11. 11. 2026):
  při podélném hrubování se do materiálu nezanořuje vůbec — žádná rampa,
  kapsa ani sjíždění po kontuře k ose. Vrstva jen tam, kam se vjede ze
  vzduchu vodorovně (pravidlo 10, bod 2); zbytek zůstane stát a nahlásí se.
  Upichovák (vždy kolmo) a čelní hrubování (jede radiálně) se to netýká;
  nájezd dokončování jede dál pod úhlem plátku. Kontrola: žádný řezný posuv
  hrubování k ose (P6 s limitem 0°). `plungeDisabled()` v `cam/camMath.js`,
  `cam/ops/long/plungeZero.js`. **Karusel po X** (pravidlo 21) stejně jako
  soustruh — „k ose" je tam dolů ke stolu (uživatel 11. 11. 2026). Cik cak
  0° nezná, jede s úhlem plátku.
- Rampa nikdy nevezme víc než jednu vrstvu (ap) — viz pravidlo 3.
- **Svislý sjezd vedle čela** (22. 12. 2026): vrstva u čela materiálu sjíždí
  svisle o Vůli Z + R před ním, ale bok natočené destičky sahá před nos.
  Ubral-li by sjezd bokem ze skutečného zbytku víc než dotek (0,5 mm²), nájezd
  se odsune od čela (po 0,25 mm, nejvýš 6 mm; ne do stěny ani s držákem
  v materiálu). Odlitek ap 6, úsek 6 DN zleva: 0,63 mm². `cam/ops/approachFlank.js`.

## Pravidlo 7 — Vrstva jede až na konec, pravá strana nejdřív ✅ schváleno

**Každá vrstva jede až na konec, dokud nenarazí na hotovní konturu. Když
kontura vystoupí (hrb), vrstva kopíruje její tvar a pokračuje dál až na
konec. Pak se vrátí na začátek a jede další vrstva.**

- Nejdřív se dodělá **celá pravá strana** (před hrbem) vrstvu po vrstvě až
  dolů.
- Teprve když je pravá strana hotová, přejede se přes hrb a dodělá se
  zbytek na druhé straně, zase po vrstvách až dolů.
- Přes hrb se nepřejíždí, dokud pravá strana není hotová.

Příklad (díl uživatele 24. 9. 2026, `projekt_2026-09-24 (3).camprog`,
polygon): vrstva, která jede až na konec a kopíruje hrb:

```
N360 G1 Z236.412 F0.25
N370 G1 X51.481 Z236.161 F0.25
N380 G1 X51.481 Z220.925 F0.25
N390 G1 X51.477 Z220.912 F0.25
N400 G1 X50.545 Z217.432 F0.25
N410 G1 X50.545 Z195.278 F0.25
N420 G1 X52.545 Z197.278
```

Pak pravá strana po vrstvách (N450 Z237.082, N560 Z237.751, N690 Z238.421 …)
až úplně dolů, a teprve potom za hrbem (N510 G1 Z195.278 a dál dolů).

### Upřesnění uživatele 29. 9. 2026 — jeden postup, který se opakuje

Pravidlo platí pořád dokola, stejnou logikou, pro celý úsek:

1. Vrstvy jdou shora dolů po ap. Každá jede přes celou oblast až na konec.
2. **První** vrstva, která při jízdě narazí na hotovní konturu (hrb, čelo
   dílu), konturu kopíruje a jede dál **až na konec** oblasti.
3. Pak se vrátí a dodělá se **všechno před tím dotekem** (ze strany, odkud
   se jede — zleva levá, zprava pravá) vrstvu po vrstvě **až dolů**.
4. Pak se přejede za dotek a pokračuje se **stejnou logikou**: vrstvy dolů,
   dokud další vrstva nenarazí na hotovní konturu → ta jede až na konec →
   dodělá se to před ní až dolů → přejede se dál …
5. Vrstva za hrbem začíná tam, kde začíná její materiál — u stěny, kde
   vrstva nad ní ze stěny sjela, a dál jde po stěně dolů (pravidla 4 a 6).

Příklad (díl uživatele 29. 9. 2026, `projekt_2026-09-29 (6).camprog`,
kulatá R 10, zleva, úsek 1):
- vrstva X 39,118 narazí na čelo dílu (bod 27, X 30,566 Z 0) → vyjede po čele,
  jede po plošině, sjede do vybrání a pokračuje až na konec,
- pak se dodělá levá strana před čelem (odlitek Z −8…0) po vrstvách až dolů,
- vrstva X 36,618 narazí na hrb (bod 23, X 27,056 Z 55,47) → kopíruje ho a jede
  až na konec (`N920 G1 Z50.002` … `N1300 G1 Z106.017` jedním průchodem),
- pak se dobere kruhové vybrání až na dno (`N1200 G3 X29.727 Z35.100`),
- pak se přejede za hrb a údolí se dělá po vrstvách od stěny (X 36,618
  Z 72,614, kde vrstva nad ním sjela) až dolů.

Doplněno uživatelem 29. 9. 2026 večer (díly `projekt_2026-09-29 (7)–(9)`):

6. **Plošina na vrcholu hrbu**, přes který vrstva přejede, se nejede zvlášť
   — vrstva, která hrb kopíruje, ji obrobí. (Dřív se napřed jela plošina
   za kruhovým vybráním a teprve pak vrstva od začátku.)
7. **Na mezi úseku** vrstva, jejíž krátké tělo za nájezdem nic neubere,
   končí na konci nájezdu — žádný přejezd k mezi a šikmý návrat zpět
   („taneček" u meze úseku 1).

- Hrb, jehož vrchol leží nad stropem 📐 X max (pravidlo 12, u kulaté + R),
  vrstva kopírovat nesmí — přeruší se na něm a kontrola to za porušení
  nebere (`scripts/lib/camRuleHump.mjs`, `xCap`; odlitek uživatele, úsek 5,
  12. 12. 2026). Test: `tests/cam-casting-neutral-holder.test.js`.

## Pravidlo 8 — Pořadí úseků ✅ schváleno

**Úseky se obrábějí po řadě od strany, odkud se obrábí — Ú1, Ú2, Ú3, … —
každý celý najednou (po vrstvách ap až dolů), pak další.**

- Změněno uživatelem 25. 9. 2026 (dřív: začínalo se u největšího průměru
  a úsek se přerušoval na výšce sousedního — vznikalo víc částí než úseků,
  „mám 4 úseky, mají být 4 části").
- Číslování úseků: od strany, odkud se obrábí (zprava: Ú1 vpravo; zleva:
  Ú1 vlevo).

- Platí jen mezi úseky, které odděluje čára zanoření vyjíždějící
  z materiálu (pravidlo 1). Kde čára vyjíždí až na konci (údolí, ze kterého
  čára nevyjede uprostřed), se bere vcelku jako teď — dělit tam by rozbilo
  hlídání ap.

---

## Pravidlo 9 — Polotovar končí až na offsetové čáře ✅ schváleno

**Kde vrstva začíná, kde končí a jestli je před ní vzduch, rozhoduje
offsetová čára polotovaru (nakreslený polotovar + Přídavek X/Z polotovaru,
tečkovaná čára). Ta čára JE materiál.**

- Uživatel 31. 10. 2026: *„ta offsetová čára je materiál … když je materiál
  větší, tak místo aby se překresloval výkres s polotovarem, tak se přidá
  přídavek, a to je ta offsetová čára — takže polotovar končí až u té
  offsetové čáry."* Nahrazuje znění z 29. 9. 2026 („rozhoduje nakreslený
  polotovar").
- Platí pro všechny operace (podélně, čelně, zleva, dokončování, doběhy
  a dojezdy na konci úseku i za koncem dílu).
- Kus vrstvy je materiál, jen když z odlitku velkého až po offsetovou čáru
  opravdu něco ubere. Pouhý dotek nosu (tečně, krajem) nestačí.
- Vrstva, která neubere nic ani z odlitku až po offsetovou čáru, se nevydá —
  ani krátký kus, ani vrstva, která jen setře setiny po vrstvě na schodu.

## Pravidlo 10 — Vjezd do vrstvy ✅ schváleno

**Do vrstvy se vjíždí jedním postupem, v tomto pořadí — první možnost,
která projde, platí:**

1. **Po stěně** od mělčí vrstvy — sjezd nejvýš pod úhlem zanoření
   (pravidlo 6), sloupec nad začátkem sjezdu už vybraný.
2. **Ze vzduchu vodorovně** — pod nosem ani těsně před začátkem není
   polotovar.
3. **Rampou** pod úhlem zanoření, co nejblíž začátku vrstvy — tam, kde je
   nad začátkem rampy už vybráno (nebo tam polotovar nikdy nebyl) a kam
   se dá dojet rychloposuvem. Na rampu mělčí vrstvy navazuje další rampa
   po téže přímce (řetěz), jen když mělčí vrstva sama vjela rampou.

- Každý vjezd musí projít držákem (pravidlo 2); kde se nevejde nic,
  vrstva se vynechá a nahlásí.
- **Vjezd, který nic neubere, se nepočítá:** když vjezd a cesta až k dalšímu
  materiálu vrstvy nic neuberou, vrstva začne až u dalšího materiálu
  (dřív: rampa u hrbu do vzduchu a přejezd údolím, `G0 Z154.272`).

## Pravidlo 11 — Nic za hranicí úseku ✅ schváleno

**Nástroj se vjezdem nedotkne materiálu za začátkem úseku nebo rozsahu
(hotový sousední úsek, polotovar za hranicí rozsahu).**

- Nos ani zadní půlkou nesmí sáhnout do stěny, kterou nechal sousední
  úsek. Kde by se dotkl, vjíždí se až tam, kde je celý mimo.
- Klín, který tím u hranice zůstane, je klín pod mezní čarou
  (pravidlo 6) — nahlásí se.
  Hlásí ho varování „Začátek 📐 rozsahu Z (pravidlo 11)" se zónou: obálka
  destičky v polohách, kde se nedotkne polotovaru za hranicí, proti obálce
  bez té podmínky (12. 12. 2026, odlitek úsek 3, strmý svah za Z107,236).
  `cam/ops/long/boundaryWedge.js`, `tests/cam-casting-neutral-holder.test.js`.
- Kotva rampy u hranice se hledá i v polotovaru ZA hranicí (neořezaná
  silueta): rampa, která by začínala v materiálu za hranicí, neexistuje
  (10. 12. 2026, převis odlitku zleva: kolmý sjezd `G1 X15.266`).
  `cam/ops/long/entryRamp.js`, `tests/cam-left-ramp-beyond-range.test.js`.
- První kotva řetězu ramp u hranice se posune dovnitř rozsahu, kde je
  obrys destičky celý mimo materiál za hranicí — svislý sjezd na kotvu
  jinak škrtl bokem destičky o polotovar stoupající za hranicí (10. 12. 2026,
  odlitek zleva na boku oblouku R24,5: `G1 X22.690`). Nejvýš o 15 mm, jinak
  se kotva nezaloží. `cam/ops/long/boundaryAnchor.js`,
  `tests/cam-left-boundary-anchor-slope.test.js`.

## Pravidlo 12 — Strop X max ✅ schváleno

**Nad X max se neobrábí a materiálu, který nad X max stojí, se nástroj
nedotkne — ani podjetím pod něj.**

- Schválil uživatel 30. 9. 2026: *„když je X max, tak u podélného nebo
  čelního nebo jakéhokoliv obrábění určuje výšku, kde nad tu čáru už
  netvoří dráhy"* a na dílu `projekt_2026-09-30` ukázal, že dráhy mají
  zůstat jen tam, kde polotovar pod čarou leží.
- Obrábí se od volného konce (strana, ze které se hrubuje) po první místo,
  kde polotovar vyleze nad X max — **stěna**. Za stěnou se neobrábí nic,
  ani materiál pod X max (podélně by se pod stěnu podjelo, čelně by se jí
  projelo shora). Stěna je hranice rozsahu Z a platí pro ni pravidlo 11.
- Stěna se nahlásí i se svým Z. Polotovar nad X max už na volném konci →
  nevznikne žádná dráha a nahlásí se to.
- Platí pro podélné, čelní, zleva i dokončování. Materiál nad X max o méně
  než 0,05 mm se nepočítá (`XMAX_WALL_TOL`, cam/rangeX.js).
- **Dojezd po obrysu se zastaví na X max** (uživatel 12. 12. 2026: *„zastav
  ho na X max"*). Dojezd, který po stěně vyjíždí nad strop (X max + zdvih
  nosu), se utne přesně na stropu (`ops/long/leadOutHead.js`
  `capLeadOutsAtXMax`). Pás, který dojezd dřív vybíral za vrškem nad X max,
  se nahlásí zónou (kontrola: štítek „za X max").
- **Nájezd přes zbytek nad X max → upozornění s dotazem** (uživatel
  13. 12. 2026: *„dej upozornění, že by došlo k překročení nastavení max
  v ose, s dotazem o zdvihnutí maximálního dojezdu v ose"*). Vrstva, ke které
  by nájezd (rampa nebo nájezd po obrysu) jel přes polotovar nad X max, se
  nevydá, a s ní i vrstvy, které na ni navazují rampou nebo řetězem. Upozornění
  řekne, na kolik by bylo potřeba X max zvednout, a v panelu ⚠ nabídne
  tlačítko „Zvednout X max na …“ (`ops/long/xMaxEntry.js`,
  `cam/sim/raiseXMax.js`). Kůže do 0,2 mm nad X max (nepřesnost po
  předchozím úseku) se nepočítá. Odlitek, úsek 5: límec X30,82 po úseku 4.
  Řeže i nájezd POD X max, nad kterým stojí materiál přesahující X max
  (podjetí límce — „ani podjetím pod něj“; ap 6, úsek 5 DN: rampa vrstvy
  X21,566 pod límcem, tříska 8,36 mm). Rampa, která začíná nad stropem
  a polotovar nad X max neřeže (jede vzduchem), začne až na stropu na téže
  přímce — nad stropem nejede posuv (kotva od hranice na šikmém čele X34,887).
  Totéž platí pro nájezd po obrysu, který začíná pod stropem a posuvem
  vystoupá nad něj, protože offset límce s přídavkem leží nad X max
  (uživatel 25. 12. 2026). Nájezd se nedá snížit (nos by vjel do přídavku)
  ani začít na vrcholu límce (sjezd by byl svislý do materiálu). Kapsa za
  límcem se proto nevydá a nabídne se zvednutí X max. Vrstva se vynechá, jen
  když v kapse leží celá. Delší vrstva dosažitelná z volného konce zůstane.
  Sestupný nájezd shora přes hrb („Nepřejíždět mezi hrby“) se nevynechává
  (ap 2 + přídavek 1, úsek 5: límec X 29,056 při X max 28,702).
- Kontrola (`cam_rules_check`, „P12 řez nad X max“, `scripts/lib/camRuleXMax.mjs`):
  porušení je každý pohyb posuvem se středem nosu nad stropem. Výjimkou je
  odskok a přísun v X na strop. Platí i pro úsek „po předchozím“: jeho
  polotovar je už obrobený předchozími úseky, takže co nad X max stojí, je
  skutečný zbytek. Nájezd shora, který nad X max řeže nejvýš kůži do 0,2 mm,
  se nepočítá (stejná tolerance jako generátor).
- Test: `tests/cam-xrange.test.js`, `tests/cam-casting-neutral-holder.test.js`, `tests/cam-rule-xmax.test.js`, `tests/cam-xmax-entry.test.js`.

## Pravidlo 13 — Vnitřní obrábění (vyvrtávání) ✅ schváleno

**Vnitřní obrábění je zrcadlo vnějšího v ose X. Platí pravidla 1–12 beze
změny, jen „nahoru" znamená „k ose" a polotovar je předvrtaná díra.
Navíc se tyč musí vejít do díry: ani zadní strana tyče se nedotkne
protější stěny díry. Kde se nevejde, dráha se nevydá a nahlásí se.**

- Schválil uživatel 7. 10. 2026 (operace Vyvrtávání, první verze jen
  podélné hrubování v díře).
- Výpočet: díra se překlopí kolem poloměru R_ref (r' = R_ref − r), spočítá
  se obyčejné vnější hrubování zprava a hotové řádky se překlopí zpátky
  (X, G2↔G3) — `cam/ops/bore.js`, stejně jako „zleva" = zrcadlo v Z.
- Polotovar díry = předvrtání (⌀ a hloubka z operace Vrtání, nebo zadané).
- **Jen dokončení v díře (Hot. + ◎ Vnitřní)** ✅ schválil uživatel 22. 10. 2026
  = vnější Hot. v zrcadle: jeden dokončovací průchod po stěně díry (sražení,
  schody, dno k předvrtání), bez hrubování. Předpokládá díru vyhrubovanou
  předchozí operací: polotovar díry = hotový obrys zmenšený o přídavky
  (stěna Ph + Přídavek X, dno Ph + Přídavek Z). Tyč se musí vejít do
  vyhrubované díry — protější stěna = nejužší místo vyhrubované díry od
  ústí po špičku. Kde se nevejde, dráha se nevydá a nahlásí se.
- **Zápich v díře (Upich + ◎ Vnitřní)** ✅ schválil uživatel 22. 10. 2026
  = vnější Upich v zrcadle: zápich **ven** od stěny díry vnitřní zapichovací
  tyčí. Z roviny (naklikaná jako u upichu) = bok zápichu blíž k ústí díry,
  **Šířka zápichu** vede od ní hlouběji do díry; Dojezd = ⌀ dna zápichu
  (větší než díra). Šířka libovolná: zápichy vedle sebe s krokem nejvýš
  šířka destičky (překryv), boky a dno nechají Přídavek na hotovo;
  dokončení (se zapnutou dokončovací operací) jede po prvním boku na dno,
  po dně ke druhému boku a po něm zpátky ke stěně díry. Šířka ≤ šířka
  destičky = jeden zápich jako u upichu. Peckování / plynulý zápich jako
  u upichu.
  Díra = hotový ⌀ díry z Hrub./Hot. + ◎ Vnitřní, jinak předvrtání. Tyč se
  musí vejít: Dmin tyče ≤ ⌀ díry a hloubka zápichu (Dojezd − ⌀ díry)/2 ≤
  dosah destičky v tyči — měřeno od offsetové čáry (Vůle X od stěny díry):
  polotovar končí až na ní (rozhodnutí 20. 8. 2026, hlídá ji i validátor). Pohyb: rychloposuvem do díry k ose → na Z → ke
  stěně → zápich → zpět k ose → ven z díry. Kde se nevejde, dráha se
  nevydá a nahlásí se.
- **Vnitřní závit (Závit + ◎ Vnitřní) — nájezd a výjezd** ✅ schválil
  uživatel 22. 10. 2026: stejně jako zápich v díře — rychloposuvem před
  ústí i před čelo polotovaru (o vůli X + 1 mm), pak k ose na odskok
  průchodů, teprve potom na Z startu; po posledním průchodu z odskoku
  zpět před ústí a teprve odtud do bezpečné polohy. Nikdy šikmo z/do
  bezpečné polohy přes stěnu díry.
- **Náběh vnitřního závitu ve stěně** (schválil uživatel 23. 10. 2026, jen
  hlášení): leží-li část náběhu za čelem dílu v díře užší než ⌀D závitu
  (díra z výkresu, jinak v polotovaru části, jinak předvrtání ⌀(D − 2H)),
  program se vydá a ⚠ řekne, že je potřeba vybrání nebo závit od ústí.
- **Díra pro zápich v díře** (upřesnění 23. 10. 2026): ruční ⌀, jinak díra
  v polotovaru části (díl obrobený předchozími částmi), jinak parametry
  vyvrtávání / předvrtání — ty mají výchozí hodnoty i tam, kde se nevyvrtává.
- **Vyložení tyče** (schválil uživatel 22. 10. 2026, jen hlášení): leží-li
  špička v díře hlouběji od ústí než 4 × ⌀ ocelové tyče, dráha se vydá
  a ⚠ upozorní na chvění (vyvrtávání, zápich v díře, vnitřní závit).
- **Dno díry čelně** ✅ schválil uživatel 29. 11. 2026 (návrh 9. 10. 2026): u vyvrtávání
  z plného s kuželem špičky se po podélné fázi dno (prstenec + kužel) dobere
  čelním hrubováním v témže zrcadle, od osy ven, tenkými vrstvami (tloušťka ≤
  mezera mezi špičkou a tělesem tyče), poslední vrstva na dně + přídavek Z.
  Tělo tyče při špičce u osy sahá na protější stranu díry, kde už materiál
  odebraly předchozí vrstvy (točí se kolem osy) — proto ta mezera. Jen s tyčí
  (`canBore`) a jen s kuželem špičky; ostatní operace a plátky se nemění
  (`cam/ops/boreFloor.js`).

## Pravidlo 14 — Řetěz zanoření jede bez odjezdu až dolů ✅ schváleno

**Když vrstva za rampou nic neubere, nástroj neodjíždí a nevrací se:
další rampa navazuje přímo na konec předchozí, po téže přímce zanoření.
Řetěz pokračuje pod úhlem zanoření až dolů a vezme i zbytek polotovaru,
který po zanořování zůstal — nekončí svisle nad ním.**

- Každý krok řetězu bere nejvýš jednu vrstvu (pravidlo 3). Co leží pod
  mezní čarou hotové kontury, zůstává (pravidlo 6) — dobírá se jen zbytek
  po zanořování na polotovaru, ne kus hotové kontury.
- Zadal a schválil uživatel 7. 10. 2026 (`projekt_2026-10-07 (3)`, kulatá R 10):
  úsek 3 `N3110 G1 X33.666 Z-11.749` (rampa) → `N3120 G0 Z-18.996` →
  `N3130 G1 X35.666 Z-16.996` (odskok) → zpět `N3160 G1 X33.666` a další
  rampa; má to být jeden souvislý sjezd. Úsek 1 u bodů 5–8: řetěz skončil
  svisle nad zbytkem, který měl vzít.
- **Řetěz smí pokračovat i do dalšího úseku**, dokud bere zbytek v rozsahu
  SVÉHO úseku (uživatel 7. 10. 2026: *„pokud bude dobírat v úseku zbytek,
  může zajet i do dalšího úseku, aby ten zbytek dobral"*). Z konce
  posledního průchodu u hranice úseku (ne u ručního konce rozsahu 📐)
  sjíždí po téže přímce o ap níž, dokud nenarazí na offset dílu (dno), na
  držák (pravidlo 2), na krok, který by vzal víc než jednu vrstvu
  (neobrobený materiál dalšího úseku — pravidlo 3), nebo na krok, který už
  nic neubere (dál by jel vzduchem — pravidlo 5). Na konci odjede kolmo v X.
- **Konec řetězu odjíždí rovnou kolmo nahoru** (uživatel 8. 10. 2026:
  „jede odskok a jede to zpátky po stejné dráze"): průchod, který končí
  rampou, neodskakuje šikmo zpět po téže rampě, když je nad ním volno.
- Hotovo: vrstva, jejíž tělo za rampou ze skutečného polotovaru nic
  neubere, končí na konci rampy (`ops/long/rule7Layers.js`) a další rampa
  navazuje bez odskoku; pokračování přes hranici `continueChainBeyond`
  tamtéž. Test: `tests/cam-plunge-chain-continuous.test.js`.

## Pravidlo 15 — Dokončování nesjíždí strměji než úhel zanoření ✅ schváleno

**Hotovní dráha nikde nesjíždí k ose strměji než „Úhel zanoření".
Dokončí se celý kus kontury před místem, kde kontura začne klesat
strměji; odtud se jede rovně (rovný průměr) na téže výšce, dokud před
nožem stojí materiál, aby na průměru nezůstal schodek. Teprve pak odjezd.**

- Kus kontury strmější než úhel zanoření se nedokončuje (platí „celý,
  nebo vůbec") a nahlásí se; v náhledu se tam hotovní dráha (tečkovaná)
  nekreslí — zůstávají jen dráhy podél mezní čáry zanoření.
- Rovný průměr na konci jede, dokud z materiálu nevyjede — u nože nesmí
  zůstat kousek polotovaru. Odjezd pak vede vzduchem.
- Zadal a schválil uživatel 7. 10. 2026 (`projekt_2026-10-07 (3)`, úhel zanoření 45°):
  úsek 2 `N2360 G3 X36.836 Z106.625 CR=20.000` sjíždí po oblouku strměji
  než 45° — má skončit u S13 a pokračovat rovně; úsek 3 `N3320 G1 X40.566
  Z-1.500 ; Rovný průměr` má dojet v rovině až za polotovar (Z −4,89).
- Implementace: `cam/ops/finishSteep.js` (dělení úseku), rovný průměr
  `finRunOut` v `cam/ops/finishEmit.js`. Test: `tests/cam-finish-plunge-limit.test.js`.
- **Nájezd svisle jen na hotovo** (uživatel 22. 11. 2026: *„nájezd do hloubky
  na hotovo by mohl jít svisle dolů, když by materiál jenom objížděl — pokud
  by bral jenom na hotovo a plátek by to dovolil"*): první řezný pohyb
  dokončení po rychloposuvu smí být strmější než úhel zanoření, když jde do
  materiálu nejvýš o Přídavek na hotovo a plátek takový úhel dovolí (strop
  zanoření plátku: kulatá ≈ kolmo, polygon jen po spodní hranu). Kontrola:
  P6 v `scripts/cam_rules_check.mjs` hloubku nájezdu vypíše.

## Pravidlo 16 — Meze platí pro obrys plátku ✅ schváleno

**Za čelisti, koník, X min, X max, stěnu pod X max ani za konec rozsahu Z
nesmí žádná část plátku — ne jen programovaný bod (střed nosu).**

- Zadal uživatel 12. 10. 2026: *„čelisti a rozsahy ať taky nejsou ke středu, ale
  k okraji plátku, tak aby nehrozilo ve skutečnosti, že do něčeho takového vjede
  plátek"* — pro všechny plátky (kulatá R 10 sahá 10 mm, natočený polygon
  podélně 3–4 mm před nos a 9–14 mm za něj).
- Přesah se bere z obrysu destičky (`insertExtent` v `cam/materialRemoval.js`).
- Kde mez nedovolí vrstvu tenčí než ap (koník těsně za čelem), vrstva se
  postaví na mez a nahlásí se; co za mezí zůstane, se nahlásí.
- **Upřesnění k potvrzení uživatelem** (domyšleno při implementaci):
  - Na **hranici úseku** (rozsah do 0,5 mm od ní) se konec rozsahu neposouvá —
    tam dál platí pravidla 11, 14 a 15.
  - **Začátek** rozsahu Z se neposouvá (sousedí s tím, co se obrábělo dřív;
    hlídá ho pravidlo 11). Navazující ruční rozsahy uvnitř úseku se proto
    musí překrývat aspoň o přesah plátku.
  - Konec rozsahu **za koncem polotovaru** se neposouvá (za ním je vzduch).
  - **X min na ose či pod ní** se neposouvá (pod osou materiál není).
  - **X max** (strop) se posouvá jen o rádius kulaté — nad stropem je
    v obráběné zóně vzduch; stěnu nad stropem hlídá konec rozsahu Z.
- Pás svahu nad X min, kam kulatá destička nedosáhne (střed nejníž na
  X min + R, tečný bod o R·(1 − cos β) výš), se nahlásí se zónou
  (`cam/ops/long/xMinNoseShadow.js`, 12. 12. 2026).
- Roh mezi **X min a koncem** rozsahu Z, kam vrstvy nedojedou, protože destička
  sahá před střed nosu (konec dráhy `zLoCut`), se nahlásí se zónou „Konec 📐
  rozsahu Z (pravidlo 16)“. Bez X min je stín u konce rozsahu dosah nástroje
  a nehlásí se (`cam/ops/long/rangeEndWedge.js`, 21. 12. 2026;
  odlitek úsek 3, ap 2,5: CB 0,23 mm, PDNNN 1,69 mm nad X min).
- Testy: `tests/cam-xrange-round-nose.test.js`, `tests/cam-chuck-traced-leads.test.js`,
  `tests/cam-face-first-layer-nose.test.js`, `tests/cam-xmin-round-shadow.test.js`.

## Pravidlo 17 — Zápich libovolné šířky (Upich) ✅ schváleno

**Šířka zápichu větší než destička = zápichy vedle sebe s krokem nejvýš
0,8 × šířka destičky; boky a dno nechají přídavky, dokončení jede po
prvním boku na dno, po dně ke druhému boku a po něm zpátky ven.**

- Schválil uživatel 23. 10. 2026 (vnější zápich, Upich + ◯ Vnější).
- Z (naklikané) = bok zápichu na straně SKLÍČIDLA — jako dnešní upich:
  šířka vede od Z k obráběcí straně (zprava k +Z, zleva k −Z). Šířka 0
  (nebo šířka destičky) = dnešní upichnutí beze změny.
- Dojezd X = dno zápichu (spodní hrana destičky), Start X jako u upichu.
- Boky: Přídavek Z (trvalý) + Přídavek na hotovo; dno: Přídavek na hotovo.
  Dokončení (Dokončovací operace) ho odebere; bez ní zůstane.
- Peckování / plynulý zápich a hlídání dosahu lišty jako u upichu.
- Vnitřní zápich (Upich + ◎ Vnitřní) je totéž v zrcadle — pravidlo 13.
- **Sražení hran zápichu** ✅ schválil uživatel 23. 10. 2026 (vnější i v díře):
  pole Sražení s (45°), 0 = beze změny. Hrubovací zápichy se nemění; sražení
  udělá jen dokončení — sražení 45° z povrchu na bok → bok → dno → druhý bok
  → sražení 45° zpět na povrch (i bez Přídavku na hotovo). Povrch: vnější =
  Start X, v díře = stěna díry. Musí platit 2s < šířka a s < hloubka, jinak
  se dráha nevydá a nahlásí se. Bez Dokončovací operace se sražení neudělá
  a ⚠ to řekne. Zápich nakreslený se sraženími 45° (stejnými) ve výkresu se
  pozná i se s.

## Pravidlo 19 — Čelní (axiální) zápich ✅ schváleno

**Zápich do čela (Upich + ⊚ Čelní): osovými zápichy vedle sebe radiálně
s krokem nejvýš 0,8 × šířka destičky od vnitřní stěny ⌀d1 k vnější ⌀d2 na
hloubku t; dokončení po vnitřní stěně na dno, po dně k vnější stěně a po ní
ven (se sražením jako ostatní zápichy).**

- Schválil uživatel 23. 10. 2026 (zápich pro O-kroužek apod.).
- Z čela = povrch (naklikané jako u upichu), dno = Z čela − hloubka (zprava
  do −Z, zleva do +Z). ⌀d1 / ⌀d2 / hloubka zadané nebo ✏ z výkresu.
- Stěny (⌀d1, ⌀d2) nechají Přídavek X + Přídavek na hotovo, dno Přídavek na
  hotovo; dokončení ho odebere (sražení i bez přídavku, 2s < šířka, s < hloubka).
- Nástroj = čelní zapichovací nůž (destička natočená −90°, čepel zakřivená):
  zápich musí ležet v jeho rozsahu průměrů (d1 ≥ Dmin, d2 ≤ Dmax) a hloubka
  ≤ dosah; jinak se dráha nevydá a nahlásí se.
- Pohyb: rychloposuvem před čelo (vůle + přesah nástroje), radiálně nad
  zápich, osově do čela, zpět před čelo. Peckování (osově) / plynulý zápich
  jako u upichu.

## Pravidlo 20 — Cik cak: vrstva za hrbolem ze vzduchu ke stěně ✅ schváleno

**Strategie ⇋ Cik cak (kulatá destička, držák užší než destička) jede jako
Podélně podle všech pravidel (úseky, pořadí, zanořování). Jediná změna:
vrstva za hrbolem, která by se zanořila a vyjela do prázdného prostoru
(za ní není polotovar), se vezme obráceně — vjede ve volném prostoru a
jede proti obvyklému směru až ke stěně hrbolu (bez čáry zanoření), po
stěně vyjede o vrstvu nahoru.**

- Navrženo 1. 11. 2026 (uživatel: „když je volný prostor z levé strany, zajet
  doleva a brát doprava, ne se zanořovat a vyjet do prázdného prostoru").
  Schváleno uživatelem 4. 11. 2026 (včetně doplnění o podélných kusech pod
  obrácenými vrstvami).
- Obrácená vrstva zůstává na místě původní — týž úsek, totéž pořadí; žádné
  přejíždění mezi úseky ani přes prázdné údolí.
- Vzduch = spodní půlka nosu se kousek za koncem vrstvy nedotkne polotovaru
  ani kontury; vjezd (± R) musí ležet v rozsahu 📐 / před čelistmi.
- Volno se hledá HNED ZA MATERIÁLEM u hrbolu; materiál dál vlevo za
  mezerou zůstává původní vrstvě. Vjezd smí ležet za hranicí úseku (je ve
  vzduchu — pravidlo 11 hlídá jen materiál), mez jsou čelisti.
- Obrácené vrstvy téhož místa za hrbolem jdou za sebou shora dolů, až po
  pravé straně (pravidlo 7). Mezi nimi: odskok šikmo od stěny, rychloposuv
  v téže výšce rovnou nad další vjezd, dolů ve vzduchu (posledních 0,5
  posuvem) a nové ap. Podélný kus vrstvy, který leží pod některou z nich
  (níž, přes totéž Z), jede až po ní — zařadí se mezi ně podle výšky
  (doplněno 4. 11. 2026, karusel po X: kus pod hrbem jel dřív a zanořil se
  svisle do neubraného materiálu).
- Kde podélné hrubování pod poslední obrácenou vrstvou žádnou vrstvu nemá
  (ořízla ji čára zanoření), přidají se další obrácené vrstvy po ap, dokud
  vpravo stojí materiál a vlevo je volno — až na úroveň polotovaru (S6).
- **Za koncem dílu** (oprava 6. 12. 2026, round-r10-face-small-fillet
  s úzkým držákem): za čelem dílu, které sjíždí k ose, zbývá blok odlitku
  (Z −5…0). Vrstvy pod rohem dílu tam celé „snědla“ rampa po čáře zanoření,
  takže neměly tělo a blok až 20 mm nevzal nikdo. I taková vrstva se obrátí
  (ze vzduchu ke stěně čela) a doplní se až k ose. Jen tam, kde vlevo od
  vrstvy už není kontura (v údolí mezi hrby by vrstva jela pod neubraným
  materiálem). `ops/zigzagReverse.js`, test `tests/cam-zigzag-behind-part-end.test.js`.
  Pojistka „vrstva pod hrubovacím offsetem = zajetí do kontury“
  (`dropUnderOffset`, `ops/zigzagValley.js`) nezahodí vrstvu, která leží přímo
  na některé větvi offsetu — u úzké drážky offset přemostí i mělké dno vedle ní.
- Výjezd obrácené vrstvy po stěně jde šikmo po jejím tvaru (oblouk bez
  schodků; tětiva nesmí podříznout offset a nesmí vést ani nad ním — rovná
  plocha a za ní šikmá stěna jede přes roh offsetu, ne zkratkou; jinak se
  zjemní); „nahoru a pak
  přes" jen u skutečného schodu (vodorovná plocha). Skončí-li stěna pod
  další vrstvou (vršek hrbolu), vrstva pokračuje po offsetu přes vršek,
  dokud nesjede zpět na svou výšku — průměr za rádiusem se obrobí zleva.
- Hotovní (tečkovaná) čára se u Cik cak na čáru zanoření nenapojuje; čára
  přídavku (hrubovací offset) se v náhledu kreslí bez napojení na čáru
  zanoření (zanořování se nepoužívá).
- Vjezd obrácené vrstvy: rychloposuv končí 0,5 nad vrstvou a drží Vůli X/Z
  od polotovaru; kroky řetězu zanoření bez těla v obrácené oblasti odpadají.
- **Spodek pod polotovarem u hranice úseku** (Po úsecích: Ú2 pod S6):
  místo vrstev zanořovaných rampou od hranice jeden průchod cik cak — vrstva
  od stěny ke stěně, vpravo až ke stěně i za hranicí úseku (**výjimka
  z pravidla 11**, jen tady); začíná u pravé stěny (na výšce začátku rampy)
  rampou doleva, na konci vrstvy hned rampa pod úhlem zanoření o ap níž (bez
  výjezdů po stěně nahoru a zpět); rampa končí uvnitř další vrstvy (šikmá
  stěna se s hloubkou zužuje — žádný bod pod hrubovacím offsetem). Dno jede
  jednou, bez návratu po stejné hloubce. Platí i mezi šikmými stěnami.
- **Schody na stěnách spodku** (jen se zaškrtnutým „Hrub. bez schodků"):
  po spodku cik cak jedna jízda po hrubovacím offsetu (s přídavkem na
  hotovo) po každé šikmé stěně shora do rohu u dna — vpravo doleva (−Z),
  vlevo doprava (+Z); svislá stěna (čelo) jednou jízdou svisle dolů po
  offsetu od výšky začátku cik caku do rohu u dna (uživatel 2. 11. 2026:
  vrstvy od čela odjíždějí rampou, mezi nimi zůstal klín). Před dokončováním tak na
  stěnách zůstane jen přídavek.
- **Po úsecích s dokončováním:** úseky se jen vyhrubují (s přídavkem), za
  nimi jedna část „Na hotovo" (jen dokončení) přes celý rozsah, všechny
  úseky naráz, na polotovaru po posledním úseku.
- **Výjimka z pravidla 15 (dokončování):** strmý kus až po svislé čelo se
  dokončí, pokud nad ním stojí nanejvýš přídavek (vyhrubovaná stěna); kde za
  čelem stojí nevyhrubovaný polotovar, platí úhel zanoření. Převis zakázán.
- **Dokončování v úseku se spodkem cik cak** dojede taky až ke stěně za
  hranicí úseku (táž výjimka z pravidla 11): nájezd nad hranou čela, svisle
  dolů po čele (čelo, které pravidlo 15 jinak vynechá) a dál po dně
  (`floorFinishZHi`, `floorFinishFace` v `ops/zigzagFloor.js`).
- Náhled: čára zanoření nahrazená obrácenými vrstvami se nekreslí, hranice
  úseku u nich vede až dolů na polotovar.
- **Údolí za hrbem bez hranice úseku** (zadání uživatele 4. 11. 2026, karusel
  po X: „přijede ke konci, zanoří se pod 45° a jede na druhou stranu, kde zas
  zanořuje pod 45°; dojíždí se ke konci, i když se tam na chvilku překračuje"):
  čára zanoření od hrbu skončí na kontuře, takže hranice úseku nevznikne a
  vrstvy by v údolí jely řetězem ramp po čáře zanoření jen jedním směrem
  (u strmé stěny klín). Místo toho cik cak jako spodek u hranice úseku:
  vrstva od stěny ke stěně, vpravo až ke skutečné stěně hrbu (přes čáru
  zanoření), na konci rampa pod úhlem zanoření o ap níž a další vrstva
  opačně; u stěny pod trojúhelníkem rampy se krátce bere víc než ap.
  Výjimka z pravidla 6 (uživatel 24. 11. 2026): první posuv po rychloposuvu
  k začátku rampy nebo jízdy po stěně smí jít svisle do zbytku u stěny
  (trojúhelník pod rampou, schody vyšších vrstev), nejvýš o ap. Stěny
  pak dojede jízda po offsetu (Hrub. bez schodků). Kde by rampa mezi
  vrstvami projela pod offset (stupeň dna), spodní vrstvy jedou postaru.
  Na tyči ne (bod níž). `ops/zigzagValley.js`, `tests/cam-zigzag-valley.test.js`.
- **Vrstva u čela na straně začátku jede až ke stěně** (schválil uživatel
  5. 11. 2026, karusel Od středu: „mám to cik cak, mělo by to jezdit až
  k čelům tam a nazpět"): u Cik cak vrstva, která by vjela rampou z čáry
  zanoření od stěny na straně začátku obrábění, vjíždí OD STĚNY — mělčí
  vrstva u stěny skončila, odtud rampa pod úhlem zanoření o ap níž a vrstva
  pokračuje. Mezi stěnou a rampami tak nezůstane klín a cik cak po dně pod
  nimi jede od stěny ke stěně. Jen stěna v rozsahu úseku (pravidlo 11)
  a jen když rampa nepodřízne offset. `ops/zigzagWallStart.js`,
  `tests/cam-carousel-center-wedge.test.js`.
  Stěna strmější než úhel zanoření (soustruh zleva, díl (10), čelo 15–14:
  „nedojíždí doleva až k tomu čelu"): rampa od stěny by vrstvu odvedla dál,
  než stěna ustoupí, a klín by rostl s každou vrstvou. Vrstva proto vjíždí
  rampou pod úhlem zanoření KE STĚNĚ — začátek rampy na výšce mělčí vrstvy
  v jejím záběru, konec na stěně, odtud vrstva. Schody po ap dojede jízda po
  stěně. Konec dílu na straně konce obrábění (u 1/18) se bere obrácenými
  vrstvami zprava doleva až dolů (řetěz ramp z čáry zanoření tam nejede).
  „Až dolů" na soustruhu znamená až na osu: vyšla-li by další vrstva po ap
  pod osu a poslední je nad osou víc než 1 mm, jede ještě vrstva se středem
  nosu na ose X0 (uživatel 23. 11. 2026; lathe-zigzag-left-10 u čela 84°
  zůstal pahýl 1,27 mm). U karuselu ne — X0 je tam spodní plocha dílu.
  Stojí-li za začátkem úseku materiál tohoto úseku (pás širší než destička),
  obrácená vrstva jede až ke stěně za hranicí NAJEDNOU, ne na dvě části
  (uživatel 5. 11. 2026, pod S4: „dělá se to na dvě části místo aby se to
  jelo najednou") — jen kde nad vrstvou za hranicí zbývá nejvýš ap.
  Materiál za začátkem úseku se bere JEN po předchozím úseku — v prvním
  úseku je za začátkem konec polotovaru nebo rozsah 📐 a tam se nejede
  (karusel, díl (11): Rozsah X min 45,69 a Ú1 začínal kapsou X0–45,7).
  Vrstva, jejíž rampa z čáry zanoření začíná uprostřed záběru mělčí vrstvy,
  patří do téhož cik caku od stěny ke stěně (dřív jela jen k jedné stěně
  a u čela 15–14 zůstala kapsa neobrobená, N1520).
  `tests/cam-carousel-center-range.test.js`.
  Cik cak spodku končí na vrstvě, vedle jejíž užší další vrstvy zůstává
  samostatná kapsa, kterou žádný jiný průchod nebere (karusel 6. 11. 2026,
  Ú2 N2800: po dně Z68,2 šel do zářezu V a hlubokou kapsu X309–447 vzala
  jízda po stěně jedním tahem 17 mm) — kapsy pod ní pak po ap, napřed pravá.
  Obrácená vrstva jede po dně až pod konec obrácené vrstvy o ap výš (Ú3
  N3790: dřív skončila v půlce dna). `tests/cam-carousel-center-ap10.test.js`.
  Obrácená vrstva smí ke stěně i dál než 2R + ap od začátku rampy (řetěz ramp
  od strmé stěny ujel), ale jen když je nad celou cestou ke stěně ubráno —
  vrstva nejvýš 1,6 ap výš tam už jela, nebo polotovar je nejvýš o ap výš
  (celý program bez úseků, pod S4: dřív 290 mm² držákem). Stejně cik cak
  v údolí končí na vrstvě, vedle jejíž užší další vrstvy zůstává kapsa.
  Jízda po stěně cik caku nejede níž než o jednu vrstvu pod nejnižší vrstvu
  cik caku nad daným místem (nad kapsou, kterou nevybraly, přejede; na šikmé
  stěně jede plynule po offsetu, bez schodů — `tests/cam-zigzag-wall-steps.test.js`). Kapsa za začátkem
  úseku jede první jen tehdy, když vedle ní u hranice nestojí vyšší materiál
  úseku, jinak až na konci; končí-li u hranice, před výjezdem nahoru popojede
  zpět do kapsy. Obrácená vrstva po dně jen tam, kde je nad ní ubráno.
  `tests/cam-zigzag-small-ap.test.js` (ap 1,2 až 4,8, obě strany).
  `tests/cam-zigzag-left-walls.test.js`.
- Pojistka (pravidlo 6): kdyby nad pásmem u stěny klín přesto stál (vrstvy
  nad řetězem ke stěně nedojely), cik cak po dně na té straně končí na čáře
  zanoření a jízda po té stěně odpadá — jinak by se začátek zanořil svisle
  skrz klín a držák jel pod ním (dřív 11 kolizí). Klín je jen skutečný
  polotovar nad vrstvou, který nevzal žádný průchod cik cak (nejvýš o ap výš)
  — vzduch kapsy odlitku ani pás po obrácených vrstvách klín není (soustruh
  6. 11. 2026, celý program: kapsa S15–S18 jinak skončila na čáře zanoření, 8 mm).
  Kapsy pod spodkem se berou i pod podélnou vrstvou a až ke stěně za jejím
  začátkem, když vrstva vjíždí shora odtamtud (zářez V přes hranici úseku jedním
  cik cakem od stěny ke stěně); kapsa, kterou jiný průchod bere jen zčásti, se
  rozloží na podkapsy. Platí pro každou velikost destičky —
  `tests/cam-zigzag-insert-size.test.js` (R10–R20, obě strany).
  Úsek nad údolím polotovaru (hranice na údolí) vlevo od hrbu pod dno údolí
  nejede ani kapsami pod spodkem cik caku — údolí pod hranicí jede další úsek
  celé, jedním cik cakem od stěny hrbu (za hranicí) k protější stěně.
  V úseku, který končí uvnitř takového údolí (hranice na údolí polotovaru),
  jede cik cak mezi stěnou hrbu a hranicí úseku (za hranici nic).
- **Kapsy pod spodkem** (uživatel 4. 11. 2026: „dodělal napřed pravou … zářez
  do tvaru V, pak bod 6 a naposled údolí s bodem 2"): materiál pod poslední
  vrstvou spodku cik cak se bere dál po kapsách — vrstva po ap nebo na plošinu
  dna; kde se kapsa rozdělí, **napřed pravá** (blíž začátku obrábění), pak
  levá; každá cik cak jako spodek. Kapsa, kterou vlevo neohraničuje stěna,
  ale jen hranice úseku, patří dalšímu úseku (držák by drhl o jeho materiál).
  Upřesnění uživatele 5. 11. 2026: kapsa přímo pod celou šířkou spodku
  (vrstva na dně) je další vrstva TÉHOŽ cik caku, ne samostatná kapsa;
  **mírně šikmé dno** se nebere vodorovnou vrstvou u nejnižšího místa
  s dlouhou rampou přes dno, ale zanořením pod úhlem zanoření a jízdou
  po dně (po hrubovacím offsetu) ke druhé stěně; jízda po stěně začíná
  nahoře na stěně a jede po ní šikmo, ne nejdřív svisle.
  Jak ji další úsek vezme (provedení výše uvedeného, 5. 11. 2026, karusel
  Od středu, díl (9)): materiál, který za začátkem úseku ještě stojí nad
  hrubovacím offsetem, jede úsek **jako první** cik cakem shora — od stěny
  za hranicí k hranici a zpět po ap, poslední vrstva po dně. Jen nad tím, co
  už jede spodek cik cak za hranicí. Dřív Ú3 jel jen po svou hranici (klín
  30 mm pod šikmou stěnou), nebo spodek začínal pod materiálem a sjížděl
  k němu svisle posuvem (N4400 G1 Z77.571, 10 kolizí). U hranice na údolí
  polotovaru (pravidlo 1) hledá spodek cik cak stěnu hrbu za hranicí bez
  omezení vzdálenosti. `ops/zigzagBeyondStart.js`, `floorZigzag`
  (`valleyStart`), `tests/cam-carousel-center-wedge.test.js`.
- Kde za vrstvou materiál je (tyč), platí Podélně beze změny.
- Kontrola: `tests/cam-zigzag-reverse.test.js` (směr vrstev, validátor
  kolizí 0, úběr ≥ podélně, na tyči G-kód shodný s Podélně).

## Pravidlo 21 — Karusel: hrubování po X = podélné v prohozených osách ✅ schváleno

**Na karuselu se ↔ Čelně a ⇅ Cik cak hrubují po X tím samým podélným
algoritmem, jaký se na soustruhu používá po Z. Nůž jde svisle dolů ze
smykadla. Všechna pravidla platí v prohozeném světě (x' = z, z' = x).**

- Schváleno uživatelem 4. 11. 2026 („po ose X je podélné hrubování, které se
  používá pro soustruh, které je Z pro ten soustruh"; nůž svisle ověřen
  v simulaci).
- Stůl (Z0) je v prohozeném světě „osa", „zprava" = od obvodu ke středu.
- Výchozí zapnuto (přepínač ⟲ „Po X jako podélně", `carouselAlongX`);
  vypnutím se vrátí čelní hrubování postaru.
- Meze otočené o 90°: rozsah X = poloměry, rozsah Z = výška; čelisti dole
  na stole (pod jejich výšku plátek nesjede), koník = horní mez (nad ní se
  neobrábí, výjezd nad ni se hlásí).
- **Za osou je zrcadlově týž materiál** (uživatel 11. 11. 2026: *„je tam osa
  materiálu, tak na druhé straně je vlastně zrcadlově zas materiál"*): průchod,
  který leží celý za osou (X < 0), se nejede — není to vzduch za čelem jako na
  soustruhu, rádius špičky by zajel do dílu u osy. Přes osu smí jen vrstva nad
  vrškem dílu. `dropPastAxisPasses` v `cam/xzSwap.js`, test
  `tests/cam-carousel-past-axis.test.js`.
- **Nůž patří k počítanému algoritmu:** ↔ Čelně (= podélný v prohozeném světě)
  nasadí polygon PSBNR s natočením +, ↕ Podélně čelní PSKNR (`knifeStrategy()`
  v `cam/strategyKnife.js`).
- Kód: `cam/xzSwap.js` (výpočet, G-kód), `cam/sim/xzSim.js` (simulace,
  kolize), `cam/sim/xzSections.js` (úseky, operace). Kontrola:
  `tests/cam-carousel-swap-xz.test.js`, `tests/cam-carousel-xz-sections.test.js`;
  `scripts/cam_rules_check.mjs` měří karusel po X v prohozených osách
  (od 11. 11. 2026; „Z…" v jeho hlášení = poloměr).

## Pravidlo 22 — Dokončování ubírá nejvýš 2× přídavek ✅ schváleno

**Dokončovací pohyb ubere nejvýš dvojnásobek přídavku (Přídavek X/Z + Přídavek
na hotovo, nejméně 0,5 mm). Kde hrubování nechalo víc, dobere se zbytek před
dokončováním hrubovacím nožem po vrstvách do ap. Co hrubovací nůž nedosáhne
(držák, úhel zanoření), dokončování vynechá a aplikace to nahlásí se zónou.**

- Schválil uživatel 30. 11. 2026. Dřív dokončování projelo zbytek až do
  tloušťky ap (`finDeepCut` v `cam/ops/finishEmit.js`, měří jen sloupec pod
  středem nosu). Změřeno 30. 11. na 43 dílech s dokončováním: pravidlo dnes
  porušují 2 nájezdy na karuselu cik cak (carousel-zigzag-center-range `N5580`
  1,58 mm, carousel-zigzag-center-wedge `N4430` 0,78 mm při stropu 0,7).
- **Výjimka — roh čela u osy:** dokončení čela do X0 bere roh, který
  hrubování u osy nechalo (part-1 `N2320`, part-4 `N2780`); kontrola ho vede
  zvlášť jako „roh čela u osy".
- Ověřitelná podmínka: průměrná tloušťka dokončovacího pohybu ≤ 2× přídavek
  (nejméně 0,5 mm) + 0,2. Průměrná tloušťka = úběr ÷ (délka pohybu + šířka
  stopy nástroje napříč pohybem). Šířka stopy je ve jmenovateli kvůli krátkým
  pohybům: nájezd kulaté R10 dlouhý 2,8 mm sebere přídavek celou šířkou nosu
  a „úběr ÷ délka" by z 0,5 mm udělal 5 mm. Měří `chipThickness`
  (`cam/ops/finishCap22.js`), totéž čte kontrola P22 v
  `scripts/cam_rules_check.mjs`.
- Generátor: přepínač „Dokončení jen do 2× přídavku" (`finishCapAllowance`,
  od 30. 11. 2026 výchozí ZAPNUTO, uživatel) — úsek nebo začátek řetězu, který by vzal víc, dokončování
  vynechá a nahlásí se zónou (carousel-zigzag-center-wedge: P22 1 → 0, zbytek
  4,7 mm ohlášený). Měří se plochou jako v kontrole; sloupcový strop zůstává ap
  (se stropem 0,7 mm ve sloupci se vynechávaly i úseky, které pravidlo splňují).
  Nájezd na začátek řetězu se měří po skutečné dráze — svisle od vršku zbytku
  nad přibližovacím bodem a rampou do cíle (karusel `N5580 G1 Z196`: sjezd
  52 mm sloupcem zbytku, v průměru 1,58 mm). Se zapnutým přepínačem P22 = 0 na
  všech 43 dílech s dokončováním, přibyl jeden ohlášený zbytek (wedge).
- **Dokončení na víc drah (uživatel 30. 11. 2026: „ať to sjede na dvakrát —
  jednou pro přídavek na hotovo a pak na hotovo").** Úsek, který by vzal víc
  než 2× přídavek, se nevynechá hned: před ním jedou dráhy po témž úseku
  posunuté od dílu o k × krok (krok = 2× přídavek, aspoň 0,5 mm), zvenku
  dovnitř, nejvýš 4. Každá sama splní strop pravidla 22 proti zbytku po
  předchozích a do materiálu vjíždí TEČNĚ — úsečka se prodlouží dozadu po
  své přímce do vzduchu (stopa nosu bez zbytku, nezajede do dílu); svislý
  nájezd do zbytku dráhy navíc nemají. Pak jede úsek na hotovo (s tečným
  vjezdem, jde-li to). Nejde-li to (oblouk bez vzduchu před sebou, mez,
  držák ve zbytku, víc než 4 dráhy), úsek se vynechá a nahlásí jako dřív.
  `cam/ops/finishMulti22.js`. carousel-zigzag-center-wedge: zbytek 4,7 mm,
  který dřív dokončení vynechalo, vezme jedna dráha navíc a úsek na hotovo.
  Test `tests/cam-finish-multi22.test.js`.
- **Dobrání hrubovacím nožem — zkoušeno a vráceno (30. 11. 2026).** Vnořené
  hrubování týmž nožem s polotovarem = zbytek po hrubování (vzor ops/bore.js)
  ubralo ze zbytku nad stropem jen jednotky procent (part-16 1472 → 1389 mm²,
  lathe-face-casting-axial 41 665 → 41 091 mm²) — zbytek stojí hlavně tam,
  kam hrubovací nůž nedosáhne (držák, zanoření), nebo kam dokončování nejede.
  Přidalo 64 porušení (hlavně posuv vzduchem) a P22 nesnížilo nikde. Zbytek
  nad 2× přídavek proto dokončování vynechá a nahlásí; dobrat ho jde jiným
  upnutím/nástrojem.

## Pravidlo 23 — Kopírovací hrubování (odlitky) ✅ schváleno

**Strategie „≈ Kopírovací“: průchody jedou souběžně s konturou, posunuté od
ní o k × ap (zvenku dovnitř; poslední průchod je dráha na přídavek). Každý
průchod ubere nejvýš ap měřeno kolmo ke kontuře. Posuvem jede jen tam, kde je
pod ním materiál (polotovar až po offsetovou čáru, pravidlo 9); přes vzduch
rychloposuvem nad materiálem.**

- Schválil uživatel 7. 12. 2026 (návrh téhož dne, volby: strmé sjezdy po
  mezní čáře, nejdřív soustruh zprava i zleva, karusel jako další krok).
- Kde kontura klesá k ose strměji než úhel zanoření, průchod jede po mezní
  čáře zanoření (jako pravidlo 15). Materiál pod ní zůstane a nahlásí se.
- Průchod, který nikde nic neubere, se nevydá.
- Kde by tříska byla tlustší než ap (vnější průchod tam nedosáhl — držák,
  vjezd), kus průchodu se přeruší; materiál tam zůstane a nahlásí se.
- **Stoupající čelo shora dolů** (uživatel 7. 12. 2026): kde dráha stoupá od
  osy strměji než 45° (přední čelo, osazení), nůž zprava vrstvu směrem nahoru
  neubere — má ji za sebou a držák do ní najede. Takové čelo se v průchodu
  ubere napřed, směrem k ose jako čelní soustružení; zbytek průchodu jede až
  po něm. Na straně +Z je tam vzduch (vrstvu před čelem vzal předchozí
  průchod), proto tenhle sjezd po čele mezní čárou zanoření omezen není
  (jako pravidlo 6 u čelního hrubování: kde je vedle vzduch, mez neplatí).
- Beze změny platí pravidla 2, 5, 6, 9, 12 a 16. Pravidla o vrstvách (1, 3,
  4, 7, 8, 10, 14, 20) se na kopírovací průchody nevztahují — nejsou to
  vodorovné vrstvy.
- Ověřitelné podmínky: tloušťka třísky kolmo ke kontuře ≤ ap (+ tolerance),
  žádný posuv vzduchem, žádné zajetí pod mezní čáru zanoření.
- Přepínač strategie, výchozí vypnuto (nová volba vedle Podélně / Čelně /
  Cik cak).
- Karusel (7. 12. 2026): v prohozených osách (⟲ Po X) beze změny pravidla —
  „osa“ je stůl, nůž jde shora. Bez ⟲ Po X jede karusel podélně.
- **Uvnitř (předlitá díra)** ✅ schválil uživatel 7. 12. 2026: zrcadlo
  vnějšího v ose X jako pravidlo 13 — platí pravidlo 23 beze změny, jen
  „nahoru“ = „k ose“.
  - Výpočet jako vyvrtávání (`bore.js`): díra se překlopí kolem R_ref,
    spočítá se vnější kopírovací hrubování, řádky se překlopí zpátky
    (X, G2↔G3).
  - Polotovar díry = nakreslený polotovar (obrys předlité díry); není-li,
    předvrtání (operace Vrtání nebo zadané). Končí na offsetové čáře
    (pravidlo 9).
  - Tyč se musí vejít: zadní strana tyče se nedotkne protější stěny —
    nejužšího místa AKTUÁLNÍHO zbytku díry od ústí po špičku. Kde se
    nevejde, kus se nevydá a ⚠ nahlásí.
  - Strmé sjezdy (díra se do hloubky rozšiřuje strměji než úhel
    zanoření): po mezní čáře zanoření, materiál za ní zůstane a nahlásí se.
  - Stoupající čelo v zrcadle: osazení, kde se díra do hloubky zužuje
    strměji než 45° (i dno slepé díry), se ubere napřed, od osy ven ke stěně.
  - Nájezd/výjezd jako zápich v díře: rychloposuvem před ústí, do díry u
    osy, pak na Z; po kusu odjezd k ose a ven z díry podél osy; nikdy šikmo
    přes stěnu díry.
  - Vyložení tyče: hlášení nad 4 × ⌀ tyče jako u vyvrtávání.
  - Ověřitelné podmínky: tříska kolmo ke kontuře ≤ ap, žádný posuv
    vzduchem, žádné zajetí pod mezní čáru, žádný dotyk zadní strany tyče
    s protější stěnou.
  - Hrub. + ◎ Vnitřní; přepínač ≈ Kopírovací výchozí vypnutý. Soustruh
    zprava (7. 12. 2026), zleva a karusel (uživatel 7. 12. 2026: „udělej i
    zleva a karusel“): zleva = zrcadlo zprava v Z jako u vyvrtávání; karusel
    = tentýž svět jako soustruh (X radiálně, Z osa stolu), i bez ⟲ Po X.

---

## Baseline porušení (brána v testech)

Počty porušení na díl a pravidlo, které `scripts/cam_rules_check.mjs` naměří
na všech fixtures, jsou uložené v `scripts/cam-rules-baseline.json`
(21. 11. 2026: 76 dílů, 1584 porušení). Test `cam-rules-baseline` selže,
když kterékoli číslo vzroste. Baseline se přepisuje (`--fixtures
--save-baseline`) jen po zlepšení; růst je regrese, nebo změna pravidla,
kterou schvaluje uživatel.

Vyvrtávání (pravidlo 13, i kopírovací v díře) kontrola měří v ZRCADLE díry
— tam, kde se dráhy počítají (`scripts/lib/camRuleBore.mjs`); hlášení to
uvede a čísla N… jsou ze zrcadlového programu. Díly s dírou jsou v
`tests/fixtures/cam-bore/` (8. 12. 2026: 9 dílů v baseline, mimo zbytku na
dně pod hranicí hrubování bez porušení). Čelní dobrání dna (předvrtání se
špičkou) je samostatná položka `soubor.camprog#dno` měřená ve svém zrcadle
(bore-cyl-tip#dno: 0 porušení). Zápich v díře a vnitřní závit se měří ve
skutečném světě s nástrojem otočeným radiálně (`scripts/lib/camRuleInner.mjs`):
kolize, šikmý rychloposuv v díře, u zápichu krok ≤ 0,8 × šířka destičky
(pravidlo 17), úběr mimo zápich a nedobraný zápich (9. 12. 2026: 5 dílů, 0).

Projekt rozdělený na úseky (`opParts`) se měří po úsecích: položka
`soubor.camprog#usekN` vezme parametry, meze Z/X a polotovar N-tého úseku
(`scripts/lib/camRuleParts.mjs`). Projekty v `tests/fixtures/cam-parts/`
se v `--fixtures` rozloží na všechny úseky (9. 12. 2026: skutečný odlitek
uživatele, 5 úseků, jen označené zbytky).

Značky v hlášení (porušení zůstávají v počtech, jen se u nich uvede důvod):
zbytek na dně pod hranicí hrubování, mimo zapnutý 📐 rozsah X (pod X min
úseku „do Ø…“, který dobírá další úsek; nad X max podle pravidla 12 —
zbytek jen zčásti nad X min se zúží na tu část), v zóně ohlášené varováním, schod
čelní stěny při vypnutém „bez schodků i u čelního“, roh čela u osy a
vysvětlený posuv vzduchem (`scripts/lib/camRuleAirMarks.mjs`: dokončení,
jehož materiál vzal předchozí pohyb; úvod po rychloposuvu v mezích úvodního
vzduchu s řezem hned za ním; dojezd sloučený s odskokem, který ubere
hřebínek ≥ 0,02 mm²). 9. 12. 2026: všech 216 porušení na 97 položkách je
označených.

