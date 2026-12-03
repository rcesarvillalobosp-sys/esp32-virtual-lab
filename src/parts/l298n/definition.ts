import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';
import { headerPins, PCB_TOP } from '../moduleHeader';

/** Módulo con el puente en H doble L298N, regulador 78M05 y diodos de rueda libre. */
export const L298 = {
  /** Caída en el transistor alto y bajo: V + R·I (bipolares en saturación). */
  highV: 1.0,
  highR: 0.6,
  lowV: 0.7,
  lowR: 0.4,
  vih: 2.3,
  vssMin: 4.5,
  /** El regulador de la placa necesita VS ≥ 7 V para dar 5 V. */
  regMinVs: 7,
  iMax: 2,
  vsMax: 46,
};

export const L298_DIM = { w: 43, d: 43 };
const CX = 2.5 * PITCH;
const post = (id: string, label: string, name: string, x: number, z: number, wire?: PinDefinition['preferredWire']): PinDefinition => ({
  id,
  label,
  name,
  local: { x, z },
  attachY: PCB_TOP + 9,
  mount: 'post',
  role: 'passive',
  preferredWire: wire,
});
export const L298_POSTS = {
  vs: [CX - 7, -L298_DIM.d + 4],
  gnd: [CX, -L298_DIM.d + 4],
  v5: [CX + 7, -L298_DIM.d + 4],
  out1: [CX - L298_DIM.w / 2 + 3, -14],
  out2: [CX - L298_DIM.w / 2 + 3, -22],
  out3: [CX + L298_DIM.w / 2 - 3, -14],
  out4: [CX + L298_DIM.w / 2 - 3, -22],
} as const;

export const l298nModule: ComponentDefinition = {
  id: 'l298n-module',
  name: 'Driver de motores L298N (puente en H doble)',
  shortName: 'L298N',
  category: 'actuators',
  version: '1.0.0',
  description:
    'Dos puentes en H para dos motores DC (o un paso a paso bipolar). IN1/IN2 eligen el sentido del motor A y ENA lo habilita (PWM = velocidad); IN3/IN4/ENB, el motor B. Con VS de 7–12 V su regulador da 5 V para la lógica.',
  designator: 'U',
  support: {
    visual: 'ready',
    electrical: 'ready',
    notes: 'Semipuentes con las caídas de saturación del L298 (≈ 1,8–3 V en total). Sin protección térmica ni lectura de corriente (SENSE).',
  },
  footprint: () => ({ minX: CX - L298_DIM.w / 2, maxX: CX + L298_DIM.w / 2, minZ: -L298_DIM.d, maxZ: 2, height: 28 }),
  pins: () => [
    ...headerPins([
      { id: 'ena', label: 'ENA', name: 'Habilitación A (PWM)', role: 'passive' },
      { id: 'in1', label: 'IN1', name: 'Entrada 1 (motor A)', role: 'passive' },
      { id: 'in2', label: 'IN2', name: 'Entrada 2 (motor A)', role: 'passive' },
      { id: 'in3', label: 'IN3', name: 'Entrada 3 (motor B)', role: 'passive' },
      { id: 'in4', label: 'IN4', name: 'Entrada 4 (motor B)', role: 'passive' },
      { id: 'enb', label: 'ENB', name: 'Habilitación B (PWM)', role: 'passive' },
    ]),
    post('vs', '+12V', 'Alimentación de los motores (VS, 5–35 V)', ...L298_POSTS.vs, 'red'),
    post('gnd', 'GND', 'Masa (común con el ESP32)', ...L298_POSTS.gnd, 'black'),
    post('v5', '+5V', 'Salida del regulador (o entrada de 5 V sin el puente)', ...L298_POSTS.v5),
    post('out1', 'OUT1', 'Motor A', ...L298_POSTS.out1),
    post('out2', 'OUT2', 'Motor A', ...L298_POSTS.out2),
    post('out3', 'OUT3', 'Motor B', ...L298_POSTS.out3),
    post('out4', 'OUT4', 'Motor B', ...L298_POSTS.out4),
  ],
  params: [
    { key: 'jumperA', label: 'Puente en ENA', kind: 'select', default: 'off', options: [{ value: 'off', label: 'Quitado (ENA desde el ESP32)' }, { value: 'on', label: 'Puesto (siempre habilitado)' }] },
    { key: 'jumperB', label: 'Puente en ENB', kind: 'select', default: 'off', options: [{ value: 'off', label: 'Quitado (ENB desde el ESP32)' }, { value: 'on', label: 'Puesto (siempre habilitado)' }] },
    { key: 'reg', label: 'Regulador de 5 V', kind: 'select', default: 'on', options: [{ value: 'on', label: 'Puente puesto (VS ≤ 12 V)' }, { value: 'off', label: 'Quitado (5 V externos)' }] },
  ],
  electrical: {
    model: 'l298n',
    documentation:
      'Por salida: alto = VS − (1 V + 0,6 Ω·I); bajo = 0,7 V + 0,4 Ω·I; apagado = abierta (solo los diodos de rueda libre a VS y GND). Salida = EN ? (IN ? alto : bajo) : apagada, con umbral de 2,3 V y lógica alimentada si +5V ≥ 4,5 V.',
  },
  specs: [
    ['VS', '5–35 V (46 V máx.)'],
    ['Corriente', '2 A por canal'],
    ['Caída total', '≈ 1,8–3 V a 1 A'],
    ['Lógica', 'VIH 2,3 V (vale 3,3 V)'],
  ],
};
