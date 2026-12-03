import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';
import { si } from '../../sim/format';

/** Valores normalizados (serie E3/E6) que se ofrecen en el selector. */
export const CERAMIC_VALUES = [10e-12, 22e-12, 100e-12, 1e-9, 4.7e-9, 10e-9, 47e-9, 100e-9, 220e-9, 470e-9, 1e-6];
export const ELECTROLYTIC_VALUES = [1e-6, 4.7e-6, 10e-6, 22e-6, 47e-6, 100e-6, 220e-6, 470e-6, 1000e-6];
export const ELECTROLYTIC_RATINGS = [6.3, 10, 16, 25, 35, 50];

export const capLabel = (c: number) => si(c, 'F', 2);
/** Código impreso en los cerámicos: dos cifras y el número de ceros en pF (104 = 100 nF). */
export function ceramicCode(c: number) {
  const pf = Math.round(c * 1e12);
  if (pf < 100) return String(pf);
  const exp = Math.floor(Math.log10(pf)) - 1;
  return `${Math.round(pf / 10 ** exp)}${exp}`;
}

/**
 * ESR típica de un electrolítico de aluminio de uso general (≈ tan δ / (2π·120 Hz·C), tan δ ≈ 0,2
 * para 16 V), limitada entre 0,05 y 20 Ω.
 */
export const electrolyticEsr = (c: number) => Math.min(20, Math.max(0.05, 0.2 / (2 * Math.PI * 120 * c)));

const leg = (id: string, label: string, name: string, x: number, role: PinDefinition['role'] = 'passive', notes?: string[]): PinDefinition => ({
  id,
  label,
  name,
  local: { x, z: 0 },
  attachY: 1.2,
  mount: 'male',
  role,
  notes,
});

export const ceramicCapacitor: ComponentDefinition = {
  id: 'capacitor-ceramic',
  name: 'Condensador cerámico',
  shortName: 'Cerámico',
  category: 'passives',
  version: '1.0.0',
  description: 'Condensador de disco cerámico, sin polaridad. Típico para desacoplo (100 nF) y filtros.',
  designator: 'C',
  support: { visual: 'ready', electrical: 'ready', notes: 'Ideal: sin ESR, sin dependencia de la tensión (X7R/Y5V) ni de la temperatura.' },
  footprint: () => ({ minX: -1.5, maxX: 2 * PITCH + 1.5, minZ: -1.8, maxZ: 1.8, height: 9 }),
  pins: () => [leg('p1', '1', 'Terminal 1', 0), leg('p2', '2', 'Terminal 2', 2 * PITCH)],
  params: [
    {
      key: 'capacitance',
      label: 'Capacidad',
      kind: 'select',
      default: String(100e-9),
      options: CERAMIC_VALUES.map((c) => ({ value: String(c), label: `${capLabel(c)} (${ceramicCode(c)})` })),
    },
  ],
  electrical: {
    model: 'capacitor',
    documentation: 'En continua es un circuito abierto. En el análisis transitorio: i = C·dv/dt (modelo compañero de Euler implícito).',
  },
  specs: [
    ['Tensión', '50 V'],
    ['Separación de patas', '5,08 mm'],
  ],
};

export const electrolyticCapacitor: ComponentDefinition = {
  id: 'capacitor-electrolytic',
  name: 'Condensador electrolítico',
  shortName: 'Electrolítico',
  category: 'passives',
  version: '1.0.0',
  description: 'Condensador de aluminio polarizado: el terminal − (franja de la funda, pata corta) va al lado negativo. Para filtrado y reserva de energía.',
  designator: 'C',
  support: { visual: 'ready', electrical: 'ready', notes: 'Con ESR típica en serie. Sin corriente de fuga ni envejecimiento.' },
  footprint: () => ({ minX: PITCH - 3.2, maxX: PITCH + 3.2, minZ: -3.2, maxZ: 3.2, height: 15 }),
  pins: () => [
    leg('pos', '+', 'Positivo (pata larga)', 0, 'passive', ['Va hacia la tensión más alta.']),
    leg('neg', '−', 'Negativo (franja)', 2 * PITCH, 'passive', ['Va hacia GND o la tensión más baja.']),
  ],
  params: [
    {
      key: 'capacitance',
      label: 'Capacidad',
      kind: 'select',
      default: String(100e-6),
      options: ELECTROLYTIC_VALUES.map((c) => ({ value: String(c), label: capLabel(c) })),
    },
    {
      key: 'rating',
      label: 'Tensión nominal',
      kind: 'select',
      default: '16',
      options: ELECTROLYTIC_RATINGS.map((v) => ({ value: String(v), label: `${String(v).replace('.', ',')} V` })),
    },
  ],
  electrical: {
    model: 'capacitor',
    documentation: 'C con su ESR en serie. Avisa con tensión inversa (> 1 V) o por encima de la nominal: el electrolito se descompone y el condensador puede reventar.',
  },
  specs: [
    ['Tolerancia', '±20 %'],
    ['Temperatura', '−40…85 °C'],
  ],
};
