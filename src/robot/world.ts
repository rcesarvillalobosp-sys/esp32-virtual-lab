/**
 * Mundo físico del robot araña con Rapier (motor de física de cuerpos rígidos, Apache-2.0):
 * gravedad, contactos, rozamiento según el suelo y articulaciones con servo.
 *
 * - Terreno: una pista de 3 × 2 m con suelos de distinto agarre y obstáculos (cable, escalón,
 *   piedras, grava y rampa), con paredes.
 * - Robot: un cuerpo rígido para el chasis y uno por segmento de cada pata (18), unidos por
 *   articulaciones de revolución. Cada articulación es un servo MG90S: un lazo de posición con la
 *   rigidez del servo, el par limitado a 2,2 kg·cm y la velocidad a 0,1 s/60°.
 * - Ojos: dos HC-SR04 que lanzan 5 rayos dentro de su cono de 15° y devuelven la distancia al
 *   obstáculo más cercano (2–400 cm, como el sensor).
 *
 * Paso fijo de 1/240 s. Todo lo que se dibuja sale de aquí: no hay animaciones aparte.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { LegAdaptation } from './legs';
import { soilImpulse, type SoilModel } from './soil';
import * as THREE from 'three';
import {
  BODY,
  clamp,
  DEFAULT_GAIT,
  dir,
  footTarget,
  gaitPeriod,
  inStance,
  legPhase,
  patternOf,
  G,
  inverseLeg,
  LEG,
  LIMITS,
  MASS,
  MOUNTS,
  SERVO,
  type Command,
  type GaitParams,
  type LegAngles,
  type V3,
} from './spider';

let ready: Promise<void> | null = null;
/** Carga el módulo WebAssembly de Rapier (una vez). */
export const initPhysics = () => (ready ??= RAPIER.init());

export const DT = 1 / 240;

/**
 * Sensor de suelo VL53L0X (láser de tiempo de vuelo): delante, bajo los ojos, mirando hacia abajo
 * 20°. En llano su rayo toca el suelo ≈ 21 cm por delante del sensor. Ruido: σ = 1,5 mm + 1,5 % de
 * la distancia (en interior, distancias cortas); mide hasta 1,2 m.
 *
 * Por qué 20° y no más: frente a un obstáculo alto el rayo choca con su cara, no con su tope, y
 * solo ve la altura de la cara a la que llega. A 30° y a la distancia de decidir, eso era ≈ 3 cm
 * con la marcha normal: no distinguía un bordillo de 4,5 cm de un escalón de 3. A 20° llega a ≈ 5 cm.
 */
export const TOF = { mount: { x: BODY.length / 2 + 0.004, y: -0.006, z: 0 }, pitch: (-20 * Math.PI) / 180, range: 1.2 } as const;
/** Ruido de la inclinación que da el MPU6050 (rad, σ): ≈ 0,3°. */
export const IMU_NOISE = (0.3 * Math.PI) / 180;
/**
 * Masa que se pasa del chasis a cada soporte de cadera (el soporte del servo y su parte del chasis):
 * con piezas muy ligeras unidas a otra pesada, el solver deja que la unión ceda.
 */
const MOUNT_MASS = 0.025;

/* ───────────── Suelos y terreno ───────────── */

/**
 * Suelos con su coeficiente de rozamiento con un pie de goma (valores típicos de tablas de
 * rozamiento goma–superficie; en seco).
 */
export interface SurfaceSpec {
  label: string;
  /** Rozamiento con el pie de goma (en seco). */
  mu: number;
  color: string;
  /** Suelo blando (arena, tierra, barro): hundimiento, tracción y arrastre (ver soil.ts). */
  soil?: SoilModel;
  /** Agua: superficie visible a los sensores y fondo duro a esta profundidad (m). */
  water?: number;
}

export const SURFACES = {
  madera: { label: 'Parqué de madera', mu: 0.5, color: '#c89f6e' },
  baldosa: { label: 'Baldosa pulida', mu: 0.3, color: '#dfe3e6' },
  alfombra: { label: 'Alfombra', mu: 0.9, color: '#8c6f7d' },
  grava: { label: 'Grava', mu: 0.6, color: '#a39d92' },
  obstaculo: { label: 'Obstáculo (madera)', mu: 0.5, color: '#7f6a55' },
  pared: { label: 'Pared', mu: 0.5, color: '#e9ece8' },
  // Fase 3: materiales del generador procedural.
  hormigon: { label: 'Hormigón', mu: 0.7, color: '#b9b8b1' },
  metal: { label: 'Chapa de metal', mu: 0.35, color: '#9aa3ab' },
  roca: { label: 'Roca', mu: 0.65, color: '#857c72' },
  hielo: { label: 'Hielo', mu: 0.06, color: '#d4ebf2' },
  tierraCompacta: { label: 'Tierra compactada', mu: 0.65, color: '#9c7b55', soil: { k: 6e6, n: 1, maxDepth: 0.006, drag: 1, damping: 3 } },
  tierraSuelta: { label: 'Tierra suelta', mu: 0.55, color: '#8b6a46', soil: { k: 1.6e6, n: 1, maxDepth: 0.02, drag: 4, damping: 3 } },
  arena: { label: 'Arena', mu: 0.5, color: '#d8c08a', soil: { k: 1.1e6, n: 1, maxDepth: 0.025, drag: 6, damping: 3 } },
  barro: { label: 'Barro', mu: 0.25, color: '#5e4630', soil: { k: 3.5e5, n: 1, maxDepth: 0.04, drag: 45, damping: 4 } },
  agua: { label: 'Charco (agua)', mu: 0.25, color: '#5f8fb0', water: 0.012 },
} as const satisfies Record<string, SurfaceSpec>;
export type Surface = keyof typeof SURFACES;
const spec = (s: Surface): SurfaceSpec => SURFACES[s];

