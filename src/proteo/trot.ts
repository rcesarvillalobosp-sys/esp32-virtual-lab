/**
 * Trote a cuatro patas (Proteo v2, paso B). Las patas se mueven por parejas en diagonal (mano izquierda
 * con pie derecho, mano derecha con pie izquierdo): mientras una pareja está en el aire, el robot se
 * apoya en la otra. Es una marcha dinámica: con dos apoyos el centro de masa no está dentro de un
 * polígono, solo cerca de la diagonal, y lo que lo sostiene es el ritmo y dónde se ponen los pies.
 *
 * Solo lee sensores (encoders, IMU estimada, células de carga de las ruedas):
 * - **Velocidad del cuerpo:** odometría de las patas. Con las ruedas de apoyo fijas al suelo, el cuerpo
 *   se mueve lo contrario que esos pies vistos desde el torso.
 * - **Dónde pisar:** bajo la cadera en mitad del apoyo, más una corrección por la velocidad que sobra o
 *   falta (regla de Raibert), adelante y de lado. Así recupera los tumbos.
 * - **Nivel:** el error de orientación (alabeo y cabeceo, con la velocidad del giróscopo) estira o
 *   encoge las patas de apoyo.
 * - **Pares:** el peso, repartido entre los pies de apoyo, por Jᵀ·F.
 *
 * Las ruedas de apoyo se bloquean como pies; las del aire quedan libres.
 */
import * as THREE from 'three';
import { centerOfMass, forwardKinematics, JOINTS, TOTAL_MASS, type JointAngles } from './model';
import { GAINS, type ProteoSim } from './sim';
import { CORNERS, FOUR_SUSP } from './poses';
import { limbIK, wheelPose } from './limbik';
import { limbFeedforward, wheelPins, WALK_OFFSETS } from './crawl';
import type { Sensors } from './balance';
import { heading } from './worldmap';

const A0 = new THREE.Quaternion(FOUR_SUSP.attitude.x, FOUR_SUSP.attitude.y, FOUR_SUSP.attitude.z, FOUR_SUSP.attitude.w);
/** Parejas en diagonal (índices de `CORNERS`: mano izq., mano der., pie izq., pie der.). */
const PAIRS = [
  [0, 3],
  [1, 2],
];

export const TROT_PARAMS = {
  /**
   * Medio ciclo: lo que dura cada pareja en el aire (s). Como un perro, más rápido cuanto más corre:
   * `half` hasta `vSlow` m/s, bajando en línea hasta `halfFast` a `vFast` m/s. Así el paso no se alarga
   * más de lo que llegan las patas.
   */
  half: 0.3,
  halfFast: 0.2,
  vSlow: 0.4,
  vFast: 0.8,
  /** Altura del paso (m). */
  lift: 0.05,
  /** Velocidad máxima (m/s; con el par de caderas y rodillas llega a 0,85) y aceleración (m/s²). */
  vMax: 0.8,
  acc: 0.3,
  /** Frenada (m/s²): más fuerte que la aceleración. */
  dec: 0.8,
  /**
   * Tropiezo: la velocidad del plan no va más de `lag` m/s por delante de la medida. Si el cuerpo se
   * frena de golpe (el pie da contra una cuesta), el plan no sigue corriendo sin él.
   */
  lag: 0.15,
  /** Raibert: m de corrección del pie por m/s de error de velocidad (adelante, de lado). */
  kx: 0.08,
  kz: 0.1,
  /** Nivel: rad de corrección por rad de error y por rad/s. */
  kp: 0.3,
  kd: 0.03,
  /** Rumbo: rad de corrección por rad de error y por rad/s. */
  ky: 0.3,
  kdy: 0.03,
  /** Giro máximo (rad/s). */
  turnMax: 0.4,
  /** Carga que cuenta como apoyo al bajar el pie (N). */
  touch: 15,
  /** Pendiente: s del filtro de la estimada, cuánto la sigue el torso (0–1) y máximo (rad). */
  slopeTau: 0.4,
  slopeFollow: 1,
  slopeMax: 0.5,
  /** En cuesta, más despacio: la velocidad máxima se multiplica por 1 − slow·|pendiente| (mín. 0,3). */
  slow: 1.5,
  /** El pie baja hasta este margen por debajo del suelo previsto, y para al notarlo (m). */
  reach: 0.02,
};

