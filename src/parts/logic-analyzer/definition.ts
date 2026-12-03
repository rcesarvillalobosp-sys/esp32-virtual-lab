import type { ComponentDefinition, PinDefinition } from '../../core/types';

/**
 * Analizador lógico USB de 8 canales (estilo "24 MHz, 8 ch"): caja pequeña con 9 bornes
 * (D0–D7 y GND) en el frente. Marco local: frente hacia +Z, base en y = 0.
 */
export const LA_DIM = { w: 70, h: 22, d: 48 };
export const LA_POST_PITCH = 7;
export const LA_CHANNELS = 8;
export const LA_SPANS = [100e-6, 200e-6, 500e-6, 1e-3, 2e-3, 5e-3, 10e-3, 20e-3, 50e-3, 100e-3, 200e-3, 500e-3, 1, 2, 5, 10];
export const LA_THRESHOLD = 1.4;
export const LA_COLORS = ['#1b1d1f', '#8a5a2b', '#d23b2f', '#e8812a', '#e2c12b', '#3aa655', '#2f6fd6', '#8b4fc7'];

const postX = (k: number) => (k - 4) * LA_POST_PITCH;

export const logicAnalyzer: ComponentDefinition = {
  id: 'logic-analyzer',
  name: 'Analizador lógico de 8 canales',
  shortName: 'Analizador lógico',
  category: 'instruments',
  version: '1.0.0',
  description:
    'Registra niveles digitales en el tiempo. Muestra los flancos reales que produce el firmware (GPIO, PWM y tramas UART decodificadas), con el reloj de la propia placa.',
  designator: 'AL',
  support: {
    visual: 'ready',
    electrical: 'ready',
    firmware: 'ready',
    notes:
      'Las señales digitales salen del registro de eventos de cada placa (resolución de µs). Un canal sin GPIO en su nodo muestra el nivel en continua del circuito (umbral 1,4 V).',
  },
  footprint: () => ({ minX: -LA_DIM.w / 2, maxX: LA_DIM.w / 2, minZ: -LA_DIM.d / 2, maxZ: LA_DIM.d / 2 + 8, height: LA_DIM.h }),
  pins: () => [
    ...Array.from({ length: LA_CHANNELS }, (_, k): PinDefinition => ({
      id: `d${k}`,
      label: `D${k}`,
      name: `Canal ${k}`,
      local: { x: postX(k), z: LA_DIM.d / 2 + 6 },
      attachY: 10,
      mount: 'post',
      role: 'meter',
    })),
    { id: 'gnd', label: 'GND', name: 'Masa', local: { x: postX(8), z: LA_DIM.d / 2 + 6 }, attachY: 10, mount: 'post', role: 'meter', preferredWire: 'black' },
  ],
  params: [
    { key: 'span', label: 'Ventana', kind: 'select', default: String(10e-3), options: LA_SPANS.map((s) => ({ value: String(s), label: String(s) })), hidden: true },
    {
      key: 'trigger',
      label: 'Disparo',
      kind: 'select',
      default: 'none',
      options: [{ value: 'none', label: 'Libre' }, ...Array.from({ length: LA_CHANNELS }, (_, k) => ({ value: `d${k}`, label: `D${k}` }))],
      hidden: true,
    },
  ],
  electrical: { model: 'logic-analyzer', documentation: 'Cada canal: 1 MΩ a su GND.' },
  specs: [
    ['Canales', '8, umbral 1,4 V'],
    ['Entrada', '1 MΩ'],
    ['Memoria', 'últimos 10 s de cada placa'],
  ],
};
