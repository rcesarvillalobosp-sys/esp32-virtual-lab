/**
 * Modelo del mundo (Fase 11): odometría y un mapa de celdas que se acumula con cada nube.
 *
 * - **Odometría.** Avance de las ruedas (estimado por la tracción, `WheelDrive.vEst`) a lo largo
 *   del rumbo de la IMU. Deriva: el rumbo, con el sesgo vertical del giróscopo, y el avance, con el
 *   deslizamiento. La Fase 13 (SLAM) la corregirá con lo que ven las cámaras.
 * - **Mapa.** Rejilla de 5 cm en el marco de la odometría. Cada celda guarda qué se vio en ella la
 *   última vez (suelo libre, obstáculo o hueco), la altura máxima y cuándo. Así recuerda lo que ya no
 *   ve: el suelo que queda bajo sus piernas, o una caja que ha quedado tapada.
 *
 * Todo corre a bordo: lee la nube, los encoders, la IMU y la velocidad estimada por las ruedas.
 */
import * as THREE from 'three';
import type { V3 } from './model';

export type Cell = 'libre' | 'obstaculo' | 'hueco';
export interface CellInfo {
  cls: Cell;
  /** Altura máxima vista sobre el suelo de las ruedas (m) y cuándo (s). */
  h: number;
  t: number;
}
export interface Pose2 {
  t: number;
  x: number;
  z: number;
  yaw: number;
  /** Orientación estimada del torso en ese instante. */
  att: THREE.Quaternion;
}

/** Rumbo (rad, alrededor de y) del eje del cuerpo más horizontal: x de pie, y (la tapa) en cuatro ruedas. */
export function heading(att: THREE.Quaternion) {
  const f = new THREE.Vector3(0, 1, 0).applyQuaternion(att);
  const fx = new THREE.Vector3(1, 0, 0).applyQuaternion(att);
  const h = Math.abs(fx.y) < Math.abs(f.y) ? fx : f;
  return Math.atan2(-h.z, h.x);
}

/** Odometría plana con historia de 1 s (para colocar cada nube donde se capturó). */
export class Odometry {
  x = 0;
  z = 0;
  yaw = 0;
  /** Recorrido total (m). */
  dist = 0;
  /** Corrección del rumbo de la IMU que han ido sumando los ajustes con las cámaras (Fase 13, rad). */
  yawOff = 0;
  private hist: Pose2[] = [];
  private last: number | null = null;

  step(t: number, v: number, att: THREE.Quaternion) {
    const yaw = heading(att) + this.yawOff;
    if (this.last !== null) {
      const dt = t - this.last;
      const mid = this.yaw + Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)) / 2;
      this.x += v * dt * Math.cos(mid);
      this.z -= v * dt * Math.sin(mid);
      this.dist += Math.abs(v * dt);
    }
    this.yaw = yaw;
    this.last = t;
    this.hist.push({ t, x: this.x, z: this.z, yaw, att: att.clone() });
    while (this.hist.length > 2 && this.hist[0].t < t - 1) this.hist.shift();
  }

  /**
   * Fase 13: corrige la pose con lo que ven las cámaras. Mueve también la historia, para que las
   * nubes que aún están en vuelo se coloquen con la pose corregida.
   */
  correct(dx: number, dz: number, dyaw: number) {
    this.yawOff += dyaw;
    for (const p of [this, ...this.hist]) {
      p.x += dx;
      p.z += dz;
      p.yaw += dyaw;
    }
  }

  /** La pose en `t` (la más cercana de la historia). */
  at(t: number): Pose2 {
    return this.hist.reduce((b, p) => (Math.abs(p.t - t) < Math.abs(b.t - t) ? p : b), this.hist.at(-1) ?? { t, x: this.x, z: this.z, yaw: this.yaw, att: new THREE.Quaternion() });
  }

  /** Del marco nivelado del robot (x adelante, sin rumbo) al de la odometría. */
  static toOdom(p: Pose2 | Odometry, x: number, z: number): [number, number] {
    const c = Math.cos(p.yaw),
      s = Math.sin(p.yaw);
    return [p.x + c * x + s * z, p.z - s * x + c * z];
  }
}

export class WorldMap {
  readonly cell = 0.05;
  readonly cells = new Map<string, CellInfo>();
  /** Celdas vistas en cada clase (para el panel). */
  counts = { libre: 0, obstaculo: 0, hueco: 0 };
  key = (x: number, z: number) => `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
  get(x: number, z: number) {
    return this.cells.get(this.key(x, z));
  }

  /**
   * Añade una nube ya nivelada (marco del robot, sin los puntos del propio cuerpo), con la altura del
   * suelo bajo las ruedas `g0` y la pose de la captura. En cada celda vista manda lo último que se
   * vio; un obstáculo solo se borra si después se ve suelo limpio en ella (3 puntos y ninguno alto).
   */
  integrate(points: V3[], g0: number, pose: Pose2, p: { rise: number; drop: number; top: number; range?: number }) {
    const acc = new Map<string, { g: number; hi: number; lo: number; h: number }>();
    for (const q of points) {
      const h = q.y - g0;
      if (h > p.top) continue;
      // Un error de un grado en la orientación estimada sube o baja el suelo 1,7 cm por metro: lejos,
      // el umbral crece con la distancia (`range`, m por m).
      const tol = (p.range ?? 0) * Math.hypot(q.x, q.z);
      const [x, z] = Odometry.toOdom(pose, q.x, q.z);
      const k = this.key(x, z);
      const a = acc.get(k) ?? { g: 0, hi: 0, lo: 0, h: -Infinity };
      if (h > p.rise + tol) a.hi++;
      else if (h < -p.drop - tol) a.lo++;
      else a.g++;
      a.h = Math.max(a.h, h);
      acc.set(k, a);
    }
    for (const [k, a] of acc) {
      const old = this.cells.get(k);
      const cls: Cell | null = a.hi >= 2 ? 'obstaculo' : a.lo >= 2 ? 'hueco' : a.g >= 1 ? 'libre' : null;
      if (!cls) continue;
      if (old?.cls === 'obstaculo' && cls === 'libre' && (a.g < 3 || a.hi > 0)) continue;
      this.cells.set(k, { cls, h: a.h, t: pose.t });
    }
    this.counts = { libre: 0, obstaculo: 0, hueco: 0 };
    for (const c of this.cells.values()) this.counts[c.cls]++;
  }
}