/**
 * Postura de trote: los pies como en el gateo, pero desplazados para que su centro quede bajo el
 * centro de masa (con dos apoyos en diagonal, la diagonal pasa por él). Devuelve las juntas.
 */
export function trotStance(q0: JointAngles): JointAngles {
  const q = { ...q0 };
  const d = new THREE.Vector3();
  for (let it = 0; it < 3; it++) {
    CORNERS.forEach((c, i) => Object.assign(q, limbIK(c, new THREE.Vector3(WALK_OFFSETS[i].x + d.x, WALK_OFFSETS[i].y, WALK_OFFSETS[i].z + d.z), A0, q, 30).q));
    const com = centerOfMass(forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: FOUR_SUSP.attitude }, q));
    const c = CORNERS.map((k) => wheelPose(k, q, A0).p).reduce((a, r) => a.add(r), new THREE.Vector3()).multiplyScalar(1 / 4);
    d.x += com.x - c.x;
    d.z += com.z - c.z;
  }
  return q;
}

export interface TrotInfo {
  /** Pareja en el aire (0 o 1) y medios ciclos dados. */
  swing: number;
  steps: number;
  /** Velocidad medida (odometría de las patas, m/s) y pedida. */
  v: number;
  vz: number;
  vCmd: number;
  /** Error de nivel (alabeo y cabeceo, rad). */
  roll: number;
  pitch: number;
  /** Error de la cinemática inversa más grande (m). */
  ikErr: number;
  /** Medio ciclo en curso (s): más corto cuanto más corre. */
  half: number;
}

export class Trot {
  readonly p = { ...TROT_PARAMS };
  /** Velocidad pedida (m/s); se recorta a `vMax`. 0: trota en el sitio hasta `stop()`. */
  v = 0;
  /** Giro pedido (rad/s, positivo a la izquierda). */
  turn = 0;
  info: TrotInfo = { swing: 0, steps: 0, v: 0, vz: 0, vCmd: 0, roll: 0, pitch: 0, ikErr: 0, half: TROT_PARAMS.half };
  /** Pies (marco del suelo) y cuerpo. */
  readonly feet: THREE.Vector3[];
  readonly body = new THREE.Vector3();
  /** Dónde va cada pie respecto al cuerpo (centrado bajo el centro de masa). */
  readonly offsets: THREE.Vector3[];
  /** Dónde estaban los pies respecto al cuerpo al empezar (en el gateo): parado, el cuerpo vuelve ahí. */
  readonly home: THREE.Vector3[];
  q: JointAngles;
  private vCmd = 0;
  private t0: number | null = null;
  /** Medio ciclo en curso (s): se fija al empezarlo. */
  private halfNow = TROT_PARAMS.half;
  private swing = 0;
  private from: THREE.Vector3[] = [];
  private stance = [true, true, true, true];
  private stopping = false;
  private halted = false;
  private pins = wheelPins();
  private prev: (THREE.Vector3 | null)[] = [null, null, null, null];
  private vMeas = new THREE.Vector3();
  /** Pendiente estimada del suelo bajo los pies (dy/dx, dy/dz, marco sin rumbo). */
  readonly slope = { x: 0, z: 0 };
  /** Última medida de cada diagonal apoyada (del primer pie al segundo, marco sin rumbo). */
  private diag: (THREE.Vector3 | null)[] = [null, null];
  /** Rumbo pedido (IMU, rad). */
  private yaw: number | null = null;

  /** Para volver a rodar en marcha: acaba el medio ciclo y apoya las cuatro (`landed`). */
  private rolling = false;

