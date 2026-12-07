// Záložka ⚙ Parametry CAM simulátoru — HTML sekce Obrábění a jejích podzáložek
// (Hrub. / Hot. / Upich / Závit / Vrtání / Frézování) + „🔄 Resetovat vše".
// Vyvrtávání = Hrub. + ◎ Vnitřní (přepínač pod Zleva/Zprava, machSurface.js;
// pole v paramsBoreHtml.js). Vyňato
// z camSimulator.js (renderParamsTab, docs/plan-rozdeleni-cam-simulatoru.md);
// události řeší attachParamsEvents. Vrací HTML řetězec.
import { getEffectivePlungeAngle, plungeDisabled } from '../camMath.js';
import { buildStockLoopRaw } from '../materialRemoval.js';
import { getInsert } from '../inserts/index.js';
import { computeThreadPassCuts } from '../threadHelpers.js';
import { drillGeom, drillAutoFaceZ } from '../ops/drill.js';
import { axisTapHtml } from './axisTapUi.js';
import { axisSpotHtml, axisReamHtml } from './axisHoleUi.js';
import { liveDrillFromCad } from '../live/liveModel.js';
import { paramsBoreHtml } from './paramsBoreHtml.js';
import { boreCopyAvailable } from '../ops/boreCopy.js';
import { grooveInnerFieldsHtml, grooveCadRowHtml, grooveOuterCadRowHtml } from './paramsGrooveHtml.js';
import { SURFACE_TABS, surfaceMode, programInner } from './machSurface.js';
import { faceGrooveFieldsHtml, faceGrooveCadRowHtml } from './paramsGrooveFaceHtml.js';
import { finishFeedFromRa, finishBaseFeed } from '../finishFeed.js';
import { feedAutoRow, humpFirstRow, feedGroup } from './feedAutoHtml.js';

