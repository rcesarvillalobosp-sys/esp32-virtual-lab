/**
 * Modo articulado de Proteo (Fase 7): a cuatro patas, con pasos. Marcha de gateo estáticamente
 * estable: se mueve una pata cada vez y, antes de levantarla, el cuerpo se desplaza hasta que el
 * centro de masa queda dentro del triángulo de las otras tres, con margen.
 *
 * Corre a bordo y solo lee sensores: encoders, IMU (orientación estimada) y células de carga de las
 * ruedas. Las ruedas hacen de pies: las de apoyo quedan fijas en el suelo (cada junta descuenta el
 * giro de su eslabón alrededor del eje, para que no rueden), la del paso gira libre.
 *
 * El plan vive en un marco propio, «del suelo»: x hacia delante, y arriba, z a la derecha, con el
 * origen donde estaba el torso al empezar. Lleva la posición de cada pie y la del cuerpo. Lo que se
 * manda son ángulos de junta: cada pie, relativo al torso (orientación de cuatro ruedas), pasa por la
 * cinemática inversa de su extremidad (`limbik.ts`). La física decide si el robot sigue el plan.
 *
 * Al bajar un pie no se supone la altura del suelo: baja hasta que su célula de carga nota apoyo
 * (o hasta 4 cm por debajo de lo previsto). Así sube un escalón cuya altura no conoce, siempre que
 * el pie se levante más que el escalón.
 */
import * as THREE from 'three';
import { DIM, rimGain, JOINT, JOINTS, TOTAL_MASS, centerOfMass, clampJoint, forwardKinematics, type JointAngles, type Pose, type Q, type V3 } from './model';
import { GAINS, type ProteoSim } from './sim';
import { CORNERS, FOUR_SUSP } from './poses';
import { LIMB_JOINTS, limbIK, wheelPose } from './limbik';
import type { Sensors } from './balance';

const R = DIM.wheelRadius;
const G = 9.81;
const A0 = new THREE.Quaternion(FOUR_SUSP.attitude.x, FOUR_SUSP.attitude.y, FOUR_SUSP.attitude.z, FOUR_SUSP.attitude.w);
/** Cabeceo del torso en cuatro ruedas (rad). */
/** Velocidad a la que gira una zapata al cambiar de mitad (rad/s). */
const SHOE_RATE = (500 * Math.PI) / 180;
const FOUR_PITCH = Math.asin(new THREE.Vector3(1, 0, 0).applyQuaternion(A0).y);

/** Posición de cada rueda respecto al torso (marco del suelo) en cuatro ruedas. */
export const FOUR_OFFSETS: V3[] = CORNERS.map((c) => {
  const p = wheelPose(c, FOUR_SUSP.q, A0).p;
  return { x: p.x, y: p.y, z: p.z };
});
/** En gateo el cuerpo va 1,5 cm más bajo: los brazos, más doblados, llegan más lejos. */
const WALK_DROP = 0.03;
/** Postura de gateo: los pies, más abiertos (±15 cm en vez de ±7,5) para que el triángulo de apoyo tenga margen. */
export const WALK_OFFSETS: V3[] = FOUR_OFFSETS.map((p, i) => ({ x: p.x, y: p.y + WALK_DROP, z: i < 2 ? p.z : Math.sign(p.z) * 0.15 }));

/** Orden de los pasos (índices de `CORNERS`): pie izq., mano izq., pie der., mano der. */
const ORDER = [2, 0, 3, 1];

export const CRAWL_PARAMS = {
  /** Avance de cada pie por ciclo (m). */
  step: 0.08,
  /** Altura a la que se levanta el pie (m, sobre el más alto de origen y destino). */
  lift: 0.07,
  /** Duración del desplazamiento del cuerpo y del paso (s). */
  tShift: 0.8,
  tSwing: 1.0,
  /** Margen pedido del centro de masa al borde del triángulo de apoyo (m). */
  margin: 0.04,
  /** Carga que cuenta como apoyo al bajar el pie (N). */
  touch: 15,
  /** Bajada máxima por debajo de lo previsto buscando suelo (m) y su velocidad (m/s). */
  search: 0.04,
  searchV: 0.05,
  /** Cuánto más adentro pisa un pie que cayó más alto de lo previsto (m). */
  edge: 0.07,
  /** Ganancia del nivel con la IMU (1/s). */
  level: 2,
  /** Altura máxima de un pie de apoyo sobre o bajo su referencia (m). */
  reach: 0.05,
};

