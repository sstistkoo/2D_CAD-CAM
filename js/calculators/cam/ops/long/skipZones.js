// ╔══════════════════════════════════════════════════════════════╗
// ║  CAM – KDE podélné hrubování něco vynechalo (zóny k varováním) ║
// ╚══════════════════════════════════════════════════════════════╝
//
// Varování „úseků polotovaru zůstalo NEOBROBENO — držák se k nim nedostane“,
// „vrstvy vynechány — do kapsy nevede ani rampa“ apod. dřív nesla jen počet.
// Kontrola pravidel (scripts/cam_rules_check.mjs) tak zbytek na dně, který
// generátor vědomě nechal, nedokázala odlišit od chybějící vrstvy (audit CAM
// 28. 11. 2026: 127 nevysvětlených hlášení, téměř všechna se stínem držáku).
// Varování teď nese i `zones: [{ zLo, zHi, x }]` — rozsah Z (a hloubku X), kde
// se vynechalo. Text se nemění.
//
// Souřadnice jsou ty, ve kterých běží výpočet: zleva zrcadlené (z → −z,
// zpátky je překlopí `unmirrorErrorZones` v calculatePipeline.js), u karuselu
// po X prohozené (jako celý výpočet).

/**
 * Zóny zahozené obálkou držáku, kam nakonec NIC nezajelo. Pokrytí se bere
 * z vydaných průchodů VČETNĚ sledování obrysu (leadIn/leadOut) — právě tím se
 * většina zahozených intervalů dobere (dojezd „bez schodků“ projede celé údolí
 * za bossem), takže bez téhle kontroly by hlášení křičelo skoro vždy. Zóna se
 * pokládá za neobrobenou, když je bez pokrytí většina její délky (vzorkuje se
 * v pětinách) — okrajové překryvy dojezdů nic nezachrání.
 * @param {Array<object>} passes
 * @param {Array<{zLo:number,zHi:number,x:number,onlyIssued?:boolean}>} dropped  holderDroppedZones
 *   (`onlyIssued` — jen když na hloubce `x` vznikl průchod, viz `noteEntryShiftStrip`)
 * @returns {{ cnt: number, worst: number, zones: Array<{zLo:number,zHi:number,x:number}> }}
 */
export function uncoveredHolderZones(passes, dropped) {
  const spans = [];
  for (const p of passes) {
    if (p.type !== 'long') continue;
    let lo = Math.min(p.zStart, p.zEnd), hi = Math.max(p.zStart, p.zEnd);
    for (const key of ['contourLeadIn', 'contourLeadOut']) {
      for (const s of p[key] || []) { lo = Math.min(lo, s.z1, s.z2); hi = Math.max(hi, s.z1, s.z2); }
    }
    spans.push({ lo, hi });
  }
  const uncovered = (z) => !spans.some(s => z >= s.lo - 0.2 && z <= s.hi + 0.2);
  let worst = 0, cnt = 0;
  const zones = [];
  const issuedAt = (x) => passes.some(p => p && p.type === 'long' && Number.isFinite(p.x) && Math.abs(p.x - x) < 1e-3);
  for (const zn of dropped) {
    const len = Math.abs(zn.zHi - zn.zLo);
    if (len < 1) continue;
    if (zn.onlyIssued && !issuedAt(zn.x)) continue;
    let miss = 0;
    for (let i = 1; i <= 5; i++) if (uncovered(zn.zLo + (zn.zHi - zn.zLo) * i / 6)) miss++;
    if (miss >= 3) {
      cnt++; if (len > worst) worst = len;
      zones.push(zoneOf(zn.zLo, zn.zHi, zn.x));
    }
  }
  return { cnt, worst, zones };
}

/**
 * Pás před posunutou kotvou zanoření (audit CAM 28. 11. 2026). Když se vjezd
 * na hloubce `x` posune od hranice úseku `zFrom` na kotvu `zCap`, kam se
 * vejde držák (`holderEntryCapZ` v roughLong.js), polygon pás mezi nimi
 * zahodí (kulatá ho přidá jako samostatné intervaly `before`; volá se, když
 * žádné nevzniknou — i u kulaté). Zóny jsou v souřadnicích výpočtu (zleva
 * zrcadlené, překlopí je `unmirrorErrorZones`). Dřív bez zóny — údolí
 * Z145–195 (polygon-section2-ramp-chain, part-15, range-*): vrstvy X16,73…
 * 9,23 začínají až na Z175 / na konci řetězu ramp a pás k bossu Z195 zůstal
 * stát bez varování. Do `dropped` přidá jen část, kde nad `x` stojí polotovar
 * (≥ 1 mm); `uncoveredHolderZones` z ní varování udělá, jen když tam nic nezajelo.
 * @param {Array<{zLo:number,zHi:number,x:number}>} dropped  holderDroppedZones
 * @param {(z:number) => number|null} stockTopTab
 * @param {number} dz      krok tabulky (DZ_CAP)
 * @param {number} zCap    nová kotva vjezdu
 * @param {number} zFrom   původní vjezd (hranice úseku)
 * @param {number} x       hloubka vrstvy
 */
