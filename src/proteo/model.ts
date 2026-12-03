/**
 * Modelo mecánico de Proteo (diseño en docs/robotica/proteo/fase1-diseno.md).
 *
 * Es solo la descripción del robot, sin motor físico: eslabones con sus formas y masas, juntas con
 * su eje, su recorrido y su motor, y la cinemática directa. De aquí salen el mundo de Rapier
 * (`sim.ts`), el dibujo y el estimador de centro de masa del propio robot.
 *
 * Convenios:
 * - Marco del cuerpo: x hacia delante, y hacia arriba, z hacia la derecha. Unidades SI.
 * - Pose cero: de pie y recto, con los brazos colgando y las zapatas abajo. Todas las juntas valen
 *   0 y todos los marcos de eslabón están alineados con el del torso.
 * - El marco de cada eslabón está en su junta (como en URDF). Una junta gira al hijo respecto al
 *   padre alrededor de `axis` (regla de la mano derecha).
 * - Lado: −1 izquierda (z < 0), +1 derecha.
 */
import * as THREE from 'three';

export type V3 = { x: number; y: number; z: number };
export type Q = { x: number; y: number; z: number; w: number };
export type Axis = 'x' | 'y' | 'z';

/* ───────────── Actuadores ───────────── */

/**
 * Clases de actuador: BLDC con reductora planetaria de baja relación («cuasi transmisión directa»)
 * y servos de bus serie (clase S: la tenía el cuello; Proteo ya no tiene cabeza). Valores de la clase,
 * no de un modelo comercial.
 * `armature`: inercia del rotor reflejada a la salida (I_rotor·N², kg·m²).
 */
export const ACTUATORS = {
  G: { label: 'BLDC grande', peak: 33, continuous: 12, speed: 21, armature: 0.025, kt: 0.09, ratio: 9 },
  M: { label: 'BLDC mediano', peak: 18, continuous: 7, speed: 25, armature: 0.012, kt: 0.075, ratio: 9 },
  P: { label: 'BLDC pequeño', peak: 12, continuous: 4.5, speed: 30, armature: 0.008, kt: 0.06, ratio: 9 },
  S: { label: 'servo de bus', peak: 2, continuous: 1, speed: 6, armature: 0.002, kt: 0.02, ratio: 250 },
  // Buje de rueda todo terreno (v2): par al doble, porque la rueda es más grande (fuerza = par / radio).
  R: { label: 'motor de buje', peak: 9, continuous: 3.5, speed: 35, armature: 0.006, kt: 0.25, ratio: 1 },
} as const;
export type ActuatorClass = keyof typeof ACTUATORS;
export type ActuatorSpec = (typeof ACTUATORS)[ActuatorClass];

/** Resolución del encoder de salida (14 bits por vuelta). */
export const ENCODER_RES = (2 * Math.PI) / 16384;

/* ───────────── Eslabones y juntas ───────────── */

/** Para qué sirve el contacto de una forma con el suelo (sensores de contacto y paneles). */
export type ContactRole = 'zapata' | 'rueda' | 'cuerpo';

export type Shape =
  | { kind: 'box'; half: V3; at: V3; mass: number; role: ContactRole }
  /** Cilindro con su eje en z del eslabón (las ruedas). */
  | { kind: 'wheel'; radius: number; halfWidth: number; at: V3; mass: number; role: ContactRole };

export type Limb = 'torso' | 'pierna-izq' | 'pierna-der' | 'brazo-izq' | 'brazo-der';

export interface LinkSpec {
  id: string;
  label: string;
  limb: Limb;
  shapes: Shape[];
}

export interface JointSpec {
  id: string;
  label: string;
  limb: Limb;
  parent: string;
  child: string;
  /** Posición de la junta en el marco del padre (pose cero). */
  origin: V3;
  axis: Axis;
  /** Recorrido (rad), o null si es de rotación continua. */
  limits: readonly [number, number] | null;
  actuator: ActuatorClass;
  /** Rotación continua con cables que cruzan la junta: necesita anillo rozante. */
  slipRing: boolean;
  /** Es una rueda (motor de buje): gira sin límite y no necesita anillo rozante. */
  wheel: boolean;
}

