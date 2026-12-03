/**
 * Proteo v2: correr a cuatro patas. El trote pasa de 0,3 a 0,8 m/s: el medio ciclo baja de 0,3 a 0,2 s
 * cuanto más corre, frena más fuerte de lo que acelera, y si el cuerpo se frena de golpe (tropieza) el
 * plan no sigue corriendo sin él.
 *
 * El banco mide con la verdad del simulador; el robot solo recibe `sim.sensors()`. Los umbrales tienen
 * al lado el valor medido.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { initPhysics, ProteoSim } from './sim';
import { JOINTS } from './model';
import { FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { heading } from './worldmap';
import { FLAT, hill, type TerrainPiece } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

interface Plan {
  /** Cuándo pide trotar (s), y desde cuándo y hasta cuándo pide `v` y `turn`. */
  walkAt?: number;
  from?: number;
  until?: number;
  v: number;
  turn?: number;
  /** Cuándo pide volver a rodar (s). */
  wheelsAt?: number;
}

function run(secs: number, plan: Plan, terrain: TerrainPiece[] = FLAT) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, terrain });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  const { walkAt = 1, from = 2, until = Infinity, v, turn = 0, wheelsAt = Infinity } = plan;
  let body: string | null = null, walked = false, back = false, sat = 0, n = 0;
  const xs: { t: number; x: number }[] = [];
  for (let i = 0; i < secs * 480; i++) {
    const t = i / 480;
    if (t > walkAt && !walked) walked = m.toWalk(t, 'trote');
    if (t > wheelsAt && !back && m.trot) back = m.toWheels();
    m.v = t > from && t < until ? v : 0;
    m.turn = t > from && t < until ? turn : 0;
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (i % 24) continue;
    const s = sim.state();
    const bc = s.contacts.find((c) => c.role !== 'rueda');
    if (bc && !body) body = bc.link;
    xs.push({ t, x: s.truth.base.p.x });
    for (const j of s.joints) {
      const d = JOINTS.find((k) => k.id === j.id);
      if (!d || d.wheel) continue;
      n++;
      if (j.saturated) sat++;
    }
  }
  const s = sim.state(), q = s.truth.base.q;
  /** Velocidad media hacia delante entre `a` y `b` (s). */
  const speed = (a: number, b: number) => {
    const pa = xs.find((p) => p.t >= a)!, pb = [...xs].reverse().find((p) => p.t <= b)!;
    return (pb.x - pa.x) / (pb.t - pa.t);
  };
  console.log('correr', JSON.stringify(plan), 'm/s por segundo:', Array.from({ length: Math.floor(secs) - 2 }, (_, k) => speed(k + 2, k + 3).toFixed(2)).join(' '), body ?? '');
  return { m, body, speed, sat: sat / Math.max(1, n), x: s.truth.base.p.x, yaw: heading(new THREE.Quaternion(q.x, q.y, q.z, q.w)), walked, back };
}

describe('Correr a cuatro patas', () => {
  it('trota a 0,8 m/s en llano sin tocar el suelo con el cuerpo', () => {
    const r = run(14, { v: 0.8 });
    expect(r.body).toBeNull();
    expect(r.m.trot).toBeTruthy();
    // Medido: 0,84 m/s de 7 a 14 s (antes, 0,3 como mucho), con un 0,5 % de muestras al límite de par.
    expect(r.speed(7, 14)).toBeGreaterThan(0.7);
    expect(r.sat).toBeLessThan(0.02);
  }, 900_000);

  it('gira corriendo', () => {
    const r = run(14, { v: 0.8, turn: -0.4 });
    expect(r.body).toBeNull();
    expect(r.m.trot).toBeTruthy();
    // Medido: unos 104° de rumbo al final (vuelta y media, envuelto en ±180°).
    expect(Math.abs(r.yaw)).toBeGreaterThan((30 * Math.PI) / 180);
  }, 900_000);

  it('frena desde 0,8 m/s sin caer', () => {
    const r = run(14, { v: 0.8, until: 9 });
    expect(r.body).toBeNull();
    // Medido: parado en menos de 2 s.
    expect(Math.abs(r.speed(12, 14))).toBeLessThan(0.08);
  }, 900_000);

  it('cambia de ruedas a trote y de trote a ruedas a 0,8 m/s', () => {
    const r = run(14, { walkAt: 5, from: 0.8, v: 0.8, wheelsAt: 10 });
    expect(r.walked).toBe(true);
    expect(r.back).toBe(true);
    expect(r.m.stage).toBe('cuatro');
    expect(r.body).toBeNull();
    // De ruedas a trote, el cambio de postura se hace rodando a 0,3 m/s como mucho (más deprisa, el torso
    // tocaba el suelo): medido, baja a 0,26 m/s y a los 3 s vuelve a 0,78. De trote a ruedas no frena:
    // 0,79 m/s.
    expect(Math.min(...[5, 6, 7].map((a) => r.speed(a, a + 1)))).toBeGreaterThan(0.15);
    expect(r.speed(8, 9)).toBeGreaterThan(0.6);
    expect(r.speed(12, 13)).toBeGreaterThan(0.7);
  }, 900_000);

  it('corriendo llega a una colina de 15° y la cruza: frena al tropezar con la rampa', () => {
    // Rampa en x = 3. Antes de frenar al tropezar, volcaba en cuanto los pies daban con ella.
    const r = run(18, { v: 0.8 }, hill(15, 3, 2, 1, 'hormigon', 6));
    expect(r.body).toBeNull();
    // Medido: x = 8,1 a los 18 s (la colina acaba en 7,9).
    expect(r.x).toBeGreaterThan(3 + 4 * Math.cos((15 * Math.PI) / 180) + 1);
  }, 900_000);
});
