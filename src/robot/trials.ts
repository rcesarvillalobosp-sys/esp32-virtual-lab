/**
 * Pruebas en la física para entrenar y evaluar la IA del robot araña. Cada prueba pone un
 * obstáculo (un bloque de altura dada que ocupa todo el ancho del paso) delante del robot y lo
 * hace andar con una marcha. Se guarda lo que el robot habría percibido (la altura estimada con
 * el VL53L0X) y si llegó al otro lado.
 */
import { Approach, LOOK_SPEED } from './perception';
import { GAITS, type GaitMode } from './spider';
import { SpiderSim, type TerrainPiece } from './world';

export interface Trial {
  /** Altura real del obstáculo (m): solo para el informe, la IA no la ve. */
  height: number;
  /** Altura que estimó el robot con el sensor de suelo al acercarse (m): la entrada de la IA. */
  sensed: number;
  gait: GaitMode;
  /** Llegó arriba (el centro del cuerpo 25 cm más allá del canto) sin volcar. */
  success: boolean;
  /** Fracción media de servos saturados durante la prueba (esfuerzo). */
  saturation: number;
  /** Segundos hasta cruzar (o la duración de la prueba si no cruzó). */
  time: number;
}

/** Obstáculo de prueba: un bloque de 44 × 80 cm con el canto delantero en x = 0,56 m. */
export const TRIAL_EDGE = 0.56;
/** El bloque de prueba (madera) de altura `height`: 44 cm de fondo y 80 cm de ancho, canto en TRIAL_EDGE. */
export function trialBlock(height: number): TerrainPiece {
  return { kind: 'box', name: 'bloque', pos: { x: TRIAL_EDGE + 0.22, y: height / 2, z: 0 }, half: { x: 0.22, y: height / 2, z: 0.4 }, surface: 'obstaculo' };
}

/** Pseudoaleatorio con semilla. */
export function rand(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

/** Una prueba: obstáculo de altura `height`, marcha `gait`, posición y rumbo de salida algo al azar. */
export function runTrial(height: number, gait: GaitMode, seed: number, seconds = 9): Trial {
  const r = rand(seed);
  const sim = new SpiderSim({ x: 0.3, z: (r() - 0.5) * 0.2, yaw: (r() - 0.5) * 0.3, seed });
  sim.addPiece(trialBlock(height));
  // Se acerca como lo haría el robot: marcha normal y, si ve algo de ≥ 2,5 cm, el cuerpo alto para
  // mirar. Al llegar al punto de decidir, cambia a la marcha que se está probando.
  sim.gait = { ...GAITS.normal.params };
  sim.run(1);
  sim.cmd = { vx: 0.08, turn: 0 };
  const approach = new Approach();
  let sensed = 0,
    decided = false;
  let sat = 0,
    n = 0,
    crossed = -1;
  for (let i = 0; i < seconds * 240; i++) {
    sim.step();
    if (i % 12) continue;
    const s = sim.state();
    if (!decided) {
      const r = approach.update(s, sim.cmd.vx);
      if (r.look) {
        // Mirando: cuerpo alto y despacio, para tener tiempo de ver antes de llegar.
        sim.gait = { ...GAITS.terreno.params };
        sim.cmd = { vx: LOOK_SPEED, turn: 0 };
      }
      if (r.decideNow) {
        decided = true;
        sensed = r.sensed;
        sim.gait = { ...GAITS[gait].params };
        sim.cmd = { vx: 0.08, turn: 0 };
      }
    }
    sat += s.servos.flat().filter((x) => x.saturated).length / 18;
    n++;
    if (crossed < 0 && s.body.p.x > TRIAL_EDGE + 0.25 && !s.flipped) crossed = s.t - 1;
  }
  const end = sim.state();
  sim.dispose();
  return {
    height,
    sensed,
    gait,
    success: crossed >= 0 && !end.flipped,
    saturation: sat / n,
    time: crossed >= 0 ? crossed : seconds,
  };
}
