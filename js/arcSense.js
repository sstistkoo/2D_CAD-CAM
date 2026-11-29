// ╔══════════════════════════════════════════════════════════════╗
// ║  SKICA – Smysl oblouku: výkres ↔ G2/G3 v textu programu        ║
// ╚══════════════════════════════════════════════════════════════╝
// Norma (ISO 6983 / DIN 66025): G2 = po směru hodin při pohledu z +Y. V rovině
// stroje (Z vodorovně, X svisle — jako výkres soustruhu) je tedy G3 = proti
// směru hodin. Výkres KARUSELU má osy prohozené (X vodorovně, Z svisle), což je
// vůči té rovině zrcadlo → oblouk, který ve výkresu karuselu jde proti směru
// hodin, je G2 (uživatel 29. 11. 2026: „jak je to standardní u CNC karuselu";
// dřív CAD panel psal na karuselu G3 = proti směru hodin na obrazovce, opačně
// než CAM). Zrcadlení jedné osy (⇅ spodní obrábění / ⇄ otočená Z) smysl obrací
// taky — viz memory flip-axis-gcode. Obě obrácení se skládají (XOR).
//
// Platí pro VŠECHNY zapisovače i čtečky G-kódu v CAD (panel CNC, editory,
// číselné zadání, trasování), ne pro CAM (ten má vlastní kanonickou rovinu).

import { state } from './state.js';

/**
 * true = G3 v textu znamená ve výkresu oblouk PO směru hodin (ccw === false).
 * @param {{flipX?: boolean, flipZ?: boolean, machineType?: string}} [st]
 */
export function cadArcSwap(st = state) {
  return (!!st.flipX !== !!st.flipZ) !== (st.machineType === 'karusel');
}

/**
 * G-kód oblouku z jeho smyslu ve výkresu.
 * @param {boolean} ccwWorld  ve výkresu proti směru hodin
 * @param {boolean} [twoDigit]  'G02'/'G03' místo 'G2'/'G3'
 */
export function cadArcCode(ccwWorld, twoDigit = false) {
  const g3 = ccwWorld !== cadArcSwap();
  return twoDigit ? (g3 ? 'G03' : 'G02') : (g3 ? 'G3' : 'G2');
}
