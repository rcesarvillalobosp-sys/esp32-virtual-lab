/**
 * Banco de la Fase 14: un ensayo físico de cruzar un escalón en un modo. Lo usan el entrenamiento y
 * las pruebas; el robot (la IA) solo ve los rasgos que mide con sus sensores.
 */
import { initPhysics, ProteoSim } from './sim';
import { DIM } from './model';
import { FOUR_SUSP, CORNERS } from './poses';
import { ProteoModes } from './transform';
import { Guard } from './perception';
import { stepOn, type SurfaceId } from './terrain';
import { LIMIT, perceive, type Features, type Mode } from './ai';

export { initPhysics };

export interface Trial extends Features {
  /** Verdad del banco (no la usa la IA). */
  hTrue: number;
  surface: SurfaceId;
  mode: Mode;
  ok: boolean;
  /** s desde que empieza a cruzar hasta que tiene las cuatro ruedas arriba (o el límite). */
  time: number;
  /** Wh gastados en ese tiempo. */
  wh: number;
  fell: boolean;
  /** Algo que no es una rueda tocó el terreno (cuenta como fallo: golpe). */
  touched: boolean;
}


/** Mira 2 s parado y devuelve lo que mide; luego intenta cruzar en `mode` (o solo mira si `mode` es null). */
export function trial(hTrue: number, surface: SurfaceId, mode: Mode | null): { f: Features; r?: Trial; m: ProteoModes; sim: ProteoSim } {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, cameras: true, terrain: stepOn(hTrue, surface) });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  m.guard = new Guard();
  let i = 0;
  const step = () => {
    const t = i / 480;
    m.look(sim.depth);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    i++;
    return t;
  };
  while (i < 2.6 * 480) step();
  const f = perceive(m.guard!);
  if (!mode) return { f, m, sim };
  // A cruzar: sin cámaras ni freno (el freno pararía ante el escalón; aquí se prueba el modo).
  m.guard = null;
  sim.camerasOff();
  const t0 = sim.t,
    wh0 = sim.state().battery.usedWh,
    x0 = sim.state().truth.base.p.x;
  let ok = false,
    fell = false,
    touched = false;
  const up = () => {
    const s = sim.state();
    return CORNERS.every((c) => s.links.get(c)!.p.y > hTrue + DIM.wheelRadius - 0.02) && s.truth.base.p.x > x0 + 0.3;
  };
  if (mode === 'andar') m.toWalk(sim.t);
  while (sim.t - t0 < LIMIT[mode]) {
    if (mode === 'cuatro' || (m.stage === 'andar' && sim.t - t0 > 6)) m.v = 0.3;
    step();
    if (i % 24) continue;
    if (sim.state().contacts.some((c) => c.role !== 'rueda')) touched = true;
    if (m.stage === 'caido' || m.stage === 'levantarse') {
      fell = true;
      break;
    }
    if (up()) {
      ok = !touched;
      break;
    }
  }
  const r: Trial = { ...f, hTrue, surface, mode, ok, fell, touched, time: sim.t - t0, wh: sim.state().battery.usedWh - wh0 };
  return { f, r, m, sim };
}