/** Pieza de terreno: una caja (posición del centro, semiejes, giro alrededor de z) o un cilindro. */
/**
 * Pieza de terreno. Lo VISUAL (lo que se dibuja y ven los sensores) puede no ser lo FÍSICO: en un
 * suelo blando la caja que se dibuja es la superficie, y el colisionador duro está `maxDepth` más
 * abajo (el pie se hunde entre medias). `dynamic`: piedra suelta (cuerpo rígido que se mueve, de
 * densidad `density`). `moving`: obstáculo que va y viene (cinemático) a lo largo de x.
 */
export type TerrainPiece =
  | {
      kind: 'box';
      name: string;
      pos: V3;
      half: V3;
      rotZ?: number;
      rotY?: number;
      surface: Surface;
      dynamic?: { density: number };
      moving?: { amplitude: number; period: number; axis?: 'x' | 'z' };
    }
  | { kind: 'cyl'; name: string; pos: V3; radius: number; halfLength: number; surface: Surface };

/** Pseudoaleatorio con semilla (para que la grava y las piedras sean siempre las mismas). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

/**
 * La pista, de x = 0 a 3 m y z = −1 a 1 m:
 * - franjas de suelo: madera (0–0,8), baldosa (0,8–1,4), alfombra (1,4–2,0) y madera (2,0–3,0);
 * - una caja de 6,5 cm sobre la madera (x = 0,55–0,75, z = 0,55–0,85), demasiado alta para subirla;
 * - un cable de 1,6 cm de diámetro cruzando la baldosa (x = 1,1);
 * - piedras sobre la alfombra;
 * - en x = 2,2–2,6: un escalón de 3 cm (z < −0,5), un bordillo de 4,5 cm (−0,5 < z < 0) y una
 *   rampa de 10° (z > 0);
 * - grava (piedras de 1–2 cm) al final;
 * - paredes de 15 cm alrededor.
 */
export function buildTerrain(): TerrainPiece[] {
  const t: TerrainPiece[] = [];
  const strip = (name: string, x0: number, x1: number, surface: Surface) =>
    t.push({ kind: 'box', name, pos: { x: (x0 + x1) / 2, y: -0.025, z: 0 }, half: { x: (x1 - x0) / 2, y: 0.025, z: 1 }, surface });
  strip('Suelo de madera', 0, 0.8, 'madera');
  strip('Baldosa', 0.8, 1.4, 'baldosa');
  strip('Alfombra', 1.4, 2.0, 'alfombra');
  strip('Suelo de madera', 2.0, 3.0, 'madera');
  t.push({ kind: 'box', name: 'Caja de 6,5 cm', pos: { x: 0.65, y: 0.0325, z: 0.7 }, half: { x: 0.1, y: 0.0325, z: 0.15 }, surface: 'obstaculo' });
  t.push({ kind: 'cyl', name: 'Cable (Ø 1,6 cm)', pos: { x: 1.1, y: 0.008, z: 0 }, radius: 0.008, halfLength: 0.95, surface: 'obstaculo' });
  const r = rng(7);
  for (let i = 0; i < 6; i++) {
    const h = 0.012 + 0.018 * r();
    t.push({
      kind: 'box',
      name: `Piedra (${Math.round(h * 100)} cm)`,
      pos: { x: 1.5 + 0.45 * r(), y: h / 2, z: -0.8 + 1.6 * r() },
      half: { x: 0.02 + 0.03 * r(), y: h / 2, z: 0.02 + 0.03 * r() },
      rotZ: 0,
      surface: 'obstaculo',
    });
  }
  t.push({ kind: 'box', name: 'Escalón de 3 cm', pos: { x: 2.4, y: 0.015, z: -0.75 }, half: { x: 0.2, y: 0.015, z: 0.25 }, surface: 'obstaculo' });
  t.push({ kind: 'box', name: 'Bordillo de 4,5 cm', pos: { x: 2.4, y: 0.0225, z: -0.25 }, half: { x: 0.2, y: 0.0225, z: 0.25 }, surface: 'obstaculo' });
  // Rampa de 10°: una caja inclinada que sube de x = 2,2 a 2,6.
  const ang = (10 * Math.PI) / 180,
    len = 0.4 / Math.cos(ang);
  t.push({
    kind: 'box',
    name: 'Rampa de 10°',
    pos: { x: 2.4, y: 0.2 * Math.tan(ang) - 0.01 / Math.cos(ang), z: 0.5 },
    half: { x: len / 2, y: 0.01, z: 0.5 },
    rotZ: ang,
    surface: 'obstaculo',
  });
  t.push({
    kind: 'box',
    name: 'Meseta de la rampa',
    pos: { x: 2.75, y: (0.4 * Math.tan(ang)) / 2, z: 0.5 },
    half: { x: 0.15, y: (0.4 * Math.tan(ang)) / 2, z: 0.5 },
    surface: 'obstaculo',
  });
  for (let i = 0; i < 70; i++) {
    const s = 0.005 + 0.005 * r();
    t.push({ kind: 'box', name: 'Grava', pos: { x: 2.65 + 0.32 * r(), y: s * 0.6, z: -0.95 + 0.9 * r() }, half: { x: s, y: s * 0.6, z: s }, surface: 'grava' });
  }
  const wall = (x: number, z: number, hx: number, hz: number) =>
    t.push({ kind: 'box', name: 'Pared', pos: { x, y: 0.075, z }, half: { x: hx, y: 0.075, z: hz }, surface: 'pared' });
  wall(1.5, -1.01, 1.52, 0.01);
  wall(1.5, 1.01, 1.52, 0.01);
  wall(-0.01, 0, 0.01, 1.02);
  wall(3.01, 0, 0.01, 1.02);
  return t;
}

