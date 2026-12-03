import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition, PinRole } from '../../core/types';

/**
 * ESP32 DevKit V1 de 30 pines (diseño DOIT y clones).
 *
 * Marco local (vista superior): el eje largo va en X, con la antena del módulo hacia +X y el
 * conector USB hacia −X. La fila de pines EN…VIN queda hacia −Z y la fila D23…3V3 hacia +Z.
 * Las filas están separadas 0,9" (9 pasos), por lo que en una protoboard ocupan las filas b e i.
 */

export const ESP32_ROW_NEAR_Z = 4 * PITCH; // fila D23…3V3
export const ESP32_ROW_FAR_Z = -5 * PITCH; // fila EN…VIN
export const ESP32_PIN_X = (k: number) => (7 - k) * PITCH; // k = 0 en el extremo de la antena

/** Alturas del modelo (mm), compartidas con el modelo 3D. */
export const ESP32_DIM = {
  headerHeight: 2.5,
  pcbThickness: 1.6,
  pcbMinX: -23.0,
  pcbMaxX: 28.8,
  pcbMinZ: -15.37,
  pcbMaxZ: 12.83,
  get pcbTop() {
    return this.headerHeight + this.pcbThickness;
  },
};

const GPIO_LIMITS = { vMax: 3.6, iMaxRecommended: 20, iMaxAbsolute: 40 };
const NOT_5V = 'Lógica de 3,3 V: no tolera 5 V en la entrada.';
const ADC2_WIFI = 'ADC2 no está disponible mientras el Wi-Fi está activo.';

type Spec = {
  label: string;
  name?: string;
  role: PinRole;
  functions?: string[];
  notes?: string[];
  strapping?: boolean;
  bootConstraint?: PinDefinition['bootConstraint'];
};

const gpio = (n: number, label: string, functions: string[], notes: string[] = [], extra: Partial<Spec> = {}): Spec => ({
  label,
  name: `GPIO${n}`,
  role: 'gpio',
  functions: [...functions, 'PWM (LEDC)'],
  notes: [...notes, NOT_5V],
  ...extra,
});

const inputOnly = (n: number, label: string, functions: string[]): Spec => ({
  label,
  name: `GPIO${n}`,
  role: 'gpio-input',
  functions,
  notes: ['Solo entrada: no tiene etapa de salida.', 'Sin resistencias pull-up/pull-down internas.', NOT_5V],
});

/** Fila hacia −Z, desde la antena hacia el USB. */
const FAR_ROW: Spec[] = [
  {
    label: 'EN',
    name: 'EN',
    role: 'enable',
    functions: ['CHIP_PU (habilitación del chip)'],
    notes: [
      'En BAJO mantiene el ESP32 en reinicio. Tiene pull-up de 10 kΩ y está unido al botón EN.',
      NOT_5V,
    ],
  },
  inputOnly(36, 'VP', ['ADC1_CH0', 'SENSOR_VP', 'RTC_GPIO0']),
  inputOnly(39, 'VN', ['ADC1_CH3', 'SENSOR_VN', 'RTC_GPIO3']),
  inputOnly(34, 'D34', ['ADC1_CH6', 'RTC_GPIO4']),
  inputOnly(35, 'D35', ['ADC1_CH7', 'RTC_GPIO5']),
  gpio(32, 'D32', ['ADC1_CH4', 'TOUCH9', 'RTC_GPIO9', 'XTAL_32K_P']),
  gpio(33, 'D33', ['ADC1_CH5', 'TOUCH8', 'RTC_GPIO8', 'XTAL_32K_N']),
  gpio(25, 'D25', ['DAC1', 'ADC2_CH8', 'RTC_GPIO6'], [ADC2_WIFI]),
  gpio(26, 'D26', ['DAC2', 'ADC2_CH9', 'RTC_GPIO7'], [ADC2_WIFI]),
  gpio(27, 'D27', ['ADC2_CH7', 'TOUCH7', 'RTC_GPIO17'], [ADC2_WIFI]),
  gpio(14, 'D14', ['ADC2_CH6', 'TOUCH6', 'HSPI_CLK', 'MTMS (JTAG)'], [
    'Emite una señal PWM durante el arranque.',
    ADC2_WIFI,
  ]),
  gpio(
    12,
    'D12',
    ['ADC2_CH5', 'TOUCH5', 'HSPI_MISO', 'MTDI (JTAG)'],
    ['Pin de arranque (strapping): fija la tensión de la memoria flash.', ADC2_WIFI],
    {
      strapping: true,
      bootConstraint: {
        avoid: 'high',
        message:
          'GPIO12 (MTDI) en ALTO durante el arranque selecciona 1,8 V para la flash interna; con el módulo WROOM-32 la placa no arranca. Déjelo libre o en BAJO al encender.',
      },
    },
  ),
  gpio(13, 'D13', ['ADC2_CH4', 'TOUCH4', 'HSPI_MOSI', 'MTCK (JTAG)'], [ADC2_WIFI]),
  { label: 'GND', name: 'GND', role: 'ground', notes: ['Masa común de la placa.'] },
  {
    label: 'VIN',
    name: 'VIN',
    role: 'power-in',
    functions: ['Entrada de 5 V al regulador AMS1117-3.3'],
    notes: [
      'Con USB conectado presenta ≈ 4,7 V (5 V menos la caída del diodo de protección).',
      'Recomendado 5 V. Por encima de ~7 V el regulador lineal disipa demasiado calor.',
    ],
  },
];

