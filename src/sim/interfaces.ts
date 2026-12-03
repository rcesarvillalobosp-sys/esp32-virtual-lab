/**
 * Contratos de los motores de simulación. En la Fase 1 NO hay implementación: la interfaz
 * existe para que la escena, el store y los futuros motores se desarrollen por separado.
 * Ningún componente de la UI debe mostrar resultados eléctricos que no salgan de aquí.
 */
import type { Netlist } from '../core/netlist';
import type { CircuitDoc, TerminalRef } from '../core/types';

export type SimulationMode =
  /** Solucionador eléctrico propio (MNA) sobre la netlist. Fase 2. */
  | 'electrical'
  /** Firmware real ejecutándose en un simulador compatible (QEMU, Wokwi). Fase 3. */
  | 'firmware'
  /** Placa física conectada por USB (Web Serial o agente local). Fase 7. */
  | 'hardware';

export interface NodeSolution {
  /** Tensión de cada nodo respecto a GND (V). */
  voltages: Map<string, number>;
  /** Corriente por cada terminal de componente (A, positiva entrando al componente). */
  currents: Map<string, number>;
  /** Potencia disipada por instancia (W). */
  power: Map<string, number>;
  converged: boolean;
  iterations: number;
}

export interface ElectricalEngine {
  readonly id: string;
  /** Análisis de punto de operación DC. */
  solveDC(doc: CircuitDoc, netlist: Netlist): NodeSolution;
  /** Análisis transitorio con paso fijo (integración trapezoidal / Euler implícito). */
  step?(dtSeconds: number): NodeSolution;
}

export type PinLevel = 0 | 1 | 'z';

export interface FirmwareEvents {
  onGpio(pin: number, level: PinLevel): void;
  onPwm(pin: number, dutyCycle: number, frequencyHz: number): void;
  onSerial(port: number, data: Uint8Array): void;
  onState(state: 'booting' | 'running' | 'stopped' | 'crashed', detail?: string): void;
}

export interface FirmwareAdapter {
  readonly id: 'qemu-esp32' | 'wokwi' | 'hardware-webserial' | (string & {});
  readonly label: string;
  /** Periféricos que este adaptador soporta realmente; el resto se marca como limitado. */
  readonly capabilities: ReadonlySet<'gpio' | 'adc' | 'pwm' | 'uart' | 'i2c' | 'spi' | 'wifi' | 'dac'>;
  load(firmware: Uint8Array, board: string): Promise<void>;
  start(events: FirmwareEvents): Promise<void>;
  stop(): Promise<void>;
  reset(): Promise<void>;
  /** Tensión analógica aplicada a un pin (ADC), calculada por el motor eléctrico. */
  setAnalogInput(pin: number, volts: number): void;
  setDigitalInput(pin: number, level: PinLevel): void;
  writeSerial(port: number, data: Uint8Array): void;
}

/** Vínculo entre un pin físico del documento y el número de GPIO del firmware. */
export interface PinBinding {
  terminal: TerminalRef;
  gpio: number;
}
