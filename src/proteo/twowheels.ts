/**
 * Equilibrio sobre dos ruedas (Fase 5): Proteo como péndulo invertido sobre las ruedas de los pies.
 *
 * Corre a bordo y solo lee `Sensors` (tiempo, encoders, IMU, células de carga).
 *
 * - **Estado** (todo a bordo): inclinación del péndulo θ (recta del eje de las ruedas al centro de
 *   masa, respecto a la vertical; + hacia delante) y su velocidad, con la cinemática, los encoders y
 *   la IMU; avance x y velocidad v del eje con los encoders de las ruedas (ángulo de la rueda en el
 *   mundo = junta + cabeceo de la espinilla); giro con el giróscopo.
 * - **Modelo** linealizado del péndulo con ruedas, con las masas, el centro de masa y la inercia que
 *   salen del modelo del robot (no de la simulación).
 * - **Dos controladores** del cabeceo y el avance, para compararlos:
 *   - LQR: τ = −K·(estado − referencia), K de la ecuación de Riccati discreta;
 *   - PID en cascada: la velocidad pide una inclinación, y la inclinación pide par.
 * - **Guiñada**: PI de la velocidad de giro con par diferencial entre las dos ruedas.
 *
 * Las piernas, los brazos y el cuello sujetan la postura con su lazo de posición.
 */
import * as THREE from 'three';
import { ACTUATORS, DIM, forwardKinematics, JOINTS, LINKS, toWorld, type JointAngles, type Pose } from './model';
import { GAINS, type ProteoSim } from './sim';
import { AttitudeEstimator } from './estimator';
import type { Sensors } from './balance';

const G = 9.81;
const R = DIM.wheelRadius;
const SIDES = ['izq', 'der'] as const;

/* ───────────── Modelo del péndulo ───────────── */

export interface PendulumModel {
  /** Masa del cuerpo (todo menos las dos ruedas de los pies), de las ruedas, inercia de las ruedas (con el rotor). */
  M: number;
  mw: number;
  Iw: number;
  /** Distancia del eje al centro de masa del cuerpo y su inercia en cabeceo respecto a su centro de masa. */
  l: number;
  Ib: number;
}

/** Saca el modelo del péndulo de la postura (datos del modelo del robot: masas y formas). */
export function pendulumModel(q: JointAngles): PendulumModel {
  const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: { x: 0, y: 0, z: 0, w: 1 } }, q);
  const axle = new THREE.Vector3();
  for (const s of SIDES) {
    const p = P.get(`rueda-pie-${s}`)!.p;
    axle.add(new THREE.Vector3(p.x, p.y, p.z).multiplyScalar(0.5));
  }
  let M = 0,
    mw = 0;
  const c = new THREE.Vector3();
  const parts: { m: number; p: THREE.Vector3; I: number }[] = [];
  for (const l of LINKS) {
    const pose = P.get(l.id)!;
    for (const s of l.shapes) {
      const w = toWorld(pose, s.at);
      if (l.id.startsWith('rueda-pie')) {
        mw += s.mass;
        continue;
      }
      const I = s.kind === 'box' ? (s.mass * ((2 * s.half.x) ** 2 + (2 * s.half.y) ** 2)) / 12 : 0.5 * s.mass * s.radius ** 2;
      parts.push({ m: s.mass, p: new THREE.Vector3(w.x, w.y, w.z), I });
      M += s.mass;
      c.addScaledVector(new THREE.Vector3(w.x, w.y, w.z), s.mass);
    }
  }
  c.divideScalar(M);
  let Ib = 0;
  for (const p of parts) Ib += p.I + p.m * ((p.p.x - c.x) ** 2 + (p.p.y - c.y) ** 2);
  const l = Math.hypot(c.x - axle.x, c.y - axle.y);
  const Iw = 2 * (0.5 * (mw / 2) * R * R + ACTUATORS.R.armature);
  return { M, mw, Iw, l, Ib };
}

type Mat = number[][];
const mul = (A: Mat, B: Mat): Mat => A.map((r) => B[0].map((_, j) => r.reduce((s, a, k) => s + a * B[k][j], 0)));
const tr = (A: Mat): Mat => A[0].map((_, j) => A.map((r) => r[j]));
const add = (A: Mat, B: Mat): Mat => A.map((r, i) => r.map((a, j) => a + B[i][j]));
const sub = (A: Mat, B: Mat): Mat => A.map((r, i) => r.map((a, j) => a - B[i][j]));

/**
 * Matrices del modelo linealizado, estado [x, v, θ, θ̇] y entrada τ (par total de las ruedas que
 * empuja hacia delante): ẋ = A·s + B·τ.
 *   (M + mw + Iw/r²)·ẍ + M·l·θ̈ = τ/r
 *   M·l·ẍ + (Ib + M·l²)·θ̈ − M·g·l·θ = −τ
 */
