/**
 * Fase 4 de Proteo: equilibrio de pie sobre las zapatas.
 * IMU con ruido y estimador a bordo; control con capture point (tobillos) y torso recto (caderas);
 * empujones y fuerzas medidos, comparados con el robot sin control (posición fija en cada junta).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ACTUATORS, JOINT, type JointAngles } from './model';
import { initPhysics, ProteoSim, type ProteoOptions } from './sim';
import { BalanceController, type Sensors } from './balance';
import { AttitudeEstimator } from './estimator';
import { crouch } from './poses';
import { ramp, slab } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

const deg = (d: number) => (d * Math.PI) / 180;
const tiltOf = (q: { x: number; y: number; z: number; w: number }) =>
  new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).angleTo(new THREE.Vector3(0, 1, 0));

interface Disturbance {
  /** Empujón (N·s) en el torso en t = 1,5 s. */
  impulse?: { x: number; z: number };
  /** Fuerza en el torso que crece en 1 s desde t = 1,5 s, se mantiene y se quita en t = 4,5 s (N). */
  force?: number;
}

/**
 * Pone a Proteo de pie y lo deja `secs` segundos con o sin control. El controlador recibe solo los
 * sensores (tiempo, encoders, IMU, células de carga): ni la verdad ni los contactos del motor.
 */
function stand(opts: { sim?: ProteoOptions; q?: JointAngles; control?: boolean; secs?: number; dist?: Disturbance; plan?: (t: number, b: BalanceController, sim: ProteoSim) => void }) {
  const q = opts.q ?? {};
  const sim = new ProteoSim({ q, ...opts.sim });
  sim.holdPose(q);
  const b = new BalanceController();
  b.enabled = opts.control ?? true;
  const N = Math.round((opts.secs ?? 6) * 480);
  let maxTilt = 0,
    maxComErr = 0,
    overPeak = 0;
  const d = opts.dist ?? {};
  for (let i = 0; i < N; i++) {
    const t = i / 480;
    if (i === 720 && d.impulse) sim.push('torso', { x: d.impulse.x, y: 0, z: d.impulse.z });
    if (d.force && i % 4 === 0 && t >= 1.5 && t < 4.5) sim.setExternalForce('torso', { x: d.force * Math.min(1, t - 1.5), y: 0, z: 0 });
    if (d.force && i === 4.5 * 480) sim.setExternalForce('torso', null);
    opts.plan?.(t, b, sim);
    const full = sim.state();
    const sensors: Sensors = { t: full.t, joints: full.joints, imu: full.imu, loads: full.loads };
    b.sense(sensors, 1 / 480);
    if (i % 2 === 0) b.control(sim, sensors, 2 / 480);
    sim.step();
    if (i % 10 === 0) {
      maxTilt = Math.max(maxTilt, tiltOf(full.truth.base.q));
      for (const rt of sim.joints) if (Math.abs(rt.act.tau) > ACTUATORS[rt.spec.actuator].peak + 1e-9) overPeak++;
    }
  }
  const s = sim.state();
  // Centro de masa real respecto al centro de las dos suelas (verdad, solo para medir).
  const feet = ['zapata-izq', 'zapata-der'].map((l) => s.links.get(l)!.p);
  const comOff = { x: s.truth.com.x - (feet[0].x + feet[1].x) / 2, z: s.truth.com.z - (feet[0].z + feet[1].z) / 2 };
  maxComErr = Math.hypot(comOff.x, comOff.z);
  const fell = tiltOf(s.truth.base.q) > deg(30) || s.contacts.some((c) => c.role === 'cuerpo');
  return { sim, b, s, fell, maxTilt, comOff, comErr: maxComErr, overPeak };
}

/** Mayor perturbación de la lista que aguanta (las prueba en orden; para en la primera que lo tira). */
function limit(values: number[], run: (v: number) => boolean) {
  let ok = 0;
  for (const v of values) {
    if (!run(v)) break;
    ok = v;
  }
  return ok;
}

