/**
 * Supervisor de locomoción del hexápodo (nivel 2): entre lo que pide el controlador (el núcleo,
 * las reglas o el teclado) y la marcha. Con datos de a bordo (IMU, interruptores de los pies,
 * láser de suelo, sus propias órdenes y la adaptación de las patas) hace cuatro cosas:
 *
 * 1. **Estabilidad:** el margen estático con los pies que tocan (núcleo: `stabilityMargin`).
 * 2. **Reflejo de borde**, en dos capas:
 *    - el láser de suelo ve delante un desnivel más hondo de lo que alcanza una pata: se para
 *      antes de llegar (como el sensor de acantilado de un robot aspirador);
 *    - si aun así una pata del lado hacia el que avanza pierde el apoyo, frena y retrocede.
 *    En los dos casos no deja seguir en ese sentido durante 3 s. Es el «descenso controlado»: lo
 *    que alcanza la pata lo baja; lo que no, no. (Un pie puede engañar al interruptor apoyándose
 *    en la cara vertical de un borde: por eso la primera capa es el láser.)
 * 3. **Recuperación:** si se inclina más de 20° o el margen se acaba, para, baja el cuerpo,
 *    abre las patas y pasa a la onda hasta estar estable.
 * 4. **Patrón de marcha automático:** trípode, ondulada u onda según la pendiente, el margen, la
 *    rugosidad y las pérdidas de apoyo, con histéresis para no cambiar a cada momento.
 *
 * Además detecta el **deslizamiento en los giros** (el giro que mide el IMU frente al pedido).
 * El deslizamiento hacia delante necesita medir la velocidad sobre el suelo (odometría visual o
 * LiDAR): llega con la Fase 7.
 *
 * Las reglas y umbrales están escritos a mano y documentados: la Fase 9 los aprenderá.
 */
import * as THREE from 'three';
import { forwardLeg, type Command, type GaitParams, type PatternId } from '../../../robot/spider';
import type { SpiderState } from '../../../robot/world';
import type { Diagnostic, SensorFrame, Vec3 } from '../../core/contracts';
import { stabilityMargin } from '../../core/locomotion/stability';
import { attitudeOf, senseAhead, tiltOf } from '../../core/perception/terrainAhead';
import { HEXAPOD_SENSORS, hexapodStatus } from './platform';

const deg = (d: number) => (d * Math.PI) / 180;

/** Umbrales del supervisor (documentados en docs/robotica/fase2-locomocion.md). */
export const SUPERVISOR = {
  /** Onda si la pendiente supera esto (rad), ondulada si supera `rippleTilt`. */
  waveTilt: deg(10),
  rippleTilt: deg(5),
  /** Onda si el margen baja de esto (m), ondulada si baja de `rippleMargin`. */
  waveMargin: 0.03,
  rippleMargin: 0.05,
  /** Onda si la rugosidad (σ de la altura vista delante) supera esto (m); ondulada si supera `rippleRough`. */
  waveRough: 0.012,
  rippleRough: 0.006,
  /** Tiempo mínimo con un patrón antes de cambiar a uno más rápido (s). */
  hold: 2,
  /** Recuperación: inclinación (rad) o margen (m) que la disparan, y lo que hay que alcanzar para salir. */
  recoverTilt: deg(20),
  recoverMargin: 0,
  stableTilt: deg(8),
  stableMargin: 0.02,
  /** Reflejo de borde: retroceso (s, m/s) y bloqueo del sentido (s). */
  backOff: 1.2,
  /** Desnivel que el láser considera acantilado (m): más de lo que baja una pata buscando suelo. */
  cliff: 0.035,
  backSpeed: 0.04,
  block: 3,
} as const;

export type SupervisorStage = 'normal' | 'borde' | 'recuperación';