export function linearModel(m: PendulumModel) {
  const a = m.M + m.mw + m.Iw / (R * R),
    b = m.M * m.l,
    c = m.Ib + m.M * m.l * m.l;
  const det = a * c - b * b;
  const Mgl = m.M * G * m.l;
  const A: Mat = [
    [0, 1, 0, 0],
    [0, 0, (-b * Mgl) / det, 0],
    [0, 0, 0, 1],
    [0, 0, (a * Mgl) / det, 0],
  ];
  const B: Mat = [[0], [(c / R + b) / det], [0], [-(b / R + a) / det]];
  return { A, B };
}

/** LQR discreto (Riccati iterada) para un paso `dt`. Devuelve K (τ = −K·s). */
export function lqr(m: PendulumModel, Q: number[], Rw: number, dt: number): number[] {
  const { A, B } = linearModel(m);
  const n = 4;
  const Ad: Mat = A.map((r, i) => r.map((a, j) => (i === j ? 1 : 0) + a * dt));
  const Bd: Mat = B.map((r) => [r[0] * dt]);
  const Qm: Mat = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? Q[i] : 0)));
  let P = Qm;
  let K: Mat = [[0, 0, 0, 0]];
  for (let it = 0; it < 20000; it++) {
    const BtP = mul(tr(Bd), P);
    const S = Rw + mul(BtP, Bd)[0][0];
    K = mul(BtP, Ad).map((r) => r.map((x) => x / S));
    const Pn = add(Qm, mul(mul(tr(Ad), P), sub(Ad, mul(Bd, K))));
    const diff = Math.max(...Pn.flat().map((x, i) => Math.abs(x - P.flat()[i])));
    P = Pn;
    if (diff < 1e-9) break;
  }
  return K[0];
}

/* ───────────── Controlador ───────────── */

export type TwoWheelMode = 'lqr' | 'pid';

/** Pesos del LQR (x, v, θ, θ̇; y del par) y ganancias del PID en cascada. */
export const TWO_WHEEL_GAINS = {
  Q: [2, 4, 200, 4],
  R: 1,
  /** Integral del error de posición (LQR con integrador): quita el error fijo de inclinación estimada. */
  ki: 0.4,
  pid: { kp: 60, kd: 6, kv: 0.08, ki: 0.04, kx: 0.15 },
  /** Giro: en fuerza en el borde de cada rueda (N por rad/s); se pasa a par con el radio. */
  yaw: { kp: 14.5, ki: 11 },
  velTau: 0.006,
  /** Aceleración máxima de la referencia (m/s²) y velocidad máxima (m/s). */
  acc: 1.5,
  vMax: 1.5,
};

export interface TwoWheelInfo {
  /** Inclinación del péndulo y su velocidad (rad, rad/s; + hacia delante). */
  theta: number;
  thetaDot: number;
  /** Avance y velocidad del eje (m, m/s) según las ruedas; giro (rad/s) según el giróscopo. */
  x: number;
  v: number;
  yawRate: number;
  /** Referencias: posición, velocidad y giro. */
  xRef: number;
  vRef: number;
  /** Par total pedido a las ruedas (N·m, + empuja hacia delante) y diferencial de giro. */
  tau: number;
  tauYaw: number;
  saturated: boolean;
  /** Inclinación pedida por el lazo de velocidad (solo PID). */
  thetaRef: number;
  fallen: boolean;
}

export class TwoWheelBalance {
  est = new AttitudeEstimator();
  model: PendulumModel;
  K: number[];
  mode: TwoWheelMode;
  gains = structuredClone(TWO_WHEEL_GAINS);
  enabled = true;
  posture: JointAngles;
  /** Órdenes: velocidad de avance (m/s) y de giro (rad/s). */
  v = 0;
  turn = 0;
  /**
   * Inclinación que se sostiene (rad, + adelante). Solo con otro apoyo delante (los brazos en el
   * suelo, Fase 6): sin él no hay equilibrio con el centro de masa fuera del eje.
   */
  thetaBias = 0;
  info: TwoWheelInfo | null = null;
  private vRef = 0;
  private xRef = 0;
  private vf: JointAngles = {};
  private x0: number | null = null;
  private vInt = 0;
  private xInt = 0;
  private yawInt = 0;
  /** Parado y sujetando la posición (se fija cuando, tras la orden de parar, ya casi no se mueve). */
  private holding = true;
  private lastT = -1;
  private thetaDotF = 0;
  private vF = 0;
  /** Aceleración de avance (m/s², odometría filtrada) y dirección de avance en el mundo estimado. */
  private aFwd = 0;
  private fwdW = new THREE.Vector3(1, 0, 0);

