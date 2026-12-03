/**
 * Modos de Proteo sobre ruedas y la transformación entre ellos (Fase 6), con la física: dos ruedas
 * (péndulo invertido, Fase 5) ⇄ cuatro ruedas (brazos al suelo, con suspensión activa).
 *
 * Corre a bordo y solo lee sensores (`Sensors`: tiempo, encoders, IMU, células de carga). Un único
 * estimador de orientación sirve a todos los controladores.
 *
 * **De dos a cuatro ruedas**
 * 1. *Plegar* (3 s + 1 s): equilibrándose sobre dos ruedas, las juntas van a la postura de
 *    transición (`transitionPose`): torso echado 75° y las ruedas de los pies bajo el centro de
 *    masa, con los brazos 3 cm más cortos para que no toquen. El modelo del péndulo y la K del LQR
 *    se recalculan cada 0,1 s para la postura del momento. Luego los brazos bajan despacio y el
 *    equilibrio adelanta un poco el centro de masa, hasta que las células de carga de las manos
 *    notan el suelo.
 * 2. *Apoyar* (3 s): se apaga el equilibrio y el robot cae unos milímetros sobre las manos. Los
 *    brazos se quedan donde tocaron y sus ruedas, fijas en el suelo, hacen de ancla. Las piernas van
 *    a la postura de cuatro ruedas y sus ruedas ruedan hacia atrás lo que pide el plan: el centro de
 *    masa queda cada vez más entre los dos ejes y el peso pasa a los brazos.
 * 3. *Cuatro ruedas*: conducción (Fase 3) con la suspensión activa.
 *
 * **De cuatro a dos ruedas** (parado): *recoger* (3 s), lo mismo al revés, brazos fijos y ruedas de
 * los pies rodando hacia delante, hasta que el centro de masa queda 3 cm por delante del eje de los
 * pies (los brazos aún cargan); *levantar* (3 s): se enciende el equilibrio, que adelanta el eje bajo
 * el centro de masa y levanta los brazos; las juntas vuelven a la postura de dos ruedas.
 *
 * Lo que se probó y no funcionó está en el documento de la fase.
 */
import * as THREE from 'three';
import { centerOfMass, DIM, rimGain, forwardKinematics, JOINT, JOINTS, TOTAL_MASS, type JointAngles, type Pose } from './model';
import { GAINS, type ProteoSim } from './sim';
import { AttitudeEstimator } from './estimator';
import { TwoWheelBalance, type TwoWheelMode } from './twowheels';
import { steeringJoint, WheelDrive } from './wheels';
import { loadFeedforward, staticLoads, Suspension } from './suspension';
import { CORNERS, FOUR_SUSP, transitionPose, TWO_WHEELS } from './poses';
import { threeLoads, threeStance, type ThreeStance } from './tripod';
import type { Sensors } from './balance';
import { Crawl, limbFeedforward, WALK_OFFSETS } from './crawl';
import { limbIK, wheelPose } from './limbik';
import { Trot, TROT_PARAMS, trotStance } from './trot';
import { Jump } from './jump';
import { offFour, Recovery, ROUTINES } from './recovery';
import type { DepthFrame, Guard } from './perception';
import { heading } from './worldmap';
import type { Navigator } from './nav';

export type WheelMode = 'dos' | 'a-cuatro' | 'cuatro' | 'a-dos';
export type Stage = 'dos' | 'plegar' | 'apoyar' | 'cuatro' | 'recoger' | 'levantar' | 'andar' | 'saltar' | 'caido' | 'levantarse' | 'tres';

export const TRANSFORM_TIMES = { fold: 3, reach: 1, settle: 1, lean: 3, gather: 3, rise: 3 };
/**
 * Mientras bajan los brazos, el equilibrio adelanta el centro de masa: inclinación pedida (rad) al
 * final de la bajada. Al tocar el suelo y apagarse el equilibrio, el robot cae unos milímetros sobre
 * las manos en vez de hacia atrás.
 */
const LEAN = 0.2;
/** Al volver a dos ruedas, el centro de masa queda 3 cm por delante del eje de los pies: los brazos aún cargan cuando se enciende el equilibrio. */
const AHEAD = 0.03;
/** Ganancias de la rueda que se sujeta al suelo (N·m/rad, N·m·s/rad). */
const PIN = { kp: rimGain(6600), kd: rimGain(200) };
/** Amortiguación extra de hombro y codo sobre cuatro apoyos: frena el vaivén de la carga entre brazos y piernas. */
const KD_MUL: Record<string, number> = { codo: 3, 'hombro-cabeceo': 3 };
/** Carga en las ruedas de los brazos que cuenta como apoyo (N). */
const ARM_CONTACT = 20;
/** Velocidad máxima para levantar o bajar una pata rodando, y mientras cambia la postura (m/s). */
const THREE_V = 0.5;
/** Pasos para recolocar las ruedas antes de levantar una: duración (s) y altura (m). */
const STEP_T = 0.6;
const STEP_H = 0.04;
const A4 = new THREE.Quaternion(FOUR_SUSP.attitude.x, FOUR_SUSP.attitude.y, FOUR_SUSP.attitude.z, FOUR_SUSP.attitude.w);
type ThreeStep = { to: JointAngles; dur: number; lift?: boolean; swing?: number };
const ARM_JOINTS = ['hombro-cabeceo', 'hombro-alabeo', 'humeral', 'codo'].flatMap((j) => [`${j}-izq`, `${j}-der`]);

