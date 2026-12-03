/**
 * Percepción 360° (Fase 10). Diez cámaras de profundidad (RGB-D de tiempo de vuelo): una en cada
 * cara del torso, como las caras de un cubo (entre todas ven la esfera entera en cualquier postura),
 * y cuatro en las esquinas traseras del pecho para lo que tapan los brazos. Sin cabeza, el robot cambia de orientación según el modo (de
 * pie, dos ruedas, cuatro ruedas), y un sensor que solo mira «al frente» quedaría mirando al suelo o
 * al cielo.
 *
 * El simulador (`sim.ts`) lanza los rayos con Rapier, con oclusión real (el terreno y el propio
 * robot tapan), ruido de distancia, pérdidas en incidencia rasante, alcance mínimo y máximo, 10 Hz y
 * 50 ms de latencia. Aquí está lo que corre a bordo: quitar los puntos del propio cuerpo (con los
 * encoders y el modelo), nivelarlos con la IMU y vigilar el pasillo por el que va a pasar.
 */
import * as THREE from 'three';
import { DIM, forwardKinematics, LINKS, toWorld, type JointAngles, type V3 } from './model';
import { CORNERS } from './poses';
import { Odometry, WorldMap } from './worldmap';
import { decelFor, GroundMap, type Material } from './ground';
import { match, type MatchResult } from './slam';

const deg = (d: number) => (d * Math.PI) / 180;

/** Ficha de las cámaras (clase ToF de gran angular; valores de la clase, no de un modelo comercial). */
export const DEPTH = {
  hz: 10,
  /** De la captura a tener la nube en el procesador (s). */
  latency: 0.05,
  /** Rayos por lado en la simulación (una cámara real da 320 × 240; aquí se submuestrea). */
  res: 24,
  /** Campo de visión de cada lado (100°: las caras del cubo piden 90°, se solapan 5° por borde). */
  fov: deg(100),
  min: 0.1,
  max: 5,
  /** Ruido de distancia: σ = sigma0 + sigmaRel·d. */
  sigma0: 0.003,
  sigmaRel: 0.005,
  /** Más allá de este ángulo de incidencia no vuelve luz suficiente. */
  grazing: deg(80),
  /** Píxeles perdidos al azar. */
  dropout: 0.02,
  /** Color (Fase 12): exposición automática de cada cámara en cada captura (±), luz desde arriba y ruido por canal (0–1). */
  exposure: 0.2,
  ambient: 0.6,
  colorNoise: 0.025,
};

export interface DepthCam {
  id: string;
  label: string;
  /** Montaje en el marco del torso, eje óptico y «arriba» de la imagen. */
  at: V3;
  look: V3;
  up: V3;
}
const v = (x: number, y: number, z: number): V3 => ({ x, y, z });
/** Las seis caras del torso y cuatro esquinas. Las de los lados quedan por debajo de los hombros; la de atrás, junto a la aleta. */
export const CAMERAS: DepthCam[] = [
  { id: 'tapa', label: 'Tapa (arriba)', at: v(0, DIM.torso.y + 0.007, 0), look: v(0, 1, 0), up: v(1, 0, 0) },
  { id: 'pecho', label: 'Pecho', at: v(DIM.torso.x + 0.002, 0.06, 0), look: v(1, 0, 0), up: v(0, 1, 0) },
  { id: 'espalda', label: 'Espalda', at: v(-DIM.torso.x - 0.002, 0.06, 0.035), look: v(-1, 0, 0), up: v(0, 1, 0) },
  { id: 'izq', label: 'Lado izquierdo', at: v(0.04, 0.03, -DIM.torso.z - 0.002), look: v(0, 0, -1), up: v(0, 1, 0) },
  { id: 'der', label: 'Lado derecho', at: v(0.04, 0.03, DIM.torso.z + 0.002), look: v(0, 0, 1), up: v(0, 1, 0) },
  { id: 'bajo', label: 'Bajo la cintura', at: v(0, -DIM.torso.y - 0.002, 0), look: v(0, -1, 0), up: v(1, 0, 0) },
  // Esquinas traseras del pecho, en diagonal: tapan los huecos que dejan los brazos a las laterales
  // (de pie, detrás a los lados; en cuatro ruedas, en diagonal delante y detrás).
  ...[1, -1].flatMap((sy) =>
    [-1, 1].map((sz) => ({
      id: `esquina-${sy > 0 ? 'alta' : 'baja'}-${sz < 0 ? 'izq' : 'der'}`,
      label: `Esquina ${sy > 0 ? 'alta' : 'baja'} ${sz < 0 ? 'izquierda' : 'derecha'}`,
      // La alta, en el borde del parachoques (que sobresale 1 cm por cada lado).
      at: sy > 0 ? v(-0.092, DIM.torso.y + 0.006, sz * 0.132) : v(-DIM.torso.x - 0.002, -0.002, sz * (DIM.torso.z + 0.002)),
      look: v(sy > 0 ? -0.5 : -1, sy, sz),
      up: v(0, 1, 0),
    })),
  ),
];