export interface SupervisorOutput {
  cmd: Command;
  pattern: PatternId;
  /** Ajuste de postura sobre la del modo (m). */
  heightDelta: number;
  spreadDelta: number;
  stage: SupervisorStage;
  /** Margen de estabilidad (m), inclinación del IMU (rad), rugosidad (m) y giro medido (rad/s). */
  margin: number;
  tilt: number | null;
  roughness: number;
  yawRate: number | null;
  faults: Diagnostic[];
  /** Por qué ese patrón (en texto). */
  why: string;
}

const RANK: Record<PatternId, number> = { tripode: 0, ondulada: 1, onda: 2 };

export class LocomotionSupervisor {
  private pattern: PatternId = 'tripode';
  private since = -Infinity;
  private stage: SupervisorStage = 'normal';
  private stageUntil = 0;
  private stableSince: number | null = null;
  private blockedSign = 0;
  private blockedUntil = 0;
  private heights: { t: number; h: number }[] = [];
  private lossAt = -Infinity;
  private yaws: { t: number; yaw: number }[] = [];
  private slipSince: number | null = null;
  private unstableSince: number | null = null;
  private lastSign = 1;
  private cliffSeen = 0;

  /** `auto`: elige el patrón; si no, usa `fixed`. */
  constructor(
    public auto = true,
    public fixed: PatternId = 'tripode',
  ) {}

  /**
   * Un ciclo (20 Hz). `requested`: lo que pide el controlador; `s`: el estado de la simulación,
   * del que SOLO se usan las lecturas de los sensores (a través de `frame`), las órdenes de los
   * servos, la fase y la adaptación de las patas (lo que sabe el propio robot).
   */
  update(frame: SensorFrame, s: SpiderState, requested: Command, gait: GaitParams): SupervisorOutput {
    const t = frame.t;
    const faults: Diagnostic[] = [];
    const tilt = tiltOf(frame, HEXAPOD_SENSORS);
    const att = attitudeOf(frame, HEXAPOD_SENSORS);

    // 1. Margen con los pies que tocan (interruptores) en la posición que dan los ángulos mandados.
    const feet: Vec3[] = [];
    for (const r of frame.readings)
      if (r.kind === 'contact' && r.touching) {
        const leg = Number(r.sensor.slice(4));
        const [c, f, tb] = s.servos[leg].map((x) => x.command);
        feet.push(forwardLeg(leg, { coxa: c, femur: f, tibia: tb }));
      }
    const margin = stabilityMargin(feet, att);

    // Rugosidad: σ de la altura del terreno delante en los últimos 2 s.
    const a = senseAhead(frame, HEXAPOD_SENSORS, hexapodStatus(s, 'normal'));
    if (a.height != null) this.heights.push({ t, h: a.height });
    while (this.heights.length && this.heights[0].t < t - 2) this.heights.shift();
    const hm = this.heights.reduce((x, y) => x + y.h, 0) / (this.heights.length || 1);
    const roughness = this.heights.length > 5 ? Math.sqrt(this.heights.reduce((x, y) => x + (y.h - hm) ** 2, 0) / this.heights.length) : 0;

    // Giro medido por el IMU (rad/s) en el último segundo, frente al pedido.
    let yawRate: number | null = null;
    if (att) {
      const f = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(att.x, att.y, att.z, att.w));
      this.yaws.push({ t, yaw: Math.atan2(-f.z, f.x) });
      while (this.yaws.length && this.yaws[0].t < t - 1) this.yaws.shift();
      if (this.yaws.length > 5) {
        let total = 0;
        for (let i = 1; i < this.yaws.length; i++) total += Math.atan2(Math.sin(this.yaws[i].yaw - this.yaws[i - 1].yaw), Math.cos(this.yaws[i].yaw - this.yaws[i - 1].yaw));
        yawRate = total / (this.yaws[this.yaws.length - 1].t - this.yaws[0].t);
      }
    }
    if (yawRate != null && Math.abs(requested.turn) > 0.2 && Math.abs(yawRate) < 0.4 * Math.abs(requested.turn)) {
      this.slipSince ??= t;
      if (t - this.slipSince > 1)
        faults.push({ level: 'aviso', subsystem: 'locomoción', message: `deslizamiento en el giro: pide ${Math.round(requested.turn * 57.3)}°/s y gira ${Math.round(yawRate * 57.3)}°/s` });
    } else this.slipSince = null;

