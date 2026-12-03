/**
 * Equilibrio de pie sobre las zapatas (Fase 4). Corre a bordo y solo lee sensores:
 * encoders de las juntas, IMU del torso (con ruido) y células de carga de las zapatas.
 * Nunca lee la verdad del simulador (`truth`) ni los contactos del motor físico: recibe un
 * `Sensors`, que no los tiene.
 *
 * 1. **Estimador de estado.** Orientación del torso con el filtro de `estimator.ts`. Centro de masa
 *    con el modelo y los encoders, relativo al centro de los pies apoyados (marco del apoyo: x hacia
 *    donde miran los pies, z a la derecha). Su velocidad, derivando la cinemática con las
 *    velocidades de los encoders y el giróscopo (sin diferenciar posiciones).
 * 2. **Capture point.** ξ = c + ċ/ω₀, con ω₀ = √(g/h). Si el centro de presiones p está en ξ, el
 *    robot se para; ξ se aleja de p a ritmo ω₀. Ley: p* = ξ + k·(ξ − ξref), que hace ξ̇ = −ω₀·k·(ξ − ξref).
 * 3. **Estrategia de tobillo.** p* se recorta a la suela (con margen) y cada zapata da el par que
 *    pone su centro de presiones ahí: τ = −F·(p* − tobillo), con F de su célula de carga.
 * 4. **Fuerza sostenida.** Si el centro de presiones se queda de media fuera del centro del pie
 *    (viento, empujar algo, una carga), el centro de masa pedido se desplaza hacia el otro lado: el
 *    robot se inclina contra la fuerza y el pie recupera margen.
 * 5. **Torso recto** con las caderas: par = Kp·θ + Kd·θ̇, con θ y θ̇ de la IMU.
 * 6. **Riesgo de caída:** el capture point fuera de la suela más de `RISK_MARGIN`, o el torso muy
 *    inclinado. Entonces baja el centro de masa (se agacha) y lo avisa: no hay paso de recuperación
 *    hasta la locomoción (Fase 7).
 *
 * En lateral los pies no tienen alabeo de tobillo: con los dos pies planos el robot es rígido de
 * lado y aguanta por su base (≈ 23 cm). El controlador solo mantiene el torso nivelado.
 */
import * as THREE from 'three';
import { ACTUATORS, centerOfMass, DIM, forwardKinematics, JOINT, JOINTS, type JointAngles, type Pose, type V3 } from './model';
import { GAINS, type ProteoSim, type ProteoState } from './sim';
import { AttitudeEstimator } from './estimator';

/** Lo que el robot puede leer: tiempo, encoders, IMU y células de carga. */
export type Sensors = Pick<ProteoState, 't' | 'joints' | 'imu' | 'loads'>;

const G = 9.81;
const SIDES = ['izq', 'der'] as const;
/** Carga mínima para dar una zapata por apoyada (N). */
const LOAD_ON = 10;
/** Margen de la suela que no se usa para el centro de presiones (m). */
const SOLE_MARGIN = 0.012;
/** Capture point fuera de la suela a partir del cual hay riesgo de caída (m). */
export const RISK_MARGIN = 0.03;
/**
 * Ganancias. cp: del capture point; ki: integral (quita el error fijo: el centro de presiones real
 * no es exactamente el pedido). torsoKp/Kd: cabeceo del torso con las dos caderas juntas.
 * leanTau: filtro (s) de la fuerza sostenida estimada y leanMax el tope de la inclinación contra
 * ella (m de centro de masa). velTau/comVelTau: filtros de velocidad (s) de las juntas y del centro de masa.
 */
export const BALANCE_GAINS = { cp: 0.8, ki: 1.5, torsoKp: 160, torsoKd: 9, leanTau: 0.3, leanMax: 0.05, velTau: 0.006, comVelTau: 0.012 };

export interface BalanceInfo {
  /** Centro de masa y su velocidad en el marco del apoyo (m, m/s), y su altura sobre la suela. */
  com: V3;
  comVel: V3;
  h: number;
  /** Capture point, centro de presiones pedido (ya recortado) y sin recortar (x hacia delante, z a la derecha). */
  cp: { x: number; z: number };
  cop: { x: number; z: number };
  copWanted: { x: number; z: number };
  /** Rectángulo de apoyo (suelas apoyadas) en el marco del apoyo. */
  support: { xMin: number; xMax: number; zMin: number; zMax: number };
  /** Distancia del capture point al borde del apoyo (m, negativa: fuera). */
  margin: number;
  /** Cabeceo y alabeo del torso estimados (rad; cabeceo + hacia atrás). */
  pitch: number;
  roll: number;
  /** Desplazamiento del centro de masa pedido para inclinarse contra una fuerza sostenida (m). */
  lean: number;
  /** Carga de cada zapata (N). */
  loads: { izq: number; der: number };
  risk: boolean;
  /** La estrategia de tobillo no basta (centro de presiones recortado). */
  saturated: boolean;
}

