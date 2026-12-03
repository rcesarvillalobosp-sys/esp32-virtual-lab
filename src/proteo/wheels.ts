/**
 * Control de las ruedas de Proteo (nivel 3): conducción, orientación de las ruedas, freno,
 * estimación del movimiento, detección de deslizamiento y control de tracción.
 *
 * Solo usa lo que el robot mide: la velocidad de cada rueda (encoder), qué ruedas apoyan (célula
 * de carga de cada rueda) y la posición y orientación de cada rueda (cinemática con los encoders y
 * la orientación del torso estimada con la IMU). No usa la velocidad real del robot: esa es la verdad del simulador.
 *
 * - **Orientación de las ruedas** (en cuatro ruedas): con el torso echado hacia delante, la
 *   rotación humeral de cada brazo y el alabeo de cadera de cada pierna quedan casi verticales y
 *   giran la rueda como una dirección. Para la orden (v, ω), cada rueda se orienta según la
 *   velocidad de su punto, v·x̂ + ω × r, y gira a esa velocidad. Lo que no da el recorrido de la
 *   junta se hace derrapando. Sin orientación, todo es derrape (como un vehículo de orugas).
 * - **Movimiento estimado**: avance v̂ y giro ω̂ por mínimos cuadrados con las ruedas apoyadas.
 *   Cada una mide u = cos h·v + ω·(z·cos h + x·sen h) si rueda sin deslizar (h: su rumbo; x, z:
 *   su posición). Si la peor rueda se aparta, se descarta y se ajusta de nuevo. Los cambios de v̂
 *   y ω̂ se limitan a 8 m/s² y 20 rad/s² (más de lo que el robot puede hacer con μ 0,8).
 * - **Deslizamiento**: una rueda desliza si su velocidad se aparta de la que le tocaría con
 *   (v̂, ω̂) más de 5 cm/s + 10 %.
 * - **Control de tracción**: a la rueda que desliza se le baja el límite de par del driver al
 *   70 % del que estaba dando; se recupera en 0,5 s cuando deja de deslizar.
 * - **Antivuelco** (la estabilidad manda sobre la orden): la aceleración, la frenada y la
 *   aceleración lateral (v·ω) se limitan con el centro de masa y las ruedas apoyadas, calculados a
 *   bordo. Frenando con a, el robot vuelca hacia delante si a > g·d/h (d: distancia en planta del
 *   centro de masa a las ruedas delanteras; h: su altura). Se usa el 40 % (las juntas ceden). Sin esto, un
 *   frenazo a 1,2 m/s lo ponía de morros.
 * - **Freno**: primero decelera con ese límite; parado, cada rueda sujeta su posición (freno de
 *   estacionamiento con el motor).
 *
 * Limitación: el movimiento se estima con las ruedas (la IMU solo da la orientación). Si todas las ruedas patinan a la vez (hielo uniforme), la
 * estimación sube con ellas al ritmo máximo creíble y el deslizamiento solo se detecta en parte.
 */
import * as THREE from 'three';
import { heading } from './worldmap';
import { ACTUATORS, rimGain, centerOfMass, clampJoint, DIM, forwardKinematics, JOINT, JOINTS, type JointAngles, type Q } from './model';
import { GAINS, type ProteoSim, type ProteoState } from './sim';
import { AttitudeEstimator } from './estimator';
import { Crawl } from './crawl';

export const WHEELS = JOINTS.filter((j) => j.wheel).map((j) => j.id);
const R = DIM.wheelRadius;
/** Ganancia del lazo de velocidad de cada rueda (N·m por rad/s). */
const KV = rimGain(165);
/** Cambios máximos creíbles del movimiento del robot. */
const A_MAX = 8;
const ALPHA_MAX = 20;
/** Umbral de deslizamiento (m/s). */
const slipThreshold = (v: number) => 0.05 + 0.1 * Math.abs(v);
/** Fuerza mínima para considerar que una rueda apoya (N). */
const CONTACT_N = 5;
const G = 9.81;
/** Fracción del límite de vuelco que se usa (40 %): las juntas ceden y el torso cabecea al frenar, y eso adelanta el centro de masa. */
const TIP_SAFETY = 0.4;
/**
 * Pata bajo el hombro (Proteo v2, equilibrio): cuánto se corrige la convergencia de una rueda de mano
 * por cada metro que se ha ido de lado (rad/m). Sin esto, con un error de convergencia de una centésima
 * de radián, las ruedas de las manos se iban cerrando hacia dentro metro a metro y el alabeo del hombro llegaba al par
 * de pico en 5 m (a 0,6, 0,9 o 1,2 m/s): luego el brazo cedía en las curvas y el robot volcaba.
 */
