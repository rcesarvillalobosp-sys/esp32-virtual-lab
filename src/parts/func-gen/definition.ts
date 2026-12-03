import type { ComponentDefinition, PinDefinition } from '../../core/types';

/**
 * Generador de funciones de 1 canal (0,1 Hz – 100 kHz, hasta 20 Vpp), salida de 50 Ω flotante.
 * Marco local: frente hacia +Z, base en y = 0.
 */
export const FG_DIM = { w: 150, h: 70, d: 190 };
export const FG_FRONT_Z = FG_DIM.d / 2;
export const FG_POST = { length: 12, y: 18, outX: 40, comX: 58 };
export const FG_LIMITS = { fMin: 0.1, fMax: 100_000, vppMax: 20, offsetMax: 10 };

export type Waveform = 'sine' | 'square' | 'triangle';
export const WAVEFORMS: { value: Waveform; label: string }[] = [
  { value: 'sine', label: 'Senoidal' },
  { value: 'square', label: 'Cuadrada' },
  { value: 'triangle', label: 'Triangular' },
];

const PINS: PinDefinition[] = [
  {
    id: 'out',
    label: 'OUT',
    name: 'Salida (50 Ω)',
    local: { x: FG_POST.outX, z: FG_FRONT_Z + FG_POST.length },
    attachY: FG_POST.y,
    mount: 'post',
    role: 'supply-pos',
    preferredWire: 'yellow',
  },
  {
    id: 'com',
    label: 'COM',
    name: 'Común',
    local: { x: FG_POST.comX, z: FG_FRONT_Z + FG_POST.length },
    attachY: FG_POST.y,
    mount: 'post',
    role: 'supply-neg',
    preferredWire: 'black',
    notes: ['Únalo a GND del circuito.'],
  },
];

/** Valor instantáneo de la forma de onda: offset + amplitud·forma(t). */
export function waveValue(wave: Waveform, freq: number, vpp: number, offset: number, t: number) {
  const ph = (t * freq) % 1;
  const a = vpp / 2;
  switch (wave) {
    case 'square':
      return offset + (ph < 0.5 ? a : -a);
    case 'triangle':
      return offset + a * (ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph);
    default:
      return offset + a * Math.sin(2 * Math.PI * ph);
  }
}

export const funcGen: ComponentDefinition = {
  id: 'func-gen',
  name: 'Generador de funciones',
  shortName: 'Generador',
  category: 'instruments',
  version: '1.0.0',
  description:
    'Fuente de señal periódica: senoidal, cuadrada o triangular, con frecuencia, amplitud pico a pico y nivel de continua (offset) ajustables. Salida de 50 Ω.',
  designator: 'GF',
  support: {
    visual: 'ready',
    electrical: 'ready',
    notes: 'En la vista en continua solo cuenta su valor medio (el offset); la forma de onda actúa en el análisis transitorio (osciloscopio).',
  },
  footprint: () => ({ minX: -FG_DIM.w / 2, maxX: FG_DIM.w / 2, minZ: -FG_DIM.d / 2, maxZ: FG_FRONT_Z + FG_POST.length, height: FG_DIM.h }),
  pins: () => PINS,
  params: [
    { key: 'wave', label: 'Forma de onda', kind: 'select', default: 'sine', options: WAVEFORMS, hidden: true },
    { key: 'freq', label: 'Frecuencia', kind: 'number', unit: 'Hz', min: FG_LIMITS.fMin, max: FG_LIMITS.fMax, step: 0.1, default: 1000, hidden: true },
    { key: 'vpp', label: 'Amplitud', kind: 'number', unit: 'Vpp', min: 0, max: FG_LIMITS.vppMax, step: 0.01, default: 2, hidden: true },
    { key: 'offset', label: 'Offset', kind: 'number', unit: 'V', min: -FG_LIMITS.offsetMax, max: FG_LIMITS.offsetMax, step: 0.01, default: 0, hidden: true },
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
    model: 'func-gen',
    documentation: 'Fuente de tensión v(t) = offset + Vpp/2·forma(f·t) con 50 Ω en serie. En continua vale su media (offset).',
  },
  specs: [
    ['Frecuencia', '0,1 Hz – 100 kHz'],
    ['Amplitud', '0–20 Vpp en vacío'],
    ['Impedancia de salida', '50 Ω'],
  ],
};