describe('sensores y estimador a bordo', () => {
  it('la IMU tiene ruido y sesgo; el estimador da la inclinación del torso con menos de 1° de error', () => {
    const sim = new ProteoSim({});
    sim.holdPose({});
    const e = new AttitudeEstimator();
    let maxErr = 0,
      gyroAbs = 0;
    for (let i = 0; i < 480 * 8; i++) {
      sim.step();
      const s = sim.state();
      e.update(s.imu, 1 / 480);
      if (i > 480) maxErr = Math.max(maxErr, e.tiltError(s.truth.base.q));
      gyroAbs = Math.max(gyroAbs, Math.abs(s.imu.gyro.x), Math.abs(s.imu.gyro.z));
    }
    // Quieto, el giróscopo no lee 0 (sesgo + ruido): sin estimador la inclinación derivaría.
    expect(gyroAbs).toBeGreaterThan(0.003);
    expect(maxErr).toBeLessThan(deg(1));
    sim.dispose();
  });

  it('la misma semilla da las mismas lecturas; otra semilla, otras', () => {
    const read = (seed: number) => {
      const sim = new ProteoSim({ seed });
      sim.run(0.1);
      const r = JSON.stringify(sim.state().imu);
      sim.dispose();
      return r;
    };
    expect(read(3)).toBe(read(3));
    expect(read(3)).not.toBe(read(4));
  });
});

