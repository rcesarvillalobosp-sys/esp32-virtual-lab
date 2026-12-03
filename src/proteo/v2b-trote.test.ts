/**
 * Proteo v2, paso B: trote a cuatro patas (parejas en diagonal), con las ruedas de apoyo bloqueadas.
 *
 * El banco mide con la verdad del simulador; el trote solo recibe `sim.sensors()` y la orientación
 * estimada. Los umbrales tienen al lado el valor medido.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { initPhysics, ProteoSim } from './sim';
import { ACTUATORS, JOINTS } from './model';
import { FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { heading } from './worldmap';

beforeAll(async () => {
  await initPhysics();
});

const quat = (q: { x: number; y: number; z: number; w: number }) => new THREE.Quaternion(q.x, q.y, q.z, q.w);
const A0 = quat(FOUR_SUSP.attitude);
/** Inclinación respecto a la postura de cuatro ruedas, sin contar el rumbo (rad). */
const tilt = (q: THREE.Quaternion) => new THREE.Vector3(0, 1, 0).applyQuaternion(A0.clone().invert()).applyQuaternion(q).angleTo(new THREE.Vector3(0, 1, 0));
const PEAK = Object.fromEntries(JOINTS.map((j) => [j.id, ACTUATORS[j.actuator].peak]));

/**
 * Cuatro ruedas, a 1 s pide andar con `gait`. `drive(m, t, tWalk)` pone v y giro (tWalk: cuando la
 * marcha está ya en marcha). Mide recorrido, inclinación, contactos del cuerpo y par.
 */
function run(secs: number, gait: 'gateo' | 'trote', drive: (m: ProteoModes, t: number, t0: number) => void) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6 });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  let t0 = -1, maxTilt = 0, maxTau = 0, sat = 0, n = 0, body: string | null = null;
  let p0: THREE.Vector3 | null = null, yaw0 = 0;
  for (let i = 0; i < secs * 480; i++) {
    const t = i / 480;
    if (i === 480) m.toWalk(t, gait);
    const going = gait === 'trote' ? !!m.trot : m.stage === 'andar' && !!m.crawl?.settled;
    if (going && t0 < 0) t0 = t;
    if (t0 >= 0) drive(m, t, t0);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (i % 24 === 0) {
      const s = sim.state();
      const bc = s.contacts.find((c) => c.role !== 'rueda');
      if (bc && !body) body = bc.link;
      if (t0 >= 0 && m.stage === 'andar') {
        const q = quat(s.truth.base.q);
        if (!p0) {
          p0 = new THREE.Vector3(s.truth.base.p.x, 0, s.truth.base.p.z);
          yaw0 = heading(q);
        }
        maxTilt = Math.max(maxTilt, tilt(q));
        for (const j of s.joints) {
          if (!(j.id in PEAK) || JOINTS.find((k) => k.id === j.id)!.wheel) continue;
          maxTau = Math.max(maxTau, Math.abs(j.tau) / PEAK[j.id]);
          n++;
          if (j.saturated) sat++;
        }
      }
    }
  }
  const s = sim.state();
  const q = quat(s.truth.base.q);
  return {
    m,
    t0,
    dist: p0 ? Math.hypot(s.truth.base.p.x - p0.x, s.truth.base.p.z - p0.z) : 0,
    dx: p0 ? s.truth.base.p.x - p0.x : 0,
    dz: p0 ? s.truth.base.p.z - p0.z : 0,
    yaw: heading(q) - yaw0,
    maxTilt,
    maxTau,
    sat: sat / Math.max(1, n),
    body,
  };
}

describe('Paso B: trote', () => {
  it('trota a 0,3 m/s en llano, recto, sin tocar el suelo con el cuerpo', () => {
    // 8 s pidiendo 0,3 m/s (con 1 s de rampa).
    const r = run(22, 'trote', (m, t, t0) => (m.v = t > t0 + 1 && t < t0 + 9 ? 0.3 : 0));
    expect(r.t0).toBeGreaterThan(0);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('andar');
    // Medido: 3,5 m hacia delante (con la rampa de bajada) y 7 cm de lado.
    expect(r.dx).toBeGreaterThan(2.2);
    expect(Math.abs(r.dz)).toBeLessThan(0.15);
    // Medido: 7° como mucho (al arrancar), pico del 94 % del par, sin saturar.
    expect(r.maxTilt).toBeLessThan((10 * Math.PI) / 180);
    expect(r.maxTau).toBeLessThanOrEqual(1);
    expect(r.sat).toBeLessThan(0.02);
  }, 900_000);

  it('es al menos cinco veces más rápido que el gateo (medido: unas 14)', () => {
    const v = 0.3;
    const trot = run(20, 'trote', (m, t, t0) => (m.v = t > t0 + 1 ? v : 0));
    const crawl = run(20, 'gateo', (m) => (m.v = v));
    const rate = (r: typeof trot) => r.dx / (20 - r.t0);
    console.log('trote', trot.dx.toFixed(2), 'm; gateo', crawl.dx.toFixed(2), 'm', (rate(trot) / rate(crawl)).toFixed(1));
    expect(crawl.body).toBeNull();
    expect(rate(trot)).toBeGreaterThan(5 * rate(crawl));
  }, 900_000);

  it('gira con el giro pedido', () => {
    // 12 s: unos 170°, sin dar la vuelta entera (el ángulo se compara envuelto en ±180°). Al pasar por
    // 180° se cayó una vez: la conversión de la orientación a ángulos daba la vuelta larga.
    const r = run(12, 'trote', (m, t, t0) => {
      m.v = t > t0 + 1 ? 0.2 : 0;
      m.turn = t > t0 + 1 ? 0.3 : 0;
    });
    expect(r.body).toBeNull();
    // Medido: 142° en unos 10 s, con 0,3 rad/s pedidos.
    const deg = (Math.atan2(Math.sin(r.yaw), Math.cos(r.yaw)) * 180) / Math.PI;
    console.log('giro', deg.toFixed(0), '°');
    expect(Math.abs(deg)).toBeGreaterThan(60);
  }, 900_000);

  it('se para y vuelve a cuatro ruedas sin tocar el suelo', () => {
    let asked = false;
    const r = run(32, 'trote', (m, t, t0) => {
      m.v = t > t0 + 1 && t < t0 + 6 ? 0.2 : 0;
      if (t > t0 + 8 && !asked) asked = m.toWheels();
    });
    expect(asked).toBe(true);
    expect(r.m.stage).toBe('cuatro');
    expect(r.body).toBeNull();
    expect(r.dx).toBeGreaterThan(0.8);
  }, 900_000);
});
