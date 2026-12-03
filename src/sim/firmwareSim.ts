/**
 * Simulación en continua con el estado del firmware (módulo puro: lo usan la interfaz y el worker
 * del osciloscopio). Cada pin PWM se resuelve con el circuito en ALTO y en BAJO ponderado por su
 * ciclo de trabajo.
 */
import type { Netlist } from '../core/netlist';
import type { CircuitDoc } from '../core/types';
import { firmwareParams, type FirmwarePin } from '../parts/esp32-devkit-v1/electrical';
import { mergeResults, simulate, type ModelRegistry, type SimResult } from './simulate';

export type FirmwarePins = Record<string, Record<number, FirmwarePin>>;

/** Máximo de pines PWM que se combinan de forma exacta (2^k variantes del circuito). */
const PWM_EXACT = 3;

/**
 * Simula el documento con el estado de los GPIO del firmware. Cada pin PWM se resuelve
 * calculando el circuito con el pin en ALTO y en BAJO y ponderando por su ciclo de trabajo
 * (exacto en continua sin condensadores ni bobinas). A partir del cuarto pin PWM se usa el
 * estado más probable.
 */
export function simulateWithFirmware(doc: CircuitDoc, pins: FirmwarePins, nl: Netlist, models: ModelRegistry): SimResult {
  const boards = Object.entries(pins).filter(([id, p]) => doc.instances[id] && Object.keys(p).length);
  if (!boards.length) return simulate(doc, nl, models);
  const pwm: { id: string; gpio: number; duty: number }[] = [];
  for (const [id, p] of boards)
    for (const [g, s] of Object.entries(p)) if (s.mode === 'pwm') pwm.push({ id, gpio: Number(g), duty: s.duty });
  const exact = pwm.slice(0, PWM_EXACT).filter((p) => p.duty > 0 && p.duty < 1);
  const variants: { sim: SimResult; weight: number }[] = [];
  for (let mask = 0; mask < 1 << exact.length; mask++) {
    let weight = 1;
    const level = new Map<string, 0 | 1>();
    exact.forEach((p, k) => {
      const hi = (mask >> k) & 1;
      weight *= hi ? p.duty : 1 - p.duty;
      level.set(`${p.id}:${p.gpio}`, hi as 0 | 1);
    });
    const instances = { ...doc.instances };
    for (const [id, p] of boards) {
      const inst = instances[id];
      instances[id] = {
        ...inst,
        params: firmwareParams(inst.params, p, (g) => {
          const fixed = level.get(`${id}:${g}`);
          if (fixed !== undefined) return fixed;
          const s = p[g];
          return s?.mode === 'pwm' && s.duty >= 0.5 ? 1 : 0;
        }),
      };
    }
    variants.push({ sim: simulate({ ...doc, instances }, nl, models), weight });
  }
  return mergeResults(variants);
}

