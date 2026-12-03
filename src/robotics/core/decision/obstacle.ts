/**
 * Negociación de obstáculos, independiente de la plataforma: decide cómo superar lo que hay
 * delante con los modos de locomoción que la plataforma declara (o rodearlo).
 *
 * Cada ciclo (20 Hz):
 * - Si el sensor de actitud (IMU) dice que ha volcado, para. No usa la verdad del simulador.
 * - Si un sensor de obstáculos (roles 'obstacle-left'/'obstacle-right') ve algo cerca, gira hacia
 *   el lado más libre y mantiene ese lado hasta que el camino está despejado.
 * - Avanzando, vigila el suelo (`Approach`). Si ve algo, pide el modo de cuerpo más alto para
 *   mirarlo y va despacio.
 * - Cerca del obstáculo elige el modo de más utilidad:
 *   - cada modo: P(pasa | altura vista) − peso · esfuerzo;
 *   - rodear: un valor fijo.
 * - Cruzando con un modo distinto del habitual, lo mantiene hasta haber avanzado lo bastante
 *   (odometría). Rodeando, retrocede y gira 90°.
 */
import type { LocomotionCommand, LocomotionStatus, RobotCapabilities, SensorFrame, SensorSpec } from '../contracts';
import { Approach, rangeOf, senseAhead, sensorWithRole, tiltOf, type ApproachConfig } from '../perception/terrainAhead';

export interface NegotiatorConfig extends ApproachConfig {
  /** Distancia de los sensores de obstáculos a la que gira en el sitio (m). */
  near: number;
  /** A partir de esta distancia el camino se considera despejado y se olvida el lado del giro (m). */
  clear: number;
  /** Velocidad de giro (rad/s). */
  turnRate: number;
  /** Velocidad mientras mira (m/s). */
  lookSpeed: number;
  /** Cuánto pesa el esfuerzo en la utilidad de un modo. */
  effortWeight: number;
  /** Utilidad de rodear (siempre se puede, pero cuesta camino). */
  avoidUtility: number;
  /** Cuánto hay que avanzar tras el canto para dar el obstáculo por cruzado (m). */
  crossedAfter: number;
  /** Inclinación del IMU a partir de la cual se considera volcado (rad). */
  flipTilt: number;
}

export type NegotiatorStage = 'andando' | 'mirando' | 'cruzando' | 'rodeando' | 'pared' | 'volcado';

export interface ModeDecision {
  /** Id del modo elegido, o 'rodear'. */
  choice: string;
  /** P(pasa) por modo. */
  p: Record<string, number>;
  /** Utilidad de cada opción (modos y 'rodear'). */
  utility: Record<string, number>;
  /** Altura vista con la que decidió (m). */
  sensed: number;
}

export interface NegotiatorStep {
  command: LocomotionCommand;
  reason: string;
  stage: NegotiatorStage;
  sensed: number;
  last: ModeDecision | null;
}

/** Decide entre los modos declarados y rodear, para una altura vista. */
export function chooseMode(caps: RobotCapabilities, sensed: number, cfg: Pick<NegotiatorConfig, 'effortWeight' | 'avoidUtility'>): ModeDecision {
  const p: Record<string, number> = {};
  const utility: Record<string, number> = {};
  for (const m of caps.modes) {
    p[m.id] = m.success ? m.success(sensed) : 0;
    utility[m.id] = p[m.id] - cfg.effortWeight * m.effort;
  }
  utility.rodear = cfg.avoidUtility;
  const choice = Object.keys(utility).reduce((a, b) => (utility[b] > utility[a] ? b : a));
  return { choice, p, utility, sensed };
}

export class ObstacleNegotiator {
  private approach: Approach;
  private stage: NegotiatorStage = 'andando';
  private mode: string;
  private until = 0;
  private sensed = 0;
  private last: ModeDecision | null = null;
  private vx: number;
  private side = 0;
  /** Modo habitual (el primero declarado) y modo para mirar (el de cuerpo más alto). */
  readonly baseMode: string;
  readonly lookMode: string;

  constructor(
    readonly sensors: SensorSpec[],
    readonly caps: RobotCapabilities,
    readonly cfg: NegotiatorConfig,
  ) {
    this.approach = new Approach(cfg);
    this.baseMode = caps.modes[0].id;
    this.lookMode = caps.modes.reduce((a, b) => (b.bodyHeight > a.bodyHeight ? b : a)).id;
    this.mode = this.baseMode;
    this.vx = this.cruise();
  }

