/**
 * Salto de Proteo (Fase 8), desde cuatro ruedas: se agacha, empuja con las cuatro extremidades a la
 * vez, vuela, y aterriza blando. A bordo: lee encoders, la orientación estimada y las células de
 * carga de las ruedas. Despegue y aterrizaje los deciden las células de carga, no un reloj.
 *
 * El salto es una tabla de fases. Cada fase dice, en función del tiempo que lleva, a qué altura va el
 * cuerpo, con qué rigidez, cuánto par de anticipación y cuándo pasa a la siguiente. La postura de
 * las juntas para cada altura sale de una tabla precalculada (cinemática inversa con los pies en su
 * sitio de cuatro ruedas): mandar una altura es interpolar en ella.
 */
import * as THREE from 'three';
import { JOINTS, type JointAngles } from './model';
import { GAINS, type ProteoSim } from './sim';
import { CORNERS, FOUR_SUSP } from './poses';
import { LIMB_JOINTS, limbIK } from './limbik';
import { FOUR_OFFSETS, wheelPins } from './crawl';
import { loadFeedforward, staticLoads } from './suspension';
import type { Sensors } from './balance';

const A0 = new THREE.Quaternion(FOUR_SUSP.attitude.x, FOUR_SUSP.attitude.y, FOUR_SUSP.attitude.z, FOUR_SUSP.attitude.w);
const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/** Postura para cada altura del cuerpo (m, respecto a la de cuatro ruedas), cada 5 mm, y hasta dónde llegan las extremidades. */
const STEP = 0.005;
const HEIGHTS = Array.from({ length: 33 }, (_, k) => -0.1 + k * STEP);
const TABLE = HEIGHTS.reduce<{ q: JointAngles; err: number }[]>((acc, h) => {
  // Desde la altura 0 hacia arriba y hacia abajo daría igual; se encadena de abajo arriba partiendo de la anterior.
  const seed = acc.length ? acc[acc.length - 1].q : FOUR_SUSP.q;
  const res = CORNERS.map((c, i) => limbIK(c, { ...FOUR_OFFSETS[i], y: FOUR_OFFSETS[i].y - h }, A0, seed, 30));
  acc.push({ q: Object.assign({ ...seed }, ...res.map((r, i) => Object.fromEntries(LIMB_JOINTS[CORNERS[i]].map((id) => [id, r.q[id]])))), err: Math.max(...res.map((r) => r.err)) });
  return acc;
}, []);
/** Altura más alta a la que llegan las cuatro extremidades (error < 3 mm). */
export const H_MAX = HEIGHTS.filter((_, k) => TABLE[k].err < 0.003).at(-1)!;
export const H_MIN = HEIGHTS.find((_, k) => TABLE[k].err < 0.003)!;

/** Juntas para el cuerpo a la altura `h`, interpolando la tabla. */
export function poseAt(h: number): JointAngles {
  const x = (Math.min(H_MAX, Math.max(H_MIN, h)) - HEIGHTS[0]) / STEP;
  const k = Math.min(HEIGHTS.length - 2, Math.floor(x));
  const [a, b, u] = [TABLE[k].q, TABLE[k + 1].q, x - k];
  return Object.fromEntries(Object.keys(a).map((id) => [id, a[id] + ((b[id] ?? a[id]) - a[id]) * u]));
}

export const JUMP_PARAMS = {
  /** Cuánto se agacha (m) y en cuánto tiempo (s). */
  crouch: 0.08,
  tCrouch: 1,
  /**
   * Impulso: las cuatro extremidades siguen juntas la misma altura del cuerpo, con aceleración
   * constante (m/s²) hasta estirarse del todo. Juntas, el cuerpo no gira: las piernas (33 N·m) solas
   * empujarían más que los brazos (12 N·m) y el robot rotaría de morros.
   */
  accel: 14,
  /** Carga por debajo de la cual una rueda está en el aire, y por encima de la cual ha tocado (N). */
  air: 5,
  touch: 30,
};

export type JumpPhase = 'quieto' | 'agachar' | 'impulso' | 'vuelo' | 'aterrizar';

interface Ctx {
  /** Tiempo en la fase (s). */
  tp: number;
  loads: number[];
  go: boolean;
  p: typeof JUMP_PARAMS;
}
interface PhaseSpec {
  /** Altura del cuerpo pedida. */
  h: (c: Ctx) => number;
  /** Escala de rigidez y amortiguación, y de la anticipación de par. */
  kp: (c: Ctx) => number;
  kd: (c: Ctx) => number;
  ff: (c: Ctx) => number;
  /** Ruedas fijas al suelo. */
  pinned: boolean;
  next: (c: Ctx) => JumpPhase | null;
}

