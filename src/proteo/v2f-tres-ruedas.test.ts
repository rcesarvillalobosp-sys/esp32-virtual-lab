/**
 * Proteo v2: tres ruedas. Levanta una extremidad (mano o pie) y sigue rodando sobre las otras tres, también
 * en marcha; luego la baja y vuelve a cuatro ruedas.
 *
 * Antes de levantarla recoloca con un paso cada rueda de apoyo que lo necesite (con las otras tres
 * apoyadas). Así el centro de masa queda dentro del triángulo de apoyo. Los límites antivuelco del control
 * de las ruedas salen de ese triángulo.
 *
 * El banco mide con la verdad del simulador; el robot solo recibe `sim.sensors()`. Los umbrales tienen al
 * lado el valor medido.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { initPhysics, ProteoSim } from './sim';
import { ACTUATORS } from './model';
import { CORNERS, FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { heading } from './worldmap';
import { threeStance } from './tripod';
import { wheelPose } from './limbik';

beforeAll(async () => {
  await initPhysics();
});

const A0 = new THREE.Quaternion(FOUR_SUSP.attitude.x, FOUR_SUSP.attitude.y, FOUR_SUSP.attitude.z, FOUR_SUSP.attitude.w);

/** Rueda desde 1,2 s a `v`; a 1,5 s levanta `limb`; de 5 a 10 s gira `turn`; a los 12 s la baja. */
function run(limb: number, v: number, turn: number) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6 });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  let body: string | null = null,
    up = false,
    down = false,
    liftedLoad = 0,
    shoulder = 0,
    spread = 0,
    x0 = 0;
  for (let i = 0; i < 16 * 480; i++) {
    const t = i / 480;
    m.v = t > 1.2 ? v : 0;
    m.turn = t > 5 && t < 10 ? turn : 0;
    if (t > 1.5 && !up) up = m.toThree(t, limb);
    if (t > 12 && !down && m.three && !m.three.steps.length) down = m.toFourFromThree(t);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (i % 24) continue;
    const s = sim.state();
    const bc = s.contacts.find((c) => c.role !== 'rueda');
    if (bc && !body) body = `${bc.link} a los ${t.toFixed(1)} s`;
    if (t < 1.5) x0 = s.truth.base.p.x;
    // Ya sobre tres ruedas, quieta la postura.
    if (m.stage === 'tres' && m.three && !m.three.steps.length && !down) {
      liftedLoad = Math.max(liftedLoad, s.loads[CORNERS[limb]] ?? 0);
      for (const j of s.joints) if (j.id.startsWith('hombro-alabeo')) shoulder = Math.max(shoulder, Math.abs(j.tau) / ACTUATORS.M.peak);
      const enc = Object.fromEntries(s.joints.map((j) => [j.id, j.q]));
      spread = Math.max(spread, ...['rueda-mano-izq', 'rueda-mano-der'].map((c) => Math.abs(wheelPose(c, enc, A0).p.z)));
    }
  }
  const s = sim.state(), q = s.truth.base.q;
  const r = { m, body, up, down, liftedLoad, shoulder, spread, dist: Math.hypot(s.truth.base.p.x - x0, s.truth.base.p.z), yaw: heading(new THREE.Quaternion(q.x, q.y, q.z, q.w)) };
  console.log('tres ruedas', CORNERS[limb], v, turn, JSON.stringify({ body, liftedLoad: +liftedLoad.toFixed(1), shoulder: +shoulder.toFixed(2), spread: +spread.toFixed(3), yaw: +((r.yaw * 180) / Math.PI).toFixed(0), stage: m.stage, dist: +r.dist.toFixed(2) }));
  return r;
}

describe('Tres ruedas', () => {
  it('hay postura para cada extremidad, con el centro de masa dentro del triángulo y pasos seguros', () => {
    for (let i = 0; i < 4; i++) {
      const st = threeStance(i)!;
      expect(st).not.toBeNull();
      // Medido: manos 3,4 cm de margen y 3,4 cm en el peor paso; pies 7,6 cm, sin pasos.
      expect(st.margin).toBeGreaterThan(0.02);
      expect(st.stepMargin).toBeGreaterThan(0.015);
      expect(st.moves.length).toBe(i < 2 ? 2 : 0);
    }
  });

  it('con una mano levantada rueda a 0,8 m/s, gira y vuelve a cuatro ruedas', () => {
    const r = run(0, 0.8, 0.5);
    expect(r.up && r.down).toBe(true);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('cuatro');
    // La rueda levantada no toca (medido, 2 N como mucho, ruido de la célula) y da casi media vuelta.
    expect(r.liftedLoad).toBeLessThan(5);
    expect(Math.abs(r.yaw)).toBeGreaterThan((120 * Math.PI) / 180);
  }, 900_000);

  it('levanta la otra mano parado y despacio, y gira hacia el otro lado', () => {
    const r = run(1, 0.3, -0.3);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('cuatro');
    expect(r.liftedLoad).toBeLessThan(5);
  }, 900_000);

  it('con un pie levantado rueda a 1 m/s girando, y las manos no se abren', () => {
    const r = run(3, 1, -0.5);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('cuatro');
    // Antes de corregirlas, las manos se abrían de ±23 a ±47 cm en 6 m y un brazo cedía. Medido: ±28 cm
    // como mucho y el alabeo del hombro al 88 % de su par de pico (va justo).
    expect(r.spread).toBeLessThan(0.3);
    expect(r.shoulder).toBeLessThan(1);
  }, 900_000);

  it('con un pie levantado rueda recto a 0,8 m/s', () => {
    const r = run(2, 0.8, 0);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('cuatro');
    // Medido: unos 11 m (antes de corregir las manos, el brazo cedía a los 6,5 m).
    expect(r.dist).toBeGreaterThan(9);
  }, 900_000);
});