const R = DIM.wheelRadius;
/** Distancia horizontal de los ejes de los pies a los de los brazos (m, + pies delante), con unas juntas y el cabeceo de cuatro ruedas. */
function wheelbase(q: JointAngles) {
  const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: FOUR_SUSP.attitude }, q);
  const x = (id: string) => P.get(id)!.p.x;
  return (x('rueda-pie-izq') + x('rueda-pie-der') - x('rueda-mano-izq') - x('rueda-mano-der')) / 2;
}
const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
function lerpPose(a: JointAngles, b: JointAngles, u: number): JointAngles {
  const q: JointAngles = {};
  for (const j of JOINTS) {
    if (j.wheel) continue;
    const x = a[j.id] ?? 0,
      y = b[j.id] ?? 0;
    q[j.id] = x + (y - x) * u;
  }
  return q;
}

export interface ModesInfo {
  mode: WheelMode;
  stage: Stage;
  /** Avance de la etapa (0–1). */
  progress: number;
  /** Carga medida en las ruedas de los brazos y de los pies (N). */
  armLoad: number;
  legLoad: number;
  /** Último aviso (p. ej., por qué no se transforma). */
  note: string;
}

export class ProteoModes {
  readonly est = new AttitudeEstimator();
  readonly drive = new WheelDrive();
  readonly susp = new Suspension();
  /** Equilibrio sobre dos ruedas (en dos ruedas y en las etapas que lo usan). */
  two: TwoWheelBalance | null = null;
  mode: WheelMode;
  stage: Stage;
  /** Controlador del equilibrio sobre dos ruedas (también el de las etapas que lo usan). */
  balanceMode: TwoWheelMode = 'lqr';
  /** Órdenes de avance y giro (m/s, rad/s). En cuatro ruedas, sin órdenes se queda frenado. */
  v = 0;
  turn = 0;
  /** Postura de transición al plegarse, con los brazos 3 cm más cortos (no tocan mientras se pliega)… */
  readonly trans = transitionPose(0, -0.03);
  /** …y la de bajar los brazos hasta el suelo (1,5 cm más largos de lo justo: tocan antes de llegar). */
  readonly reach = transitionPose(0, 0.015);
  /** La de transición con el centro de masa 1 cm por delante del eje de los pies (para volver a dos ruedas). */
  readonly transAhead = transitionPose(AHEAD);
  info: ModesInfo;
  private t0 = 0;
  private lastRetune = -Infinity;
  private from: JointAngles = {};
  /** Carga medida en cada rueda (orden de `CORNERS`, N). */
  loads = [0, 0, 0, 0];
  /** Salto y aterrizaje (Fase 8): en la etapa «saltar». */
  readonly jump = new Jump();
  /** Desde cuándo no carga ninguna rueda en cuatro ruedas (s; para detectar una caída). */
  private airSince: number | null = null;
  /** Detectar caídas en cuatro ruedas y aterrizar blando (se puede apagar para comparar). */
  catchFalls = true;
  /** Gateo (Fase 7): en la etapa «andar». */
  crawl: Crawl | null = null;
  /** Marcha a cuatro patas: gateo (estático, una pata cada vez) o trote (dinámico, por parejas en diagonal). */
  gait: 'gateo' | 'trote' = 'gateo';
  trot: Trot | null = null;
  /** Cambio de postura sobre cuatro ruedas rodando (paso C): de rodar a trotar o al revés. */
  private blend: { from: JointAngles; to: JointAngles; t0: number; dur: number; then: 'trote' | 'cuatro'; yaw: number } | null = null;
  /** Levantarse solo (Fase 9): en la etapa «levantarse». */
  readonly recovery = new Recovery();
  /** Tras volcar, levantarse solo al segundo de estar quieto (si no, espera a `toRecover`). */
  autoRecover = true;
  /** Desde cuándo está volcado en cuatro ruedas o andando, y desde cuándo en el suelo. */
  private tippedSince: number | null = null;
  private fallenAt: number | null = null;
  /** La última rutina no pudo: no se reintenta sola. */
  private gaveUp = false;
  /** Freno por sensores (Fase 10): en cuatro ruedas limita la velocidad al espacio libre que ven las cámaras. */
  guard: Guard | null = null;
  /** Fase 13: navegación a un punto del mapa (necesita el freno con memoria). */
  nav: Navigator | null = null;
  private frame: DepthFrame | null = null;
  /** Entrega la última nube de las cámaras de profundidad (como `sense` con la IMU). */
  look(f: DepthFrame | null) {
    this.frame = f;
  }
  /**
   * Tres ruedas (v2): la extremidad levantada, su postura y los cambios de postura que quedan (rodando).
   * `lift`: al empezar ese tramo la rueda deja de ser de apoyo (true) o vuelve a serlo al acabarlo (false).
   * `swing`: en ese tramo da un paso esa extremidad (se levanta, va a su sitio nuevo y apoya).
   */
  three: { st: ThreeStance; steps: ThreeStep[]; from: JointAngles; t0: number; up: number } | null = null;
  /** Se ha pedido volver a cuatro ruedas desde el gateo. */
  private leaving = false;
  /** Ángulo de cada rueda de los pies y cabeceo de su espinilla al empezar a apoyarse. */
  private pin: { wheel: Record<string, number>; pitch: Record<string, number>; rel0: number } | null = null;

