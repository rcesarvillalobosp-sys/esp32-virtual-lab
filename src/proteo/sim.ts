/**
 * Mundo físico de Proteo con Rapier.
 *
 * - Un cuerpo rígido por eslabón de `model.ts`, con sus formas y masas.
 * - Juntas de revolución de Rapier: solo sujetan los otros cinco grados de libertad y ponen los
 *   topes de recorrido. **No** se usa su motor (no tiene límite de par en la API JS).
 * - Cada actuador calcula su par con su driver (`actuators.ts`) y se aplica como un par igual y
 *   opuesto sobre los dos cuerpos de la junta. A los cuerpos hijos se les suma, en el eje de la
 *   junta, la inercia reflejada del rotor (armadura).
 * - Rozamiento viscoso en cada reductora.
 * - Banco de pruebas («colgado»): el torso fijo en el aire, como un robot real en su grúa.
 *
 * Paso fijo de 1/480 s. Todo lo que se dibuja y se mide sale de aquí.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { driverStep, newActuator, type ActuatorCommand, type ActuatorState } from './actuators';
import { Battery, BASE_POWER, electric, type BatteryState, type MotorElectric } from './power';
import { CAMERAS, camRays, DEPTH, type DepthFrame } from './perception';
import { FLAT, SURFACES, type SurfaceId, type TerrainPiece } from './terrain';
import {
  ACTUATORS,
  DIM,
  axisVec,
  centerOfMass,
  clampJoint,
  forwardKinematics,
  JOINTS,
  LINKS,
  lowestPoint,
  ORDER,
  rimGain,
  type ContactRole,
  type JointAngles,
  type JointSpec,
  type Limb,
  type LinkSpec,
  type Pose,
  type V3,
} from './model';

let ready: Promise<void> | null = null;

/**
 * Tope mecánico de las juntas de más de media vuelta: un tope de goma (muelle y amortiguador) que
 * empuja de vuelta cuando la junta pasa de su recorrido. Las demás usan los topes de Rapier.
 */
const STOP = { k: 500, c: 3 };
function endStop(j: JointSpec, q: number, omega: number) {
  if (!j.limits || (j.limits[0] > -Math.PI + 0.05 && j.limits[1] < Math.PI - 0.05)) return 0;
  if (q > j.limits[1]) return -STOP.k * (q - j.limits[1]) - (omega > 0 ? STOP.c * omega : 0);
  if (q < j.limits[0]) return -STOP.k * (q - j.limits[0]) - (omega < 0 ? STOP.c * omega : 0);
  return 0;
}
export const initPhysics = () => (ready ??= RAPIER.init());

export const DT = 1 / 480;
export const GRAVITY = 9.81;

/** Rozamiento viscoso de cada reductora (N·m·s/rad). */
const GEAR_DAMPING: Record<string, number> = { G: 0.05, M: 0.04, P: 0.03, S: 0.02, R: 0.005 };

/** Ganancias por defecto del lazo de posición de cada clase (kp N·m/rad, kd N·m·s/rad). */
export const GAINS: Record<string, { kp: number; kd: number }> = {
  G: { kp: 150, kd: 3 },
  M: { kp: 90, kd: 2 },
  P: { kp: 50, kd: 1.2 },
  S: { kp: 8, kd: 0.25 },
  R: { kp: 0, kd: rimGain(200) },
};

/** Rozamiento de cada material del robot con el suelo (regla «mínimo»: si el suelo agarra menos, manda el suelo). */
const FRICTION: Record<ContactRole, number> = { zapata: 0.9, rueda: 0.85, cuerpo: 0.5 };

const TERRAIN = 0x0001;
const groups = (member: number, filter: number) => (member << 16) | filter;
/**
 * Autocolisiones (Fase 9): cada extremidad choca con el suelo, con las otras extremidades y con el
 * torso. Dentro de una extremidad no (sus eslabones se tocan en las juntas), ni los soportes que
 * cuelgan del torso con el torso.
 */