export type CrawlPhase = 'quieto' | 'desplazar' | 'paso' | 'buscar' | 'cargar';

export interface CrawlInfo {
  phase: CrawlPhase;
  /** Pata en el aire o la siguiente (índice de `CORNERS`), y ciclo. */
  leg: number;
  cycles: number;
  /** Margen previsto del centro de masa al borde del polígono de apoyo (m). */
  margin: number;
  /** Error de la cinemática inversa más grande (m). */
  ikErr: number;
  /** Cuerpo en el plan (m). */
  body: V3;
  /** Último aviso. */
  note: string;
}

/** Desplazamiento del plan respecto a la postura nominal; el cuerpo y los pies en el marco del suelo. */
export class Crawl {
  readonly p = { ...CRAWL_PARAMS };
  /** Pies en el marco del suelo (orden de `CORNERS`). */
  readonly feet: THREE.Vector3[];
  /** Torso en el marco del suelo. */
  readonly body = new THREE.Vector3();
  /** Postura de referencia: dónde va cada pie respecto al cuerpo. */
  offsets: V3[] = WALK_OFFSETS;
  /** Avanzar (1), retroceder (−1) o no (0). Se aplica al empezar cada ciclo. */
  dir = 0;
  /** Zapatas apuntando al cielo (andando) o guardadas en su tope (cuatro ruedas). */
  shoeUp = true;
  /** Solo dan pasos las piernas (al guardar las zapatas). */
  private legsOnly = false;
  private exiting = false;
  /** Pasos que quedan para colocar los pies en `offsets` sin avanzar (al cambiar de postura). */
  private settling = 0;
  phase: CrawlPhase = 'quieto';
  info: CrawlInfo;
  private k = 0; // índice en ORDER
  private t0 = 0;
  private from = new THREE.Vector3();
  private to = new THREE.Vector3();
  private swingFrom = new THREE.Vector3();
  private swingTo = new THREE.Vector3();
  private advance = 0;
  /** El pie ya repitió el paso para pisar más adentro. */
  private retry = false;
  private liftNow = CRAWL_PARAMS.lift;
  private cycles = 0;
  /** Juntas que manda (las lee el trote al empezar). */
  q: JointAngles;
  private clock = Infinity;
  private pins = wheelPins();
  private stance = [true, true, true, true];
  /** Fracción de la carga que lleva cada pie en la anticipación (sube y baja suave). */
  private share = [1, 1, 1, 1];
  /** Cuerpo nominal (sin los desplazamientos para equilibrarse): los destinos de los pies se miden desde él. */
  private nominal = new THREE.Vector3();
  /** Error de orientación medido (IMU) respecto a la de cuatro ruedas. */
  private tilt = new THREE.Quaternion();

  constructor(q0: JointAngles = FOUR_SUSP.q) {
    this.q = { ...q0 };
    this.feet = CORNERS.map((c) => wheelPose(c, q0, A0).p);
    // Al empezar, el cuerpo «ha estado» siempre en el origen; el ciclo, también.
    this.info = { phase: 'quieto', leg: ORDER[0], cycles: 0, margin: 0, ikErr: 0, body: { x: 0, y: 0, z: 0 }, note: '' };
  }

  /** Coloca los pies en otra postura (4 pasos sin avanzar). */
  setStance(offsets: V3[]) {
    this.offsets = offsets;
    this.shoeUp = true;
    this.legsOnly = false;
    this.exiting = false;
    this.settling = 4;
  }

  /**
   * Volver a cuatro ruedas: acaba el ciclo sin avanzar y luego solo las piernas dan un paso, a su sitio
   * de cuatro ruedas (más juntas). Los brazos ya están donde van. En el aire, cada pierna guarda su
   * zapata: se hace al final, porque con la pierna más doblada del gateo la zapata guardada rozaría el
   * suelo. (Al principio se movían también los brazos: con las piernas ya juntas, el triángulo de
   * apoyo al levantar un brazo era demasiado estrecho y el robot volcaba.)
   */
  leave() {
    this.dir = 0;
    this.exiting = true;
  }

