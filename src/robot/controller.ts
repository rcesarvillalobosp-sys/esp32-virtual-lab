/**
 * Lo que decide el ESP32 del robot araña en cada ciclo de control (20 Hz): la orden de marcha
 * (velocidad y giro) a partir de los ojos y del modo.
 *
 * Dos controladores:
 * - `explore`: reglas fijas escritas a mano (no es IA). Es la referencia con la que se compara.
 * - `SpiderAI`: decide la marcha o rodear con un modelo aprendido de pruebas en la física (ai.ts),
 *   a través del núcleo de inteligencia reutilizable (src/robotics/core).
 */
import type { RobotCapabilities } from '../robotics/core/contracts';
import { ObstacleNegotiator, type NegotiatorStage } from '../robotics/core/decision/obstacle';
import { tiltOf } from '../robotics/core/perception/terrainAhead';
import { HEXAPOD_SENSORS, hexapodCapabilities, hexapodFrame, hexapodNegotiatorConfig, hexapodStatus } from '../robotics/platforms/hexapod/platform';
import type { AiDecision, Choice, SpiderModel } from './ai';
import type { Command, GaitMode } from './spider';
import type { SpiderState } from './world';

export type ControlMode = 'parado' | 'manual' | 'explorar' | 'ia' | 'firmware';

/** Distancias de decisión de «explorar» (m). */
export const EXPLORE = {
  /** Por debajo, se para y gira hacia el lado más libre. */
  near: 0.25,
  /** Por debajo, avanza despacio y se va abriendo hacia el lado más libre. */
  caution: 0.5,
  speed: 0.08,
  turn: 0.7,
} as const;

/** Lo que el controlador ha decidido y por qué (para enseñarlo). */
export interface Decision {
  cmd: Command;
  reason: string;
}

/**
 * Reglas de «explorar» con los dos HC-SR04 (izquierdo y derecho):
 * - nada cerca (> 50 cm o sin eco): adelante;
 * - algo entre 25 y 50 cm: adelante despacio, girando hacia el ojo que ve más lejos;
 * - algo a menos de 25 cm: parar y girar en el sitio hacia el lado más libre;
 * - volcado: parar.
 */
/**
 * Memoria del giro: el lado elegido se mantiene hasta que el camino está despejado. Sin ella, con
 * el obstáculo justo delante los dos ojos miden casi lo mismo, el lado cambia en cada ciclo y el
 * robot se queda temblando sin girar.
 */
export interface TurnMemory {
  side: number;
}

export function explore(s: SpiderState, mem: TurnMemory = { side: 0 }): Decision {
  // Vuelco según el IMU (no según la verdad del simulador).
  const tilt = tiltOf(hexapodFrame(s), HEXAPOD_SENSORS);
  if (tilt != null && tilt > Math.PI / 2.5) return { cmd: { vx: 0, turn: 0 }, reason: 'volcado (según el IMU): parado' };
  const far = 4;
  const [l, r] = s.eyes.map((e) => e.distance ?? far);
  const min = Math.min(l, r);
  // turn > 0 gira a la izquierda: hacia el ojo izquierdo si ve más lejos (el lado se mantiene).
  if (mem.side === 0 || min > EXPLORE.caution) mem.side = l >= r ? 1 : -1;
  const side = mem.side;
  const sideName = side > 0 ? 'izquierda' : 'derecha';
  if (min < EXPLORE.near) return { cmd: { vx: 0, turn: side * EXPLORE.turn }, reason: `obstáculo a ${Math.round(min * 100)} cm: gira a la ${sideName}` };
  if (min < EXPLORE.caution)
    return {
      cmd: { vx: EXPLORE.speed / 2, turn: side * EXPLORE.turn * 0.5 },
      reason: `algo a ${Math.round(min * 100)} cm: despacio, abriéndose a la ${sideName}`,
    };
  return { cmd: { vx: EXPLORE.speed, turn: 0 }, reason: 'camino libre: adelante' };
}

/* ───────────── IA ───────────── */

export interface AiStep extends Decision {
  gait: GaitMode;
  /** Lo que está haciendo y lo que percibe, para enseñarlo. */
  stage: NegotiatorStage;
  sensed: number;
  /** Última decisión del modelo (probabilidades y utilidades), si la hay. */
  last: (AiDecision & { sensed: number }) | null;
}

/**
 * El controlador con IA del hexápodo: el negociador de obstáculos del NÚCLEO
 * (src/robotics/core/decision/obstacle.ts), que no sabe que el robot tiene patas, conectado a la
 * plataforma hexápodo (sensores, apoyos y capacidades con los modos aprendidos).
 *
 * Mantiene la interfaz de antes (`step(state)` → orden, marcha, etapa y última decisión) para la
 * vista, la comparación y las pruebas.
 */
export class SpiderAI {
  readonly capabilities: RobotCapabilities;
  private core: ObstacleNegotiator;

  constructor(readonly model: SpiderModel) {
    this.capabilities = hexapodCapabilities(model);
    this.core = new ObstacleNegotiator(HEXAPOD_SENSORS, this.capabilities, hexapodNegotiatorConfig(this.capabilities));
  }

  step(s: SpiderState): AiStep {
    const r = this.core.step(hexapodFrame(s), hexapodStatus(s, 'normal'));
    return {
      cmd: { vx: r.command.vx, turn: r.command.turn },
      reason: r.reason,
      gait: r.command.mode as GaitMode,
      stage: r.stage,
      sensed: r.sensed,
      last: r.last
        ? { choice: r.last.choice as Choice, p: r.last.p as AiDecision['p'], utility: r.last.utility as AiDecision['utility'], sensed: r.last.sensed }
        : null,
    };
  }
}
