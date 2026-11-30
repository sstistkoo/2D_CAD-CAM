// ── ISO 5608 / ISO 5610 – GEOMETRIE DRŽÁKU ─────────────────────
// Orientační referenční hodnoty konzistentní napříč hlavními výrobci nářadí
// (Sandvik, Seco, Kennametal apod.), NIKOLI certifikovaná katalogová čísla
// konkrétního výrobce. Přesná geometrie (κr, h, b, l1) se u jednotlivých
// výrobců/velikostí může mírně lišit – v UI vždy zobrazovat upozornění
// "Orientační dle ISO 5608, ověřte v katalogu nástroje".

// Styl držáku (pozice 3 kódu dle ISO 5608) → úhel nastavení hlavního ostří κr.
// Přímé těleso = ostří v ose držáku, přesazená hlava = destička mimo osu.
// Opraveno 30. 11. 2026 podle tabulky ISO 5608: M 50°, P 117,5°, Q 107,5°,
// T 60° (dřív 45/90/45/90°), G je soustružnický 90° (ne upichovací); doplněny H, N, Y.
export const HOLDER_STYLES = [
  { code: 'A', kappa: 90,    desc: 'Podélné, přímé těleso' },
  { code: 'B', kappa: 75,    desc: 'Podélné, přímé těleso' },
  { code: 'C', kappa: 90,    desc: 'Čelní, přímé těleso' },
  { code: 'D', kappa: 45,    desc: 'Přímé těleso, neutrální (kulaté destičky)' },
  { code: 'E', kappa: 60,    desc: 'Přímé těleso' },
  { code: 'F', kappa: 90,    desc: 'Čelní, přesazená hlava' },
  { code: 'G', kappa: 90,    desc: 'Podélné, přesazená hlava' },
  { code: 'H', kappa: 107.5, desc: 'Kopírovací, přesazená hlava' },
  { code: 'J', kappa: 93,    desc: 'Kopírovací, přesazená hlava' },
  { code: 'K', kappa: 75,    desc: 'Čelní, přesazená hlava' },
  { code: 'L', kappa: 95,    desc: 'Podélné i čelní, přesazená hlava' },
  { code: 'M', kappa: 50,    desc: 'Přímé těleso' },
  { code: 'N', kappa: 63,    desc: 'Přímé těleso' },
  { code: 'P', kappa: 117.5, desc: 'Kopírovací, přesazená hlava' },
  { code: 'Q', kappa: 107.5, desc: 'Čelní kopírovací, přesazená hlava' },
  { code: 'R', kappa: 75,    desc: 'Podélné, přesazená hlava' },
  { code: 'S', kappa: 45,    desc: 'Podélné i čelní, sražení, přesazená hlava' },
  { code: 'T', kappa: 60,    desc: 'Přesazená hlava' },
  { code: 'U', kappa: 93,    desc: 'Čelní kopírovací, přesazená hlava' },
  { code: 'V', kappa: 72.5,  desc: 'Kopírovací, přímé těleso (neutrální)' },
  { code: 'W', kappa: 60,    desc: 'Čelní, přesazená hlava' },
  { code: 'Y', kappa: 85,    desc: 'Čelní, přesazená hlava' },
];

// Typická řada funkční délky l1 [mm] podle výšky tělesa h [mm].
export const HOLDER_LENGTH_BY_HEIGHT = [
  { h: 16, l1: 100 },
  { h: 20, l1: 125 },
  { h: 25, l1: 150 },
  { h: 32, l1: 170 },
  { h: 40, l1: 200 },
];

export function holderStyleByCode(code) {
  return HOLDER_STYLES.find(function (s) { return s.code === code; }) || null;
}

export function suggestL1(h) {
  if (!h || !isFinite(h)) return null;
  var rows = HOLDER_LENGTH_BY_HEIGHT;
  var best = rows[0];
  var bestDiff = Math.abs(rows[0].h - h);
  for (var i = 1; i < rows.length; i++) {
    var diff = Math.abs(rows[i].h - h);
    if (diff < bestDiff) { best = rows[i]; bestDiff = diff; }
  }
  return best.l1;
}
