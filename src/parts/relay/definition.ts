import { PITCH } from '../../core/geometry';
import type { ComponentDefinition } from '../../core/types';
import { headerPins, moduleFootprint, PCB_TOP } from '../moduleHeader';

export const RELAY_W = 17;
export const RELAY_D = 40;
/** Bornes de tornillo NO / COM / NC en el extremo opuesto a la tira de pines. */
export const RELAY_TERMINAL_Z = -RELAY_D + 6;
export const RELAY_TERMINAL_X = [PITCH - 5, PITCH, PITCH + 5];

export const relayModule: ComponentDefinition = {
  id: 'relay-module',
  name: 'Módulo de relé de 5 V (1 canal)',
  shortName: 'Relé 5 V',
  category: 'actuators',
  version: '1.0.0',
  description:
    'Relé SRD-05VDC con transistor de excitación, diodo de rueda libre y LED. La bobina se alimenta de VCC (5 V); IN la activa. Los contactos NO/COM/NC conmutan otro circuito.',
  designator: 'K',
  support: {
    visual: 'ready',
    electrical: 'ready',
    notes: 'Contactos ideales de 50 mΩ, sin rebotes ni tiempo de conmutación (≈ 10 ms en el real).',
  },
  footprint: () => moduleFootprint(PITCH, RELAY_W, RELAY_D, 18),
  pins: () => [
    ...headerPins([
      { id: 'in', label: 'IN', name: 'Entrada de control', role: 'passive' },
      { id: 'vcc', label: 'VCC', name: 'Alimentación de la bobina (5 V)', role: 'passive' },
      { id: 'gnd', label: 'GND', name: 'Masa', role: 'passive' },
    ]),
    ...(['no', 'com', 'nc'] as const).map((id, k) => ({
      id,
      label: id.toUpperCase(),
      name: id === 'no' ? 'Normalmente abierto' : id === 'com' ? 'Común' : 'Normalmente cerrado',
      local: { x: RELAY_TERMINAL_X[k], z: RELAY_TERMINAL_Z },
      attachY: PCB_TOP + 8,
      mount: 'post' as const,
      role: 'passive' as const,
    })),
  ],
  params: [
    {
      key: 'trigger',
      label: 'Disparo',
      kind: 'select',
      default: 'high',
      options: [
        { value: 'high', label: 'Activo en alto (IN > 1,2 V)' },
        { value: 'low', label: 'Activo en bajo (IN a GND)' },
      ],
    },
  ],
  electrical: {
    model: 'relay',
    documentation:
      'Entrada: 4,7 kΩ. Bobina de 70 Ω (≈ 71 mA a 5 V) entre VCC y GND cuando está activa. Cierra con IN activo y VCC ≥ 3,75 V; mantiene hasta que IN se desactiva. Contactos de 50 mΩ.',
  },
  specs: [
    ['Bobina', '5 V, 70 Ω, 0,36 W'],
    ['Contactos', '10 A 250 V CA / 10 A 30 V CC'],
  ],
};
