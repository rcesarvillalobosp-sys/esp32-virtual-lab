/**
 * Fase 3 de Proteo: motores (energía y temperatura), ruedas (conducción, orientación, freno,
 * deslizamiento y tracción) y terreno con distintos agarres y rampas.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ACTUATORS, JOINT } from './model';
import { driverStep, newActuator, torqueLimit } from './actuators';
import { AMBIENT, Battery, BATTERY, electric, T_MAX } from './power';
import { initPhysics, ProteoSim } from './sim';
import { fourWheels } from './poses';
import { WheelDrive } from './wheels';
import { testTrack } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

const yawOf = (q: { x: number; y: number; z: number; w: number }) => new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w), 'YXZ').y;

/** Pone a Proteo en cuatro ruedas, conduce y devuelve las medidas. */
function drive(opts: { terrain?: ReturnType<typeof testTrack>; x?: number; z?: number }, plan: { v: number; turn: number; secs: number; tcs?: boolean; steer?: boolean; brusco?: boolean }) {
  const f = fourWheels();
  const sim = new ProteoSim({ q: f.q, attitude: f.attitude, ...opts });
  sim.holdPose(f.q);
  const d = new WheelDrive();
  d.posture = f.q;
  d.tcs = plan.tcs ?? true;
  d.steering = plan.steer ?? true;
  d.antiTip = !plan.brusco;
  // Quieto 0,6 s: el estimador de orientación arranca y calibra el giróscopo (como al encender el robot).
  for (let i = 0; i < 0.6 * 480; i++) {
    if (i % 2 === 0) d.est.update(sim.imu, 2 / 480);
    sim.step();
  }
  const s0 = sim.state();
  d.drive(plan.v, plan.turn);
  let slipSum = 0,
    slipMax = 0,
    n = 0;
  const steps = Math.round(plan.secs * 480);
  for (let i = 0; i < steps; i++) {
    if (i % 2 === 0) {
      const s = sim.state();
      d.update(sim, s, 2 / 480);
      for (const w of s.truth.wheels) {
        slipSum += Math.abs(w.slip);
        slipMax = Math.max(slipMax, Math.abs(w.slip));
        n++;
      }
    }
    sim.step();
  }
  const s = sim.state();
  const r = {
    sim,
    d,
    s0,
    s,
    dist: Math.hypot(s.truth.base.p.x - s0.truth.base.p.x, s.truth.base.p.z - s0.truth.base.p.z),
    yaw: yawOf(s.truth.base.q) - yawOf(s0.truth.base.q),
    energy: s.battery.usedWh - s0.battery.usedWh,
    slipMean: slipSum / n,
    slipMax,
  };
  return r;
}

describe('motores: energía y temperatura', () => {
  it('con su par continuo, el bobinado tiende a 100 °C y no lo pasa', () => {
    const j = JOINT.get('rodilla-der')!;
    const a = ACTUATORS.G;
    const st = newActuator(j, 0);
    st.command = { q: 0, dq: 0, tau: a.continuous, kp: 0, kd: 0 };
    const el = electric('G');
    for (let t = 0; t < 3000; t += 0.01) driverStep(st, a, 0, 0, 0.01, el);
    expect(st.temp).toBeGreaterThan(T_MAX - 1);
    expect(st.temp).toBeLessThanOrEqual(T_MAX + 1e-6);
    // Parado, toda la potencia es calor: P = I²·R.
    expect(st.power).toBeCloseTo((a.continuous / (a.kt * a.ratio)) ** 2 * el.R, 6);
  });

  it('caliente, el driver solo deja el par continuo', () => {
    const a = ACTUATORS.G;
    expect(torqueLimit(a, 0, 1, 1, 0)).toBe(a.continuous);
    const st = newActuator(JOINT.get('rodilla-der')!, 0);
    st.temp = T_MAX;
    st.command = { q: 0, dq: 0, tau: 100, kp: 0, kd: 0 };
    driverStep(st, a, 0, 0, 0.001, electric('G'));
    expect(st.tau).toBeCloseTo(a.continuous, 6);
    expect(st.saturated).toBe(true);
  });

  it('batería: la energía entregada cuadra con su capacidad y corta por tensión baja', () => {
    const b = new Battery(1);
    let t = 0;
    while (!b.s.cutoff && t < 7200) {
      b.step(200, 1);
      t++;
    }
    expect(b.s.cutoff).toBe(true);
    // 6S × 3,7 V × 8 Ah ≈ 178 Wh; algo menos sale útil por las pérdidas internas.
    expect(b.s.usedWh).toBeGreaterThan(140);
    expect(b.s.usedWh).toBeLessThan(180);
    expect(b.s.voltage).toBeLessThan(BATTERY.cutoffCell * BATTERY.cells + 0.5);
  });

  it('el robot en reposo gasta su consumo fijo y los motores se calientan poco', () => {
    const f = fourWheels();
    const sim = new ProteoSim({ q: f.q, attitude: f.attitude });
    sim.holdPose(f.q);
    sim.run(3);
    const s = sim.state();
    expect(s.battery.power).toBeGreaterThan(s.basePower);
    expect(s.battery.power).toBeLessThan(s.basePower + 40);
    for (const j of s.joints) expect(j.temp).toBeLessThan(AMBIENT + 2);
    sim.dispose();
  });
});