/** Suelo (o pieza) que hay bajo un punto de la planta, para enseñarlo. */
export function surfaceAt(x: number): Surface {
  return x < 0.8 ? 'madera' : x < 1.4 ? 'baldosa' : x < 2.0 ? 'alfombra' : 'madera';
}

/* ───────────── Grupos de colisión ───────────── */

const TERRAIN_GROUP = 0x0001,
  ROBOT_GROUP = 0x0002,
  RAY_GROUP = 0x0004;
const groups = (member: number, filter: number) => (member << 16) | filter;

/* ───────────── Robot ───────────── */

/** Una articulación con servo: la junta de Rapier, los dos cuerpos y el estado del servo. */
interface Servo {
  joint: RAPIER.RevoluteImpulseJoint;
  parent: RAPIER.RigidBody;
  child: RAPIER.RigidBody;
  axis: 'y' | 'z';
  /** Ángulo de la junta en el que el servo está en su 0 (la guiñada de reposo de la cadera). */
  offset: number;
  limits: readonly [number, number];
  /** Ángulo pedido por el PCA9685 (rad) y al que va el servo, limitado por su velocidad. */
  command: number;
  setpoint: number;
  /** Último ángulo medido y par aplicado (N·m). */
  angle: number;
  torque: number;
}

export interface Pose {
  p: V3;
  q: { x: number; y: number; z: number; w: number };
}

export interface EyeReading {
  /** Distancia (m) al obstáculo más cercano en el cono, o null si no hay eco (> 4 m o < 2 cm). */
  distance: number | null;
  origin: V3;
  dir: V3;
}

export interface SpiderState {
  t: number;
  body: Pose;
  legs: { coxa: Pose; femur: Pose; tibia: Pose }[];
  /** Ángulo y par de cada servo, por pata (cadera, fémur, tibia). */
  servos: { angle: number; command: number; torque: number; saturated: boolean }[][];
  eyes: [EyeReading, EyeReading];
  /** Pies apoyados (en contacto con el terreno). */
  contacts: boolean[];
  /** Sensor de suelo: distancia medida (m, con ruido) o null fuera de rango; origen y dirección para dibujarlo. */
  tof: { distance: number | null; origin: V3; dir: V3 };
  /** Orientación del cuerpo según el MPU6050 (con ruido). */
  imu: { x: number; y: number; z: number; w: number };
  /** Fase de la marcha (0…1) y la marcha mandada: el controlador sabe qué patas deberían estar apoyadas. */
  phase: number;
  gait: GaitParams;
  /** Pies adaptativos: altura del suelo bajo cada pie (m), cuerpo y patas sin apoyo; null si están desactivados. */
  adaptive: { offset: number[]; bodyShift: number; supportLost: boolean[] } | null;
  limbConflicts: number;
  /** Lo que hay justo debajo del chasis (rayo vertical): pieza, suelo y altura sobre ella (m). */
  under: { name: string; surface: Surface; clearance: number } | null;
  /** Inclinación del cuerpo (rad) y si ha volcado. */
  tilt: number;
  flipped: boolean;
}

/** Eje local de la junta y ancla de cada segmento: el segmento es una barra a lo largo de su x local. */
const v = (x: number, y: number, z: number) => ({ x, y, z });

export class SpiderSim {
  readonly world: RAPIER.World;
  readonly terrain: TerrainPiece[];
  readonly chassis: RAPIER.RigidBody;
  readonly legs: { coxa: RAPIER.RigidBody; femur: RAPIER.RigidBody; tibia: RAPIER.RigidBody; foot: RAPIER.Collider }[] = [];
  readonly servos: Servo[][] = [];
  private terrainColliders = new Set<number>();
  /** Pieza de terreno de cada colisionador (para saber sobre qué está el robot). */
  private pieceOf = new Map<number, TerrainPiece>();
  /** Zonas de suelo blando o agua: su superficie visual y sus límites en planta. */
  private softZones: { piece: TerrainPiece & { kind: 'box' }; top: number; x0: number; x1: number; z0: number; z1: number }[] = [];
  /** Piedras sueltas y obstáculos móviles (para moverlos y dibujarlos). */
  readonly movers: { piece: TerrainPiece; body: RAPIER.RigidBody; origin: V3 }[] = [];
  /** Hundimiento de cada pie (m) y material que pisa, si está en suelo blando (verdad del simulador). */
  readonly sinkage = [0, 0, 0, 0, 0, 0];
  /** Lo más hondo que ha llegado cada pie en esta pisada (m) y la fuerza del suelo blando sobre él (N). */
  private deepest = [0, 0, 0, 0, 0, 0];
  readonly soilForce = [0, 0, 0, 0, 0, 0];
  readonly softUnder: (Surface | null)[] = [null, null, null, null, null, null];
  /** Huellas que dejan los pies en suelos blandos (solo visuales): posición, profundidad y material. */
  readonly footprints: { x: number; z: number; y: number; depth: number; surface: Surface }[] = [];
  t = 0;
  phase = 0;
  private nextPwm = 0;
  cmd: Command = { vx: 0, turn: 0 };
  /**
   * Control externo: ángulos de servo (rad, por pata y articulación) que manda el firmware del
   * ESP32 a través de los PCA9685. Con él, la marcha de TypeScript no interviene.
   */
  external: number[][] | null = null;
  /** Pies adaptativos (control de cada pata con su interruptor); null = desactivado. */
  adapt: LegAdaptation | null = null;
  /** Pares de patas vecinas que se habrían cruzado en el último ciclo de 50 Hz (y se separaron). */
  limbConflicts = 0;
  /** Aceleración lineal del chasis (m/s², marco del mundo), filtrada como el DLPF del MPU6050. */
  private accel = { x: 0, y: 0, z: 0 };
  private lastVel = { x: 0, y: 0, z: 0 };
  private noise = gauss(12345);
  gait: GaitParams = { ...DEFAULT_GAIT };

