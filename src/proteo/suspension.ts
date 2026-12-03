/**
 * Suspensión activa de Proteo en cuatro ruedas (Fase 6). Corre a bordo y solo lee sensores: la
 * orientación del torso estimada con la IMU y la célula de carga de cada rueda.
 *
 * Cada esquina (rueda) puede alargarse o acortarse ±3 cm en vertical respecto al cuerpo: los
 * brazos con el codo y el hombro, las piernas con la cadera y la rodilla (`fourWheelsSusp`). Tres
 * lazos lentos (integrales) mueven las esquinas:
 *
 * - **Nivel del cuerpo**: con la vertical estimada se calcula cuánto está cada esquina más alta o
 *   más baja de lo que estaría con el cuerpo nivelado (Δᵢ = xᵢ·upₓ + zᵢ·up_z, en el marco del
 *   cuerpo). La esquina baja se alarga y la alta se acorta. Así el torso sigue nivelado en una
 *   pendiente lateral o con una rueda sobre un bulto.
 * - **Reparto de carga en diagonal**: con cuatro apoyos, si el suelo está alabeado una diagonal
 *   carga y la otra se queda en el aire. w = (FL + RR − FR − RL)/total; se acorta la diagonal cargada
 *   y se alarga la otra.
 * - **Altura**: la media de las cuatro extensiones vuelve a cero (no sube ni baja el cuerpo).
 *
 * Los ángulos de las juntas los da la cinemática inversa; los lazos de posición de cada junta, con
 * su par limitado, hacen el resto.
 */
import * as THREE from 'three';
import { centerOfMass, DIM, forwardKinematics, JOINT, TOTAL_MASS, type JointAngles, type Pose } from './model';
import { GAINS, type ProteoSim } from './sim';
import { CORNERS, fourWheelsSusp, FOUR_SUSP, SUSP_TRAVEL } from './poses';
import type { Sensors } from './balance';

/** Juntas que mueve la suspensión (las de dirección y las ruedas son del control de las ruedas). */
export const SUSP_JOINTS = ['hombro-cabeceo', 'codo', 'cadera-cabeceo', 'rodilla', 'zapata'].flatMap((j) => [`${j}-izq`, `${j}-der`]);

/** Posición de cada esquina en el marco del cuerpo nivelado, respecto al centro de las cuatro (m). */
const CORNER_POS = (() => {
  const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: FOUR_SUSP.attitude }, FOUR_SUSP.q);
  const ps = CORNERS.map((c) => P.get(c)!.p);
  const cx = ps.reduce((a, p) => a + p.x, 0) / 4,
    cz = ps.reduce((a, p) => a + p.z, 0) / 4;
  return ps.map((p) => ({ x: p.x - cx, z: p.z - cz }));
})();
/** Diagonales: FL y RR (+1), FR y RL (−1). */
const DIAG = [1, -1, -1, 1];

/** Juntas sagitales de cada esquina (las que cargan el peso), de la rueda hacia el cuerpo. */
const LOAD_PATH: Record<string, string[]> = {
  'rueda-mano-izq': ['codo-izq', 'hombro-cabeceo-izq'],
  'rueda-mano-der': ['codo-der', 'hombro-cabeceo-der'],
  'rueda-pie-izq': ['rodilla-izq', 'cadera-cabeceo-izq'],
  'rueda-pie-der': ['rodilla-der', 'cadera-cabeceo-der'],
};

/**
 * Reparto estático del peso entre las ruedas de los brazos y las de los pies, con el modelo: el
 * centro de masa (encoders y orientación estimada) entre los dos ejes, por la regla de la palanca.
 */
export function staticLoads(enc: JointAngles, attitude: THREE.Quaternion): Record<string, number> {
  const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: { x: attitude.x, y: attitude.y, z: attitude.z, w: attitude.w } }, enc);
  const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(attitude).setY(0).normalize();
  const at = (id: string) => {
    const p = P.get(id)!.p;
    return p.x * fwd.x + p.z * fwd.z;
  };
  const c = centerOfMass(P);
  const xc = c.x * fwd.x + c.z * fwd.z;
  const xa = (at('rueda-mano-izq') + at('rueda-mano-der')) / 2,
    xl = (at('rueda-pie-izq') + at('rueda-pie-der')) / 2;
  const share = Math.max(0, Math.min(1, (xc - xl) / (xa - xl)));
  const W = TOTAL_MASS * 9.81;
  return { 'rueda-mano-izq': (share * W) / 2, 'rueda-mano-der': (share * W) / 2, 'rueda-pie-izq': ((1 - share) * W) / 2, 'rueda-pie-der': ((1 - share) * W) / 2 };
}

/**
 * Anticipación de carga (Jᵀ·F): el par que necesita cada junta para sostener la fuerza vertical de
 * su rueda en el punto de apoyo. Las fuerzas son las del reparto estático (`staticLoads`), no las
 * medidas: con las medidas se formaba otro lazo (más carga, más par, más carga) y el robot rebotaba.
 * Sin anticipación, los lazos de posición ceden bajo el peso: con el codo doblado, el brazo se
 * acorta, el morro baja, carga más el brazo y cede más (se comprobó: el robot volcaba de morros).
 */