const one = () => 1;
const airborne = (c: Ctx) => c.loads.every((l) => l < c.p.air);
const touched = (c: Ctx) => c.loads.some((l) => l > c.p.touch);

/** La tabla del salto. */
export const PHASES: Record<JumpPhase, PhaseSpec> = {
  quieto: { h: () => 0, kp: one, kd: one, ff: one, pinned: true, next: (c) => (c.go ? 'agachar' : null) },
  agachar: {
    h: (c) => -c.p.crouch * smooth(c.tp / c.p.tCrouch),
    kp: one, kd: one, ff: one, pinned: true,
    next: (c) => (c.tp >= c.p.tCrouch + 0.3 ? 'impulso' : null),
  },
  impulso: {
    h: (c) => Math.min(H_MAX, -c.p.crouch + 0.5 * c.p.accel * c.tp ** 2),
    kp: one, kd: one,
    ff: (c) => 1 + c.p.accel / 9.81,
    pinned: true,
    // Si al estirarse del todo no ha despegado, aterriza donde está.
    next: (c) => (airborne(c) ? 'vuelo' : c.tp > Math.sqrt((2 * (H_MAX + c.p.crouch)) / c.p.accel) + 0.2 ? 'aterrizar' : null),
  },
  // En el aire, las patas a la altura de cuatro ruedas, listas para recibir.
  vuelo: { h: () => 0, kp: one, kd: one, ff: () => 0, pinned: false, next: (c) => (touched(c) ? 'aterrizar' : c.tp > 1 ? 'aterrizar' : null) },
  // Al tocar, blando: poca rigidez y mucha amortiguación, que suben en 0,6 s; el cuerpo baja y vuelve.
  aterrizar: {
    h: (c) => -0.03 * Math.sin(Math.PI * Math.min(1, c.tp / 1.2)),
    kp: (c) => 0.3 + 0.7 * smooth(c.tp / 0.6),
    kd: (c) => 2 - smooth(c.tp / 0.6),
    ff: (c) => smooth(c.tp / 0.3),
    pinned: true,
    next: (c) => (c.tp > 1.5 ? 'quieto' : null),
  },
};

export interface JumpInfo {
  phase: JumpPhase;
  /** Saltos hechos y tiempo del último vuelo según las células de carga (s). */
  jumps: number;
  flight: number;
}

/** Controlador del salto. `go()` pide un salto; cuando vuelve a «quieto», ha terminado. */
export class Jump {
  readonly p = { ...JUMP_PARAMS };
  info: JumpInfo = { phase: 'quieto', jumps: 0, flight: 0 };
  private t0 = 0;
  private want = false;
  private pins = wheelPins();

  go() {
    this.want = true;
  }

  /** Caída libre detectada (p. ej., al salir rodando de un escalón): directo a «vuelo», listo para aterrizar. */
  fall(t: number) {
    this.info = { ...this.info, phase: 'vuelo' };
    this.t0 = t;
  }

  get idle() {
    return this.info.phase === 'quieto' && !this.want;
  }

  control(sim: ProteoSim, s: Sensors, attitude: THREE.Quaternion): void {
    const loads = CORNERS.map((c) => s.loads[c] ?? 0);
    const c: Ctx = { tp: s.t - this.t0, loads, go: this.want, p: this.p };
    const ph = PHASES[this.info.phase];
    const nx = ph.next(c);
    if (nx) {
      if (this.info.phase === 'vuelo') this.info = { ...this.info, flight: c.tp, jumps: this.info.jumps + 1 };
      this.info = { ...this.info, phase: nx };
      this.t0 = s.t;
      this.want = false;
      return this.control(sim, s, attitude);
    }
    const enc = Object.fromEntries(s.joints.map((j) => [j.id, j.q]));
    // Velocidad de las juntas: la de la altura pedida (diferencia en el tiempo) por la de la tabla.
    const h = ph.h(c);
    const dh = (ph.h({ ...c, tp: c.tp + 1e-3 }) - h) / 1e-3;
    const [q, q2] = [poseAt(h), poseAt(h + 1e-3)];
    const ffs = ph.ff(c);
    const ff = ffs > 0 ? loadFeedforward(enc, attitude, Object.fromEntries(Object.entries(staticLoads(enc, attitude)).map(([k, v]) => [k, v * ffs]))) : {};
    const [kp, kd] = [ph.kp(c), ph.kd(c)];
    for (const j of JOINTS) {
      if (j.wheel) continue;
      const g = GAINS[j.actuator];
      sim.command(j.id, { q: q[j.id] ?? 0, dq: (((q2[j.id] ?? 0) - (q[j.id] ?? 0)) / 1e-3) * dh, tau: ff[j.id] ?? 0, kp: g.kp * kp, kd: g.kd * kd });
    }
    this.pins(sim, s, attitude, CORNERS.map(() => ph.pinned));
  }
}