const LIMB_BIT: Record<Limb, number> = { torso: 0x2, 'pierna-izq': 0x4, 'pierna-der': 0x8, 'brazo-izq': 0x10, 'brazo-der': 0x20 };
const ALL = 0x3e;
const ROOTS = new Set(['cadera-guinada-izq', 'cadera-guinada-der', 'cadera-alabeo-izq', 'cadera-alabeo-der', 'hombro-izq', 'hombro-der']);
const linkGroups = (l: LinkSpec) => {
  const me = LIMB_BIT[l.limb];
  return groups(me, RAY | TERRAIN | (ALL & ~me & ~(ROOTS.has(l.id) ? LIMB_BIT.torso : 0)));
};
/** Rayos de las cámaras de profundidad (Fase 10): los para el terreno y el propio robot. */
const RAY = 0x40;
/** El suelo choca con todo el robot. */
const ROBOT_FILTER = ALL | RAY;

interface JointRt {
  spec: JointSpec;
  parent: RAPIER.RigidBody;
  child: RAPIER.RigidBody;
  joint: RAPIER.RevoluteImpulseJoint;
  axis: THREE.Vector3;
  /** Ángulo verdadero acumulado (las juntas continuas cuentan vueltas). */
  angle: number;
  act: ActuatorState;
  el: MotorElectric;
}

export interface ProteoOptions {
  /** Ángulos iniciales (los que falten, 0). */
  q?: JointAngles;
  /** Orientación inicial del torso. */
  attitude?: { x: number; y: number; z: number; w: number };
  /** Banco: el torso queda fijo a esta altura (m). Sin banco, el robot se apoya en el suelo. */
  rig?: number;
  /** Posición en planta. */
  x?: number;
  z?: number;
  /** Guiñada inicial (rad, alrededor de y). */
  yaw?: number;
  solverIterations?: number;
  /** Terreno (por defecto, hormigón plano). */
  terrain?: TerrainPiece[];
  /** Carga inicial de la batería (0–1). */
  soc?: number;
  /**
   * Soporte de arranque: una grúa sujeta el torso en su sitio hasta este instante (s) y luego lo
   * suelta, como un robot real que arranca en su soporte (calibra la IMU quieto) y se suelta.
   */
  holdUntil?: number;
  /** Altura del suelo bajo el punto más bajo del robot al empezar (m; por defecto 0). */
  ground?: number;
  /** Semilla del ruido de los sensores (mismo valor, mismas lecturas). */
  seed?: number;
  /** Cámaras de profundidad (Fase 10): capturan a 10 Hz. Apagadas por defecto (cuestan rayos). */
  cameras?: boolean;
}

/** Ruido de los sensores (desviaciones típicas por muestra y sesgos máximos). Clase MEMS de consumo. */
/** Eslabones de las ruedas: cada una lleva célula de carga. */
const WHEEL_LINKS = ['rueda-mano-izq', 'rueda-mano-der', 'rueda-pie-izq', 'rueda-pie-der'];

export const SENSOR_NOISE = {
  gyro: 0.003, // rad/s
  gyroBias: 0.01, // rad/s (≈ 0,6 °/s sin calibrar)
  accel: 0.03, // m/s²
  accelBias: 0.05, // m/s²
  load: 1, // N, células de carga de las zapatas y de las ruedas
};

/** Generador pseudoaleatorio con semilla (mulberry32) y ruido gaussiano (Box–Muller). */
export function rng(seed: number) {
  let a = seed >>> 0;
  const uni = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(uni() || 1e-12)) * Math.cos(2 * Math.PI * uni());
  return { uni, gauss };
}

/** Lectura de la IMU del torso, en el marco del torso: giróscopo (rad/s) y fuerza específica (m/s², en reposo +g hacia arriba). */
export interface ImuReading {
  gyro: V3;
  accel: V3;
}

export interface ContactReading {
  link: string;
  role: ContactRole;
  /** Fuerza normal (N) de los contactos que el solver está resolviendo. */
  force: number;
}

/** Deslizamiento verdadero de una rueda (solo verdad del simulador). */
export interface WheelTruth {
  id: string;
  /** Velocidad del buje hacia delante (m/s) y de la llanta (−ω·r, m/s). */
  hub: number;
  rim: number;
  /** Velocidad de deslizamiento del punto de contacto (m/s) y suelo que pisa. */
  slip: number;
  surface: SurfaceId | null;
}