const d = (deg: number) => (deg * Math.PI) / 180;
const v = (x: number, y: number, z: number): V3 => ({ x, y, z });

/** Dimensiones principales (m). */
export const DIM = {
  torso: v(0.08, 0.13, 0.12),
  /** Medio ancho de la cintura, entre los muslos. */
  waistZ: 0.025,
  /** Saliente de la aleta dorsal. */
  fin: 0.04,
  hipZ: 0.075,
  hipDrop: 0.05,
  thigh: 0.2,
  shin: 0.2,
  /** Rueda todo terreno (v2): neumático de 17 cm (antes 11 cm) y 4,4 cm de ancho. */
  wheelRadius: 0.085,
  wheelHalfWidth: 0.022,
  /** Suela de la zapata: medio largo, medio ancho, medio grosor y distancia del eje a su centro. */
  sole: { hx: 0.08, hz: 0.04, hy: 0.006, drop: 0.097 },
  shoulder: v(0, 0.09, 0.145),
  upperA: 0.09,
  upperB: 0.1,
  forearm: 0.18,
} as const;

/**
 * Ganancia de una rueda dada en el borde (N por m/s, o N por m) pasada a la junta (N·m por rad/s, o por rad):
 * se multiplica por R². Así el lazo empuja lo mismo por cada m/s de error sea cual sea el tamaño de la rueda.
 */
export const rimGain = (k: number) => k * DIM.wheelRadius ** 2;

const links: LinkSpec[] = [];
const joints: JointSpec[] = [];

const box = (half: V3, at: V3, mass: number, role: ContactRole = 'cuerpo'): Shape => ({ kind: 'box', half, at, mass, role });
const wheelShape = (at: V3): Shape => ({ kind: 'wheel', radius: DIM.wheelRadius, halfWidth: DIM.wheelHalfWidth, at, mass: 0.6, role: 'rueda' });

links.push({
  id: 'torso',
  label: 'Torso',
  limb: 'torso',
  shapes: [
    // Pecho: estructura, electrónica y motores de hombro. Empieza a la altura del centro del torso,
    // para que los muslos plegados pasen por debajo.
    box(v(DIM.torso.x, 0.055, DIM.torso.z), v(0, 0.055, 0), 2.03),
    // Batería 6S 8 Ah (16 × 8 × 4,4 cm), de canto dentro de la cintura.
    box(v(0.08, 0.04, 0.022), v(0, -0.09, 0), 1.2),
    // Sin cabeza: una cabeza arriba es lo primero que golpea en una caída y sube el centro de masa.
    // Las cámaras van empotradas en el frente del torso, detrás de una ventana…
    box(v(0.015, 0.025, 0.05), v(0.06, 0.06, 0), 0.15),
    // …y un parachoques de espuma (EVA, 0,1 kg) cubre la tapa de arriba, que en cuatro ruedas apunta hacia delante.
    box(v(0.09, 0.012, 0.13), v(0, DIM.torso.y - 0.02 + 0.012, 0), 0.1),
    // Cintura estrecha (5 cm), hasta las juntas de cadera: en cuatro ruedas y al transformarse los
    // muslos se pliegan hacia arriba a sus lados. Con el torso entero de 24 cm de ancho chocaban con él (Fase 9).
    box(v(DIM.torso.x, 0.065, DIM.waistZ), v(0, -0.065, 0), 3.37),
    // Aleta dorsal (Fase 9): 4 cm de saliente a lo largo de la espalda. Boca arriba, una espalda plana
    // de 24 cm es una trampa (el robot no rueda); con la aleta queda ladeado y puede rodar de costado.
    box(v(DIM.fin / 2, 0.1, 0.01), v(-DIM.torso.x - DIM.fin / 2, 0.02, 0), 0.1),
  ],
});

