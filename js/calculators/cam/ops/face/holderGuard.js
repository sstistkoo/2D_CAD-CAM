// ╔═══════════════════════════════════════════╗
// ║  ČELNÍ HRUBOVÁNÍ — hlídání DRŽÁKU                ║
// ╚═══════════════════════════════════════════╝
// Vyňato z `ops/roughFace.js` (rozdělení generátoru, plán §3.A).
// Post-proces nad hotovým polem `passes` — pořadí volání v generátoru
// je závazné: destička → hloubka vrstev → doběh úseku → držák.

import { topXOnLoop } from '../../camMath.js';
import { insertBodyZ } from '../../materialRemoval.js';
import { HOLDER_CLAMP_MARGIN, holderBottomProfile, insertReachZ } from '../../toolEnvelope.js';
import { getInsert } from '../../inserts/index.js';
import { tiltedEdge } from './layerDepth.js';
import { holderFrontProfile } from './holderFront.js';

export function makeHolderGuardFace(deps) {
  const {
    prms, passes, foundErrors, faceLeft, step, zListAll, xTouchAt, planTouchAt = xTouchAt,
    offsetXAt, castingOuterOrNull, clrXFC, planLoopFC,
  } = deps;
// ── Hlídání DRŽÁKU (čelně) ────────────────────────────────────────
// Čelní průchod jede radiálně k ose a držák se veze na UŽ OBROBENÉ
// straně (zprava +Z, zleva −Z); jeho spodní hrana stoupá od špičky pod
// úhlem hřbetu (holderBottomProfile). Průchod proto smí jít jen tak
// hluboko, aby pod držákem prošlo všechno, co na té straně stojí:
//   (a) KONTURA dílu (offsetová čára — trvalá překážka),
//   (b) DNA sousedních, dřív hotových průchodů (schodiště). Clamp jen
//       proti statické kontuře si schody sám vyrábí a kolize po
//       zkrácení ROSTOU — poučení z makeHolderClamp (viz
//       docs/geometry-libs-migration.md, Fáze 3a).
// Pás, který si vyčistí sama destička (insertBodyZ), se přeskakuje —
// tam držák jede v kerfu po vlastním řezu.
//
// Důsledek je fyzikální, ne konzervativní odhad: nástroj se může
// zanořovat nejvýš pod úhlem hřbetu držáku. Kde kontura klesá strměji
// (stěna, kužel), se průchody zkrátí a materiál pod nimi zůstane —
// ta oblast se čelně zprava tímhle nožem obrobit NEDÁ (hlásí ⚠).
// Volá se DVAKRÁT (před doběhem úseků i za ním, viz níž). `report` říká, jestli
// se mají vypsat varování — jen z posledního volání, jinak by se pushla dvakrát.
// Opakování je bezpečné ze stejného důvodu jako u `enforceLayerDepth()`: clamp
// hloubku jen ZVEDÁ (`need > p.xEnd`), takže se střídavým voláním nerozhoupou.
// Počítadla jsou MIMO funkci: druhé volání už obvykle nemá co zvedat (clamp je
// idempotentní), takže s počítadly vevnitř by varování „Materiál pod mezí obrobte
// jinou strategií“ z prvního volání zmizelo úplně (změřeno: 30 zkrácených,
// 16 vynechaných průchodů uživateli přestalo hlásit ⚠).
let holderAdjusted = 0, holderDropped = 0, holderTrimmed = 0, holderFrontHit = 0;
const holderGuardFace = (report) => {
  if (!prms.respectInsertGeometry || globalThis.__DISABLE_HOLDER_CLAMP__) return;
  const hb = holderBottomProfile(prms);
  const faceArr = hb ? passes.filter(p => p.type === 'face') : [];
  if (hb && faceArr.length > 0) {
    const dirM = faceLeft ? -1 : 1;           // směr k obrobené straně
    const kerf = Math.max(insertBodyZ(prms), 0);
    const hStep = Math.max(0.2, hb.reach / 60);
    const hf = holderFrontProfile(prms);
    // Schodiště: rovné dno nechává jen průchod BEZ dojezdu (s dojezdem
    // „bez schodků" jde dno po kontuře, tu pokrývá offsetXAt) a průchod
    // vynechaný — tam stojí SYROVÝ polotovar (`raw`, vzorkuje se až
    // v dotazu: přes šířku pásu se obrys odlitku může zlomit o desítky
    // mm — reálný nález, hrana Ø129 uprostřed pásu jinak propadla).
    const stair = [];                          // { zLo, zHi, x, zp } | { zLo, zHi, raw }
    // DNO NATOČENÉ DESTIČKY NENÍ ROVNÉ. Za nosem (k obrobené straně) zůstává
    // kužel spodní hrany: o R/cos φ pod středem nosu a dál klesá o t·tan φ.
    // Rovné dno ve výšce středu viděl držák o 0,8–1,9 mm výš, než materiál
    // je, a zvedal každou DRUHOU vrstvu (+1,072/+1,591 → schody na kuželu,
    // uživatel 31. 10. 2026, part-25 Z269–241; čistý 15° řetěz validátor
    // vidí bez kolize). Jen v dosahu hrany (`insertReachZ`), dál rovné dno.
    const edgeH = tiltedEdge(prms, getInsert(prms));
    const tiltH = !!edgeH;
    const tanH = tiltH ? edgeH.tan : 0, edgeOffH = tiltH ? edgeH.off : 0;
    const reachH = tiltH ? insertReachZ(prms, faceLeft) : 0;
    const stairAt = (zq) => {
      let top = null;
      for (const s of stair) {
        if (zq < s.zLo - 1e-9 || zq > s.zHi + 1e-9) continue;
        // SYROVÝ pás se měří na OFFSETOVÉ ČÁŘE, ne na povrchu: přídavek X/Z
        // (polo.) je v zadání právě proto, že odlitek MŮŽE být až u té čáry.
        // Bez toho držák „projde“ 0,1 mm nad syrovým povrchem a přitom je
        // 1 mm v pásu — nález uživatele 20. 8. 2026 na dojezdu prvního
        // průchodu nového úseku (`N3530 G1 X18.043 Z175.932`: spodek držáku
        // X16,85 proti povrchu 16,743, ale offsetová čára je 17,74).
        // HOTOVÉ dno průchodu zůstává svým `x` — to je skutečný povrch,
        // žádný přídavek tam nepatří (táž dělba jako u `enforceLayerDepth`).
        //
        // Čte se PŘÍMO plánovací smyčka, ne „syrový povrch + Vůle X“: to
        // druhé je svislý posun, kdežto offset se posouvá KOLMO k hranici
        // (týž antivzor jako u `rapidStartXAt` výš, viz offsetStockLoop).
        // Před SVISLÝM ČELEM je rozdíl řádový: offsetová čára tam leží
        // o Vůli Z PŘED čelem v celé jeho výšce, takže svislice těsně před
        // přírubou protne plánovací obrys až na jejím vnějším průměru.
        // Změřeno na part-16: v pásu Z 175,93–195,93 sahá plánovací obrys
        // do X(r) 65,3, ale „povrch + Vůle X“ tam vydá 17,74 — držák tudy
        // projel a validátor to hlásil jako 11,9 mm².
        let x;
        if (s.raw) {
          x = planLoopFC ? topXOnLoop(planLoopFC, zq) : null;
          if (x === null) {
            const surf = castingOuterOrNull(zq);
            x = surf === null ? null : surf + clrXFC;
          }
        } else {
          // Průchod dojel na OSU (X ≤ 0): v jeho pásu nezůstalo nic — pod
          // osou materiál není (pravidlo 2: „nic nesmí sahat výš než spodek
          // držáku" — tady nic nestojí). Jako „dno v X 0" by naopak zakázal
          // každý držák, jehož hlava sahá pod úroveň špičky (čelní nože
          // PSKNR/PTFNR, ruční obrys „Hrub čelo"), a průchod u osy končil
          // o tu hloubku dřív — nález uživatele 6. 10. 2026: čelo PSKNR
          // nedojelo na osu (X 2,14 / 3,94 / 6,08…).
          x = s.x > 1e-6 ? s.x : null;
          const t = s.zp === undefined ? null : Math.abs(zq - s.zp);
          if (x !== null && tiltH && t !== null && t <= reachH) x -= edgeOffH + t * tanH;
        }
        if (x !== null && (top === null || x > top)) top = x;
      }
      return top;
    };
    // Z-pásy BEZ průchodu se do evidence schodů nedostanou jinudy: `faceArr`
    // je nezná (vypadly už v generování — mimo polotovar, nulový řez) a clamp
    // by pod nimi viděl jen konturu, tedy vzduch. Stojí tam přitom SYROVÝ
    // polotovar v plné výšce a právě do něj najel držák prvního průchodu pod
    // takovým pásem (reálný nález: 30 mm neobrobené stěny, 91 mm² kolize).
    // ŠÍŘKA PÁSU = vzdálenost k nejbližší vrstvě na obrobené straně, nejvýš
    // ap. Pás vrstvy je materiál, který bere JEN ona; při rovnoměrné mřížce
    // je to přesně ap. Doplněná vrstva před stěnou (ops/face/wallLayers.js)
    // leží blíž — pás po ap by přesáhl přes předchozí vrstvu a její schod by
    // zakázal i tu (part-20: Z −1,32 zkrácená na X 24,666 → Z −2 taky).
    const layerZs = [...new Set([...zListAll, ...faceArr.map(p => p.z)].map(z => +z.toFixed(4)))];
    const bandW = (z) => {
      let w = step;
      for (const q of layerZs) {
        const d = dirM * (q - z);
        if (d > 1e-4 && d < w) w = d;
      }
      return w;
    };
    {
      const have = new Set(faceArr.map(p => p.z.toFixed(3)));
      for (const z of zListAll) {
        if (have.has(z.toFixed(3))) continue;
        const zB = z + dirM * bandW(z);
        stair.push({ zLo: Math.min(z, zB), zHi: Math.max(z, zB), raw: true });
      }
    }
    // Nejmenší programovaná hloubka (X) na Z, při které držák projde.
    // POZOR na soustavy: `offsetXAt` je dráha STŘEDU špičky, materiál pod
    // ní leží o rádius níž (offset = kontura + R + přídavek), a držák míjí
    // MATERIÁL, ne dráhu. Bez odečtení R je clamp o celý rádius přísnější,
    // než je fyzikálně nutné, a to už se pozná na dokončování (bere pak
    // víc než přídavek). `stairAt` naopak vrací rovné dno = skutečný
    // povrch (tělo destičky ho zarovnává v úrovni programovaného bodu),
    // takže se z něj NEODEČÍTÁ.
    const tipR = Math.max(parseFloat(prms.toolRadius) || 0, 0);
    // PŘEDNÍ ČÁST DRŽÁKU (neutrální držák, ops/face/holderFront.js): před
    // hrotem stojí materiál dalších vrstev v plné výšce — syrový polotovar
    // (plánovací obrys, jako `raw` pás schodiště) a kontura dílu.
    const minTipXFront = (z) => {
      if (!hf) return -Infinity;
      let need = -Infinity;
      for (let d0 = hf.insFront; d0 <= hf.reach + 1e-9; d0 += hStep) {
        const d = Math.min(d0, hf.reach), hx = hf.bottomAt(d);
        if (hx === null) continue;
        const zq = z - dirM * d;
        let floor = planLoopFC ? topXOnLoop(planLoopFC, zq) : null;
        if (floor === null) { const s = castingOuterOrNull(zq); floor = s === null ? null : s + clrXFC; }
        const oc = offsetXAt(zq);
        if (oc !== null && (floor === null || oc - tipR > floor)) floor = oc - tipR;
        if (floor === null) continue;
        need = Math.max(need, floor - hx + HOLDER_CLAMP_MARGIN);
      }
      return need;
    };
    // `zKerf` (dojezd): pás vyčistila destička na Z PRŮCHODU, ne v bodě dojezdu.
    // Dojezd šplhá k obrobené straně a držák tam jede nad materiálem, kterým
    // destička neprojela (průchod nožů čelně 14. 12. 2026: úzký držák R3 — destička
    // širší než čepel, pás `kerf` zakryl celý držák a dojezd ho zavezl do osazení).
    // Mřížka od `kerf` zůstává (ostrá stěna v ní leží tam, kde dřív); dojezd k ní
    // přidá vzorky od kraje pásu průchodu po `kerf` — jen když čepel pás
    // nepřesahuje (původní mřížka by nezměřila nic). U širšího držáku by vzorky
    // u hrotu nad dnem mělčí vrstvy jen přidaly rezervu a utnuly dojezdy, které
    // nekolidují (part-16: +8 mm² zbytku, validátor 0 kolizí i předtím).
    const narrowBlade = hb.reach < kerf + hStep;
    const holderDs = (z, zKerf) => {
      const ds = [];
      if (zKerf !== null && narrowBlade) {
        const d0 = Math.max(0, kerf - dirM * (z - zKerf));
        for (let d = d0; d < Math.min(kerf, hb.reach + 1e-9); d += hStep) ds.push(Math.min(d, hb.reach));
      }
      // Math.min: vzorek na konci čepele po součtu kroků o bit za `reach` → bottomAt null
      // a vypadl jen v některé poloze dílu (posun −379, čelně u5 R3: dojezd Z 91,30 × 91,35).
      for (let d = kerf; d <= hb.reach + 1e-9; d += hStep) ds.push(Math.min(d, hb.reach));
      return ds;
    };
    const minTipX = (z, zKerf = null) => {
      let need = -Infinity;
      for (const d of holderDs(z, zKerf)) {
        const hx = hb.bottomAt(d);
        if (hx === null) continue;
        const zq = z + dirM * d;
        const oc = offsetXAt(zq);
        let floor = oc === null ? null : oc - tipR;
        const st = stairAt(zq);
        if (st !== null && (floor === null || st > floor)) floor = st;
        if (floor === null) continue;
        const cand = floor - hx + HOLDER_CLAMP_MARGIN;
        if (cand > need) need = cand;
      }
      return Math.max(need, minTipXFront(z));
    };
    // Odskok po řezu jede o `rDist` v X a `rDistZ` v Z K OBROBENÉ STRANĚ —
    // tam se okno držáku posune o rDistZ dál, takže konec průchodu musí
    // projít i v té poloze (o rDist výš). Bez toho průchod dosedne na mez
    // a teprve odskok zaveze držák do stěny (reálný nález: 50 mm² na
    // odskoku, když samotný řez byl čistý).
    const rDist = Math.max(parseFloat(prms.retractDistance) || 0, 0);
    const rAngDeg = Math.max(5, Math.min(90, parseFloat(prms.retractAngle) || 45));
    const rDistZ = rAngDeg >= 89.95 ? 0 : rDist / Math.tan(rAngDeg * Math.PI / 180);
    const minTipXFull = (z) => rDistZ > 1e-9
      ? Math.max(minTipX(z), minTipX(z + dirM * rDistZ) - rDist)
      : minTipX(z);
    // Dojezd „bez schodků" šplhá po kontuře k obrobené straně — přesně
    // tam, kde se veze držák. Ořízne se v prvním bodě, kde by narazil.
    const trimLeadOut = (p) => {
      if (!p.contourLeadOut) return false;
      const keep = [];
      let clipped = false;
      for (const s of p.contourLeadOut) {
        if (s.x2 + 1e-9 >= minTipX(s.z2, p.z)) { keep.push(s); continue; }
        // Úsek mez držáku PROTÍNÁ. Zahodit ho celý znamená zastavit dojezd
        // už na začátku úseku, i když po něm ještě kus volně projede —
        // na strmém čele (jeden úsek přes 23 mm v X) tím zůstal schodek,
        // ačkoli držák brání až dole (nález uživatele 19. 8. 2026: dojezd
        // končil na X39,48, mez držáku je přitom až na X21,60).
        // Úsek se proto USEKNE v místě, kde mez protne.
        // OBLOUK TAKÉ (18. 12. 2026, průchod nožů čelně, úsek 8 zleva RD):
        // zkrácený oblouk má týž střed i poloměr, mění se jen konec. Dřív se
        // zahodil celý — dojezd vrstvy po zaoblení R16 dolů ke stěně skončil
        // hned na xEnd a pod ním zůstal klín 0,16 mm, kam držák pustí.
        // Počet vzorků −1e-9: délka přesně na násobku kroku (dojezd 2,4 mm
        // = rozteč vrstev) vyšla podle posledního bitu 48 nebo 49 vzorků a konec
        // ořezu 0,350 / 0,392 mm podle polohy dílu (test posunu, čelně u5 a u2
        // nR5, 19. 12. 2026).
        if (s.type === 'line') {
          let tOk = 0;
          const N = Math.max(20, Math.ceil(Math.hypot(s.x2 - s.x1, s.z2 - s.z1) / 0.05 - 1e-9));
          for (let k = 1; k <= N; k++) {
            const t = k / N;
            const x = s.x1 + (s.x2 - s.x1) * t, z = s.z1 + (s.z2 - s.z1) * t;
            if (x + 1e-9 < minTipX(z, p.z)) break;
            tOk = t;
          }
          if (tOk > 1e-6) { keep.push({ ...s, x2: s.x1 + (s.x2 - s.x1) * tOk, z2: s.z1 + (s.z2 - s.z1) * tOk }); clipped = true; }
        } else if (s.type === 'arc' && Number.isFinite(s.cx) && Number.isFinite(s.cz) && s.r > 0) {
          const a1 = Math.atan2(s.x1 - s.cx, s.z1 - s.cz);
          let a2 = Math.atan2(s.x2 - s.cx, s.z2 - s.cz);
          if (s.dir === 'G2') { while (a2 > a1) a2 -= 2 * Math.PI; } else { while (a2 < a1) a2 += 2 * Math.PI; }
          const N = Math.max(20, Math.ceil(Math.abs(a2 - a1) * s.r / 0.05 - 1e-9));
          let aOk = null;
          for (let k = 1; k <= N; k++) {
            const a = a1 + (a2 - a1) * k / N;
            if (s.cx + s.r * Math.sin(a) + 1e-9 < minTipX(s.cz + s.r * Math.cos(a), p.z)) break;
            aOk = a;
          }
          if (aOk !== null && Math.abs(aOk - a1) * s.r > 0.05) {
            keep.push({ ...s, x2: s.cx + s.r * Math.sin(aOk), z2: s.cz + s.r * Math.cos(aOk), endAngle: Math.atan2(Math.sin(aOk), Math.cos(aOk)) });
            clipped = true;
          }
        }
        break;
      }
      // POZOR: porovnávat jen POČTY nestačí. Když se ořízne poslední úsek a
      // žádný nevypadne, je počet stejný jako předtím — a ořez by se tiše
      // zahodil. Proto vlastní příznak.
      if (!clipped && keep.length === p.contourLeadOut.length) return false;
      // Sjezd po stěně (ops/face/wallLayers.js) jede do pásu, kterým žádná vrstva
      // neprojela — utnutý by nechal destičku v materiálu a výjezd v X by jím
      // projel (průchod nožů čelně 14. 12. 2026, úzký držák R3: rychloposuv 5 mm²).
      if (p.wallDescent) { delete p.contourLeadOut; delete p.wallDescent; return true; }
      // Totéž platí pro běžný dojezd, který po stěně V HLOUBCE vrstvy (konec
      // pahýlu na xEnd) jede do pásu bez vrstvy — fakticky sjezd po stěně
      // (průchod nožů čelně, úsek 6 R3: Z 144 → 142,5, výjezd rychloposuvem 4 mm²
      // polotovarem). Pás je projetý, leží-li v něm jiná vrstva. Dojezd, který
      // šplhá výš (u5 R3 ap 6: X 25,0 → 28,5), zůstává — bez něj vrstva skončí
      // uprostřed materiálu.
      const zLo = p.contourLeadOut[p.contourLeadOut.length - 1].z2;
      const a0 = Math.min(p.z, zLo) - 0.05, a1 = Math.max(p.z, zLo) + 0.05;
      const atDepth = keep.length > 0 && keep[keep.length - 1].x2 <= p.xEnd + 0.05;
      if (atDepth && Math.abs(zLo - p.z) > 0.05 && !faceArr.some(q => q !== p && q.z > a0 && q.z < a1)) { delete p.contourLeadOut; return true; }
      if (keep.length > 0) p.contourLeadOut = keep; else delete p.contourLeadOut;
      return true;
    };
    const drop = new Set();
    for (const p of faceArr) {
      const need = minTipXFull(p.z);
      if (need > p.xEnd + 0.01) {
        // Zvednutí NAD mez dotyku nosu je stejné vynechání jako zvednutí nad
        // nájezdovou X — průchod by jen projel vzduchem nad polotovarem
        // (a dojel by tam, kde držák stejně nemá místo). Bez téhle větve
        // zůstal v programu „řez", který nic neodebral, ale kolidoval.
        // `need >= xTouchAt` = na TOMHLE Z už nos na materiál nedosáhne. U DOBĚHU
        // to ale neznamená řez vzduchem: plátek je široký a řeže svou VZDÁLENOU
        // stranou nad materiálem, který stojí dál — právě proto doběh existuje.
        // Lokální mez dotyku by ho zahodila.
        // Vzduch = nad OFFSETOVOU čárou (odlitek může být až u ní).
        if (need >= p.xStart - 0.05 || (need >= planTouchAt(p.z) - 0.01 && !p.runOut)) {
          drop.add(p);
          holderDropped++;
        } else {
          if (minTipXFront(p.z) >= need - 1e-6) holderFrontHit++;
          p.xEnd = need;
          p.holderClamped = true;
          holderAdjusted++;
          // Dojezd byl spočítaný pro hlubší (původní) dno — po zvednutí
          // by sledoval konturu POD mezí držáku.
          if (p.contourLeadOut) delete p.contourLeadOut;
        }
      } else if (trimLeadOut(p)) {
        holderTrimmed++;
      }
      // Evidence schodu pro další (hlubší, více vlevo) průchody.
      const zA = p.z, zB = p.z + dirM * bandW(p.z);
      const entry = { zLo: Math.min(zA, zB), zHi: Math.max(zA, zB) };
      // Doběh nad povrchem nechává na svém Z syrový povrch (viz výš) — do
      // schodiště držáku patří jako `raw`. Doběh na hraně materiálu ale řeže,
      // ten platí svým dnem; jinak držák nad ním vidí syrový kus a zahodí
      // následující průchod po offsetové čáře.
      const roAir = p.runOut && p.xEnd >= xTouchAt(p.z) - 0.01;
      if (drop.has(p) || roAir) stair.push({ ...entry, raw: true });
      // Dno nad povrchem polotovaru není schod: průchod, který skončil
      // středem nosu NAD plánovacím obrysem (zkrácený zanořením, ops/face/
      // plungeDescent.js), pod sebou materiál výš než ten obrys nenechal.
      // Bez toho držák viděl falešnou stěnu a celý krček za ní držel výš
      // (part-18 13. 10. 2026: +155 mm² zbytku).
      else if (!p.contourLeadOut) {
        const top = planLoopFC ? topXOnLoop(planLoopFC, p.z) : null;
        stair.push({ ...entry, zp: p.z, x: top !== null ? Math.min(p.xEnd, top) : p.xEnd });
      }
    }
    if (drop.size > 0) {
      for (let i = passes.length - 1; i >= 0; i--) if (drop.has(passes[i])) passes.splice(i, 1);
    }
    if (!report) return;
    if (holderAdjusted + holderDropped > 0) {
      foundErrors.push({ type: 'warning', msg: `Hlídání držáku (čelně): ${holderAdjusted} průchodů zkráceno`
        + (holderDropped > 0 ? `, ${holderDropped} vynecháno` : '')
        + ` — hlouběji by držák (šířka ${hb.reach.toFixed(0)} mm) narazil do materiálu`
        + (holderFrontHit > 0 ? ` (${holderFrontHit}× částí PŘED hrotem do materiálu dalších vrstev — neutrální držák)` : ' na obrobené straně')
        + `. Materiál pod mezí obrobte jinou strategií (podélně / zleva) nebo štíhlejším nožem.` });
    } else if (holderTrimmed > 0) {
      foundErrors.push({ type: 'warning', msg: `Hlídání držáku (čelně): ${holderTrimmed} dojezdů zkráceno, aby držák nenarazil do stoupající kontury.` });
    }
  }
};
// POŘADÍ: hlídání držáku MUSÍ běžet UŽ PŘED doběhem. Doběh se rozhoduje podle
// toho, jestli na dalším Z ještě průchod JE („úsek pokračuje sám“) — a právě ty
// průchody držák zahazuje. Když běžel doběh první, viděl konce úseků o vrstvu
// (i o několik) dál, než kam se reálně dojede, a na ty skutečné konce se pak už
// nikdo nevrátil (nález uživatele 19. 8. 2026 s upichovákem: tři nedojeté konce —
// čelo příruby, konec úseku, levý konec). U natočené destičky to vycházelo
// náhodou: `enforceLayerDepth()` (polygon-only) ty průchody zahodilo dřív, takže
// doběh viděl správný konec úseku; u upichováku hloubka vrstev neběží vůbec.
// Druhé volání není kosmetika: průchod přidaný ZA držákem bez jeho kontroly jsou
// změřené 3 kolize (rapid@X66,2 Z195,0; holder@X62,0 Z195,0; rapid@X64,0
// Z197,0), takže přidané průchody musí jít držákem zkontrolovat ještě jednou.
holderGuardFace(false);
  return holderGuardFace;
}
