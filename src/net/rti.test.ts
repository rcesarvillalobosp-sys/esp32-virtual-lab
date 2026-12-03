import { describe, expect, it } from 'vitest';
import { buildLinks, evaluateConfig } from './rti';

describe('varios ESP32 y tomografía de radio', () => {
  it('arma los enlaces: estrella (router → ESP32) o malla (también entre ESP32)', () => {
    expect(buildLinks(1, false).map((l) => l.id)).toEqual(['R-E1']);
    expect(buildLinks(4, false)).toHaveLength(4);
    expect(buildLinks(4, true)).toHaveLength(10); // 5 nodos → 5·4/2
  });

  it('más ESP32 cubren más sala y, en malla, localizan mejor; sin falsas alarmas', () => {
    const one = evaluateConfig(1, false);
    const twoStar = evaluateConfig(2, false);
    const fourMesh = evaluateConfig(4, true);
    expect(one.error).toBeNull(); // un enlace no da posición
    expect(fourMesh.detection).toBeGreaterThan(one.detection + 0.5);
    expect(fourMesh.error!).toBeLessThan(twoStar.error! - 0.3);
    for (const r of [one, twoStar, fourMesh]) expect(r.falseAlarm).toBeLessThanOrEqual(0.05);
  });
});