  /** Crea el mundo con el robot de pie en (x, z), mirando hacia `yaw` (rad, 0 = +x). */
  constructor(start: { x: number; z: number; yaw?: number; seed?: number; ground?: number; terrain?: TerrainPiece[] } = { x: 0.3, z: 0 }) {
    if (start.seed != null) this.noise = gauss(start.seed);
    this.world = new RAPIER.World(v(0, -G, 0));
    this.world.timestep = DT;
    this.world.numSolverIterations = 12;
    // La pista de siempre, o el terreno que se le pase (generador procedural).
    this.terrain = start.terrain ?? buildTerrain();
    for (const piece of this.terrain) this.addPiece(piece);

    const yaw = start.yaw ?? 0;
    const qBody = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    // `ground`: altura del suelo donde aparece (si empieza encima de un escalón o una meseta).
    const y0 = (start.ground ?? 0) + this.gait.height + LEG.footRadius + 0.004;
    const origin = new THREE.Vector3(start.x, y0, start.z);
    const toWorld = (p: V3) => new THREE.Vector3(p.x, p.y, p.z).applyQuaternion(qBody).add(origin);

    this.chassis = this.body(origin, qBody);
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(BODY.length / 2, BODY.height / 2, BODY.width / 2)
        .setMass(MASS.body - 6 * MOUNT_MASS)
        .setFriction(0.5)
        .setCollisionGroups(groups(ROBOT_GROUP, TERRAIN_GROUP)),
      this.chassis,
    );