/** Fila hacia +Z, desde la antena hacia el USB. */
const NEAR_ROW: Spec[] = [
  gpio(23, 'D23', ['VSPI_MOSI']),
  gpio(22, 'D22', ['I2C SCL (Wire por defecto)', 'VSPI_WP', 'U0RTS']),
  {
    label: 'TX0',
    name: 'GPIO1',
    role: 'gpio',
    functions: ['U0TXD (Serial)', 'CLK_OUT3'],
    notes: [
      'Unido al conversor USB-serie: transmite el registro de arranque y el monitor serie.',
      'Usarlo como GPIO interfiere con Serial y con la carga de firmware.',
      NOT_5V,
    ],
  },
  {
    label: 'RX0',
    name: 'GPIO3',
    role: 'gpio',
    functions: ['U0RXD (Serial)', 'CLK_OUT2'],
    notes: ['Unido al conversor USB-serie. Está en ALTO durante el arranque.', NOT_5V],
  },
  gpio(21, 'D21', ['I2C SDA (Wire por defecto)', 'VSPI_HD']),
  gpio(19, 'D19', ['VSPI_MISO', 'U0CTS']),
  gpio(18, 'D18', ['VSPI_CLK']),
  gpio(5, 'D5', ['VSPI_CS0 (SS)'], ['Pin de arranque (strapping) con pull-up: emite PWM al arrancar.'], {
    strapping: true,
  }),
  gpio(17, 'TX2', ['U2TXD (Serial2)']),
  gpio(16, 'RX2', ['U2RXD (Serial2)']),
  gpio(4, 'D4', ['ADC2_CH0', 'TOUCH0', 'RTC_GPIO10', 'HSPI_HD'], [ADC2_WIFI]),
  gpio(
    2,
    'D2',
    ['ADC2_CH2', 'TOUCH2', 'RTC_GPIO12', 'HSPI_WP', 'LED azul integrado'],
    ['Pin de arranque (strapping).', 'Unido al LED azul de la placa.', ADC2_WIFI],
    {
      strapping: true,
      bootConstraint: {
        avoid: 'high',
        message:
          'GPIO2 debe estar en BAJO o libre para entrar en modo de descarga. Fijado en ALTO, el ESP32 no acepta firmware nuevo por USB.',
      },
    },
  ),
  gpio(
    15,
    'D15',
    ['ADC2_CH3', 'TOUCH3', 'HSPI_CS', 'MTDO (JTAG)'],
    ['Pin de arranque (strapping): emite PWM al arrancar.', ADC2_WIFI],
    {
      strapping: true,
      bootConstraint: {
        avoid: 'low',
        message: 'GPIO15 (MTDO) en BAJO al arrancar silencia el registro de arranque por UART0.',
      },
    },
  ),
  { label: 'GND', name: 'GND', role: 'ground', notes: ['Masa común de la placa.'] },
  {
    label: '3V3',
    name: '3V3',
    role: 'power-out',
    functions: ['Salida del regulador AMS1117-3.3'],
    notes: [
      'El regulador entrega hasta ~800 mA en total; el ESP32 consume hasta ~250 mA al transmitir por Wi-Fi.',
      'También admite 3,3 V regulados como entrada si no se usa USB ni VIN.',
    ],
  },
];

