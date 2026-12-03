import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';

/** Sensores de temperatura analógicos en cápsula TO-92: TMP36 y LM35 (mismo patillaje). */
export const TEMP_MODELS = {
  TMP36: { offset: 0.5, slope: 0.01, vMin: 2.7, vMax: 5.5, tMin: -40, tMax: 125, label: 'TMP36 (2,7–5,5 V, 0,5 V + 10 mV/°C)' },
  LM35: { offset: 0, slope: 0.01, vMin: 4.0, vMax: 30, tMin: 2, tMax: 150, label: 'LM35 (4–30 V, 10 mV/°C)' },
} as const;
export type TempModel = keyof typeof TEMP_MODELS;

const PINS: PinDefinition[] = [
  { id: 'vs', label: '+Vs', name: 'Alimentación', local: { x: 0, z: 0 }, attachY: 1.2, mount: 'male', role: 'passive' },
  { id: 'out', label: 'Vout', name: 'Salida analógica', local: { x: PITCH, z: 0 }, attachY: 1.2, mount: 'male', role: 'passive' },
  { id: 'gnd', label: 'GND', name: 'Masa', local: { x: 2 * PITCH, z: 0 }, attachY: 1.2, mount: 'male', role: 'passive' },
];

export const tempAnalog: ComponentDefinition = {
  id: 'temp-analog',
  name: 'Sensor de temperatura analógico (TMP36 / LM35)',
  shortName: 'TMP36 / LM35',
  category: 'env-sensors',
  version: '1.0.0',
  description: 'Entrega una tensión proporcional a la temperatura del ambiente. Patillaje (cara plana al frente): +Vs, Vout, GND.',
  designator: 'U',
  support: { visual: 'ready', electrical: 'ready', notes: 'Sin autocalentamiento ni constante térmica.' },
  footprint: () => ({ minX: -1.2, maxX: 2 * PITCH + 1.2, minZ: -2.2, maxZ: 1.6, height: 9 }),
  pins: () => PINS,
  params: [
    {
      key: 'model',
      label: 'Modelo',
      kind: 'select',
      default: 'TMP36',
      options: (Object.keys(TEMP_MODELS) as TempModel[]).map((k) => ({ value: k, label: TEMP_MODELS[k].label })),
    },
  ],
  electrical: {
    model: 'temp-analog',
    documentation:
      'Con alimentación suficiente: fuente de tensión Vout = offset + 10 mV/°C · T con 100 Ω de salida y 50 µA de consumo. Por debajo de la tensión mínima la salida no es válida (se modela apagada).',
  },
  specs: [
    ['Exactitud', '±1 °C (TMP36), ±0,5 °C (LM35)'],
    ['Factor de escala', '10 mV/°C'],
    ['Consumo', '50–60 µA'],
  ],
};
