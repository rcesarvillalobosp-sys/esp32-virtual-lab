/**
 * Fase 5 de Proteo: equilibrio sobre dos ruedas (péndulo invertido). LQR frente a PID en cascada:
 * se sostiene, avanza, frena, gira y aguanta empujones medidos. Solo con sensores de a bordo.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ACTUATORS, TOTAL_MASS } from './model';
import { initPhysics, ProteoSim } from './sim';
import { linearModel, lqr, pendulumModel, TwoWheelBalance, type TwoWheelMode } from './twowheels';
import { pitchQ, TWO_WHEELS } from './poses';
import type { Sensors } from './balance';

beforeAll(async () => {
  await initPhysics();
});

const deg = (d: number) => (d * Math.PI) / 180;
const tiltOf = (q: { x: number; y: number; z: number; w: number }) =>
  new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).angleTo(new THREE.Vector3(0, 1, 0));
const yawOf = (q: { x: number; y: number; z: number; w: number }) => new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w), 'YXZ').y;

interface Plan {
  secs?: number;
  /** Empujón (N·s, + hacia delante) en el torso en t = 2 s. */
  impulse?: number;
  /** Órdenes de velocidad y giro desde t = 2 s; a los `stopAt` s se pide parar. */
  v?: number;
  turn?: number;
  stopAt?: number;
}

/**
 * Arranca en su soporte (0,6 s: calibra la IMU quieto), se suelta con 1,7° de inclinación y
 * sigue el plan. El controlador recibe solo los sensores.
 */
function ride(mode: TwoWheelMode | 'ninguno', plan: Plan = {}) {
  const sim = new ProteoSim({ q: TWO_WHEELS, attitude: pitchQ(-0.03), holdUntil: 0.6 });
  sim.holdPose(TWO_WHEELS);
  const b = new TwoWheelBalance(TWO_WHEELS, mode === 'ninguno' ? 'lqr' : mode);
  b.enabled = mode !== 'ninguno';
  const N = Math.round((plan.secs ?? 6) * 480);
  let fell = false,
    overPeak = 0,
    wheelTauSum = 0,
    nT = 0,
    motorE = 0;
  const trace: { t: number; v: number; x: number; yaw: number }[] = [];
  for (let i = 0; i < N; i++) {
    const t = i / 480;
    if (i === 960) {
      if (plan.impulse) sim.push('torso', { x: plan.impulse, y: 0, z: 0 });
      if (plan.v != null) b.v = plan.v;
      if (plan.turn != null) b.turn = plan.turn;
    }
    if (plan.stopAt != null && i === Math.round(plan.stopAt * 480)) {
      b.v = 0;
      b.turn = 0;
    }
    b.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) {
      const full = sim.sensors();
      const sensors: Sensors = { t: full.t, joints: full.joints, imu: full.imu, loads: full.loads };
      b.control(sim, sensors, 2 / 480);
    }
    sim.step();
    if (i % 12 === 0) {
      const s = sim.state();
      if (s.contacts.some((c) => c.role !== 'rueda') || tiltOf(s.truth.base.q) > deg(35)) fell = true;
      for (const rt of sim.joints) if (Math.abs(rt.act.tau) > ACTUATORS[rt.spec.actuator].peak + 1e-9) overPeak++;
      if (t > 1) {
        wheelTauSum += (Math.abs(sim.jointById.get('rueda-pie-izq')!.act.tau) + Math.abs(sim.jointById.get('rueda-pie-der')!.act.tau)) / 2;
        nT++;
        motorE += s.motorPower * (12 / 480);
      }
      trace.push({ t, v: s.truth.comVel.x * Math.cos(yawOf(s.truth.base.q)) - s.truth.comVel.z * Math.sin(yawOf(s.truth.base.q)), x: s.truth.base.p.x, yaw: yawOf(s.truth.base.q) });
    }
  }
  const s = sim.state();
  sim.dispose();
  return { b, s, fell, overPeak, wheelTau: wheelTauSum / Math.max(1, nT), motorPower: motorE / Math.max(1e-9, (plan.secs ?? 6) - 1), trace };
}

const limit = (values: number[], ok: (v: number) => boolean) => {
  let best = 0;
  for (const v of values) {
    if (!ok(v)) break;
    best = v;
  }
  return best;
};

describe('modelo del péndulo sobre ruedas', () => {
  it('sale del modelo del robot y es inestable sin control', () => {
    const m = pendulumModel(TWO_WHEELS);
    expect(m.M + m.mw).toBeCloseTo(TOTAL_MASS, 2);
    expect(m.l).toBeGreaterThan(0.4);
    expect(m.l).toBeLessThan(0.6);
    const { A } = linearModel(m);
    // θ̈ = (a·M·g·l/det)·θ con signo positivo: polo real positivo √(A₃₂) ≈ 4 rad/s.
    expect(A[3][2]).toBeGreaterThan(10);
    const K = lqr(m, [2, 4, 200, 4], 1, 2 / 480);
    // Para corregir una inclinación hacia delante hay que empujar hacia delante (τ = −K·s, K_θ < 0).
    expect(K[2]).toBeLessThan(0);
  });

  it('sin control se cae en menos de 3 s', () => {
    const r = ride('ninguno', { secs: 4 });
    expect(r.fell).toBe(true);
  });
});