/** @param ctx — { S, escHTML, escAttr } */
export function paramsMachiningHtml({ S, escHTML, escAttr }) {
  const prms = S.params;
  let html = '';
  const _machOpen = S.machiningConfigOpen;
  const _fmtNum = (v) => String(v).replace('.', ',');
  // Karusel = plátno otočené o 90° proti soustruhu: čelně (po X) jede
  // vodorovně, podélně (po Z) svisle — šipky i pořadí tlačítek podle toho
  // (uživatel 3. 11. 2026). Strategie samy se nemění.
  const _car = prms.machineStructure === 'carousel';
  // Karusel po X (xzSwap.js): „zprava" = od obvodu ke středu, „zleva" = od středu.
  const _xz = _car && prms.carouselAlongX !== false;
  const _ico = _car ? { face: '↔', longitudinal: '↕', zigzag: '⇅', copy: '≈' } : { face: '↓', longitudinal: '↔', zigzag: '⇋', copy: '≈' };
  const _stratIcon = _ico[prms.roughingStrategy] || _ico.longitudinal;
  const _sideIcon = prms.roughingSide === 'left' ? '→' : '←';
  const _surfIcon = programInner(prms) ? '◎' : '';
  const _machSubTab = S.machiningSubTab || 'hrub';
  // Frézování z výkresu = blok poháněných nástrojů jen s frézami (liveKind
  // 'mill', machTabTool.js); nástroj části je vrták jako u vrtání.
  const _millPart = prms.drillActive && prms.liveKind === 'mill';
  const _phVal = parseFloat(prms.finishAllowance) || 0;
  const _pxVal = parseFloat(prms.allowanceX) || 0;
  const _pzVal = parseFloat(prms.allowanceZ) || 0;
  const _machChips = [
    prms.threadActive ? '🧵 závit!' : '',
    prms.drillActive ? (_millPart ? '✣ frézování!' : '⌀ vrtání!') : '',
    _phVal !== 0 ? `Ph${_fmtNum(prms.finishAllowance)}` : '',
    _pxVal !== 0 ? `PX${_fmtNum(prms.allowanceX)}` : '',
    _pzVal !== 0 ? `PZ${_fmtNum(prms.allowanceZ)}` : ''
  ].filter(Boolean);
  html += `<button class="cam-sim-machine-toggle" data-act="machining-config-toggle">
    <span class="cam-sim-machine-summary">
      <span style="color:#a6adc8;font-size:11px">Obrábění:</span>
      <span class="cam-sim-machine-chip">${_stratIcon}${_sideIcon}${_surfIcon}</span>
      ${_machChips.map(c => `<span class="cam-sim-machine-chip">${c}</span>`).join('')}
      <span class="cam-sim-machine-chip">ap${_fmtNum(prms.depthOfCut)}</span>
      <span class="cam-sim-machine-chip">F${_fmtNum(prms.feed)}</span>
    </span>
    <span class="cam-sim-machine-chevron">${_machOpen ? '▲' : '▼'}</span>
  </button>
  <div class="cam-sim-machine-body${_machOpen ? '' : ' cam-sim-collapsed'}">
    <div class="cam-sim-toggle-row">
      ${(() => {
        const face = `<button data-rough="face" class="${prms.roughingStrategy === 'face' ? 'cam-sim-active' : ''}" title="Průchody po ose X (${_car ? 'na karuselu vodorovně' : 'svisle'})">${_ico.face} Čelně (X)</button>`;
        const long = getInsert(prms).longRoughing === false ? '' : `<button data-rough="longitudinal" class="${prms.roughingStrategy === 'longitudinal' ? 'cam-sim-active' : ''}" title="Průchody po ose Z (${_car ? 'na karuselu svisle' : 'vodorovně'})">${_ico.longitudinal} Podélně (Z)</button>`;
        const zig = getInsert(prms).zigzagPockets ? `<button data-rough="zigzag" class="${prms.roughingStrategy === 'zigzag' ? 'cam-sim-active' : ''}" title="Jako Podélně, ale vrstva za hrbolem, která by vyjela do prázdného prostoru, se vezme obráceně — ze vzduchu ke stěně, bez zanoření. Jen kulatá destička v držáku užším než destička (🔧 SRDPN úzký)">${_ico.zigzag} Cik cak</button>` : '';
        // Kopírovací (pravidlo 23): zvenku, plátek, který smí podélně; karusel jen ⟲ Po X.
        // Uvnitř jen hrubování díry (boreCopyAvailable) — i na karuselu bez Po X.
        const copy = (_car && prms.carouselAlongX === false && !boreCopyAvailable(prms)) || (programInner(prms) && !boreCopyAvailable(prms)) || getInsert(prms).longRoughing === false ? '' : `<button data-rough="copy" class="${prms.roughingStrategy === 'copy' ? 'cam-sim-active' : ''}" title="Kopírovací hrubování pro odlitky a výkovky: průchody souběžně s konturou, posunuté o ap zvenku dovnitř — nůž nejezdí vzduchem tam, kde odlitek kopíruje tvar dílu. Strmé sjezdy k ose po mezní čáře zanoření, čela shora dolů">${_ico.copy} Kopírovací</button>`;
        return _car ? long + face + zig + copy : face + long + zig + copy;
      })()}
    </div>
    ${_car ? `<div class="cam-sim-checkbox-row" data-tooltip="Karusel: hrubování v prohozených osách X ↔ Z — ↔ Čelně a ⇅ Cik cak jedou po X vyladěným podélným algoritmem (úseky kapes, hrby, zanořování, hlídání držáku), nůž svisle dolů ze smykadla. Rozsahy 📐, čelisti (dole) a koník (horní mez) platí jako výšky, ✂ Po úsecích dělí po X; závit, vrtání, vyvrtávání a upich počítají postaru (cam/xzSwap.js).">
      <input type="checkbox" id="cam-sim-carousel-swap" ${prms.carouselAlongX !== false ? 'checked' : ''}>
      <span>⟲ Po X jako podélně (nůž ze smykadla)</span>
    </div>` : ''}
    <div class="cam-sim-toggle-row">
      <button data-side="left" class="${prms.roughingSide === 'left' ? 'cam-sim-active' : ''}" title="${_xz ? 'Druhá strana — od středu k obvodu, omezeno 📐 Rozsahem obrábění' : 'Druhá strana — zaber zleva doprava (zprava nelze, narazil by držák / geometrie destičky), omezeno 📐 Rozsahem obrábění'}">${_xz ? '→ Od středu' : '→ Zleva'}</button>
      <button data-side="right" class="${(prms.roughingSide || 'right') === 'right' ? 'cam-sim-active' : ''}" title="${_xz ? 'Od obvodu ke středu (standard)' : 'Zaber zprava doleva (standard)'}">${_xz ? '← Od obvodu' : '← Zprava'}</button>
    </div>
    ${SURFACE_TABS.has(_machSubTab) ? `<div class="cam-sim-toggle-row">
      <button data-surface="outer" class="${surfaceMode(prms, _machSubTab) === 'outer' ? 'cam-sim-active' : ''}" title="${_machSubTab === 'zavit' ? 'Vnější závit — přísuv z povrchu ⌀D dolů na dno profilu' : _machSubTab === 'upich' ? 'Upichnutí / zápich zvenku — upichovák' : 'Vnější obrábění — obrys dílu zvenku (soustružnický nůž)'}">◯ Vnější</button>
      <button data-surface="inner" class="${surfaceMode(prms, _machSubTab) === 'inner' ? 'cam-sim-active' : ''}" title="${_machSubTab === 'zavit' ? 'Vnitřní závit — přísuv z předvrtané díry ⌀(D−2H) nahoru na ⌀D' : _machSubTab === 'upich' ? 'Zápich v díře — vnitřní zapichovací tyčí ven od stěny díry, libovolná šířka (tyč se vybere sama)' : _machSubTab === 'hot' ? 'Jen dokončení v díře — díra vyhrubovaná s přídavky (vyvrtávací tyč se vybere sama)' : 'Vnitřní obrábění — vyvrtávání díry vyvrtávací tyčí (tyč a předvrtání se vyberou samy)'}">◎ Vnitřní</button>
      ${_machSubTab === 'upich' ? `<button data-surface="face" class="${surfaceMode(prms, _machSubTab) === 'face' ? 'cam-sim-active' : ''}" title="Čelní (axiální) zápich do čela — třeba pro O-kroužek: mezikruží ⌀d1–⌀d2 do hloubky, čelní zapichovací nůž (vybere se sám, jinak z 📚 katalogu)">⊚ Čelní</button>` : ''}
    </div>` : ''}
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label data-tooltip="Hrubovací offset = Rádius (R) + Přídavek X/Z + Přídavek na hotovo. Dokončovací offset = jen Rádius (R).">Přídavek na hotovo</label><input type="number" step="0.1" data-p="finishAllowance" value="${prms.finishAllowance}"></div>
      <div class="cam-sim-field"><label data-tooltip="Dodatečný přídavek jen ve směru X (radiálně) — přičte se k hrubovacímu offsetu navíc k Přídavku na hotovo.">Přídavek X</label><input type="number" step="0.1" data-p="allowanceX" value="${prms.allowanceX}"></div>
      <div class="cam-sim-field"><label data-tooltip="Dodatečný přídavek jen ve směru Z (podélně) — přičte se k hrubovacímu offsetu navíc k Přídavku na hotovo.">Přídavek Z</label><input type="number" step="0.1" data-p="allowanceZ" value="${prms.allowanceZ}"></div>
    </div>
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label data-tooltip="Maximální hloubka záběru na jeden hrubovací zákrok (radiálně).">Hloubka (ap)</label><input type="number" step="0.5" data-p="depthOfCut" value="${prms.depthOfCut}"></div>
      <div class="cam-sim-field"><label data-tooltip="Posuv na otáčku [mm/ot] pro hrubovací dráhu.">Posuv (F)</label><input type="number" step="0.05" data-p="feed" value="${prms.feed}"></div>
    </div>
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label data-tooltip="Řezná rychlost [m/min] pro výpočet otáček vřetene.">Rychlost (Vc)</label><input type="number" step="10" data-p="speed" value="${prms.speed}"></div>
      <div class="cam-sim-field"><label data-tooltip="Vzdálenost bezpečného odskoku nástroje od obrobku mezi jednotlivými zákroky (zdvih v X).">Odskok</label><input type="number" step="0.5" data-p="retractDistance" value="${prms.retractDistance}"></div>
    </div>
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label data-tooltip="Úhel odskoku: 45° = klasická diagonála (X i Z), 90° = svisle jen v ose X. Z-složka = Odskok / tan(úhel).">Úhel odsk. (°)</label><input type="number" step="5" min="5" max="90" data-p="retractAngle" value="${prms.retractAngle ?? 45}"></div>
      <div class="cam-sim-field"><label data-tooltip="Rychlost rychloposuvu G0 [mm/min] — pro odhad času programu (⏱) a pro přehrávání simulace v reálném čase (rychlost 1×). Do G-kódu se nezapisuje, G0 rychlost neuvádí.">Rychloposuv (G0)</label><input type="number" step="500" min="100" data-p="rapidFeed" value="${prms.rapidFeed ?? 6000}"></div>
    </div>`;
  html += `</div>`;
  html += `<div class="cam-sim-toggle-row" style="margin-top:6px">
    <button data-machtab="hrub" class="${_machSubTab === 'hrub' ? 'cam-sim-active' : ''}">Hrub.</button>
    <button data-machtab="hot" class="${_machSubTab === 'hot' ? 'cam-sim-active' : ''}">Hot.</button>
    <button data-machtab="upich" class="${_machSubTab === 'upich' ? 'cam-sim-active' : ''}">Upich</button>
    <button data-machtab="zavit" class="${_machSubTab === 'zavit' ? 'cam-sim-active' : ''}">Závit</button>
    <button data-machtab="vrt" class="${_machSubTab === 'vrt' ? 'cam-sim-active' : ''}" title="Vrtání děr z výkresu (poháněný vrták) nebo středové díry v ose">Vrtání</button>
    <button data-machtab="frez" class="${_machSubTab === 'frez' ? 'cam-sim-active' : ''}" title="Frézování z výkresu poháněnou frézou — kapsy, drážky, drážky pro pero">Frézování</button>
  </div>`;
  // ── Režim z jiné záložky, který PŘEBÍJÍ hrubování ────────────────────
  // Závit i upichnutí mají v emisi early-return (generateAutoGCode) a vydají
  // JEN svůj cyklus; „jen dokončení" (Hot.) hrubovací průchody vynechá. Mimo
  // svou záložku to nebylo vidět a uživatel se divil, proč se místo
  // hrubovacích drah generuje cizí cyklus — nebo nic (nález 26. 8. 2026,
  // dosud hlásil jen závit). Pořadí odpovídá pořadí early-returnů v emisi,
  // takže se ukáže vždy jen ten režim, který program OPRAVDU řídí.
  const _poActiveNote = prms.partOffZ != null && isFinite(parseFloat(prms.partOffZ));
  const _modeNote = prms.threadActive ? {
    tab: 'zavit',
    text: `Je aktivní <b>závitování</b> (${prms.threadName || `⌀${prms.threadDiameter}×${prms.threadPitch}`}) — program obsahuje jen závitovací cyklus, hrubování/dokončování se negeneruje.`,
    act: 'thread-deactivate', label: 'Vypnout závit',
  } : _poActiveNote ? {
    tab: 'upich',
    text: `Je aktivní <b>upichnutí</b> (Z=${parseFloat(prms.partOffZ).toFixed(2)}) — program obsahuje jen upichovací cyklus, hrubování/dokončování se negeneruje.`,
    act: 'partoff-clear', label: 'Zrušit upich',
  } : _millPart ? {
    tab: 'frez',
    text: 'Tahle část programu je <b>frézování z výkresu</b> (poháněné frézy) — hrubování/dokončování se v ní negeneruje. Soustružení je v jiné části (Hrub. na ni přepne), nebo vyber soustružnický nůž.',
    act: 'drill-pick-tool', label: '🔧 Jiný nůž',
  } : prms.drillActive ? {
    tab: 'vrt',
    text: `Aktivní nástroj je <b>vrták</b> (⌀${Math.round((parseFloat(prms.toolRadius) || 0) * 2000) / 1000}, hloubka ${prms.drillDepth}) — vrták umí jen vrtat, program obsahuje jen vrtací cyklus. Pro hrubování/dokončování vyber soustružnický nůž.`,
    act: 'drill-pick-tool', label: '🔧 Jiný nůž',
  } : prms.boreActive && prms.finishOnly ? {
    tab: 'hot',
    text: `Je zapnuté <b>jen dokončení v díře</b> (Hot. + ◎ Vnitřní, ⌀${prms.boreDiameter} × ${prms.boreDepth}) — díra se bere jako vyhrubovaná s přídavky, hrubovací průchody se negenerují.`,
    act: 'finishonly-off', label: 'Vypnout jen dokončení',
  } : prms.boreActive ? {
    tab: 'hrub',
    text: `Je aktivní <b>vyvrtávání</b> (Hrub. + ◎ Vnitřní, ⌀${prms.boreDiameter} × ${prms.boreDepth}) — program obsahuje jen vyvrtávání díry, vnější hrubování/dokončování se negeneruje.`,
    act: 'bore-deactivate', label: 'Vypnout vyvrtávání',
  } : prms.finishOnly ? {
    tab: 'hot',
    text: 'Je zapnutá <b>jen dokončovací operace</b> (záložka Hot.) — hrubovací průchody se negenerují, jede se jediný průchod po kontuře.',
    act: 'finishonly-off', label: 'Vypnout',
  } : null;
  if (_modeNote && _machSubTab !== _modeNote.tab) {
    html += `<small class="cam-sim-info-box" style="display:block;margin-top:4px;color:#fab387">⚠ ${_modeNote.text}
      <button data-act="${_modeNote.act}" style="margin-left:6px;padding:1px 8px;font-size:10px;background:#313244;border:1px solid #45475a;border-radius:4px;cursor:pointer;color:#a6e3a1">${_modeNote.label}</button></small>`;
  }
  // Hlídání platí pro KAŽDÝ tvar plátku, ne jen polygon: kromě bočního
  // ostří polygonu hlídá i DRŽÁK (hrubování, dokončování, zbytek
  // polotovaru). Dřív se zaškrtávátko kreslilo jen u polygonu, takže
  // s kulatou destičkou na čistém prohlížeči (výchozí false) nešlo zapnout
  // a dokončování zprava sjelo po levém čele až k ose — držák skrz díl
  // (nález uživatele z mobilu 1. 10. 2026).
  {
    const totalGuideCount = (S.guideLines || []).length;
    html += `<div class="cam-sim-checkbox-row" data-tooltip="Hrubování i dokončování se upraví tak, aby destička (u polygonu boční ostří: natočení + vrcholový úhel) ani DRŽÁK nezajely do kontury ani do nevyhrubovaného polotovaru. Dokončování vynechá úseky, kam nástroj z dané strany nedosáhne (např. odvrácené čelo).">
      <input type="checkbox" id="cam-sim-respect-insert" ${prms.respectInsertGeometry ? 'checked' : ''}>
      <span>Hlídat geometrii (destička + držák)</span>
      ${totalGuideCount > 0 ? `<button data-act="clear-insert-guides" title="Smazat konstrukční čáry vygenerované hlídáním destičky (${totalGuideCount} čar)" style="margin-left:6px;padding:1px 7px;font-size:10px;background:#313244;border:1px solid #45475a;border-radius:4px;cursor:pointer;color:#fab387">🧹 ${totalGuideCount}</button>` : ''}
    </div>`;
  }
  if (_machSubTab === 'hrub' && prms.boreActive) {
    html += paramsBoreHtml({ S, escHTML });
  } else if (_machSubTab === 'hrub') {
    html += `<div class="cam-sim-checkbox-row" data-tooltip="Po dojezdu hrubovacího průchodu na offset nástroj dál sleduje konturu (G1/G2/G3) až na hloubku dalšího průchodu, místo okamžitého odskoku — schody mezi kroky se obrobí přímo po obrysu.&#10;&#10;„i u čelního“: dojíždět i po ČELNÍCH (radiálních) stěnách — tedy tam, kde dojezd stoupá v X víc, než ujede v Z. Bez zaškrtnutí průchod u takové stěny skončí a odskočí (schod dobere čelní operace); u čela vzniklého mezní čárou hlídání destičky by dojezd stejně jen kopíroval limit plátku. Kuželové a válcové stěny se dojíždí vždy.">
      <input type="checkbox" id="cam-sim-nostep" ${prms.noStepRoughing ? 'checked' : ''}>
      <span>Hrub. bez schodků</span>
      ${prms.noStepRoughing ? `<span style="color:#45475a;margin:0 4px">|</span><input type="checkbox" id="cam-sim-nostep-face" ${prms.noStepRoughingFace ? 'checked' : ''}><span>i u čelního</span>` : ''}
    </div>`;
    // 0° = bez zanořování (`plungeDisabled`, camMath.js): pole ukáže nulu,
    // ne auto úhel, který si pro geometrii bere generátor.
    const effPlunge = plungeDisabled(prms) ? 0 : Math.round(getEffectivePlungeAngle(prms) * 10) / 10;
    // Upichovák zanořuje vždy kolmo (klíč `plungeFixed` plátku) — řádek se skryje.
    const plungeFixedUI = !!getInsert(prms).plungeFixed;
    const clearDegUI = parseFloat(prms.toolClearanceAngle) || 0;
    // Značka „⚠ α" smí svítit jen tehdy, když úhel hřbetu VÁŽNĚ srazil auto
    // hodnotu. Dřív si UI počítalo neořízlý úhel vlastním vzorcem (pro
    // nepolygonální destičku napevno 45°), jenže getEffectivePlungeAngle na
    // ně α vůbec neuplatňuje (upichovák 90°, kulatá 45°) → s nastaveným α
    // svítilo varování u hodnoty, kterou nic neomezilo. Ptáme se proto
    // rovnou zdroje pravdy: kolik by auto vydalo BEZ α.
    const plungeAutoNoAlpha = getEffectivePlungeAngle({ ...prms, entryAngleAuto: true, toolClearanceAngle: 0 });
    const plungeClampedByAlpha = prms.entryAngleAuto && clearDegUI > 0 && effPlunge < plungeAutoNoAlpha - 0.05;
    // Zanořování rampou umí jen PODÉLNÉ hrubování — čelní jede radiálně na
    // dané Z, žádná rampa v něm není. Přepínač proto v čelním režimu zůstává
    // vidět (ať je jasné, že existuje), ale je zašedlý a neaktivní: dokud
    // vypadal jako zapnutý, vypadalo to, že se nastavený úhel ignoruje.
    const plungeNA = prms.roughingStrategy === 'face';
    // Upichovák zanořuje vždy kolmo a podélně nehrubuje — řádek zanoření
    // se mu neukazuje vůbec (uživatel 25. 9. 2026: „ať to nezabírá místo").
    if (!plungeFixedUI) html += `<div class="cam-sim-row" style="align-items:center">
      <div class="cam-sim-field" style="flex:1"><label>&nbsp;</label>
        <label class="cam-sim-checkbox-item"${plungeNA ? ' style="opacity:.45"' : ''} data-tooltip="${plungeNA ? 'Neplatí pro ČELNÍ hrubování — to jede radiálně na danou hloubku Z, rampou se nezanořuje. Úhel zanoření se v čelním režimu použije jen na nájezd dokončování.' : 'Podélné hrubování smí rampou pod úhlem zanoření sjet i do kapes v kontuře.'}">
          <input type="checkbox" id="cam-sim-plunge" ${prms.plungeRoughing ? 'checked' : ''}${plungeNA ? ' disabled' : ''}>
          <span>Zanořování${plungeNA ? ' (jen podélně)' : ''}</span>
        </label>
      </div>
      <div class="cam-sim-field" style="flex:2" title="Úhel, pod kterým nástroj rampuje do materiálu (nájezd dokončování, zanořování do kapes).${plungeNA ? ' POZOR: při ČELNÍM hrubování se úhel uplatní jen na nájezd dokončování — samotné čelní průchody jedou radiálně, bez rampy.' : ''} Auto = úhel spodní hrany destičky (podélně: natočení; čelně: natočení + ε − 90; kulatá destička: 45°; upichovák: 90° = svisle). Je-li u POLYGONÁLNÍ destičky nastaven úhel hřbetu α, omezuje výsledek shora — hřbet destičky by kontaktoval materiál při strmějším zanoření; u kulaté, upichovací a závitové destičky se α do úhlu zanoření nepromítá. 0 = bez zanořování: do materiálu se nesjíždí vůbec (žádná rampa, kapsa ani sjíždění po kontuře), co jde vzít jen zanořením, zůstane stát a nahlásí se."><label>Úhel zanoření (°)${plungeClampedByAlpha ? ` <span style="color:#fab387" title="Omezeno úhlem hřbetu α=${clearDegUI}°">⚠ α</span>` : ''}${effPlunge === 0 ? ' <span style="color:#fab387">= bez zanořování</span>' : ''}</label><input type="number" step="0.5" min="0" max="${prms.toolShape === 'parting' ? 90 : 89}" data-p="entryAngle" value="${effPlunge}"></div>
      <div class="cam-sim-field" style="flex:1"><label>&nbsp;</label><button data-act="plunge-auto" class="cam-sim-btn ${prms.entryAngleAuto ? 'cam-sim-btn-green' : 'cam-sim-btn-gray'}" style="padding:4px 8px;font-size:11px" title="Auto = dopočítat úhel ze spodní hrany destičky (u polygonální destičky omezeno úhlem hřbetu α, je-li nastaven)">${prms.entryAngleAuto ? '🔗 Auto' : 'Auto'}</button></div>
    </div>`;
    // Kulatá: kolmo u strmé stěny (pravidlo 6, `wallPlungeOn` v camMath.js) — jen
    // kde působí: plátek s klíčem `wallPlunge`, podélné hrubování (karusel po X
    // = „Čelně" v prohozených osách). Výchozí vypnuto.
    const longLike = prms.roughingStrategy === 'longitudinal' || prms.roughingStrategy == null
      || (prms.machineStructure === 'carousel' && prms.carouselAlongX !== false && prms.roughingStrategy === 'face');
    if (getInsert(prms).wallPlunge && longLike) html += `<div class="cam-sim-checkbox-row" data-tooltip="U stěny strmější než úhel zanoření sjede hrubování po stěně kolmo a vrstvy začnou přímo u ní (v programu „Kolmo u stěny"). Bez toho tam po rampách zůstane klín. Dokončování strmou stěnu dál nesjíždí.">
      <input type="checkbox" id="cam-sim-wallplunge" ${prms.wallPlunge === true ? 'checked' : ''}>
      <span>Kolmo u strmé stěny</span>
    </div>`;
    html += `<div class="cam-sim-checkbox-row" data-tooltip="Dráha nástroje přesně po kontuře (pouze s korekcí R).">
      <input type="checkbox" id="cam-sim-fin" ${prms.doFinishing ? 'checked' : ''}>
      <span>Dokončovací operace</span>
    </div>`;
    if (prms.doFinishing) html += `<div class="cam-sim-checkbox-row" data-tooltip="Pravidlo 22: dokončovací nůž ubere nejvýš 2× přídavek (Přídavek X/Z + na hotovo, aspoň 0,5 mm). Kde hrubování nechalo víc, jede napřed po kontuře posunuté o 2× přídavek (nejvýš 4 dráhy navíc) a pak na hotovo; co ani tak nejde, vynechá a nahlásí i se zónou. Roh čela u osy se dokončí vždy.">
      <input type="checkbox" id="cam-sim-fincap" ${prms.finishCapAllowance ? 'checked' : ''}>
      <span>Dokončení jen do 2× přídavku</span>
    </div>`;
    html += feedGroup(prms, feedAutoRow(prms) + arcFeedCompRow(prms)
      + (prms.doFinishing ? finishFeedRows(prms, S) : '') + roughFeedRows(prms) + humpFirstRow(prms));
    if (prms.doFinishing && S.toolMagazine.length > 1) {
      const finSlot = (prms.finishingSlot !== null && prms.finishingSlot !== undefined) ? S.toolMagazine[prms.finishingSlot] : null;
      html += `<div class="cam-sim-row" style="margin-top:6px;align-items:center">
        <div style="font-size:10px;color:#6c7086;white-space:nowrap;padding-right:6px">Nástroj dok.:</div>
        <select id="cam-sim-fin-slot" style="flex:1;background:#313244;color:#cdd6f4;border:1px solid #45475a;border-radius:4px;padding:3px 6px;font-size:11px">
          <option value="" ${!finSlot ? 'selected' : ''}>— Stejný nástroj —</option>
          ${S.toolMagazine.map((s, i) => (s && (s.shape === 'mill' || s.shape === 'tap') ? '' : `<option value="${i}" ${prms.finishingSlot === i ? 'selected' : ''}>T${s.slot} ${escHTML(s.name ?? '')}${s.vbdCode ? ' · ' + escHTML(s.vbdCode) : ''}</option>`)).join('')}
        </select>
        ${finSlot ? `<span class="cam-sim-machine-chip" style="margin-left:4px;font-family:monospace">R${finSlot.radius}</span>` : ''}
      </div>`;
      if (finSlot) html += `<small class="cam-sim-info-box" style="display:block;margin-top:2px">T${finSlot.slot} · Vc ${finSlot.vc} m/min · f dok. ${finishBaseFeed(prms, finSlot)} mm/ot · ap ${finSlot.ap} mm — výměna nástroje se vloží před dokončování.</small>`;
    }
  } else if (_machSubTab === 'hot' && prms.boreActive) {
    // Hot. + ◎ Vnitřní = jen dokončení v díře (pravidlo 13, doplnění 22. 10. 2026).
    html += `<div class="cam-sim-checkbox-row" data-tooltip="Jen dokončení v díře: jeden dokončovací průchod po stěně díry (sražení, schody, dno) týmž nástrojem, bez hrubování. Díra se bere jako vyhrubovaná s přídavky (stěna Ph + Přídavek X, dno Ph + Přídavek Z) — hrubuje ji Hrub. + ◎ Vnitřní. Bez zaškrtnutí je program vyvrtávání i s hrubováním.">
      <input type="checkbox" id="cam-sim-finonly" ${prms.finishOnly ? 'checked' : ''}>
      <span>Dokončovací operace (jen dokončení v díře)</span>
    </div>`;
    html += paramsBoreHtml({ S, escHTML, finish: true });
  } else if (_machSubTab === 'hot') {
    html += `<div class="cam-sim-checkbox-row" data-tooltip="Jen dokončení: vynechá hrubovací průchody a objede konturu jediným dokončovacím průchodem (přesně po kontuře, jen s korekcí R) — jako závěrečná dráha v Hrub. Použij, když hrubování dělá jiná operace/nástroj a tady se jede pouze načisto.">
      <input type="checkbox" id="cam-sim-finonly" ${prms.finishOnly ? 'checked' : ''}>
      <span>Dokončovací operace</span>
    </div>`;
    html += feedGroup(prms, feedAutoRow(prms) + arcFeedCompRow(prms) + finishFeedRows(prms, S));
    if (prms.finishOnly && S.toolMagazine.length > 1) {
      const finSlot = (prms.finishingSlot !== null && prms.finishingSlot !== undefined) ? S.toolMagazine[prms.finishingSlot] : null;
      html += `<div class="cam-sim-row" style="margin-top:6px;align-items:center">
        <div style="font-size:10px;color:#6c7086;white-space:nowrap;padding-right:6px">Nástroj dok.:</div>
        <select id="cam-sim-fin-slot" style="flex:1;background:#313244;color:#cdd6f4;border:1px solid #45475a;border-radius:4px;padding:3px 6px;font-size:11px">
          <option value="" ${!finSlot ? 'selected' : ''}>— Stejný nástroj —</option>
          ${S.toolMagazine.map((s, i) => (s && (s.shape === 'mill' || s.shape === 'tap') ? '' : `<option value="${i}" ${prms.finishingSlot === i ? 'selected' : ''}>T${s.slot} ${escHTML(s.name ?? '')}${s.vbdCode ? ' · ' + escHTML(s.vbdCode) : ''}</option>`)).join('')}
        </select>
        ${finSlot ? `<span class="cam-sim-machine-chip" style="margin-left:4px;font-family:monospace">R${finSlot.radius}</span>` : ''}
      </div>`;
      if (finSlot) html += `<small class="cam-sim-info-box" style="display:block;margin-top:2px">T${finSlot.slot} · Vc ${finSlot.vc} m/min · f dok. ${finishBaseFeed(prms, finSlot)} mm/ot · ap ${finSlot.ap} mm — výměna nástroje se vloží před dokončování.</small>`;
    } else if (!prms.finishOnly) {
      html += `<small class="cam-sim-info-box" style="display:block;margin-top:4px">Objede konturu na hotovo bez hrubování (stejná dráha jako závěrečné dokončení v Hrub.).</small>`;
    }
  } else if (_machSubTab === 'upich') {
    const _poActive = prms.partOffZ != null && isFinite(parseFloat(prms.partOffZ));
    const _shapeOk = prms.toolShape === 'round' || prms.toolShape === 'parting';
    const _inner = !!prms.partOffInner;
    const _face = !!prms.partOffFace;
    html += `<div class="cam-sim-row" style="align-items:flex-end">
      <div class="cam-sim-field" style="flex:2"><label title="${_face ? 'Čelní zápich: klikni na canvas → Z čela, do kterého se zapichuje (povrch zápichu).' : _inner ? 'Zápich v díře: klikni na canvas → Z boku zápichu u ústí díry; šířka vede hlouběji do díry.' : 'Upichnutí (part-off): klikni na canvas → v daném Z vznikne svislá úsečka kontury, kterou plátek obrobí zápichem s korekcí rádiusu a přídavky (jen kulatý / upichovací plátek). Prázdné = běžné zapichování/hrubování tvaru.'}">${_face ? 'Čelní zápich — Z čela' : _inner ? 'Zápich v díře — bok u ústí' : 'Upichnutí (part-off)'}</label>
        <button data-act="partoff-pick" class="cam-sim-btn ${S.partOffPickMode ? 'cam-sim-btn-green' : 'cam-sim-btn-gray'}" style="width:100%;font-size:11px;padding:5px 6px">${S.partOffPickMode ? '⊹ Klikni na canvas…' : (_poActive ? `✂️ Z=${parseFloat(prms.partOffZ).toFixed(2)} (změnit)` : '✂️ Ukázat bod')}</button>
      </div>
      <div class="cam-sim-field" style="flex:1"><label>&nbsp;</label><button data-act="partoff-clear" class="cam-sim-btn cam-sim-btn-gray" style="width:100%;font-size:11px;padding:5px 6px" ${_poActive || S.partOffPickMode ? '' : 'disabled'} title="Zrušit upichnutí — zpět na zapichování/hrubování tvaru">✖ Zrušit</button></div>
    </div>
    ${_face ? faceGrooveCadRowHtml(S) : _inner ? grooveCadRowHtml(S) : grooveOuterCadRowHtml(S)}
    ${_poActive && _face ? faceGrooveFieldsHtml(prms, S) : ''}
    ${_poActive && _inner && !_face ? grooveInnerFieldsHtml(prms, S) : ''}
    ${_poActive && !_inner && !_face ? `${!_shapeOk ? `<small class="cam-sim-info-box" style="display:block;margin-top:4px;color:#f38ba8">⚠ Upichnutí podporuje jen kulatý / upichovací plátek — přepni tvar plátku (dráhy se nevygenerují).</small>` : ''}
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Dojezd: cílová radiální poloha SPODNÍ HRANY plátku. 0 = spodní hrana na osu (X0), 10 = hrana na X10. Střed pracovního rádiusu dojede na (Dojezd X + R).">Dojezd X</label><input type="number" step="0.1" data-p="allowanceX" value="${prms.allowanceX}"></div>
      <div class="cam-sim-field"><label title="Start X: radiální poloha SPODNÍ HRANY, kam se z povrchu polotovaru dojede RYCHLOPOSUVEM a teprve odtud jede posuv (užitečné v kapse — nástroj dojede blíž k ose bez řezání). 0 = zápich začne od povrchu polotovaru.">Start X</label><input type="number" step="0.1" data-p="partOffStartX" value="${prms.partOffStartX}"></div>
      <div class="cam-sim-field"><label title="Z rovina upichnutí (part-off) — souřadnice Z naklikaného bodu. Lze upravit i ručně.">Z upich</label><input type="number" step="0.01" data-p="partOffZ" value="${parseFloat(prms.partOffZ)}"></div>
    </div>
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label title="TRVALÝ přídavek jen v ose Z — poslední (finální) dráha ho nechá stát, NEODEBÍRÁ se dokončováním. Posune finální rovinu řezu o tuto hodnotu.">Přídavek Z</label><input type="number" step="0.1" data-p="allowanceZ" value="${prms.allowanceZ}"></div>
      <div class="cam-sim-field"><label title="Přídavek NA HOTOVO (jen v ose Z): materiál nechaný na finální rovině. Hlavní dráha ho nechá stát VŽDY; jen se zapnutou Dokončovací operací ho odebere druhá (plynulá) dráha.">Přídavek na hotovo</label><input type="number" step="0.1" data-p="finishAllowance" value="${prms.finishAllowance}"></div>
      <div class="cam-sim-field"><label title="Šířka zápichu (pravidlo 17): od Z upich (bok na straně sklíčidla) k obráběcí straně. 0 = upichnutí / jeden zápich šířkou destičky. Širší = zápichy vedle sebe s krokem nejvýš 0,8 × šířka destičky, boky a dno s přídavky; Dokončovací operace pak jede bok → dno → bok.">Šířka zápichu</label><input type="number" step="0.1" min="0" data-p="grooveWidth" value="${prms.grooveWidth}"></div>
      <div class="cam-sim-field"><label title="Sražení hran zápichu 45° [mm] — dělá ho jen Dokončovací operace (sražení → bok → dno → bok → sražení), i bez Přídavku na hotovo. 0 = ostré hrany. Umí to jen zapichovací destička.">Sražení</label><input type="number" step="0.1" min="0" data-p="grooveChamfer" value="${prms.grooveChamfer || 0}"></div>
    </div>
    <div class="cam-sim-checkbox-row" data-tooltip="Dokončovací (plynulá, nepeckovaná) dráha odebírající Přídavek na hotovo. Bez ní jede jen jeden zápich na finální rovinu.">
      <input type="checkbox" id="cam-sim-fin" ${prms.doFinishing ? 'checked' : ''}>
      <span>Dokončovací operace</span>
    </div>
    <div class="cam-sim-checkbox-row" data-tooltip="Zapnuto = hlavní zápich jede jedním plynulým posuvem F až na dno (bez peckování). Vypnuto = peckovaný cyklus (výjezdy pro lámání třísky dle polí níže).">
      <input type="checkbox" id="cam-sim-partoff-smooth" ${prms.partOffSmooth ? 'checked' : ''}>
      <span>Plynulé upichnutí (bez peckování)</span>
    </div>
    ${prms.partOffSmooth ? '' : `<div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Peck: rychloposuvem zpět dolů až na tuto vzdálenost nad dno předchozího řezu, poslední úsek posuvem F.">Posuv posl. (mm)</label><input type="number" step="0.5" min="0" data-p="partingApproachFeed" value="${prms.partingApproachFeed}"></div>
      <div class="cam-sim-field"><label title="Vyjezd (peck): po jaké hloubce zanoření nástroj vyjede pro uvolnění třísek. (Sdílí pole „Odskok".)">Vyjezd/peck</label><input type="number" step="0.5" min="0.1" data-p="retractDistance" value="${prms.retractDistance}"></div>
    </div>`}` : ''}`;
  } else if (_machSubTab === 'zavit') {
    const _thName = prms.threadName || `⌀${prms.threadDiameter}×${prms.threadPitch}`;
    const _thCuts = computeThreadPassCuts(Math.max(0.01, parseFloat(prms.threadDepth) || 0.01), parseFloat(prms.threadPasses) || 0);
    const _thCmd = prms.controlSystem === 'fanuc' ? 'G32' : 'G33';
    html += `<div class="cam-sim-row" style="align-items:flex-end">
      <div class="cam-sim-field" style="flex:2"><label title="Vybrat závit z databáze (M, Tr, G, UNC…) — vyplní ⌀D, stoupání P, hloubku H a úhel profilu.">Závit</label>
        <button data-act="thread-pick" class="cam-sim-btn cam-sim-btn-gray" style="width:100%;font-size:11px;padding:5px 6px">🧵 ${prms.threadName ? `${_thName} (změnit)` : 'Vybrat závit…'}</button>
      </div>
      <div class="cam-sim-field" style="flex:1"><label>&nbsp;</label><button data-act="thread-toggle" class="cam-sim-btn ${prms.threadActive ? 'cam-sim-btn-green' : 'cam-sim-btn-gray'}" style="width:100%;font-size:11px;padding:5px 6px" title="Zapnout/vypnout generování závitovacího cyklu (nahrazuje hrubování — dráhy se přegenerují)">${prms.threadActive ? '✅ Aktivní' : 'Neaktivní'}</button></div>
    </div>`;
    const _thInfeed = prms.threadInfeed === 'flank' || prms.threadInfeed === 'alternate' ? prms.threadInfeed : 'radial';
    html += `<div style="margin-top:2px"><label style="font-size:10px;color:#6c7086">Přísuv</label></div>
    <div class="cam-sim-toggle-row">
      <button data-thinfeed="radial" class="${_thInfeed === 'radial' ? 'cam-sim-active' : ''}" title="Radiální (kolmý) přísuv — nástroj jede přímo v X, řežou obě strany profilu. Jednoduchý, pro menší stoupání.">⊥ Radiální</button>
      <button data-thinfeed="flank" class="${_thInfeed === 'flank' ? 'cam-sim-active' : ''}" title="Boční přísuv — start průchodu se posouvá v Z o hloubka·tan(ε/2), řeže jen jeden bok profilu (lepší odvod třísky, menší síly). Pro větší stoupání.">∠ Boční</button>
      <button data-thinfeed="alternate" class="${_thInfeed === 'alternate' ? 'cam-sim-active' : ''}" title="Střídavý (cik-cak) přísuv — boční posun střídá strany, boky profilu se řežou střídavě → rovnoměrné opotřebení špičky. Pro velká stoupání a Tr/Acme.">⇄ Střídavý</button>
    </div>`;
    html += `<div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Jmenovitý (vnější) průměr závitu">⌀ D</label><input type="number" step="0.1" data-p="threadDiameter" value="${prms.threadDiameter}"></div>
      <div class="cam-sim-field"><label title="Stoupání závitu — v G-kódu jako ${_thCmd === 'G32' ? 'F' : 'K'} na řádku ${_thCmd}. Změna přepočítá hloubku H.">Stoupání P</label><input type="number" step="0.05" data-p="threadPitch" value="${prms.threadPitch}"></div>
      <div class="cam-sim-field"><label title="Hloubka profilu (radiálně) — auto z P a typu závitu, lze ručně přepsat">Hloubka H</label><input type="number" step="0.01" data-p="threadDepth" value="${prms.threadDepth}"></div>
    </div>
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Z začátku závitu (odtud se řeže směrem k Z konec)">Z start</label><input type="number" step="0.5" data-p="threadZStart" value="${prms.threadZStart}"></div>
      <div class="cam-sim-field"><label title="Z konce závitu">Z konec</label><input type="number" step="0.5" data-p="threadZEnd" value="${prms.threadZEnd}"></div>
      <div class="cam-sim-field"><label title="Náběh před Z start — dráha navíc na rozběh posuvu/synchronizaci (typ. 2–3×P)">Náběh</label><input type="number" step="0.5" min="0" data-p="threadRunIn" value="${prms.threadRunIn}"></div>
      <div class="cam-sim-field"><label title="Výběh za Z konec — 0 když závit končí v zápichu">Výběh</label><input type="number" step="0.5" min="0" data-p="threadRunOut" value="${prms.threadRunOut}"></div>
    </div>
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Počet řezných průchodů; 0 = auto podle hloubky (degresivní přísuv ~0,12 mm průměrně, první záběr ≤ 0,4 mm — např. M20×2,5 → 15 průchodů)">Průchody (0=auto)</label><input type="number" step="1" min="0" data-p="threadPasses" value="${prms.threadPasses}"></div>
      <div class="cam-sim-field"><label title="Jiskřící průchody (ap=0) na konci — vyhlazení boků">Jiskřící</label><input type="number" step="1" min="0" data-p="threadSpringPasses" value="${prms.threadSpringPasses}"></div>
      <div class="cam-sim-field"><label title="Počet chodů n (vícechodý závit). Do ${_thCmd} jde zdvih n·P; chody se posunou v Z o P nebo natočením vřetena (volba Posun chodů). Po každém přísuvu se obrobí všechny chody.">Chodů n</label><input type="number" step="1" min="1" max="12" data-p="threadStarts" value="${prms.threadStarts ?? 1}"></div>
      <div class="cam-sim-field"><label title="Kuželový závit — kuželovitost 1:k. 0 = válcový; 16 = trubkové BSPT/NPT (1:16, výběr z 🧵 Závity nastaví sám). Kladné = ⌀ roste směrem řezu (k Z konci), záporné = klesá. ⌀ D platí na Z startu; průchody jedou G33/G32 s X i Z.">Kužel 1:k</label><input type="number" step="1" data-p="threadTaperRatio" value="${prms.threadTaperRatio ?? 0}"></div>
    </div>`;
    // Vícechodý: jak posunout start chodů (jen n > 1; natočení jen Sinumerik/Fanuc)
    if ((Math.round(parseFloat(prms.threadStarts)) || 1) > 1 && prms.controlSystem !== 'heidenhain') {
      const _thShift = prms.threadStartShift === 'spindle' ? 'spindle' : 'z';
      const _thAngWord = _thCmd === 'G32' ? 'Q' : 'SF=';
      html += `<div style="margin-top:2px"><label style="font-size:10px;color:#6c7086">Posun chodů</label></div>
    <div class="cam-sim-toggle-row">
      <button data-thshift="z" class="${_thShift === 'z' ? 'cam-sim-active' : ''}" title="Každý další chod začíná o P dál před Z startem. Funguje na každém řídicím systému; náběh se prodlouží o (n−1)·P.">↔ Posun v Z</button>
      <button data-thshift="spindle" class="${_thShift === 'spindle' ? 'cam-sim-active' : ''}" title="Všechny chody ze stejného Z, start pootočený o 360°/n slovem ${_thAngWord} na řádku ${_thCmd}. Náběh se neprodlužuje.${_thCmd === 'G32' ? ' Fanuc: G32 Q může být volitelná funkce stroje – ověř.' : ''}">⟳ Natočením vřetena (${_thAngWord})</button>
    </div>`;
    }
    if (prms.threadActive && prms.toolShape !== 'threading') {
      html += `<small class="cam-sim-info-box" style="display:block;margin-top:4px;color:#fab387">⚠ Aktivní závitování, ale tvar plátku není závitový (▽) — dráhy se vygenerují, plátek v simulaci nebude odpovídat.</small>`;
    }
    const _thInfeedTxt = _thInfeed === 'flank' ? 'boční přísuv' : _thInfeed === 'alternate' ? 'střídavý přísuv' : 'radiální přísuv';
    const _thTaper = parseFloat(prms.threadTaperRatio) || 0;
    const _thStarts = Math.max(1, Math.min(12, Math.round(parseFloat(prms.threadStarts)) || 1));
    const _thLead = Math.round((parseFloat(prms.threadPitch) || 0) * _thStarts * 10000) / 10000;
    html += `<small class="cam-sim-info-box" style="display:block;margin-top:4px">${_thCuts.length} průchodů (1. záběr ${_thCuts[0].toFixed(3)} mm) + ${Math.max(0, Math.round(parseFloat(prms.threadSpringPasses)) || 0)}× jiskřící · ${_thInfeedTxt}${_thTaper !== 0 ? ` · kužel 1:${Math.abs(_thTaper)} (Δ⌀ ${(Math.abs(Math.abs(parseFloat(prms.threadZEnd) - parseFloat(prms.threadZStart)) / _thTaper)).toFixed(2)} mm)` : ''}${_thStarts > 1 ? ` · ${_thStarts} chody × ${_thCuts.length + Math.max(0, Math.round(parseFloat(prms.threadSpringPasses)) || 0)} průchodů` : ''} · ${_thCmd} ${_thCmd === 'G32' ? 'F' : 'K'}${_thStarts > 1 ? _thLead + ' (zdvih)' : prms.threadPitch} · G97 konst. otáčky${prms.threadActive ? '' : ' — zapni „Aktivní" pro vygenerování drah'}.</small>`;
  } else if (_machSubTab === 'vrt') {
    // Díry mimo osu z výkresu (poháněný vrták) — obsah plní cam/live/liveDrillUi.js.
    html += '<div class="cam-livedrill"></div>';
    // ── Vrtání v ose (ops/drill.js) ── při vrtání děr z výkresu skryté
    // (jiná operace; liveDrillUi.js přepíná `hidden` podle výběru děr).
    html += `<div class="cam-drill-axis"${liveDrillFromCad(prms) ? ' hidden' : ''}>`;
    const _dg = drillGeom(prms, { faceZ: drillAutoFaceZ(S), stockLoop: buildStockLoopRaw(prms, (S._cachedCalc || {}).stockPathSegments) });
    const _isDrill = prms.toolShape === 'drill';
    const _dD = Math.round(_dg.D * 1000) / 1000;
    html += `<div class="cam-sim-row" style="align-items:flex-end">
      <div class="cam-sim-field" style="flex:2"><label title="Nástroj vrták (⌀) ze 🔧 Zásobníku. Při zapnutí vrtání se vrták vybere sám (první ⌀ v pořadí T).">Vrták</label>
        <button data-act="drill-pick-tool" class="cam-sim-btn cam-sim-btn-gray" style="width:100%;font-size:11px;padding:5px 6px">${_isDrill ? `⌀ ${_dD} · σ ${prms.toolTipAngle}° · ${escHTML(prms.toolName || '')}` : '🔧 Vybrat vrták…'}</button>
      </div>
      <div class="cam-sim-field" style="flex:1"><label>&nbsp;</label>${_isDrill
        // Vrtání určuje nástroj (enforceInsertOperation): s vrtákem se vrtá
        // vždy, vypnout ho jde jen výběrem jiného nože — tlačítko by nic nedělalo.
        ? `<span class="cam-sim-btn cam-sim-btn-green" style="width:100%;font-size:11px;padding:5px 6px;cursor:default" title="Nástroj je vrták — program je vrtací cyklus. Pro hrubování vyber v 🔧 Zásobníku soustružnický nůž.">✅ Aktivní</span>`
        : `<button data-act="drill-toggle" class="cam-sim-btn cam-sim-btn-gray" style="width:100%;font-size:11px;padding:5px 6px" title="Vybere vrták ze 🔧 Zásobníku (první ⌀ v pořadí T) — s vrtákem je program vrtací cyklus (nahrazuje hrubování, dráhy se přegenerují)">Zapnout</button>`}</div>
    </div>`;
    html += `<div style="margin-top:2px"><label style="font-size:10px;color:#6c7086">Odvod třísky</label></div>
    <div class="cam-sim-toggle-row">
      <button data-drillmode="clear" class="${_dg.mode === 'clear' ? 'cam-sim-active' : ''}" title="Vyjíždění (jako G83): po každém záběru Q vrták rychloposuvem vyjede z díry (odvod třísky), vrátí se rychloposuvem až „Odskok" nad dno a vrtá dál. Pro hluboké díry.">⇡ Vyjíždění</button>
      <button data-drillmode="break" class="${_dg.mode === 'break' ? 'cam-sim-active' : ''}" title="Lámání třísky (jako G73): po každém záběru Q jen krátký odskok o „Odskok" a vrtá dál. Rychlejší, pro mělčí díry a dobře lámavé materiály.">↯ Lámání třísky</button>
    </div>`;
    html += `<div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Z čela, kde díra začíná — od něj se měří hloubka (zprava ve směru −Z, zleva +Z). Prázdné = čelo dílu na straně obrábění (zprava nejvyšší Z kontury, zleva nejnižší).">Z čelo</label><input type="number" step="0.5" data-p="drillZStart" value="${_dg.zFaceAuto ? '' : prms.drillZStart}" placeholder="auto ${_dg.zFace.toFixed(2)}"></div>
      <div class="cam-sim-field"><label title="Hloubka díry od Z čela (kladná) — na špičku, nebo na plný ⌀ (zaškrtávátko níž). Když je vyplněné „Dno Z", platí ono.">Hloubka</label><input type="number" step="1" min="0" data-p="drillDepth" value="${(prms.drillZEnd !== null && prms.drillZEnd !== undefined && prms.drillZEnd !== '') ? Math.round(Math.abs(parseFloat(prms.drillZEnd) - _dg.zFace) * 1000) / 1000 : prms.drillDepth}"${(prms.drillZEnd !== null && prms.drillZEnd !== undefined && prms.drillZEnd !== '') ? ' disabled' : ''}></div>
      <div class="cam-sim-field"><label title="Do jaké hodnoty Z se vrtá (místo zadání hloubky). Prázdné = platí Hloubka. S ✔ „Hloubka na plný ⌀" je to Z dna plného ⌀ (špička jde ještě dál).">Dno Z</label><input type="number" step="0.5" data-p="drillZEnd" value="${(prms.drillZEnd !== null && prms.drillZEnd !== undefined) ? prms.drillZEnd : ''}" placeholder="— hloubka"></div>
      <div class="cam-sim-field"><label title="Bezpečná vzdálenost před Z čela (R rovina) — sem se dojede rychloposuvem, odtud jede posuv a sem vrták vyjíždí. Když polotovar přesahuje (neobrobené čelo, odlitek), R rovina se posune ven až za jeho vůli (offsetovou čáru).">Bezp. vzdál.</label><input type="number" step="0.5" min="0.1" data-p="drillClearance" value="${prms.drillClearance}"></div>
    </div>
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Hloubka jednoho záběru Q [mm]. 0 = celá díra na jeden zátah bez výjezdů. Typicky 0,5–1×⌀ (HSS), u hlubokých děr méně.">Záběr Q</label><input type="number" step="0.5" min="0" data-p="drillPeck" value="${prms.drillPeck}"></div>
      <div class="cam-sim-field"><label title="Lámání třísky: odskok po každém záběru. Vyjíždění: rychloposuvem zpět až na tuto vzdálenost nad dno, zbytek posuvem.">Odskok</label><input type="number" step="0.1" min="0.1" data-p="drillRetract" value="${prms.drillRetract}"></div>
      <div class="cam-sim-field"><label title="Prodleva na dně díry [s] — vyčištění dna (0 = bez prodlevy)">Prodleva (s)</label><input type="number" step="0.1" min="0" data-p="drillDwell" value="${prms.drillDwell}"></div>
    </div>
    <div class="cam-sim-row">
      <div class="cam-sim-field"><label title="Posuv vrtání [mm/ot] (sdílí pole Posuv F)">Posuv (f)</label><input type="number" step="0.01" data-p="feed" value="${prms.feed}"></div>
      <div class="cam-sim-field"><label title="Řezná rychlost [m/min] — z ní konstantní otáčky G97 n = Vc·1000 / (π·⌀), omezené LIMS (sdílí pole Rychlost Vc)">Rychlost (Vc)</label><input type="number" step="5" data-p="speed" value="${prms.speed}"></div>
    </div>
    <div class="cam-sim-checkbox-row" data-tooltip="Zapnuto = hloubka se měří na PLNÝ ⌀ vrtáku (dno díry válcové v zadané hloubce) — špička dojede dál o délku kužele ⌀/2 / tan(σ/2). Vypnuto = hloubka na špičku.">
      <input type="checkbox" id="cam-sim-drill-fulldia" ${prms.drillDepthFullDia ? 'checked' : ''}>
      <span>Hloubka na plný ⌀ (+ špička)</span>
    </div>`;
    // Kroky kolem vrtání v pořadí programu: ◉ navrtání, ⊘ vystružení, Ⓜ závit (sim/axisHoleUi.js, axisTapUi.js)
    if (_dg.ok) html += axisSpotHtml(prms, S, _dg, escHTML) + axisReamHtml(prms, S, _dg, escHTML) + axisTapHtml(prms, S, _dg, escHTML);
    if (!_isDrill) {
      html += `<small class="cam-sim-info-box" style="display:block;margin-top:4px;color:#f38ba8">⚠ Aktivní nástroj není vrták — vrtá se jen vrtákem. „Zapnout" ho vybere ze 🔧 Zásobníku (nebo 🧰 Knihovna → 📚 → Vrtáky, Nástroj → Tvar ⌀).</small>`;
    }
    html += `<small class="cam-sim-info-box" style="display:block;margin-top:4px">${_dg.targets.length} ${_dg.targets.length === 1 ? 'záběr' : _dg.targets.length < 5 ? 'záběry' : 'záběrů'} · čelo Z${_dg.zFace.toFixed(2)}${_dg.zFaceAuto ? ' (dílu)' : ''}${Math.abs(_dg.zEntry - _dg.zFace) > 0.01 ? ` · materiál v ose od Z${_dg.zEntry.toFixed(2)}` : ''} → dno špičky Z${_dg.zBottom.toFixed(2)} · ${(prms.roughingSide || 'right') === 'left' ? 'zleva (+Z)' : 'zprava (−Z)'} · G97 S${_dg.rpm}${_dg.dwell > 0 ? ` · prodleva ${_dg.dwell} s` : ''}${_isDrill ? '' : ' — vrtá se, až bude nástroj vrták'}. Když kontura dílu díru nemá, simulace ukáže vrtání červeně jako zajetí do hotové kontury.</small>`;
    html += '</div>';
  } else if (_machSubTab === 'frez') {
    // Frézování z výkresu (kapsy, drážky, pera) — obsah plní cam/live/liveDrillUi.js.
    html += '<div class="cam-livemill"></div>';
  }
  html += `<div style="text-align:center;margin-top:16px">
    <button class="cam-sim-btn cam-sim-btn-red" style="width:auto;display:inline-flex" data-act="reset">🔄 Resetovat vše</button>
  </div>`;
  return html;
}

