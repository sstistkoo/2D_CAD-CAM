// Přečíslování N-bloků (editory G-kódu, slučování programů): číslo programu
// Fanuc O…, Heidenhain Klartext a skoky na čísla bloků (kontrola 30. 11. 2026).
import { it, expect } from 'vitest';
import { renumberLines } from '../js/calculators/cam/gcodeMerge.js';

it('Fanuc: O1000 bez N, GOTO a M99 P míří na nová čísla', () => {
  expect(renumberLines(['%', 'O1000 (DIL)', 'N5 G0 X50', 'N7 #1=#1+1', 'N9 IF [#1 LT 5] GOTO 7', 'M99 P5', 'M30'], 100, 10))
    .toEqual(['%', 'O1000 (DIL)', 'N100 G0 X50', 'N110 #1=#1+1', 'N120 IF [#1 LT 5] GOTO 110', 'N130 M99 P100', 'N140 M30']);
});

it('Sinumerik: GOTOB N2 → N20, skok na návěští a komentář beze změny', () => {
  expect(renumberLines(['N1 R1=0', 'N2 LAB: G1 X10', 'N4 IF R1<5 GOTOB N2 ; zpet na N2', 'N5 GOTOF KONEC'], 10, 10))
    .toEqual(['N10 R1=0', 'N20 LAB: G1 X10', 'N30 IF R1<5 GOTOB N20 ; zpet na N2', 'N40 GOTOF KONEC']);
});

it('Heidenhain Klartext (číslo řádku na začátku) N nedostane', () => {
  const k = ['0 BEGIN PGM A MM', '1 L X+10', '2 END PGM A MM'];
  expect(renumberLines(k, 10, 10)).toEqual(k);
});
