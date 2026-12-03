/**
 * Proteo v2, equilibrio en curva: avanzar y girar a la vez sin que se levante un lado.
 *
 * Antes, rodando a 1,2 m/s con giro −0,8 rad/s, el lado más descargado bajaba al 1 % del peso y una
 * rueda iba sin carga el 27 % del tiempo; en una cuesta de 15° volcaba. Dos causas, las dos medidas:
 * la dirección se recalculaba con los encoders sin filtro (las ruedas daban saltitos) y las ruedas de
 * las manos se iban cerrando hacia dentro metro a metro hasta que el alabeo del hombro llegaba a su par de pico.
 *
 * El banco mide con la verdad del simulador; el robot solo recibe `sim.sensors()`. Los umbrales tienen
 * al lado el valor medido.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { initPhysics, ProteoSim } from './sim';
import { ACTUATORS } from './model';
import { CORNERS, FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { heading } from './worldmap';
import { FLAT, hill, type TerrainPiece } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

/** Rueda (o trota) desde parado: a 1,2 s pide `v` y `turn` durante `secs`. */
function run(v: number, turn: number, secs: number, terrain: TerrainPiece[] = FLAT, gait?: 'trote') {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, terrain });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  let body: string | null = null, walked = false, share = 0.5, minShare = 1, light = 0, n = 0, shoulder = 0;
  const start = gait ? 2.5 : 1.2;
  for (let i = 0; i < (start + secs) * 480; i++) {
    const t = i / 480;
    if (gait && t > 1 && !walked) walked = m.toWalk(t, gait);
    m.v = t > start ? v : 0;
    m.turn = t > start ? turn : 0;
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (i % 24 !== 0) continue;
    const s = sim.state();
    const bc = s.contacts.find((c) => c.role !== 'rueda');
    if (bc && !body) body = bc.link;
    if (t < start + 1) continue;
    for (const j of s.joints) if (j.id.startsWith('hombro-alabeo')) shoulder = Math.max(shoulder, Math.abs(j.tau) / ACTUATORS.M.peak);
    // Reparto entre lados (filtrado 0,1 s) y muestras con alguna rueda casi sin carga.
    const L = CORNERS.map((c) => s.loads[c] ?? 0);
    const tot = L.reduce((a, b) => a + b, 0);
    if (m.stage !== 'cuatro' || tot < 50) continue;
    share += (Math.min(L[0] + L[2], L[1] + L[3]) / tot - share) * 0.5;
    minShare = Math.min(minShare, share);
    if (Math.min(...L) < 5) light++;
    n++;
  }
  const q = sim.state().truth.base.q;
  console.log('curva', v, turn, gait ?? 'ruedas', 'reparto', minShare.toFixed(2), 'sin carga', (light / Math.max(1, n)).toFixed(3), 'hombro', shoulder.toFixed(2), 'rumbo', ((heading(new THREE.Quaternion(q.x, q.y, q.z, q.w)) * 180) / Math.PI).toFixed(1), body ?? '');
  return { m, body, minShare, light: light / Math.max(1, n), shoulder, yaw: heading(new THREE.Quaternion(q.x, q.y, q.z, q.w)) };
}

/** Cuesta de 15° ancha (28 m), para dar vueltas sobre ella sin salirse por el lado. */
const WIDE_HILL = hill(15, 0.8, 2, 1, 'hormigon', 14);

describe('Equilibrio en curva', () => {
  it('a 1,2 m/s girando a la derecha no se levanta ningún lado', () => {
    const r = run(1.2, -0.8, 12);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('cuatro');
    // Medido: el lado más descargado lleva el 29 % del peso como poco; una rueda sin carga el 1,4 % del
    // tiempo (antes: 1 % y 27 %).
    expect(r.minShare).toBeGreaterThan(0.2);
    expect(r.light).toBeLessThan(0.05);
  }, 900_000);

  it('recto a 1,2 m/s los brazos no se cierran y no se desvía', () => {
    const r = run(1.2, 0, 12);
    expect(r.body).toBeNull();
    // Medido: 28 % del par de pico en el alabeo del hombro como mucho (antes, 90 % a los 6 s; la zona
    // muerta de 0,5 cm deja algo de carga) y 0,6° de desvío en 13 m (antes oscilaba ±13°).
    expect(r.shoulder).toBeLessThan(0.45);
    expect(Math.abs(r.yaw)).toBeLessThan((5 * Math.PI) / 180);
  }, 900_000);

  it('despacio y muy cerrado (0,3 m/s, −0,8 rad/s), hacia los dos lados', () => {
    for (const w of [-0.8, 0.8]) {
      const r = run(0.3, w, 12);
      expect(r.body).toBeNull();
      // Medido: 20–21 % como poco, una rueda sin carga el 2–3 % del tiempo (antes: 11 % y 29 %).
      expect(r.minShare).toBeGreaterThan(0.12);
      expect(r.light).toBeLessThan(0.1);
    }
  }, 900_000);

  it('da vueltas sobre una cuesta de 15° a 1,2 m/s sin volcar', () => {
    // Antes volcaba a los 8,5 s: el brazo de fuera cedía. Ahora no vuelca, pero va justo: una rueda sin
    // carga el 15 % del tiempo y el alabeo del hombro llega a su par de pico en algún momento.
    const r = run(1.2, -0.8, 12, WIDE_HILL);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('cuatro');
    // Medido: 21 % como poco.
    expect(r.minShare).toBeGreaterThan(0.1);
  }, 900_000);

  it('trotando, gira sobre la cuesta sin tocar el suelo', () => {
    const r = run(0.3, -0.4, 10, WIDE_HILL, 'trote');
    expect(r.m.trot).toBeTruthy();
    expect(r.body).toBeNull();
  }, 900_000);
});
