/**
 * Percepción del terreno delante, independiente de la plataforma.
 *
 * Entradas (solo datos de a bordo):
 * - el sensor de suelo (rol 'ground-ahead'): su distancia y su montaje declarado;
 * - la actitud (rol 'attitude'): orientación estimada por el IMU;
 * - los puntos de apoyo que la locomoción cree tener (`LocomotionStatus.support`): pies en un
 *   hexápodo, ruedas u orugas en otra plataforma.
 *
 * Cálculo: el punto que toca el sensor es montaje + d·dirección (marco del cuerpo). El punto y los
 * apoyos se giran con la inclinación (sin la guiñada) para tenerlos en vertical, y la altura del
 * terreno es la del punto sobre la media de los apoyos.
 */
import * as THREE from 'three';
import type { LocomotionStatus, SensorFrame, SensorRole, SensorSpec } from '../contracts';

export interface Ahead {
  /** Altura del terreno en el punto medido sobre el plano de apoyo (m), o null. */
  height: number | null;
  /** Distancia horizontal del punto medido por delante del centro del cuerpo (m). */
  ahead: number | null;
}

/** Sensor declarado con un rol. */
export const sensorWithRole = (specs: SensorSpec[], role: SensorRole) => specs.find((s) => s.role === role);

/** Última lectura de distancia de un sensor (m), o null. */
export function rangeOf(frame: SensorFrame, sensor: string | undefined): number | null {
  if (!sensor) return null;
  const r = frame.readings.find((x) => x.sensor === sensor && x.kind === 'range');
  return r && r.kind === 'range' ? r.distance : null;
}

/** Orientación que da el sensor de actitud, o null. */
export function attitudeOf(frame: SensorFrame, specs: SensorSpec[]) {
  const s = sensorWithRole(specs, 'attitude');
  const r = s && frame.readings.find((x) => x.sensor === s.id && x.kind === 'attitude');
  return r && r.kind === 'attitude' ? r.orientation : null;
}

/** Altura del terreno delante con los datos de a bordo. */
export function senseAhead(frame: SensorFrame, specs: SensorSpec[], status: LocomotionStatus): Ahead {
  const ground = sensorWithRole(specs, 'ground-ahead');
  const d = rangeOf(frame, ground?.id);
  const att = attitudeOf(frame, specs);
  if (!ground || d == null || !att || !ground.mount.direction || !status.support.points.length) return { height: null, ahead: null };
  const q = new THREE.Quaternion(att.x, att.y, att.z, att.w);
  // Solo la inclinación: se quita la guiñada para trabajar en un marco vertical que mira adelante.
  const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const yaw = Math.atan2(-fwd.z, fwd.x);
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw).multiply(q);
  const m = ground.mount.position,
    u = ground.mount.direction;
  const hit = new THREE.Vector3(m.x + d * u.x, m.y + d * u.y, m.z + d * u.z).applyQuaternion(tilt);
  let y = 0;
  for (const p of status.support.points) y += new THREE.Vector3(p.x, p.y, p.z).applyQuaternion(tilt).y - status.support.contactRadius;
  return { height: hit.y - y / status.support.points.length, ahead: hit.x };
}

/** Inclinación respecto a la vertical (rad) según el sensor de actitud, o null. */
export function tiltOf(frame: SensorFrame, specs: SensorSpec[]): number | null {
  const att = attitudeOf(frame, specs);
  if (!att) return null;
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(att.x, att.y, att.z, att.w));
  return Math.acos(Math.min(1, Math.max(-1, up.y)));
}

/**
 * Memoria del terreno delante: la altura máxima vista en los últimos segundos. Un obstáculo pasa
 * por delante del sensor en ≈ 1 s y luego queda bajo el robot mientras lo cruza; la memoria sirve
 * para no olvidarlo a medias.
 */
export class TerrainMemory {
  private seen: { t: number; h: number }[] = [];
  constructor(private seconds = 2.5) {}

  push(t: number, a: Ahead) {
    if (a.height != null) this.seen.push({ t, h: a.height });
    while (this.seen.length && this.seen[0].t < t - this.seconds) this.seen.shift();
  }

  /** Altura del obstáculo (m): el máximo de lo visto, con una mediana de 3 contra el ruido. */
  obstacle(): number {
    if (this.seen.length < 3) return 0;
    let best = 0;
    for (let i = 1; i < this.seen.length - 1; i++) {
      const m = [this.seen[i - 1].h, this.seen[i].h, this.seen[i + 1].h].sort((a, b) => a - b)[1];
      best = Math.max(best, m);
    }
    return best;
  }

  clear() {
    this.seen = [];
  }
}

export interface ApproachConfig {
  /** Altura vista a partir de la cual se pide la postura alta para mirar (m). */
  lookAt: number;
  /** Altura a partir de la cual el sensor marca el canto de un obstáculo (m). */
  edgeAt: number;
  /** Distancia del centro del cuerpo al canto a la que hay que decidir (m). */
  decideAt: number;
  /** Tiempo tras cambiar de postura antes de fiarse de lo que se ve (s). */
  settle: number;
}

export type ApproachPhase = 'andando' | 'mirando' | 'decidido';

/**
 * Acercamiento a un obstáculo con percepción activa (igual en el entrenamiento y en la operación):
 * 1. avanzando, el sensor de suelo vigila delante;
 * 2. si ve algo de ≥ `lookAt`, se pide la postura más alta para ver por encima;
 * 3. cuando el canto está a `decideAt` del centro del cuerpo, decide con la altura máxima vista.
 *
 * El canto se marca la primera vez que se ve algo de más de `edgeAt`; desde ahí se lleva por
 * odometría (velocidad mandada × tiempo): con la postura alta el sensor cae encima del obstáculo.
 */
export class Approach {
  phase: ApproachPhase = 'andando';
  private mem = new TerrainMemory(4);
  private lookSince = 0;
  private lastT: number | null = null;
  /** Distancia estimada del centro del cuerpo al canto (m), o null si no hay. */
  edge: number | null = null;
  /** Altura con la que decidió (m). */
  decidedWith = 0;

  constructor(readonly config: ApproachConfig) {}

  /** Procesa una medida del terreno delante en el instante t, con la velocidad mandada vx. */
  update(t: number, a: Ahead, vx: number): { sensed: number; look: boolean; decideNow: boolean; reading: Ahead } {
    const c = this.config;
    if (this.edge != null && this.lastT != null) this.edge -= vx * (t - this.lastT);
    this.lastT = t;
    if (this.edge == null && this.phase === 'andando' && a.height != null && a.height > c.edgeAt && a.ahead != null) this.edge = a.ahead;
    if (this.phase === 'decidido') return { sensed: this.decidedWith, look: false, decideNow: false, reading: a };
    if (this.phase === 'andando') {
      this.mem.push(t, a);
      if (this.mem.obstacle() >= c.lookAt) {
        this.phase = 'mirando';
        this.lookSince = t;
        this.mem.clear();
      }
    } else if (t - this.lookSince >= c.settle) this.mem.push(t, a);
    const sensed = this.mem.obstacle();
    const close = this.edge != null && this.edge <= c.decideAt;
    const decideNow = close && (this.phase === 'andando' || t - this.lookSince >= c.settle + 0.2);
    if (decideNow) {
      this.phase = 'decidido';
      this.decidedWith = sensed;
    }
    return { sensed, look: this.phase === 'mirando', decideNow, reading: a };
  }

  reset() {
    this.phase = 'andando';
    this.edge = null;
    this.lastT = null;
    this.mem.clear();
    this.decidedWith = 0;
  }
}