/** Direcciones de los rayos de una cámara, en el marco del torso (cámara estenopeica). */
export function camRays(c: DepthCam, n = DEPTH.res): THREE.Vector3[] {
  const look = new THREE.Vector3(c.look.x, c.look.y, c.look.z).normalize();
  const up = new THREE.Vector3(c.up.x, c.up.y, c.up.z).addScaledVector(look, -look.dot(new THREE.Vector3(c.up.x, c.up.y, c.up.z))).normalize();
  const right = look.clone().cross(up);
  const k = Math.tan(DEPTH.fov / 2);
  const g = (i: number) => k * ((2 * (i + 0.5)) / n - 1);
  return Array.from({ length: n * n }, (_, i) => look.clone().addScaledVector(right, g(i % n)).addScaledVector(up, g(Math.floor(i / n))).normalize());
}

export interface DepthPoint {
  cam: number;
  /** Punto medido, en el marco del torso (m). */
  p: V3;
  /** Color que ve la cámara en ese píxel (0xRRGGBB). */
  rgb: number;
}
/** Una captura de las seis cámaras (solo píxeles con medida). */
export interface DepthFrame {
  t: number;
  points: DepthPoint[];
  /** Rayos lanzados por cámara. */
  rays: number;
}

/* ───────────── A bordo ───────────── */

/** Esquinas de una forma en el marco de su eslabón (de la rueda, las de su caja envolvente). */
export function corners(s: (typeof LINKS)[number]['shapes'][number]): V3[] {
  const h = s.kind === 'box' ? s.half : v(s.radius, s.radius, s.halfWidth);
  return [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].map((c) => v(s.at.x + a * h.x, s.at.y + b * h.y, s.at.z + c * h.z))));
}

/** Cajas del propio cuerpo (menos el torso) en el marco del torso, con las juntas medidas. */
function bodyBoxes(enc: JointAngles) {
  const P = forwardKinematics({ p: v(0, 0, 0), q: { x: 0, y: 0, z: 0, w: 1 } }, enc);
  return LINKS.filter((l) => l.id !== 'torso').flatMap((l) =>
    l.shapes.map((s) => {
      const pose = P.get(l.id)!;
      // Las ruedas, 2 cm más: la nube llega con 50 ms de retraso y, mientras la mano gira para dirigir,
      // el borde de una rueda de 17 cm se sale de su caja y el mapa la tomaba por un obstáculo delante.
      const half = s.kind === 'box' ? s.half : v(s.radius + 0.02, s.radius + 0.02, s.halfWidth + 0.02);
      return { c: toWorld(pose, s.at), q: new THREE.Quaternion(pose.q.x, pose.q.y, pose.q.z, pose.q.w).invert(), half };
    }),
  );
}

/** Qué puntos son del propio cuerpo: caen dentro de un eslabón (inflado 2 cm) según los encoders. */
export function selfMask(points: DepthPoint[], enc: JointAngles, pad = 0.02): boolean[] {
  const boxes = bodyBoxes(enc);
  const r = new THREE.Vector3();
  return points.map(({ p }) =>
    boxes.some(({ c, q, half }) => {
      r.set(p.x - c.x, p.y - c.y, p.z - c.z).applyQuaternion(q);
      return Math.abs(r.x) <= half.x + pad && Math.abs(r.y) <= half.y + pad && Math.abs(r.z) <= half.z + pad;
    }),
  );
}

/** Orientación del torso sin el rumbo: el marco nivelado tiene y vertical y x hacia donde mira el robot. */
export function level(att: THREE.Quaternion): THREE.Quaternion {
  const f = new THREE.Vector3(0, 1, 0).applyQuaternion(att); // en cuatro ruedas, la tapa mira hacia delante
  const fx = new THREE.Vector3(1, 0, 0).applyQuaternion(att);
  // El rumbo sale del eje del cuerpo más horizontal de los dos (x de pie, y en cuatro ruedas).
  const h = Math.abs(fx.y) < Math.abs(f.y) ? fx : f;
  const yaw = Math.atan2(-h.z, h.x);
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw).multiply(att);
}

