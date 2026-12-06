// @vitest-environment happy-dom
// Porovnání dvou verzí NC programu (gcodeDiff.js + okno gcodeDiffView.js).
import { describe, it, expect } from 'vitest';
import { normalizeLine, diffPrograms, diffHunks } from '../js/calculators/gcodeDiff.js';
import { openProgramCompare } from '../js/calculators/gcodeDiffView.js';

describe('rozdíl programů', () => {
  it('normalizace: mezery, velikost písmen, desetinná čísla; N a komentáře volitelně; T0101 beze změny', () => {
    expect(normalizeLine('n10 g1 x10.0 z-.50 f0.20')).toBe('N10G1X10Z-0.5F0.2');
    expect(normalizeLine('N10 G1 X10. ; hrubování', { ignoreN: true, ignoreComments: true })).toBe('G1X10');
    expect(normalizeLine('T0101 (NUZ)', { ignoreComments: true })).toBe('T0101');
    expect(normalizeLine('X10.05')).toBe('X10.05');
  });

  it('změněný, přidaný a odebraný blok; přečíslování N a prázdné řádky se nepočítají', () => {
    const A = 'N10 G0 X100 Z5\nN20 G1 X80 F0.3\n\nN30 Z-20\nN40 X100\nM30';
    const B = 'N100 G0 X100 Z5\nN110 G1 X80 F0.25\nN120 Z-20\nN125 G4 F1\nN130 X100\nM30';
    const r = diffPrograms(A, B, { ignoreN: true });
    expect({ removed: r.removed, added: r.added }).toEqual({ removed: 1, added: 2 });
    expect(r.ops.filter((o) => o.t !== '=').map((o) => [o.t, o.a ?? o.b])).toEqual([['-', 1], ['+', 1], ['+', 3]]);
    expect(diffPrograms(A, B).removed).toBe(4);                             // bez ignorování N se liší každý blok s N
    expect(diffPrograms(A, A.replace('X80', 'x80.0'), { ignoreN: true }).removed).toBe(0);
  });

  it('úseky: kontext kolem změn, shodné řádky mezi nimi sbalené', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `G1 X${i}`);
    const B = lines.slice(); B[3] = 'G1 X333'; B[25] = 'G1 X2525';
    const h = diffHunks(diffPrograms(lines.join('\n'), B.join('\n')).ops);
    expect(h.map((r) => r.t).join('')).toBe('gap==-+==gap==-+==gap');
    expect(h.filter((r) => r.t === 'gap').map((r) => r.n)).toEqual([1, 17, 2]);
  });

  it('velmi odlišné programy: celý střed jako odebraný + přidaný (bez zamrznutí)', () => {
    const A = Array.from({ length: 3000 }, (_, i) => `G1 X${i}`).join('\n');
    const B = Array.from({ length: 3000 }, (_, i) => `G1 Z${i}`).join('\n');
    const r = diffPrograms(A, B);
    expect({ removed: r.removed, added: r.added }).toEqual({ removed: 3000, added: 3000 });
  });

  it('okno: souhrn proti jinému načtenému programu, klik na řádek skočí v editoru', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    let jumped = -1;
    const m = openProgramCompare(host, {
      programs: { 'A.MPF': 'G0 X10\nG1 Z-5\nM30', 'A_STROJ.MPF': 'G0 X10\nG1 Z-6\nM30' },
      currentFile: 'A.MPF', current: 'G0 X10\nG1 Z-5\nM30', jump: (l) => { jumped = l; },
    });
    expect(m.querySelector('[data-d="sum"]').textContent).toMatch(/− 1 ř\..*\+ 1 ř\./);
    /** @type {HTMLElement} */ (m.querySelector('.cne-diff-row.del')).click();
    expect(jumped).toBe(1);
    expect(host.children.length).toBe(0);                                 // po skoku se okno zavře
  });
});
