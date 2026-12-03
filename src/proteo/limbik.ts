/**
 * Cinemática inversa 3D de cada extremidad de Proteo (Fase 7), numérica.
 *
 * Cada esquina (rueda de mano o de pie) cuelga del torso por una cadena de cuatro juntas que la
 * colocan en el espacio: hombro (cabeceo, alabeo), rotación humeral y codo en los brazos; cadera
 * (guiñada, alabeo, cabeceo) y rodilla en las piernas. Con cuatro juntas para tres coordenadas
 * sobra una: se usa para que el eje de la rueda quede horizontal y a lo ancho (la rueda apoya por su
 * llanta y, si hace falta, puede rodar hacia delante).
 *
 * Gauss–Newton amortiguado con el jacobiano por diferencias, respetando los topes de cada junta.
 * Solo usa la cadena de la extremidad (no toda la cinemática del robot): es barato a 60 Hz.
 */
import * as THREE from 'three';
import { JOINT, clampJoint, type JointAngles, type Q, type V3 } from './model';

/** Juntas que colocan cada rueda (de la raíz a la punta). */
export const LIMB_JOINTS: Record<string, string[]> = {
  'rueda-mano-izq': ['hombro-cabeceo-izq', 'hombro-alabeo-izq', 'humeral-izq', 'codo-izq'],
  'rueda-mano-der': ['hombro-cabeceo-der', 'hombro-alabeo-der', 'humeral-der', 'codo-der'],
  'rueda-pie-izq': ['cadera-guinada-izq', 'cadera-alabeo-izq', 'cadera-cabeceo-izq', 'rodilla-izq'],
  'rueda-pie-der': ['cadera-guinada-der', 'cadera-alabeo-der', 'cadera-cabeceo-der', 'rodilla-der'],
};

const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** Cadena completa del torso a la rueda (con las juntas fijas, como la zapata, que no mueven la rueda). */
const CHAIN: Record<string, string[]> = {};
for (const w of Object.keys(LIMB_JOINTS)) {
  const path: string[] = [];
  let j = JOINT.get(w)!;
  path.unshift(j.id);
  while (j.parent !== 'torso') {
    const parent = [...JOINT.values()].find((k) => k.child === j.parent)!;
    path.unshift(parent.id);
    j = parent;
  }
  CHAIN[w] = path;
}

/** Centro y eje de la rueda en el marco con origen en el torso, con el torso orientado `att`. */
export function wheelPose(wheel: string, q: JointAngles, att: THREE.Quaternion) {
  const p = new THREE.Vector3();
  const r = att.clone();
  for (const id of CHAIN[wheel]) {
    const j = JOINT.get(id)!;
    p.add(new THREE.Vector3(j.origin.x, j.origin.y, j.origin.z).applyQuaternion(r));
    if (id === wheel) {
      // El eje de la rueda es el z de su eslabón padre (antes de girar la propia rueda).
      return { p, axle: AX.z.clone().applyQuaternion(r) };
    }
    r.multiply(new THREE.Quaternion().setFromAxisAngle(AX[j.axis], q[id] ?? 0));
  }
  throw new Error('cadena sin rueda');
}

export interface IkResult {
  q: JointAngles;
  /** Distancia que falta hasta el objetivo (m). */
  err: number;
}

/**
 * Juntas de una extremidad para poner el centro de su rueda en `target` (marco con origen en el
 * torso y ejes del mundo; el torso con orientación `att`). Parte de `seed` (las demás juntas no se tocan).
 */
export function limbIK(wheel: string, target: V3, att: Q | THREE.Quaternion, seed: JointAngles, iters = 12): IkResult {
  const A = att instanceof THREE.Quaternion ? att : new THREE.Quaternion(att.x, att.y, att.z, att.w);
  const ids = LIMB_JOINTS[wheel];
  const q: JointAngles = { ...seed };
  const T = new THREE.Vector3(target.x, target.y, target.z);
  const side = wheel.endsWith('-izq') ? -1 : 1;
  const W_AXLE = 0.04;
  const W_REG = 0.01;
  const resid = (qq: JointAngles) => {
    const { p, axle } = wheelPose(wheel, qq, A);
    // Eje horizontal y a lo ancho: el mismo sentido que en la postura de cuatro ruedas (±z).
    const a = axle.multiplyScalar(Math.sign(axle.z) || side);
    return [p.x - T.x, p.y - T.y, p.z - T.z, W_AXLE * a.x, W_AXLE * a.y, ...ids.map((id) => W_REG * ((qq[id] ?? 0) - (seed[id] ?? 0)))];
  };
  let lambda = 1e-3;
  let r = resid(q);
  let cost = r.reduce((s, v) => s + v * v, 0);
  for (let it = 0; it < iters; it++) {
    // Jacobiano por diferencias.
    const J: number[][] = r.map(() => new Array(ids.length).fill(0));
    ids.forEach((id, k) => {
      const h = 1e-5;
      const qq = { ...q, [id]: (q[id] ?? 0) + h };
      const r2 = resid(qq);
      for (let i = 0; i < r.length; i++) J[i][k] = (r2[i] - r[i]) / h;
    });
    // (JᵀJ + λI) δ = −Jᵀr
    const n = ids.length;
    const M = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J.reduce((s, row) => s + row[a] * row[b], 0) + (a === b ? lambda : 0)));
    const g = Array.from({ length: n }, (_, a) => -J.reduce((s, row, i) => s + row[a] * r[i], 0));
    const d = solve(M, g);
    const qn: JointAngles = { ...q };
    ids.forEach((id, k) => (qn[id] = clampJoint(JOINT.get(id)!, (q[id] ?? 0) + d[k])));
    const rn = resid(qn);
    const cn = rn.reduce((s, v) => s + v * v, 0);
    if (cn < cost) {
      Object.assign(q, qn);
      r = rn;
      cost = cn;
      lambda = Math.max(1e-6, lambda / 3);
    } else lambda *= 5;
    if (Math.hypot(r[0], r[1], r[2]) < 1e-5 && it > 2) break;
  }
  return { q, err: Math.hypot(r[0], r[1], r[2]) };
}

/** Sistema lineal pequeño (Gauss con pivote). */
function solve(M: number[][], b: number[]) {
  const n = b.length;
  const A = M.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = A[r][n];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}