export interface ProteoState {
  t: number;
  links: Map<string, Pose>;
  joints: { id: string; q: number; dq: number; tau: number; saturated: boolean; current: number; power: number; temp: number; command: ActuatorCommand }[];
  battery: BatteryState;
  /** Potencia total de los motores y de la electrónica (W). */
  motorPower: number;
  basePower: number;
  contacts: ContactReading[];
  /** Sensores con ruido: IMU del torso y células de carga de cada zapata (N). Es lo que lee el robot. */
  imu: ImuReading;
  loads: Record<string, number>;
  /** Verdad del simulador (para pruebas y para el panel rotulado como tal). */
  truth: { base: Pose; com: V3; comVel: V3; mass: number; wheels: WheelTruth[] };
  /** Centro de masa según el modelo y los encoders (lo que el robot puede calcular). */
  comModel: V3;
}

export class ProteoSim {
  readonly world: RAPIER.World;
  readonly bodies = new Map<string, RAPIER.RigidBody>();
  readonly joints: JointRt[] = [];
  readonly jointById = new Map<string, JointRt>();
  private colliderLink = new Map<number, { link: string; role: ContactRole }>();
  private robotColliders: RAPIER.Collider[] = [];
  private ground = new Map<number, SurfaceId>();
  readonly battery: Battery;
  readonly terrain: TerrainPiece[];
  private motorPower = 0;
  private holdJoint: RAPIER.ImpulseJoint | null = null;
  private holdUntil = 0;
  private noise: ReturnType<typeof rng>;
  /** Ruido de las células de carga: flujo aparte para que leerlas no cambie el de la IMU. */
  private loadNoise: ReturnType<typeof rng>;
  /** Ruido de las células de carga de las ruedas (otro flujo: no cambia el de las zapatas). */
  private wheelLoadNoise: ReturnType<typeof rng>;
  private gyroBias: V3;
  private accelBias: V3;
  private prevVel: V3 | null = null;
  private imuNow: ImuReading = { gyro: { x: 0, y: 0, z: 0 }, accel: { x: 0, y: GRAVITY, z: 0 } };
  t = 0;
  /** Cámaras de profundidad: capturas en vuelo (por latencia) y la entregada. */
  private cams: { rays: THREE.Vector3[][]; noise: ReturnType<typeof rng>; next: number; queue: DepthFrame[]; ready: DepthFrame | null } | null = null;
  /** Qué tocó cada punto de cada captura (solo para el banco de pruebas). */
  private camTruth = new WeakMap<DepthFrame, ('robot' | 'terreno')[]>();

  /** Apaga las cámaras (dejan de gastar rayos). */
  camerasOff() {
    this.cams = null;
  }
  /** Última captura de las cámaras de profundidad que ya ha llegado al procesador (o null). */
  get depth(): DepthFrame | null {
    return this.cams?.ready ?? null;
  }
  /** Verdad del simulador de una captura: qué tocó cada punto. */
  depthTruth(f: DepthFrame) {
    return this.camTruth.get(f) ?? [];
  }