    // Pérdidas de apoyo (adaptación de las patas).
    const lost = s.adaptive?.supportLost ?? [false, false, false, false, false, false];
    if (lost.some(Boolean)) {
      this.lossAt = t;
      faults.push({ level: 'aviso', subsystem: 'locomoción', message: `pérdida de apoyo en ${lost.map((l, i) => (l ? i : -1)).filter((i) => i >= 0).join(', ')}: no hay suelo al alcance de la pata` });
    }

    let cmd: Command = { ...requested };
    let heightDelta = 0, spreadDelta = 0;

    // 3. Recuperación de estabilidad (con al menos 3 pies tocando, para no confundirla con el vuelo de un trípode).
    // Un margen negativo durante un instante es normal andando (el apoyo cambia); solo cuenta si
    // dura 0,3 s. La inclinación excesiva cuenta en el acto.
    const outside = feet.length >= 3 && margin < SUPERVISOR.recoverMargin;
    this.unstableSince = outside ? (this.unstableSince ?? t) : null;
    const unstable = (tilt != null && tilt > SUPERVISOR.recoverTilt) || (this.unstableSince != null && t - this.unstableSince > 0.3);
    if (Math.sign(requested.vx) !== 0) this.lastSign = Math.sign(requested.vx);
    if (this.stage !== 'recuperación' && unstable) {
      this.stage = 'recuperación';
      this.stableSince = null;
    }
    if (this.stage === 'recuperación') {
      const stable = (tilt ?? 0) < SUPERVISOR.stableTilt && margin > SUPERVISOR.stableMargin;
      this.stableSince = stable ? (this.stableSince ?? t) : null;
      if (this.stableSince != null && t - this.stableSince > 1) this.stage = 'normal';
      else {
        faults.push({ level: 'fallo', subsystem: 'estabilidad', message: `recuperando: inclinación ${tilt == null ? '—' : Math.round(tilt * 57.3)}°, margen ${(margin * 100).toFixed(1)} cm` });
        // Si viene de perder el apoyo, se aleja del peligro despacio; si no, se queda quieto.
        const away = t - this.lossAt < 3 ? -this.lastSign * 0.03 : 0;
        if (away !== 0) {
          this.blockedSign = this.lastSign;
          this.blockedUntil = t + SUPERVISOR.block;
        }
        return this.out({ vx: away, vy: 0, turn: 0 }, 'onda', -0.015, 0.015, margin, tilt, roughness, yawRate, faults, away ? 'recuperando la estabilidad: se aleja del borde con el cuerpo bajo' : 'recuperando la estabilidad: cuerpo bajo y patas abiertas');
      }
    }

    // 2a. Acantilado visto por el láser (solo hacia delante: es hacia donde mira).
    this.cliffSeen = requested.vx > 0 && a.height != null && a.height < -SUPERVISOR.cliff ? this.cliffSeen + 1 : 0;
    if (this.cliffSeen >= 2 && !(this.blockedSign > 0 && t < this.blockedUntil)) {
      this.blockedSign = 1;
      this.blockedUntil = t + SUPERVISOR.block;
      faults.push({ level: 'aviso', subsystem: 'locomoción', message: `acantilado delante: el suelo baja ${(-(a.height ?? 0) * 100).toFixed(1)} cm, más de lo que alcanza una pata` });
    }
    // 2b. Reflejo de borde: una pata del lado hacia el que avanza se ha quedado sin suelo.
    const sign = Math.sign(requested.vx);
    const leading = sign > 0 ? [0, 3] : sign < 0 ? [2, 5] : [];
    if (this.stage !== 'borde' && leading.some((l) => lost[l])) {
      this.stage = 'borde';
      this.stageUntil = t + SUPERVISOR.backOff;
      this.blockedSign = sign;
      this.blockedUntil = t + SUPERVISOR.backOff + SUPERVISOR.block;
    }
    if (this.stage === 'borde') {
      if (t < this.stageUntil) {
        faults.push({ level: 'aviso', subsystem: 'locomoción', message: 'borde: retrocede' });
        return this.out({ vx: -this.blockedSign * SUPERVISOR.backSpeed, vy: 0, turn: 0 }, 'onda', 0, 0, margin, tilt, roughness, yawRate, faults, 'borde detectado: retrocede con la onda');
      }
      this.stage = 'normal';
    }
    if (this.blockedSign !== 0 && t < this.blockedUntil && Math.sign(cmd.vx) === this.blockedSign) {
      cmd = { ...cmd, vx: 0 };
      faults.push({ level: 'aviso', subsystem: 'locomoción', message: 'no avanza hacia el borde: puede girar o ir en otro sentido' });
    }

