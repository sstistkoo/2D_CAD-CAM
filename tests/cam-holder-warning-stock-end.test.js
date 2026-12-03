// Hlášení „Držák (pravidlo 2): … vrstev vynecháno“ u konce dílu (kontrola 3. 12. 2026).
// Obyčejný válec ⌀80 × 100 s výchozím polotovarem (válec ⌀100 × 100, konec na
// konci dílu) hlásil „20 vrstev vynecháno — u stěny by držák vjel do materiálu“:
// pod koncem otevřeného obrysu vznikal v každé hloubce kus vrstvy za koncem
// polotovaru, ke kterému se nenašel vjezd. Materiál tam žádný není — kus se
// teď zahodí tiše (pravidlo 5), stejně u šikmého konce (ukázkový díl CAM).
// A bez vynechaných vrstev hlášení netvrdí „obrobte z druhé strany“.
import { describe, it, expect } from 'vitest';
import { runCamProg } from './helpers/camHeadless.mjs';
import { _defaultCamParams } from '../js/calculators/cam/camDefaults.js';
import { demoContour } from '../js/calculators/cam/sim/demoPart.js';

const holderMsg = (r) => r.errors.map((e) => (e && e.msg) || '').filter((m) => /^Držák \(pravidlo 2\)/.test(m));

describe('konec dílu na konci polotovaru', () => {
  it('válec ⌀80 × 100: žádné „vrstev vynecháno“', async () => {
    const c = [{ id: 1, type: 'G0', x: 0, z: 0, r: 0, mode: 'ABS' }, { id: 2, type: 'G1', x: 80, z: 0, r: 0, mode: 'ABS' }, { id: 3, type: 'G1', x: 80, z: -100, r: 0, mode: 'ABS' }];
    const r = await runCamProg({ params: { ..._defaultCamParams(), mode: 'DIAMON' }, contourPoints: c, stockPoints: [] });
    expect(holderMsg(r)).toEqual([]);
  }, 120000);

  it('ukázkový díl (šikmý konec): nic vynechaného, text bez „z druhé strany“', async () => {
    const r = await runCamProg({ params: { ..._defaultCamParams(), mode: 'DIAMON' }, contourPoints: demoContour(), stockPoints: [] });
    for (const m of holderMsg(r)) {
      expect(m).not.toMatch(/vrstev vynecháno/);
      expect(m).not.toMatch(/z druhé strany/);
    }
  }, 120000);
});
