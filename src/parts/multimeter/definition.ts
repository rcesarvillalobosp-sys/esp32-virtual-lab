import type { ComponentDefinition, PinDefinition } from '../../core/types';

/**
 * Multímetro digital de mano, apoyado boca arriba sobre la mesa.
 * Marco local: pantalla hacia −Z (lejos del usuario), jacks hacia +Z; base en y = 0.
 */
export const DMM_DIM = { w: 92, h: 38, d: 182 };
export const DMM_JACK_Z = 66;
export const DMM_JACK_X = { a: -33, ma: -11, com: 11, vo: 33 };

export type DmmMode = 'off' | 'vdc' | 'ma' | 'a' | 'ohm' | 'cont' | 'diode';

/** Posiciones del selector en el orden del dial (de izquierda a derecha). */
export const DMM_MODES: { value: DmmMode; label: string; short: string }[] = [
  { value: 'off', label: 'Apagado', short: 'OFF' },
  { value: 'vdc', label: 'Tensión continua', short: 'V⎓' },
  { value: 'ohm', label: 'Resistencia', short: 'Ω' },
  { value: 'cont', label: 'Continuidad', short: '·)))' },
  { value: 'diode', label: 'Prueba de diodos', short: '→|' },
  { value: 'ma', label: 'Corriente (mA)', short: 'mA⎓' },
  { value: 'a', label: 'Corriente (10 A)', short: 'A⎓' },
];

const jack = (id: string, label: string, x: number, color: 'red' | 'black', notes: string[]): PinDefinition => ({
  id,
  label,
  name: `Jack ${label}`,
  local: { x, z: DMM_JACK_Z },
  attachY: DMM_DIM.h,
  mount: 'post',
  role: 'meter',
  preferredWire: color,
  notes,
});

const PINS: PinDefinition[] = [
  jack('A', '10A', DMM_JACK_X.a, 'red', ['Corriente hasta 10 A. Derivación de 11 mΩ siempre unida a COM, con fusible de 10 A.']),
  jack('mA', 'mA', DMM_JACK_X.ma, 'red', ['Corriente hasta 400 mA. Derivación de 1,1 Ω siempre unida a COM, con fusible de 400 mA.']),
  jack('COM', 'COM', DMM_JACK_X.com, 'black', ['Común: punta negra.']),
  jack('VO', 'VΩ', DMM_JACK_X.vo, 'red', ['Tensión, resistencia, continuidad y diodos: punta roja.']),
];

export const multimeter: ComponentDefinition = {
  id: 'multimeter',
  name: 'Multímetro digital',
  shortName: 'Multímetro',
  category: 'instruments',
  version: '1.0.0',
  description:
    'Multímetro de 6000 cuentas con autorrango: tensión continua, corriente (mA y 10 A), resistencia, continuidad y prueba de diodos. Las puntas son cables que salen de sus jacks.',
  designator: 'MM',
  support: {
    visual: 'ready',
    electrical: 'ready',
    notes: 'Tensión y corriente alterna llegarán con el análisis transitorio (fase 5).',
  },
  footprint: () => ({ minX: -DMM_DIM.w / 2, maxX: DMM_DIM.w / 2, minZ: -DMM_DIM.d / 2, maxZ: DMM_DIM.d / 2, height: DMM_DIM.h }),
  pins: () => PINS,
  params: [
    {
      key: 'mode',
      label: 'Función',
      kind: 'select',
      default: 'vdc',
      options: DMM_MODES.map((m) => ({ value: m.value, label: m.label })),
      hidden: true,
    },
    { key: 'fuseMA', label: 'Fusible mA', kind: 'select', default: 'ok', options: [{ value: 'ok', label: 'Bien' }, { value: 'blown', label: 'Fundido' }], hidden: true },
    { key: 'fuseA', label: 'Fusible 10 A', kind: 'select', default: 'ok', options: [{ value: 'ok', label: 'Bien' }, { value: 'blown', label: 'Fundido' }], hidden: true },
  ],
  electrical: {
    model: 'multimeter',
    documentation:
      'V⎓: 10 MΩ entre VΩ y COM (carga el circuito como un instrumento real). mA y 10 A: derivaciones de 1,1 Ω y 11 mΩ siempre unidas a COM. Ω: óhmetro radiométrico (1 V a través de una resistencia de referencia de 1 kΩ a 10 MΩ, autorrango). Continuidad: rango de 1 kΩ, pita por debajo de 50 Ω. Diodos: 3 V a través de 2,2 kΩ (≈ 1 mA).',
  },
  specs: [
    ['Cuentas', '6000, autorrango'],
    ['Impedancia de entrada', '10 MΩ'],
    ['Corriente', '400 mA (fusible) / 10 A (fusible)'],
    ['Resistencia', 'hasta 60 MΩ'],
    ['Continuidad', 'pitido < 50 Ω'],
    ['Diodos', '≈ 1 mA, hasta 2,9 V'],
  ],
};