    // 4. Patrón de marcha.
    let pattern: PatternId = this.fixed;
    let why = 'patrón elegido a mano';
    if (this.auto) {
      const recentLoss = t - this.lossAt < 3;
      let want: PatternId = 'tripode';
      why = 'terreno llano y estable: trípode (el más rápido)';
      if ((tilt ?? 0) > SUPERVISOR.waveTilt || (feet.length >= 3 && margin < SUPERVISOR.waveMargin) || recentLoss || roughness > SUPERVISOR.waveRough) {
        want = 'onda';
        why = recentLoss ? 'pérdida de apoyo reciente: onda' : (tilt ?? 0) > SUPERVISOR.waveTilt ? `pendiente de ${Math.round((tilt ?? 0) * 57.3)}°: onda` : roughness > SUPERVISOR.waveRough ? 'terreno muy irregular: onda' : 'poco margen de estabilidad: onda';
      } else if ((tilt ?? 0) > SUPERVISOR.rippleTilt || (feet.length >= 3 && margin < SUPERVISOR.rippleMargin) || roughness > SUPERVISOR.rippleRough) {
        want = 'ondulada';
        why = (tilt ?? 0) > SUPERVISOR.rippleTilt ? `pendiente de ${Math.round((tilt ?? 0) * 57.3)}°: ondulada` : roughness > SUPERVISOR.rippleRough ? 'terreno irregular: ondulada' : 'margen justo: ondulada';
      }
      // Más estable: en el acto. Más rápido: solo tras `hold` segundos con el actual.
      if (RANK[want] > RANK[this.pattern] || (RANK[want] < RANK[this.pattern] && t - this.since >= SUPERVISOR.hold)) {
        this.pattern = want;
        this.since = t;
      }
      pattern = this.pattern;
    }
    // La velocidad no puede pasar de la que admite el patrón (el paso tiene que caber en el alcance).
    const limit = pattern === 'tripode' ? Infinity : pattern === 'ondulada' ? 0.06 : 0.04;
    const scale = Math.min(1, limit / Math.max(1e-9, Math.hypot(cmd.vx, cmd.vy ?? 0)));
    cmd = { ...cmd, vx: cmd.vx * scale, vy: (cmd.vy ?? 0) * scale };
    void gait;
    return this.out(cmd, pattern, heightDelta, spreadDelta, margin, tilt, roughness, yawRate, faults, why);
  }

  private out(cmd: Command, pattern: PatternId, heightDelta: number, spreadDelta: number, margin: number, tilt: number | null, roughness: number, yawRate: number | null, faults: Diagnostic[], why: string): SupervisorOutput {
    return { cmd, pattern, heightDelta, spreadDelta, stage: this.stage, margin, tilt, roughness, yawRate, faults, why };
  }
}

/** Aplica la salida del supervisor a la marcha del modo: patrón y postura. */
export function supervisedGait(base: GaitParams, o: SupervisorOutput): GaitParams {
  return { ...base, pattern: o.pattern, height: base.height + o.heightDelta, spread: base.spread + o.spreadDelta };
}