/** Přepínač „Konstantní posuv na oblouku" (hrubování i dokončování, cam/arcFeedComp.js). */
function arcFeedCompRow(prms) {
  return `<div class="cam-sim-checkbox-row" data-tooltip="Dráha jede středem rádiusu destičky rε. Na vypuklém oblouku R jede střed po R + rε, na vydutém po R − rε — posuv v bodě řezu by tak byl menší / větší než F. Zapnuto = F na každém oblouku (hrubování po kontuře i dokončení) se přepočte poměrem poloměr dráhy / poloměr řezu, aby byl posuv v bodě řezu stále F. Další blok se vrátí na F. Mez přepočtu 0,1× … 3×.">
      <input type="checkbox" id="cam-sim-arcfeed" ${prms.arcFeedComp ? 'checked' : ''}>
      <span>Konstantní posuv na oblouku (dle rε)</span>
    </div>`;
}

/** Zaškrtávátko + pole % (+ volitelně Auto) jednoho sníženého posuvu. */
function feedPctRow({ id, on, label, key, value, tip, autoId, auto, lock = false }) {
  const v = parseFloat(value) > 0 ? parseFloat(value) : 50;
  return `<div class="cam-sim-row" style="align-items:center;margin-top:2px" data-tooltip="${tip}">
      <label class="cam-sim-checkbox-item" style="flex:2"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span>${label}</span></label>
      <div class="cam-sim-field" style="flex:1"><input type="number" step="5" min="5" max="100" data-p="${key}" value="${v}"${!on || auto || lock ? ' disabled' : ''} title="% posuvu F"></div>
      ${autoId ? `<label class="cam-sim-checkbox-item" style="flex:1"><input type="checkbox" id="${autoId}" ${auto ? 'checked' : ''}${on ? '' : ' disabled'}><span>Auto</span></label>` : ''}
    </div>`;
}

