import { describe, expect, it } from 'vitest';
import { solveTransient, type Element } from './mna';

/** Registra la tensión de un nodo en cada paso. */
function run(nodes: number, els: Element[], tStop: number, dt: number, probe: (v: (n: number) => number) => number) {
  const out: { t: number; v: number }[] = [];
  const r = solveTransient(nodes, els, [], { tStop, dt, onStep: (t, view) => out.push({ t, v: probe(view.v) }) });
  return { out, r };
}

describe('análisis transitorio (Euler implícito)', () => {
  it('carga de un RC con un escalón: v = V·(1 − e^(−t/τ))', () => {
    // 1: salida de la fuente, 2: condensador. τ = 1 kΩ · 1 µF = 1 ms
    const step = (t: number) => (t > 0 ? 5 : 0);
    const { out, r } = run(
      3,
      [
        { kind: 'V', id: 'v', p: 1, n: 0, v: 0, source: true, wave: step },
        { kind: 'R', id: 'r', a: 1, b: 2, r: 1000 },
        { kind: 'C', id: 'c', a: 2, b: 0, c: 1e-6 },
      ],
      5e-3,
      1e-6,
      (v) => v(2),
    );
    expect(r.failedSteps).toBe(0);
    for (const tau of [1, 2, 3]) {
      const s = out[Math.round((tau * 1e-3) / 1e-6) - 1];
      expect(s.v).toBeCloseTo(5 * (1 - Math.exp(-tau)), 2);
    }
  });

  it('el condensador parte del punto de operación en continua', () => {
    const { out } = run(
      3,
      [
        { kind: 'V', id: 'v', p: 1, n: 0, v: 3.3, source: true },
        { kind: 'R', id: 'r', a: 1, b: 2, r: 1000 },
        { kind: 'C', id: 'c', a: 2, b: 0, c: 1e-6 },
      ],
      1e-3,
      1e-5,
      (v) => v(2),
    );
    expect(out[0].v).toBeCloseTo(3.3, 6);
    expect(out.at(-1)!.v).toBeCloseTo(3.3, 6);
  });

  it('corriente de un RL: i = V/R·(1 − e^(−t·R/L))', () => {
    // τ = L/R = 10 mH / 100 Ω = 100 µs
    const out: number[] = [];
    solveTransient(
      3,
      [
        { kind: 'V', id: 'v', p: 1, n: 0, v: 0, source: true, wave: (t) => (t > 0 ? 1 : 0) },
        { kind: 'R', id: 'r', a: 1, b: 2, r: 100 },
        { kind: 'L', id: 'l', a: 2, b: 0, l: 10e-3 },
      ],
      [],
      { tStop: 300e-6, dt: 1e-7, onStep: (_t, view) => out.push(view.i('l')) },
    );
    expect(out[999]).toBeCloseTo(0.01 * (1 - Math.exp(-1)), 4);
    expect(out[2999]).toBeCloseTo(0.01 * (1 - Math.exp(-3)), 4);
  });

  it('PWM filtrado por un RC: media = D·V y rizado ≈ V·D·(1−D)·T/(RC)', () => {
    const f = 1000;
    const D = 0.25;
    const R = 10_000;
    const C = 10e-6; // τ = 100 ms ≫ T = 1 ms
    const pwm = (t: number) => ((t * f) % 1 < D ? 3.3 : 0);
    const out: number[] = [];
    solveTransient(
      3,
      [
        { kind: 'V', id: 'v', p: 1, n: 0, v: 3.3 * D, source: true, wave: pwm },
        { kind: 'R', id: 'r', a: 1, b: 2, r: R },
        { kind: 'C', id: 'c', a: 2, b: 0, c: C },
      ],
      [],
      { tStop: 10e-3, dt: 1e-6, onStep: (_t, view) => out.push(view.v(2)) },
    );
    const last = out.slice(-1000); // último periodo
    const mean = last.reduce((s, v) => s + v, 0) / last.length;
    const ripple = Math.max(...last) - Math.min(...last);
    expect(mean).toBeCloseTo(3.3 * D, 2);
    expect(ripple).toBeCloseTo((3.3 * D * (1 - D)) / f / (R * C), 3);
  });

  it('un LC resuena a 1/(2π√(LC))', () => {
    // En continua la fuente carga C a 1 V; en t = 0 se desconecta y un interruptor une C con L.
    // L = 1 mH, C = 1 µF → f0 = 5033 Hz. Se mide el periodo por los cruces por cero.
    const v: number[] = [];
    const dt = 2e-8;
    solveTransient(
      4,
      [
        { kind: 'V', id: 'v', p: 1, n: 0, v: 1, source: true },
        { kind: 'R', id: 'feed', a: 1, b: 2, r: 1, rt: () => 1e12 },
        { kind: 'C', id: 'c', a: 2, b: 0, c: 1e-6 },
        { kind: 'R', id: 'sw', a: 2, b: 3, r: 1e12, rt: () => 1e-4 },
        { kind: 'L', id: 'l', a: 3, b: 0, l: 1e-3 },
      ],
      [],
      { tStop: 450e-6, dt, onStep: (_t, view) => v.push(view.v(2)) },
    );
    expect(v[0]).toBeGreaterThan(0.99);
    const crossings: number[] = [];
    for (let k = 1; k < v.length; k++) if (v[k - 1] > 0 && v[k] <= 0) crossings.push(k * dt);
    const period = crossings[1] - crossings[0];
    expect(1 / period).toBeCloseTo(1 / (2 * Math.PI * Math.sqrt(1e-3 * 1e-6)), -1); // ±5 Hz
  });

  it('sin energía inicial un LC no oscila (no se inventa nada)', () => {
    const lc: number[] = [];
    solveTransient(
      2,
      [
        { kind: 'C', id: 'c', a: 1, b: 0, c: 1e-6 },
        { kind: 'L', id: 'l', a: 1, b: 0, l: 1e-3 },
      ],
      [],
      { tStop: 2e-3, dt: 1e-7, onStep: (_t, view) => lc.push(view.i('l')) },
    );
    expect(Math.max(...lc.map(Math.abs))).toBeLessThan(1e-12);
  });
});