  /** ¿Ha vuelto a la postura de cuatro ruedas, con los pasos acabados? */
  get done() {
    return this.exiting && this.idle && this.settling === 0 && this.offsets === FOUR_OFFSETS && this.k === 0;
  }

  /** ¿Están los pies en la postura pedida (±1 cm)? */
  inStance(offsets = this.offsets) {
    return this.feet.every((f, i) => Math.hypot(f.x - this.body.x - offsets[i].x, f.z - this.body.z - offsets[i].z) < 0.01);
  }

  get idle() {
    return this.phase === 'quieto';
  }

  /** ¿Ha terminado los pasos de cambio de postura? */
  get settled() {
    return this.settling === 0;
  }

  /** ¿Están las zapatas guardadas (pedido y medido)? */
  shoesStowed(s: Sensors) {
    return !this.shoeUp && ['zapata-izq', 'zapata-der'].every((id) => (this.q[id] ?? 0) > 0 && Math.abs(s.joints.find((j) => j.id === id)!.q - (this.q[id] ?? 0)) < 0.15);
  }

  /** Centro de masa respecto al torso, en el marco del suelo, con unas juntas. */
  private comOffset(q: JointAngles) {
    // Con la orientación que mide la IMU, no la nominal: en un escalón, con un pie trasero arriba y otro
    // abajo, el torso se ladea unos grados y el centro de masa (a 30 cm del suelo) se va unos centímetros.
    const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: this.tilt.clone().multiply(A0) }, q);
    const c = centerOfMass(P);
    return new THREE.Vector3(c.x, c.y, c.z);
  }

  /** Juntas que pondrían los pies en su sitio con el cuerpo en `body` (y la pata `leg` en `dest`). */
  private jointsAt(body: THREE.Vector3, leg: number, dest: THREE.Vector3) {
    const q = { ...this.q };
    for (let i = 0; i < 4; i++) {
      const tg = (i === leg ? dest : this.feet[i]).clone().sub(body);
      Object.assign(q, limbIK(CORNERS[i], tg, A0, q, 8).q);
    }
    return q;
  }

  /** Margen (m) de un punto (x, z) dentro del polígono convexo de los pies dados (negativo: fuera). */
  static margin(pt: { x: number; z: number }, pts: { x: number; z: number }[]) {
    // Ordena en torno al centro y mide la distancia a cada lado.
    const c = { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, z: pts.reduce((a, p) => a + p.z, 0) / pts.length };
    const s = [...pts].sort((a, b) => Math.atan2(a.z - c.z, a.x - c.x) - Math.atan2(b.z - c.z, b.x - c.x));
    let m = Infinity;
    for (let i = 0; i < s.length; i++) {
      const a = s[i],
        b = s[(i + 1) % s.length];
      const ex = b.x - a.x,
        ez = b.z - a.z;
      const L = Math.hypot(ex, ez);
      // Distancia con signo hacia el centro.
      const d = ((pt.x - a.x) * ez - (pt.z - a.z) * ex) / L;
      const dc = ((c.x - a.x) * ez - (c.z - a.z) * ex) / L;
      m = Math.min(m, Math.sign(dc) * d);
    }
    return m;
  }

  /**
   * Dónde poner el centro de masa para levantar la pata `leg`: el punto más cercano a `want` dentro
   * del triángulo de las otras tres, encogido `margin` hacia su incentro.
   */
  private comTarget(leg: number, want: { x: number; z: number }) {
    const tri = [0, 1, 2, 3].filter((i) => i !== leg).map((i) => this.feet[i]);
    const [A, B, C] = tri;
    const a = Math.hypot(B.x - C.x, B.z - C.z),
      b = Math.hypot(A.x - C.x, A.z - C.z),
      c = Math.hypot(A.x - B.x, A.z - B.z);
    const I = { x: (a * A.x + b * B.x + c * C.x) / (a + b + c), z: (a * A.z + b * B.z + c * C.z) / (a + b + c) };
    const area = Math.abs((B.x - A.x) * (C.z - A.z) - (C.x - A.x) * (B.z - A.z)) / 2;
    const r = (2 * area) / (a + b + c);
    const k = Math.max(0, 1 - this.p.margin / r);
    const T = [A, B, C].map((v) => ({ x: I.x + (v.x - I.x) * k, z: I.z + (v.z - I.z) * k }));
    if (Crawl.margin(want, T) >= 0) return want;
    // El punto más cercano del borde del triángulo encogido.
    let best = I,
      bd = Infinity;
    for (let i = 0; i < 3; i++) {
      const p = T[i],
        q = T[(i + 1) % 3];
      const ex = q.x - p.x,
        ez = q.z - p.z;
      const u = Math.max(0, Math.min(1, ((want.x - p.x) * ex + (want.z - p.z) * ez) / (ex * ex + ez * ez)));
      const pt = { x: p.x + ex * u, z: p.z + ez * u };
      const d = Math.hypot(pt.x - want.x, pt.z - want.z);
      if (d < bd) (bd = d), (best = pt);
    }
    return best;
  }

  /**
   * Reparto estático del peso entre los pies de apoyo (mínima norma que cumple fuerzas y momentos),
   * con el centro de masa del plan. Sin fuerzas negativas.
   */
  private staticLoads(com: THREE.Vector3) {
    const W = TOTAL_MASS * G;
    const idx = [0, 1, 2, 3].filter((i) => this.stance[i]);
    const f = [0, 0, 0, 0];
    if (idx.length < 3) {
      for (const i of idx) f[i] = W / idx.length;
      return f;
    }
    // A·f = b, A = [1; x; z], b = W·[1; xc; zc]. f = Aᵀ(AAᵀ)⁻¹b.
    const rows = [idx.map(() => 1), idx.map((i) => this.feet[i].x), idx.map((i) => this.feet[i].z)];
    const b = [W, W * com.x, W * com.z];
    const M = rows.map((r1) => rows.map((r2) => r1.reduce((s, v, k) => s + v * r2[k], 0)));
    const y = solve3(M, b);
    idx.forEach((i, k) => (f[i] = Math.max(0, rows[0][k] * y[0] + rows[1][k] * y[1] + rows[2][k] * y[2])));
    return f;
  }

  private begin(phase: CrawlPhase, t: number) {
    this.phase = phase;
    this.t0 = t;
  }

  /**
   * Un paso de control (240 Hz). `attitude`: orientación estimada del torso. Manda todas las juntas
   * de las extremidades y las ruedas; las zapatas sujetan su ángulo.
   */
  control(sim: ProteoSim, s: Sensors, attitude: THREE.Quaternion, dt: number) {
    const t = s.t;
    const P = this.p;
    const leg = ORDER[this.k];
    const load = (i: number) => s.loads[CORNERS[i]] ?? 0;
    const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
    switch (this.phase) {
      case 'quieto': {
        if (this.exiting && this.k === 0 && this.offsets !== FOUR_OFFSETS) {
          this.offsets = FOUR_OFFSETS;
          this.shoeUp = false;
          this.legsOnly = true;
          this.settling = 2;
        }
        // Un ciclo empezado se acaba siempre (sin avanzar más), para dejar los pies en su postura.
        if (this.settling > 0 || this.dir !== 0 || this.k !== 0) {
          // Empieza un paso: primero el cuerpo.
          if (this.k === 0) {
            this.advance = this.settling > 0 || this.exiting ? 0 : this.dir * P.step;
            // El cuerpo nominal avanza un paso por ciclo; los pies van a su sitio respecto a él.
            this.nominal.x += this.advance;
          }
          // El menor desplazamiento que deja el centro de masa en el triángulo de las otras tres, con margen.
          // Al mover el cuerpo, las extremidades cambian de forma y el centro de masa se mueve respecto
          // al torso: se calcula con las juntas que tendrá al final, con la pata ya en su destino.
          const dest = new THREE.Vector3(this.nominal.x + this.offsets[leg].x, this.feet[leg].y, this.nominal.z + this.offsets[leg].z);
          const to = new THREE.Vector3(this.nominal.x, this.body.y, this.nominal.z);
          const off0 = this.comOffset(this.jointsAt(to, leg, dest));
          const c = this.comTarget(leg, { x: to.x + off0.x, z: to.z + off0.z });
          for (let it = 0; it < 3; it++) {
            const off = this.comOffset(this.jointsAt(to, leg, dest));
            to.set(c.x - off.x, this.body.y, c.z - off.z);
          }
          this.from.copy(this.body);
          this.to.copy(to);
          this.begin('desplazar', t);
        }
        break;
      }
      case 'desplazar': {
        const u = (t - this.t0) / P.tShift;
        this.body.lerpVectors(this.from, this.to, smooth(u));
        // La pata que se va a levantar se descarga poco a poco.
        this.share[leg] = 1 - smooth(u);
        if (u >= 1) {
          this.stance[leg] = false;
          this.swingFrom.copy(this.feet[leg]);
          // Destino: la postura de referencia respecto a donde estará el cuerpo al acabar el ciclo.
          this.swingTo.set(this.nominal.x + this.offsets[leg].x, this.feet[leg].y, this.nominal.z + this.offsets[leg].z);
          this.retry = false;
          // Si la zapata de esta pierna tiene que cambiar de mitad, al girar pasa por abajo: más alto.
          const zap = leg === 2 ? 'zapata-izq' : leg === 3 ? 'zapata-der' : '';
          this.liftNow = P.lift + (zap && (this.q[zap] ?? 0) > 0 === this.shoeUp ? 0.03 : 0);
          this.begin('paso', t);
        }
        break;
      }
      case 'paso': {
        const u = Math.min(1, (t - this.t0) / P.tSwing);
        const top = Math.max(this.swingFrom.y, this.swingTo.y) + this.liftNow;
        const f = this.feet[leg];
        const h = smooth((u - 0.25) / 0.5);
        f.x = this.swingFrom.x + (this.swingTo.x - this.swingFrom.x) * h;
        f.z = this.swingFrom.z + (this.swingTo.z - this.swingFrom.z) * h;
        f.y = u < 0.25 ? this.swingFrom.y + (top - this.swingFrom.y) * smooth(u / 0.25) : u < 0.75 ? top : top + (this.swingTo.y + 0.005 - top) * smooth((u - 0.75) / 0.25);
        // Bajando, el pie puede encontrar el suelo antes (un escalón). Si está más alto que de donde
        // salió, puede haber caído en el borde: se levanta un poco y pisa más adentro, si llega.
        if (u > 0.6 && load(leg) > P.touch && !this.retry && this.dir !== 0 && f.y > this.swingFrom.y + 0.015) {
          const in_ = new THREE.Vector3(f.x + this.dir * P.edge, f.y, f.z);
          if (limbIK(CORNERS[leg], in_.clone().sub(this.body), A0, this.q, 8).err < 0.005) {
            this.retry = true;
            this.liftNow = 0.015;
            this.swingFrom.copy(f);
            this.swingTo.copy(in_);
            this.info.note = 'Escalón: el pie pisa más adentro.';
            this.begin('paso', t);
            break;
          }
        }
        if (u > 0.6 && load(leg) > P.touch) {
          this.stance[leg] = true;
          this.begin('cargar', t);
        } else if (u >= 1) this.begin('buscar', t);
        break;
      }
      case 'buscar': {
        // Baja hasta que el pie nota el suelo (célula de carga).
        const f = this.feet[leg];
        if (load(leg) > P.touch) {
          this.stance[leg] = true;
          this.begin('cargar', t);
        } else if (f.y > this.swingTo.y - P.search) f.y -= P.searchV * dt;
        else {
          this.info.note = 'El pie no encuentra suelo: se queda donde está.';
          this.stance[leg] = true;
          this.begin('cargar', t);
        }
        break;
      }
      case 'cargar': {
        const u = (t - this.t0) / 0.3;
        this.share[leg] = smooth(u);
        if (u >= 1) {
          this.k = (this.k + (this.legsOnly ? 2 : 1)) % 4;
          if (this.settling > 0) this.settling--;
          if (this.settling === 0) this.legsOnly = false;
          if (this.k === 0) this.cycles++;
          // La altura del cuerpo sigue a la media de los pies.
          this.begin('quieto', t);
        }
        break;
      }
    }
    // Nivel con la IMU: si el torso no tiene la orientación de cuatro ruedas, el plan tiene mal la
    // altura de los pies de apoyo (el suelo no es el previsto, o un pie bajó buscándolo). Cada pie de
    // apoyo pasa poco a poco a la altura a la que está de verdad respecto al cuerpo.
    const err = attitude.clone().multiply(A0.clone().invert());
    this.tilt.copy(err);
    const dys = [0, 1, 2, 3].map((i) => {
      const o = this.feet[i].clone().sub(this.body);
      return o.clone().applyQuaternion(err).y - o.y;
    });
    // Solo los pies que cargan: uno en el aire no dice dónde está el suelo (subirlo lo alejaría más).
    // Un pie de apoyo sin carga baja despacio hasta notar el suelo.
    const st = [0, 1, 2, 3].filter((i) => this.stance[i] && this.share[i] > 0.5 && load(i) > 5);
    if (st.length >= 3) {
      const mean = st.reduce((a, i) => a + dys[i], 0) / st.length;
      for (const i of st) this.feet[i].y += (dys[i] - mean) * Math.min(1, dt * P.level);
    }
    for (let i = 0; i < 4; i++) if (this.stance[i] && this.share[i] > 0.5 && load(i) <= 5) this.feet[i].y -= 0.02 * dt;
    // Recorrido: cada pie, como mucho `reach` por encima o por debajo de su altura de referencia.
    {
      const my = this.feet.reduce((a, f) => a + f.y, 0) / 4;
      const mo = this.offsets.reduce((a, f) => a + f.y, 0) / 4;
      this.feet.forEach((f, i) => {
        if (!this.stance[i]) return;
        const rel = f.y - my - (this.offsets[i].y - mo);
        f.y -= rel - Math.max(-P.reach, Math.min(P.reach, rel));
      });
    }
    // Altura del cuerpo: la de cuatro ruedas sobre la media de los pies.
    const meanY = this.feet.reduce((a, f) => a + f.y, 0) / 4;
    const meanOff = this.offsets.reduce((a, f) => a + f.y, 0) / 4;
    const bodyY = meanY - meanOff;
    this.body.y += (bodyY - this.body.y) * Math.min(1, dt / 0.5);

    // Anticipación de carga y juntas a 60 Hz; ruedas en cada paso.
    this.clock += dt;
    if (this.clock >= 1 / 60) {
      this.clock = 0;
      let worst = 0;
      for (let i = 0; i < 4; i++) {
        const tg = this.feet[i].clone().sub(this.body);
        const r = limbIK(CORNERS[i], tg, A0, this.q, 6);
        Object.assign(this.q, r.q);
        worst = Math.max(worst, r.err);
      }
      this.shoes(leg, t);
      const com = this.comOffset(this.q).add(this.body);
      const supp = [0, 1, 2, 3].filter((i) => this.stance[i]).map((i) => this.feet[i]);
      this.info = { phase: this.phase, leg, cycles: this.cycles, margin: Crawl.margin(com, supp), ikErr: worst, body: { x: this.body.x, y: this.body.y, z: this.body.z }, note: this.info.note };
      // Pares de anticipación: el peso de cada pie de apoyo, con lo medido (encoders y orientación estimada).
      const enc: JointAngles = {};
      for (const j of s.joints) enc[j.id] = j.q;
      const loads = this.staticLoads(com).map((f, i) => f * this.share[i]);
      const ff = limbFeedforward(enc, attitude, loads);
      for (const j of JOINTS) {
        if (j.wheel) continue;
        const g = GAINS[j.actuator];
        sim.command(j.id, { q: this.q[j.id] ?? 0, dq: 0, tau: ff[j.id] ?? 0, kp: g.kp, kd: g.kd });
      }
    }
    this.pins(sim, s, attitude, this.stance);
  }


  /**
   * Zapatas. En cuatro ruedas, guardadas en el tope de su junta (+200°): con la pierna inclinada no
   * llegan a apuntar al cielo y la suela queda unos 5 cm sobre el suelo. Para andar se giran a la otra
   * mitad del recorrido (≈ −118°), apuntando arriba: la suela, más larga que el radio de la rueda,
   * deja de rozar el borde de un escalón. Al cruzar pasa por abajo, así que solo gira con su pierna
   * en el aire, levantada.
   */
  private shoes(leg: number, t: number) {
    for (const sd of ['izq', 'der'] as const) {
      const id = `zapata-${sd}`;
      const spec = JOINT.get(id)!;
      const want = Math.PI - (FOUR_PITCH + (this.q[`cadera-cabeceo-${sd}`] ?? 0) + (this.q[`rodilla-${sd}`] ?? 0));
      const target = this.shoeUp ? clampJoint(spec, Math.atan2(Math.sin(want), Math.cos(want))) : clampJoint(spec, want);
      const cur = this.q[id] ?? 0;
      const i = sd === 'izq' ? 2 : 3;
      const high = this.phase === 'paso' && leg === i && (t - this.t0) / this.p.tSwing > 0.15 && (t - this.t0) / this.p.tSwing < 0.85;
      if (Math.abs(target - cur) < 0.5) this.q[id] = target;
      else if (high) this.q[id] = cur + Math.sign(target - cur) * Math.min(Math.abs(target - cur), (SHOE_RATE / 60));
    }
  }
}