const TOE_K = 2;
/**
 * Velocidades (m/s) entre las que entra la corrección. Despacio no hace falta (que el brazo ceda no lo
 * vuelca) y estorba: en los arcos de la navegación las ruedas se deslizan de lado y la odometría se
 * equivocaba el doble.
 */
const TOE_V = [0.3, 0.6];
/** Zona muerta (m): unos milímetros al chocar con un escalón no se corrigen. */
const TOE_DEAD = 0.005;
/** Filtro de la orden de dirección al girar avanzando (s). Sin él las ruedas daban saltitos: la dirección se calcula con los encoders y la orientación estimada, que se mueven con el propio giro. */
const STEER_TAU = 0.3;
/**
 * Lazo de giro con el giróscopo: ganancia integral (1/s) y corrección máxima (rad/s en el sitio; avanzando,
 * fracción del giro pedido). Avanzando con una corrección fija, el giro real llegaba a ser el triple del
 * pedido: en una curva lenta eso es un radio de 16 cm, y vuelca (Fase 13).
 */
const TURN_KI = 8,
  TURN_FIX = 0.5;
/**
 * Giro máximo parado (rad/s). Las ruedas de los pies están casi en el centro y 24 cm por detrás, y
 * su dirección (el alabeo de cadera) llega a 20° hacia dentro: girando en el sitio se arrastran de
 * lado. Medido: pidiendo más de esto, el robot no gira más y una rueda se queda casi sin carga
 * (con las ruedas grandes de 17 cm, a 0,35 rad/s una rueda bajaba a 5 N: ahora 0,3).
 */
const TURN_INPLACE = 0.3;
/** Aceleración angular de las órdenes de giro (rad/s²). */
const TURN_RATE = 3;

export type DriveMode = 'libre' | 'conducir' | 'freno';

export interface WheelInfo {
  id: string;
  /** Posición en el marco del robot sin guiñada (m). */
  x: number;
  z: number;
  /** Rumbo pedido y conseguido de la rueda (rad, + hacia la izquierda). */
  steerTarget: number;
  steer: number;
  /** Velocidad pedida, medida y esperada con el movimiento estimado (m/s, −ω·r). */
  target: number;
  speed: number;
  expected: number;
  contact: boolean;
  slipping: boolean;
  /** Límite de par del control de tracción (N·m). */
  limit: number;
}

/** La junta que orienta cada rueda en cuatro ruedas: la rotación humeral (brazos) o el alabeo de cadera (piernas). */
export function steeringJoint(wheel: string) {
  const side = wheel.endsWith('-izq') ? 'izq' : 'der';
  return wheel.startsWith('rueda-mano') ? `humeral-${side}` : `cadera-alabeo-${side}`;
}

/**
 * Orientación del torso sin la guiñada (la vertical del mundo y la dirección del robot). El rumbo sale
 * del eje del cuerpo más horizontal (Fase 13): en cuatro ruedas el eje x del torso está casi vertical,
 * y su resto horizontal cambia de dirección en cuanto el cuerpo se ladea en una curva.
 */
function withoutYaw(attitude: Q) {
  const q = new THREE.Quaternion(attitude.x, attitude.y, attitude.z, attitude.w);
  const yaw = heading(q);
  const r = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw).multiply(q);
  return { p: { x: 0, y: 0, z: 0 }, q: { x: r.x, y: r.y, z: r.z, w: r.w } };
}

/** Rumbo (+ izquierda) y posición de una rueda con unos ángulos dados. */
function wheelGeometry(base: ReturnType<typeof withoutYaw>, angles: JointAngles, wheel: string) {
  const P = forwardKinematics(base, angles);
  const j = JOINT.get(wheel)!;
  const parent = P.get(j.parent)!;
  const axle = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(parent.q.x, parent.q.y, parent.q.z, parent.q.w));
  const f = new THREE.Vector3(0, 1, 0).cross(axle);
  return { h: Math.atan2(-f.z, f.x), p: P.get(j.child)!.p };
}