/** Hrub.: posuv při zanoření (všechny strategie) a u čela (jen cik cak). */
function roughFeedRows(prms) {
  let h = feedPctRow({
    id: 'cam-sim-feedplunge', on: !!prms.feedPlungeOn, label: 'Posuv při zanoření (%)', key: 'feedPctPlunge', value: prms.feedPctPlunge, lock: !!prms.feedAuto,
    tip: 'Každý řezný pohyb DO HLOUBKY průchodu — rampa, svislý vjezd, sjezd po kontuře do kapsy (podélně, čelně i cik cak) — jede tímto % posuvu F. Další blok se vrátí na F. Dráha se nemění.',
  });
  if (prms.toolShape === 'round' || prms.toolShape === 'polygon') {
    const on = !!prms.chipThinOn, F = parseFloat(prms.feed) || 0;
    const maxF = parseFloat(prms.chipMaxF) > 0 ? parseFloat(prms.chipMaxF) : Math.round(2 * F * 1000) / 1000;
    h += `<div class="cam-sim-row" style="align-items:center;margin-top:2px" data-tooltip="Jen hrubování (dokončení jede nastaveným F). Rádiusem destičky R vstupuje ostří do řezu pod úhlem κ: cos κ = 1 − ap/R, tříska je tenčí než posuv: h = F · sin κ. Nastavené F platí pro vrstvu s nastaveným ap; vrstva s jiným skutečným ap dostane F · sin κ(ap) / sin κ(ap vrstvy) — tenká poslední vrstva pojede rychleji, tlustší pomaleji (nejméně 50 % F). Strop = Max. F.">
      <label class="cam-sim-checkbox-item" style="flex:2"><input type="checkbox" id="cam-sim-chipthin" ${on ? 'checked' : ''}><span>Konst. tloušťka třísky</span></label>
      <div class="cam-sim-field" style="flex:1"><input type="number" step="0.01" min="0.01" data-p="chipMaxF" value="${maxF}"${on && !prms.feedAuto ? '' : ' disabled'} title="Max. F [mm/ot] — strop zrychlení tenkých vrstev"></div>
      <span style="flex:1;font-size:10px;color:var(--ctp-subtext0,#a6adc8)">max F</span>
    </div>`;
  }
  if (prms.roughingStrategy === 'zigzag') h += feedPctRow({
    id: 'cam-sim-feedwall', on: !!prms.feedWallOn, label: 'Posuv u čela (%)', key: 'feedPctWall', value: prms.feedPctWall,
    autoId: 'cam-sim-feedwall-auto', auto: !!prms.feedWallAuto,
    tip: 'Cik cak: rampa mezi vrstvami se od čela odkloní a pod ní zůstane klín. Vrstva, která k tomu čelu znovu přijede, bere ap + klín. Snížený posuv začne až tam, kde se obrys destičky klínu skutečně dotkne. Auto = % podle hloubky: ap / (ap + přebytek klínu), nejméně 25 %.',
  });
  return h;
}