  /** `start`: «caido» es encenderlo tumbado en el suelo (se levanta solo al acabar de calibrar). */
  constructor(start: 'dos' | 'cuatro' | 'caido', balanceMode: TwoWheelMode = 'lqr') {
    this.balanceMode = balanceMode;
    this.drive.est = this.est;
    this.drive.ownEstimator = false;
    this.drive.posture = FOUR_SUSP.q;
    this.mode = start === 'caido' ? 'cuatro' : start;
    this.stage = start;
    if (start === 'dos') this.newBalance(TWO_WHEELS);
    else this.drive.brake();
    this.info = { mode: this.mode, stage: this.stage, progress: 1, armLoad: 0, legLoad: 0, note: '' };
  }

  private newBalance(q: JointAngles) {
    const b = new TwoWheelBalance(q, this.balanceMode);
    b.est = this.est;
    this.two = b;
  }

  /** Muestra de la IMU (cada paso de la física). */
  sense(s: Pick<Sensors, 't' | 'imu'>, dt: number) {
    if (this.two && this.usesBalance()) this.two.sense(s, dt);
    else {
      // En cuatro ruedas, como sobre dos: se quita del acelerómetro la aceleración del avance
      // (derivada de la velocidad de las ruedas), o al arrancar el filtro creería que cabecea y
      // las cámaras verían el suelo como un obstáculo.
      const a = this.stage === 'cuatro' || this.stage === 'tres' ? this.fwdAcc().applyQuaternion(this.est.q.clone().invert()) : new THREE.Vector3();
      let f = new THREE.Vector3(s.imu.accel.x - a.x, s.imu.accel.y - a.y, s.imu.accel.z - a.z);
      // Trotando, cada paso es un golpe y el acelerómetro casi nunca marca solo la gravedad: el filtro
      // no corregía y la orientación derivaba unos 0,3°/s. Se le da la media de unos 0,3 s, tomada
      // en el marco del mundo: en un ciclo de trote el cuerpo apenas acelera de media.
      if (this.trot) {
        const w = f.clone().applyQuaternion(this.est.q);
        this.accAvg = this.accAvg ? this.accAvg.lerp(w, Math.min(1, dt / 0.3)) : w;
        f = this.accAvg.clone().applyQuaternion(this.est.q.clone().invert());
      } else this.accAvg = null;
      this.est.update({ gyro: s.imu.gyro, accel: f }, dt);
    }
  }

  /** Media del acelerómetro en el mundo mientras trota. */
  private accAvg: THREE.Vector3 | null = null;
  /** Aceleración del avance en el mundo (m/s²), según las ruedas y el rumbo estimado. */
  private acc = { a: 0, v: 0 };
  private fwdAcc() {
    const yaw = heading(this.est.q);
    return new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(this.acc.a);
  }

  private usesBalance() {
    return this.stage === 'dos' || this.stage === 'plegar' || this.stage === 'levantar';
  }

  /** Pide pasar a cuatro ruedas. Devuelve false (y el motivo en `info.note`) si ahora no se puede. */
  toFour(t: number): boolean {
    if (this.stage !== 'dos' || !this.two) return this.refuse('Solo desde dos ruedas.');
    if (this.est.calibrating) return this.refuse('Espera: calibrando la IMU.');
    const i = this.two.info;
    if (!i || Math.abs(i.v) > 0.15 || Math.abs(i.theta) > 0.1) return this.refuse('Para y equilíbrate antes de transformar.');
    this.mode = 'a-cuatro';
    this.begin('plegar', t, this.two.posture);
    this.two.v = 0;
    this.two.turn = 0;
    return true;
  }

  /** Pide pasar a dos ruedas (parado en cuatro ruedas). */
  toTwo(t: number): boolean {
    if (this.stage !== 'cuatro') return this.refuse('Solo desde cuatro ruedas.');
    if (Math.abs(this.drive.vEst) > 0.05 || Math.abs(this.drive.wEst) > 0.1) return this.refuse('Para antes de transformar.');
    this.mode = 'a-dos';
    this.begin('recoger', t, this.susp.posture());
    return true;
  }