export class BalanceController {
  readonly est = new AttitudeEstimator();
  gains = { ...BALANCE_GAINS };
  enabled = true;
  /** Postura pedida (rodillas, brazos…). Caderas en cabeceo y zapatas las lleva el equilibrio. */
  private from: JointAngles = {};
  private to: JointAngles = {};
  private blendT = 0;
  private blendDur = 0;
  /** Desplazamiento pedido del capture point respecto al centro de los pies (m). */
  ref = { x: 0, z: 0 };
  /** Agacharse solo al detectar riesgo. */
  safeCrouch = true;
  safeTriggered = false;
  info: BalanceInfo | null = null;
  /** Primer instante con riesgo de caída (s), o null. */
  riskAt: number | null = null;
  private lean = 0;
  private copAvg = 0;
  private lastT = -1;
  /** Velocidades de las juntas filtradas (el encoder de 14 bits derivado a 480 Hz salta de 0,18 en 0,18 rad/s). */
  private vf: JointAngles = {};
  private comVelF = new THREE.Vector3();
  private integ = { x: 0, z: 0 };

  /** Cambia la postura en `secs` segundos (interpolación lineal de los objetivos). */
  setPosture(q: JointAngles, secs = 1) {
    this.from = this.current();
    this.to = { ...q };
    this.blendT = 0;
    this.blendDur = Math.max(1e-3, secs);
  }

  private current(): JointAngles {
    const a = Math.min(1, this.blendT / (this.blendDur || 1));
    const out: JointAngles = {};
    for (const j of JOINTS) out[j.id] = (this.from[j.id] ?? 0) * (1 - a) + (this.to[j.id] ?? 0) * a;
    return out;
  }

  /** Cada paso de la física (480 Hz): la IMU entra en el estimador. */
  sense(s: Pick<Sensors, 't' | 'imu'>, dt: number) {
    if (s.t === this.lastT) return;
    this.lastT = s.t;
    this.est.update(s.imu, dt);
  }