function joint(j: Omit<JointSpec, 'slipRing' | 'wheel'> & { slipRing?: boolean; wheel?: boolean }) {
  joints.push({ slipRing: false, wheel: false, ...j });
}

for (const s of [-1, 1] as const) {
  const side = s < 0 ? 'izq' : 'der';
  const L = s < 0 ? 'izquierda' : 'derecha';
  const limb = `pierna-${side}` as Limb;
  const id = (n: string) => `${n}-${side}`;
  // Alabeo: girar +x lleva la pierna hacia −z. «Hacia fuera» es negativo a la derecha.
  const out = (outward: number, inward: number): [number, number] => (s > 0 ? [-outward, inward] : [-inward, outward]);
  links.push({ id: id('cadera-guinada'), label: `Soporte de guiñada (${L})`, limb, shapes: [box(v(0.035, 0.025, 0.03), v(0, -0.025, 0), 0.35)] });
  links.push({ id: id('cadera-alabeo'), label: `Soporte de alabeo (${L})`, limb, shapes: [box(v(0.035, 0.025, 0.035), v(0, -0.025, 0), 0.45)] });
  links.push({ id: id('muslo'), label: `Muslo (${L})`, limb, shapes: [box(v(0.035, DIM.thigh / 2, 0.03), v(0, -DIM.thigh / 2, 0), 0.8)] });
  links.push({ id: id('espinilla'), label: `Espinilla (${L})`, limb, shapes: [box(v(0.03, DIM.shin / 2, 0.025), v(0, -DIM.shin / 2, 0), 0.4)] });
  links.push({
    id: id('zapata'),
    label: `Zapata (${L})`,
    limb,
    shapes: [box(v(DIM.sole.hx, DIM.sole.hy, DIM.sole.hz), v(0, -DIM.sole.drop, 0), 0.18, 'zapata')],
  });
  links.push({ id: id('rueda-pie'), label: `Rueda del pie (${L})`, limb, shapes: [wheelShape(v(0, 0, 0))] });

  joint({ id: id('cadera-guinada'), label: `Guiñada de cadera (${L})`, limb, parent: 'torso', child: id('cadera-guinada'), origin: v(0, -DIM.torso.y, s * DIM.hipZ), axis: 'y', limits: [d(-45), d(45)], actuator: 'M' });
  joint({ id: id('cadera-alabeo'), label: `Alabeo de cadera (${L})`, limb, parent: id('cadera-guinada'), child: id('cadera-alabeo'), origin: v(0, -DIM.hipDrop, 0), axis: 'x', limits: out(d(40), d(20)), actuator: 'M' });
  joint({ id: id('cadera-cabeceo'), label: `Cabeceo de cadera (${L})`, limb, parent: id('cadera-alabeo'), child: id('muslo'), origin: v(0, -DIM.hipDrop, 0), axis: 'z', limits: [d(-120), d(150)], actuator: 'G' });
  joint({ id: id('rodilla'), label: `Rodilla (${L})`, limb, parent: id('muslo'), child: id('espinilla'), origin: v(0, -DIM.thigh, 0), axis: 'z', limits: [d(-150), d(2)], actuator: 'G' });
  // La zapata lleva el sensor de fuerza: sus cables admiten ±200° de vuelta (bucle de servicio).
  joint({ id: id('zapata'), label: `Zapata (${L})`, limb, parent: id('espinilla'), child: id('zapata'), origin: v(0, -DIM.shin, 0), axis: 'z', limits: [d(-200), d(200)], actuator: 'M' });
  joint({ id: id('rueda-pie'), label: `Rueda del pie (${L})`, limb, parent: id('espinilla'), child: id('rueda-pie'), origin: v(0, -DIM.shin, 0), axis: 'z', limits: null, actuator: 'R', wheel: true });
}