export interface GuardInfo {
  /** Espacio libre delante y detrás (m, desde el borde de las ruedas), o null si no se sabe. */
  ahead: number | null;
  behind: number | null;
  /** Por qué se acaba el espacio libre en cada sentido. */
  whyAhead: string;
  whyBehind: string;
  /** Edad de la última nube (s), puntos útiles y fracción tapada por el propio cuerpo. */
  age: number;
  points: number;
  self: number;
  /** Fase 12: material bajo el robot, agarre supuesto en el pasillo y deceleración con la que frena. */
  under: Material | null;
  mu: number | null;
  decel: number;
  /** Aceleración que agarra el suelo (m/s², con reserva): la ruedas no deben pasar de ella. */
  grip: number;
}

type Slice = { ground: number; high: number; low: number };

/**
 * Vigila el pasillo por el que va a pasar en cuatro ruedas: franjas de 5 cm a lo largo del rumbo,
 * del ancho del robot más un margen. Una franja no es segura si tiene algo más alto que lo que suben
 * las ruedas (3 cm), un hueco (el suelo baja más de 4 cm) o, cerca, no se ha visto suelo en ella. La
 * velocidad se limita para poder parar antes, contando la latencia.
 *
 * Con memoria (Fase 11, por defecto) mira el pasillo en el mapa que se va acumulando con la
 * odometría: recuerda el suelo que ya no ve (bajo sus piernas, detrás). Sin memoria, solo en la
 * última nube (como en la Fase 10).
 */
export class Guard {
  readonly p = { slice: 0.05, reach: 1.5, mustSee: 0.5, rise: 0.03, drop: 0.04, range: 0.01, side: 0.04, margin: 0.06, decel: 1.2, stale: 0.4 };
  info: GuardInfo = { ahead: null, behind: null, whyAhead: 'sin datos', whyBehind: 'sin datos', age: Infinity, points: 0, self: 0, under: null, mu: null, decel: 1.2, grip: Infinity };
  /** Puntos nivelados del último análisis (para dibujarlos), con su marca de propio cuerpo. */
  cloud: { p: V3; self: boolean; rgb: number }[] = [];
  /** Franjas del último análisis, delante y detrás. */
  lanes: Record<'ahead' | 'behind', Slice[]> = { ahead: [], behind: [] };
  readonly odo = new Odometry();
  readonly map: WorldMap | null;
  /** Fase 12: materiales del suelo (necesita la memoria). */
  readonly ground: GroundMap | null;
  /** Huella del robot en su marco nivelado (m) y altura del suelo bajo las ruedas. */
  private fp = { front: 0.2, back: -0.2, half: 0.25, g0: -0.3 };
  /** Huella del robot (para la navegación). */
  get footprint() {
    return this.fp;
  }
  /** Fase 13: corregir la odometría encajando cada nube con el mapa, el último encaje y cuántas correcciones. */
  slam = true;
  /** Fase 14: con false no limita la velocidad (la IA decidió cruzar algo que el freno vería como obstáculo); el mapa y la odometría siguen. */
  brake = true;
  match: MatchResult | null = null;
  corrections = 0;
  private frameT = -Infinity;
  private seen = { ahead: 0, behind: 0 };
  private memo = { key: '', a: 0 };

  constructor(memory = true, terrain = memory) {
    this.map = memory ? new WorldMap() : null;
    this.ground = memory && terrain ? new GroundMap() : null;
  }

  /** Odometría: en cada paso de control, con la velocidad de las ruedas y la orientación estimada. */
  track(t: number, v: number, att: THREE.Quaternion) {
    this.odo.step(t, v, att);
  }