export class WheelDrive {
  mode: DriveMode = 'libre';
  v = 0;
  turn = 0;
  /** Control de tracción activado. */
  tcs = true;
  /** Orientar las ruedas con las juntas (si no, solo derrape). */
  steering = true;
  /** Rampas antivuelco. Apagarlas solo sirve para ensayos: la orden pasa de golpe a las ruedas. */
  antiTip = true;
  /**
   * Orientación del torso estimada con la IMU (Fase 6; antes se usaba la de la simulación). Si otro
   * controlador ya la actualiza (transformación), `ownEstimator = false`.
   */
  est = new AttitudeEstimator();
  ownEstimator = true;
  /**
   * Tres ruedas (v2): la rueda levantada. No se orienta ni se mueve (su extremidad la lleva la postura), y
   * los límites antivuelco salen del triángulo de las otras tres.
   */
  lifted: string | null = null;
  /** Postura de referencia: los ángulos de las juntas de dirección con las ruedas rectas. */
  posture: JointAngles = {};
  /** Movimiento estimado del robot: avance (m/s) y giro (rad/s, + izquierda). */
  vEst = 0;
  wEst = 0;
  readonly info: WheelInfo[] = WHEELS.map((id) => ({
    id,
    x: 0,
    z: 0,
    steerTarget: 0,
    steer: 0,
    target: 0,
    speed: 0,
    expected: 0,
    contact: false,
    slipping: false,
    limit: ACTUATORS.R.peak,
  }));
  /** Segundos acumulados con alguna rueda deslizando (para las métricas). */
  slipTime = 0;
  /** Giro medido por el giróscopo (rad/s, + izquierda) y la corrección del lazo de giro. */
  yawRate = 0;
  private turnFix = 0;
  private turnOut = 0;
  /** Órdenes que se aplican de verdad (rampas con los límites antivuelco). */
  vCmd = 0;
  turnCmd = 0;
  /** Límites antivuelco actuales (m/s²): acelerar, frenar y lateral; y si están recortando la orden. */
  limits = { acc: 0, dec: 0, lat: 0 };
  /** Aceleración máxima que permite el agarre del suelo (Fase 12; m/s²). Sin dato, sin límite. */
  gripAcc = Infinity;
  limited = false;
  /** Parado y sujeto con el freno de estacionamiento. */
  holding = false;
  private hold = new Map<string, number>();
  private steerCmd = new Map<string, number>();
  private steerClock = Infinity;

  /** Ordena una velocidad hacia delante (m/s) y de giro (rad/s, + a la izquierda). */
  drive(v: number, turn: number) {
    if (this.mode !== 'conducir' || v !== this.v || turn !== this.turn) this.steerClock = Infinity;
    this.mode = 'conducir';
    this.v = v;
    this.turn = turn;
  }

  brake() {
    if (this.mode !== 'freno') {
      this.hold.clear();
      this.holding = false;
    }
    this.mode = 'freno';
  }

  release() {
    this.mode = 'libre';
  }