  constructor(posture: JointAngles, mode: TwoWheelMode = 'lqr', readonly dt = 2 / 480) {
    this.posture = posture;
    this.mode = mode;
    this.model = pendulumModel(posture);
    this.K = lqr(this.model, this.gains.Q, this.gains.R, dt);
  }

  /**
   * Cambia la postura que sujetan las juntas y recalcula el modelo del péndulo y K para ella
   * (programación de ganancias durante la transformación, Fase 6).
   */
  setPosture(q: JointAngles, retune = true) {
    this.posture = q;
    if (!retune) return;
    this.model = pendulumModel(q);
    this.K = lqr(this.model, this.gains.Q, this.gains.R, this.dt);
  }

  /** Recalcula K con otros pesos. */
  retune(Q: number[], Rw: number, dt = 2 / 480) {
    this.gains.Q = Q;
    this.gains.R = Rw;
    this.K = lqr(this.model, Q, Rw, dt);
  }

  sense(s: Pick<Sensors, 't' | 'imu'>, dt: number) {
    if (s.t === this.lastT) return;
    this.lastT = s.t;
    // El acelerómetro mide gravedad + aceleración: se le quita la del avance (odometría de las
    // ruedas), o al acelerar el filtro creería que el robot se inclina.
    const a = this.fwdW.clone().multiplyScalar(this.aFwd).applyQuaternion(this.est.q.clone().invert());
    this.est.update({ gyro: s.imu.gyro, accel: { x: s.imu.accel.x - a.x, y: s.imu.accel.y - a.y, z: s.imu.accel.z - a.z } }, dt);
  }

  /** Lazo a 240 Hz. */
  control(sim: ProteoSim, s: Sensors, dt: number) {
    const enc: JointAngles = {},
      vel: JointAngles = {};
    const kv = Math.min(1, dt / this.gains.velTau);
    for (const j of s.joints) {
      enc[j.id] = j.q;
      this.vf[j.id] = (this.vf[j.id] ?? 0) + kv * (j.dq - (this.vf[j.id] ?? 0));
      vel[j.id] = this.vf[j.id];
    }
    const att = this.est.q.clone();
    const w = this.est.omega;

    // Cinemática con la orientación estimada; y otra un instante después (velocidades).
    const meas = (q: JointAngles, a: THREE.Quaternion) => {
      const base: Pose = { p: { x: 0, y: 0, z: 0 }, q: { x: a.x, y: a.y, z: a.z, w: a.w } };
      const P = forwardKinematics(base, q);
      const axle = new THREE.Vector3();
      const axleDir = new THREE.Vector3();
      let shank = 0;
      for (const sd of SIDES) {
        const p = P.get(`rueda-pie-${sd}`)!.p;
        axle.add(new THREE.Vector3(p.x, p.y, p.z).multiplyScalar(0.5));
        const sq = P.get(`espinilla-${sd}`)!.q;
        const qq = new THREE.Quaternion(sq.x, sq.y, sq.z, sq.w);
        axleDir.add(new THREE.Vector3(0, 0, 1).applyQuaternion(qq));
      }
      axleDir.setY(0).normalize();
      const fwd = new THREE.Vector3(0, 1, 0).cross(axleDir).normalize(); // y × z = x
      for (const sd of SIDES) {
        const sq = P.get(`espinilla-${sd}`)!.q;
        const xs = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(sq.x, sq.y, sq.z, sq.w));
        // Cabeceo de la espinilla en el mundo (+ morro arriba, giro alrededor del eje).
        shank += Math.atan2(xs.y, xs.dot(fwd)) / 2;
      }
      // Centro de masa del cuerpo (sin las ruedas de los pies).
      let m = 0;
      const c = new THREE.Vector3();
      for (const l of LINKS) {
        if (l.id.startsWith('rueda-pie')) continue;
        const pose = P.get(l.id)!;
        for (const sh of l.shapes) {
          const p = toWorld(pose, sh.at);
          c.addScaledVector(new THREE.Vector3(p.x, p.y, p.z), sh.mass);
          m += sh.mass;
        }
      }
      c.divideScalar(m).sub(axle);
      return { theta: Math.atan2(c.dot(fwd), c.y), shank, fwd };
    };
    const d = 1e-3;
    const encD: JointAngles = {};
    for (const k in enc) encD[k] = enc[k] + vel[k] * d;
    const attD = att.clone().multiply(new THREE.Quaternion().setFromAxisAngle(w.lengthSq() > 0 ? w.clone().normalize() : new THREE.Vector3(1, 0, 0), w.length() * d));
    const m0 = meas(enc, att),
      m1 = meas(encD, attD);
    this.thetaDotF += ((m1.theta - m0.theta) / d - this.thetaDotF) * Math.min(1, dt / 0.008);
    const shankDot = (m1.shank - m0.shank) / d;
    // Rueda en el mundo: junta + cabeceo de la espinilla. Rodar hacia delante es girar en −z.
    const wheelQ = (enc['rueda-pie-izq'] + enc['rueda-pie-der']) / 2;
    const wheelDq = (vel['rueda-pie-izq'] + vel['rueda-pie-der']) / 2;
    const xRaw = -R * (wheelQ + m0.shank);
    // Mientras calibra el giróscopo (en el soporte, quieto) no hay lazo: el origen se fija al acabar.
    if (this.est.calibrating) this.x0 = null;
    if (this.x0 == null) this.x0 = xRaw;
    const x = xRaw - this.x0;
    const vPrev = this.vF;
    this.vF += (-R * (wheelDq + shankDot) - this.vF) * Math.min(1, dt / 0.01);
    this.aFwd += ((this.vF - vPrev) / dt - this.aFwd) * Math.min(1, dt / 0.02);
    this.fwdW.copy(m0.fwd);
    const v = this.vF;
    const yawRate = new THREE.Vector3(w.x, w.y, w.z).applyQuaternion(att).y;
    const theta = m0.theta,
      thetaDot = this.thetaDotF;