/** Dokončení: F podle cílového Ra a snížený posuv ve vnitřním rohu (cam/finishFeed.js). */
function finishFeedRows(prms, S) {
  const slot = (prms.finishingSlot !== null && prms.finishingSlot !== undefined) ? S.toolMagazine[prms.finishingSlot] : null;
  const on = !!prms.finRaOn, ra = parseFloat(prms.finRa) > 0 ? parseFloat(prms.finRa) : 1.6;
  const res = finishFeedFromRa({ ...prms, finRaOn: true, finRa: ra }, slot);
  const base = finishBaseFeed(prms, slot);
  const maxF = parseFloat(prms.finRaMaxF) > 0 ? parseFloat(prms.finRaMaxF) : Math.round(2 * base * 1000) / 1000;
  const fmt = (v) => String(v).replace('.', ',');
  const info = res ? `F ${fmt(res.f)}${res.capped ? ' (strop)' : ''} → Ra ${fmt(res.ra.toFixed(2))}` : '—';
  // Posuv dokončení týmž nožem (finishFeed); s dokončovacím nožem ze zásobníku platí jeho f.
  let h = slot ? '' : `<div class="cam-sim-row" style="align-items:center;margin-top:2px">
      <div class="cam-sim-field"><label data-tooltip="Posuv na otáčku [mm/ot] dokončovací dráhy, když dokončuje týž nůž. Hrubování jede polem Posuv (F). 0 = auto podle plátku (Ra 1,6). Vybraný dokončovací nůž ze zásobníku jede svým f dok.">Posuv dok. (F)</label><input type="number" step="0.01" min="0" data-p="finishFeed" value="${prms.finishFeed ?? 0}"></div>
      <span style="flex:1;font-size:10px;color:var(--ctp-subtext0,#a6adc8)">${parseFloat(prms.finishFeed) > 0 ? '' : `0 = auto → F ${String(finishBaseFeed(prms)).replace('.', ',')}`}</span>
    </div>`;
  h += `<div class="cam-sim-row" style="align-items:center;margin-top:2px" data-tooltip="Dokončení jede posuvem spočítaným z cílové drsnosti: Ra ≈ 1000 · F² / (32 · rε) µm → F = √(32 · rε · Ra / 1000). rε 0,8 + Ra 1,6 → F 0,2; velký rádius smí jet rychleji. Strop = max F (výchozí 2 × nastavené F dokončení). Rz ≈ 4 · Ra.">
      <label class="cam-sim-checkbox-item" style="flex:2"><input type="checkbox" id="cam-sim-finra" ${on ? 'checked' : ''}><span>F dok. dle Ra (µm)</span></label>
      <div class="cam-sim-field" style="flex:1"><input type="number" step="0.1" min="0.1" data-p="finRa" value="${ra}"${on && !prms.feedAuto ? '' : ' disabled'} title="Cílové Ra [µm]"></div>
      <div class="cam-sim-field" style="flex:1"><input type="number" step="0.01" min="0.01" data-p="finRaMaxF" value="${maxF}"${on && !prms.feedAuto ? '' : ' disabled'} title="Max. F [mm/ot]"></div>
    </div>
    <small class="cam-sim-info-box" style="display:block;margin-top:0">${on ? '' : 'Vypnuto — '}${info}${on ? '' : ` (teď F ${fmt(base)})`}</small>`;
  h += feedPctRow({
    id: 'cam-sim-feedcorner', on: !!prms.feedCornerOn, label: 'Posuv ve vnitř. rohu (%)', key: 'feedPctCorner', value: prms.feedPctCorner, lock: !!prms.feedAuto,
    tip: 'Dokončení: ve vnitřním rohu kontury (osazení, dno zápichu) bere destička naráz čelem i průměrem. Posledních rε před rohem a prvních rε za ním jede tímto % F. Vnitřní zaoblení bez ostrého rohu řeší Konstantní posuv na oblouku.',
  });
  return h;
}