  private cruise(mode = this.baseMode) {
    return this.caps.modes.find((m) => m.id === mode)!.cruiseSpeed;
  }
  private label(mode: string) {
    return this.caps.modes.find((m) => m.id === mode)?.label ?? mode;
  }

  step(frame: SensorFrame, status: LocomotionStatus): NegotiatorStep {
    const t = frame.t;
    const out = (vx: number, turn: number, reason: string): NegotiatorStep => {
      this.vx = vx;
      return { command: { vx, vy: 0, turn, mode: this.mode }, reason, stage: this.stage, sensed: this.sensed, last: this.last };
    };
    const tilt = tiltOf(frame, this.sensors);
    if (tilt != null && tilt > this.cfg.flipTilt) {
      this.stage = 'volcado';
      return out(0, 0, `volcado (el IMU mide ${Math.round((tilt * 180) / Math.PI)}°): parado`);
    }
    const ahead = () => senseAhead(frame, this.sensors, status);

    if (this.stage === 'rodeando') {
      if (t < this.until - 2.3) return out(-0.05, 0, 'rodeando: retrocede un poco');
      if (t < this.until) return out(0, this.cfg.turnRate, 'rodeando: gira 90° para evitarlo');
      this.reset();
    }
    if (this.stage === 'cruzando') {
      this.approach.update(t, ahead(), this.vx);
      const passed = (this.approach.edge ?? 0) < -this.cfg.crossedAfter;
      if (!passed && t < this.until) return out(this.cruise(), 0, `cruzando con el modo «${this.label(this.mode)}»`);
      this.reset();
    }

    // Obstáculos que ven los sensores de obstáculos (paredes, cosas altas).
    const far = 4;
    const l = rangeOf(frame, sensorWithRole(this.sensors, 'obstacle-left')?.id) ?? far;
    const r = rangeOf(frame, sensorWithRole(this.sensors, 'obstacle-right')?.id) ?? far;
    if (Math.min(l, r) < this.cfg.near) {
      this.approach.reset();
      this.stage = 'pared';
      this.mode = this.baseMode;
      if (this.side === 0) this.side = l >= r ? 1 : -1;
      return out(0, this.side * this.cfg.turnRate, `los sensores de obstáculos ven algo a ${Math.round(Math.min(l, r) * 100)} cm: gira`);
    }
    if (this.stage === 'pared') this.stage = 'andando';
    if (Math.min(l, r) > this.cfg.clear) this.side = 0;

    const a = this.approach.update(t, ahead(), this.vx);
    this.sensed = a.sensed;
    if (a.decideNow) {
      const d = chooseMode(this.caps, a.sensed, this.cfg);
      this.last = d;
      const cm = (a.sensed * 100).toFixed(1);
      if (d.choice === 'rodear') {
        this.stage = 'rodeando';
        this.mode = this.baseMode;
        this.until = t + 1 + 2.3;
        return out(-0.05, 0, `obstáculo de ≈ ${cm} cm: ningún modo lo pasa con seguridad, lo rodea`);
      }
      if (d.choice === this.baseMode) {
        // Con el modo habitual no hay nada que mantener: sigue con los sensores de obstáculos atentos.
        this.reset();
        return out(this.cruise(), 0, `obstáculo de ≈ ${cm} cm: sigue con el modo «${this.label(d.choice)}» (P = ${Math.round(d.p[d.choice] * 100)} %)`);
      }
      this.stage = 'cruzando';
      this.mode = d.choice;
      this.until = t + 10;
      return out(this.cruise(), 0, `obstáculo de ≈ ${cm} cm: elige «${this.label(d.choice)}» (P = ${Math.round(d.p[d.choice] * 100)} %)`);
    }
    if (a.look) {
      this.stage = 'mirando';
      this.mode = this.lookMode;
      return out(
        this.cfg.lookSpeed,
        0,
        `ve algo de ≥ ${Math.round(this.cfg.lookAt * 100)} cm a ${Math.round((this.approach.edge ?? this.cfg.decideAt) * 100)} cm: postura alta para mirarlo`,
      );
    }
    this.stage = 'andando';
    this.mode = this.baseMode;
    return out(this.cruise(), 0, `suelo libre: adelante con el modo «${this.label(this.baseMode)}»`);
  }

  private reset() {
    this.approach.reset();
    this.stage = 'andando';
    this.mode = this.baseMode;
  }
}