for (const s of [-1, 1] as const) {
  const side = s < 0 ? 'izq' : 'der';
  const L = s < 0 ? 'izquierdo' : 'derecho';
  const limb = `brazo-${side}` as Limb;
  const id = (n: string) => `${n}-${side}`;
  const out = (outward: number, inward: number): [number, number] => (s > 0 ? [-outward, inward] : [-inward, outward]);
  links.push({ id: id('hombro'), label: `Soporte de hombro (${L})`, limb, shapes: [box(v(0.03, 0.03, 0.025), v(0, 0, s * 0.02), 0.45)] });
  // Brazos v2: motores más fuertes (codo G, humeral M, hombro G), y su masa: +0,25 kg el hombro, +0,15 kg el tramo alto, +0,4 kg el bajo.
  links.push({ id: id('brazo-a'), label: `Brazo, tramo alto (${L})`, limb, shapes: [box(v(0.025, DIM.upperA / 2, 0.025), v(0, -DIM.upperA / 2, 0), 0.45)] });
  links.push({ id: id('brazo-b'), label: `Brazo, tramo bajo (${L})`, limb, shapes: [box(v(0.025, DIM.upperB / 2, 0.025), v(0, -DIM.upperB / 2, 0), 0.7)] });
  links.push({ id: id('antebrazo'), label: `Antebrazo (${L})`, limb, shapes: [box(v(0.022, DIM.forearm / 2, 0.022), v(0, -DIM.forearm / 2, 0), 0.35)] });
  links.push({ id: id('rueda-mano'), label: `Rueda de la mano (${L})`, limb, shapes: [wheelShape(v(0, 0, 0))] });

  joint({ id: id('hombro-cabeceo'), label: `Cabeceo de hombro (${L})`, limb, parent: 'torso', child: id('hombro'), origin: v(0, DIM.shoulder.y, s * DIM.shoulder.z), axis: 'z', limits: null, actuator: 'G', slipRing: true });
  joint({ id: id('hombro-alabeo'), label: `Alabeo de hombro (${L})`, limb, parent: id('hombro'), child: id('brazo-a'), origin: v(0, 0, s * 0.04), axis: 'x', limits: out(d(100), d(15)), actuator: 'M' });
  joint({ id: id('humeral'), label: `Rotación humeral (${L})`, limb, parent: id('brazo-a'), child: id('brazo-b'), origin: v(0, -DIM.upperA, 0), axis: 'y', limits: [d(-100), d(100)], actuator: 'M' });
  joint({ id: id('codo'), label: `Codo (${L})`, limb, parent: id('brazo-b'), child: id('antebrazo'), origin: v(0, -DIM.upperB, 0), axis: 'z', limits: [d(-2), d(150)], actuator: 'G' });
  // La rueda va por fuera del antebrazo.
  joint({ id: id('rueda-mano'), label: `Rueda de la mano (${L})`, limb, parent: id('antebrazo'), child: id('rueda-mano'), origin: v(0, -DIM.forearm, s * 0.046), axis: 'z', limits: null, actuator: 'R', wheel: true });
}

export const LINKS: readonly LinkSpec[] = links;
export const JOINTS: readonly JointSpec[] = joints;
export const LINK = new Map(links.map((l) => [l.id, l]));
export const JOINT = new Map(joints.map((j) => [j.id, j]));
/** Juntas en orden de la raíz a las hojas (cada padre antes que sus hijos). */
export const ORDER: readonly JointSpec[] = (() => {
  const out: JointSpec[] = [];
  const seen = new Set(['torso']);
  while (out.length < joints.length)
    for (const j of joints)
      if (!out.includes(j) && seen.has(j.parent)) {
        out.push(j);
        seen.add(j.child);
      }
  return out;
})();

export const linkMass = (l: LinkSpec) => l.shapes.reduce((a, s) => a + s.mass, 0);
export const TOTAL_MASS = links.reduce((a, l) => a + linkMass(l), 0);

