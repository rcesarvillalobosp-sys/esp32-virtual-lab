import type { ComponentDefinition, PinDefinition } from '../../core/types';

/**
 * Osciloscopio digital de 2 canales. Entradas de 1 MΩ referidas a su borne GND.
 * Marco local: frente hacia +Z, base en y = 0. Pantalla en la mitad izquierda del frente.
 */
export const SCOPE_DIM = { w: 260, h: 140, d: 130 };
export const SCOPE_FRONT_Z = SCOPE_DIM.d / 2;
export const SCOPE_POST = { length: 12, y: 22, ch1X: 62, ch2X: 86, gndX: 108 };
/** Zona de la pantalla en el frente (mm, centro y tamaño). */
export const SCOPE_SCREEN = { x: -40, y: 78, w: 150, h: 96 };

export const TIMEBASES = [1e-6, 2e-6, 5e-6, 10e-6, 20e-6, 50e-6, 100e-6, 200e-6, 500e-6, 1e-3, 2e-3, 5e-3, 10e-3, 20e-3, 50e-3, 100e-3];
export const VOLT_DIVS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10];
export const SCOPE_DIVS = { x: 10, y: 8 };

const post = (id: string, label: string, name: string, x: number, wire: PinDefinition['preferredWire']): PinDefinition => ({
  id,
  label,
  name,
  local: { x, z: SCOPE_FRONT_Z + SCOPE_POST.length },
  attachY: SCOPE_POST.y,
  mount: 'post',
  role: 'meter',
  preferredWire: wire,
});

const num = (key: string, label: string, def: number, list: number[]) => ({
  key,
  label,
  kind: 'select' as const,
  default: String(def),
  options: list.map((v) => ({ value: String(v), label: String(v) })),
  hidden: true,
});

export const oscilloscope: ComponentDefinition = {
  id: 'oscilloscope',
  name: 'Osciloscopio digital de 2 canales',
  shortName: 'Osciloscopio',
  category: 'instruments',
  version: '1.0.0',
  description:
    'Muestra la tensión en función del tiempo. Cada captura es un análisis transitorio real del circuito: condensadores, bobinas, PWM del firmware y el generador de funciones actúan en el tiempo.',
  designator: 'OSC',
  support: {
    visual: 'ready',
    electrical: 'ready',
    notes: 'Las entradas son de 1 MΩ (sin la capacidad de 15 pF de la sonda). El acoplamiento AC resta la media de la captura (filtro ideal).',
  },
  footprint: () => ({ minX: -SCOPE_DIM.w / 2, maxX: SCOPE_DIM.w / 2, minZ: -SCOPE_DIM.d / 2, maxZ: SCOPE_FRONT_Z + SCOPE_POST.length, height: SCOPE_DIM.h }),
  pins: () => [
    post('ch1', 'CH1', 'Canal 1', SCOPE_POST.ch1X, 'yellow'),
    post('ch2', 'CH2', 'Canal 2', SCOPE_POST.ch2X, 'blue'),
    post('gnd', 'GND', 'Masa de las sondas', SCOPE_POST.gndX, 'black'),
  ],
  params: [
    num('timebase', 'Base de tiempos (s/div)', 200e-6, TIMEBASES),
    num('vdiv1', 'CH1 (V/div)', 1, VOLT_DIVS),
    num('vdiv2', 'CH2 (V/div)', 1, VOLT_DIVS),
    { key: 'pos1', label: 'Posición CH1', kind: 'number', min: -4, max: 4, step: 0.2, default: 0, hidden: true },
    { key: 'pos2', label: 'Posición CH2', kind: 'number', min: -4, max: 4, step: 0.2, default: -2, hidden: true },
    { key: 'cpl1', label: 'Acoplamiento CH1', kind: 'select', default: 'dc', options: [{ value: 'dc', label: 'DC' }, { value: 'ac', label: 'AC' }, { value: 'off', label: 'Apagado' }], hidden: true },
    { key: 'cpl2', label: 'Acoplamiento CH2', kind: 'select', default: 'dc', options: [{ value: 'dc', label: 'DC' }, { value: 'ac', label: 'AC' }, { value: 'off', label: 'Apagado' }], hidden: true },
    { key: 'trigSrc', label: 'Disparo', kind: 'select', default: 'ch1', options: [{ value: 'ch1', label: 'CH1' }, { value: 'ch2', label: 'CH2' }], hidden: true },
    { key: 'trigSlope', label: 'Flanco', kind: 'select', default: 'rise', options: [{ value: 'rise', label: 'Subida' }, { value: 'fall', label: 'Bajada' }], hidden: true },
    { key: 'trigLevel', label: 'Nivel de disparo', kind: 'number', unit: 'V', min: -50, max: 50, step: 0.05, default: 1, hidden: true },
  ],
  electrical: { model: 'oscilloscope', documentation: 'Cada canal: 1 MΩ entre su borne y GND del osciloscopio.' },
  specs: [
    ['Canales', '2, 1 MΩ'],
    ['Base de tiempos', '1 µs – 100 ms/div'],
    ['Sensibilidad', '10 mV – 10 V/div'],
    ['Pantalla', '10 × 8 divisiones, detección de picos'],
  ],
};