  /** Analiza una nube nueva con las juntas medidas (y la orientación estimada cuando se capturó). */
  update(f: DepthFrame, enc: JointAngles, att: THREE.Quaternion) {
    if (f.t === this.frameT) return;
    this.frameT = f.t;
    const pose = this.odo.at(f.t);
    const L = level(Math.abs(pose.t - f.t) < 0.05 ? pose.att : att);
    const mask = selfMask(f.points, enc);
    const P = forwardKinematics({ p: v(0, 0, 0), q: { x: L.x, y: L.y, z: L.z, w: L.w } }, enc);
    const g0 = CORNERS.reduce((a, c) => a + P.get(c)!.p.y, 0) / 4 - DIM.wheelRadius;
    // Huella: todo el cuerpo (en cuatro ruedas la tapa del torso va por delante de las ruedas).
    const pts = LINKS.flatMap((l) => l.shapes.flatMap((sh) => corners(sh).map((c) => toWorld(P.get(l.id)!, c))));
    this.fp = { front: Math.max(...pts.map((p) => p.x)), back: Math.min(...pts.map((p) => p.x)), half: Math.max(...pts.map((p) => Math.abs(p.z))) + this.p.side, g0 };
    this.cloud = f.points.map((pt, i) => {
      const w = new THREE.Vector3(pt.p.x, pt.p.y, pt.p.z).applyQuaternion(L);
      return { p: v(w.x, w.y, w.z), self: mask[i], rgb: pt.rgb };
    });
    // Fase 13: antes de añadir la nube, se encaja con el mapa y se corrige la odometría.
    let at = pose;
    if (this.map && this.slam) {
      const tall = this.cloud.filter((c) => !c.self && c.p.y - g0 > this.p.rise + 0.02 && c.p.y - g0 < 0.6).map((c): [number, number] => [c.p.x, c.p.z]);
      this.match = match(this.map, tall, pose);
      if (this.match.used) {
        this.odo.correct(this.match.dx, this.match.dz, this.match.dyaw);
        this.corrections++;
        at = { ...pose, ...(this.odo.at(f.t) === pose ? {} : { x: pose.x + this.match.dx, z: pose.z + this.match.dz, yaw: pose.yaw + this.match.dyaw }) };
      }
    }
    this.map?.integrate(
      this.cloud.filter((c) => !c.self).map((c) => c.p),
      g0,
      at,
      { rise: this.p.rise, drop: this.p.drop, top: 0.6, range: this.p.range },
    );
    this.ground?.integrate(this.cloud.filter((c) => !c.self), g0, at, this.p.rise / 2);
    if (!this.map) for (const dir of [1, -1] as const) this.lanes[dir > 0 ? 'ahead' : 'behind'] = this.frameLanes(dir);
    this.info = { ...this.info, age: 0, points: f.points.length, self: mask.filter(Boolean).length / Math.max(1, f.points.length) };
    this.judge();
  }

  /** Franjas con los puntos de la última nube (sin memoria). */
  private frameLanes(dir: 1 | -1): Slice[] {
    const { front, back, half, g0 } = this.fp;
    const slices = Array.from({ length: Math.ceil(this.p.reach / this.p.slice) }, () => ({ ground: 0, high: 0, low: 0 }));
    for (const c of this.cloud) {
      if (c.self || Math.abs(c.p.z) > half) continue;
      const d = (c.p.x - (dir > 0 ? front : back)) * dir;
      if (d < 0 || d >= this.p.reach) continue;
      const s = slices[Math.floor(d / this.p.slice)];
      const h = c.p.y - g0;
      if (h > this.p.rise && h < 0.6) s.high++;
      else if (h < -this.p.drop) s.low++;
      else if (Math.abs(h) <= this.p.rise) s.ground++;
    }
    return slices;
  }

  /** Franjas leídas del mapa, desde la pose de ahora (cada celda vale por dos puntos). */
  private mapLanes(dir: 1 | -1): Slice[] {
    const { front, back, half } = this.fp;
    const n = Math.ceil(this.p.reach / this.p.slice);
    const across = Math.ceil((2 * half) / this.map!.cell);
    return Array.from({ length: n }, (_, k) => {
      const s = { ground: 0, high: 0, low: 0 };
      const x = (dir > 0 ? front : back) + dir * (k + 0.5) * this.p.slice;
      for (let j = 0; j <= across; j++) {
        const c = this.map!.get(...Odometry.toOdom(this.odo, x, -half + (j * 2 * half) / across));
        if (c) s[c.cls === 'obstaculo' ? 'high' : c.cls === 'hueco' ? 'low' : 'ground'] += 2;
      }
      return s;
    });
  }

