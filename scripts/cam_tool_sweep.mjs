#!/usr/bin/env node
// ╔══════════════════════════════════════════════════════════════╗
// ║  PRŮCHOD NOŽŮ: každý úsek projektu × nože z ISO katalogu       ║
// ╚══════════════════════════════════════════════════════════════╝
// Úsek projektu (`opParts`) se změří kontrolou pravidel s každým nožem
// z katalogu, ne jen s tím, který má uživatel nastavený. Tak se 11. 12. 2026
// na odlitku uživatele našly chyby, které otisk 32 dílů ani baseline pravidel
// neviděly (držák před hrotem, kapsa polygonu, dno těsně nad vrstvou…).
//
//   node scripts/cam_tool_sweep.mjs                       # výchozí projekt, všechny úseky
//   node scripts/cam_tool_sweep.mjs --parts=6-10 --knives=DJ,VJ
//   node scripts/cam_tool_sweep.mjs --save=pred.tsv       # stav PŘED zásahem
//   node scripts/cam_tool_sweep.mjs --diff=pred.tsv       # PO zásahu: změny, exit 1 při zhoršení
//   node scripts/cam_tool_sweep.mjs --keep=dir            # varianty .camprog nechat v dir
//   node scripts/cam_tool_sweep.mjs --check               # = --diff=scripts/cam-sweep-baseline.tsv
//   node scripts/cam_tool_sweep.mjs --save-baseline       # po ZLEPŠENÍ uložit baseline
//   node scripts/cam_tool_sweep.mjs --machine=carousel --check   # karusel „po X" (vlastní baseline)
//   node scripts/cam_tool_sweep.mjs --mirror --check             # úseky z druhé strany (vlastní baseline)
//
// Výchozí projekt: odlitek uživatele v 10 úsecích (5 zprava, 4 zleva, 1 zprava
// u stěny), tests/fixtures/cam-sweep/odlitek-10-useku.camprog.
// Sloupce: varianta, porušení celkem, z toho označená, NEOZNAČENÁ, kolize (P2),
// kategorie ✗. Zhoršení = víc neoznačených nebo víc kolizí než v --diff.
//
// --machine=carousel: každý úsek se převede na díl karuselu, jehož výpočet
// v prohozených osách je zase ten úsek (scripts/lib/camSweepCarousel.mjs).
// Varianty `k-uN-nůž`, baseline scripts/cam-sweep-baseline-carousel.tsv.
//
// --mirror: každý úsek se překlopí v Z a strana se prohodí (zprava ↔ zleva,
// scripts/lib/camSweepMirror.mjs). Program musí být zrcadlově týž jako
// u původního úseku. Varianty `z-uN-nůž`, baseline cam-sweep-baseline-mirror.tsv.
//
// --machine=carousel --face: protějšek --face na karuselu — úsek soustruhu čelně,
// po převodu tedy strategie „podélně“ karuselu (varianty `kf-uN-nůž`,
// cam-sweep-baseline-carousel-face.tsv).
//
// --mirror --face: totéž čelně (varianty `zf-uN-nůž`, cam-sweep-baseline-mirror-face.tsv).
//
// --machine=carousel --mirror [--face]: úsek soustruhu se překlopí v Z a pak převede
// na karusel — obrábění z druhé strany v poloměru. Zrcadlo se kontroluje
// v prohozeném výpočtu (Z_a + Z_b = konst., převody posouvají poloměr různě).
// Varianty `kz-` / `kzf-`, baseline cam-sweep-baseline-carousel-mirror(-face).tsv.
//
// --face: každý úsek se hrubuje ČELNĚ (roughingStrategy 'face'), strana
// a rozsah zůstávají z úseku. Varianty `f-uN-nůž`, baseline cam-sweep-baseline-face.tsv.
//   node scripts/cam_tool_sweep.mjs --face --check
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'fs';
import { join, dirname, basename } from 'path';
import { tmpdir } from 'os';
import { spawn } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k, d = null) => { const a = args.find(x => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const imp = (p) => import(pathToFileURL(join(root, p)).href);

const projF = opt('project', join(root, 'tests', 'fixtures', 'cam-sweep', 'odlitek-10-useku.camprog'));
const prog = JSON.parse(readFileSync(projF, 'utf8'));
const { partProg, partCount } = await imp('scripts/lib/camRuleParts.mjs');
const nParts = partCount(prog);
if (nParts === 0) { console.error('Projekt nemá úseky (opParts).'); process.exit(2); }
const [pFrom, pTo] = (opt('parts', `1-${nParts}`)).split('-').map(Number);
const parts = [];
for (let s = Math.max(1, pFrom); s <= Math.min(nParts, pTo || pFrom); s++) parts.push(s);

// Nože: ISO katalog (polygon + kulatá RD) a úzké kulaté R3/R5 — táž sada
// jako při průchodu 11. 12. 2026.
const { buildIsoKnife } = await imp('js/calculators/isoToolCatalog.js');
const { buildNarrowKnife } = await imp('js/calculators/narrowHolders.js');
const ALL = ['CL', 'DJ', 'VJ', 'TG', 'WL', 'CB', 'SB', 'DN', 'RD', 'nR3', 'nR5'];
const want = (opt('knives', ALL.join(','))).split(',').filter(Boolean);
const knives = {};
for (const id of want) {
  const k = id === 'nR3' ? buildNarrowKnife({ kind: 'round', radius: 3 })
    : id === 'nR5' ? buildNarrowKnife({ kind: 'round', radius: 5 }) : buildIsoKnife(id, {});
  if (k) knives[id] = k; else console.error(`Nůž ${id} v katalogu není — vynechán.`);
}

const carousel = opt('machine', 'lathe') === 'carousel';
const toCarousel = carousel ? (await imp('scripts/lib/camSweepCarousel.mjs')).carouselConverter : null;
const conv = toCarousel ? await toCarousel(root) : null;
const mirror = args.includes('--mirror');   // s karuselem: překlopí se úsek soustruhu, pak převod
const face = args.includes('--face');   // s --mirror: čelně z druhé strany; s karuselem: čelně na karuselu
const mir = mirror ? await imp('scripts/lib/camSweepMirror.mjs') : null;
const toMirror = mir ? await mir.mirrorConverter(root) : null;
const pairs = [];   // --mirror: [původní, zrcadlo] pro kontrolu shody
const keep = opt('keep');
const outD = keep || mkdtempSync(join(tmpdir(), 'skica-sweep-'));
mkdirSync(outD, { recursive: true });
const files = [];
for (const s of parts) {
  const lathe0 = partProg(prog, s);
  // Karusel čelně: strategie se nastaví na úseku soustruhu PŘED převodem —
  // převod ji prohodí (čelně soustruhu = „podélně“ karuselu, xzSwap.js).
  const lathe = lathe0 && carousel && face ? { ...lathe0, params: { ...lathe0.params, roughingStrategy: 'face' } } : lathe0;
  const side = lathe && toMirror ? toMirror(lathe) : lathe;
  const base = side && conv ? conv(side) : side;
  const orig = mirror && lathe && conv ? conv(lathe) : lathe;   // protějšek pro kontrolu zrcadla
  if (!base || !orig) { if (lathe) console.error(`Úsek ${s}: na karusel nejde převést (strop kroku X max) — vynechán.`); continue; }
  const pre = carousel ? `k${mirror ? 'z' : ''}${face ? 'f' : ''}-` : mirror ? (face ? 'zf-' : 'z-') : face ? 'f-' : '';
  for (const [id, k] of Object.entries(knives)) {
    const q = JSON.parse(JSON.stringify(base));
    q.params = { ...q.params, ...k.tool, toolName: k.name, ...(face && !carousel ? { roughingStrategy: 'face' } : {}) };
    const f = join(outD, `${pre}u${s}-${id}.camprog`);
    writeFileSync(f, JSON.stringify(q));
    files.push(f);
    if (mirror) {
      const o = JSON.parse(JSON.stringify(orig));
      o.params = { ...o.params, ...k.tool, toolName: k.name, ...(face && !carousel ? { roughingStrategy: 'face' } : {}) };
      const fo = join(outD, `u${s}-${id}.camprog`);
      writeFileSync(fo, JSON.stringify(o));
      pairs.push([fo, f]);
    }
  }
}

// Kontrola pravidel v dávkách (jedno spuštění měří víc souborů).
const jobs = Math.max(1, Number(opt('jobs', '2')) || 2);
const chunks = Array.from({ length: jobs }, () => []);
files.forEach((f, i) => chunks[i % jobs].push(f));
const runChunk = (list) => new Promise((res) => {
  if (list.length === 0) { res(''); return; }
  const p = spawn(process.execPath, [join(root, 'scripts', 'cam_rules_check.mjs'), '--all', ...list], { cwd: root });
  let out = '';
  p.stdout.on('data', d => { out += d; });
  p.stderr.on('data', d => { out += d; });
  p.on('close', () => res(out));
});
const t0 = Date.now();
const outs = await Promise.all(chunks.map(runChunk));

/**
 * Řádky výpisu → { name → souhrn }. `CELKEM` je jeden za celé spuštění,
 * takže počty dílu jsou součet řádků ✗; označené = detailní řádky se [značkou].
 */
function parse(text) {
  const res = {};
  let cur = null;
  for (const l of text.split('\n')) {
    const h = /^══ (\S+\.camprog)/.exec(l);
    if (h) { cur = { name: h[1].replace(/\.camprog$/, ''), tot: 0, expl: 0, unmarked: 0, p2: 0, cats: [] }; res[cur.name] = cur; continue; }
    if (!cur) continue;
    let m;
    if (/^CELKEM porušení/.test(l)) { cur = null; continue; }
    if ((m = /^ {2}✗ (.*): (\d+)/.exec(l))) { cur.tot += +m[2]; cur.cats.push(`${m[1]}: ${m[2]}`); if (/^P2 /.test(m[1])) cur.p2 += +m[2]; }
    else if (/^ {6}\S/.test(l)) { if (/\[(?!úběr)/.test(l)) cur.expl++;   /* [úběr …] u P6 je údaj, ne vysvětlení */ else cur.unmarked++; }
    else if (/chyba|Error/i.test(l) && !/^ {2}/.test(l)) cur.err = l.trim();
  }
  return res;
}
const rows = Object.assign({}, ...outs.map(parse));
const names = files.map(f => basename(f, '.camprog'));
const line = (n) => {
  const r = rows[n];
  if (!r || r.tot === null) return `${n}\t?\t?\t?\t?\t${r && r.err ? r.err : 'kontrola selhala'}`;
  return `${n}\t${r.tot}\t${r.expl}\t${r.unmarked}\t${r.p2}\t${r.cats.join('; ')}`;
};
const table = names.map(line);
// Karusel: reálný G-kód (X ↔ Z, G2 ↔ G3) musí být prohozený výpočet, který kontrola měřila.
const swapBad = carousel ? await (await imp('scripts/lib/camSweepCarousel.mjs')).swapConsistency(root, files) : [];
// Zrcadlo: program úseku z druhé strany = zrcadlo programu původního úseku.
const mirBad = mirror ? await mir.mirrorConsistency(root, pairs, { swapped: carousel }) : [];
if (!keep) rmSync(outD, { recursive: true, force: true });

const sum = names.reduce((a, n) => { const r = rows[n]; if (r && r.tot !== null) { a.tot += r.tot; a.un += r.unmarked; a.p2 += r.p2; } else a.bad++; return a; }, { tot: 0, un: 0, p2: 0, bad: 0 });
console.log(`PRŮCHOD NOŽŮ${carousel ? ` (karusel ${face ? 'čelně' : 'po X'}${mirror ? ', zrcadlo: druhá strana' : ''})` : mirror ? (face ? ' (zrcadlo čelně: druhá strana)' : ' (zrcadlo: druhá strana)') : face ? ' (čelně)' : ''} · ${basename(projF)} · úseky ${parts[0]}–${parts[parts.length - 1]} · ${Object.keys(knives).length} nožů · ${names.length} variant (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
console.log(`Porušení ${sum.tot}, NEOZNAČENÁ ${sum.un}, kolize (P2) ${sum.p2}${sum.bad ? `, kontrola selhala u ${sum.bad}` : ''}`);

const BASE = join(root, 'scripts', carousel ? `cam-sweep-baseline-carousel${mirror ? '-mirror' : ''}${face ? '-face' : ''}.tsv` : mirror ? (face ? 'cam-sweep-baseline-mirror-face.tsv' : 'cam-sweep-baseline-mirror.tsv') : face ? 'cam-sweep-baseline-face.tsv' : 'cam-sweep-baseline.tsv');
const saveF = opt('save', args.includes('--save-baseline') ? BASE : null), diffF = opt('diff', args.includes('--check') ? BASE : null);
if (saveF) { writeFileSync(saveF, table.join('\n') + '\n'); console.log(`Uloženo: ${saveF}`); }
if (diffF) {
  const old = {};
  for (const l of readFileSync(diffF, 'utf8').split('\n').filter(Boolean)) old[l.split('\t')[0]] = l;
  let worse = 0, changed = 0;
  for (const l of table) {
    const n = l.split('\t')[0], o = old[n];
    if (o === l) continue;
    changed++;
    const [, , , unO, p2O] = (o || '').split('\t').map(Number);
    const [, , , unN, p2N] = l.split('\t').map(Number);
    const bad = !o || !(unN <= unO) || !(p2N <= p2O);
    if (bad) worse++;
    console.log(`${bad ? '✗ ZHORŠENÍ' : '· změna   '}  ${o ? o.replace(/\t/g, ' | ') : '(nová varianta)'}\n             → ${l.replace(/\t/g, ' | ')}`);
  }
  console.log(changed === 0 ? 'Beze změny proti ' + diffF : `Změněno ${changed}, zhoršeno ${worse}.`);
  if (worse > 0) process.exit(1);
} else if (!saveF || args.includes('--list')) {
  console.log('varianta\tcelkem\toznačeno\tneoznačeno\tP2\tkategorie');
  for (const l of table) console.log(l);
}
if (carousel) {
  console.log(swapBad.length === 0 ? `G-kód karuselu = prohozený výpočet u všech ${files.length} variant.`
    : `✗ G-kód karuselu ≠ prohozený výpočet (${swapBad.length}):\n` + swapBad.map(b => `  ${basename(b.file, '.camprog')}: ${b.msg}`).join('\n'));
}
// ZNÁMÉ NESHODY ZRCADLA (18. 12. 2026, karusel zrcadlem): program závisí na
// absolutní poloze dílu (bisekce nad vzorkovaným testem, fantomové proužky
// plánovacího modelu, krok hledání nájezdu 0,05 mm) — totéž dělá soustruh při
// posunu dílu v Z, nejde o zrcadlo. Řádek `varianta<TAB>hláška` v
// scripts/cam-sweep-mirror-known.tsv; nová nebo změněná neshoda kontrolu shodí.
const knownF = join(root, 'scripts', 'cam-sweep-mirror-known.tsv');
const known = new Set(existsSync(knownF) ? readFileSync(knownF, 'utf8').split('\n').map(l => l.trim()).filter(Boolean) : []);
const mirLine = (b) => `${basename(b.file, '.camprog')}\t${b.msg}`;
const mirNew = mirBad.filter(b => !known.has(mirLine(b)));
if (mirror) {
  const mirKnown = mirBad.length - mirNew.length;
  console.log(mirBad.length === 0 ? `Program z druhé strany = zrcadlo původního u všech ${pairs.length} variant.`
    : mirNew.length === 0 ? `Program z druhé strany = zrcadlo původního; ${mirKnown} známých neshod (závislost na poloze, ${basename(knownF)}).`
      : `✗ Program z druhé strany ≠ zrcadlo (${mirNew.length} nových${mirKnown ? `, ${mirKnown} známých` : ''}):\n` + mirNew.map(b => `  ${mirLine(b).replace('\t', ': ')}`).join('\n'));
  if (args.includes('--list-mirror')) for (const b of mirBad) console.log(mirLine(b));
}
if (sum.bad > 0 || swapBad.length > 0 || mirNew.length > 0) process.exit(1);