/** Orientación (mundo) del eslabón del que cuelga una rueda, con los encoders y la orientación estimada. */
function parentQuat(wheel: string, enc: JointAngles, att: THREE.Quaternion) {
  const P = forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: { x: att.x, y: att.y, z: att.z, w: att.w } }, enc);
  const q = P.get(JOINT.get(wheel)!.parent)!.q;
  return new THREE.Quaternion(q.x, q.y, q.z, q.w);
}

/**
 * Ruedas fijas en el suelo: cada una se sujeta al ángulo que tenía al apoyar, menos lo que ha girado
 * su eslabón alrededor del eje (descomposición giro–torsión), para que no ruede aunque la pata se
 * incline. Las que no apoyan quedan libres. Devuelve la función de control (guarda su estado).
 */
export function wheelPins() {
  const pin: ({ wheel: number; link: THREE.Quaternion } | null)[] = [null, null, null, null];
  return (sim: ProteoSim, s: Sensors, attitude: THREE.Quaternion, stance: boolean[]) => {
    const enc = Object.fromEntries(s.joints.map((j) => [j.id, j.q]));
    CORNERS.forEach((w, i) => {
      if (!stance[i]) {
        pin[i] = null;
        return sim.command(w, { q: 0, dq: 0, tau: 0, kp: 0, kd: 0.05 });
      }
      const link = parentQuat(w, enc, attitude);
      const p = (pin[i] ??= { wheel: enc[w], link: link.clone() });
      const d = link.clone().multiply(p.link.clone().invert());
      const twist = 2 * Math.atan2(new THREE.Vector3(d.x, d.y, d.z).dot(new THREE.Vector3(0, 0, 1).applyQuaternion(link)), d.w);
      sim.command(w, { q: p.wheel - twist, dq: 0, tau: 0, kp: rimGain(6600), kd: rimGain(200) });
    });
  };
}