  /** Espacio libre delante y detrás según las franjas. */
  private judge() {
    if (this.map) for (const dir of [1, -1] as const) this.lanes[dir > 0 ? 'ahead' : 'behind'] = this.mapLanes(dir);
    // Hasta dónde se ha visto suelo seguido (dos franjas vacías lo cortan), a cualquier distancia:
    // la velocidad tiene que permitir parar antes (Fase 12).
    const seenTo = (sl: Slice[]) => {
      const k = sl.findIndex((s, i) => s.ground < 1 && s.high < 2 && s.low < 2 && (sl[i + 1]?.ground ?? 0) < 1);
      return k < 0 ? this.p.reach : k * this.p.slice;
    };
    this.seen = { ahead: seenTo(this.lanes.ahead), behind: seenTo(this.lanes.behind) };
    const free = (sl: Slice[]): [number | null, string] => {
      for (let k = 0; k < sl.length; k++) {
        const s = sl[k],
          d = k * this.p.slice;
        if (s.high >= 2) return [d, 'obstáculo'];
        if (s.low >= 2) return [d, 'hueco o borde'];
        // Sin suelo visto en dos franjas seguidas (una sola es un hueco del muestreo).
        if (d < this.p.mustSee && s.ground < 1 && (sl[k + 1]?.ground ?? 0) < 1) return [d, 'no ve el suelo'];
      }
      return [null, 'libre'];
    };
    const [a, wa] = free(this.lanes.ahead);
    const [b, wb] = free(this.lanes.behind);
    Object.assign(this.info, { ahead: a, behind: b, whyAhead: wa, whyBehind: wb });
  }

  /**
   * Deceleración con la que puede frenar (Fase 12): la que permite el peor agarre del suelo, desde
   * debajo del robot hasta el obstáculo (o hasta donde llega la vista). Sin datos de suelo, la de la Fase 10.
   */
  private grip(dir: 1 | -1, room: number | null) {
    if (!this.ground) return this.p.decel;
    const { front, back, half } = this.fp;
    const c = this.ground.cell;
    const end = (dir > 0 ? front : back) + dir * (room ?? this.p.reach);
    const ahead: number[] = [],
      under: number[] = [];
    for (let x = dir > 0 ? back : front; (end - x) * dir > 0; x += dir * c)
      for (let z = -half; z <= half; z += c) {
        const g = this.ground.get(...Odometry.toOdom(this.odo, x, z));
        if (!g || g.n < 5) continue;
        ahead.push(g.mu);
        if (x >= back && x <= front) under.push(g.mu);
      }
    // El peor agarre sin las dos celdas peores: una celda suelta mal vista no cambia la frenada, una mancha sí.
    const worst = (a: number[]) => (a.length > 2 ? a.sort((p, q) => p - q)[2] : Infinity);
    const mu = worst(ahead);
    this.info.under = this.ground.get(this.odo.x, this.odo.z)?.best ?? null;
    this.info.mu = Number.isFinite(mu) ? mu : null;
    // Las ruedas no pasan del agarre del suelo que pisan (con reserva); el freno planifica con el 70 %
    // del peor agarre hasta donde tendría que parar.
    this.info.grip = Number.isFinite(worst(under)) ? decelFor(worst(under)) : Infinity;
    this.info.decel = Math.min(this.p.decel, 0.7 * (Number.isFinite(mu) ? decelFor(mu) : Infinity));
    return this.info.decel;
  }

  /** Velocidad permitida (m/s) para la pedida, con la velocidad estimada y la hora actual. */
  limit(want: number, t: number, vEst: number): number {
    this.info.age = t - this.frameT;
    if (want === 0) return 0;
    if (!this.brake) return want;
    if (this.info.age > this.p.stale) return 0;
    // Con memoria, el pasillo se mira desde la pose de ahora; sin ella, se descuenta lo recorrido desde la captura.
    // El pasillo en el mapa solo cambia con una nube nueva o al moverse de celda o de rumbo: no se
    // recalcula en cada paso de control (240 Hz).
    const key = `${this.frameT},${Math.round(this.odo.x / 0.025)},${Math.round(this.odo.z / 0.025)},${Math.round(this.odo.yaw / 0.01)},${Math.sign(want)}`;
    const fresh = key !== this.memo.key;
    if (fresh) this.memo = { key, a: 0 };
    if (this.map && fresh) this.judge();
    // Libre hasta donde llega la vista: tiene que poder parar dentro de lo visto (Fase 12; con
    // 1,2 m/s² son 1,8 m/s, pero en hielo mucho menos).
    const seen = want > 0 ? this.info.ahead : this.info.behind;
    const room = Math.min(seen ?? this.p.reach, this.seen[want > 0 ? 'ahead' : 'behind']);
    // (En el mapa, la distancia va de celda en celda: media celda más de margen.)
    const left = room - (this.map ? this.map.cell / 2 : Math.abs(vEst) * this.info.age) - this.p.margin;
    if (left <= 0) return 0;
    if (fresh) this.memo.a = this.grip(want > 0 ? 1 : -1, seen);
    const a = this.memo.a,
      lat = DEPTH.latency + 1 / DEPTH.hz;
    const vmax = a * (-lat + Math.sqrt(lat * lat + (2 * left) / a));
    return Math.sign(want) * Math.min(Math.abs(want), vmax);
  }
}