    MOUNTS.forEach((m, i) => {
      const a = inverseLeg(i, footTarget(i, 0, this.cmd, this.gait));
      const psi = m.yaw + a.coxa;
      const d = dir(psi);
      const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), psi);
      const pitch = (ang: number) => yawQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), ang));
      const hip = { x: m.x, y: 0, z: m.z };
      const knee1 = { x: hip.x + d.x * LEG.coxa, y: 0, z: hip.z + d.z * LEG.coxa };
      const knee2 = {
        x: knee1.x + d.x * LEG.femur * Math.cos(a.femur),
        y: LEG.femur * Math.sin(a.femur),
        z: knee1.z + d.z * LEG.femur * Math.cos(a.femur),
      };
      const mid = (p: V3, q: V3) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 });
      const foot = forward3(knee2, d, a.femur + a.tibia, LEG.tibia);

      // Soporte de la cadera: una pieza fija al chasis girada a la guiñada de reposo de la pata. Así
      // el servo de cadera mide su ángulo desde 0 (las patas traseras están a ±146° y su recorrido
      // cruzaría ±180°, donde el ángulo de la junta da la vuelta).
      const restQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), m.yaw);
      const mount = this.body(toWorld(hip), qBody.clone().multiply(restQ));
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(0.008, 0.008, 0.008).setMass(MOUNT_MASS).setCollisionGroups(groups(ROBOT_GROUP, 0)), mount);
      const fixed = this.world.createImpulseJoint(
        RAPIER.JointData.fixed(v(hip.x, 0, hip.z), { x: restQ.x, y: restQ.y, z: restQ.z, w: restQ.w }, v(0, 0, 0), { x: 0, y: 0, z: 0, w: 1 }),
        this.chassis,
        mount,
        true,
      );
      fixed.setContactsEnabled(false);
      const coxa = this.body(toWorld(mid(hip, knee1)), qBody.clone().multiply(yawQ));
      this.link(coxa, LEG.coxa, 0.012, MASS.coxa);
      const femur = this.body(toWorld(mid(knee1, knee2)), qBody.clone().multiply(pitch(a.femur)));
      this.link(femur, LEG.femur, 0.01, MASS.femur);
      const tibia = this.body(toWorld(mid(knee2, foot)), qBody.clone().multiply(pitch(a.femur + a.tibia)));
      this.link(tibia, LEG.tibia, 0.007, MASS.tibia);
      // Pie: bola de goma al final de la tibia. Rozamiento 1 con la regla «mínimo»: manda el suelo.
      const footCol = this.world.createCollider(
        RAPIER.ColliderDesc.ball(LEG.footRadius)
          .setTranslation(LEG.tibia / 2, 0, 0)
          .setMass(0.002)
          .setFriction(1)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setCollisionGroups(groups(ROBOT_GROUP, TERRAIN_GROUP)),
        tibia,
      );
      this.legs.push({ coxa, femur, tibia, foot: footCol });
      this.servos.push([
        this.servo(mount, coxa, v(0, 0, 0), v(-LEG.coxa / 2, 0, 0), 'y', 0, LIMITS.coxa, a.coxa),
        this.servo(coxa, femur, v(LEG.coxa / 2, 0, 0), v(-LEG.femur / 2, 0, 0), 'z', 0, LIMITS.femur, a.femur),
        this.servo(femur, tibia, v(LEG.femur / 2, 0, 0), v(-LEG.tibia / 2, 0, 0), 'z', 0, LIMITS.tibia, a.tibia),
      ]);
    });
  }

  private body(p: THREE.Vector3, q: THREE.Quaternion) {
    return this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setCanSleep(false),
    );
  }

  private link(b: RAPIER.RigidBody, length: number, thick: number, mass: number) {
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(length / 2 - 0.004, thick / 2, thick / 2)
        .setMass(mass)
        .setFriction(0.5)
        .setCollisionGroups(groups(ROBOT_GROUP, TERRAIN_GROUP)),
      b,
    );
  }

  private servo(
    parent: RAPIER.RigidBody,
    child: RAPIER.RigidBody,
    a1: V3,
    a2: V3,
    axis: 'y' | 'z',
    offset: number,
    limits: readonly [number, number],
    initial: number,
  ): Servo {
    const ax = axis === 'y' ? v(0, 1, 0) : v(0, 0, 1);
    const joint = this.world.createImpulseJoint(RAPIER.JointData.revolute(a1, a2, ax), parent, child, true) as RAPIER.RevoluteImpulseJoint;
    joint.setLimits(offset + limits[0], offset + limits[1]);
    joint.configureMotorModel(RAPIER.MotorModel.ForceBased);
    joint.setContactsEnabled(false);
    const s: Servo = { joint, parent, child, axis, offset, limits, command: initial, setpoint: initial, angle: initial, torque: 0 };
    joint.configureMotorPosition(offset + initial, SERVO.stiffness, SERVO.damping);
    return s;
  }

  /** Añade una pieza de terreno al mundo (también la usan las pruebas para poner su obstáculo). */
  addPiece(piece: TerrainPiece) {
    const surf = spec(piece.surface);
    // Suelo blando o agua (cajas sin girar): la superficie que se ve y que ven los sensores, y
    // el fondo duro debajo. El pie se hunde entre las dos con el modelo de soil.ts.
    const sink = piece.kind === 'box' && !piece.rotZ && !piece.rotY && !piece.dynamic && !piece.moving ? (surf.soil?.maxDepth ?? surf.water ?? 0) : 0;
    if (sink > 0 && piece.kind === 'box') {
      const top = piece.pos.y + piece.half.y;
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(piece.pos.x, piece.pos.y, piece.pos.z));
      // Solo para los rayos de los sensores (el robot la atraviesa).
      const face = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(piece.half.x, piece.half.y, piece.half.z).setCollisionGroups(groups(TERRAIN_GROUP, RAY_GROUP)),
        body,
      );
      this.terrainColliders.add(face.handle);
      this.pieceOf.set(face.handle, piece);
      // Fondo duro, `sink` por debajo de la superficie.
      const hard = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(piece.half.x, piece.half.y, piece.half.z)
          .setTranslation(0, -sink, 0)
          .setFriction(surf.mu)
          .setCollisionGroups(groups(TERRAIN_GROUP, ROBOT_GROUP)),
        body,
      );
      this.terrainColliders.add(hard.handle);
      this.pieceOf.set(hard.handle, piece);
      this.softZones.push({ piece, top, x0: piece.pos.x - piece.half.x, x1: piece.pos.x + piece.half.x, z0: piece.pos.z - piece.half.z, z1: piece.pos.z + piece.half.z });
      return face;
    }
    let bodyDesc = RAPIER.RigidBodyDesc.fixed();
    if (piece.kind === 'box' && piece.dynamic) bodyDesc = RAPIER.RigidBodyDesc.dynamic().setCanSleep(true);
    if (piece.kind === 'box' && piece.moving) bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased();
    const fixed = this.world.createRigidBody(bodyDesc.setTranslation(piece.pos.x, piece.pos.y, piece.pos.z));
    let desc: RAPIER.ColliderDesc;
    if (piece.kind === 'box') {
      desc = RAPIER.ColliderDesc.cuboid(piece.half.x, piece.half.y, piece.half.z);
      if (piece.rotZ || piece.rotY) {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, piece.rotY ?? 0, piece.rotZ ?? 0));
        desc.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
      }
      if (piece.dynamic) desc.setDensity(piece.dynamic.density);
      if (piece.dynamic || piece.moving) this.movers.push({ piece, body: fixed, origin: { ...piece.pos } });
    } else {
      // Cilindro tumbado a lo largo de z (los de Rapier van a lo largo de y).
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
      desc = RAPIER.ColliderDesc.cylinder(piece.halfLength, piece.radius).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
    const c = this.world.createCollider(desc.setFriction(surf.mu).setCollisionGroups(groups(TERRAIN_GROUP, ROBOT_GROUP | RAY_GROUP)), fixed);
    this.terrainColliders.add(c.handle);
    this.pieceOf.set(c.handle, piece);
    return c;
  }

  /** Ángulo actual de un servo (rad), medido entre los dos cuerpos que une. */
  private measure(s: Servo) {
    const qp = s.parent.rotation(),
      qc = s.child.rotation();
    const rel = new THREE.Quaternion(qp.x, qp.y, qp.z, qp.w).invert().multiply(new THREE.Quaternion(qc.x, qc.y, qc.z, qc.w));
    const comp = s.axis === 'y' ? rel.y : rel.z;
    return Math.atan2(Math.sin(2 * Math.atan2(comp, rel.w) - s.offset), Math.cos(2 * Math.atan2(comp, rel.w) - s.offset));
  }

  /**
   * Un paso de física (1/240 s):
   * 1. cada 20 ms (50 Hz, el PWM del PCA9685) el controlador calcula dónde va cada pie (marcha)
   *    y, con la cinemática inversa, el ángulo de cada servo;
   * 2. cada servo avanza hacia ese ángulo a su velocidad máxima y empuja con un par limitado:
   *    se le da al motor de Rapier un objetivo a como mucho τmáx/k del ángulo medido;
   * 3. Rapier integra gravedad, contactos y rozamiento.
   */
  step() {
    this.t += DT;
    this.phase = (this.phase + DT / gaitPeriod(this.gait)) % 1;
    if (this.external) {
      this.servos.forEach((leg, i) => leg.forEach((s, k) => (s.command = clamp(this.external![i][k], s.limits[0], s.limits[1]))));
    } else if (this.t >= this.nextPwm) {
      this.nextPwm += 1 / SERVO.pwmHz;
      let targets = MOUNTS.map((_, i) => footTarget(i, this.phase, this.cmd, this.gait));
      if (this.adapt) {
        // Pies adaptativos: cada pata busca el suelo con su interruptor.
        const touch = this.footSwitches();
        const duty = patternOf(this.gait).duty;
        targets = targets.map((tg, i) => {
          const ph = legPhase(i, this.phase, this.gait);
          const stance = ph < duty;
          const descending = !stance && (ph - duty) / (1 - duty) > 0.5;
          return this.adapt!.apply(i, tg, -this.gait.height, stance, descending, touch[i], 1 / SERVO.pwmHz);
        });
        this.adapt.updateBody(1 / SERVO.pwmHz);
      }
      this.limbConflicts = avoidLimbCollisions(targets, this.phase, this.gait);
      targets.forEach((tg, i) => {
        const a = inverseLeg(i, tg);
        const ang: (keyof LegAngles)[] = ['coxa', 'femur', 'tibia'];
        this.servos[i].forEach((s, k) => (s.command = clamp(a[ang[k]], s.limits[0], s.limits[1])));
      });
    }
    const maxErr = SERVO.torque / SERVO.stiffness;
    for (const leg of this.servos)
      for (const s of leg) {
        if (Number.isNaN(s.command)) {
          // Sin pulso: un servo analógico no hace fuerza. Solo queda el rozamiento de su reductora.
          s.angle = this.measure(s);
          s.setpoint = s.angle;
          s.torque = 0;
          s.joint.configureMotor(s.offset + s.angle, 0, 0, 0.004);
          continue;
        }
        const step = clamp(s.command - s.setpoint, -SERVO.speed * DT, SERVO.speed * DT);
        s.setpoint += step;
        s.angle = this.measure(s);
        const err = clamp(s.setpoint - s.angle, -maxErr, maxErr);
        s.torque = SERVO.stiffness * err;
        // El amortiguamiento frena la diferencia con la velocidad a la que va el punto de consigna,
        // no el movimiento en sí: si no, el servo frenaría sus propios movimientos.
        s.joint.configureMotor(s.offset + s.angle + err, step / DT, SERVO.stiffness, SERVO.damping);
      }
    this.applySoil();
    this.moveObstacles();
    this.world.step();
    // Aceleración por diferencias de velocidad, con un filtro de ≈ 20 ms (el DLPF del MPU6050).
    const v = this.chassis.linvel();
    const k = DT / 0.02;
    for (const ax of ['x', 'y', 'z'] as const) {
      this.accel[ax] += k * ((v[ax] - this.lastVel[ax]) / DT - this.accel[ax]);
      this.lastVel[ax] = v[ax];
    }
  }

  /**
   * Lo que miden el VL53L0X y el MPU6050 ahora (para el firmware). El MPU6050 va en el chasis con
   * X adelante, Y a la izquierda y Z arriba: en reposo mide +1 g en Z. Ruido: 0,004 g y 0,05 °/s.
   */
  readings() {
    const q = this.chassis.rotation();
    const inv = new THREE.Quaternion(q.x, q.y, q.z, q.w).invert();
    // Fuerza específica: aceleración menos la gravedad (mide +g hacia arriba en reposo).
    const f = new THREE.Vector3(this.accel.x, this.accel.y + G, this.accel.z).applyQuaternion(inv).divideScalar(G);
    const w = this.chassis.angvel();
    const g = new THREE.Vector3(w.x, w.y, w.z).applyQuaternion(inv).multiplyScalar(180 / Math.PI);
    const tof = this.tof().distance;
    const n = () => this.noise();
    return {
      tofMm: tof == null ? null : tof * 1000,
      accel: [f.x + 0.004 * n(), -f.z + 0.004 * n(), f.y + 0.004 * n()] as [number, number, number],
      gyro: [g.x + 0.05 * n(), -g.z + 0.05 * n(), g.y + 0.05 * n()] as [number, number, number],
      tempC: 25,
    };
  }

  /** Distancia que mide cada HC-SR04 (cm), o null si no hay eco. */
  eyeDistances(): [number | null, number | null] {
    const a = this.eye(-1).distance,
      b = this.eye(1).distance;
    return [a == null ? null : a * 100, b == null ? null : b * 100];
  }

  /** Suelos blandos y agua: la reacción del suelo sobre cada pie hundido (ver soil.ts). */
  private applySoil() {
    if (!this.softZones.length) return;
    this.legs.forEach((l, i) => {
      const t = l.tibia.translation(), q = l.tibia.rotation();
      const tip = new THREE.Vector3(LEG.tibia / 2, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
      const p = { x: t.x + tip.x, y: t.y + tip.y, z: t.z + tip.z };
      const zone = this.softZones.find((z) => p.x >= z.x0 && p.x <= z.x1 && p.z >= z.z0 && p.z <= z.z1);
      const depth = zone ? zone.top - (p.y - LEG.footRadius) : 0;
      // Huella al salir de un suelo blando, con lo más hondo que llegó el pie.
      if (depth <= 0 && this.deepest[i] > 0.002 && this.softUnder[i]) {
        this.footprints.push({ x: p.x, z: p.z, y: zone?.top ?? p.y, depth: this.deepest[i], surface: this.softUnder[i]! });
        if (this.footprints.length > 400) this.footprints.shift();
      }
      this.sinkage[i] = Math.max(0, depth);
      this.softUnder[i] = zone && depth > 0 ? zone.piece.surface : null;
      this.deepest[i] = depth > 0 ? Math.max(this.deepest[i], depth) : 0;
      this.soilForce[i] = 0;
      if (!zone || depth <= 0) return;
      const surf = spec(zone.piece.surface);
      // Agua: sin presión del suelo (apoya en el fondo duro); solo frena el paso del pie.
      const soil = surf.soil ?? { k: 0, n: 1, maxDepth: surf.water ?? 0, drag: 4, damping: 0 };
      const w = l.tibia.angvel(), v0 = l.tibia.linvel();
      const v = new THREE.Vector3(w.x, w.y, w.z).cross(tip).add(new THREE.Vector3(v0.x, v0.y, v0.z));
      const j = soilImpulse(depth, this.deepest[i], v, soil, surf.soil ? surf.mu : 0, LEG.footRadius, DT);
      this.soilForce[i] = j.force;
      l.tibia.applyImpulseAtPoint({ x: j.x, y: j.y, z: j.z }, p, true);
    });
  }

  /** Obstáculos móviles: van y vienen (a lo largo de x o de z) con un movimiento senoidal. */
  private moveObstacles() {
    for (const m of this.movers) {
      if (m.piece.kind !== 'box' || !m.piece.moving) continue;
      const { amplitude, period, axis } = m.piece.moving;
      const off = amplitude * Math.sin((2 * Math.PI * this.t) / period);
      m.body.setNextKinematicTranslation({ x: m.origin.x + (axis === 'z' ? 0 : off), y: m.origin.y, z: m.origin.z + (axis === 'z' ? off : 0) });
    }
  }

  /** Avanza `seconds` de simulación. */
  run(seconds: number) {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) this.step();
  }

  /** Distancia que mide un ojo: el mínimo de 5 rayos en su cono de 15° (2–400 cm). */
  private eye(side: -1 | 1): EyeReading {
    const q = this.chassis.rotation(),
      p = this.chassis.translation();
    const qb = new THREE.Quaternion(q.x, q.y, q.z, q.w);
    const origin = new THREE.Vector3(BODY.length / 2 + 0.006, 0.012, side * 0.025).applyQuaternion(qb).add(new THREE.Vector3(p.x, p.y, p.z));
    const yaw = (-side * 10 * Math.PI) / 180;
    const base = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const half = (7.5 * Math.PI) / 180;
    let best: number | null = null;
    for (const [h, vv] of [
      [0, 0],
      [half, 0],
      [-half, 0],
      [0, half],
      [0, -half],
    ]) {
      const d = base
        .clone()
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), h)
        .applyAxisAngle(new THREE.Vector3(0, 0, 1), vv)
        .applyQuaternion(qb)
        .normalize();
      const hit = this.world.castRay(new RAPIER.Ray(origin, d), 4, true, undefined, groups(RAY_GROUP, TERRAIN_GROUP));
      if (hit && hit.toi >= 0.02 && (best == null || hit.toi < best)) best = hit.toi;
    }
    const d0 = base.clone().applyQuaternion(qb);
    return { distance: best, origin: { x: origin.x, y: origin.y, z: origin.z }, dir: { x: d0.x, y: d0.y, z: d0.z } };
  }

  /** Lectura del VL53L0X: un rayo desde su montaje, 30° hacia abajo, con el ruido del sensor. */
  private tof() {
    const q = this.chassis.rotation(),
      p = this.chassis.translation();
    const qb = new THREE.Quaternion(q.x, q.y, q.z, q.w);
    const origin = new THREE.Vector3(TOF.mount.x, TOF.mount.y, TOF.mount.z).applyQuaternion(qb).add(new THREE.Vector3(p.x, p.y, p.z));
    const d = new THREE.Vector3(Math.cos(TOF.pitch), Math.sin(TOF.pitch), 0).applyQuaternion(qb).normalize();
    const hit = this.world.castRay(new RAPIER.Ray(origin, d), TOF.range, true, undefined, groups(RAY_GROUP, TERRAIN_GROUP));
    const distance = hit ? Math.max(0.003, hit.toi + this.noise() * (0.0015 + 0.015 * hit.toi)) : null;
    return { distance, origin: { x: origin.x, y: origin.y, z: origin.z }, dir: { x: d.x, y: d.y, z: d.z } };
  }

  /** Orientación que mide el MPU6050: la real con un pequeño giro aleatorio (≈ 0,3°). */
  private imu() {
    const q = this.chassis.rotation();
    const e = new THREE.Euler(this.noise() * IMU_NOISE, 0, this.noise() * IMU_NOISE);
    const r = new THREE.Quaternion().setFromEuler(e).multiply(new THREE.Quaternion(q.x, q.y, q.z, q.w));
    return { x: r.x, y: r.y, z: r.z, w: r.w };
  }

  /**
   * Microinterruptores de los pies: cerrados si el pie toca el terreno. Es un sensor que el robot
   * sí tiene (un final de carrera en la punta de cada tibia). Modelo ideal: sin rebote ni retardo.
   */
  footSwitches(): boolean[] {
    return this.legs.map((l, i) => {
      let touch = false;
      // Solo contactos que el solver está resolviendo (con presión), no los previstos a distancia.
      this.world.contactPairsWith(l.foot, (other) => {
        if (this.terrainColliders.has(other.handle)) this.world.contactPair(l.foot, other, (m) => (touch ||= m.numSolverContacts() > 0));
      });
      // En suelo blando el pie apoya en el material: el interruptor se cierra con la presión.
      return touch || this.soilForce[i] > 0.2;
    });
  }

  /** Estado completo para dibujar y para el controlador. */
  state(): SpiderState {
    const pose = (b: RAPIER.RigidBody): Pose => ({ p: b.translation(), q: b.rotation() });
    const q = this.chassis.rotation();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
    const tilt = Math.acos(clamp(up.y, -1, 1));
    const contacts = this.footSwitches();
    const p = this.chassis.translation();
    const down = this.world.castRay(new RAPIER.Ray(p, { x: 0, y: -1, z: 0 }), 1, true, undefined, groups(RAY_GROUP, TERRAIN_GROUP));
    const piece = down ? this.pieceOf.get(down.collider.handle) : undefined;
    const under = down && piece ? { name: piece.name, surface: piece.surface, clearance: down.toi } : null;
    return {
      t: this.t,
      under,
      body: pose(this.chassis),
      legs: this.legs.map((l) => ({ coxa: pose(l.coxa), femur: pose(l.femur), tibia: pose(l.tibia) })),
      servos: this.servos.map((leg) =>
        leg.map((s) => ({ angle: s.angle, command: s.command, torque: s.torque, saturated: Math.abs(s.torque) >= SERVO.torque * 0.98 })),
      ),
      eyes: [this.eye(-1), this.eye(1)],
      tof: this.tof(),
      imu: this.imu(),
      phase: this.phase,
      gait: { ...this.gait },
      adaptive: this.adapt ? { offset: [...this.adapt.offset], bodyShift: this.adapt.bodyShift, supportLost: this.adapt.supportLost() } : null,
      limbConflicts: this.limbConflicts,
      contacts,
      tilt,
      flipped: tilt > Math.PI / 2.5,
    };
  }

  /** Si alguna parte del robot toca un colisionador del terreno. */
  touches(c: RAPIER.Collider) {
    let touch = false;
    this.world.contactPairsWith(c, (other) => {
      if (!this.terrainColliders.has(other.handle)) this.world.contactPair(c, other, (m) => (touch ||= m.numContacts() > 0));
    });
    return touch;
  }

  dispose() {
    this.world.free();
  }
}