  /** Orienta cada rueda para (v, ω) y calcula la velocidad a la que debe girar. */
  private steerWheels(sim: ProteoSim, enc: JointAngles, base: ReturnType<typeof withoutYaw>) {
    // Pata bajo el hombro: lo que cada rueda de mano se ha ido de lado porque el alabeo del hombro cedió
    // (encoders). Solo cuenta lo que las dos se cierran hacia dentro a la vez, más allá de la zona muerta:
    // en una curva las dos se van hacia el mismo lado, y eso no se corrige.
    const off = (side: string) => {
      const w = `rueda-mano-${side}`, sh = `hombro-alabeo-${side}`, jid = steeringJoint(w);
      const angles = { ...enc, [jid]: this.steerCmd.get(jid) ?? enc[jid] };
      return wheelGeometry(base, angles, w).p.z - wheelGeometry(base, { ...angles, [sh]: this.posture[sh] ?? 0 }, w).p.z;
    };
    // Con un pie levantado (tres ruedas) las manos se abren en vez de cerrarse: medido, de ±23 a ±47 cm en
    // 6 m a 0,8 m/s, con el alabeo de los dos hombros a su par de pico, y el brazo acaba cediendo. Ahí se
    // corrige en los dos sentidos, cada mano por la suya.
    const dead = (x: number) => Math.sign(x) * Math.max(0, Math.abs(x) - TOE_DEAD);
    const sym = Math.min(0, (off('der') - off('izq')) / 2 + TOE_DEAD);
    const splay = this.lifted?.startsWith('rueda-mano') ? { der: 0, izq: 0 } : this.lifted ? { der: dead(off('der')), izq: dead(-off('izq')) } : { der: sym, izq: sym };
    for (const w of this.info) {
      if (w.id === this.lifted) continue;
      const jid = steeringJoint(w.id);
      const angles = { ...enc, [jid]: this.steerCmd.get(jid) ?? enc[jid] };
      // Velocidad del punto de la rueda: (v + ω·z, −ω·x); rumbo + hacia la izquierda (−z). Lo que se
      // cierran los brazos se corrige con la dirección, por metro recorrido.
      const dz = !w.id.startsWith('rueda-mano') ? 0 : w.id.endsWith('-der') ? splay.der : -splay.izq;
      const ux = this.vCmd + this.turnOut * w.z,
        uz = -this.turnOut * w.x - TOE_K * dz * Math.abs(this.vCmd) * Math.min(1, Math.max(0, (Math.abs(this.vCmd) - TOE_V[0]) / (TOE_V[1] - TOE_V[0])));
      let want = Math.atan2(-uz, ux);
      let speed = Math.hypot(ux, uz);
      if (Math.abs(want) > Math.PI / 2) {
        want -= Math.sign(want) * Math.PI;
        speed = -speed;
      }
      if (speed === 0) want = 0;
      w.steerTarget = want;
      let a = this.posture[jid] ?? 0;
      if (this.steering) {
        a = angles[jid];
        // Newton con derivada numérica: la relación junta–rumbo es casi lineal.
        for (let k = 0; k < 3; k++) {
          const h0 = wheelGeometry(base, { ...angles, [jid]: a }, w.id).h;
          const h1 = wheelGeometry(base, { ...angles, [jid]: a + 0.02 }, w.id).h;
          const d = (h1 - h0) / 0.02;
          if (Math.abs(d) < 0.05) break;
          a = clampJoint(JOINT.get(jid)!, a + (want - h0) / d);
        }
      }
      const prev = this.steerCmd.get(jid);
      // Filtrada: la dirección se calcula con los encoders y la orientación estimada, que se mueven con
      // el propio giro de las juntas; sin filtro, las ruedas daban saltitos al girar avanzando.
      // Solo al girar avanzando: en recto (contra un escalón, por ejemplo) y girando en el sitio la
      // dirección corrige en el acto, como antes.
      const tau = STEER_TAU * Math.min(1, Math.abs(this.turnOut) / 0.2) * Math.min(1, Math.abs(this.vCmd) / 0.1);
      if (prev !== undefined && tau > 0.02) a = prev + (a - prev) * (0.02 / tau);
      this.steerCmd.set(jid, a);
      void speed;
      const g = GAINS[JOINT.get(jid)!.actuator];
      sim.command(jid, { q: a, dq: 0, tau: 0, kp: g.kp, kd: g.kd });
    }
  }

  /** Avance y giro por mínimos cuadrados con las ruedas dadas. */
  private fit(ws: WheelInfo[]) {
    // u = a·v + b·ω, con a = cos h y b = z·cos h + x·sen h.
    let saa = 0,
      sab = 0,
      sbb = 0,
      sau = 0,
      sbu = 0;
    for (const w of ws) {
      const a = Math.cos(w.steer),
        b = w.z * Math.cos(w.steer) + w.x * Math.sin(w.steer);
      saa += a * a;
      sab += a * b;
      sbb += b * b;
      sau += a * w.speed;
      sbu += b * w.speed;
    }
    const det = saa * sbb - sab * sab;
    if (Math.abs(det) < 1e-9) return { v: saa > 0 ? sau / saa : 0, w: 0 };
    return { v: (sau * sbb - sbu * sab) / det, w: (saa * sbu - sab * sau) / det };
  }

