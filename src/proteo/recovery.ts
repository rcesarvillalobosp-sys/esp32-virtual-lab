/**
 * Levantarse solo (Fase 9). A bordo: la IMU dice cómo está tumbado, y para cada caso hay una rutina
 * de movimientos de las juntas. Al acabar una rutina vuelve a mirar cómo ha quedado y sigue con la
 * que toque, hasta quedar en cuatro ruedas o agotar los intentos. Lee encoders, la orientación
 * estimada y las células de carga de las ruedas.
 *
 * Las rutinas se encontraron probando en la simulación (están en el documento de la fase):
 * - boca abajo: los brazos pasan por encima del torso (el hombro gira sin límite) y se apoyan
 *   delante; luego las piernas se recogen. Por debajo, el torso volcaba sobre su tapa.
 * - de costado: brazos y piernas hacia la espalda; el robot cae boca abajo.
 * - boca arriba: los brazos empujan desde detrás de la tapa y el robot se sienta en cuclillas;
 *   levanta el brazo derecho, cae ladeado, y las piernas y los brazos hacia la espalda lo ponen
 *   boca abajo. Rodar de lado desde tumbado no funcionó: la espalda es ancha y plana.
 */
import * as THREE from 'three';
import { JOINTS, type JointAngles } from './model';
import { GAINS, type ProteoSim } from './sim';
import { CORNERS, FOUR_SUSP } from './poses';
import type { Sensors } from './balance';

export type Lying = 'boca-abajo' | 'boca-arriba' | 'costado' | 'del-reves' | 'derecho';

/** «Arriba» visto desde el cuerpo, con la orientación estimada. */
const upIn = (att: THREE.Quaternion) => new THREE.Vector3(0, 1, 0).applyQuaternion(att.clone().invert());
const UP4 = upIn(new THREE.Quaternion(FOUR_SUSP.attitude.x, FOUR_SUSP.attitude.y, FOUR_SUSP.attitude.z, FOUR_SUSP.attitude.w));

/** Cómo está tumbado: el eje del cuerpo que apunta más hacia arriba. */
export function lying(att: THREE.Quaternion): Lying {
  const u = upIn(att);
  const [ax, ay, az] = [Math.abs(u.x), Math.abs(u.y), Math.abs(u.z)];
  if (az >= ax && az >= ay) return 'costado';
  if (ax >= ay) return u.x < 0 ? 'boca-abajo' : 'boca-arriba';
  return u.y > 0 ? 'derecho' : 'del-reves';
}

/** En cuatro ruedas: orientación a menos de 25° de la de cuatro ruedas y las cuatro ruedas cargadas. */
export const onFour = (att: THREE.Quaternion, loads: number[]) => upIn(att).angleTo(UP4) < (25 * Math.PI) / 180 && loads.every((l) => l > 10);

/** Ángulo entre la orientación y la de cuatro ruedas (rad). */
export const offFour = (att: THREE.Quaternion) => upIn(att).angleTo(UP4);

const both = (a: string, v: number) => ({ [`${a}-izq`]: v, [`${a}-der`]: v });
const arms = (s: number, e: number) => ({ ...both('hombro-cabeceo', s), ...both('codo', e) });
const legs = (h: number, k: number) => ({ ...both('cadera-cabeceo', h), ...both('rodilla', k) });
const pick = (q: JointAngles, pre: string[]) => Object.fromEntries(Object.entries(q).filter(([k]) => pre.some((p) => k.startsWith(p))));
/** Todo recto (salvo lo que se pida), con brazos y piernas sin girar ni abrir. */
const RESET = { ...both('hombro-alabeo', 0), ...both('humeral', 0), ...both('cadera-guinada', 0), ...both('cadera-alabeo', 0), ...both('zapata', 0) };
const ARMS4 = pick(FOUR_SUSP.q, ['hombro', 'humeral', 'codo']);
const LEGS4 = pick(FOUR_SUSP.q, ['cadera', 'rodilla', 'zapata']);

/**
 * Un movimiento: en `dur` s, de donde estén las juntas a `q`. El hombro gira sin límite: va al
 * ángulo equivalente más cercano, o en el sentido `dir` si se pide (+1 o −1).
 */
interface Move {
  dur: number;
  q: JointAngles;
  dir?: 1 | -1;
}

export type Routine = 'boca-abajo' | 'boca-arriba' | 'costado' | 'enderezar' | 'del-reves';
const STRAIGHT = { ...RESET, ...legs(0, 0), ...arms(0, 0) };

export const ROUTINES: Record<Routine, Move[]> = {
  'boca-abajo': [
    { dur: 1.5, q: { ...RESET, ...legs(0, 0), ...arms(Math.PI, 0) }, dir: -1 },
    { dur: 1.5, q: ARMS4, dir: -1 },
    { dur: 3, q: LEGS4 },
    { dur: 1, q: {} },
  ],
  // De costado con las extremidades rectas: hacia la espalda. Con ellas dobladas (cayó desde
  // cuatro ruedas), primero se enderezan: al hacerlo suele quedar boca arriba.
  costado: [
    { dur: 2, q: { ...RESET, ...legs(-1.2, 0), ...arms(-1.5, 0) }, dir: -1 },
    { dur: 0.5, q: {} },
  ],
  enderezar: [
    { dur: 1.5, q: STRAIGHT },
    { dur: 0.5, q: {} },
  ],
  // Sobre la tapa del torso (el parachoques es ancho): los brazos por encima lo dejan boca arriba.
  'del-reves': [
    { dur: 1.5, q: { ...RESET, ...legs(0, 0), ...arms(Math.PI, 0) }, dir: 1 },
    { dur: 0.5, q: {} },
  ],
  'boca-arriba': [
    { dur: 1.5, q: { ...RESET, ...legs(0, 0), ...arms(Math.PI, 0) }, dir: 1 },
    { dur: 2, q: { ...arms(5.8, 0), ...legs(2.6, -2.6) } },
    { dur: 1, q: { 'hombro-cabeceo-der': Math.PI } },
    { dur: 2.5, q: { ...legs(-1.2, 0), ...arms(4.78, 0) } },
    { dur: 0.5, q: {} },
  ],
};

