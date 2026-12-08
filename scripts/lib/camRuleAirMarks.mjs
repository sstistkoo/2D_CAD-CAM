// Kontrola pravidel CAM — VYSVĚTLENÉ POSUVY VZDUCHEM (P5).
//
// Posuv vzduchem zůstává porušením (počítá se do baseline), jen se označí,
// proč nejde o chybu dráhy. Každá značka je jedna ověřitelná podmínka
// (uživatel 8. 12. 2026, „označ je v kontrole"; rozbor nálezů z auditu
// zbytku 30. 11. 2026):
//
//  • 'finishTaken' — DOKONČENÍ, jehož materiál vzal už předchozí pohyb:
//    proti zbytku PŘED předchozím pohybem by tento pohyb ubral aspoň
//    AIR_CUT_PER_MM na mm, teď nic. Dokončení jede po celém obrysu a nemůže
//    kus vynechat (face-cylinder `N1470`: destička širší než čelo X0–4,5,
//    přídavek čela vezme už nájezd na osu).
//  • 'leadIn' — ÚVODNÍ POHYB po rychloposuvu nejvýš tak dlouhý jako mez
//    úvodního vzduchu (Bezpečná vzdálenost + 4 mm), kterou kontrola u úvodu
//    sama povoluje, a hned za ním řez (lathe-zigzag-v-insert-size `N3620`:
//    šikmý vjezd do kapsy přes nájezdovou vůli 2,8 mm).
//  • 'exitCrest' — DOJEZD SLOUČENÝ S ODSKOKEM: poslední posuv před
//    rychloposuvem vede od osy (X stoupne aspoň o polovinu délky) a ubere
//    hřebínek (≥ 0,02 mm²) — part-23 `N2160` 0,06 mm².

import { pathToFileURL } from 'url';
import { join } from 'path';

export const AIR_MARK_LABEL = {
  finishTaken: 'dokončení — materiál vzal už předchozí pohyb',
  leadIn: 'úvod po rychloposuvu v mezích úvodního vzduchu',
  exitCrest: 'dojezd sloučený s odskokem (bere hřebínek)',
};

export async function makeAirMarker(root, airFp, airCutPerMm) {
  const { toolSweep, polyIntersect, polyArea } = await import(pathToFileURL(join(root, 'js/geom/geomCore.js')).href);
  /**
   * @param o.ra, o.rb      začátek a konec pohybu (skutečné osy, simPath)
   * @param o.prevLoopsR    zbytek před PŘEDCHOZÍM pohybem (skutečné osy)
   * @param o.finishLine    pohyb je dokončení
   * @param o.prevG0        předchozí pohyb je rychloposuv
   * @param o.nextType      typ dalšího pohybu ('G0' | 'G1' | …), null = konec
   * @param o.nextCuts      další pohyb něco ubere (předpověď podle plánu)
   * @param o.cut           úběr tohoto pohybu (mm²)
   * @param o.airLeadMin    mez úvodního vzduchu (mm)
   * @returns {string|null} klíč AIR_MARK_LABEL
   */
  return (o) => {
    const len = Math.hypot(o.rb.x - o.ra.x, o.rb.z - o.ra.z);
    if (o.finishLine && o.prevLoopsR && airFp) {
      try {
        const sw = toolSweep(airFp, [o.ra, o.rb]);
        const xs = polyIntersect(sw, o.prevLoopsR);
        if (xs && Math.abs(polyArea(xs)) >= airCutPerMm * len) return 'finishTaken';
      } catch { /* bez značky */ }
    }
    if (!o.finishLine && o.prevG0 && len <= o.airLeadMin && o.nextCuts) return 'leadIn';
    if (o.nextType === 'G0' && o.rb.x - o.ra.x >= 0.5 * len && o.cut >= 0.02) return 'exitCrest';
    return null;
  };
}
