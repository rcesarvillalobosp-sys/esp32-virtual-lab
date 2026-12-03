import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';

/** LED de 5 mm de orificio pasante. Ánodo (pata larga) en el origen, cátodo a 2,54 mm. */

export const LED_COLORS: Record<
  string,
  { label: string; lens: string; emit: string; vf: number; wavelength: string }
> = {
  red: { label: 'Rojo', lens: '#d8261e', emit: '#ff3b2f', vf: 2.0, wavelength: '625 nm' },
  orange: { label: 'Naranja', lens: '#e8741c', emit: '#ff8a1f', vf: 2.0, wavelength: '605 nm' },
  yellow: { label: 'Amarillo', lens: '#e6c41a', emit: '#ffe14a', vf: 2.1, wavelength: '590 nm' },
  green: { label: 'Verde', lens: '#2fb04a', emit: '#4dff6a', vf: 3.0, wavelength: '525 nm' },
  blue: { label: 'Azul', lens: '#2a63e0', emit: '#4f86ff', vf: 3.1, wavelength: '470 nm' },
  white: { label: 'Blanco', lens: '#e9eef2', emit: '#ffffff', vf: 3.1, wavelength: '—' },
};

export const LED_GEOMETRY = { lensRadius: 2.5, bodyHeight: 5.6, flangeRadius: 2.9, lift: 3.0 };

const PINS: PinDefinition[] = [
  {
    id: 'A',
    label: 'A',
    name: 'Ánodo (+)',
    local: { x: 0, z: 0 },
    attachY: 1.2,
    mount: 'male',
    role: 'anode',
    notes: ['Pata larga. Va hacia el lado positivo.'],
  },
  {
    id: 'K',
    label: 'K',
    name: 'Cátodo (−)',
    local: { x: PITCH, z: 0 },
    attachY: 1.2,
    mount: 'male',
    role: 'cathode',
    notes: ['Pata corta, del lado plano de la cápsula. Va hacia GND.'],
  },
];

export const led5mm: ComponentDefinition = {
  id: 'led-5mm',
  name: 'LED de 5 mm',
  shortName: 'LED 5 mm',
  category: 'actuators',
  version: '1.0.0',
  description: 'Diodo emisor de luz difuso de 5 mm, 20 mA nominales.',
  designator: 'D',
  support: {
    visual: 'ready',
    electrical: 'partial',
    notes: 'Polaridad y resistencia limitadora se verifican. Encendido según la corriente real: Fase 2.',
  },
  footprint: () => ({
    minX: PITCH / 2 - LED_GEOMETRY.flangeRadius,
    maxX: PITCH / 2 + LED_GEOMETRY.flangeRadius,
    minZ: -LED_GEOMETRY.flangeRadius,
    maxZ: LED_GEOMETRY.flangeRadius,
    height: LED_GEOMETRY.lift + LED_GEOMETRY.bodyHeight + LED_GEOMETRY.lensRadius,
  }),
  pins: () => PINS,
  params: [
    {
      key: 'color',
      label: 'Color',
      kind: 'select',
      default: 'red',
      options: Object.entries(LED_COLORS).map(([value, c]) => ({
        value,
        label: `${c.label} · Vf ≈ ${c.vf.toFixed(1).replace('.', ',')} V`,
      })),
    },
  ],
  electrical: {
    model: 'led',
    documentation:
      'Fase 2: diodo de Shockley I = Is·(e^(V/(n·Vt)) − 1) con Is y n ajustados a la Vf típica a 20 mA de cada color, más resistencia serie. Brillo proporcional a la corriente.',
  },
  specs: [
    ['Corriente nominal', '20 mA'],
    ['Corriente máxima', '30 mA continua'],
    ['Tensión inversa máx.', '5 V'],
    ['Separación de patas', '2,54 mm'],
  ],
};
