// „🔄 Dráhy" se zapnutým „Nepřejíždět mezi hrby" jede jako ✂ Po úsecích
// (uživatel 29. 11. 2026), jen když údolí úseky opravdu rozdělí.
import { describe, it, expect } from 'vitest';
import { refreshBySections } from '../js/calculators/cam/sim/humpFirstOption.js';

const on = { humpFirst: true, roughingStrategy: 'longitudinal', machineStructure: 'lathe' };
const split = [{ id: 1, xTo: 50 }, { id: 2, xTo: 50 }, { id: 1, depthCap: 50 }];
const plain = [{ id: 1 }, { id: 2 }];
const none = { hasParts: false, fromSections: false, allView: false };

describe('„🔄 Dráhy" × Nepřejíždět mezi hrby', () => {
  it('volba + údolí → po úsecích', () => {
    expect(refreshBySections(on, split, none)).toBe(true);
  });
  it('bez údolí, bez volby nebo mimo podélné → jeden program jako dřív', () => {
    expect(refreshBySections(on, plain, none)).toBe(false);
    expect(refreshBySections({ ...on, humpFirst: false }, split, none)).toBe(false);
    expect(refreshBySections({ ...on, roughingStrategy: 'zigzag' }, split, none)).toBe(false);
    expect(refreshBySections({ ...on, machineStructure: 'carousel' }, split, none)).toBe(false);
    expect(refreshBySections(on, undefined, none)).toBe(false);
  });
  it('části: z úseků v celém programu přegeneruje, část z ➕ Operace ani náhled jedné části ne', () => {
    expect(refreshBySections(on, split, { hasParts: true, fromSections: true, allView: true })).toBe(true);
    expect(refreshBySections(on, split, { hasParts: true, fromSections: true, allView: false })).toBe(false);
    expect(refreshBySections(on, split, { hasParts: true, fromSections: false, allView: true })).toBe(false);
  });
});
