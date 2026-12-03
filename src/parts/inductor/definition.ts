import { PITCH } from '../../core/geometry';
import type { ComponentDefinition } from '../../core/types';
import { si } from '../../sim/format';

export const INDUCTOR_VALUES = [10e-6, 47e-6, 100e-6, 470e-6, 1e-3, 4.7e-3, 10e-3, 47e-3, 100e-3];

/** Resistencia del devanado típica de una bobina radial de tambor (crece con la inductancia). */
export const inductorDcr = (l: number) => Math.min(60, Math.max(0.05, 600 * l));

export const inductor: ComponentDefinition = {
  id: 'inductor',
  name: 'Bobina radial (tambor de ferrita)',
  shortName: 'Bobina',
  category: 'passives',
  version: '1.0.0',
  description: 'Inductancia de núcleo de ferrita. En continua solo presenta la resistencia del hilo; se opone a los cambios rápidos de corriente.',
  designator: 'L',
  support: { visual: 'ready', electrical: 'ready', notes: 'Lineal: sin saturación del núcleo ni capacidad parásita.' },
  footprint: () => ({ minX: PITCH - 4.5, maxX: PITCH + 4.5, minZ: -4.5, maxZ: 4.5, height: 11 }),
  pins: () => [
    { id: 'p1', label: '1', name: 'Terminal 1', local: { x: 0, z: 0 }, attachY: 1.2, mount: 'male', role: 'passive' },
    { id: 'p2', label: '2', name: 'Terminal 2', local: { x: 2 * PITCH, z: 0 }, attachY: 1.2, mount: 'male', role: 'passive' },
  ],
  params: [
    {
      key: 'inductance',
      label: 'Inductancia',
      kind: 'select',
      default: String(1e-3),
      options: INDUCTOR_VALUES.map((l) => ({ value: String(l), label: `${si(l, 'H', 2)} (DCR ${si(inductorDcr(l), 'Ω', 2)})` })),
    },
  ],
  electrical: {
    model: 'inductor',
    documentation: 'L ideal en serie con la resistencia del devanado (DCR). En continua equivale a la DCR; en el transitorio v = L·di/dt.',
  },
  specs: [
    ['Corriente máx.', '≈ 0,1–1 A según valor'],
    ['Separación de patas', '5,08 mm'],
  ],
};
