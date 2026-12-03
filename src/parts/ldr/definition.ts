import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';

/** Fotorresistencia de 5 mm (tipo GL5528). Patas a 2 pasos (5,08 mm). */
const PINS: PinDefinition[] = [
  { id: 'p1', label: '1', name: 'Terminal 1', local: { x: 0, z: 0 }, attachY: 1.2, mount: 'male', role: 'passive' },
  { id: 'p2', label: '2', name: 'Terminal 2', local: { x: 2 * PITCH, z: 0 }, attachY: 1.2, mount: 'male', role: 'passive' },
];

export const ldr: ComponentDefinition = {
  id: 'ldr',
  name: 'Fotorresistencia (LDR)',
  shortName: 'LDR',
  category: 'env-sensors',
  version: '1.0.0',
  description:
    'Resistencia que baja con la luz. Con una resistencia fija forma un divisor que el ADC puede leer. La luz es la del ambiente del banco.',
  designator: 'LDR',
  support: { visual: 'ready', electrical: 'ready', notes: 'Respuesta estática (sin la latencia de cientos de ms de un CdS real).' },
  footprint: () => ({ minX: -1, maxX: 2 * PITCH + 1, minZ: -2.8, maxZ: 2.8, height: 7 }),
  pins: () => PINS,
  params: [
    { key: 'r10', label: 'Resistencia a 10 lx', kind: 'resistance', default: 15000, help: 'GL5528: 10–20 kΩ' },
    { key: 'gamma', label: 'Pendiente γ', kind: 'number', min: 0.5, max: 1, step: 0.05, default: 0.7 },
  ],
  electrical: {
    model: 'ldr',
    documentation: 'R = R10 · (E / 10 lx)^(−γ), limitada entre 100 Ω y 1 MΩ (oscuridad). E = iluminación del ambiente.',
  },
  specs: [
    ['Resistencia a 10 lx', '10–20 kΩ'],
    ['Resistencia en oscuridad', '1 MΩ'],
    ['Pico espectral', '540 nm'],
    ['Potencia máx.', '100 mW'],
  ],
};