describe('equilibrio de pie', () => {
  it('se sostiene 10 s con el centro de masa sobre los pies, el torso recto y los motores en su par continuo', () => {
    const r = stand({ secs: 10 });
    expect(r.fell).toBe(false);
    expect(r.comErr).toBeLessThan(0.015);
    expect(r.maxTilt).toBeLessThan(deg(2));
    expect(r.overPeak).toBe(0);
    for (const j of r.s.joints) expect(Math.abs(j.tau), j.id).toBeLessThan(ACTUATORS[JOINT.get(j.id)!.actuator].continuous);
    r.sim.dispose();
  });

  it('empujones secos: aguanta al menos lo mismo que sin control y sin balancearse', () => {
    const imp = [2, 2.5, 3, 3.5, 4, 4.5, 5];
    const res: Record<string, number> = {};
    for (const [name, sx] of [
      ['delante', 1],
      ['detrás', -1],
    ] as const) {
      res[`con ${name}`] = limit(imp, (J) => {
        const r = stand({ dist: { impulse: { x: sx * J, z: 0 } } });
        r.sim.dispose();
        return !r.fell;
      });
      res[`sin ${name}`] = limit(imp, (J) => {
        const r = stand({ control: false, dist: { impulse: { x: sx * J, z: 0 } } });
        r.sim.dispose();
        return !r.fell;
      });
    }
    console.log('Empujón máximo (N·s):', JSON.stringify(res));
    expect(res['con delante']).toBeGreaterThanOrEqual(3.5);
    expect(res['con detrás']).toBeGreaterThanOrEqual(3.5);
    expect(res['con delante']).toBeGreaterThanOrEqual(res['sin delante']);
    expect(res['con detrás']).toBeGreaterThanOrEqual(res['sin detrás']);
    // Con 3,5 N·s: sin control la zapata se levanta y el torso se balancea; con control apenas se inclina.
    const a = stand({ dist: { impulse: { x: 3.5, z: 0 } } });
    const b = stand({ control: false, dist: { impulse: { x: 3.5, z: 0 } } });
    expect(a.maxTilt).toBeLessThan(deg(3));
    expect(b.maxTilt).toBeGreaterThan(2 * a.maxTilt);
    a.sim.dispose();
    b.sim.dispose();
  });

  it('fuerza sostenida: se inclina contra ella y aguanta el triple que sin control', () => {
    const F = [5, 8, 10, 12, 15, 18, 20];
    const con = limit(F, (f) => {
      const r = stand({ secs: 7, dist: { force: f } });
      r.sim.dispose();
      return !r.fell;
    });
    const conAtras = limit(F, (f) => {
      const r = stand({ secs: 7, dist: { force: -f } });
      r.sim.dispose();
      return !r.fell;
    });
    const sin = limit(F, (f) => {
      const r = stand({ control: false, secs: 7, dist: { force: f } });
      r.sim.dispose();
      return !r.fell;
    });
    console.log('Fuerza sostenida máxima (N): con control', con, 'hacia delante,', conAtras, 'hacia atrás; sin control', sin);
    expect(con).toBeGreaterThanOrEqual(3 * sin);
    expect(conAtras).toBeGreaterThanOrEqual(3 * sin);
    // Al quitar la fuerza vuelve a ponerse recto sobre los pies.
    const r = stand({ secs: 8, dist: { force: 12 } });
    expect(r.fell).toBe(false);
    expect(Math.abs(r.comOff.x)).toBeLessThan(0.015);
    r.sim.dispose();
  });

  it('empujón lateral: los pies no tienen alabeo; aguanta por su base igual que sin control', () => {
    const imp = [3, 3.5, 4, 4.5, 5, 5.5, 6, 7];
    const con = limit(imp, (J) => {
      const r = stand({ dist: { impulse: { x: 0, z: J } } });
      r.sim.dispose();
      return !r.fell;
    });
    const sin = limit(imp, (J) => {
      const r = stand({ control: false, dist: { impulse: { x: 0, z: J } } });
      r.sim.dispose();
      return !r.fell;
    });
    console.log('Empujón lateral máximo (N·s): con control', con, 'sin control', sin);
    expect(con).toBeGreaterThanOrEqual(sin);
  });

  it('en una rampa de 10° (subiendo y bajando) se sostiene sin que nadie le diga la pendiente', () => {
    for (const dir of [1, -1]) {
      const a = deg(10);
      const q = { 'zapata-izq': a, 'zapata-der': a };
      const heel = 1 - dir * 0.08;
      const r = stand({
        q,
        secs: 5,
        sim: { x: 1, yaw: dir < 0 ? Math.PI : 0, terrain: [slab('suelo', -20, 20, -20, 20, 'hormigon', -3), ...ramp('rampa', -1, -1, 1, 10, 4, 1)], ground: (heel + 1) * Math.tan(a) },
      });
      // El controlador no recibe la postura inclinada: sus tobillos van por par, no por ángulo.
      expect(r.fell).toBe(false);
      expect(r.comErr).toBeLessThan(0.02);
      expect(r.maxTilt).toBeLessThan(deg(3));
      r.sim.dispose();
    }
  });

  it('cambia de postura sin caerse: se agacha, levanta los brazos al frente y vuelve', () => {
    const arms: JointAngles = { 'hombro-cabeceo-izq': -Math.PI / 2, 'hombro-cabeceo-der': -Math.PI / 2 };
    let maxErr = 0;
    const r = stand({
      secs: 8,
      plan: (t, b) => {
        if (t === 1) b.setPosture(crouch(-1.2), 1.5);
        if (t === 3.5) b.setPosture({ ...crouch(-1.2), ...arms }, 1);
        if (t === 5.5) b.setPosture({}, 1.5);
        if (b.info && t > 1) maxErr = Math.max(maxErr, Math.abs(b.info.com.x));
      },
    });
    expect(r.fell).toBe(false);
    expect(r.overPeak).toBe(0);
    // Durante todo el cambio, el centro de masa (estimado) no se aleja más de 3 cm del centro del pie.
    expect(maxErr).toBeLessThan(0.03);
    expect(r.comErr).toBeLessThan(0.015);
    r.sim.dispose();
  });

  it('detecta el riesgo de caída antes de caer y se agacha', () => {
    let tFall = Infinity;
    const r = stand({
      secs: 4,
      dist: { impulse: { x: 8, z: 0 } },
      plan: (t, _b, sim) => {
        if (tFall === Infinity && tiltOf(sim.state().truth.base.q) > deg(20)) tFall = t;
      },
    });
    console.log('Riesgo detectado en', r.b.riskAt, 's; torso a 20° en', tFall, 's');
    expect(r.b.riskAt).not.toBeNull();
    expect(r.b.riskAt!).toBeLessThan(Math.min(tFall, 1.7));
    expect(r.b.safeTriggered).toBe(true);
    r.sim.dispose();
  });

  it('es determinista', () => {
    const a = stand({ secs: 2, dist: { impulse: { x: 2, z: 0 } } });
    const b = stand({ secs: 2, dist: { impulse: { x: 2, z: 0 } } });
    expect(JSON.stringify(a.s.truth.base)).toBe(JSON.stringify(b.s.truth.base));
    a.sim.dispose();
    b.sim.dispose();
  });
});
