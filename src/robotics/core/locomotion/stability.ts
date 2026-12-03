/**
 * Estabilidad estática, para cualquier plataforma (patas, ruedas, orugas): el margen entre el
 * centro de masas proyectado en horizontal y el borde del polígono que forman los apoyos.
 *
 * - Margen > 0: el centro de masas cae dentro del polígono, a esa distancia del borde más cercano.
 * - Margen < 0: cae fuera: sin fuerzas que lo sujeten, el robot vuelca hacia ese lado.
 * Con menos de tres apoyos no hay polígono: el margen es la distancia negativa al apoyo o al
 * segmento más cercano.
 *
 * Entradas: los apoyos en el marco del cuerpo (los que tocan, según los sensores de contacto) y la
 * actitud del IMU, para proyectar en horizontal aunque el cuerpo esté inclinado.
 */
import * as THREE from 'three';
import type { Quat, Vec3 } from '../contracts';

type P2 = { x: number; z: number };

/** Proyección en el plano horizontal (marco del cuerpo sin la guiñada). */
function horizontal(p: Vec3, tilt: THREE.Quaternion): P2 {
  const v = new THREE.Vector3(p.x, p.y, p.z).applyQuaternion(tilt);
  return { x: v.x, z: v.z };
}

/** Envolvente convexa (cadena monótona), en sentido antihorario en (x, z). */
export function convexHull(pts: P2[]): P2[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.z - b.z);
  if (p.length < 3) return p;
  const cross = (o: P2, a: P2, b: P2) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower: P2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: P2[] = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function segDist(c: P2, a: P2, b: P2) {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  const l2 = dx * dx + dz * dz || 1e-12;
  const u = Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.z - a.z) * dz) / l2));
  return Math.hypot(a.x + u * dx - c.x, a.z + u * dz - c.z);
}

/** Margen de estabilidad estática (m). `com` en el marco del cuerpo (por defecto, su centro). */
export function stabilityMargin(support: Vec3[], attitude: Quat | null, com: Vec3 = { x: 0, y: 0, z: 0 }): number {
  if (!support.length) return -Infinity;
  const q = attitude ? new THREE.Quaternion(attitude.x, attitude.y, attitude.z, attitude.w) : new THREE.Quaternion();
  const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(-fwd.z, fwd.x)).multiply(q);
  const c = horizontal(com, tilt);
  const pts = support.map((p) => horizontal(p, tilt));
  const hull = convexHull(pts);
  if (hull.length < 3) {
    if (hull.length === 1) return -Math.hypot(hull[0].x - c.x, hull[0].z - c.z);
    return -segDist(c, hull[0], hull[hull.length - 1]);
  }
  let inside = true;
  let best = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i],
      b = hull[(i + 1) % hull.length];
    // Antihorario: el interior queda a la izquierda de cada arista.
    if ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x) < 0) inside = false;
    best = Math.min(best, segDist(c, a, b));
  }
  return inside ? best : -best;
}