export function capStripZone(dropped, stockTopTab, dz, zCap, zFrom, x) {
  let zA = null, zB = null;
  for (let z = Math.min(zCap, zFrom); z <= Math.max(zCap, zFrom) + 1e-9; z += dz) {
    const t = stockTopTab(z);
    if (t !== null && t > x + 0.05) { if (zA === null) zA = z; zB = z; }
  }
  if (zA !== null && zB - zA >= 1) dropped.push({ zHi: zB, zLo: zA, x });
}

/**
 * Vjezd otevřeného intervalu posunutý obálkou držáku (`applyHolderClamp`
 * v intervalScan.js, `entryShifted`). Pás od původního vjezdu k novému
 * zůstane stát — pravidlo 2 „zbytek se nahlásí“, pravidlo 11 „klín u hranice
 * se nahlásí“. Dřív se zapsal jen zbylý interval a hloubka se obrobila, takže
 * varování nevzniklo (odlitek uživatele, úsek 6 zleva, PDJNR: šest hloubek
 * X 11,45…31,45 začínalo až v Z 149,5…165 místo na hranici Z 140, zbytek až
 * 13 mm bez hlášení). Sken běží pro tutéž hloubku víckrát — zóna se zapíše
 * jednou. Hlásí se přes `uncoveredHolderZones`, jen co nakonec nic nepokrylo,
 * a jen na hloubce, kde nějaký průchod vznikl (`onlyIssued`): sken s `mainScan`
 * volá i bisekce uzavíracího kroku řetězu pro mezihloubky, které se nevydají.
 * @param {Array<{zLo:number,zHi:number,x:number}>} dropped  holderDroppedZones
 * @param {(z:number) => number|null} stockTopTab
 * @param {number} dz
 * @param {number} zTo    nový vjezd
 * @param {number} zFrom  původní vjezd
 * @param {number} x      hloubka vrstvy
 */
export function noteEntryShiftStrip(dropped, stockTopTab, dz, zTo, zFrom, x) {
  const tmp = [];
  capStripZone(tmp, stockTopTab, dz, zTo, zFrom, x);
  for (const z of tmp) {
    if (!dropped.some(d => Math.abs(d.x - z.x) < 1e-6 && Math.abs(d.zLo - z.zLo) < 1e-6 && Math.abs(d.zHi - z.zHi) < 1e-6)) dropped.push({ ...z, onlyIssued: true });
  }
}

/** Zóna s uspořádaným rozsahem Z (na 0,001 mm). */
export function zoneOf(z1, z2, x) {
  const r = (v) => Math.round(v * 1000) / 1000;
  return { zLo: r(Math.min(z1, z2)), zHi: r(Math.max(z1, z2)), x: Number.isFinite(x) ? r(x) : null };
}

/**
 * Zleva: výpočet běží v zrcadle (z → −z) — zóny varování překlopit zpátky.
 * @param {Array<object|string>} errors
 * @returns {Array<object|string>}
 */
export function unmirrorErrorZones(errors) {
  return errors.map(e => (e && typeof e === 'object' && Array.isArray(e.zones))
    ? { ...e, zones: e.zones.map(z => ({ ...z, zLo: -z.zHi, zHi: -z.zLo })) } : e);
}

/**
 * Hloubky, kde obálka držáku něco zastavila (`holderBlockedDepths`). Chová se
 * jako dosavadní Set klíčů `depthKey` (počítání ztracených hloubek se nemění);
 * druhý argument `add(key, iv)` — interval vrstvy {zStart, zEnd} — si navíc
 * zapamatuje, KDE to bylo, pro zóny varování.
 */
