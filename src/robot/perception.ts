/**
 * Percepción del robot araña: adaptador sobre la percepción del núcleo
 * (src/robotics/core/perception/terrainAhead.ts).
 *
 * El cálculo vive en el núcleo y no sabe que el robot tiene patas: recibe las lecturas de los
 * sensores (`hexapodFrame`) y los apoyos que el robot cree tener (`hexapodStatus`, con los
 * ángulos que ha mandado y la fase de la marcha). Este archivo conserva la interfaz de antes
 * (`senseAhead(state)`, `Approach.update(state, vx)`) para el entrenamiento, la comparación y la vista.
 */
import { Approach as CoreApproach, senseAhead as coreSenseAhead, TerrainMemory, type Ahead } from '../robotics/core/perception/terrainAhead';
import { HEXAPOD_SENSORS, hexapodFrame, hexapodStatus } from '../robotics/platforms/hexapod/platform';
import type { SpiderState } from './world';

export { TerrainMemory, type Ahead };

/** Altura del terreno delante con los datos de a bordo (ver el núcleo). */
export function senseAhead(s: SpiderState): Ahead {
  return coreSenseAhead(hexapodFrame(s), HEXAPOD_SENSORS, hexapodStatus(s, 'normal'));
}

/** Altura vista a partir de la cual el robot levanta el cuerpo para mirar mejor (m). */
export const LOOK_AT = 0.03;
/** Altura a partir de la cual el láser marca el canto de un obstáculo (m): el ruido en llano llega a ≈ 1,3 cm. */
export const EDGE_AT = 0.015;
/** Distancia del centro del cuerpo al obstáculo a la que decide (m): los pies delanteros van ≈ 16 cm por delante. */
export const DECIDE_AT = 0.19;
/** Velocidad mientras mira (m/s): despacio, para ver antes de llegar. */
export const LOOK_SPEED = 0.03;

export type { ApproachPhase } from '../robotics/core/perception/terrainAhead';

/** El acercamiento del núcleo con la configuración del hexápodo, alimentado con el estado de la simulación. */
export class Approach {
  private core = new CoreApproach({ lookAt: LOOK_AT, edgeAt: EDGE_AT, decideAt: DECIDE_AT, settle: 0.4 });
  get phase() {
    return this.core.phase;
  }
  get edge() {
    return this.core.edge;
  }
  get decidedWith() {
    return this.core.decidedWith;
  }
  update(s: SpiderState, vx: number) {
    return this.core.update(s.t, senseAhead(s), vx);
  }
  reset() {
    this.core.reset();
  }
}