  private expected(w: WheelInfo, v: number, om: number) {
    return Math.cos(w.steer) * v + om * (w.z * Math.cos(w.steer) + w.x * Math.sin(w.steer));
  }

  /** Un paso de control: lee los sensores (encoders, IMU, células de carga) y manda a los drivers de las ruedas. */
  update(sim: ProteoSim, s: Pick<ProteoState, 't' | 'joints' | 'imu' | 'loads'>, dt: number) {
    const enc: JointAngles = {};
    for (const j of s.joints) enc[j.id] = j.q;
    // La orientación del torso, estimada con la IMU.
    if (this.ownEstimator) this.est.update(s.imu, dt);
    const base = withoutYaw(this.est.attitude);
    const P = forwardKinematics(base, enc);
    // Qué ruedas apoyan: la célula de carga de cada una.
    this.yawRate = this.est.omega.clone().applyQuaternion(this.est.q).y;
    const touching = new Set(Object.keys(s.loads).filter((l) => l.startsWith('rueda') && s.loads[l] > CONTACT_N));
    const byId = new Map(s.joints.map((j) => [j.id, j]));
    for (const w of this.info) {
      const j = JOINT.get(w.id)!;
      const p = P.get(j.child)!.p;
      w.x = p.x;
      w.z = p.z;
      const parent = P.get(j.parent)!;
      const axle = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(parent.q.x, parent.q.y, parent.q.z, parent.q.w));
      const f = new THREE.Vector3(0, 1, 0).cross(axle);
      w.steer = Math.atan2(-f.z, f.x);
      w.speed = -byId.get(w.id)!.dq * R;
      w.contact = touching.has(j.child);
    }

    // Movimiento estimado, robusto a una rueda que desliza.
    let ground = this.info.filter((w) => w.contact);
    if (ground.length) {
      let m = this.fit(ground);
      if (ground.length >= 3) {
        const worst = ground.reduce((a, w) => (Math.abs(w.speed - this.expected(w, m.v, m.w)) > Math.abs(a.speed - this.expected(a, m.v, m.w)) ? w : a));
        if (Math.abs(worst.speed - this.expected(worst, m.v, m.w)) > slipThreshold(m.v)) {
          ground = ground.filter((w) => w !== worst);
          m = this.fit(ground);
        }
      }
      this.vEst += Math.max(-A_MAX * dt, Math.min(A_MAX * dt, m.v - this.vEst));
      this.wEst += Math.max(-ALPHA_MAX * dt, Math.min(ALPHA_MAX * dt, m.w - this.wEst));
    }

    // Límites antivuelco con el centro de masa y las ruedas apoyadas (todo a bordo).
    const support = this.info.filter((w) => w.contact);
    if (support.length >= 3) {
      const com = centerOfMass(P);
      const bottom = Math.min(...support.map((w) => P.get(JOINT.get(w.id)!.child)!.p.y - R));
      const h = Math.max(0.05, com.y - bottom);
      const xs = support.map((w) => w.x),
        zs = support.map((w) => w.z);
      const lim = (d: number) => Math.max(0.3, Math.min(6, (TIP_SAFETY * G * d) / h));
      // Sobre tres ruedas el polígono es un triángulo: la caja de las ruedas daría márgenes que no hay.
      if (this.lifted) {
        const m = lim(Crawl.margin(com, support));
        this.limits = { acc: m, dec: m, lat: m };
      } else this.limits = { acc: lim(com.x - Math.min(...xs)), dec: lim(Math.max(...xs) - com.x), lat: lim(Math.min(Math.max(...zs) - com.z, com.z - Math.min(...zs))) };
    } else this.limits = { acc: 0.3, dec: 0.3, lat: 0.3 };