export class BlockedDepths extends Set {
  constructor() { super(); this.where = new Map(); this.clamped = new Map(); this.loAnchor = new Map(); }
  add(key, iv) {
    super.add(key);
    if (this.where && iv && Number.isFinite(iv.zStart) && Number.isFinite(iv.zEnd)) {
      if (!this.where.has(key)) this.where.set(key, []);
      this.where.get(key).push(zoneOf(iv.zStart, iv.zEnd, key / 1000));
    }
    return this;
  }
  /** Zóny daných klíčů (ztracené hloubky). */
  zonesOf(keys) { return keys.flatMap(k => this.where.get(k) || []); }
  /**
   * Konec vrstvy na hloubce `x` zkrácený obálkou držáku z `zOld` na `zNew`
   * (pravidlo 2 „dráha skončí dřív a zbytek se nahlásí"). Hloubka se skenuje
   * víckrát — platí poslední zápis (klíč = hloubka a původní konec).
   */
  noteClamp(x, zOld, zNew) {
    if (!(Math.abs(zNew - zOld) >= 0.5)) return;
    const key = `${Math.round(x * 1000)}|${Math.round(zOld * 100)}`;
    this.clamped.set(key, zoneOf(zOld, zNew, x));
    // Hloubku skenuje i bisekce uzavíracího kroku (X15,659 … 15,225 na
    // long-pclnr-valley) — hlásí se jen zkrácení vydané vrstvy.
    this.loAnchor.set(key, { x, z: zNew, dx: 0.0005 });
  }
  /**
   * Dojezd po stěně (`contourLeadOut`) zkrácený obálkou držáku od úseku `i`
   * (holderTrim.js). Bez dojezdu zůstane na stěně schod mezi touto a mělčí
   * vrstvou (pravidlo 3 „na schodu nic víc než přídavek"; pravidlo 2 —
   * nahlásit). Zóna = STĚNA v zahozené části trasy: od místa, kde trasa
   * naposledy opustí hloubku vrstvy (jízda po dně schod nedělá), dokud
   * nevystoupá o `step` (výš už je mělčí vrstva). part-13-zleva-flange:
   * zakřivená stěna kapsy Z177,5–182, dojezd vrstvy X65,92 ořezán celý.
   */
  noteLeadOutTrim(lo, i, step) {
    if (!lo || !lo[i] || !Number.isFinite(step)) return;
    const x0 = lo[0].x1;
    let z0 = lo[i].z1, z1 = null;
    for (let j = i; j < lo.length; j++) {
      const s = lo[j];
      if (s.x1 <= x0 + 0.2) z0 = s.z1;
      if (s.x2 <= x0 + 0.2) z0 = s.z2;
      if (s.x2 >= x0 + step) {
        const t = s.x2 - s.x1 > 1e-9 ? Math.max(0, Math.min(1, (x0 + step - s.x1) / (s.x2 - s.x1))) : 1;
        z1 = s.z1 + (s.z2 - s.z1) * t;
        // Oblouk: bod na oblouku (tětiva by konec posunula — part-13 o 4 mm).
        if (s.type === 'arc' && s.r > 0 && Math.abs(x0 + step - s.cx) <= s.r) {
          const h = Math.sqrt(s.r * s.r - (x0 + step - s.cx) ** 2), lo2 = Math.min(s.z1, s.z2) - 1e-6, hi2 = Math.max(s.z1, s.z2) + 1e-6;
          const c = [s.cz - h, s.cz + h].filter(z => z >= lo2 && z <= hi2);
          if (c.length) z1 = c.reduce((a, b) => (Math.abs(b - z1) < Math.abs(a - z1) ? b : a));
        }
        break;
      }
    }
    if (z1 === null) return;   // trasa nevystoupá o ap — schod mezi vrstvami nevzniká
    if (!(Math.abs(z1 - z0) >= 0.5)) return;
    const key = `${Math.round(x0 * 1000)}|${Math.round(z0 * 100)}|lo`;
    this.clamped.set(key, zoneOf(z0, z1, x0));
    // Začátek dojezdu = konec vrstvy: ořez se volá i pro kandidáty vjezdu,
    // které se nakonec nepoužijí — hlásí se jen ořez vydaného průchodu.
    this.loAnchor.set(key, { x: x0, z: lo[0].z1, dx: 0.5 });
  }
}

/**
 * Varování o koncích vrstev zkrácených držákem (audit CAM 29. 11. 2026).
 * Schodová podmínka obálky (`mainStair`, toolEnvelope.js) a ořez otevřeného
 * vjezdu zkracují konec vrstvy u stěny, aby držák nenajel do materiálu, který
 * nechaly stát mělčí zkrácené vrstvy. Pravidlo 2 chce zbytek nahlásit — dřív
 * tiše (long-pclnr-valley: klín u stěny údolí Z238–252 až 11,6 mm). Hlásí se
 * jen zóny, které nakonec nepokryl průchod na téže nebo hlubší hloubce.
 * Patří sem i dojezd po stěně zkrácený držákem (`noteLeadOutTrim`).
 * @param {BlockedDepths} blocked
 * @param {Array<object>} foundErrors
 * @param {Array<object>} passes
 */