/** Punto a `len` de `p` en la dirección horizontal `d` con inclinación `pitch`. */
function forward3(p: V3, d: { x: number; z: number }, pitch: number, len: number): V3 {
  return { x: p.x + d.x * len * Math.cos(pitch), y: p.y + len * Math.sin(pitch), z: p.z + d.z * len * Math.cos(pitch) };
}

/** Ruido gaussiano con semilla (Box-Muller sobre un generador congruencial). */
function gauss(seed: number) {
  const u = rng(seed);
  return () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
}

/** Distancia mínima en planta entre los pies de dos patas vecinas del mismo lado (m). */
export const LIMB_CLEARANCE = 0.05;
const NEIGHBOURS: [number, number][] = [
  [0, 1],
  [1, 2],
  [3, 4],
  [4, 5],
];

/**
 * Evita que dos patas vecinas del mismo lado se crucen: si sus pies quedan a menos de
 * `LIMB_CLEARANCE` en planta, se aparta a lo largo de x el que está en el aire (o el de atrás si
 * los dos apoyan). Modifica `targets` y devuelve cuántos pares tuvo que separar.
 */
export function avoidLimbCollisions(targets: V3[], phase: number, gait: GaitParams) {
  let n = 0;
  for (const [a, b] of NEIGHBOURS) {
    const ta = targets[a],
      tb = targets[b];
    const d = Math.hypot(ta.x - tb.x, ta.z - tb.z);
    if (d >= LIMB_CLEARANCE) continue;
    n++;
    // a va delante de b (0 delante de 1, 1 delante de 2…): se mueve el que vuela.
    const moveA = !inStance(a, phase, gait) && inStance(b, phase, gait); // solo si a vuela y b apoya
    const push = LIMB_CLEARANCE - d;
    if (moveA) ta.x += push;
    else tb.x -= push;
  }
  return n;
}
