/**
 * Posturas de referencia de Proteo, calculadas con la cinemática del modelo (no dibujadas a mano).
 *
 * - `STAND`: de pie y recto, sobre las zapatas (la pose cero).
 * - `CROUCH`: agachado sobre las zapatas, con el torso sobre los pies.
 * - `fourWheels(pitch)`: el torso echado hacia delante `pitch` rad, los brazos rectos hasta el suelo
 *   y las piernas con la rueda a la misma altura que las de los brazos. Las zapatas, guardadas
 *   arriba (apoyan las ruedas).
 *
 * Son objetivos de postura. Llegar a ellos desde otra postura sin caerse es trabajo de las fases de
 * equilibrio y transformación (4–6), no de este archivo.
 */
import * as THREE from 'three';
import { centerOfMass, DIM, forwardKinematics, JOINT, clampJoint, type JointAngles, type Q, type V3 } from './model';

export const STAND: JointAngles = {};

/** Ángulo de un vector del plano sagital medido desde la vertical hacia abajo (+ hacia delante). */
const fromDown = (dx: number, dy: number) => Math.atan2(dx, -dy);

/**
 * Cinemática inversa sagital de una pierna (muslo y espinilla iguales, rodilla hacia atrás):
 * ángulos de cadera y rodilla para que el eje de la rueda quede en `target` (marco del mundo)
 * con la cadera en `hip` y el torso cabeceado `pitch`. null si no llega.
 */
export function legIK(hip: V3, target: V3, pitch: number) {
  const L1 = DIM.thigh,
    L2 = DIM.shin;
  const dx = target.x - hip.x,
    dy = target.y - hip.y;
  const D = Math.hypot(dx, dy);
  const c = (D * D - L1 * L1 - L2 * L2) / (2 * L1 * L2);
  if (c > 1 || c < -1) return null;
  const knee = -Math.acos(c);
  const a1 = fromDown(dx, dy) - Math.atan2(L2 * Math.sin(knee), L1 + L2 * Math.cos(knee));
  return { hip: a1 - pitch, knee };
}

/** Rotación de cabeceo del torso (alrededor de z; negativo = echado hacia delante). */
export const pitchQ = (pitch: number): Q => {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), pitch);
  return { x: q.x, y: q.y, z: q.z, w: q.w };
};

/** Agachado: rodillas dobladas `knee` (negativo) y la cadera y la zapata compensan para que el torso siga recto y los pies planos. */
export function crouch(knee = -1.2): JointAngles {
  const q: JointAngles = {};
  for (const s of ['izq', 'der']) {
    q[`cadera-cabeceo-${s}`] = -knee / 2;
    q[`rodilla-${s}`] = knee;
    q[`zapata-${s}`] = -knee / 2;
  }
  return q;
}
export const CROUCH = crouch();

/**
 * Cuatro ruedas. Devuelve los ángulos y la orientación del torso. `stance` es la distancia en
 * planta (m) de la rueda de cada pierna por detrás de su cadera.
 */
export function fourWheels(pitch = (-75 * Math.PI) / 180, stance = 0.02): { q: JointAngles; attitude: Q } {
  const q: JointAngles = {};
  const att = pitchQ(pitch);
  for (const s of ['izq', 'der']) {
    // Brazos rectos hacia el suelo: el hombro compensa el cabeceo del torso.
    q[`hombro-cabeceo-${s}`] = -pitch;
  }
  // Altura del eje de las ruedas de los brazos con el torso en el origen.
  const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: att }, q);
  const wheelArm = P.get('rueda-mano-der')!.p;
  const hip = P.get('muslo-der')!.p; // el marco del muslo está en la cadera
  for (const s of ['izq', 'der']) {
    const ik = legIK(hip, { x: hip.x - stance, y: wheelArm.y, z: hip.z }, pitch);
    if (!ik) throw new Error('las piernas no llegan a la altura de las ruedas de los brazos');
    q[`cadera-cabeceo-${s}`] = clampJoint(JOINT.get(`cadera-cabeceo-${s}`)!, ik.hip);
    q[`rodilla-${s}`] = clampJoint(JOINT.get(`rodilla-${s}`)!, ik.knee);
    // Zapata guardada arriba: apuntando al cielo en el mundo (media vuelta respecto a abajo).
    const legAngle = pitch + q[`cadera-cabeceo-${s}`] + q[`rodilla-${s}`];
    q[`zapata-${s}`] = clampJoint(JOINT.get(`zapata-${s}`)!, Math.PI - legAngle);
  }
  return { q, attitude: att };
}

/**
 * Dos ruedas: de pie con las piernas rectas y las zapatas giradas media vuelta (guardadas arriba):
 * apoya en las ruedas de los pies. El centro de masa queda sobre el eje: es un péndulo invertido
 * que solo se sostiene con control (Fase 5).
 */
export function twoWheels(): JointAngles {
  return { 'zapata-izq': Math.PI, 'zapata-der': Math.PI };
}
export const TWO_WHEELS = twoWheels();

/* ───────────── Fase 6: cuatro ruedas con suspensión y postura de transición ───────────── */

