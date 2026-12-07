// ╔══════════════════════════════════════════════════╗
// ║  CAM – klíč strategie hrubování (rozcestník)       ║
// ╚══════════════════════════════════════════════════╝
// Vyčleněno z calculatePipeline.js (7. 12. 2026), aby se na druh operace
// mohly ptát i moduly, které pipeline importuje (vyvrtávání, ops/bore.js),
// bez cyklu importů. calculatePipeline.js funkce dál vyváží.

import { getInsert } from './inserts/index.js';

// Typ (podélně/čelně) × směr (zprava/zleva) → klíč strategie v registru.
//   podélně + zprava → longitudinal     podélně + zleva → backside
//   čelně   + zprava → face             čelně   + zleva → face
// Klíč vybírá ALGORITMUS. Jestli se počítá v zrcadle, určuje `mirrorsWorldZ`.
export function roughingKey(S) {
  enforceInsertStrategy(S.params);
  const type = S.params.roughingStrategy || 'longitudinal';
  const left = (S.params.roughingSide || 'right') === 'left';
  if (type === 'longitudinal') return left ? 'backside' : 'longitudinal';
  if (type === 'zigzag') return 'zigzag';
  if (type === 'copy') return 'copy';
  return 'face';
}

// ── POČÍTÁ SE V Z-ZRCADLE? — kdykoli se obrábí ZLEVA, podélně i čelně ──
// Čelně zleva se dřív nezrcadlilo (roughingKey → 'face') a mělo vlastní
// levou větev v genFacePasses. Jenže hlídání geometrie destičky se počítá
// PŘED strategií — úhlový rozsah (`getToolClearanceRange`), mezní čáry
// (`computeInterferenceGuides`) i obrobitelná kontura jsou psané pro pravý
// nůž a strana je nezajímá. Plátek se tedy v náhledu otočil, ale hlídal
// dál zprava (nález uživatele 30. 9. 2026, díl (13): mezní čáry zleva
// shodné se zprava, zajetí do hotového dílu 305,6 mm²). V zrcadle je čelně
// zleva obyčejné čelně zprava — tatáž dráha, jaká zprava jede dobře.
export function mirrorsWorldZ(S) {
  return (S.params.roughingSide || 'right') === 'left';
}

// Plátek, který podélně hrubovat nesmí (`longRoughing: false` — upichovák),
// jede vždy čelně. Opraví se přímo stav, aby panel, pipeline, model úběru
// i emise viděly totéž; starý projekt s upichovákem podélně se tím přepne.
export function enforceInsertStrategy(params) {
  if (params && getInsert(params).longRoughing === false) params.roughingStrategy = 'face';
  // Cik cak umí jen plátek s klíčem `zigzagPockets` (kulatá, ops/zigzagRough.js).
  const type = params && params.roughingStrategy;
  if (type === 'zigzag' && !getInsert(params).zigzagPockets) params.roughingStrategy = 'longitudinal';
  // Kopírovací (pravidlo 23) na karuselu jen v prohozených osách (⟲ Po X,
  // xzSwap.js) — bez nich by nůž ze smykadla jel jako soustruh zvenku.
  // Díra (vyvrtávání a jeho zrcadlo, `boreWorld`) je na karuselu tentýž svět
  // jako na soustruhu (X radiálně, Z osa stolu) — kopírovací tam smí i bez Po X.
  if (type === 'copy' && params.machineStructure === 'carousel' && params.carouselAlongX === false
    && !params.boreActive && !params.boreWorld) params.roughingStrategy = 'longitudinal';
}
