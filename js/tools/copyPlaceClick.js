// ╔══════════════════════════════════════════════════════════════╗
// ║  Kopírovat & umístit – interaktivní kopie s ref. bodem     ║
// ╚══════════════════════════════════════════════════════════════╝

import { state, pushUndo, showToast } from '../state.js';
import { translateObject } from '../objects.js';
import { setHint, setTool, updateProperties, updateObjectList } from '../ui.js';
import { renderAll } from '../render.js';
import { deepClone } from '../utils.js';
import { calculateAllIntersections } from '../geometry.js';
import { updateAssociativeDimensions } from '../dialogs/dimension.js';
import { relinkCopiedDimensions } from '../dimensionCopyLinks.js';

/**
 * Aktivuje nástroj copyPlace a nastaví vybrané objekty pro kopírování.
 * Volá se z toolbaru, context menu nebo Shift+C.
 */
export function copyPlaceFromSelection() {
  const ids = selectedIds();
  if (ids.length === 0) return false;

  // setTool volá resetDrawingState, který čistí _copyPlaceObjects,
  // proto nastavujeme stav AŽ PO setTool
  setTool('copyPlace');
  state._copyPlaceObjects = ids;
  state._copyPlaceRef = null;
  setHint('Klikněte referenční bod (odkud)');
  showToast('Klikněte referenční bod (odkud)', 3000);
  return true;
}

/**
 * Handler kliknutí pro nástroj copyPlace.
 * Fáze 1: Pokud nejsou vybrané objekty, vybere objekt pod kurzorem.
 * Fáze 2: Klik = referenční bod (odkud).
 * Fáze 3: Klik = cílový bod (kam) → vytvoří kopie.
 */
export function handleCopyPlaceClick(wx, wy) {
  // Fáze 1: Žádné objekty ke kopírování → uživatel musí nejdřív vybrat
  if (!state._copyPlaceObjects || state._copyPlaceObjects.length === 0) {
    const ids = selectedIds();
    if (ids.length === 0) {
      showToast('Nejdříve vyberte objekty ke kopírování');
      return;
    }
    state._copyPlaceObjects = ids;
    state._copyPlaceRef = null;
    setHint('Klikněte referenční bod (odkud)');
    return;
  }

  // Fáze 2: Referenční bod (odkud)
  if (!state._copyPlaceRef) {
    state._copyPlaceRef = { x: wx, y: wy };
    setHint('Klikněte cílový bod pro umístění kopie');
    renderAll();
    return;
  }

  // Fáze 3: Cílový bod (kam) → vytvoření kopií
  const dx = wx - state._copyPlaceRef.x;
  const dy = wy - state._copyPlaceRef.y;

  // Jeden pushUndo pro celou dávku
  pushUndo();

  let count = 0;
  const pairs = [];
  for (const orig of copyPlaceSources()) {
    const copy = deepClone(orig);
    delete copy.id;
    copy.name = (copy.name || copy.type) + ' (kopie)';
    // Posun kopie bez kontroly kotev (moveObject by kopii zakotveného
    // originálu odmítl – leží na jeho kotvě)
    translateObject(copy, dx, dy);
    // Přiřadit ID a vrstvu, přidat do objektů
    copy.id = state.nextId++;
    if (copy.layer === undefined) {
      copy.layer = (copy.type === 'constr') ? 1 : state.activeLayer;
    }
    state.objects.push(copy);
    pairs.push({ origId: orig.id, copy });
    count++;
  }
  relinkCopiedDimensions(pairs);

  if (count > 0) {
    updateObjectList();
    calculateAllIntersections();
    updateAssociativeDimensions();
    updateProperties();
    renderAll();
    showToast(`Zkopírováno ${count} objekt${count === 1 ? '' : count < 5 ? 'y' : 'ů'}`);
  }

  // Reset ref bodu pro další kopii, objekty zůstávají
  state._copyPlaceRef = null;
  setHint('Klikněte referenční bod (odkud) nebo Escape pro ukončení');
}

/**
 * Resetuje stav nástroje copyPlace.
 */
export function resetCopyPlaceState() {
  state._copyPlaceObjects = null;
  state._copyPlaceRef = null;
}

/**
 * Id vybraných objektů (multiSelected + selected). Nástroj si drží ID, ne
 * pořadí v poli: Zpět jiné operace nebo smazání mezi kliky pořadí posune
 * a kopírovaly by se jiné objekty (audit 19. 11., opraveno 29. 11. 2026).
 * Objekt bez id ho dostane.
 */
function selectedIds() {
  const indices = [];
  if (state.multiSelected.size > 0) {
    for (const i of state.multiSelected) indices.push(i);
    if (state.selected !== null && !state.multiSelected.has(state.selected)) {
      indices.push(state.selected);
    }
  } else if (state.selected !== null) {
    indices.push(state.selected);
  }
  return indices.map(i => state.objects[i]).filter(Boolean).map(o => {
    if (o.id == null) o.id = state.nextId++;
    return o.id;
  });
}

/** Objekty ke kopírování podle uložených id (smazané vypadnou). */
export function copyPlaceSources() {
  const ids = state._copyPlaceObjects || [];
  return ids.map(id => state.objects.find(o => o && o.id === id)).filter(Boolean);
}
