/**
 * Motores paso a paso en ejecución: aplica a cada 28BYJ-48 los eventos de GPIO (con su instante)
 * de las placas cuyos pines están cableados a sus entradas IN1–IN4, y publica la posición del eje.
 */
import type { Netlist } from '../../core/netlist';
import type { CircuitDoc } from '../../core/types';
import type { PinRuntime } from '../../firmware/esp32Hal';
import { pinIdForGpio } from '../esp32-devkit-v1/electrical';
import { applyCoils, newStepper, shaftAngle, type StepperState } from './track';

export interface StepperView {
  angle: number;
  halfSteps: number;
  missed: number;
  rpm: number;
}

const states = new Map<string, StepperState>();
/** Niveles actuales de los GPIO por placa (para combinar las 4 entradas). */
const levels = new Map<string, Map<number, 0 | 1>>();

const ESP32_GND = 'R14';

/** Entradas de cada paso a paso unidas a GPIO de `board`: gpio → [stepper, canal 0..3][]. */
export function stepperInputs(doc: CircuitDoc, nl: Netlist, board: string) {
  const map = new Map<number, [string, number][]>();
  const boardGnd = nl.netOf.get(`${board}/${ESP32_GND}`);
  for (const id of doc.order) {
    if (doc.instances[id]?.type !== 'stepper-28byj48') continue;
    if (nl.netOf.get(`${id}/gnd`) !== boardGnd) continue; // sin GND común las entradas no tienen referencia
    for (let k = 0; k < 4; k++) {
      const net = nl.netOf.get(`${id}/in${k + 1}`);
      if (!net) continue;
      for (let g = 0; g < 40; g++) {
        const pid = pinIdForGpio(g);
        if (pid && nl.netOf.get(`${board}/${pid}`) === net) map.set(g, [...(map.get(g) ?? []), [id, k]]);
      }
    }
  }
  return map;
}

const levelOf = (s: PinRuntime): 0 | 1 => (s.mode === 'output' ? s.level : s.mode === 'pwm' ? (s.duty >= 0.5 ? 1 : 0) : 0);

/**
 * Procesa un lote de eventos de una placa. `powered(id)` dice si el driver tiene alimentación.
 * Devuelve las vistas de los motores que cambiaron.
 */
export function trackSteppers(
  board: string,
  events: [number, PinRuntime, number][],
  inputs: Map<number, [string, number][]>,
  powered: (id: string) => boolean,
): Map<string, StepperView> {
  const changed = new Map<string, StepperView>();
  if (!inputs.size) return changed;
  let lv = levels.get(board);
  if (!lv) levels.set(board, (lv = new Map()));
  // Cambios a menos de COALESCE_US se tratan como simultáneos: el firmware escribe los pines de
  // uno en uno, pero las bobinas tardan milisegundos en responder (L/R ≈ 0,5 ms).
  const COALESCE_US = 100;
  const pending = new Map<string, number>();
  const flush = (id: string, t: number) => {
    let st = states.get(id);
    if (!st) states.set(id, (st = newStepper()));
    const coils: [boolean, boolean, boolean, boolean] = [false, false, false, false];
    for (const [gpio, list] of inputs) for (const [sid, k] of list) if (sid === id && lv!.get(gpio) === 1) coils[k] = true;
    if (!powered(id)) coils.fill(false);
    applyCoils(st, coils, t);
    st.t = t;
    changed.set(id, { angle: shaftAngle(st), halfSteps: st.halfSteps, missed: st.missed, rpm: st.rpm });
  };
  for (const [g, s, t] of events) {
    for (const [id, t0] of pending) {
      if (t - t0 > COALESCE_US) {
        flush(id, t0);
        pending.delete(id);
      }
    }
    lv.set(g, levelOf(s));
    for (const [id] of inputs.get(g) ?? []) if (!pending.has(id)) pending.set(id, t);
  }
  for (const [id, t0] of pending) flush(id, t0);
  return changed;
}

/** Olvida los motores que ya no están en el documento. */
export function pruneSteppers(doc: CircuitDoc) {
  for (const id of states.keys()) if (!doc.instances[id]) states.delete(id);
}

export function resetBoardLevels(board: string) {
  levels.delete(board);
}