/** Esquinas de la suspensión, en este orden: brazo izq., brazo der., pierna izq., pierna der. */
export const CORNERS = ['rueda-mano-izq', 'rueda-mano-der', 'rueda-pie-izq', 'rueda-pie-der'] as const;
/** Cuánto más bajo va el cuerpo en cuatro ruedas con suspensión (m): deja recorrido para alargar y acortar cada esquina. */
export const SUSP_DROP = 0.03;
/** Recorrido de cada esquina alrededor de su posición media (m). */
export const SUSP_TRAVEL = 0.03;
const PITCH4 = (-75 * Math.PI) / 180;

/**
 * Cinemática inversa sagital de un brazo en el marco del torso: hombro y codo para que el eje de la
 * rueda quede en `target` (marco del torso). El codo se dobla hacia delante (+).
 */
export function armIK(shoulder: V3, target: V3) {
  const La = DIM.upperA + DIM.upperB,
    Lf = DIM.forearm;
  const dx = target.x - shoulder.x,
    dy = target.y - shoulder.y;
  const D = Math.hypot(dx, dy);
  const c = (D * D - La * La - Lf * Lf) / (2 * La * Lf);
  if (c > 1 || c < -1) return null;
  const elbow = Math.acos(c);
  return { shoulder: fromDown(dx, dy) - Math.atan2(Lf * Math.sin(elbow), La + Lf * Math.cos(elbow)), elbow };
}

/**
 * Cuatro ruedas con suspensión. Parte de `fourWheels(pitch, stance)` y baja el cuerpo `SUSP_DROP`:
 * los codos y las rodillas quedan algo doblados. `ext[i]` alarga (+) o acorta (−) la esquina i en
 * vertical (marco del cuerpo nivelado): alargar baja esa rueda respecto al cuerpo.
 */
export function fourWheelsSusp(ext: readonly number[] = [0, 0, 0, 0], pitch = PITCH4, stance = 0.02): { q: JointAngles; attitude: Q } {
  const base = fourWheels(pitch, stance);
  const att = base.attitude;
  const A = new THREE.Quaternion(att.x, att.y, att.z, att.w);
  const Ainv = A.clone().invert();
  const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: att }, base.q);
  const q: JointAngles = { ...base.q };
  ['izq', 'der'].forEach((s, k) => {
    // Brazo: rueda bajo el hombro, más arriba en `SUSP_DROP − ext` (cuerpo más bajo).
    const w = P.get(`rueda-mano-${s}`)!.p;
    const tw = new THREE.Vector3(w.x, w.y + SUSP_DROP - ext[k], w.z).applyQuaternion(Ainv);
    const sh = { x: 0, y: DIM.shoulder.y, z: 0 };
    const ik = armIK(sh, { x: tw.x, y: tw.y, z: 0 });
    if (!ik) throw new Error('el brazo no llega');
    q[`hombro-cabeceo-${s}`] = ik.shoulder;
    q[`codo-${s}`] = clampJoint(JOINT.get(`codo-${s}`)!, ik.elbow);
    // Pierna: misma idea con la cinemática inversa de la pierna.
    const lw = P.get(`rueda-pie-${s}`)!.p;
    const hip = P.get(`muslo-${s}`)!.p;
    const lk = legIK(hip, { x: lw.x, y: lw.y + SUSP_DROP - ext[k + 2], z: hip.z }, pitch);
    if (!lk) throw new Error('la pierna no llega');
    q[`cadera-cabeceo-${s}`] = clampJoint(JOINT.get(`cadera-cabeceo-${s}`)!, lk.hip);
    q[`rodilla-${s}`] = clampJoint(JOINT.get(`rodilla-${s}`)!, lk.knee);
    const legAngle = pitch + q[`cadera-cabeceo-${s}`] + q[`rodilla-${s}`];
    q[`zapata-${s}`] = clampJoint(JOINT.get(`zapata-${s}`)!, Math.PI - legAngle);
  });
  return { q, attitude: att };
}
export const FOUR_SUSP = fourWheelsSusp();

/** Distancia en planta (m, + delante) del centro de masa al eje de las ruedas de los pies. */
export function comAheadOfLegs(q: JointAngles, attitude: Q) {
  const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: attitude }, q);
  const c = centerOfMass(P);
  const l = P.get('rueda-pie-izq')!.p,
    r = P.get('rueda-pie-der')!.p;
  return c.x - (l.x + r.x) / 2;
}

/**
 * Postura de transición entre dos y cuatro ruedas: la de cuatro ruedas con suspensión, pero con las
 * ruedas de los pies adelantadas justo bajo el centro de masa. Las cuatro ruedas tocan el suelo y
 * los brazos no cargan peso: el robot puede sostenerse sobre dos ruedas (Fase 5) o apoyar los brazos.
 * `ahead`: deja el centro de masa esa distancia (m) por delante del eje de los pies. `armExt`: brazos
 * más largos (m), para que toquen el suelo antes de acabar de plegarse.
 */
export function transitionPose(ahead = 0, armExt = 0): { q: JointAngles; attitude: Q; stance: number } {
  let lo = -0.25,
    hi = 0.02;
  // comAheadOfLegs crece al retrasar las ruedas (stance mayor): bisección hasta 0.
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const f = fourWheelsSusp([armExt, armExt, 0, 0], PITCH4, mid);
    if (comAheadOfLegs(f.q, f.attitude) > ahead) hi = mid;
    else lo = mid;
  }
  const f = fourWheelsSusp([armExt, armExt, 0, 0], PITCH4, (lo + hi) / 2);
  return { ...f, stance: (lo + hi) / 2 };
}
