import { makeOverlay } from '../dialogFactory.js';
import { escapeHtml as esc } from '../htmlEscape.js';

// ── G-kód data ──────────────────────────────────────────────
// Jen kódy Sinumerik 840D v Siemens režimu (kontrola 1. 12. 2026): vymyšlené
// (G14, G808, G990…) a frézkové ISO/Fanuc kódy (G81–G89, G68, G51…) odebrány –
// na 840D platí jen v ISO dialektu; v Siemens kódu CYCLE8x, TRANS/ROT/SCALE/MIRROR.
const commandGroups = {
  'Programování': ['G90','G91','G94','G95','G96','G97','G961','G962','G971','G972','G973','G952'],
  'Roviny': ['G17','G18','G19'],
  'Základní pohyby': ['G0','G1','G2','G3','CIP','G4','G9'],
  'Referenční a pevný bod': ['G74','G75'],
  'Přesné najetí': ['G60','G601','G602','G603'],
  'Korekce nástroje': ['G40','G41','G42'],
  'Nulové body': ['G53','G153','G54','G55','G56','G57','G500','G505','G507'],
  'Limitní hodnoty': ['G25','G26'],
  'Řízení dráhy': ['G64','G641','G642','G643','G644','G645'],
  'Měrové jednotky': ['G70','G71','G700','G710'],
  'Závity': ['G33','G34','G35','G331','G332','G63','G335','G336']
};