/**
 * Jᵀ·F de cada extremidad: el par que necesita cada junta para sostener la fuerza vertical `loads[i]`
 * en el punto de apoyo de su rueda.
 */
export function limbFeedforward(enc: JointAngles, attitude: THREE.Quaternion | Q, loads: number[]): JointAngles {
  const base: Pose = { p: { x: 0, y: 0, z: 0 }, q: { x: attitude.x, y: attitude.y, z: attitude.z, w: attitude.w } };
  const P = forwardKinematics(base, enc);
  const tau: JointAngles = {};
  CORNERS.forEach((w, i) => {
    const F = new THREE.Vector3(0, loads[i], 0);
    if (F.y <= 0) return;
    const wp = P.get(w)!.p;
    const contact = new THREE.Vector3(wp.x, wp.y - R, wp.z);
    for (const jid of LIMB_JOINTS[w]) {
      const j = JOINT.get(jid)!;
      const c = P.get(j.child)!;
      const axis = new THREE.Vector3(j.axis === 'x' ? 1 : 0, j.axis === 'y' ? 1 : 0, j.axis === 'z' ? 1 : 0).applyQuaternion(new THREE.Quaternion(c.q.x, c.q.y, c.q.z, c.q.w));
      const r = contact.clone().sub(new THREE.Vector3(c.p.x, c.p.y, c.p.z));
      tau[jid] = -axis.dot(r.cross(F));
    }
  });
  return tau;
}

function solve3(M: number[][], b: number[]) {
  const A = M.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = c + 1; r < 3; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= 3; k++) A[r][k] -= f * A[c][k];
    }
  }
  const x = [0, 0, 0];
  for (let r = 2; r >= 0; r--) {
    let s = A[r][3];
    for (let k = r + 1; k < 3; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}