export function clampedEndWarning(blocked, foundErrors, passes) {
  if (!blocked || !blocked.clamped || blocked.clamped.size === 0) return;
  const covered = (z) => passes.some(p => p && p.type === 'long' && Number.isFinite(p.x) && p.x <= z.x + 0.05
    && Math.min(Math.max(p.zStart, p.zEnd), z.zHi) - Math.max(Math.min(p.zStart, p.zEnd), z.zLo) > 0.5 * (z.zHi - z.zLo));
  const anchors = blocked.loAnchor || new Map();
  const issued = (a) => passes.some(p => p && p.type === 'long' && Number.isFinite(p.x) && Math.abs(p.x - a.x) <= (a.dx ?? 0.5)
    && [p.zEnd, ...(p.contourLeadOut || []).map(s => s.z2)].some(z => Number.isFinite(z) && Math.abs(z - a.z) <= 0.5));
  const zones = [...blocked.clamped.entries()]
    .filter(([k, z]) => !covered(z) && (!anchors.has(k) || issued(anchors.get(k)))).map(([, z]) => z);
  if (zones.length === 0) return;
  const n = zones.length;
  foundErrors.push({ type: 'warning', zones,
    msg: `Hlídání geometrie (držák): ${n} ${n === 1 ? 'vrstva končí' : n < 5 ? 'vrstvy končí' : 'vrstev končí'} dřív — držák by u stěny najel do materiálu, který nechaly stát mělčí vrstvy. Klín u stěny zůstává pro dokončování nebo jiný nástroj.` });
}

const layersPhrase = (n) => (n === 1 ? '1 vrstva vynechána' : (n < 5 ? `${n} vrstvy vynechány` : `${n} vrstev vynecháno`));

/**
 * Varování o vrstvách vynechaných pro vjezd (ops/long/openPass.js), se zónou.
 *  - `plungeForbidden`: vjezd by musel být kolmý (dosavadní hlášení),
 *  - `noRamp`: rampa se k vrstvě nedostane (řetěz ramp nedosáhne, z povrchu
 *    by vzala víc než ap). Dřív se taková vrstva zahodila TIŠE — pravidlo 10
 *    ale chce „vrstva se vynechá a nahlásí“ (audit CAM 28. 11. 2026:
 *    polygon-ramp-exit-nose, údolí Z145–195 až 9,75 mm bez jediného varování
 *    hrubování). Hlásí se jen zóny, které nakonec nepokryl žádný průchod
 *    na té hloubce nebo hlubší (uzavírací zákrok je může dobrat).
 * @param {{plungeForbidden:number, zones?:Array<object>}} skipCounters
 * @param {Array<object>} foundErrors
 * @param {Array<object>} passes
 */
export function rampSkipWarnings(skipCounters, foundErrors, passes) {
  const zs = skipCounters.zones || [];
  if (skipCounters.plungeForbidden > 0) {
    foundErrors.push({ type: 'warning',
      zones: zs.filter(z => z.kind === 'plungeForbidden').map(z => zoneOf(z.zLo, z.zHi, z.x)),
      msg: `Zanořování: ${layersPhrase(skipCounters.plungeForbidden)} — vjezd by musel být kolmý a to tenhle plátek nesmí (rampa se tam nevejde). Materiál zůstává pro dokončování.` });
  }
  const covered = (z) => passes.some(p => p && p.type === 'long' && Number.isFinite(p.x) && p.x <= z.x + 0.05
    && Math.min(Math.max(p.zStart, p.zEnd), z.zHi) - Math.max(Math.min(p.zStart, p.zEnd), z.zLo) > 0.5 * (z.zHi - z.zLo));
  const noRamp = zs.filter(z => z.kind === 'noRamp' && z.zHi - z.zLo >= 1).map(z => zoneOf(z.zLo, z.zHi, z.x)).filter(z => !covered(z));
  if (noRamp.length > 0) {
    foundErrors.push({ type: 'warning', zones: noRamp,
      msg: `Zanořování: ${layersPhrase(noRamp.length)} — rampa pod úhlem zanoření se k ${noRamp.length === 1 ? 'ní' : 'nim'} nedostane (řetěz ramp nedosáhne, z povrchu by vzala víc než hloubku třísky). Materiál zůstává pro dokončování.` });
  }
}