  /**
   * Empieza sobre los cuatro pies, con las juntas `q0`, yendo ya a `v0` (m/s; viene rodando) y con el
   * rumbo `yaw` (IMU, rad; por defecto el que tenga al empezar).
   */
  constructor(q0: JointAngles, v0 = 0, yaw: number | null = null) {
    this.yaw = yaw;
    this.q = { ...q0 };
    this.vCmd = v0;
    this.vMeas.x = v0;
    const rel = CORNERS.map((c) => wheelPose(c, q0, A0).p);
    // Centro de los pies bajo el centro de masa: con dos apoyos en diagonal, la diagonal pasa por él.
    const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: FOUR_SUSP.attitude }, q0);
    const com = centerOfMass(P);
    const c = rel.reduce((a, r) => a.add(r), new THREE.Vector3()).multiplyScalar(1 / 4);
    const d = new THREE.Vector3(com.x - c.x, 0, com.z - c.z);
    this.offsets = rel.map((r) => r.clone().add(d));
    this.feet = rel.map((r) => r.clone());
    this.home = rel;
  }


  /** Acaba el medio ciclo y apoya las cuatro patas sin frenar, para pasar a rodar. */
  roll() {
    this.rolling = true;
  }
  /** Tras `roll()`: las cuatro patas apoyadas en su postura de trote, aún en marcha. */
  get landed() {
    return this.rolling && this.halted;
  }
  /** Velocidad pedida en este momento (m/s). */
  get speed() {
    return this.vCmd;
  }

  /** Acaba el medio ciclo y se queda parado sobre los cuatro pies. */
  stop() {
    this.stopping = true;
  }
  /** Parado sobre los cuatro pies tras `stop()`, con el cuerpo donde lo tenía el gateo. */
  get idle() {
    const c = this.homeBody();
    return this.halted && Math.hypot(c.x - this.body.x, c.z - this.body.z) < 0.003;
  }
  /** Dónde tendría el cuerpo el gateo con los pies de ahora. */
  private homeBody() {
    return [0, 1, 2, 3].reduce((a, i) => a.add(this.feet[i].clone().sub(this.home[i])), new THREE.Vector3()).multiplyScalar(1 / 4);
  }

  /** El pie apoya: en el plan, sobre el plano de la pendiente que pasa por los otros apoyos. */
  private land(i: number) {
    this.stance[i] = true;
    const o = [0, 1, 2, 3].filter((k) => k !== i && this.stance[k]);
    if (!o.length) return;
    const m = o.reduce((a, k) => a.add(this.feet[k]), new THREE.Vector3()).multiplyScalar(1 / o.length);
    const f = this.feet[i];
    f.y = m.y + (f.x - m.x) * this.slope.x + (f.z - m.z) * this.slope.z;
  }

  /**
   * Pendiente con las dos diagonales: las patas de una pareja apoyan a la vez, y su diferencia de
   * altura medida (encoders y orientación de la IMU) da la pendiente a lo largo de esa diagonal. Con
   * las dos, la de x y la de z. No integra nada: no deriva, y un error de nivel del torso no la cambia.
   */
  private fitSlope(dt: number) {
    const [a, b] = this.diag;
    if (!a || !b) return;
    const det = a.x * b.z - a.z * b.x;
    if (Math.abs(det) < 1e-4) return;
    const lim = Math.tan(this.p.slopeMax);
    const sx = Math.max(-lim, Math.min(lim, (a.y * b.z - a.z * b.y) / det));
    const sz = Math.max(-lim, Math.min(lim, (a.x * b.y - a.y * b.x) / det));
    const k = Math.min(1, dt / this.p.slopeTau);
    this.slope.x += (sx - this.slope.x) * k;
    this.slope.z += (sz - this.slope.z) * k;
  }

  control(sim: ProteoSim, s: Sensors, attitude: THREE.Quaternion, dt: number) {
    const t = s.t;
    const P = this.p;
    const load = (i: number) => s.loads[CORNERS[i]] ?? 0;
    const enc: JointAngles = Object.fromEntries(s.joints.map((j) => [j.id, j.q]));
    this.t0 ??= t;

    // Velocidad del cuerpo por la odometría de las patas de apoyo (marco del suelo, sin rumbo).
    const yawFree = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -heading(attitude)).multiply(attitude);
    const vs: THREE.Vector3[] = [];
    const rel = CORNERS.map((c, i) => {
      const p = wheelPose(c, enc, yawFree).p;
      // Solo los pies que cargan: uno de apoyo que aún no toca se mueve con la pata.
      if (this.stance[i] && this.prev[i] && load(i) > P.touch) vs.push(this.prev[i]!.clone().sub(p));
      this.prev[i] = p;
      return p;
    });
    if (vs.length) {
      const d = vs.reduce((a, b) => a.add(b), new THREE.Vector3()).multiplyScalar(1 / vs.length);
      this.vMeas.lerp(d.multiplyScalar(1 / dt), Math.min(1, dt / 0.06));
    }
    // Diagonales apoyadas: las dos ruedas cargan.
    PAIRS.forEach(([i, j], k) => {
      if (this.stance[i] && this.stance[j] && load(i) > P.touch && load(j) > P.touch) this.diag[k] = rel[j].clone().sub(rel[i]);
    });

    // Velocidad pedida, con rampa; el cuerpo del plan avanza con ella.
    const vLim = P.vMax * Math.max(0.3, 1 - P.slow * Math.hypot(this.slope.x, this.slope.z));
    const want = this.stopping ? 0 : Math.max(-vLim, Math.min(vLim, this.v));
    const up = Math.abs(want) > Math.abs(this.vCmd) && Math.sign(want) !== -Math.sign(this.vCmd);
    const rate = (up ? P.acc : P.dec) * dt;
    this.vCmd += Math.max(-rate, Math.min(rate, want - this.vCmd));
    // Tropiezo; en los dos primeros medios ciclos la odometría de las patas aún no vale (viene rodando).
    if (this.info.steps >= 2) {
      if (this.vCmd > 0) this.vCmd = Math.min(this.vCmd, Math.max(0, this.vMeas.x) + P.lag);
      else if (this.vCmd < 0) this.vCmd = Math.max(this.vCmd, Math.min(0, this.vMeas.x) - P.lag);
    }
    this.body.x += this.vCmd * dt;

    // Fase del medio ciclo.
    const u = (t - this.t0) / this.halfNow;
    if (!this.halted && u >= 1) {
      this.t0 = t;
      const f = Math.min(1, Math.max(0, (Math.abs(this.vCmd) - P.vSlow) / (P.vFast - P.vSlow)));
      this.halfNow = P.half + (P.halfFast - P.half) * f;
      this.info.steps++;
      // La pareja que estaba en el aire apoya ya, haya notado el suelo o no.
      for (const i of PAIRS[this.swing]) if (!this.stance[i]) this.land(i);
      if (this.rolling || (this.stopping && Math.abs(this.vCmd) < 0.02 && this.info.steps % 2 === 0)) this.halted = true;
      else {
        this.swing = 1 - this.swing;
        for (const i of PAIRS[this.swing]) {
          this.stance[i] = false;
          this.from[i] = this.feet[i].clone();
        }
      }
    }
    const uu = Math.min(1, (t - this.t0) / this.halfNow);

    // Pies en el aire: hacia bajo la cadera en mitad del próximo apoyo, más la corrección de Raibert.
    if (!this.halted)
      for (const i of PAIRS[this.swing]) {
        if (this.stance[i]) continue;
        const bodyTd = this.body.x + this.vCmd * (1 - uu) * this.halfNow;
        const tx = bodyTd + this.offsets[i].x + (this.vCmd * this.halfNow) / 2 + P.kx * (this.vMeas.x - this.vCmd);
        const tz = this.body.z + this.offsets[i].z + P.kz * this.vMeas.z;
        const a = this.from[i];
        const h = smooth(uu);
        // Baja hacia donde estará el suelo según la pendiente, un poco por debajo; para al notarlo.
        const dy = (tx - a.x) * this.slope.x + (tz - a.z) * this.slope.z - P.reach;
        this.feet[i].set(a.x + (tx - a.x) * h, a.y + dy * h + P.lift * Math.sin(Math.PI * uu), a.z + (tz - a.z) * h);
        // Toca antes de tiempo: ya apoya.
        if (uu > 0.6 && load(i) > P.touch) this.land(i);
      }

    // Nivel: el error de orientación respecto a la de cuatro ruedas (sin rumbo) estira o encoge las patas.
    // Pendiente: plano por los cuatro pies (mínimos cuadrados). El torso se inclina con ella: así las
    // patas trabajan en su recorrido de llano.
    this.fitSlope(dt);
    const sx = Math.atan(this.slope.x) * P.slopeFollow, sz = Math.atan(this.slope.z) * P.slopeFollow;
    const Ad = new THREE.Quaternion()
      .setFromAxisAngle(new THREE.Vector3(0, 0, 1), sx)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -sz))
      .multiply(A0);
    const err = yawFree.clone().multiply(Ad.clone().invert());
    const e = rotVec(err);
    const g = s.imu.gyro;
    const w = new THREE.Vector3(g.x, g.y, g.z).applyQuaternion(yawFree);
    // Rumbo: el que tenía al empezar, más el giro pedido. Lo mantiene girando las patas de apoyo.
    const hd = heading(attitude);
    this.yaw ??= hd;
    if (!this.halted) this.yaw += Math.max(-P.turnMax, Math.min(P.turnMax, this.stopping ? 0 : this.turn)) * dt;
    const ey = Math.atan2(Math.sin(hd - this.yaw), Math.cos(hd - this.yaw));
    const gy = new THREE.Vector3(g.x, g.y, g.z).applyQuaternion(attitude).y;
    const corr = new THREE.Vector3(P.kp * e.x + P.kd * w.x, P.ky * ey + P.kdy * gy, P.kp * e.z + P.kd * w.z);
    this.info = { ...this.info, swing: this.swing, v: this.vMeas.x, vz: this.vMeas.z, vCmd: this.vCmd, roll: e.x, pitch: e.z, half: this.halfNow };

    // Altura del cuerpo: la del plan sobre la media de los pies.
    const meanY = this.feet.reduce((a, f) => a + f.y, 0) / 4;
    this.body.y = meanY - this.offsets.reduce((a, f) => a + f.y, 0) / 4;
    // El cuerpo sigue (de lado) al centro de los pies de apoyo, para no alejarse de la diagonal.
    const st = [0, 1, 2, 3].filter((i) => this.stance[i]);
    const cz = st.reduce((a, i) => a + this.feet[i].z - this.offsets[i].z, 0) / st.length;
    // Parado sobre los cuatro, el cuerpo se desliza a donde lo tenía el gateo, para que el gateo siga.
    const home = this.halted ? this.homeBody() : null;
    if (home) this.body.x += (home.x - this.body.x) * Math.min(1, dt / 0.3);
    this.body.z += ((home?.z ?? cz) - this.body.z) * Math.min(1, dt / 0.3);

    let worst = 0;
    for (let i = 0; i < 4; i++) {
      const rel = this.feet[i].clone().sub(this.body);
      if (this.stance[i]) rel.add(new THREE.Vector3().crossVectors(corr, rel));
      const r = limbIK(CORNERS[i], rel, Ad, this.q, 3);
      Object.assign(this.q, r.q);
      worst = Math.max(worst, r.err);
    }
    this.info.ikErr = worst;
    const W = TOTAL_MASS * 9.81;
    const loads = this.stance.map((on) => (on ? W / st.length : 0));
    const ff = limbFeedforward(enc, attitude, loads);
    for (const j of JOINTS) {
      if (j.wheel) continue;
      const gg = GAINS[j.actuator];
      sim.command(j.id, { q: this.q[j.id] ?? 0, dq: 0, tau: ff[j.id] ?? 0, kp: gg.kp, kd: gg.kd });
    }
    this.pins(sim, s, attitude, this.stance);
  }
}

const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/** Vector de rotación (eje × ángulo, de −π a π) de un cuaternio. q y −q son el mismo giro: se toma w ≥ 0. */
function rotVec(q: THREE.Quaternion) {
  const k = q.w < 0 ? -1 : 1;
  const s = Math.sqrt(Math.max(0, 1 - q.w * q.w));
  const a = 2 * Math.atan2(s, k * q.w);
  return s < 1e-9 ? new THREE.Vector3() : new THREE.Vector3(q.x, q.y, q.z).multiplyScalar((k * a) / s);
}
