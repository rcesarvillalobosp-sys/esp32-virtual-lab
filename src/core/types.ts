/**
 * Tipos de datos del núcleo. Todo lo que hay aquí es serializable o puro:
 * nada de React ni Three.js (lo verifica boundaries.test.ts).
 *
 * Unidades: milímetros. Ejes: X a la derecha, Y hacia arriba, Z hacia el usuario.
 * La superficie de la mesa está en y = 0.
 */

export type Vec2 = { x: number; z: number };

/** Giro en cuartos de vuelta alrededor de +Y (antihorario visto desde arriba). */
export type QuarterTurn = 0 | 1 | 2 | 3;

export type CategoryId =
  | 'microcontrollers'
  | 'prototyping'
  | 'passives'
  | 'actuators'
  | 'env-sensors'
  | 'motion-sensors'
  | 'force-sensors'
  | 'semiconductors'
  | 'communications'
  | 'instruments';

/** Tipo mecánico del terminal. */
export type PinMount =
  | 'male' // pata o pin de cabecera que se inserta en un hueco
  | 'socket' // hueco que recibe una pata (protoboard, cabecera hembra)
  | 'post'; // borne o jack de instrumento: solo admite cables

/** Papel eléctrico del pin; lo usan la verificación y, más adelante, el solucionador. */
export type PinRole =
  | 'gpio'
  | 'gpio-input' // solo entrada (GPIO34-39 en el ESP32)
  | 'power-out' // salida de alimentación (3V3 del regulador)
  | 'power-in' // entrada de alimentación (VIN)
  | 'ground'
  | 'enable'
  | 'passive' // terminal de un componente pasivo
  | 'anode'
  | 'cathode'
  | 'socket'
  | 'supply-pos' // borne + de una fuente flotante (fuente de laboratorio)
  | 'supply-neg' // borne − de una fuente flotante
  | 'meter'; // jack de un instrumento de medida

export interface PinDefinition {
  id: string;
  /** Rótulo corto impreso en la placa (p. ej. "D2"). */
  label: string;
  /** Nombre técnico (p. ej. "GPIO2"). */
  name?: string;
  /** Posición local en mm, siempre múltiplo de 2,54 respecto al origen del componente. */
  local: Vec2;
  /** Altura local (mm) del punto donde se engancha un cable. */
  attachY: number;
  mount: PinMount;
  role: PinRole;
  /** Funciones alternativas (ADC1_CH0, PWM, TOUCH2, VSPI_MOSI…). */
  functions?: string[];
  /** Restricciones y avisos de hardware. */
  notes?: string[];
  /** Tensión máxima admisible en el pin (V). */
  vMax?: number;
  /** Corriente máxima recomendada (mA). */
  iMaxRecommended?: number;
  /** Corriente máxima absoluta (mA). */
  iMaxAbsolute?: number;
  /** Pin de configuración de arranque (strapping). */
  strapping?: boolean;
  /** Nivel que no debe tener este pin durante el arranque. */
  bootConstraint?: { avoid: 'high' | 'low'; message: string };
  /** Color de cable propuesto al conectar este terminal (puntas del multímetro, bornes). */
  preferredWire?: WireColor;
}

export type SupportLevel = 'ready' | 'partial' | 'planned';

export interface SupportStatus {
  visual: SupportLevel;
  electrical: SupportLevel;
  firmware?: SupportLevel;
  notes?: string;
}

export type ParamValue = string | number | boolean;

export type ParamSchema = (
  | {
      key: string;
      label: string;
      kind: 'number';
      unit?: string;
      min?: number;
      max?: number;
      step?: number;
      default: number;
      help?: string;
    }
  | {
      key: string;
      label: string;
      kind: 'select';
      options: { value: string; label: string }[];
      default: string;
      help?: string;
    }
  | {
      key: string;
      label: string;
      kind: 'resistance';
      default: number;
      help?: string;
    }
) & {
  /** Estado interno que no se edita con el control genérico (lo gestiona un panel propio). */
  hidden?: boolean;
};

export type Params = Record<string, ParamValue>;