const PIN_ATTACH_Y = ESP32_DIM.headerHeight + ESP32_DIM.pcbThickness + 1.1;

function buildPins(): PinDefinition[] {
  const make = (row: Spec[], side: 'L' | 'R', z: number) =>
    row.map<PinDefinition>((s, k) => ({
      id: `${side}${k + 1}`,
      label: s.label,
      name: s.name,
      local: { x: ESP32_PIN_X(k), z },
      attachY: PIN_ATTACH_Y,
      mount: 'male',
      role: s.role,
      functions: s.functions,
      notes: s.notes,
      strapping: s.strapping,
      bootConstraint: s.bootConstraint,
      ...(s.role === 'gpio' || s.role === 'gpio-input' || s.role === 'enable' ? GPIO_LIMITS : {}),
    }));
  return [...make(FAR_ROW, 'L', ESP32_ROW_FAR_Z), ...make(NEAR_ROW, 'R', ESP32_ROW_NEAR_Z)];
}

const PINS = buildPins();
const GND_PINS = PINS.filter((p) => p.role === 'ground').map((p) => p.id);

export const esp32DevkitV1: ComponentDefinition = {
  id: 'esp32-devkit-v1',
  name: 'ESP32 DevKit V1 (30 pines)',
  shortName: 'ESP32 DevKit V1',
  category: 'microcontrollers',
  version: '1.0.0',
  description:
    'Placa de desarrollo con módulo ESP32-WROOM-32 (doble núcleo Xtensa LX6 a 240 MHz, Wi-Fi y Bluetooth), conversor USB-serie y regulador de 3,3 V.',
  designator: 'U',
  support: {
    visual: 'ready',
    electrical: 'partial',
    firmware: 'planned',
    notes:
      'Alimentación (USB, VIN, regulador 3V3), consumo, LEDs de la placa y etapas de los GPIO simulados. Sin firmware (fase 3): los GPIO están en su estado de reset o en el que fije a mano.',
  },
  footprint: () => ({
    minX: ESP32_DIM.pcbMinX - 1,
    maxX: ESP32_DIM.pcbMaxX,
    minZ: ESP32_DIM.pcbMinZ,
    maxZ: ESP32_DIM.pcbMaxZ,
    height: 8.2,
  }),
  pins: () => PINS,
  internalConnections: () => [GND_PINS],
  params: [
    {
      key: 'usb',
      label: 'Cable USB',
      kind: 'select',
      default: 'on',
      options: [
        { value: 'on', label: 'Conectado (5 V del ordenador)' },
        { value: 'off', label: 'Desconectado' },
      ],
      help: 'Sin USB, la placa solo funciona si alimenta VIN (≈ 5 V) o 3V3 (3,3 V).',
    },
  ],
  electrical: {
    model: 'mcu-esp32',
    documentation:
      'Fase 2: cada GPIO de salida se modela como fuente de tensión (0 V / 3,3 V) con resistencia de salida según la capacidad de corriente configurada; las entradas, como alta impedancia con pull-up/pull-down opcionales de ~45 kΩ. 3V3 se modela como regulador lineal con límite de corriente.',
  },
  specs: [
    ['Módulo', 'ESP32-WROOM-32 (4 MB flash)'],
    ['CPU', 'Xtensa LX6 doble núcleo, hasta 240 MHz'],
    ['Lógica', '3,3 V (no tolera 5 V)'],
    ['Alimentación', 'USB 5 V, VIN 5 V o 3V3 regulado'],
    ['GPIO expuestos', '25 (4 solo entrada)'],
    ['ADC', '12 bits; ADC1: 6 canales, ADC2: 9 (no con Wi-Fi)'],
    ['DAC', '2 × 8 bits (GPIO25, GPIO26)'],
    ['Corriente por GPIO', '20 mA recomendada, 40 mA máx.'],
    ['Placa', '≈ 51,8 × 28,2 mm; filas a 22,86 mm'],
    ['USB-serie', 'CP2102 (según el clon: CH340)'],
  ],
};
