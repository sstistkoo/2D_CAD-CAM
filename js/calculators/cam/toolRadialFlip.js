// Nástroj obrácený RADIÁLNĚ (ostřím ven od osy, tělem a tyčí k ose) —
// zápich v díře (Upich + ◎ Vnitřní, ops/grooveInner.js) a vnitřní závit
// (Závit + ◎ Vnitřní, ops/thread.js); doplnění pravidla 13 z 22. 10. 2026.
// Emise jede ve skutečných souřadnicích, takže modely nástroje ve světě (úběr materiálu, validátor, hlídání držáku) musí obrys
// destičky i držáku překlopit v X: profil +z (k držáku) = svět −x (k ose).
// Vyvrtávání to nepotřebuje — simuluje se v zrcadle drah (ops/bore.js),
// kde je tyč obyčejný vnější nůž.

/** Je aktivní zápich v díře (Upich + ◎ Vnitřní)? */
export function grooveInnerActive(prms) {
  return !!(prms && prms.partOffInner === true && prms.partOffZ != null && isFinite(parseFloat(prms.partOffZ)));
}

/** Je aktivní vnitřní závit? (závit má v emisi přednost před upichem) */
export function threadInnerActive(prms) {
  return !!(prms && prms.threadActive && prms.threadExternal === false);
}

/** Obrábí program nástrojem ve světě obráceným radiálně? */
export function radialFlip(prms) {
  if (prms && prms.threadActive) return threadInnerActive(prms);
  return grooveInnerActive(prms);
}

/** Smyčka {x,z} překlopená v X; pořadí se obrátí, ať drží orientaci. */
export function flipLoopX(loop) {
  return loop ? loop.map(p => ({ ...p, x: -p.x })).reverse() : loop;
}

/**
 * Jak daleko sahá nástroj (destička i držák, svět) od špičky ve směru
 * `dirZ` (−1 = do díry k −Z) [mm] — o tolik dál před ústí musí stát špička,
 * aby při radiálním pohybu nad čelem nic nepřečnívalo do polotovaru.
 * @param loops smyčky {x,z} nástroje ve světě (holderWorldLoop, toolFootprint)
 */
export function toolReachAlongZ(loops, dirZ) {
  let m = 0;
  for (const l of loops) for (const p of l || []) m = Math.max(m, dirZ < 0 ? -p.z : p.z);
  return m;
}

/**
 * Odjezd z polohy před ústím díry do bezpečné polohy — pravidlo 13:
 * „nikdy šikmo z/do bezpečné polohy přes stěnu díry". Leží-li bezpečné Z
 * za čelem polotovaru na straně materiálu (díra otevřená doleva, Bp Z5
 * vpravo), vedl jeden šikmý G0 celým dílem (zápich zleva
 * `X16.3 Z−102.6 → X150 Z5`, 156 mm², kontrola pravidel 9. 12. 2026) —
 * napřed radiálně na bezpečné X, pak v Z. Bezpečné Z před čelem → beze změny.
 * @param {any} prms
 * @param {number|null} zFront Z čela polotovaru u ústí (null = neznámé → beze změny)
 * @param {number} s +1 díra otevřená k +Z (zprava), −1 k −Z (zleva)
 * @returns {string[]} slova G0 (poslední = cíl bezpečné polohy)
 */
export function safeRetractWords(prms, zFront, s) {
  const back = Number.isFinite(zFront) && s * (parseFloat(prms.safeZ) - zFront) < 0;
  return back ? [`X${prms.safeX}`, `Z${prms.safeZ}`] : [`X${prms.safeX} Z${prms.safeZ}`];
}
