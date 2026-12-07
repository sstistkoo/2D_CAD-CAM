// ╔════════════════════════════════════════════════════════╗
// ║  CAM – rozcestník hrubovacích strategií                         ║
// ╚════════════════════════════════════════════════════════╝
//
// Každá OPERACE má svůj soubor v `ops/`, každý PLÁTEK svá pravidla
// v `inserts/`. Tady zbyl už jen registr: která volba v panelu spouští co.
//
// PŘIDÁNÍ STRATEGIE:
//   1. nový soubor v `ops/` s funkcí genXxxPasses(ctx), která naplní ctx.passes,
//   2. záznam do ROUGHING_STRATEGIES níž (klíč + genPasses + label),
//   3. zavádí-li nový pass.type, obsloužit ho ve třech dispatch místech
//      v camSimulator.js (ořez Z-limitů, emise G-kódu, vykreslení).
import { genFacePasses } from './ops/roughFace.js';
import { genLongPasses } from './ops/roughLong.js';
import { genZigzagPasses } from './ops/zigzagRough.js';
import { genCopyPasses } from './ops/copyRough.js';

export { genFacePasses, genLongPasses };
// genPasses(ctx) naplní ctx.passes; label se použije v hlavičce G-kódu.
// Cílově sem přibudou zápichy ('grooving').
//
// „PODELNE ZLEVA" (druhá strana) NENÍ vlastní algoritmus: je to přesné
// zrcadlo podélného hrubování, takže se celý CAM svět překlopí v ose Z
// (calculatePipeline.js + zMirror.js) a použije se TÝŽ genLongPasses —
// v zrcadle jede standardně zprava doleva. Zleva tak platí beze zbytku
// všechno, co umí pravá strana: kapsy, zanořovací rampy, dojezdy „bez
// schodků", hlídání geometrie destičky i obálka držáku.
//
// JEDEN GENERÁTOR (24. 9. 2026): pokusný „nový generátor" (ops/simpleLong.js,
// jen kulatá) byl na dílech uživatele horší a byl odstraněn; podélné
// hrubování má jedinou cestu — genLongPasses s booleovskými intervaly.
export const ROUGHING_STRATEGIES = {
  longitudinal: { genPasses: genLongPasses, label: 'PODELNE' },
  // guideEndBeyondChain — offset mezní čáry zanoření smí vést až na konec čáry
  // i za koncem řetězu (S25, guideOffsetJoin.js). Jen čelně: vrstvy za koncem
  // polotovaru tam hlídá dotyk nosu, podélný řetěz ramp by jel vzduchem.
  face: { genPasses: genFacePasses, label: 'CELNI', guideEndBeyondChain: true },
  backside: { genPasses: genLongPasses, label: 'PODELNE ZLEVA' },
  // Cik cak (1. 11. 2026): podélně + vrstva za hrbolem ze vzduchu ke stěně, jen kulatá v úzkém
  // držáku (ops/zigzagRough.js). Zleva = týž algoritmus v zrcadle.
  zigzag: { genPasses: genZigzagPasses, label: 'PODELNE CIK CAK' },
  // Kopírovací (7. 12. 2026, pravidlo 23): průchody souběžně s konturou po k × ap,
  // pro odlitky (ops/copyRough.js). Zleva = týž algoritmus v zrcadle.
  copy: { genPasses: genCopyPasses, label: 'KOPIROVACI' },
};
