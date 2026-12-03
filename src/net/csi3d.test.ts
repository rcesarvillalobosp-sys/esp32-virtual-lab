import { describe, expect, it } from 'vitest';
import { arrivalTime, bodyAt, bodyPoints, breathingRate, channel3, Estimator3, evaluate3, links3, Meter3, NODES3, RATE3, ROUTER3, SPECIES } from './csi3d';

describe('canal 3D y tomografía por vóxeles', () => {
  it('cuerpos con su altura y canal distinto con y sin cuerpo', () => {
    for (const s of ['adulto', 'niño', 'perro'] as const) {
      const top = Math.max(...bodyPoints({ species: s, x: 3, y: 2, heading: 0 }, 0).map((p) => p.z));
      expect(top).toBeLessThanOrEqual(SPECIES[s].height);
      expect(top).toBeGreaterThan(SPECIES[s].height * 0.6);
    }
    const a = channel3(ROUTER3, NODES3[0], null, 0).get(5)!;
    const b = channel3(ROUTER3, NODES3[0], { species: 'adulto', x: 3.3, y: 1.6, heading: 0 }, 0).get(5)!;
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(0);
    expect(links3(8)).toHaveLength(36);
  });

  it('con 8 ESP32: reconoce al adulto con su altura y lo distingue de un perro; la posición mejora con más ESP32', () => {
    const adult8 = evaluate3(8, 'adulto');
    const dog8 = evaluate3(8, 'perro');
    const adult4 = evaluate3(4, 'adulto');
    expect(adult8.detection).toBe(1);
    expect(adult8.correct).toBeGreaterThanOrEqual(0.9);
    expect(adult8.heightError!).toBeLessThan(0.2);
    expect(dog8.adultVsSmall).toBeGreaterThanOrEqual(0.7);
    expect(adult8.posError!).toBeLessThan(adult4.posError! - 0.2);
  });

  it('quieto: llega caminando y se para; se ve que no se mueve, dónde estaba y, por la respiración, si es niño o perro', () => {
    const t0 = 50;
    const tArr = arrivalTime('perro', 'centro', t0);
    expect(bodyAt('perro', t0 + 2, 'quieto', 'centro', t0).moving).not.toBe(false);
    expect(bodyAt('perro', t0 + tArr + 1, 'quieto', 'centro', t0).moving).toBe(false);
    const still = (s: 'adulto' | 'niño' | 'perro') => evaluate3(8, s, Math.ceil(arrivalTime(s, 'centro', t0)) + 40, 11, 'quieto', 'centro');
    const dog = still('perro'),
      child = still('niño'),
      adult = still('adulto');
    for (const r of [dog, child, adult]) {
      expect(r.motionCorrect).toBeGreaterThanOrEqual(0.9);
      expect(r.correct).toBeGreaterThanOrEqual(0.9); // clase exacta: adulto por la altura; niño y perro por la respiración
    }
    expect(dog.posError!).toBeLessThan(1);
    // Caminando, a un cuerpo pequeño solo se le puede llamar «pequeño», nunca «adulto».
    const walkingDog = evaluate3(8, 'perro');
    expect(walkingDog.motionCorrect).toBeGreaterThanOrEqual(0.9);
    expect(walkingDog.adultVsSmall).toBeGreaterThanOrEqual(0.9);
  });

  it('quieto: la sombra del RSSI, dentro de la nube, lo localiza mejor que mantener la última posición', () => {
    // 3 cuerpos × 3 sitios. Antes (solo posición mantenida) el error llegaba a 2,3 m en el rincón.
    const errs: number[] = [];
    for (const s of ['adulto', 'niño', 'perro'] as const)
      for (const spot of ['centro', 'esp32', 'rincon'] as const) {
        const r = evaluate3(8, s, Math.ceil(arrivalTime(s, spot, 50)) + 30, 11, 'quieto', spot);
        errs.push(r.posError!);
      }
    expect(Math.max(...errs)).toBeLessThan(1.1);
    expect(errs.reduce((a, b) => a + b, 0) / errs.length).toBeLessThan(0.8);
  });

  it('la nube no promete más de lo que sabe: el cuerpo real cae dentro del anillo ≥ 55 % del tiempo', () => {
    const inside = (act: 'camina' | 'quieto') => {
      let n = 0,
        k = 0;
      for (const sp of ['adulto', 'niño', 'perro'] as const)
        for (const spot of act === 'camina' ? (['centro'] as const) : (['centro', 'esp32', 'rincon'] as const)) {
          const links = links3(8);
          const ms = links.map((l, i) => new Meter3(l, 11 * 131 + i * 7919));
          ms.forEach((m) => m.calibrate());
          const est = new Estimator3(links);
          const arr = arrivalTime(sp, spot, 50);
          const T = act === 'camina' ? 30 : Math.ceil(arr) + 25;
          for (let i = 0; i < T * RATE3; i++) {
            const t = 50 + i / RATE3;
            const body = bodyAt(sp, t, act, spot, 50);
            const z = ms.map((m) => m.step(body, t));
            est.push(ms.map((m) => m.raw));
            if (i < RATE3 || i % 5) continue;
            const e = est.update(
              z,
              ms.map((m) => m.moving),
              ms.map((m) => ({ drop: m.drop, sigma: m.dropSigma })),
            );
            if (i < 5 * RATE3 || !e.pos || (act === 'quieto' && i / RATE3 < arr + 8)) continue;
            n++;
            if (Math.hypot(e.pos.x - body.x, e.pos.y - body.y) <= e.spread!) k++;
          }
        }
      return k / n;
    };
    expect(inside('camina')).toBeGreaterThanOrEqual(0.55);
    expect(inside('quieto')).toBeGreaterThanOrEqual(0.55);
  });

  it('respiración: mide el ritmo de un cuerpo quieto', () => {
    const links = links3(8);
    for (const s of ['niño', 'perro'] as const) {
      const ms = links.map((l, i) => new Meter3(l, 5 + i * 7919));
      ms.forEach((m) => m.calibrate());
      const series: number[][] = links.map(() => []);
      for (let i = 0; i < 25 * RATE3; i++) {
        const t = 300 + i / RATE3;
        const b = bodyAt(s, t, 'quieto', 'esp32', -1000);
        ms.forEach((m, k) => {
          m.step(b, t);
          series[k].push(m.raw);
        });
      }
      const r = breathingRate(series);
      expect(r).not.toBeNull();
      expect(Math.abs(r!.hz - SPECIES[s].breathHz)).toBeLessThan(0.03);
    }
  });
});
