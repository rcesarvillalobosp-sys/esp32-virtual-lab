import type { ComponentDefinition, PinDefinition } from '../../core/types';

/**
 * Fuente de alimentación de laboratorio regulable (30 V / 3 A), con salida flotante.
 * Marco local: frente del instrumento hacia +Z (hacia el usuario), base en y = 0.
 */
export const PSU_DIM = { w: 130, h: 118, d: 210 };
export const PSU_FRONT_Z = PSU_DIM.d / 2;
export const PSU_POST = { length: 13, y: 20, posX: 26, negX: 48 };
export const PSU_LIMITS = { vMax: 30, iMax: 3 };

const PINS: PinDefinition[] = [
  {
    id: 'pos',
    label: '+',
    name: 'Salida +',
    local: { x: PSU_POST.posX, z: PSU_FRONT_Z + PSU_POST.length },
    attachY: PSU_POST.y,
    mount: 'post',
    role: 'supply-pos',
    preferredWire: 'red',
    notes: ['Borne positivo de la salida flotante.'],
  },
  {
    id: 'neg',
    label: '−',
    name: 'Salida −',
    local: { x: PSU_POST.negX, z: PSU_FRONT_Z + PSU_POST.length },
    attachY: PSU_POST.y,
    mount: 'post',
    role: 'supply-neg',
    preferredWire: 'black',
    notes: ['Borne negativo. Únalo a GND del circuito para tener una referencia común.'],
  },
];

export const benchPsu: ComponentDefinition = {
  id: 'bench-psu',
  name: 'Fuente de alimentación de laboratorio',
  shortName: 'Fuente DC 30 V / 3 A',
  category: 'instruments',
  version: '1.0.0',
  description:
    'Fuente regulable con limitación de corriente: mantiene la tensión ajustada (CV) y, si la carga pide más que el límite, entrega solo esa corriente (CC).',
  designator: 'FA',
  support: {
    visual: 'ready',
    electrical: 'ready',
    notes: 'Modelo CV/CC completo. No absorbe corriente (no es una fuente de cuatro cuadrantes).',
  },
  footprint: () => ({
    minX: -PSU_DIM.w / 2,
    maxX: PSU_DIM.w / 2,
    minZ: -PSU_DIM.d / 2,
    maxZ: PSU_FRONT_Z + PSU_POST.length,
    height: PSU_DIM.h,
  }),
  pins: () => PINS,
  params: [
    { key: 'voltage', label: 'Tensión', kind: 'number', unit: 'V', min: 0, max: PSU_LIMITS.vMax, step: 0.1, default: 5, hidden: true },
    { key: 'current', label: 'Límite de corriente', kind: 'number', unit: 'A', min: 0, max: PSU_LIMITS.iMax, step: 0.01, default: 0.5, hidden: true },
    {
      key: 'output',
      label: 'Salida',
      kind: 'select',
      default: 'off',
      options: [
        { value: 'off', label: 'Apagada' },
        { value: 'on', label: 'Encendida' },
      ],
      hidden: true,
    },
  ],
  electrical: {
    model: 'bench-psu',
    documentation:
      'CV: fuente de tensión ideal con 10 mΩ de resistencia de salida. CC: fuente de corriente igual al límite, con una resistencia de 1 MΩ entre bornes. Cambia de CV a CC cuando la corriente supera el límite y vuelve a CV cuando la tensión alcanza la ajustada.',
  },
  specs: [
    ['Tensión', '0–30 V, pasos de 0,1 V'],
    ['Corriente', '0–3 A, pasos de 10 mA'],
    ['Modos', 'CV (tensión constante) / CC (corriente constante)'],
    ['Salida', 'flotante, bornes de 4 mm'],
    ['Resistencia de salida', '10 mΩ (modelo)'],
  ],
};
