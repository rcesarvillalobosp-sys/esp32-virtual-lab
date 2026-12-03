import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';

export const BUZZER_SPACING = 3 * PITCH;

const PINS: PinDefinition[] = [
  { id: 'pos', label: '+', name: 'Positivo (pata larga)', local: { x: 0, z: 0 }, attachY: 1.2, mount: 'male', role: 'passive' },
  { id: 'neg', label: '−', name: 'Negativo', local: { x: BUZZER_SPACING, z: 0 }, attachY: 1.2, mount: 'male', role: 'passive' },
];

export const buzzer: ComponentDefinition = {
  id: 'buzzer-active',
  name: 'Zumbador activo de 12 mm',
  shortName: 'Zumbador',
  category: 'actuators',
  version: '1.0.0',
  description: 'Lleva su propio oscilador: suena (≈ 2,3 kHz) mientras tenga tensión entre + y −. Se puede manejar directamente con un GPIO.',
  designator: 'BZ',
  support: { visual: 'ready', electrical: 'ready', notes: 'El sonido se reproduce en el navegador (se puede silenciar). Con PWM suena intermitente según el ciclo medio.' },
  footprint: () => ({ minX: BUZZER_SPACING / 2 - 6.2, maxX: BUZZER_SPACING / 2 + 6.2, minZ: -6.2, maxZ: 6.2, height: 10 }),
  pins: () => PINS,
  params: [],
  electrical: { model: 'buzzer', documentation: 'Equivalente de 220 Ω (≈ 15 mA a 3,3 V). Suena por encima de 2 V.' },
  specs: [
    ['Tensión', '3–5 V'],
    ['Frecuencia', '2,3 ± 0,3 kHz'],
    ['Nivel', '≥ 85 dB a 10 cm'],
  ],
};