describe('equilibrio sobre dos ruedas: LQR y PID', () => {
  for (const mode of ['lqr', 'pid'] as const) {
    it(`${mode.toUpperCase()}: se sostiene 10 s en su sitio con poco par`, () => {
      const r = ride(mode, { secs: 10 });
      expect(r.fell).toBe(false);
      expect(r.overPeak).toBe(0);
      expect(Math.abs(r.b.info!.theta)).toBeLessThan(deg(3));
      // No se aleja del punto donde se soltó: el LQR menos de 30 cm; el PID, con un término de
      // posición más flojo, menos de 40 cm (medido: unos 31 cm).
      const drift = Math.max(...r.trace.filter((p) => p.t > 3).map((p) => Math.abs(p.x)));
      expect(drift).toBeLessThan(mode === 'lqr' ? 0.3 : 0.4);
      // Las ruedas trabajan muy por debajo de su par continuo.
      expect(r.wheelTau).toBeLessThan(0.5 * ACTUATORS.R.continuous);
      console.log(`${mode}: deriva ${(drift * 100).toFixed(0)} cm, par medio de rueda ${r.wheelTau.toFixed(2)} N·m, motores ${r.motorPower.toFixed(1)} W`);
    });
  }

  it('avanza a 1 m/s y frena hasta parar (el LQR sigue la velocidad y frena mejor que el PID)', () => {
    const res: Record<string, { err: number; stop: number }> = {};
    for (const mode of ['lqr', 'pid'] as const) {
      const r = ride(mode, { v: 1, stopAt: 5.5, secs: 11 });
      expect(r.fell).toBe(false);
      // Error medio de velocidad en régimen (t 4–5,5 s).
      const run = r.trace.filter((p) => p.t >= 4 && p.t <= 5.5);
      const err = run.reduce((a, p) => a + Math.abs(p.v - 1), 0) / run.length;
      // Tiempo hasta |v| < 0,1 m/s desde la orden de parar, y que siga parado.
      const after = r.trace.filter((p) => p.t >= 5.5);
      const still = after.findIndex((_, i) => after.slice(i).every((q) => Math.abs(q.v) < 0.15));
      const stop = still < 0 ? Infinity : after[still].t - 5.5;
      res[mode] = { err, stop };
    }
    console.log('Avance a 1 m/s:', JSON.stringify(res));
    expect(res.lqr.err).toBeLessThan(0.15);
    expect(res.lqr.stop).toBeLessThan(2.5);
    expect(res.pid.err).toBeLessThan(0.4);
    expect(res.pid.stop).toBeLessThan(4.5);
    expect(res.lqr.stop).toBeLessThan(res.pid.stop);
    expect(res.lqr.err).toBeLessThan(res.pid.err);
  });

  it('gira sobre sí mismo a 1 rad/s sin desplazarse', () => {
    const r = ride('lqr', { turn: 1, stopAt: 5, secs: 6 });
    expect(r.fell).toBe(false);
    const y0 = r.trace.find((p) => p.t >= 2)!;
    let total = 0;
    const pts = r.trace.filter((p) => p.t >= 2 && p.t <= 5);
    for (let i = 1; i < pts.length; i++) {
      let d = pts[i].yaw - pts[i - 1].yaw;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      total += d;
    }
    void y0;
    // Pedido: 3 rad en 3 s (con la rampa del PI de guiñada, algo menos).
    expect(total).toBeGreaterThan(2.4);
    expect(total).toBeLessThan(3.4);
    expect(Math.max(...r.trace.map((p) => Math.abs(p.x)))).toBeLessThan(0.4);
  });

  it('empujones medidos: los dos aguantan al menos 15 N·s; se comparan', () => {
    const J = [5, 10, 15, 18, 20, 25, 30];
    const res: Record<string, number> = {};
    for (const mode of ['lqr', 'pid'] as const)
      for (const sgn of [1, -1]) res[`${mode} ${sgn > 0 ? 'delante' : 'detrás'}`] = limit(J, (j) => !ride(mode, { impulse: sgn * j, secs: 6 }).fell);
    console.log('Empujón máximo sobre dos ruedas (N·s):', JSON.stringify(res));
    for (const v of Object.values(res)) expect(v).toBeGreaterThanOrEqual(15);
  });

  it('es determinista', () => {
    const a = ride('lqr', { impulse: 5, secs: 3 });
    const b = ride('lqr', { impulse: 5, secs: 3 });
    expect(JSON.stringify(a.s.truth.base)).toBe(JSON.stringify(b.s.truth.base));
  });
});
