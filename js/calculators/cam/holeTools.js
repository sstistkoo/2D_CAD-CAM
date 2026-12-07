// ╔══════════════════════════════════════════════════════════════╗
// ║  Nástroje díry: vrták × navrtávák × výstružník (shape 'drill') ║
// ╚══════════════════════════════════════════════════════════════╝
// Uživatel 7. 12. 2026 (navrtání a vystružování v ose). Navrtávák i výstružník
// jsou v 🔧 Zásobníku tvar „drill" (⌀) — liší se jménem / vrcholem:
//   navrtávák  — isSpotSlot (liveTapTools.js): „navrt|spot" nebo σ ≤ 100°,
//   výstružník — „vystruz|ream" ve jménu (katalog isoDrills.js, druh 'ream').
// „První vrták v zásobníku" (vrtání v ose, předvrtání pro vyvrtávání) dřív
// vzal i navrtávák — teď jen obyčejný vrták (isPlainDrillSlot).

import { isSpotSlot } from './live/liveTapTools.js';

const r3 = v => +(+v).toFixed(3);

/** Je slot výstružník? */
export function isReamerSlot(s) {
  return !!s && s.shape === 'drill' && /vystru|výstru|ream/i.test(String(s.name || ''));
}

/** Obyčejný vrták (ne navrtávák, ne výstružník). */
export function isPlainDrillSlot(s) {
  return !!s && s.shape === 'drill' && !isSpotSlot(s) && !isReamerSlot(s);
}

/** Výstružníky v zásobníku: [{ slot, name, D, vc, f }] podle T. */
export function magazineReamers(magazine) {
  return (magazine || [])
    .filter(s => isReamerSlot(s) && parseFloat(s.radius) > 0)
    .map(s => ({ slot: s.slot, name: s.name, D: r3(2 * parseFloat(s.radius)), vc: parseFloat(s.vc) || 10, f: parseFloat(s.f) || 0.2 }))
    .sort((a, b) => a.slot - b.slot);
}