export interface Footprint {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Altura total del cuerpo (mm). */
  height: number;
}

/** Descripción del comportamiento eléctrico; el motor de la Fase 2 la resolverá. */
export interface ElectricalModelRef {
  model:
    | 'none'
    | 'breadboard'
    | 'resistor'
    | 'led'
    | 'mcu-esp32'
    | 'bench-psu'
    | 'multimeter'
    | 'potentiometer'
    | 'ldr'
    | 'temp-analog'
    | 'dht'
    | 'bh1750'
    | 'ssd1306'
    | 'hcsr04'
    | 'relay'
    | 'servo'
    | 'buzzer'
    | 'capacitor'
    | 'inductor'
    | 'func-gen'
    | 'oscilloscope'
    | 'logic-analyzer'
    | 'diode'
    | 'bjt'
    | 'mosfet'
    | 'dc-motor'
    | 'bjt-pnp'
    | 'stepper-uln2003'
    | 'l298n'
    | 'optocoupler'
    | 'regulator';
  documentation: string;
}

export interface ComponentDefinition {
  id: string;
  name: string;
  shortName: string;
  category: CategoryId;
  version: string;
  description: string;
  support: SupportStatus;
  /** Superficie sobre la que se pueden insertar otros componentes (protoboard). */
  isMountSurface?: boolean;
  /** Huella local en mm (para selección, caja de foco y arrastre). */
  footprint: (params: Params) => Footprint;
  pins: (params: Params) => PinDefinition[];
  /** Grupos de pines unidos dentro del componente. */
  internalConnections?: (params: Params) => string[][];
  params: ParamSchema[];
  electrical: ElectricalModelRef;
  specs: [label: string, value: string][];
  /** Etiqueta automática para nuevas instancias ("R", "D", "U"…). */
  designator: string;
}

/* ───────────────────────────── Documento del circuito ───────────────────────────── */

export interface Instance {
  id: string;
  type: string;
  label: string;
  position: Vec2;
  rotation: QuarterTurn;
  params: Params;
}

export interface TerminalRef {
  instance: string;
  pin: string;
}

export const WIRE_COLORS = [
  'red',
  'black',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'white',
] as const;
export type WireColor = (typeof WIRE_COLORS)[number];

export interface Wire {
  id: string;
  a: TerminalRef;
  b: TerminalRef;
  color: WireColor;
  /** Modelo de canal: tasa de error de bit para señales UART que viajan por este cable. */
  ber?: number;
}

export type FirmwareLanguage = 'micropython' | 'arduino';

/** Programa de una placa. Se guarda el código de ambos lenguajes para poder alternar. */
export interface FirmwareSource {
  language: FirmwareLanguage;
  micropython: string;
  arduino: string;
}

/** Condiciones ambientales del banco: las leen los modelos de los sensores. */
export interface Environment {
  /** °C */
  temperature: number;
  /** % de humedad relativa */
  humidity: number;
  /** lux sobre el banco */
  lux: number;
  /** hPa */
  pressure: number;
  /**
   * Persona en la sala del router (proyecto de presencia por Wi-Fi): altera el canal (CSI) entre
   * el router y las placas. Coordenadas en metros en la sala de src/net/csi.ts.
   */
  person?: { mode: 'none' | 'still' | 'walking' | 'roaming'; x: number; y: number };
}

export const DEFAULT_ENVIRONMENT: Environment = { temperature: 22, humidity: 45, lux: 300, pressure: 1013.25 };

export interface CircuitDoc {
  environment?: Environment;
  /** Firmware de cada microcontrolador, por id de instancia. */
  firmware?: Record<string, FirmwareSource>;
  name: string;
  instances: Record<string, Instance>;
  /** Orden de creación (determinismo en la netlist y el guardado). */
  order: string[];
  wires: Record<string, Wire>;
  wireOrder: string[];
  createdAt: string;
  updatedAt: string;
}

export const terminalKey = (t: TerminalRef) => `${t.instance}/${t.pin}`;

export const sameTerminal = (a: TerminalRef, b: TerminalRef) =>
  a.instance === b.instance && a.pin === b.pin;