  /**
   * Pide pasar a andar a cuatro patas (parado en cuatro ruedas). Primero coloca los pies en la postura
   * de gateo, paso a paso; luego `v` > 0 avanza, `v` < 0 retrocede y 0 se para tras el ciclo.
   */
  toWalk(t: number, gait: 'gateo' | 'trote' = this.gait): boolean {
    if (this.stage !== 'cuatro') return this.refuse('Solo desde cuatro ruedas.');
    if (this.est.calibrating) return this.refuse('Espera: calibrando la IMU.');
    // Trote (paso C): en marcha. Rodando, las juntas pasan a la postura de trote y arranca a la
    // velocidad que lleva.
    if (gait === 'trote') {
      if (Math.abs(this.drive.vEst) > TROT_PARAMS.vMax || Math.abs(this.drive.wEst) > 0.3) return this.refuse(`Demasiado rápido para empezar a trotar (${TROT_PARAMS.vMax.toFixed(1).replace('.', ',')} m/s como mucho).`);
      const from = this.susp.posture();
      this.gait = gait;
      this.crawl = null;
      this.trot = null;
      this.leaving = false;
      this.begin('andar', t, from);
      // El rumbo de ahora: al recolocar las patas rodando en una ladera, el cuerpo puede girar unos grados.
      this.blend = { from, to: trotStance(from), t0: t, dur: 0.6, then: 'trote', yaw: heading(this.est.q) };
      return true;
    }
    if (Math.abs(this.drive.vEst) > 0.05 || Math.abs(this.drive.wEst) > 0.1) return this.refuse('Para antes de ponerte a andar.');
    const c = new Crawl(this.susp.posture());
    c.setStance(WALK_OFFSETS);
    this.crawl = c;
    this.gait = gait;
    this.trot = null;
    this.leaving = false;
    this.begin('andar', t, this.susp.posture());
    return true;
  }

  /**
   * Levanta una extremidad (índice de `CORNERS`) y sigue rodando sobre las otras tres, también en marcha.
   * Si va a más de `THREE_V`, primero frena hasta ahí. Luego recoloca con un paso cada rueda que lo necesite
   * (0,6 s cada uno, siempre con el centro de masa dentro del triángulo de las otras tres) y levanta la libre (0,5 s).
   */
  toThree(t: number, limb: number): boolean {
    if (this.stage !== 'cuatro') return this.refuse('Solo desde cuatro ruedas.');
    if (this.est.calibrating) return this.refuse('Espera: calibrando la IMU.');
    const st = threeStance(limb);
    if (!st) return this.refuse('No hay postura de tres ruedas con esa pata levantada.');
    const from = this.susp.posture();
    const steps: ThreeStep[] = st.moves.map((m) => ({ to: m.q, dur: STEP_T, swing: m.limb }));
    this.three = { st, steps: [...steps, { to: st.q, dur: 0.5, lift: true }], from, t0: t, up: 0 };
    this.begin('tres', t, from);
    return true;
  }

  /** Baja la extremidad levantada y vuelve a cuatro ruedas, en marcha. */
  toFourFromThree(t: number): boolean {
    const th = this.three;
    if (this.stage !== 'tres' || !th || th.steps.length) return this.refuse('Solo sobre tres ruedas, quieto el cambio.');
    // Lo mismo al revés: cada paso de vuelta tiene las mismas tres ruedas apoyadas que el de ida.
    const qs = [FOUR_SUSP.q, ...th.st.moves.map((m) => m.q)];
    const back: ThreeStep[] = th.st.moves.map((m, k) => ({ to: qs[k], dur: STEP_T, swing: m.limb })).reverse();
    th.steps = [{ to: th.st.pre, dur: 0.5, lift: false }, ...back, { to: FOUR_SUSP.q, dur: 0.3 }];
    th.from = th.st.q;
    th.t0 = t;
    return true;
  }

  /** Pide un salto (parado en cuatro ruedas). */
  toJump(t: number): boolean {
    if (this.stage !== 'cuatro') return this.refuse('Solo desde cuatro ruedas.');
    if (this.est.calibrating) return this.refuse('Espera: calibrando la IMU.');
    if (Math.abs(this.drive.vEst) > 0.05 || Math.abs(this.drive.wEst) > 0.1) return this.refuse('Para antes de saltar.');
    this.jump.go();
    this.begin('saltar', t, this.susp.posture());
    return true;
  }

  /** Pide levantarse (caído en el suelo). */
  toRecover(t: number): boolean {
    if (this.stage !== 'caido') return this.refuse('Solo caído.');
    if (this.est.calibrating) return this.refuse('Espera: calibrando la IMU.');
    this.recovery.start(t);
    this.gaveUp = false;
    this.begin('levantarse', t, {});
    return true;
  }