export function loadFeedforward(enc: JointAngles, attitude: THREE.Quaternion, loads: Record<string, number>): JointAngles {
  const base: Pose = { p: { x: 0, y: 0, z: 0 }, q: { x: attitude.x, y: attitude.y, z: attitude.z, w: attitude.w } };
  const P = forwardKinematics(base, enc);
  const tau: JointAngles = {};
  for (const [wheel, path] of Object.entries(LOAD_PATH)) {
    const F = new THREE.Vector3(0, loads[wheel] ?? 0, 0);
    if (F.y <= 0) continue;
    const w = P.get(wheel)!.p;
    const contact = new THREE.Vector3(w.x, w.y - DIM.wheelRadius, w.z);
    for (const jid of path) {
      const j = JOINT.get(jid)!;
      const c = P.get(j.child)!;
      const axis = new THREE.Vector3(j.axis === 'x' ? 1 : 0, j.axis === 'y' ? 1 : 0, j.axis === 'z' ? 1 : 0).applyQuaternion(new THREE.Quaternion(c.q.x, c.q.y, c.q.z, c.q.w));
      const r = contact.clone().sub(new THREE.Vector3(c.p.x, c.p.y, c.p.z));
      // El motor equilibra el momento de la fuerza del suelo respecto a la junta.
      tau[jid] = -axis.dot(r.cross(F));
    }
  }
  return tau;
}

export const SUSP_GAINS = { level: 3, warp: 0.06, height: 1, rate: 60 };

export interface SuspInfo {
  /** Cabeceo y alabeo del cuerpo respecto al nivelado (rad; + morro abajo, + lado derecho abajo). */
  pitch: number;
  roll: number;
  /** Desequilibrio de carga en diagonal (−1…1). */
  warp: number;
  /** Extensión de cada esquina (m) y carga medida (N), en el orden de `CORNERS`. */
  ext: number[];
  loads: number[];
  /** Alguna esquina al final de su recorrido. */
  atLimit: boolean;
}

export class Suspension {
  enabled = true;
  gains = { ...SUSP_GAINS };
  readonly ext = [0, 0, 0, 0];
  info: SuspInfo | null = null;
  private clock = Infinity;
  /** Fracción de la anticipación de carga: entra en 0,5 s (si entra de golpe, se suma al lazo de posición, que ya sostenía el peso, y el robot salta). */
  private ffScale = 0;

  reset(ffScale = 0) {
    this.ext.fill(0);
    this.clock = Infinity;
    this.ffScale = ffScale;
  }

  /** Ángulos de las juntas para las extensiones actuales. */
  posture(): JointAngles {
    return fourWheelsSusp(this.enabled ? this.ext : [0, 0, 0, 0]).q;
  }

  /**
   * Un paso. `attitude`: orientación del torso estimada (mundo ← torso). Manda las juntas de la
   * suspensión a `rate` Hz.
   */
  control(sim: ProteoSim, s: Pick<Sensors, 'loads' | 'joints'>, attitude: THREE.Quaternion, dt: number) {
    // La vertical del mundo vista desde el cuerpo nivelado.
    const A0 = new THREE.Quaternion(FOUR_SUSP.attitude.x, FOUR_SUSP.attitude.y, FOUR_SUSP.attitude.z, FOUR_SUSP.attitude.w);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(attitude.clone().invert()).applyQuaternion(A0);
    const loads = CORNERS.map((c) => s.loads[c] ?? 0);
    const total = loads.reduce((a, b) => a + b, 0);
    const warp = total > 20 ? (loads[0] + loads[3] - loads[1] - loads[2]) / total : 0;
    const g = this.gains;
    if (this.enabled) {
      const mean = this.ext.reduce((a, b) => a + b, 0) / 4;
      for (let i = 0; i < 4; i++) {
        // Δ < 0: la esquina está más baja de lo que estaría nivelada → alargarla.
        const delta = CORNER_POS[i].x * up.x + CORNER_POS[i].z * up.z;
        const rate = -g.level * delta - g.warp * warp * DIAG[i] - g.height * mean;
        this.ext[i] = Math.max(-SUSP_TRAVEL, Math.min(SUSP_TRAVEL, this.ext[i] + rate * dt));
      }
    }
    this.info = {
      pitch: Math.atan2(-up.x, up.y),
      roll: Math.atan2(-up.z, up.y),
      warp,
      ext: [...this.ext],
      loads,
      atLimit: this.ext.some((e) => Math.abs(e) >= SUSP_TRAVEL - 1e-4),
    };
    this.ffScale = Math.min(1, this.ffScale + dt / 0.5);
    this.clock += dt;
    if (this.clock < 1 / g.rate) return;
    this.clock = 0;
    const q = this.posture();
    const enc: JointAngles = {};
    for (const j of s.joints) enc[j.id] = j.q;
    const ff = loadFeedforward(enc, attitude, staticLoads(enc, attitude));
    for (const id of SUSP_JOINTS) {
      const gj = GAINS[JOINT.get(id)!.actuator];
      sim.command(id, { q: q[id] ?? 0, dq: 0, tau: this.ffScale * (ff[id] ?? 0), kp: gj.kp, kd: gj.kd });
    }
  }
}
