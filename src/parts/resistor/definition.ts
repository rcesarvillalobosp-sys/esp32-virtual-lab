import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, Params, PinDefinition } from '../../core/types';

/** Resistencia de película de 1/4 W, montaje horizontal con las patas dobladas. */

export const RESISTOR_BODY = { length: 6.3, diameter: 2.5, lift: 1.4 };

export const leadSpacing = (params: Params) => Math.round(Number(params.leadSpacing ?? 4));

function pins(params: Params): PinDefinition[] {
  const n = leadSpacing(params);
  const base = { attachY: 1.2, mount: 'male' as const, role: 'passive' as const };
  return [
    { ...base, id: 'p1', label: '1', name: 'Terminal 1', local: { x: 0, z: 0 } },
    { ...base, id: 'p2', label: '2', name: 'Terminal 2', local: { x: n * PITCH, z: 0 } },
  ];
}

export const resistor: ComponentDefinition = {
  id: 'resistor',
  name: 'Resistencia de 1/4 W',
  shortName: 'Resistencia',
  category: 'passives',
  version: '1.0.0',
  description: 'Resistencia axial de película de carbón (5 %) o metálica (1 %), con código de colores según IEC 60062.',
  designator: 'R',
  support: {
    visual: 'ready',
    electrical: 'partial',
    notes: 'Conectividad y verificación listas. Ley de Ohm y potencia disipada llegan con el solucionador de la Fase 2.',
  },
  footprint: (p) => ({
    minX: -1.27,
    maxX: leadSpacing(p) * PITCH + 1.27,
    minZ: -1.6,
    maxZ: 1.6,
    height: RESISTOR_BODY.lift + RESISTOR_BODY.diameter,
  }),
  pins,
  params: [
    { key: 'resistance', label: 'Resistencia', kind: 'resistance', default: 220, help: 'Ej.: 220, 4k7, 10k, 1M' },
    {
      key: 'tolerance',
      label: 'Tolerancia',
      kind: 'select',
      default: '5',
      options: [
        { value: '5', label: '±5 % (carbón, 4 bandas)' },
        { value: '1', label: '±1 % (metálica, 5 bandas)' },
      ],
    },
    {
      key: 'leadSpacing',
      label: 'Separación de patas',
      kind: 'number',
      unit: 'huecos',
      min: 3,
      max: 12,
      step: 1,
      default: 4,
      help: 'Distancia entre patas en pasos de 2,54 mm.',
    },
  ],
  electrical: {
    model: 'resistor',
    documentation: 'Elemento lineal ideal: I = V / R. Se comprobará la potencia disipada (P = I²·R) frente a 0,25 W.',
  },
  specs: [
    ['Potencia nominal', '0,25 W a 70 °C'],
    ['Tensión máxima', '250 V'],
    ['Cuerpo', '6,3 × 2,5 mm'],
    ['Patas', 'Ø 0,6 mm, estañadas'],
  ],
};