    // Referencia de avance con aceleración limitada.
    const vCmd = Math.max(-this.gains.vMax, Math.min(this.gains.vMax, this.v));
    this.vRef += Math.max(-this.gains.acc * dt, Math.min(this.gains.acc * dt, vCmd - this.vRef));
    // Conduciendo se sigue la velocidad (sin perseguir una posición atrasada). Al parar, la
    // referencia sigue al robot mientras frena y se fija cuando su velocidad baja de 8 cm/s: así no
    // vuelve marcha atrás al punto donde se dio la orden. Un empujón estando parado sí lo devuelve.
    if (Math.abs(vCmd) > 1e-3 || Math.abs(this.vRef) > 0.02) this.holding = false;
    else if (!this.holding && Math.abs(v) < 0.08) this.holding = true;
    if (!this.holding) {
      this.xRef = x;
      this.xInt = 0;
    }

    let tau: number;
    let thetaRef = 0;
    if (this.mode === 'lqr') {
      const e = [x - this.xRef, v - this.vRef, theta - this.thetaBias, thetaDot];
      this.xInt = Math.max(-1, Math.min(1, this.xInt + e[0] * dt));
      tau = -this.K.reduce((a, k, i) => a + k * e[i], 0) - this.K[0] * this.gains.ki * this.xInt;
    } else {
      const p = this.gains.pid;
      const ev = this.vRef - v;
      this.vInt = Math.max(-2, Math.min(2, this.vInt + ev * dt));
      thetaRef = Math.max(-0.25, Math.min(0.25, p.kv * ev + p.ki * this.vInt + p.kx * (this.xRef - x)));
      tau = p.kp * (theta - this.thetaBias - thetaRef) + p.kd * thetaDot;
    }
    const peak = 2 * ACTUATORS.R.peak;
    const saturated = Math.abs(tau) > peak;
    tau = Math.max(-peak, Math.min(peak, tau));

    const ey = this.turn - yawRate;
    this.yawInt = Math.max(-1, Math.min(1, this.yawInt + ey * dt));
    let tauYaw = R * Math.max(-27, Math.min(27, this.gains.yaw.kp * ey + this.gains.yaw.ki * this.yawInt));

    if (this.est.calibrating) {
      tau = 0;
      this.xInt = this.vInt = this.yawInt = 0;
      this.xRef = 0;
      this.vRef = 0;
      this.holding = true;
    }
    const fallen = Math.abs(theta) > 0.8;
    this.info = { theta, thetaDot, x, v, yawRate, xRef: this.xRef, vRef: this.vRef, tau, tauYaw, saturated, thetaRef, fallen };
    if (!this.enabled) return;

    for (const j of JOINTS) {
      if (j.id.startsWith('rueda-pie')) continue;
      if (j.wheel) {
        sim.command(j.id, { q: 0, dq: 0, tau: 0, kp: 0, kd: GAINS.R.kd });
        continue;
      }
      const g = GAINS[j.actuator];
      sim.command(j.id, { q: this.posture[j.id] ?? 0, dq: 0, tau: 0, kp: g.kp, kd: g.kd });
    }
    // Par en la junta de cada rueda: hacia delante es −z. Girar a la izquierda (+y) pide más a la derecha.
    if (this.est.calibrating) tauYaw = 0;
    const tl = tau / 2 - tauYaw / 2,
      trr = tau / 2 + tauYaw / 2;
    sim.command('rueda-pie-izq', { q: 0, dq: 0, kp: 0, kd: 0, tau: -tl, tauMax: undefined });
    sim.command('rueda-pie-der', { q: 0, dq: 0, kp: 0, kd: 0, tau: -trr, tauMax: undefined });
  }
}
