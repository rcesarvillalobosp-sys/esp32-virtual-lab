/**
 * Energía de Proteo: batería, consumo eléctrico de cada motor y su temperatura.
 *
 * - **Motor:** la corriente de fase sale del par, I = τ / (kt·N). La potencia que pide al bus es
 *   la mecánica más las pérdidas en el cobre, P = τ·ω + I²·R. Si τ·ω < 0 el motor frena y
 *   devuelve energía al bus (regeneración). Las pérdidas en el cobre calientan el bobinado.
 * - **Temperatura:** un modelo térmico de primer orden por motor, C·dT/dt = P_pérdidas −
 *   (T − T_amb)/R_th. R_th se elige para que, con el par continuo de la clase, el bobinado se
 *   quede justo en T_máx (100 °C con 25 °C de ambiente). La constante de tiempo es de minutos.
 * - **Protección:** desde 90 °C el driver recorta el par pico hacia el continuo (a 100 °C solo
 *   queda el continuo), como hacen los drivers reales.
 * - **Batería:** 6S de iones de litio, 8 Ah. Tensión = tensión en vacío según la carga − I·R_int.
 *   La tensión limita la velocidad en vacío de los motores (proporcional a la tensión).
 * - **Consumo fijo:** computadora (15 W), ESP32 y su electrónica (2 W) y los 24 drivers en reposo
 *   (0,4 W cada uno). Los sensores de la Fase 10 añadirán el suyo.
 *
 * Los valores son de la clase de componentes del diseño (docs/robotica/proteo/fase1-diseno.md),
 * no de un modelo comercial medido.
 */
import { ACTUATORS, type ActuatorClass } from './model';

export const AMBIENT = 25;
export const T_MAX = 100;
/** Desde esta temperatura el driver recorta el par pico. */
export const T_DERATE = 90;

/** Resistencia de fase equivalente (Ω) y constante de tiempo térmica (s) de cada clase. */
const ELECTRIC: Record<ActuatorClass, { R: number; tauTh: number }> = {
  G: { R: 0.18, tauTh: 300 },
  M: { R: 0.25, tauTh: 240 },
  P: { R: 0.35, tauTh: 200 },
  S: { R: 2.0, tauTh: 150 },
  R: { R: 0.3, tauTh: 240 },
};

export interface MotorElectric {
  R: number;
  /** Resistencia térmica (K/W) y capacidad térmica (J/K). */
  Rth: number;
  Cth: number;
}

/** Parámetros eléctricos y térmicos de una clase. */
export function electric(cls: ActuatorClass): MotorElectric {
  const a = ACTUATORS[cls];
  const { R, tauTh } = ELECTRIC[cls];
  const iCont = a.continuous / (a.kt * a.ratio);
  const Rth = (T_MAX - AMBIENT) / (iCont * iCont * R);
  return { R, Rth, Cth: tauTh / Rth };
}

/** Fracción del par por encima del continuo que el driver deja usar a esta temperatura. */
export function thermalFactor(temp: number) {
  return Math.max(0, Math.min(1, (T_MAX - temp) / (T_MAX - T_DERATE)));
}

/* ───────────── Batería ───────────── */

export const BATTERY = {
  cells: 6,
  capacityAh: 8,
  /** Resistencia interna del paquete (Ω). */
  rInt: 0.05,
  nominal: 22.2,
  /** Por debajo de esta tensión por celda el sistema de gestión corta (protección). */
  cutoffCell: 3.0,
};

/** Tensión en vacío por celda según el estado de carga (curva típica de una celda NMC). */
const OCV: [number, number][] = [
  [0, 3.0],
  [0.05, 3.3],
  [0.1, 3.45],
  [0.2, 3.55],
  [0.4, 3.68],
  [0.6, 3.8],
  [0.8, 3.95],
  [0.9, 4.05],
  [1, 4.2],
];

export function ocvCell(soc: number) {
  const s = Math.max(0, Math.min(1, soc));
  for (let i = 1; i < OCV.length; i++) {
    if (s <= OCV[i][0]) {
      const [a, va] = OCV[i - 1],
        [b, vb] = OCV[i];
      return va + ((s - a) / (b - a)) * (vb - va);
    }
  }
  return OCV[OCV.length - 1][1];
}

/** Consumo fijo de la electrónica (W). */
export const BASE_LOAD = { computadora: 15, esp32: 2, drivers: 24 * 0.4 };
export const BASE_POWER = BASE_LOAD.computadora + BASE_LOAD.esp32 + BASE_LOAD.drivers;

export interface BatteryState {
  soc: number;
  voltage: number;
  current: number;
  /** Potencia que sale de la batería (W; negativa si se carga por regeneración). */
  power: number;
  /** Energía gastada desde el arranque (Wh). */
  usedWh: number;
  /** El sistema de gestión ha cortado por tensión baja. */
  cutoff: boolean;
}

export class Battery {
  readonly s: BatteryState;
  constructor(soc = 0.9) {
    const v = ocvCell(soc) * BATTERY.cells;
    this.s = { soc, voltage: v, current: 0, power: 0, usedWh: 0, cutoff: false };
  }

  /**
   * Entrega la potencia `p` (W) durante `dt`. Resuelve la corriente con la tensión en carga:
   * p = (V₀ − I·R)·I.
   */
  step(p: number, dt: number) {
    const s = this.s;
    const v0 = ocvCell(s.soc) * BATTERY.cells;
    const R = BATTERY.rInt;
    // I = (V₀ − √(V₀² − 4·R·p)) / (2R); si la potencia pedida es imposible, la máxima (V₀/2R).
    const disc = v0 * v0 - 4 * R * p;
    const I = disc > 0 ? (v0 - Math.sqrt(disc)) / (2 * R) : v0 / (2 * R);
    s.current = I;
    s.voltage = v0 - I * R;
    s.power = s.voltage * I;
    s.soc = Math.max(0, Math.min(1, s.soc - (I * dt) / 3600 / BATTERY.capacityAh));
    s.usedWh += (s.power * dt) / 3600;
    if (s.voltage < BATTERY.cutoffCell * BATTERY.cells) s.cutoff = true;
  }

  /** Relación entre la tensión actual y la nominal: escala la velocidad en vacío de los motores. */
  speedScale() {
    return this.s.voltage / BATTERY.nominal;
  }
}