  /** Lanza los rayos de las seis cámaras desde la pose verdadera del torso (es donde están montadas). */
  private capture(): DepthFrame {
    const c = this.cams!;
    const torso = this.bodies.get('torso')!;
    const tp = torso.translation(),
      tr = torso.rotation();
    const q = new THREE.Quaternion(tr.x, tr.y, tr.z, tr.w),
      qi = q.clone().invert();
    const o = new THREE.Vector3(tp.x, tp.y, tp.z);
    const points: DepthFrame['points'] = [];
    const truth: ('robot' | 'terreno')[] = [];
    const cosG = Math.cos(DEPTH.grazing);
    CAMERAS.forEach((cam, ci) => {
      // Color: el del material, con la exposición automática de esta captura, la luz desde arriba
      // (lo horizontal sale más claro que lo vertical) y ruido en cada canal.
      const gain = 1 + DEPTH.exposure * (2 * c.noise.uni() - 1);
      const shade = (hex: number, ny: number) => {
        const k = gain * (DEPTH.ambient + (1 - DEPTH.ambient) * Math.max(0, ny));
        return [16, 8, 0].reduce((acc, sh) => acc | (Math.round(255 * Math.min(1, Math.max(0, (((hex >> sh) & 255) / 255) * k + DEPTH.colorNoise * c.noise.gauss()))) << sh), 0);
      };
      const from = new THREE.Vector3(cam.at.x, cam.at.y, cam.at.z).applyQuaternion(q).add(o);
      for (const dir of c.rays[ci]) {
        const d = dir.clone().applyQuaternion(q);
        const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(from, d), DEPTH.max, true, undefined, groups(RAY, TERRAIN | ALL));
        const drop = c.noise.uni() < DEPTH.dropout;
        const n = c.noise.gauss();
        if (!hit || drop || hit.toi < DEPTH.min) continue;
        if (Math.abs(hit.normal.x * d.x + hit.normal.y * d.y + hit.normal.z * d.z) < cosG) continue;
        const r = hit.toi + n * (DEPTH.sigma0 + DEPTH.sigmaRel * hit.toi);
        const surf = this.ground.get(hit.collider.handle);
        const p = d.clone().multiplyScalar(r).add(from).sub(o).applyQuaternion(qi);
        points.push({ cam: ci, p: { x: p.x, y: p.y, z: p.z }, rgb: shade(surf ? parseInt(SURFACES[surf].color.slice(1), 16) : 0x5b6470, hit.normal.y) });
        truth.push(surf ? 'terreno' : 'robot');
      }
    });
    const f = { t: this.t, points, rays: c.rays[0].length };
    this.camTruth.set(f, truth);
    return f;
  }

  /** Pares de eslabones del robot que se tocan ahora y cuánto se hunden (m): autocolisiones, para el banco de pruebas. */
  selfContacts(): { pair: string; depth: number; at: V3 }[] {
    const out = new Map<string, { pair: string; depth: number; at: V3 }>();
    for (const c of this.robotColliders)
      this.world.contactPairsWith(c, (o) => {
        const [a, b] = [this.colliderLink.get(c.handle), this.colliderLink.get(o.handle)];
        if (!a || !b) return;
        const pair = [a.link, b.link].sort().join('+');
        this.world.contactPair(c, o, (m) => {
          for (let i = 0; i < m.numSolverContacts(); i++) {
            const depth = Math.max(0, -m.solverContactDist(i));
            const at = m.solverContactPoint(i)!;
            if (depth >= (out.get(pair)?.depth ?? -1)) out.set(pair, { pair, depth, at: { x: at.x, y: at.y, z: at.z } });
          }
        });
      });
    return [...out.values()];
  }

  constructor(opts: ProteoOptions = {}) {
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = DT;
    this.world.numSolverIterations = opts.solverIterations ?? 8;
    const q0: JointAngles = {};
    for (const j of JOINTS) q0[j.id] = clampJoint(j, opts.q?.[j.id] ?? 0);
    const pitchAtt = opts.attitude ?? { x: 0, y: 0, z: 0, w: 1 };
    const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), opts.yaw ?? 0);
    const attQ = yawQ.multiply(new THREE.Quaternion(pitchAtt.x, pitchAtt.y, pitchAtt.z, pitchAtt.w));
    const att = { x: attQ.x, y: attQ.y, z: attQ.z, w: attQ.w };
    // Primera lectura de la IMU: la gravedad en la orientación de salida (antes del primer paso).
    const g0 = new THREE.Vector3(0, GRAVITY, 0).applyQuaternion(attQ.clone().invert());
    this.imuNow = { gyro: { x: 0, y: 0, z: 0 }, accel: { x: g0.x, y: g0.y, z: g0.z } };
    this.battery = new Battery(opts.soc ?? 0.9);
    this.noise = rng(opts.seed ?? 1);
    this.loadNoise = rng((opts.seed ?? 1) + 7919);
    this.wheelLoadNoise = rng((opts.seed ?? 1) + 104729);
    const b = (m: number) => ({ x: (2 * this.noise.uni() - 1) * m, y: (2 * this.noise.uni() - 1) * m, z: (2 * this.noise.uni() - 1) * m });
    this.gyroBias = b(SENSOR_NOISE.gyroBias);
    this.accelBias = b(SENSOR_NOISE.accelBias);
    this.terrain = opts.terrain ?? FLAT;
    if (opts.cameras) this.cams = { rays: CAMERAS.map((c) => camRays(c)), noise: rng((opts.seed ?? 1) + 15485863), next: 0, queue: [], ready: null };
    // Altura del torso: en el banco, la pedida; en el suelo, la que deja el punto más bajo a 1 mm.
    const y = opts.rig ?? (opts.ground ?? 0) + 0.001 - lowestPoint(q0, att);
    const poses = forwardKinematics({ p: { x: opts.x ?? 0, y, z: opts.z ?? 0 }, q: att }, q0);

    for (const piece of this.terrain) {
      const r = new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(0, 0, 1), piece.rotZ ?? 0)
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), piece.rotX ?? 0));
      const g = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(piece.half.x, piece.half.y, piece.half.z)
          .setTranslation(piece.pos.x, piece.pos.y, piece.pos.z)
          .setRotation({ x: r.x, y: r.y, z: r.z, w: r.w })
          .setFriction(SURFACES[piece.surface].mu)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setCollisionGroups(groups(TERRAIN, ROBOT_FILTER)),
      );
      this.ground.set(g.handle, piece.surface);
    }

    for (const l of LINKS) {
      const pose = poses.get(l.id)!;
      const desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pose.p.x, pose.p.y, pose.p.z)
        .setRotation(pose.q)
        .setCanSleep(false);
      // Armadura: la inercia reflejada del rotor de la junta que mueve este eslabón, en su eje.
      const j = JOINTS.find((jj) => jj.child === l.id);
      if (j) {
        const arm = ACTUATORS[j.actuator].armature;
        const a = axisVec(j.axis).multiplyScalar(arm);
        desc.setAdditionalMassProperties(0, { x: 0, y: 0, z: 0 }, { x: a.x, y: a.y, z: a.z }, { x: 0, y: 0, z: 0, w: 1 });
      }
      const body = this.world.createRigidBody(desc);
      this.bodies.set(l.id, body);
      for (const s of l.shapes) {
        const cd =
          s.kind === 'box'
            ? RAPIER.ColliderDesc.cuboid(s.half.x, s.half.y, s.half.z)
            : // El cilindro de Rapier va en y: se gira para que su eje quede en z.
              RAPIER.ColliderDesc.cylinder(s.halfWidth, s.radius).setRotation({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 });
        cd.setTranslation(s.at.x, s.at.y, s.at.z)
          .setMass(s.mass)
          .setFriction(FRICTION[s.role])
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setCollisionGroups(linkGroups(l));
        const c = this.world.createCollider(cd, body);
        this.colliderLink.set(c.handle, { link: l.id, role: s.role });
        this.robotColliders.push(c);
      }
    }

    if (opts.holdUntil != null && opts.rig == null) {
      const torso = this.bodies.get('torso')!;
      const tp = torso.translation();
      const crane = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(tp.x, tp.y, tp.z).setRotation(torso.rotation()));
      this.holdJoint = this.world.createImpulseJoint(RAPIER.JointData.fixed({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }), crane, torso, true);
      this.holdUntil = opts.holdUntil;
    }
    if (opts.rig != null) {
      // Banco: una grúa fija sujeta el torso con una unión rígida (el torso conserva su masa).
      const torso = this.bodies.get('torso')!;
      const tp = torso.translation();
      const crane = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(tp.x, tp.y, tp.z).setRotation(torso.rotation()));
      this.world.createImpulseJoint(RAPIER.JointData.fixed({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }), crane, torso, true);
    }

    for (const j of ORDER) {
      const parent = this.bodies.get(j.parent)!,
        child = this.bodies.get(j.child)!;
      const ax = axisVec(j.axis);
      const data = RAPIER.JointData.revolute(j.origin, { x: 0, y: 0, z: 0 }, { x: ax.x, y: ax.y, z: ax.z });
      const joint = this.world.createImpulseJoint(data, parent, child, true) as RAPIER.RevoluteImpulseJoint;
      // Los topes de Rapier miden el ángulo en (−π, π]: solo valen para recorridos dentro de ese
      // intervalo. Los de más de media vuelta (la zapata, ±200°) llevan un tope mecánico propio.
      if (j.limits && j.limits[0] > -Math.PI + 0.05 && j.limits[1] < Math.PI - 0.05) joint.setLimits(j.limits[0], j.limits[1]);
      joint.setContactsEnabled(false);
      const angle = q0[j.id];
      const rt: JointRt = {
        spec: j,
        parent,
        child,
        joint,
        axis: ax,
        angle,
        act: newActuator(j, angle),
        el: electric(j.actuator),
      };
      this.joints.push(rt);
      this.jointById.set(j.id, rt);
    }
  }

  /** Ordena una junta (en modo impedancia). La posición pedida se recorta a su recorrido. */
  command(id: string, c: Partial<ActuatorCommand>) {
    const rt = this.jointById.get(id);
    if (!rt) throw new Error(`junta desconocida: ${id}`);
    const next = { ...rt.act.command, ...c };
    next.q = clampJoint(rt.spec, next.q);
    rt.act.command = next;
  }

  /** Lleva todas las juntas (no las ruedas) a una postura con las ganancias por defecto; las ruedas, frenadas. */
  holdPose(q: JointAngles) {
    for (const rt of this.joints) {
      const g = GAINS[rt.spec.actuator];
      if (rt.spec.wheel) this.command(rt.spec.id, { q: 0, dq: 0, tau: 0, kp: 0, kd: g.kd });
      else this.command(rt.spec.id, { q: q[rt.spec.id] ?? 0, dq: 0, tau: 0, kp: g.kp, kd: g.kd });
    }
  }

  /** Ángulo verdadero de una junta (relativo hijo–padre en su eje), envuelto a (−π, π]. */
  private wrapped(rt: JointRt) {
    const qp = rt.parent.rotation(),
      qc = rt.child.rotation();
    const rel = new THREE.Quaternion(qp.x, qp.y, qp.z, qp.w).invert().multiply(new THREE.Quaternion(qc.x, qc.y, qc.z, qc.w));
    const comp = rt.spec.axis === 'x' ? rel.x : rt.spec.axis === 'y' ? rel.y : rel.z;
    const a = 2 * Math.atan2(comp, rel.w);
    return Math.atan2(Math.sin(a), Math.cos(a));
  }

  private omega(rt: JointRt) {
    const wp = rt.parent.angvel(),
      wc = rt.child.angvel();
    const qp = rt.parent.rotation();
    const ax = rt.axis.clone().applyQuaternion(new THREE.Quaternion(qp.x, qp.y, qp.z, qp.w));
    return (wc.x - wp.x) * ax.x + (wc.y - wp.y) * ax.y + (wc.z - wp.z) * ax.z;
  }

  /** Un paso: cada driver calcula su par, se aplica a los cuerpos y Rapier integra. */
  step() {
    for (const b of this.bodies.values()) b.resetTorques(false);
    const scale = this.battery.speedScale();
    let motors = 0;
    for (const rt of this.joints) {
      // Ángulo acumulado: suma la diferencia envuelta con el paso anterior (cuenta vueltas).
      const w = this.wrapped(rt);
      const prevW = Math.atan2(Math.sin(rt.angle), Math.cos(rt.angle));
      let dw = w - prevW;
      if (dw > Math.PI) dw -= 2 * Math.PI;
      if (dw < -Math.PI) dw += 2 * Math.PI;
      rt.angle += dw;
      const om = this.omega(rt);
      const a = ACTUATORS[rt.spec.actuator];
      // Si el sistema de gestión de la batería ha cortado, los drivers no tienen tensión: sin par.
      if (this.battery.s.cutoff) rt.act.command = { q: 0, dq: 0, tau: 0, kp: 0, kd: 0 };
      let tau = driverStep(rt.act, a, rt.angle, om, DT, rt.el, scale) - GEAR_DAMPING[rt.spec.actuator] * om;
      motors += rt.act.power;
      tau += endStop(rt.spec, rt.angle, om);
      const qp = rt.parent.rotation();
      const ax = rt.axis.clone().applyQuaternion(new THREE.Quaternion(qp.x, qp.y, qp.z, qp.w)).multiplyScalar(tau);
      rt.child.addTorque({ x: ax.x, y: ax.y, z: ax.z }, false);
      rt.parent.addTorque({ x: -ax.x, y: -ax.y, z: -ax.z }, false);
    }
    this.motorPower = motors;
    this.battery.step(motors + BASE_POWER, DT);
    this.world.step();
    this.t += DT;
    if (this.holdJoint && this.t >= this.holdUntil) {
      this.world.removeImpulseJoint(this.holdJoint, true);
      this.holdJoint = null;
    }
    this.sampleImu();
    const c = this.cams;
    if (c) {
      if (this.t >= c.next - 1e-9) {
        c.queue.push(this.capture());
        c.next += 1 / DEPTH.hz;
      }
      while (c.queue.length && c.queue[0].t + DEPTH.latency <= this.t + 1e-9) c.ready = c.queue.shift()!;
    }
  }

  /** Muestrea la IMU del torso (una vez por paso, 480 Hz): verdad + sesgo + ruido. */
  private sampleImu() {
    const torso = this.bodies.get('torso')!;
    const r = torso.rotation(),
      v = torso.linvel(),
      w = torso.angvel();
    const inv = new THREE.Quaternion(r.x, r.y, r.z, r.w).invert();
    const a = this.prevVel ? { x: (v.x - this.prevVel.x) / DT, y: (v.y - this.prevVel.y) / DT, z: (v.z - this.prevVel.z) / DT } : { x: 0, y: 0, z: 0 };
    this.prevVel = { x: v.x, y: v.y, z: v.z };
    const f = new THREE.Vector3(a.x, a.y + GRAVITY, a.z).applyQuaternion(inv);
    const g = new THREE.Vector3(w.x, w.y, w.z).applyQuaternion(inv);
    const n = this.noise.gauss;
    this.imuNow = {
      gyro: { x: g.x + this.gyroBias.x + SENSOR_NOISE.gyro * n(), y: g.y + this.gyroBias.y + SENSOR_NOISE.gyro * n(), z: g.z + this.gyroBias.z + SENSOR_NOISE.gyro * n() },
      accel: { x: f.x + this.accelBias.x + SENSOR_NOISE.accel * n(), y: f.y + this.accelBias.y + SENSOR_NOISE.accel * n(), z: f.z + this.accelBias.z + SENSOR_NOISE.accel * n() },
    };
  }

  /** Empujón: impulso (N·s) en el centro de masa de un eslabón. Es una perturbación externa (ensayos), no un actuador. */
  push(link: string, impulse: V3) {
    this.bodies.get(link)!.applyImpulse(impulse, true);
  }

  /** Fuerza externa sostenida (N) en el centro de masa de un eslabón (viento, un empujón largo); null la quita. */
  setExternalForce(link: string, f: V3 | null) {
    const b = this.bodies.get(link)!;
    b.resetForces(true);
    if (f) b.addForce(f, true);
  }

  run(seconds: number) {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) this.step();
  }

  /** Ángulos medidos por los encoders. */
  encoderAngles(): JointAngles {
    const q: JointAngles = {};
    for (const rt of this.joints) q[rt.spec.id] = rt.act.q;
    return q;
  }

  /** Ángulo verdadero de una junta (para pruebas). */
  trueAngle(id: string) {
    return this.jointById.get(id)!.angle;
  }

  /** Fuerza normal de cada collider del robot que toca el suelo. */
  contacts(): ContactReading[] {
    const out = new Map<string, ContactReading>();
    for (const c of this.robotColliders) {
      let f = 0;
      this.world.contactPairsWith(c, (other) => {
        if (!this.ground.has(other.handle)) return;
        this.world.contactPair(c, other, (m) => {
          // Rapier resuelve el paso en `numSolverIterations` subpasos y guarda el impulso del último:
          // la fuerza es impulso × subpasos / paso (comprobado: en reposo suma el peso del robot).
          for (let i = 0; i < m.numContacts(); i++) f += (m.contactImpulse(i) * this.world.numSolverIterations) / DT;
        });
      });
      if (f > 0) {
        const info = this.colliderLink.get(c.handle)!;
        const prev = out.get(info.link);
        if (prev) prev.force += f;
        else out.set(info.link, { link: info.link, role: info.role, force: f });
      }
    }
    return [...out.values()];
  }

  /** El soporte de arranque aún sujeta el torso. */
  get held() {
    return this.holdJoint != null;
  }

  /** Última lectura de la IMU (se muestrea en cada paso). */
  get imu(): ImuReading {
    return this.imuNow;
  }

  /** Solo los sensores (más barato que `state()`): tiempo, encoders, IMU y células de carga. */
  sensors(): Pick<ProteoState, 't' | 'joints' | 'imu' | 'loads'> {
    const loads: Record<string, number> = {};
    for (const c of this.robotColliders) {
      const info = this.colliderLink.get(c.handle)!;
      if (info.role !== 'zapata' && info.role !== 'rueda') continue;
      let f = 0;
      this.world.contactPairsWith(c, (other) => {
        if (!this.ground.has(other.handle)) return;
        this.world.contactPair(c, other, (m) => {
          for (let i = 0; i < m.numContacts(); i++) f += (m.contactImpulse(i) * this.world.numSolverIterations) / DT;
        });
      });
      loads[info.link] = (loads[info.link] ?? 0) + f;
    }
    for (const l of Object.keys(loads)) loads[l] = Math.max(0, loads[l] + SENSOR_NOISE.load * (l.startsWith('rueda') ? this.wheelLoadNoise : this.loadNoise).gauss());
    return { t: this.t, joints: this.jointReadings(), imu: this.imuNow, loads };
  }

  private jointReadings(): ProteoState['joints'] {
    return this.joints.map((rt) => ({
      id: rt.spec.id,
      q: rt.act.q,
      dq: rt.act.dq,
      tau: rt.act.tau,
      saturated: rt.act.saturated,
      current: rt.act.current,
      power: rt.act.power,
      temp: rt.act.temp,
      command: rt.act.command,
    }));
  }

  state(): ProteoState {
    const links = new Map<string, Pose>();
    let m = 0;
    const com = { x: 0, y: 0, z: 0 },
      vel = { x: 0, y: 0, z: 0 };
    for (const [id, b] of this.bodies) {
      const p = b.translation(),
        q = b.rotation();
      links.set(id, { p: { x: p.x, y: p.y, z: p.z }, q: { x: q.x, y: q.y, z: q.z, w: q.w } });
      // La masa de cada cuerpo sale de sus colliders (la armadura no añade masa).
      const mb = b.mass(),
        c = b.worldCom(),
        lv = b.linvel();
      m += mb;
      com.x += mb * c.x;
      com.y += mb * c.y;
      com.z += mb * c.z;
      vel.x += mb * lv.x;
      vel.y += mb * lv.y;
      vel.z += mb * lv.z;
    }
    if (m > 0) for (const k of ['x', 'y', 'z'] as const) (com[k] /= m), (vel[k] /= m);
    const base = links.get('torso')!;
    const contacts = this.contacts();
    // Células de carga de las zapatas: fuerza normal con ruido (nunca negativa).
    const loads: Record<string, number> = {};
    for (const l of ['zapata-izq', 'zapata-der']) loads[l] = Math.max(0, (contacts.find((c) => c.link === l)?.force ?? 0) + SENSOR_NOISE.load * this.loadNoise.gauss());
    // Células de carga de las ruedas (en la horquilla de cada una), con su propio ruido.
    for (const l of WHEEL_LINKS) loads[l] = Math.max(0, (contacts.find((c) => c.link === l)?.force ?? 0) + SENSOR_NOISE.load * this.wheelLoadNoise.gauss());
    return {
      t: this.t,
      links,
      joints: this.jointReadings(),
      battery: { ...this.battery.s },
      motorPower: this.motorPower,
      basePower: BASE_POWER,
      contacts,
      imu: this.imuNow,
      loads,
      truth: { base, com, comVel: vel, mass: m, wheels: this.wheelTruth() },
      comModel: centerOfMass(forwardKinematics(base, this.encoderAngles())),
    };
  }

  /** Deslizamiento verdadero de cada rueda: velocidad del buje y del punto de contacto. */
  wheelTruth(): WheelTruth[] {
    return this.joints
      .filter((rt) => rt.spec.wheel)
      .map((rt) => {
        const w = rt.child;
        const qp = rt.parent.rotation();
        const axle = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(qp.x, qp.y, qp.z, qp.w));
        const fwd = new THREE.Vector3(0, 1, 0).cross(axle).normalize();
        const lv = w.linvel(),
          av = w.angvel();
        const hub = lv.x * fwd.x + lv.y * fwd.y + lv.z * fwd.z;
        const spin = av.x * axle.x + av.y * axle.y + av.z * axle.z;
        // Rodando sin deslizar, la llanta va a −ω·r (girar en +z empuja el suelo hacia +x).
        const rim = -spin * DIM.wheelRadius;
        let surface: SurfaceId | null = null;
        for (const c of this.robotColliders) {
          if (this.colliderLink.get(c.handle)?.link !== rt.spec.child) continue;
          this.world.contactPairsWith(c, (other) => {
            const sf = this.ground.get(other.handle);
            if (sf) this.world.contactPair(c, other, (m) => m.numSolverContacts() > 0 && (surface = sf));
          });
        }
        return { id: rt.spec.id, hub, rim, slip: rim - hub, surface };
      });
  }

  dispose() {
    this.world.free();
  }
}