const isShoulder = (id: string) => id.startsWith('hombro-cabeceo');
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Caderas, rodillas y hombros a menos de 20° de rectos (encoders). */
const straight = (enc: JointAngles) => ['cadera-cabeceo', 'rodilla', 'hombro-cabeceo'].every((k) => ['izq', 'der'].every((s) => Math.abs(wrap(enc[`${k}-${s}`] ?? 0)) < 0.35));
/** La rutina para cómo está tumbado (y, de costado, cómo tiene las extremidades). */
const choose = (l: Lying, enc: JointAngles): Routine | null => (l === 'costado' ? (straight(enc) ? 'costado' : 'enderezar') : l === 'derecho' ? null : l);
/** Destino de una junta: para el hombro, el equivalente más cercano (o en el sentido pedido). */
function target(id: string, from: number, to: number, dir?: 1 | -1) {
  if (!isShoulder(id)) return to;
  let d = (((to - from) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
  if (dir && Math.sign(d) !== dir && Math.abs(d) > 1e-6) d += 2 * Math.PI * dir;
  return from + d;
}
const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

export interface RecoveryInfo {
  /** Cómo estaba al empezar la rutina en curso, qué rutina, qué movimiento y cuántas rutinas lleva. */
  lying: Lying;
  routine: Routine;
  move: number;
  attempts: number;
  state: 'trabajando' | 'hecho' | 'no puede';
}

/** Controlador de levantarse. `start` lo pone en marcha; acaba en «hecho» o «no puede». */
export class Recovery {
  readonly maxAttempts = 5;
  info: RecoveryInfo = { lying: 'boca-abajo', routine: 'boca-abajo', move: 0, attempts: 0, state: 'hecho' };
  private t0 = 0;
  private from: JointAngles = {};
  private goal: JointAngles = {};
  private still: number | null = null;

  start(t: number) {
    this.t0 = t;
    this.info = { ...this.info, move: -1, attempts: 0, state: 'trabajando' };
    this.still = null;
  }

  control(sim: ProteoSim, s: Sensors, att: THREE.Quaternion): void {
    if (this.info.state !== 'trabajando') return;
    const enc = Object.fromEntries(s.joints.map((j) => [j.id, j.q]));
    const loads = CORNERS.map((c) => s.loads[c] ?? 0);
    const list = this.info.move >= 0 ? ROUTINES[this.info.routine] : undefined;
    if (!list || (s.t - this.t0 >= list[this.info.move].dur && this.info.move === list.length - 1)) {
      // Fin de una rutina (o arranque): cuando esté quieto (giróscopo, hasta 3 s), mirar cómo ha
      // quedado y elegir la siguiente. Clasificar mientras aún rueda lo confundía.
      const spin = Math.hypot(s.imu.gyro.x, s.imu.gyro.y, s.imu.gyro.z);
      this.still = spin < 0.3 ? (this.still ?? s.t) : null;
      if ((this.still === null || s.t - this.still < 0.3) && s.t - this.t0 < (list ? list[this.info.move].dur : 0) + 3) return;
      if (onFour(att, loads)) return void (this.info = { ...this.info, state: 'hecho' });
      const l = lying(att);
      const r = choose(l, enc);
      if (!r || this.info.attempts >= this.maxAttempts) return void (this.info = { ...this.info, lying: l, state: 'no puede' });
      this.info = { ...this.info, lying: l, routine: r, move: -1, attempts: this.info.attempts + 1 };
      return this.next(s.t, enc, ROUTINES[r], sim, s, att);
    }
    if (s.t - this.t0 >= list[this.info.move].dur) return this.next(s.t, enc, list, sim, s, att);
    const u = smooth((s.t - this.t0) / list[this.info.move].dur);
    for (const j of JOINTS) {
      const g = GAINS[j.actuator];
      if (j.wheel) sim.command(j.id, { q: 0, dq: 0, tau: 0, kp: 0, kd: g.kd });
      else sim.command(j.id, { q: this.from[j.id] + (this.goal[j.id] - this.from[j.id]) * u, dq: 0, tau: 0, kp: g.kp, kd: g.kd });
    }
  }

  /** Empieza el movimiento siguiente desde donde estaban las órdenes (o los encoders, al principio de una rutina). */
  private next(t: number, enc: JointAngles, list: Move[], sim: ProteoSim, s: Sensors, att: THREE.Quaternion): void {
    const k = this.info.move + 1;
    const m = list[k];
    const base = k === 0 ? enc : this.goal;
    this.from = { ...base };
    this.goal = Object.fromEntries(JOINTS.filter((j) => !j.wheel).map((j) => [j.id, m.q[j.id] === undefined ? base[j.id] : target(j.id, base[j.id], m.q[j.id], m.dir)]));
    this.info = { ...this.info, move: k };
    this.t0 = t;
    this.control(sim, s, att);
  }
}
