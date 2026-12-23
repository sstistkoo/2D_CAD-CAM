// ╔══════════════════════════════════════════════════════════════╗
// ║  VYNECHANÁ VRSTVA NESMÍ PŘEJÍT NA HLUBŠÍ (pravidlo 3)          ║
// ╚══════════════════════════════════════════════════════════════╝
// Kde mělčí vrstva vypadla, hlubší vrstva vjela ze vzduchu jinde a přes
// její místo jela dvojitou třískou.
//  – 0° (plungeZero.js): vrstva šla jen zanořením (part-1: 6 mm při ap 3).
//  – Jinak (9. 12. 2026, odlitek uživatele, úsek zleva přes kapsu Z 140…207):
//    vrstvy X22,5 a X18,5 vynechal držák / kolmý vjezd a vrstva X14,5 jela
//    pod nimi až ke stěně polotovaru — tříska 12 mm při ap 4; další rampa
//    řetězu skončila pod týmž materiálem (6,6 mm).
// Model podlahy v POŘADÍ OBRÁBĚNÍ: průchod končí tam, kde by nad ním
// stálo víc než jedna vrstva; začíná-li tam (nebo to nastane už na jeho
// rampě), vynechá se. Dojezd po kontuře se zkrátí stejně.
//
// Vyňato z plungeZero.js (0° beze změny logiky); roughLong.js nesmí růst.

/** Bod dráhy v poměru t ∈ ⟨0, 1⟩ (oblouk podle úhlu, úsečka lineárně). */
export function sampleX(g, t) {
  if (g.type === 'arc' && Number.isFinite(g.startAngle) && Number.isFinite(g.endAngle)) {
    const a = g.startAngle + (g.endAngle - g.startAngle) * t;
    return { x: g.cx + Math.sin(a) * g.r, z: g.cz + Math.cos(a) * g.r, a };
  }
  return { x: g.x1 + (g.x2 - g.x1) * t, z: g.z1 + (g.z2 - g.z1) * t };
}

/**
 * @param D — { passes, passesAtStart, step, noseLiftL, T } — T = makeDepthTabs
 * @param {{only?: (p: any) => boolean, ramps?: boolean, onDrop?: (p: any) => void}} [opts]
 *   only — jen tyto průchody (ostatní se jen zapíšou do podlahy);
 *   ramps — posuzovat i průchody s rampou (rampa pod materiálem = vynechat);
 *   onDrop — vynechaný průchod
 */
export function clipUnderSkipped(D, opts = {}) {
  const { passes, passesAtStart, step, noseLiftL, T } = D;
  const { capTab, newFloorTab, stockTopTab, notePassInto } = T;
  if (!capTab) return;
  const tab = newFloorTab();
  const topAt = (z) => {
    const t = stockTopTab(z);
    if (t === null) return null;
    const k = Math.round((z - T.capZ0) / T.DZ_CAP);
    const c = k >= 0 && k < tab.length ? tab[k] : Infinity;
    return Math.min(t, c - noseLiftL);
  };
  const over = (z, x) => { const t = topAt(z); return t !== null && t - (x - noseLiftL) > step + 0.1; };
  for (let i = passesAtStart; i < passes.length; i++) {
    const p = passes[i];
    const mine = !opts.only || opts.only(p);
    const rampOk = !p || !p.ramp || (opts.ramps && Number.isFinite(p.ramp.x0) && Number.isFinite(p.ramp.z0));
    // Nájezd po kontuře (dobrání kapsy `pocketClean`, ap 1, u6-VJ 23. 12. 2026):
    // pod vynechanou vrstvou sjel po stěně 4,7 mm do plného materiálu. Začátek
    // dráhy zkrátit nejde (je to vjezd) → průchod se vynechá.
    if (mine && opts.ramps && p && p.type === 'long' && Array.isArray(p.contourLeadIn) && p.contourLeadIn.length
        && p.contourLeadIn.some(g => { const n = Math.max(2, Math.ceil(Math.hypot(g.x2 - g.x1, g.z2 - g.z1) / T.DZ_CAP - 1e-9));
          for (let j = 0; j <= n; j++) { const q = sampleX(g, j / n); if (over(q.z, q.x)) return true; } return false; })) {
      passes.splice(i, 1); i--; if (opts.onDrop) opts.onDrop(p); continue;
    }
    if (mine && p && p.type === 'long' && Number.isFinite(p.x) && Number.isFinite(p.zStart) && Number.isFinite(p.zEnd)
        && rampOk && !(p.contourLeadIn && p.contourLeadIn.length)) {
      if (p.ramp) {
        const n = Math.max(2, Math.ceil(Math.hypot(p.zStart - p.ramp.z0, p.x - p.ramp.x0) / T.DZ_CAP - 1e-9));
        let bad = false;
        for (let j = 1; j <= n && !bad; j++) {
          const t = j / n;
          bad = over(p.ramp.z0 + (p.zStart - p.ramp.z0) * t, p.ramp.x0 + (p.x - p.ramp.x0) * t);
        }
        if (bad) { passes.splice(i, 1); i--; if (opts.onDrop) opts.onDrop(p); continue; }
      }
      const dir = p.zEnd > p.zStart ? 1 : -1, len = Math.abs(p.zEnd - p.zStart);
      let cutAt = null;
      for (let d = 0; d <= len + 1e-9; d += T.DZ_CAP) {
        const z = p.zStart + dir * d;
        if (over(z, p.x)) { cutAt = z; break; }
      }
      if (cutAt !== null) {
        if (Math.abs(cutAt - p.zStart) < 1) { passes.splice(i, 1); i--; if (opts.onDrop) opts.onDrop(p); continue; }
        p.zEnd = cutAt - dir * 0.5; p.blocked = false;
        delete p.contourLeadOut; delete p.noRetract;
      }
    }
    // Totéž pro dojezd po kontuře: po dně za vynechanou vrstvou by jel
    // plnou výškou zbytku (part-1 s 0°: 11 mm po X 25,911).
    if (mine && p && p.type === 'long' && Array.isArray(p.contourLeadOut) && p.contourLeadOut.length > 0) {
      const lo = p.contourLeadOut;
      let cut = null;
      for (let k = 0; k < lo.length && cut === null; k++) {
        const g = lo[k];
        const n = Math.max(2, Math.ceil(Math.hypot(g.x2 - g.x1, g.z2 - g.z1) / T.DZ_CAP - 1e-9));
        let prev = sampleX(g, 0);
        for (let j = 0; j <= n; j++) {
          const q = sampleX(g, j / n);
          if (over(q.z, q.x)) {
            const keep = lo.slice(0, k);
            if (j > 0) {
              const part = { ...g, x2: prev.x, z2: prev.z };
              if (prev.a !== undefined) part.endAngle = prev.a;
              keep.push(part);
            }
            cut = keep;
            break;
          }
          prev = q;
        }
      }
      if (cut !== null) {
        if (cut.length > 0) p.contourLeadOut = cut; else delete p.contourLeadOut;
        delete p.noRetract;
      }
    }
    notePassInto(tab, p);
  }
}