const commandsList = [
  {name:'G0',syntax:'G0 X.. Z..',description:'Rychloposuv. Lineární pohyb maximální rychlostí stroje.',examples:[{title:'Základní použití:',code:'G0 X100 Z2     ; Rychlé najetí nad obrobek\nG0 Z0          ; Najetí k čelu',description:'Rychlé polohování nástroje před obráběním'}]},
  {name:'G1',syntax:'G1 X.. Z.. F..',description:'Pracovní posuv pro soustružení.',examples:[{title:'Podélné soustružení:',code:'G1 Z-50 F0.2   ; Podélné soustružení s posuvem 0.2mm/ot',description:'Základní podélné soustružení'},{title:'Čelní soustružení:',code:'G1 X0 F0.15    ; Zarovnání čela s posuvem 0.15mm/ot',description:'Soustružení čela'}]},
  {name:'G2',syntax:'G2 X.. Z.. CR=.. F..\nG2 X.. Z.. I.. K.. F..',description:'Kruhová interpolace ve směru hodinových ručiček (CW) v rovině Z–X (pohled z +Y).',examples:[{title:'Zadání pomocí poloměru (CR):',code:'G0 X40 Z0\nG2 X60 Z-10 CR=10 F0.2',description:'Čtvrtkruh R10 – CR je vždy poloměr, i při DIAMON'},{title:'Zadání pomocí středu (I,K):',code:'G0 X40 Z0\nG2 X60 Z-10 I10 K0 F0.2\n; I, K = střed od začátku oblouku, I v poloměru',description:'Týž oblouk: střed X60 Z0 (r = 30), začátek r = 20 → I = 10'}]},
  {name:'G3',syntax:'G3 X.. Z.. I.. K.. F..\nG3 X.. Z.. CR=.. F..',description:'Kruhová interpolace proti směru hodinových ručiček (CCW) v rovině Z–X.',examples:[{title:'Zadání pomocí středu:',code:'G0 X60 Z0\nG3 X40 Z-10 I-10 K0 F0.2',description:'Čtvrtkruh R10, střed X40 Z0 (r = 20), začátek r = 30 → I = −10'},{title:'Tečné napojení (CT):',code:'G1 X80 Z0 F0.2\nCT X60 Z-20',description:'CT = oblouk tečně navazující na předchozí úsek (samostatný příkaz místo G2/G3)'}]},
  {name:'CIP',syntax:'CIP X.. Z.. I1=.. K1=.. F..',description:'Kruhová interpolace přes mezibod.',examples:[{title:'Základní použití:',code:'G0 X50 Z0\nCIP X100 Z-30 I1=70 K1=-10 F0.2',description:'Oblouk přes průchozí bod I1,K1'}]},
  {name:'G4',syntax:'G4 F.. nebo G4 S..',description:'Časová prodleva (dwell). F = sekundy, S = otáčky.',examples:[{title:'Prodleva:',code:'G4 F2.5     ; Prodleva 2.5 sekundy\nG4 S5       ; Čekání 5 otáček vřetene',description:'Pozastaví program na danou dobu'}]},
  {name:'G9',syntax:'G9',description:'Přesné najetí – působí v jedné větě.',examples:[{title:'Použití:',code:'G9 G1 X80 Z40 F0.2  ; Přesné najetí na pozici',description:'Zajistí přesné najetí před pokračováním'}]},
  {name:'G25',syntax:'G25 X.. Z.. S..',description:'Dolní omezení pracovního pole / min. otáčky.',examples:[{title:'Omezení:',code:'G25 X50 Z10        ; Minimální hodnoty os\nG25 S500           ; Minimální otáčky',description:'Zabránění kolizi'}]},
  {name:'G26',syntax:'G26 X.. Z.. S..',description:'Horní omezení pracovního pole / max. otáčky.',examples:[{title:'Kombinace:',code:'G25 S100   ; Min. otáčky\nG26 S2500  ; Max. otáčky\nG96 S200   ; Konstantní řezná rychlost',description:'Bezpečné limity otáček'}]},
  {name:'G33',syntax:'G33 Z.. K.. SF=..',description:'Řezání závitu s konstantním stoupáním. K = stoupání v mm.',examples:[{title:'Metrický závit:',code:'G0 X22 Z2\nG33 Z-30 K2       ; Stoupání 2mm\nG0 X24',description:'Jednoduchý metrický závit'}]},
  {name:'G331',syntax:'G331 Z.. K.. S..',description:'Vrtání závitu bez vyrovnávací hlavy.',examples:[{title:'Vrtání závitu M10:',code:'SPOS=0\nG331 Z-20 K1.5 S600\nG332 Z2',description:'Vrtání závitu s orientací vřetene'}]},
  {name:'G332',syntax:'G332 Z.. K..',description:'Zpětný pohyb při vrtání závitu (pár s G331).',examples:[{title:'Kompletní cyklus:',code:'G331 Z-25 K1.5 S500  ; Vrtání\nG332 Z2 K1.5        ; Zpět',description:'Kompletní závitovací cyklus'}]},
  {name:'G335',syntax:'G335 / G336',description:'Řezání závitu po kruhovém oblouku: G335 ve směru hodin, G336 proti směru (parametry viz příručka Siemens).',examples:[{title:'Použití:',code:'; G335 = obloukový závit CW, G336 = CCW',description:'Méně častá funkce – ověř syntaxi v příručce stroje'}]},
  {name:'G40',syntax:'G40',description:'Vypnutí korekce poloměru nástroje.',examples:[{title:'Použití:',code:'G40 G1 X120  ; Vypnutí korekce a odjezd',description:'Zrušení aktivní G41/G42'}]},
  {name:'G41',syntax:'G41 D..',description:'Korekce poloměru nástroje vlevo od kontury.',examples:[{title:'Vnější kontura:',code:'G41 D1\nG1 Z0 F0.2\nX60',description:'Aktivace korekce vlevo'}]},
  {name:'G42',syntax:'G42 D..',description:'Korekce poloměru nástroje vpravo od kontury.',examples:[{title:'Vnitřní kontura:',code:'G42 D1\nG1 Z-30 F0.2\nX60',description:'Aktivace korekce vpravo'}]},
  {name:'G53',syntax:'G53',description:'Zrušení posunutí – pohyb ke strojnímu nulovému bodu.',examples:[{title:'Výměna nástroje:',code:'G53 G0 X400 Z500  ; Do pozice stroje\nM6                ; Výměna',description:'Bezpečný přejezd'}]},
  {name:'G54',syntax:'G54',description:'První nastavitelné posunutí nulového bodu (Work Offset).',examples:[{title:'Použití:',code:'G54\nG0 X100 Z2  ; Nájezd v G54',description:'Standardní posunutí pro obrábění'}]},
  {name:'G55',syntax:'G55',description:'Druhé nastavitelné posunutí nulového bodu.',examples:[{title:'Použití:',code:'G55\nG0 X100 Z2',description:'Druhý nulový bod obrobku'}]},
  {name:'G56',syntax:'G56',description:'Třetí nastavitelné posunutí nulového bodu.',examples:[{title:'Použití:',code:'G56\nG0 X100 Z2',description:'Třetí nulový bod obrobku'}]},
  {name:'G57',syntax:'G57',description:'Čtvrté nastavitelné posunutí nulového bodu.',examples:[{title:'Použití:',code:'G57\nG0 X100 Z2',description:'Čtvrtý nulový bod obrobku'}]},
  {name:'G60',syntax:'G60',description:'Přesné najetí – zvýšená přesnost polohování.',examples:[{title:'Použití:',code:'G60 G1 X50.000 Z0 F0.1',description:'Pro přesné rozměry'}]},
  {name:'G63',syntax:'G63 Z.. F..',description:'Vrtání závitu s vyrovnávací hlavičkou – bez synchronizace vřetena a osy, F = S × stoupání.',examples:[{title:'Použití:',code:'S500 M3\nG63 Z-20 F750   ; M10: 500 ot × 1,5 mm',description:'Posuv v mm/min odpovídá otáčkám × stoupání'}]},
  {name:'G64',syntax:'G64',description:'Plynulé řízení dráhy – plynulé přechody mezi bloky.',examples:[{title:'Použití:',code:'G64\nG1 X100 F0.2\nZ-20  ; Plynulý přechod',description:'Standardní režim pro plynulé obrábění'}]},
  {name:'G70',syntax:'G70',description:'Programování v palcích.',examples:[{title:'Použití:',code:'G70\nG0 X1.5 Z0.1',description:'Palcový systém'}]},
  {name:'G71',syntax:'G71',description:'Programování v milimetrech.',examples:[{title:'Použití:',code:'G71\nG0 X40 Z2',description:'Metrický systém'}]},
  {name:'G90',syntax:'G90',description:'Absolutní programování – rozměry od nulového bodu.',examples:[{title:'Použití:',code:'G90\nG0 X100 Z2\nG1 Z0 F0.2\nX80',description:'Standardní absolutní rozměry'}]},
  {name:'G91',syntax:'G91',description:'Přírůstkové (inkrementální) programování.',examples:[{title:'Použití:',code:'G91\nG1 X-20 F0.2  ; O -20mm v X\nZ-30          ; O -30mm v Z',description:'Rozměry od aktuální pozice'}]},
  {name:'G94',syntax:'G94 F..',description:'Posuv v mm/min.',examples:[{title:'Použití:',code:'G94\nG1 X100 F300  ; 300 mm/min',description:'Rychlost nezávislá na otáčkách'}]},
  {name:'G95',syntax:'G95 F..',description:'Posuv v mm/ot – standard pro soustružení.',examples:[{title:'Použití:',code:'G95\nG1 X50 F0.2  ; 0.2 mm/ot',description:'Typické nastavení pro soustružení'}]},
  {name:'G96',syntax:'G96 S.. LIMS=..',description:'Konstantní řezná rychlost m/min. Otáčky se mění s průměrem.',examples:[{title:'Použití:',code:'G96 S200 LIMS=2000  ; 200 m/min, max 2000 ot',description:'Automatická úprava otáček'}]},
  {name:'G97',syntax:'G97 S..',description:'Konstantní otáčky vřetene.',examples:[{title:'Použití:',code:'G97 S1000\nG1 X50 F0.2',description:'Pevné otáčky'}]},
  {name:'G500',syntax:'G500',description:'Zrušení všech posunutí nulového bodu.',examples:[{title:'Použití:',code:'G500\nG0 X0 Z0  ; Základní nulový bod',description:'Reset všech posunutí'}]},
  {name:'G505',syntax:'G505',description:'Páté nastavitelné posunutí nulového bodu.',examples:[{title:'Použití:',code:'G505\nG0 X100 Z2',description:'Další nulový bod pro složité obrobky'}]},
  {name:'G507',syntax:'G507',description:'Sedmé nastavitelné posunutí nulového bodu.',examples:[{title:'Použití:',code:'G507\nG0 X100 Z2',description:'Pro vícestranné obrábění'}]},
  {name:'G601',syntax:'G601',description:'Jemné přesné najetí – malé okno tolerance.',examples:[{title:'Použití:',code:'G601\nG60 G1 X30 F0.1',description:'Nejvyšší požadavky na přesnost'}]},
  {name:'G602',syntax:'G602',description:'Hrubé přesné najetí – větší okno tolerance.',examples:[{title:'Použití:',code:'G602\nG60 G1 X100 F0.2',description:'Pro běžné obrábění'}]},
  {name:'G603',syntax:'G603',description:'Najetí bez kontroly okna – maximální rychlost.',examples:[{title:'Použití:',code:'G603\nG0 X200',description:'Důraz na rychlost, ne přesnost'}]},
  {name:'G641',syntax:'G641 ADIS=..',description:'Řízení dráhy s programovatelným přechodem.',examples:[{title:'Použití:',code:'G641 ADIS=0.1\nG1 X100 F0.2\nZ-30',description:'Max. odchylka od kontury'}]},
  {name:'G642',syntax:'G642',description:'Hlazení rohů s osovými tolerancemi (CTOL/OTOL, strojní data) – přechod v zadané toleranci.',examples:[{title:'Použití:',code:'G642\nG1 X40 Z-20 F0.2\nG1 X60 Z-30',description:'Plynulý průjezd rohem v toleranci'}]},
  {name:'G643',syntax:'G643 [ADIS=..]',description:'Optimalizace dráhy uvnitř bloku.',examples:[{title:'Použití:',code:'G643 ADIS=0.05\nG1 X100 Y100 F500',description:'Zlepšení přesnosti v rámci bloku'}]},
  {name:'G644',syntax:'G644 [ADIS=..]',description:'Optimální zrychlení – nejlepší dynamika stroje.',examples:[{title:'Použití:',code:'G644 ADIS=0.2\nG1 X200 F2000',description:'Maximální využití dynamiky'}]},
  {name:'G700',syntax:'G700',description:'Palcové zadávání s automatickou konverzí.',examples:[{title:'Použití:',code:'G700\nG1 X1.5 F0.005',description:'Moderní palcové programování'}]},
  {name:'G710',syntax:'G710',description:'Metrické zadávání s automatickou konverzí.',examples:[{title:'Použití:',code:'G710\nG1 X40 F0.2',description:'Moderní metrické programování'}]},
  {name:'G952',syntax:'G952',description:'Zmrazený posuv na otáčku a konstantní řezná rychlost nebo otáčky (G942 = totéž s mm/min).',examples:[{title:'Použití:',code:'G952 F0.2 S200',description:'Méně častá funkce skupiny posuvů'}]},
  {name:'G961',syntax:'G961 S.. F..',description:'Konstantní řezná rychlost a lineární posuv (mm/min, jako G94).',examples:[{title:'Použití:',code:'G961 S200 F300  ; Vc 200 m/min, F 300 mm/min',description:'Posuv nezávislý na otáčkách'}]},
  {name:'G962',syntax:'G962 S.. F..',description:'Konstantní řezná rychlost a posuv lineární nebo na otáčku (podle předchozího G94/G95).',examples:[{title:'Použití:',code:'G95\nG962 S200 F0.2',description:'Řezná rychlost konstantní, druh posuvu zůstává'}]},
  {name:'G971',syntax:'G971 S.. F..',description:'Zmrazené (stálé) otáčky vřetena a lineární posuv (mm/min).',examples:[{title:'Použití:',code:'G971 S1000 F300',description:'Otáčky se nemění, posuv mm/min'}]},
  {name:'G973',syntax:'G973 F..',description:'Posuv na otáčku bez omezení otáček vřetena (LIMS se neuplatní).',examples:[{title:'Použití:',code:'G973 F0.2',description:'Pozor: bez LIMS mohou otáčky u osy narůst'}]},
  {name:'G17',syntax:'G17',description:'Pracovní rovina X–Y (frézování, poháněné nástroje čelně).',examples:[{title:'Použití:',code:'G17',description:'Rovina pro korekci a kruhovou interpolaci X–Y'}]},
  {name:'G18',syntax:'G18',description:'Pracovní rovina Z–X – standard pro soustružení.',examples:[{title:'Použití:',code:'G18 G90 G95',description:'Na začátku každého soustružnického programu'}]},
  {name:'G19',syntax:'G19',description:'Pracovní rovina Y–Z (poháněné nástroje radiálně).',examples:[{title:'Použití:',code:'G19',description:'Rovina Y–Z'}]},
  {name:'G74',syntax:'G74 X1=0 Z1=0',description:'Najetí na referenční bod (osy se uvádějí, hodnota se nebere).',examples:[{title:'Použití:',code:'G74 X1=0 Z1=0',description:'Referencování os z programu'}]},
  {name:'G75',syntax:'G75 FP=.. X1=0 Z1=0',description:'Najetí na pevný bod stroje (FP=1…, výchozí 1), např. bod výměny nástroje. Hodnota os se nebere.',examples:[{title:'Použití:',code:'G75 X1=0\nG75 Z1=0     ; nejdřív X ven, pak Z',description:'Bezpečné najetí do bodu výměny'}]},
  {name:'G34',syntax:'G34 Z.. K.. F..',description:'Řezání závitu s rovnoměrně rostoucím stoupáním (F = změna stoupání na otáčku).',examples:[{title:'Použití:',code:'G34 Z-50 K2 F0.01',description:'Závit s proměnným stoupáním'}]},
  {name:'G35',syntax:'G35 Z.. K.. F..',description:'Řezání závitu s rovnoměrně klesajícím stoupáním.',examples:[{title:'Použití:',code:'G35 Z-50 K2 F0.01',description:'Závit s proměnným stoupáním'}]},
  {name:'G153',syntax:'G153',description:'Potlačení všech posunutí včetně základního (pohyb ve strojních souřadnicích, po větách).',examples:[{title:'Použití:',code:'G153 G0 X200 Z300',description:'Najetí ve strojních souřadnicích'}]},
  {name:'G336',syntax:'G336',description:'Řezání závitu po kruhovém oblouku proti směru hodin (viz G335).',examples:[{title:'Použití:',code:'; G336 = obloukový závit CCW',description:'Méně častá funkce'}]},
  {name:'G645',syntax:'G645',description:'Hlazení rohů a tečných přechodů s osovými tolerancemi.',examples:[{title:'Použití:',code:'G645',description:'Plynulejší než G642 u tečných přechodů'}]},
  {name:'G972',syntax:'G972 S.. F..',description:'Zmrazené (stálé) otáčky vřetena a posuv na otáčku.',examples:[{title:'Použití:',code:'G972 S1000 F0.2',description:'Otáčky se nemění, posuv mm/ot'}]},
];