  /**
   * Volcado: la orientación estimada se aleja más de 45° de la de cuatro ruedas durante 0,5 s, o
   * menos de tres ruedas cargan durante 1 s con el acelerómetro en 1 g (tumbado boca abajo, la
   * orientación se parece a la de cuatro ruedas).
   */
  private tipped(t: number, s: Sensors) {
    const g = Math.hypot(s.imu.accel.x, s.imu.accel.y, s.imu.accel.z) / 9.81;
    const off = offFour(this.est.q) > Math.PI / 4;
    const flat = this.loads.filter((l) => l > 5).length < 3 && Math.abs(g - 1) < 0.2;
    this.tippedSince = (off || flat) && !this.est.calibrating ? (this.tippedSince ?? t) : null;
    if (this.tippedSince === null || t - this.tippedSince < (off ? 0.5 : 1)) return false;
    this.tippedSince = null;
    this.stage = 'caido';
    this.info.note = 'Volcado.';
    return true;
  }

  /** Pide volver a rodar: termina el paso, coloca los pies en la postura de cuatro ruedas y frena. */
  toWheels(): boolean {
    if (this.stage !== 'andar' || (!this.crawl && !this.trot) || this.blend) return this.refuse('Solo andando.');
    this.leaving = true;
    if (this.trot) this.trot.roll();
    else this.crawl!.leave();
    return true;
  }

  private refuse(note: string) {
    this.info.note = note;
    return false;
  }

  private begin(stage: Stage, t: number, from: JointAngles) {
    this.stage = stage;
    this.t0 = t;
    this.from = from;
    this.pin = null;
    this.info.note = '';
  }

  /** Postura de las juntas (no las ruedas) con su lazo de posición y la anticipación de carga (rampa `ffScale`). */
  private posture(sim: ProteoSim, q: JointAngles, s: Sensors, ffScale: number) {
    const enc: JointAngles = {};
    for (const j of s.joints) enc[j.id] = j.q;
    // Con lo medido (encoders y orientación estimada). Se probó con la postura mandada y el cabeceo
    // previsto: el robot volcaba de morros, porque la anticipación ya no seguía al reparto real.
    const ff = ffScale > 0 ? loadFeedforward(enc, this.est.q, staticLoads(enc, this.est.q)) : {};
    for (const j of JOINTS) {
      if (j.wheel) continue;
      const g = GAINS[j.actuator];
      sim.command(j.id, { q: q[j.id] ?? 0, dq: 0, tau: ffScale * (ff[j.id] ?? 0), kp: g.kp, kd: g.kd * (KD_MUL[j.id.replace(/-(izq|der)$/, '')] ?? 1) });
    }
  }