  /** Lazo de equilibrio (240 Hz). */
  control(sim: ProteoSim, s: Sensors, dt: number) {
    this.blendT += dt;
    const target = this.current();
    const enc: JointAngles = {};
    const vel: JointAngles = {};
    const kv = Math.min(1, dt / this.gains.velTau);
    for (const j of s.joints) {
      enc[j.id] = j.q;
      this.vf[j.id] = (this.vf[j.id] ?? 0) + kv * (j.dq - (this.vf[j.id] ?? 0));
      vel[j.id] = this.vf[j.id];
    }
    const att = this.est.q.clone();
    const base: Pose = { p: { x: 0, y: 0, z: 0 }, q: { x: att.x, y: att.y, z: att.z, w: att.w } };
    const P = forwardKinematics(base, enc);

    // Marco del apoyo: origen en el centro de las suelas apoyadas, x hacia donde miran.
    const loads = { izq: s.loads['zapata-izq'] ?? 0, der: s.loads['zapata-der'] ?? 0 };
    const on = SIDES.filter((sd) => loads[sd] > LOAD_ON);
    const feet = on.length ? on : SIDES;
    const soleC = (sd: string) => {
      const pz = P.get(`zapata-${sd}`)!;
      const c = new THREE.Vector3(0, -DIM.sole.drop - DIM.sole.hy, 0).applyQuaternion(new THREE.Quaternion(pz.q.x, pz.q.y, pz.q.z, pz.q.w));
      return new THREE.Vector3(pz.p.x, pz.p.y, pz.p.z).add(c);
    };
    const origin = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    for (const sd of feet) {
      origin.add(soleC(sd));
      const pz = P.get(`zapata-${sd}`)!;
      fwd.add(new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(pz.q.x, pz.q.y, pz.q.z, pz.q.w)));
    }
    origin.divideScalar(feet.length);
    fwd.y = 0;
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x); // y × fwd… z a la derecha de x
    const local = (w: V3) => {
      const d = new THREE.Vector3(w.x, w.y, w.z).sub(origin);
      return { x: d.dot(fwd), y: d.y, z: d.dot(right) };
    };

    // Centro de masa y su velocidad (cinemática con las velocidades de los encoders y el giróscopo).
    const comOf = (Pm: Map<string, Pose>) => {
      const c = centerOfMass(Pm);
      let o = new THREE.Vector3();
      for (const sd of feet) {
        const pz = Pm.get(`zapata-${sd}`)!;
        o = o.add(new THREE.Vector3(0, -DIM.sole.drop - DIM.sole.hy, 0).applyQuaternion(new THREE.Quaternion(pz.q.x, pz.q.y, pz.q.z, pz.q.w)).add(new THREE.Vector3(pz.p.x, pz.p.y, pz.p.z)));
      }
      o.divideScalar(feet.length);
      return new THREE.Vector3(c.x, c.y, c.z).sub(o);
    };
    const d = 1e-3;
    const encD: JointAngles = {};
    for (const k in enc) encD[k] = enc[k] + vel[k] * d;
    const w = this.est.omega;
    const attD = att.clone().multiply(new THREE.Quaternion().setFromAxisAngle(w.lengthSq() > 0 ? w.clone().normalize() : new THREE.Vector3(1, 0, 0), w.length() * d));
    const r0 = comOf(P);
    const r1 = comOf(forwardKinematics({ p: base.p, q: { x: attD.x, y: attD.y, z: attD.z, w: attD.w } }, encD));
    this.comVelF.lerp(r1.clone().sub(r0).divideScalar(d), Math.min(1, dt / this.gains.comVelTau));
    const rv = this.comVelF;
    const com = { x: r0.dot(fwd), y: r0.y, z: r0.dot(right) };
    const comVel = { x: rv.dot(fwd), y: rv.y, z: rv.dot(right) };
    const h = Math.max(0.1, com.y);
    const w0 = Math.sqrt(G / h);
    const cp = { x: com.x + comVel.x / w0, z: com.z + comVel.z / w0 };

    // Apoyo: rectángulo de las suelas apoyadas (en el marco del apoyo).
    let xMin = Infinity,
      xMax = -Infinity,
      zMin = Infinity,
      zMax = -Infinity;
    const ankle: Record<string, { x: number; z: number }> = {};
    for (const sd of feet) {
      const pz = P.get(`zapata-${sd}`)!;
      const rq = new THREE.Quaternion(pz.q.x, pz.q.y, pz.q.z, pz.q.w);
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          const c = local(new THREE.Vector3(a * DIM.sole.hx, -DIM.sole.drop, b * DIM.sole.hz).applyQuaternion(rq).add(new THREE.Vector3(pz.p.x, pz.p.y, pz.p.z)));
          xMin = Math.min(xMin, c.x);
          xMax = Math.max(xMax, c.x);
          zMin = Math.min(zMin, c.z);
          zMax = Math.max(zMax, c.z);
        }
      const ak = local(pz.p);
      ankle[sd] = { x: ak.x, z: ak.z };
    }
    const margin = Math.min(cp.x - xMin, xMax - cp.x, cp.z - zMin, zMax - cp.z);

    // Ley del capture point.
    const ex = cp.x - this.ref.x - this.lean,
      ez = cp.z - this.ref.z;
    const want = { x: cp.x + this.gains.cp * ex + this.integ.x, z: cp.z + this.gains.cp * ez + this.integ.z };
    const cop = {
      x: Math.max(xMin + SOLE_MARGIN, Math.min(xMax - SOLE_MARGIN, want.x)),
      z: Math.max(zMin + SOLE_MARGIN, Math.min(zMax - SOLE_MARGIN, want.z)),
    };
    const excess = want.x - cop.x;
    // Integral con anti-windup: no integra mientras el centro de presiones está recortado.
    if (Math.abs(excess) < 1e-4) this.integ.x = Math.max(-0.03, Math.min(0.03, this.integ.x + this.gains.ki * ex * dt));
    if (Math.abs(want.z - cop.z) < 1e-4) this.integ.z = Math.max(-0.03, Math.min(0.03, this.integ.z + this.gains.ki * ez * dt));
    const saturated = Math.abs(excess) > 1e-4;

    // Cabeceo y alabeo del torso estimados.
    const f = new THREE.Vector3(1, 0, 0).applyQuaternion(att);
    const rr = new THREE.Vector3(0, 0, 1).applyQuaternion(att);
    const pitch = Math.atan2(f.y, Math.hypot(f.x, f.z));
    const roll = Math.atan2(-rr.y, Math.hypot(rr.x, rr.z));

    // Inclinarse contra una fuerza sostenida. En equilibrio el centro de presiones está bajo el
    // centro de masa; si se queda delante (filtrado, τ = leanTau) es que algo empuja. El centro de
    // masa pedido se mueve al otro lado esa distancia: el centro de presiones vuelve al centro del pie.
    this.copAvg += (cop.x - com.x - this.copAvg) * Math.min(1, dt / this.gains.leanTau);
    this.lean = Math.max(-this.gains.leanMax, Math.min(this.gains.leanMax, -this.copAvg));

    const risk = margin < -RISK_MARGIN || Math.abs(pitch) > 0.6 || Math.abs(roll) > 0.35;
    if (risk && this.riskAt == null) this.riskAt = s.t;
    // Agacharse solo ayuda hacia delante o atrás. De lado, los pies no tienen alabeo y doblar las
    // rodillas mientras vuelca lo empeora: sin cabeza, con agacharse aguantaba 4,5 N·s y sin él 5,5.
    const sagittal = Math.min(cp.x - xMin, xMax - cp.x) < -RISK_MARGIN || Math.abs(pitch) > 0.6;
    if (sagittal && this.safeCrouch && !this.safeTriggered) {
      this.safeTriggered = true;
      const q = { ...this.to };
      for (const sd of SIDES) q[`rodilla-${sd}`] = -1.2;
      this.setPosture(q, 0.4);
    }

    this.info = {
      com,
      comVel,
      h,
      cp,
      cop,
      copWanted: want,
      support: { xMin, xMax, zMin, zMax },
      margin,
      pitch,
      roll,
      lean: this.lean,
      loads,
      risk,
      saturated,
    };
    if (!this.enabled) return;

    // Órdenes. Lo que no es del equilibrio sigue la postura con su lazo de posición.
    for (const j of JOINTS) {
      if (j.wheel) {
        sim.command(j.id, { q: 0, dq: 0, tau: 0, kp: 0, kd: GAINS.R.kd });
        continue;
      }
      if (j.id.startsWith('cadera-cabeceo') || j.id.startsWith('zapata')) continue;
      const g = GAINS[j.actuator];
      sim.command(j.id, { q: target[j.id] ?? 0, dq: 0, tau: 0, kp: g.kp, kd: g.kd });
    }

    // Torso recto (o con el cabeceo de la estrategia de cadera) con las dos caderas. Además, las
    // dos caderas se mantienen iguales entre sí (sin abrir las piernas en tijera).
    const thetaDot = new THREE.Vector3(0, 0, 1).applyQuaternion(att).dot(new THREE.Vector3(w.x, w.y, w.z).applyQuaternion(att));
    const tauTorso = this.gains.torsoKp * pitch + this.gains.torsoKd * thetaDot;
    const qh = { izq: enc['cadera-cabeceo-izq'], der: enc['cadera-cabeceo-der'] };
    const dqh = { izq: vel['cadera-cabeceo-izq'], der: vel['cadera-cabeceo-der'] };
    const mean = (qh.izq + qh.der) / 2,
      dmean = (dqh.izq + dqh.der) / 2;
    for (const sd of SIDES) {
      const diff = 60 * (mean - qh[sd]) + 2 * (dmean - dqh[sd]);
      sim.command(`cadera-cabeceo-${sd}`, { q: 0, dq: 0, kp: 0, kd: 0, tau: tauTorso / 2 + diff });
    }

    // Tobillos: cada zapata pone su centro de presiones en p*. Una zapata en el aire se queda
    // plana respecto a la espinilla según la postura (lazo de posición suave).
    const total = Math.max(1, loads.izq + loads.der);
    for (const sd of SIDES) {
      const id = `zapata-${sd}`;
      if (loads[sd] > LOAD_ON) {
        // Si solo apoya un pie, ese pie lleva todo el momento; con dos, se reparte por carga.
        const F = on.length === 1 ? total : loads[sd];
        const peak = ACTUATORS[JOINT.get(id)!.actuator].peak;
        const tau = Math.max(-peak, Math.min(peak, -F * (cop.x - ankle[sd].x)));
        sim.command(id, { q: 0, dq: 0, kp: 0, kd: 0.3, tau });
      } else {
        const g = GAINS.M;
        sim.command(id, { q: target[id] ?? 0, dq: 0, tau: 0, kp: g.kp / 3, kd: g.kd });
      }
    }
  }
}