// ── Escape HTML ─────────────────────────────────────────────

// ── Hlavní funkce ───────────────────────────────────────────
export function openGcodeReference() {
  // kategorie chips HTML
  const categoryChips = Object.keys(commandGroups).map(cat =>
    `<button class="gc-chip" data-cat="${esc(cat)}">${esc(cat)}</button>`
  ).join('');

  const bodyHTML = `
    <div class="gc-search-wrap">
      <input type="search" class="gc-search" id="gcSearch" placeholder="Hledat G kód…" autocomplete="off">
    </div>
    <div class="gc-chips" id="gcChips">
      <button class="gc-chip gc-chip-active" data-cat="__all__">Vše</button>
      ${categoryChips}
    </div>
    <div class="gc-list" id="gcList"></div>
  `;

  const overlay = makeOverlay('gcode', '⚙️ Sinumerik 840D – G kódy', bodyHTML, 'gc-window');
  if (!overlay) return;

  const searchInput = overlay.querySelector('#gcSearch');
  const listEl = overlay.querySelector('#gcList');
  const chipsEl = overlay.querySelector('#gcChips');
  let activeCategory = '__all__';

  // ── Filtrování & render ─────────────────────────────────
  function getFilteredCommands() {
    const q = searchInput.value.trim().toLowerCase();
    let cmds = commandsList;

    if (activeCategory !== '__all__') {
      const allowed = commandGroups[activeCategory] || [];
      cmds = cmds.filter(c => allowed.includes(c.name));
    }
    if (q) {
      cmds = cmds.filter(c =>
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.syntax.toLowerCase().includes(q)
      );
    }
    return cmds;
  }

  function renderList() {
    const cmds = getFilteredCommands();
    if (cmds.length === 0) {
      listEl.innerHTML = '<div class="gc-empty">Žádné výsledky</div>';
      return;
    }

    // Pokud je vybraná kategorie, zobrazíme plochý seznam; jinak seskupený
    if (activeCategory !== '__all__') {
      listEl.innerHTML = cmds.map(cmd => cardHTML(cmd)).join('');
    } else {
      let html = '';
      for (const [groupName, codeNames] of Object.entries(commandGroups)) {
        const groupCmds = cmds.filter(c => codeNames.includes(c.name));
        if (groupCmds.length === 0) continue;
        html += `<div class="gc-group-title">${esc(groupName)}</div>`;
        html += groupCmds.map(cmd => cardHTML(cmd)).join('');
      }
      // příkazy bez skupiny
      const allGrouped = new Set(Object.values(commandGroups).flat());
      const ungrouped = cmds.filter(c => !allGrouped.has(c.name));
      if (ungrouped.length) {
        html += `<div class="gc-group-title">Ostatní</div>`;
        html += ungrouped.map(cmd => cardHTML(cmd)).join('');
      }
      listEl.innerHTML = html;
    }

    // klik na kartu
    listEl.querySelectorAll('.gc-card').forEach(card => {
      card.addEventListener('click', () => {
        const name = card.dataset.name;
        const isOpen = card.classList.contains('gc-card-open');
        // zavřít ostatní
        listEl.querySelectorAll('.gc-card-open').forEach(c => c.classList.remove('gc-card-open'));
        if (!isOpen) card.classList.add('gc-card-open');
      });
    });
  }

  function cardHTML(cmd) {
    const examplesHTML = (cmd.examples || []).map(ex => `
      <div class="gc-example">
        <div class="gc-ex-title">${esc(ex.title)}</div>
        <pre class="gc-ex-code">${esc(ex.code)}</pre>
        <div class="gc-ex-desc">${esc(ex.description)}</div>
      </div>
    `).join('');

    return `
      <div class="gc-card" data-name="${esc(cmd.name)}">
        <div class="gc-card-header">
          <span class="gc-card-name">${esc(cmd.name)}</span>
          <span class="gc-card-desc">${esc(cmd.description)}</span>
          <span class="gc-card-arrow">▾</span>
        </div>
        <div class="gc-card-detail">
          <div class="gc-syntax"><span class="gc-syntax-label">Syntax:</span> <code>${esc(cmd.syntax)}</code></div>
          ${examplesHTML}
        </div>
      </div>
    `;
  }

  // ── Eventy ──────────────────────────────────────────────
  searchInput.addEventListener('input', renderList);

  chipsEl.addEventListener('click', e => {
    const chip = e.target.closest('.gc-chip');
    if (!chip) return;
    chipsEl.querySelectorAll('.gc-chip').forEach(c => c.classList.remove('gc-chip-active'));
    chip.classList.add('gc-chip-active');
    activeCategory = chip.dataset.cat;
    renderList();
  });

  // počáteční render
  renderList();
  searchInput.focus();
}
