import { describe, expect, it } from 'vitest';
import { amplitudes, csiFrame, noiseSource, personAt, type CsiLink, type Person } from './csi';

const LINK: CsiLink = { distance: 4, rssi: -50, channel: 6 };
const USEFUL = [...Array(64).keys()].filter((k) => (k >= 2 && k <= 26) || (k >= 38 && k <= 63));

/** Turbulencia σ/μ entre subportadoras (como csip_turbulence). */
function turbulence(a: Float64Array) {
  const v = USEFUL.map((k) => a[k]);
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  const sd = Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length);
  return sd / m;
}
const variance = (v: number[]) => {
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  return v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length;
};
/** Perfil medio normalizado de n paquetes a 50 Hz desde t0. */
function profile(person: Person, t0: number, n = 150, seed = 1) {
  const rng = noiseSource(seed);
  const acc = new Float64Array(64);
  for (let i = 0; i < n; i++) {
    const a = amplitudes(csiFrame(LINK, person, t0 + i / 50, rng));
    const sum = USEFUL.reduce((s, k) => s + a[k], 0);
    for (const k of USEFUL) acc[k] += a[k] / sum / n;
  }
  return acc;
}
const turbVar = (person: Person, t0: number, seed: number) => {
  const rng = noiseSource(seed);
  return variance(Array.from({ length: 50 }, (_, i) => turbulence(amplitudes(csiFrame(LINK, person, t0 + i / 50, rng)))));
};

describe('modelo de canal CSI', () => {
  it('devuelve el búfer del ESP32: 128 bytes, nulas a cero y amplitud media ≈ 24', () => {
    const buf = csiFrame(LINK, { mode: 'none', x: 2.5, y: 2.6 }, 0, noiseSource(3));
    expect(buf.length).toBe(128);
    const a = amplitudes(buf);
    for (const k of [0, 27, 31, 32, 37]) expect(a[k]).toBe(0); // DC y bandas de guarda
    const mean = USEFUL.reduce((s, k) => s + a[k], 0) / USEFUL.length;
    expect(mean).toBeGreaterThan(15);
    expect(mean).toBeLessThan(32);
  });

  it('una persona caminando agita el canal mucho más que la sala vacía', () => {
    const empty = Math.max(...[0, 7, 19].map((t, i) => turbVar({ mode: 'none', x: 3, y: 2 }, t, 10 + i)));
    // Ventanas de 1 s con la persona cruzando cerca del enlace.
    const walking = Math.min(...[1.0, 1.5, 7.0].map((t, i) => turbVar({ mode: 'walking', x: 3, y: 2 }, t, 20 + i)));
    expect(walking).toBeGreaterThan(8 * empty);
  });

  it('una persona quieta desplaza el perfil de amplitudes más que el ruido', () => {
    const base = profile({ mode: 'none', x: 3, y: 2.3 }, 0, 150, 1);
    const empty2 = profile({ mode: 'none', x: 3, y: 2.3 }, 10, 150, 2);
    const still = profile({ mode: 'still', x: 3, y: 2.3 }, 10, 150, 3);
    const diff = (p: Float64Array) => USEFUL.reduce((s, k) => s + Math.abs(p[k] - base[k]), 0) / USEFUL.reduce((s, k) => s + base[k], 0);
    expect(diff(still)).toBeGreaterThan(4 * diff(empty2));
  });

  it('caminando, la persona va y viene a 1 m/s cruzando el enlace', () => {
    const p: Person = { mode: 'walking', x: 3, y: 2 };
    expect(personAt(p, 0).y).toBeCloseTo(0.5, 1);
    expect(personAt(p, 1.5).y).toBeCloseTo(2, 1);
    expect(personAt(p, 3).y).toBeCloseTo(3.5, 1);
    expect(personAt(p, 4.5).y).toBeCloseTo(2, 1);
  });

  it('con poca señal, el ruido domina: la turbulencia en vacío crece', () => {
    const rngA = noiseSource(5), rngB = noiseSource(5);
    const good = turbulence(amplitudes(csiFrame({ ...LINK, rssi: -45 }, { mode: 'none', x: 3, y: 2 }, 0, rngA)));
    const bad = turbulence(amplitudes(csiFrame({ ...LINK, rssi: -88 }, { mode: 'none', x: 3, y: 2 }, 0, rngB)));
    expect(Math.abs(bad - good)).toBeGreaterThan(0.01);
  });
});
