import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';

/**
 * Potenciómetro rotatorio de 9 mm (tipo RV09) con patas a 5,08 mm, apto para protoboard.
 * Patas: 1 (extremo), W (cursor) y 3 (extremo). Posición 0 % = cursor junto a la pata 1.
 */
export const POT_SPACING = 2 * PITCH;
export const POT_DIM = { w: 10, d: 11, h: 6.5, knobR: 3.2, knobH: 7 };

const leg = (id: string, label: string, name: string, x: number): PinDefinition => ({
  id,
  label,
  name,
  local: { x, z: 0 },
  attachY: 1.2,
  mount: 'male',
  role: 'passive',
});

const PINS: PinDefinition[] = [
  leg('1', '1', 'Extremo 1', 0),
  leg('W', 'W', 'Cursor', POT_SPACING),
  leg('3', '3', 'Extremo 3', 2 * POT_SPACING),
];

export const potentiometer: ComponentDefinition = {
  id: 'potentiometer',
  name: 'Potenciómetro rotatorio',
  shortName: 'Potenciómetro',
  category: 'force-sensors',
  version: '1.0.0',
  description:
    'Divisor de tensión ajustable: la resistencia entre el cursor (W) y cada extremo depende del giro. Gire el eje arrastrándolo en la escena o con el control del inspector.',
  designator: 'RV',
  support: { visual: 'ready', electrical: 'ready', notes: 'Pista lineal (curva B). Resistencia de contacto del cursor despreciada.' },
  footprint: () => ({ minX: -1.5, maxX: 2 * POT_SPACING + 1.5, minZ: -POT_DIM.d + 2.5, maxZ: 2.5, height: POT_DIM.h + POT_DIM.knobH }),
  pins: () => PINS,
  params: [
    { key: 'resistance', label: 'Resistencia total', kind: 'resistance', default: 10000, help: 'Valores habituales: 1k, 10k, 100k' },
    { key: 'position', label: 'Giro', kind: 'number', unit: '%', min: 0, max: 100, step: 1, default: 50, hidden: true },
  ],
  electrical: {
    model: 'potentiometer',
    documentation: 'Dos resistencias en serie: R(1–W) = R·g y R(W–3) = R·(1 − g), con g el giro de 0 a 1 (mínimo 0,5 Ω cada tramo).',
  },
  specs: [
    ['Curva', 'lineal (B)'],
    ['Giro', '270°'],
    ['Potencia', '0,05 W'],
    ['Separación de patas', '5,08 mm'],
  ],
};