describe('ruedas: conducción en cuatro ruedas', () => {
  it('va recto a la velocidad pedida y lo estima sin la verdad del simulador', () => {
    const r = drive({}, { v: 1, turn: 0, secs: 3 });
    const vReal = Math.hypot(r.s.truth.comVel.x, r.s.truth.comVel.z);
    expect(vReal).toBeGreaterThan(0.93);
    expect(vReal).toBeLessThan(1.05);
    expect(Math.abs(r.d.vEst - vReal)).toBeLessThan(0.05);
    expect(Math.abs(r.yaw)).toBeLessThan(0.05);
    expect(r.slipMean).toBeLessThan(0.05);
    r.sim.dispose();
  });

  it('orientando las ruedas con las juntas gira lo pedido y gasta menos que derrapando', () => {
    const steer = drive({}, { v: 0.5, turn: 0.5, secs: 3 });
    const skid = drive({}, { v: 0.5, turn: 0.5, secs: 3, steer: false });
    // Pedido: 0,5 rad/s × 3 s = 86°.
    expect(steer.yaw).toBeGreaterThan(0.85 * 1.5);
    expect(steer.yaw).toBeLessThan(1.1 * 1.5);
    expect(Math.abs(steer.d.wEst - 0.5)).toBeLessThan(0.05);
    // Derrapando gira menos (con el lazo del giróscopo, ≈ 58 % de lo pedido; antes del lazo, < 40 %).
    expect(skid.yaw).toBeLessThan(0.7 * steer.yaw);
    expect(steer.energy).toBeLessThan(0.5 * skid.energy);
    steer.sim.dispose();
    skid.sim.dispose();
  });

  it('gira sobre sí mismo, aunque más despacio de lo pedido (las piernas orientan poco)', () => {
    const r = drive({}, { v: 0, turn: 1, secs: 3 });
    // Con cabeza giraba ≈ 88°. Sin cabeza y con el control de tracción más fuerte (corta al 60 %),
    // ≈ 41° (sin control de tracción, ≈ 54°): girar en el sitio arrastra las ruedas y depende mucho
    // del reparto de peso. Se pide > 30°.
    console.log('giro sobre sí mismo en 3 s:', ((r.yaw * 180) / Math.PI).toFixed(0), '°');
    // Con las ruedas de 17 cm el giro en el sitio se limita a 0,3 rad/s (Fase 11) y sale ≈ 34°.
    expect(r.yaw).toBeGreaterThan((30 * Math.PI) / 180);
    expect(r.dist).toBeLessThan(0.3);
    r.sim.dispose();
  });

  it('sube la rampa de 10°, frena en ella y sin freno vuelve a caer', () => {
    const T = testTrack();
    const up = drive({ terrain: T, x: 0.4, z: 1.5 }, { v: 0.6, turn: 0, secs: 2.5 });
    expect(up.s.truth.base.p.y - up.s0.truth.base.p.y).toBeGreaterThan(0.08);
    const at = (sim: ProteoSim) => sim.state().truth.base.p;
    // Freno.
    up.d.brake();
    for (let i = 0; i < 480 * 0.5; i++) {
      if (i % 2 === 0) up.d.update(up.sim, up.sim.state(), 2 / 480);
      up.sim.step();
    }
    const p0 = at(up.sim);
    for (let i = 0; i < 480 * 2; i++) {
      if (i % 2 === 0) up.d.update(up.sim, up.sim.state(), 2 / 480);
      up.sim.step();
    }
    const p1 = at(up.sim);
    expect(Math.hypot(p1.x - p0.x, p1.z - p0.z)).toBeLessThan(0.01);
    // Ruedas libres: rueda hacia abajo.
    up.d.release();
    for (let i = 0; i < 480 * 2; i++) {
      if (i % 2 === 0) up.d.update(up.sim, up.sim.state(), 2 / 480);
      up.sim.step();
    }
    expect(p1.x - at(up.sim).x).toBeGreaterThan(0.1);
    up.sim.dispose();
  });

  it('frena desde 1,2 m/s sin volcar: el antivuelco limita la deceleración', () => {
    const r = drive({}, { v: 1.2, turn: 0, secs: 3 });
    const up0 = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.s.truth.base.q.x, r.s.truth.base.q.y, r.s.truth.base.q.z, r.s.truth.base.q.w));
    r.d.brake();
    let minWheels = 4,
      maxTilt = 0,
      t = 0;
    for (let i = 0; i < 480 * 2.5; i++) {
      if (i % 2 === 0) {
        const s = r.sim.state();
        r.d.update(r.sim, s, 2 / 480);
        minWheels = Math.min(minWheels, s.contacts.filter((c) => c.role === 'rueda').length);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(s.truth.base.q.x, s.truth.base.q.y, s.truth.base.q.z, s.truth.base.q.w));
        maxTilt = Math.max(maxTilt, up.angleTo(up0));
        if (!r.d.holding) t = s.t;
      }
      r.sim.step();
    }
    expect(minWheels).toBe(4);
    expect(maxTilt).toBeLessThan((5 * Math.PI) / 180);
    expect(r.d.holding).toBe(true);
    expect(Math.hypot(r.sim.state().truth.comVel.x, r.sim.state().truth.comVel.z)).toBeLessThan(0.02);
    // Para con la deceleración limitada (unos 2–4 m/s²): en menos de un segundo.
    expect(t - r.s.t).toBeLessThan(1);
    r.sim.dispose();
  });

  it('en hielo, con la rampa antivuelco, el deslizamiento queda acotado y avanza', () => {
    const T = testTrack();
    const r = drive({ terrain: T, x: 1.2 }, { v: 1, turn: 0, secs: 3 });
    expect(r.s.truth.wheels.some((w) => w.surface === 'hielo')).toBe(true);
    expect(r.slipMax).toBeLessThan(0.7);
    expect(r.dist).toBeGreaterThan(2);
    r.sim.dispose();
  });

  it('con una orden brusca (sin rampa) patina; el control de tracción lo detecta y lo reduce', () => {
    const T = testTrack();
    const withTcs = drive({ terrain: T, x: 1.2 }, { v: 1, turn: 0, secs: 3, brusco: true });
    const noTcs = drive({ terrain: T, x: 1.2 }, { v: 1, turn: 0, secs: 3, brusco: true, tcs: false });
    expect(withTcs.d.slipTime).toBeGreaterThan(0);
    expect(noTcs.slipMax).toBeGreaterThan(0.7);
    expect(withTcs.slipMax).toBeLessThan(0.7 * noTcs.slipMax);
    expect(withTcs.energy).toBeLessThan(noTcs.energy);
    withTcs.sim.dispose();
    noTcs.sim.dispose();
  });

  it('es determinista', () => {
    const a = drive({}, { v: 0.8, turn: 0.3, secs: 1 });
    const b = drive({}, { v: 0.8, turn: 0.3, secs: 1 });
    expect(JSON.stringify(a.s.truth.base)).toBe(JSON.stringify(b.s.truth.base));
    a.sim.dispose();
    b.sim.dispose();
  });
});