/* ───────────── Cinemática ───────────── */

export type JointAngles = Record<string, number>;
export interface Pose {
  p: V3;
  q: Q;
}

const AX: Record<Axis, THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
export const axisVec = (a: Axis) => AX[a].clone();

/**
 * Cinemática directa: la pose de cada eslabón en el mundo, dada la del torso y los ángulos de las
 * juntas (las que falten valen 0).
 */
export function forwardKinematics(base: Pose, q: JointAngles): Map<string, Pose> {
  const P = new Map<string, { p: THREE.Vector3; q: THREE.Quaternion }>();
  P.set('torso', { p: new THREE.Vector3(base.p.x, base.p.y, base.p.z), q: new THREE.Quaternion(base.q.x, base.q.y, base.q.z, base.q.w) });
  for (const j of ORDER) {
    const par = P.get(j.parent)!;
    const p = new THREE.Vector3(j.origin.x, j.origin.y, j.origin.z).applyQuaternion(par.q).add(par.p);
    const r = par.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(AX[j.axis], q[j.id] ?? 0));
    P.set(j.child, { p, q: r });
  }
  const out = new Map<string, Pose>();
  for (const [k, x] of P) out.set(k, { p: { x: x.p.x, y: x.p.y, z: x.p.z }, q: { x: x.q.x, y: x.q.y, z: x.q.z, w: x.q.w } });
  return out;
}

/** Un punto del marco de un eslabón, en el mundo. */
export function toWorld(pose: Pose, local: V3): V3 {
  const r = new THREE.Vector3(local.x, local.y, local.z).applyQuaternion(new THREE.Quaternion(pose.q.x, pose.q.y, pose.q.z, pose.q.w));
  return { x: r.x + pose.p.x, y: r.y + pose.p.y, z: r.z + pose.p.z };
}

/**
 * Centro de masa del robot según el modelo: es lo que puede calcular el propio robot con sus
 * encoders y su IMU (la orientación del torso). No usa nada del motor físico.
 */
export function centerOfMass(poses: Map<string, Pose>): V3 {
  let m = 0,
    x = 0,
    y = 0,
    z = 0;
  for (const l of links) {
    const pose = poses.get(l.id)!;
    for (const s of l.shapes) {
      const w = toWorld(pose, s.at);
      m += s.mass;
      x += s.mass * w.x;
      y += s.mass * w.y;
      z += s.mass * w.z;
    }
  }
  return { x: x / m, y: y / m, z: z / m };
}

/** Recorta un ángulo al recorrido de la junta. */
export function clampJoint(j: JointSpec, q: number) {
  return j.limits ? Math.min(j.limits[1], Math.max(j.limits[0], q)) : q;
}

/** Altura del punto más bajo del robot respecto al centro del torso, con esa orientación del torso (para apoyarlo en el suelo sin interpenetrar). */
export function lowestPoint(q: JointAngles, attitude: Q = { x: 0, y: 0, z: 0, w: 1 }): number {
  const poses = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: attitude }, q);
  let low = Infinity;
  for (const l of links) {
    const pose = poses.get(l.id)!;
    for (const s of l.shapes) {
      // Esquinas de la caja o puntos del borde de la rueda.
      const pts: V3[] = [];
      if (s.kind === 'box') {
        for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) pts.push({ x: s.at.x + a * s.half.x, y: s.at.y + b * s.half.y, z: s.at.z + c * s.half.z });
      } else for (let k = 0; k < 36; k++) for (const c of [-1, 1]) pts.push({ x: s.at.x + s.radius * Math.cos((k * Math.PI) / 18), y: s.at.y + s.radius * Math.sin((k * Math.PI) / 18), z: s.at.z + c * s.halfWidth });
      for (const p of pts) low = Math.min(low, toWorld(pose, p).y);
    }
  }
  return low;
}
