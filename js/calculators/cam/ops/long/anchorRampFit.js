// ── DRŽÁK NA RAMPĚ Z ČERSTVÉ KOTVY U HRANICE ÚSEKU (12. 12. 2026) ─────────
// Vjezd na hranici rozsahu (`entryCapped`) staví rampu z kotvy na povrchu
// (`boundaryClearZ` / `holderEntryReachZ` v openPass.js). Ostatní větve vjezdu
// (posunutý vjezd, `candS` / `candC`, svislý sjezd ze vzduchu) hlídají držák
// přísně (`RAMP_FIT_TOL`), tahle ne — a držák neutrálního plátku (PDNNN, tělo
// ±12,5 mm kolem špičky) vjel zadní částí do čela polotovaru ZA hranicí úseku.
// Nález z průchodu nožů 12. 12. 2026 (odlitek, úsek 2, nůž DN): kotva na
// Z 189,278 pod čelem Z 196,2 (X 16,8…43,6), kolize držáku 28 mm² a po posunu
// rampy z klínu (roughEmit `shiftRampOffWedge`) ještě 15 mm² na Z 187,78.
//
// Zřetězená kotva (začátek mělčí vrstvy) se tu nehlídá: zkouška 12. 12. 2026
// zahodila vrstvy na 8 dílech sady (part-1, part-12, range-chain-steep-face…),
// kde simulace kolizi nehlásí — model držáku podél řetězu je přísnější.
//
// Nevejde-li se rampa z kotvy, kotva se posune po směru řezu (−Z, levá strana
// se počítá v zrcadle) po povrchu (offsetové čáře) tam, kde držák projde.
// Nenajde-li se, vrstva se vynechá (pravidlo 2 má přednost před úběrem,
// vynechání hlásí pravidlo 10).

/** Tolerance držáku na rampě vjezdu (mm²) — „do polotovaru ani o kousek". */
export const RAMP_FIT_TOL = 0.05;

/**
 * Rampa z ČERSTVÉ kotvy řetězu (`rampSt.anchor.first`), kterou projde držák.
 * @returns {{ x0:number, z0:number, zStart:number, shifted:boolean } | null}
 *   null = nikde v dosahu se nevejde (vrstvu vynechat)
 */
export function fitFreshAnchorRamp({
  anchor, currentX, zEnd, step, effPlungeTanL, offsetStockTopXAtZ,
  anchorLiftX = 0, noseLiftX = 0, holderFitAreaAlong, residEntryArea, entryTol,
}) {
  const fits = (x0, z0) => {
    const zS = z0 - (x0 - currentX) / effPlungeTanL;
    if (!(zS > zEnd + 0.05)) return null;
    const c = { x: currentX, zStart: zS, zEnd, ramp: { x0, z0 } };
    if (holderFitAreaAlong(c) > RAMP_FIT_TOL) return null;
    if (residEntryArea(c, [], entryTol) > entryTol) return null;
    return zS;
  };
  // Rampa, která se do vrstvy nevejde ani geometricky, se tu neřeší —
  // vynechání „rampa se nedostane" hlásí dál původní větev v openPass.js.
  const zRaw = anchor.z - (anchor.x - currentX) / effPlungeTanL;
  if (!(zRaw > zEnd + 0.05)) return { x0: anchor.x, z0: anchor.z, zStart: zRaw, shifted: false };
  const zS0 = fits(anchor.x, anchor.z);
  if (zS0 !== null) return { x0: anchor.x, z0: anchor.z, zStart: zS0, shifted: false };
  for (let d = 0.5; d < 40; d += 0.5) {
    const z0 = anchor.z - d;
    if (z0 <= zEnd + 0.05) break;
    const top = offsetStockTopXAtZ(z0);
    if (top === null) continue;
    // Rampa z povrchu smí vzít nejvýš jednu vrstvu (pravidlo 3).
    if (top + noseLiftX - currentX > step + 0.05) break;
    const x0 = top + anchorLiftX;
    if (!(x0 > currentX + 0.05)) continue;
    const zS = fits(x0, z0);
    if (zS !== null) return { x0, z0, zStart: zS, shifted: true };
  }
  return null;
}