  /**
   * Postura sobre tres ruedas (o pasando a ellas): las juntas de dirección de las ruedas de apoyo son del
   * control de las ruedas. Anticipación de carga: el reparto de cuatro ruedas pasando al de tres (exacto,
   * con el centro de masa en el triángulo) según `up`.
   */
  private threePosture(sim: ProteoSim, q: JointAngles, s: Sensors, lifted: number, up: number) {
    const enc: JointAngles = Object.fromEntries(s.joints.map((j) => [j.id, j.q]));
    const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: { x: this.est.q.x, y: this.est.q.y, z: this.est.q.z, w: this.est.q.w } }, enc);
    const four = staticLoads(enc, this.est.q);
    const three = threeLoads(centerOfMass(P), CORNERS.map((c) => P.get(c)!.p), lifted, TOTAL_MASS * 9.81);
    const ff = limbFeedforward(enc, this.est.q, CORNERS.map((c, i) => (four[c] ?? 0) * (1 - up) + three[i] * up));
    const steer = new Set(CORNERS.filter((_, i) => i !== lifted).map(steeringJoint));
    for (const j of JOINTS) {
      if (j.wheel || steer.has(j.id)) continue;
      const g = GAINS[j.actuator];
      sim.command(j.id, { q: q[j.id] ?? 0, dq: 0, tau: ff[j.id] ?? 0, kp: g.kp, kd: g.kd * (KD_MUL[j.id.replace(/-(izq|der)$/, '')] ?? 1) });
    }
  }

  /**
   * Sobre cuatro apoyos mientras cambia la postura. Las ruedas de los brazos quedan fijas en el suelo
   * (el ancla); las de los pies ruedan lo que pide el plan: cuánto cambia, con la postura mandada, la
   * distancia entre los ejes de los pies y de los brazos. Una rueda frenada respecto a su eslabón
   * todavía rodaría si el eslabón gira (rueda y antebrazo, o rueda y espinilla, balancean juntos);
   * por eso cada junta descuenta el cabeceo de su eslabón en el mundo (cinemática con los encoders y
   * la orientación estimada).
   */
  private fourPoint(sim: ProteoSim, s: Sensors, planNow: JointAngles, planNext: JointAngles, dtPlan: number) {
    const enc: JointAngles = {};
    for (const j of s.joints) enc[j.id] = j.q;
    const att = this.est.q;
    const base: Pose = { p: { x: 0, y: 0, z: 0 }, q: { x: att.x, y: att.y, z: att.z, w: att.w } };
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(att).setY(0).normalize();
    const P = forwardKinematics(base, enc);
    const pitch: Record<string, number> = {};
    for (const w of CORNERS) {
      const lq = P.get(JOINT.get(w)!.parent)!.q;
      const xs = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(lq.x, lq.y, lq.z, lq.w));
      pitch[w] = Math.atan2(xs.y, xs.dot(fwd));
    }
    const relNow = wheelbase(planNow);
    if (!this.pin) {
      const wheel: Record<string, number> = {};
      for (const j of s.joints) if (JOINT.get(j.id)!.wheel) wheel[j.id] = j.q;
      this.pin = { wheel, pitch: { ...pitch }, rel0: relNow };
    }
    const roll = -(relNow - this.pin.rel0) / R;
    const rollRate = -(wheelbase(planNext) - relNow) / dtPlan / R;
    for (const w of CORNERS) {
      const leg = w.startsWith('rueda-pie');
      const target = this.pin.wheel[w] - (pitch[w] - this.pin.pitch[w]) + (leg ? roll : 0);
      sim.command(w, { q: target, dq: leg ? rollRate : 0, tau: 0, kp: PIN.kp, kd: PIN.kd, tauMax: undefined });
    }
  }

  /** Lazo de control a 240 Hz. */
  control(sim: ProteoSim, s: Sensors, dt: number) {
    const t = s.t;
    const T = TRANSFORM_TIMES;
    const arm = (s.loads['rueda-mano-izq'] ?? 0) + (s.loads['rueda-mano-der'] ?? 0);
    const leg = (s.loads['rueda-pie-izq'] ?? 0) + (s.loads['rueda-pie-der'] ?? 0);
    let progress = 1;
    this.loads = CORNERS.map((c) => s.loads[c] ?? 0);
    const b = this.two;
    switch (this.stage) {
      case 'dos': {
        b!.v = this.v;
        b!.turn = this.turn;
        b!.control(sim, s, dt);
        if (b!.info?.fallen) this.stage = 'caido';
        break;
      }
      case 'plegar': {
        // Plegarse con los brazos cortos y, al acabar, bajarlos despacio hasta que apoyan.
        progress = Math.min(1, (t - this.t0) / (T.fold + T.reach));
        const u = (t - this.t0) / T.fold;
        const ur = (t - this.t0 - T.fold) / T.reach;
        const q = u < 1 ? lerpPose(this.from, this.trans.q, smooth(u)) : lerpPose(this.trans.q, this.reach.q, smooth(ur));
        // Mientras bajan los brazos, el centro de masa se adelanta un poco: al tocar, cae sobre ellos.
        b!.thetaBias = LEAN * smooth(ur);
        const retune = t - this.lastRetune >= 0.1;
        if (retune) this.lastRetune = t;
        b!.setPosture(q, retune);
        b!.control(sim, s, dt);
        if (b!.info?.fallen) this.stage = 'caido';
        // Los brazos tocan el suelo (sus células de carga): se apoya sobre ellos.
        else if (u >= 1 && arm > ARM_CONTACT) {
          b!.thetaBias = 0;
          // Los brazos se quedan donde tocaron (si siguieran hacia la postura de bajar, empujarían el
          // cuerpo hacia atrás, por encima del eje de los pies).
          const touch = { ...q };
          for (const j of s.joints) if (ARM_JOINTS.includes(j.id)) touch[j.id] = j.q;
          this.begin('apoyar', t, touch);
        }
        else if (t - this.t0 >= T.fold + T.reach + T.settle) this.info.note = 'Los brazos no llegan al suelo: sigue sobre dos ruedas.';
        break;
      }
      case 'apoyar': {
        // Las piernas llevan el cuerpo a la postura de cuatro ruedas; los brazos se quedan como
        // apoyaron (si se acortaran, dejarían de apoyar). La suspensión nivelará el cuerpo después.
        progress = Math.min(1, (t - this.t0) / T.lean);
        const plan = (tt: number) => {
          const q = lerpPose(this.from, FOUR_SUSP.q, smooth((tt - this.t0) / T.lean));
          for (const k of ARM_JOINTS) q[k] = this.from[k] ?? 0;
          return q;
        };
        const q = plan(t);
        this.posture(sim, q, s, Math.min(1, (t - this.t0) / 0.5));
        this.fourPoint(sim, s, q, plan(t + dt), dt);
        if (progress >= 1) {
          this.mode = 'cuatro';
          this.stage = 'cuatro';
          this.two = null;
          this.susp.reset(1);
          this.drive.brake();
        }
        break;
      }
      case 'cuatro': {
        // Caída libre durante 40 ms: ninguna rueda carga y el acelerómetro marca menos de 0,3 g
        // (colgado o apoyado marca 1 g). Aterriza con el control del salto.
        const g = Math.hypot(s.imu.accel.x, s.imu.accel.y, s.imu.accel.z) / 9.81;
        this.airSince = this.loads.every((l) => l < this.jump.p.air) && g < 0.3 ? (this.airSince ?? t) : null;
        if (this.catchFalls && this.airSince !== null && t - this.airSince > 0.04 && !this.est.calibrating) {
          this.jump.fall(t);
          this.begin('saltar', t, this.susp.posture());
          this.info.note = 'Caída: aterrizando.';
          break;
        }
        if (this.tipped(t, s)) break;
        this.susp.control(sim, s, this.est.q, dt);
        this.guard?.track(t, this.drive.vEst, this.est.q);
        if (this.guard && this.frame) this.guard.update(this.frame, Object.fromEntries(s.joints.map((j) => [j.id, j.q])), this.est.q);
        // Fase 13: con un destino, la navegación pide avance y giro en lugar del mando.
        const navOn = !!(this.nav?.active && this.guard);
        const [want, wantTurn] = navOn ? this.nav!.step(t, this.guard!) : [this.v, this.turn];
        const v = this.guard ? this.guard.limit(want, t, this.drive.vEst) : want;
        // Si el freno recorta la velocidad, el giro de la navegación se recorta igual: misma curva,
        // nunca más cerrada (en cuatro ruedas, las curvas cerradas vuelcan).
        // Si el freno recorta la velocidad, el giro se recorta igual: la curva no se cierra.
        const turn = navOn ? Math.max(-Math.abs(v) / this.nav!.p.rMin, Math.min(Math.abs(v) / this.nav!.p.rMin, wantTurn)) : wantTurn;
        this.drive.gripAcc = this.guard?.ground ? this.guard.info.grip : Infinity;
        if (v === 0 && turn === 0) this.drive.brake();
        else this.drive.drive(v, turn);
        this.drive.update(sim, s, dt);
        this.acc.a += ((this.drive.vEst - this.acc.v) / dt - this.acc.a) * Math.min(1, dt / 0.04);
        this.acc.v = this.drive.vEst;
        break;
      }
      case 'andar': {
        if (this.tipped(t, s)) break;
        // Paso C: cambio de postura rodando sobre las cuatro ruedas (estable: cuatro apoyos).
        if (this.blend) {
          const b = this.blend;
          const u = Math.min(1, (t - b.t0) / b.dur);
          const h = u * u * (3 - 2 * u);
          const q: JointAngles = Object.fromEntries(Object.keys(b.to).map((k) => [k, (b.from[k] ?? 0) + ((b.to[k] ?? 0) - (b.from[k] ?? 0)) * h]));
          this.posture(sim, q, s, 1);
          // Mientras cambia de postura rueda como mucho a 0,3 m/s: más deprisa (0,4 o 0,5) el torso tocaba
          // el suelo. Al pasar de ruedas a trote corriendo, frena aquí y el trote vuelve a acelerar.
          const v = Math.max(-0.3, Math.min(0.3, this.v));
          if (v === 0 && this.turn === 0) this.drive.brake();
          else this.drive.drive(v, this.turn);
          this.drive.update(sim, s, dt);
          progress = u;
          if (u >= 1) {
            this.blend = null;
            if (b.then === 'trote') this.trot = new Trot(b.to, this.drive.vEst, b.yaw);
            else {
              this.leaving = false;
              this.stage = 'cuatro';
              this.susp.reset(1);
            }
          }
          break;
        }
        if (this.trot) {
          const tr = this.trot;
          tr.v = this.v;
          tr.turn = this.turn;
          tr.control(sim, s, this.est.q, dt);
          progress = tr.info.steps;
          // Cuatro patas apoyadas tras `roll()`: suelta las ruedas y, rodando a la misma velocidad,
          // pasa a la postura de cuatro ruedas.
          if (tr.landed) {
            this.trot = null;
            this.drive.drive(tr.speed, this.turn);
            this.susp.reset(0);
            this.blend = { from: { ...tr.q }, to: this.susp.posture(), t0: t, dur: 0.6, then: 'cuatro', yaw: heading(this.est.q) };
          }
          break;
        }
        const c = this.crawl!;
        if (!this.leaving) c.dir = this.v > 0.01 ? 1 : this.v < -0.01 ? -1 : 0;
        c.control(sim, s, this.est.q, dt);
        progress = c.info.cycles;
        if (c.info.note) this.info.note = c.info.note;
        if (this.leaving && c.done && c.shoesStowed(s)) {
          this.leaving = false;
          this.stage = 'cuatro';
          this.susp.reset(1);
          this.drive.brake();
          this.info.note = '';
        }
        break;
      }
      case 'tres': {
        if (this.tipped(t, s)) {
          this.drive.lifted = null;
          this.three = null;
          break;
        }
        const th = this.three!;
        const step = th.steps[0];
        let q = th.from;
        let lifted = th.st.lifted, up = th.up;
        // Cambia de postura a `THREE_V` como mucho: si va más rápido, espera a frenar.
        if (step && Math.abs(this.drive.vEst) > THREE_V + 0.03 && th.t0 >= t - dt) th.t0 = t;
        if (step) {
          const u = Math.min(1, Math.max(0, (t - th.t0) / step.dur));
          if (step.lift) this.drive.lifted = CORNERS[th.st.lifted];
          q = lerpPose(th.from, step.to, smooth(u));
          // Cuánto se ha pasado el peso a las tres: sube al levantar, baja al apoyar.
          th.up = step.lift === true ? smooth(u) : step.lift === false ? 1 - smooth(u) : th.up;
          up = th.up;
          if (step.lift !== undefined) {
            // La rueda libre sube en vertical y luego va hacia dentro; al bajar, al revés: así no toca el
            // suelo de lado (bajando en diagonal tocaba antes de llegar y el robot giraba 13°).
            const k = th.st.lifted;
            const a = wheelPose(CORNERS[k], th.from, A4).p, b = wheelPose(CORNERS[k], step.to, A4).p;
            const hz = b.y < a.y ? smooth(u / 0.6) : smooth((u - 0.4) / 0.6);
            const tg = a.clone().lerp(b, hz).setY(a.y + (b.y - a.y) * smooth(b.y < a.y ? (u - 0.4) / 0.6 : u / 0.6));
            Object.assign(q, limbIK(CORNERS[k], tg, A4, q, 6).q);
          }
          if (step.swing !== undefined) {
            // Un paso: la rueda se descarga, sube `STEP_H`, va a su sitio y vuelve a cargar.
            const k = step.swing;
            lifted = k;
            up = smooth(Math.min(u, 1 - u) / 0.2);
            this.drive.lifted = u < 0.15 || u > 0.9 ? null : CORNERS[k];
            const a = wheelPose(CORNERS[k], th.from, A4).p, b = wheelPose(CORNERS[k], step.to, A4).p;
            const h = smooth((u - 0.15) / 0.6);
            const tg = a.clone().lerp(b, h).setY(a.y + (b.y - a.y) * h + STEP_H * Math.sin(Math.PI * Math.min(1, Math.max(0, (u - 0.1) / 0.8))));
            Object.assign(q, limbIK(CORNERS[k], tg, A4, q, 6).q);
          }
          progress = u;
          if (u >= 1) {
            th.steps.shift();
            th.from = step.to;
            th.t0 = t;
            if (step.lift === false) this.drive.lifted = null;
            if (!th.steps.length && step.to === FOUR_SUSP.q) {
              this.three = null;
              this.stage = 'cuatro';
              this.susp.reset(1);
              this.drive.posture = FOUR_SUSP.q;
            }
          }
        }
        this.drive.posture = q;
        this.threePosture(sim, q, s, lifted, up);
        const v = th.steps.length ? Math.max(-THREE_V, Math.min(THREE_V, this.v)) : this.v;
        if (v === 0 && this.turn === 0) this.drive.brake();
        else this.drive.drive(v, this.turn);
        this.drive.update(sim, s, dt);
        this.acc.a += ((this.drive.vEst - this.acc.v) / dt - this.acc.a) * Math.min(1, dt / 0.04);
        this.acc.v = this.drive.vEst;
        break;
      }
      case 'saltar': {
        this.jump.control(sim, s, this.est.q);
        if (this.jump.idle) {
          this.stage = 'cuatro';
          this.susp.reset(1);
          this.drive.brake();
          this.airSince = null;
        }
        break;
      }
      case 'recoger': {
        progress = Math.min(1, (t - this.t0) / T.gather);
        const plan = (tt: number) => lerpPose(this.from, this.transAhead.q, smooth(Math.min(1, (tt - this.t0) / T.gather)));
        const q = plan(t);
        this.posture(sim, q, s, 1);
        this.fourPoint(sim, s, q, plan(t + dt), dt);
        if (progress >= 1) {
          this.newBalance(this.transAhead.q);
          this.begin('levantar', t, this.transAhead.q);
          this.lastRetune = t;
        }
        break;
      }
      case 'levantar': {
        progress = Math.min(1, (t - this.t0) / T.rise);
        const q = lerpPose(this.from, TWO_WHEELS, smooth(progress));
        const retune = t - this.lastRetune >= 0.1;
        if (retune) this.lastRetune = t;
        b!.setPosture(q, retune);
        b!.control(sim, s, dt);
        if (b!.info?.fallen) this.stage = 'caido';
        else if (progress >= 1) {
          b!.setPosture(TWO_WHEELS);
          this.mode = 'dos';
          this.stage = 'dos';
        }
        break;
      }
      case 'caido':
        this.fallenAt ??= t;
        if (this.autoRecover && !this.gaveUp && !this.est.calibrating && t - this.fallenAt > 1) this.toRecover(t);
        break;
      case 'levantarse': {
        const r = this.recovery;
        r.control(sim, s, this.est.q);
        progress = Math.max(0, r.info.move) / ROUTINES[r.info.routine].length;
        if (r.info.state === 'hecho') {
          this.mode = 'cuatro';
          this.stage = 'cuatro';
          this.two = null;
          this.susp.reset(1);
          this.drive.brake();
          this.fallenAt = null;
          this.info.note = '';
        } else if (r.info.state === 'no puede') {
          this.stage = 'caido';
          this.gaveUp = true;
          this.info.note = `No puede levantarse (${r.info.lying}).`;
        }
        break;
      }
    }
    this.info = { mode: this.mode, stage: this.stage, progress, armLoad: arm, legLoad: leg, note: this.info.note };
  }
}