/**
 * Mimo 0°: jen průchody, které leží POD vynechanou vrstvou — zóna vynechané
 * hloubky (`{zLo, zHi, x}`) výš než průchod a s ním se v Z překrývá.
 */
export function underSkippedZone(zones) {
  if (!zones.length) return null;
  return (p) => {
    if (!p || p.type !== 'long' || !Number.isFinite(p.x)) return false;
    const zs = [p.zStart, p.zEnd]; if (p.ramp && Number.isFinite(p.ramp.z0)) zs.push(p.ramp.z0);
    for (const g of p.contourLeadIn || []) zs.push(g.z1, g.z2);
    const lo = Math.min(...zs), hi = Math.max(...zs);
    return zones.some(z => z.x > p.x + 0.05 && Math.min(hi, z.zHi) - Math.max(lo, z.zLo) > 0.5);
  };
}

/**
 * Mimo 0° (roughLong.js po všech regionech): zkrátí / vynechá průchody pod
 * vynechanými vrstvami a nahlásí to se zónou (pravidlo 10 — vynechat
 * a nahlásit). `zones` = vše, co generátor vynechal: skipCounters.zones
 * (rampa / kolmý vjezd), skipZones (kapsy), BlockedDepths.where (držák).
 */
export function clipUnderSkippedZones(D, zones, foundErrors) {
  const zs = zones.filter(z => z && [z.zLo, z.zHi, z.x].every(Number.isFinite));
  const only = underSkippedZone(zs);
  if (!only) return;
  const dropped = [];
  let clipped = 0;
  const before = new Map(D.passes.map(p => [p, p && p.zEnd]));
  clipUnderSkipped(D, { only, ramps: true, onDrop: (p) => dropped.push(p) });
  for (const [p, zEnd] of before) if (p && !dropped.includes(p) && p.zEnd !== zEnd) clipped++;
  const n = dropped.length + clipped;
  if (!n) return;
  const zonesOut = dropped.map(p => ({ zLo: Math.min(p.zStart, p.zEnd, p.ramp ? p.ramp.z0 : Infinity), zHi: Math.max(p.zStart, p.zEnd, p.ramp ? p.ramp.z0 : -Infinity), x: p.x }));
  foundErrors.push({ type: 'warning', zones: zonesOut,
    msg: `Vynechaná vrstva: ${n === 1 ? '1 hlubší průchod zkrácen nebo vynechán' : `${n} hlubších průchodů zkráceno nebo vynecháno`} — jel by pod materiálem vrstvy, kterou nešlo obrobit (tříska víc než hloubka záběru). Materiál zůstává pro jiný nástroj / druhou stranu.` });
}