    // Rampas: la orden se sigue con los límites (al frenar, hacia 0).
    const vReq = this.mode === 'conducir' ? this.v : 0;
    const tReqRaw = this.mode === 'conducir' ? this.turn : 0;
    const dv = vReq - this.vCmd;
    // Acelerar hacia +x carga las ruedas traseras: lo limita la distancia a las traseras; hacia −x, a las delanteras.
    // Con más aceleración que la que agarra el suelo, las ruedas patinan todas a la vez (la odometría
    // cree que avanza más) y al frenar se bloquean y desliza.
    const aLim = Math.min(this.gripAcc, !this.antiTip ? Infinity : dv > 0 ? this.limits.acc : this.limits.dec);
    this.vCmd += Math.max(-aLim * dt, Math.min(aLim * dt, dv));
    const tMax = this.antiTip ? this.limits.lat / Math.max(0.05, Math.abs(this.vCmd)) : Infinity;
    // Parado, el giro tiene su máximo; andando, el de la aceleración lateral.
    const tCap = Math.min(tMax, TURN_INPLACE + 10 * Math.abs(this.vCmd));
    const tReq = Math.max(-tCap, Math.min(tCap, tReqRaw));
    this.turnCmd += Math.max(-TURN_RATE * dt, Math.min(TURN_RATE * dt, tReq - this.turnCmd));
    // Lazo de giro con el giróscopo: las ruedas derrapan al girar (las de los pies casi no se
    // orientan) y el giro que dan es menor que el pedido; el giróscopo mide el de verdad.
    // Sin orden de giro, la corrección se descarga en 0,2 s (si no, al soltar seguía girando).
    // Girando en el sitio (sin avance pedido) las ruedas arrastran y hace falta toda la corrección; avanzando,
    // aunque sea muy despacio, solo una fracción del giro pedido.
    const fixMax = vReq === 0 ? TURN_FIX : TURN_FIX * Math.abs(this.turnCmd);
    if (this.mode === 'conducir' && Math.abs(this.turnCmd) > 0.02) this.turnFix = Math.max(-fixMax, Math.min(fixMax, this.turnFix + TURN_KI * (this.turnCmd - this.yawRate) * dt));
    else this.turnFix *= Math.exp(-dt / 0.2);
    this.turnOut = this.turnCmd + this.turnFix;
    this.limited = Math.abs(vReq - this.vCmd) > 0.02 || Math.abs(tReqRaw - this.turnCmd) > 0.02;
    if (this.mode === 'freno' && !this.holding && Math.abs(this.vCmd) < 0.02 && Math.abs(this.turnCmd) < 0.02 && Math.abs(this.vEst) < 0.05) this.holding = true;

    if (this.mode === 'conducir' || (this.mode === 'freno' && !this.holding)) {
      // Dirección a 50 Hz: cambia despacio y cuesta más calcularla.
      this.steerClock += dt;
      if (this.steerClock >= 0.02) {
        this.steerClock = 0;
        this.steerWheels(sim, enc, base);
      }
    }

    let any = false;
    const peak = ACTUATORS.R.peak;
    for (const w of this.info) {
      w.expected = this.expected(w, this.vEst, this.wEst);
      w.slipping = w.contact && Math.abs(w.speed - w.expected) > slipThreshold(this.vEst);
      any ||= w.slipping;
      const tauNow = Math.abs(byId.get(w.id)!.tau);
      if (!this.tcs) w.limit = peak;
      else if (w.slipping) w.limit = Math.max(0.1 * peak, Math.min(w.limit, 0.6 * tauNow));
      else w.limit = Math.min(peak, w.limit + (peak * dt) / 0.5);

      if (this.mode === 'libre' || w.id === this.lifted) {
        w.target = w.speed;
        sim.command(w.id, { q: 0, dq: 0, tau: 0, kp: 0, kd: 0, tauMax: undefined });
      } else if (this.mode === 'freno' && this.holding) {
        if (!this.hold.has(w.id)) this.hold.set(w.id, byId.get(w.id)!.q);
        w.target = 0;
        sim.command(w.id, { q: this.hold.get(w.id)!, dq: 0, tau: 0, kp: rimGain(6600), kd: rimGain(200), tauMax: undefined });
      } else {
        // Velocidad de su punto (con las órdenes aplicadas) en la dirección en la que mira la rueda.
        w.target = this.expected(w, this.vCmd, this.turnOut);
        sim.command(w.id, { q: 0, dq: -w.target / R, tau: 0, kp: 0, kd: KV, tauMax: w.limit });
      }
    }
    if (any) this.slipTime += dt;
  }
}
