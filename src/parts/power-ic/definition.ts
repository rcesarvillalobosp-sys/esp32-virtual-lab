import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';

/* ───────────── Optoacoplador PC817 ───────────── */

export const PC817 = { ctr: 1.0, betaF: 300, ledVf: 1.2, ifMax: 0.05, icMax: 0.05, vceoMax: 35 };

/**
 * DIP-4 a caballo del canal central: pines 1 (ánodo) y 2 (cátodo) en una fila, 4 (colector) y
 * 3 (emisor) en la fila de enfrente, a 7,62 mm.
 */
export const pc817: ComponentDefinition = {
  id: 'optocoupler-pc817',
  name: 'Optoacoplador PC817',
  shortName: 'PC817',
  category: 'semiconductors',
  version: '1.0.0',
  description:
    'Un LED infrarrojo y un fototransistor en el mismo encapsulado, sin conexión eléctrica entre ellos (aislamiento de 5 kV). Sirve para gobernar circuitos con otra masa o proteger el ESP32.',
  designator: 'U',
  support: { visual: 'ready', electrical: 'ready', notes: 'CTR del 100 % (rango A). Fototransistor de Ebers-Moll con β = 300. Sin tiempos de conmutación (≈ 4 µs en el real).' },
  footprint: () => ({ minX: -1.5, maxX: PITCH + 1.5, minZ: -3 * PITCH - 0.8, maxZ: 0.8, height: 4.5 }),
  pins: (): PinDefinition[] => [
    { id: 'A', label: '1', name: 'Ánodo del LED', local: { x: 0, z: 0 }, attachY: 1.2, mount: 'male', role: 'anode', notes: ['Pin 1, marcado con un punto.'] },
    { id: 'K', label: '2', name: 'Cátodo del LED', local: { x: PITCH, z: 0 }, attachY: 1.2, mount: 'male', role: 'cathode' },
    { id: 'E', label: '3', name: 'Emisor', local: { x: PITCH, z: -3 * PITCH }, attachY: 1.2, mount: 'male', role: 'passive' },
    { id: 'C', label: '4', name: 'Colector', local: { x: 0, z: -3 * PITCH }, attachY: 1.2, mount: 'male', role: 'passive' },
  ],
  params: [],
  electrical: {
    model: 'optocoupler',
    documentation: 'LED IR (Vf ≈ 1,2 V a 20 mA). La corriente del LED inyecta en la base del fototransistor CTR/β · I_F, así Ic = CTR · I_F en zona activa y satura si la carga lo limita.',
  },
  specs: [
    ['CTR', '80–160 % (modelo: 100 %)'],
    ['If máx.', '50 mA'],
    ['Vceo', '35 V'],
    ['Aislamiento', '5000 Vrms'],
  ],
};

/* ───────────── Reguladores lineales ───────────── */

export const REGULATORS = {
  L7805: { label: 'L7805 (5 V, 1,5 A)', vout: 5, dropout: 2, iq: 0.005, iMax: 1.5, vinMax: 35, pins: ['in', 'gnd', 'out'] as const },
  LD1117V33: { label: 'LD1117V33 (3,3 V, 0,8 A)', vout: 3.3, dropout: 1.1, iq: 0.005, iMax: 0.8, vinMax: 15, pins: ['gnd', 'out', 'in'] as const },
} as const;
export type RegulatorModel = keyof typeof REGULATORS;
export const regulatorOf = (params: Record<string, unknown>) => REGULATORS[(params.model as RegulatorModel) ?? 'L7805'] ?? REGULATORS.L7805;
/** TO-220 al aire: ≈ 50 °C/W; a partir de ≈ 1,5 W necesita disipador. */
export const REG_P_NO_SINK = 1.5;

const NAMES = { in: 'Entrada', gnd: 'Masa', out: 'Salida' } as const;

export const linearRegulator: ComponentDefinition = {
  id: 'linear-regulator',
  name: 'Regulador lineal (L7805 / LD1117V33)',
  shortName: 'Regulador lineal',
  category: 'semiconductors',
  version: '1.0.0',
  description:
    'Mantiene una tensión fija en la salida mientras la entrada supere la salida más su caída mínima. La diferencia de tensión por la corriente se disipa en calor. Ojo: el L7805 y el LD1117 tienen el patillaje distinto.',
  designator: 'U',
  support: { visual: 'ready', electrical: 'ready', notes: 'Regulación, caída mínima, límite de corriente y potencia disipada. Necesita sus condensadores en el montaje real (no se modela la estabilidad).' },
  footprint: () => ({ minX: -2.5, maxX: 2 * PITCH + 2.5, minZ: -3, maxZ: 2, height: 22 }),
  pins: (params) =>
    regulatorOf(params).pins.map((id, k) => ({
      id,
      label: id === 'in' ? 'IN' : id === 'out' ? 'OUT' : 'GND',
      name: NAMES[id],
      local: { x: k * PITCH, z: 0 },
      attachY: 1.2,
      mount: 'male' as const,
      role: 'passive' as const,
    })),
  params: [
    {
      key: 'model',
      label: 'Modelo',
      kind: 'select',
      default: 'L7805',
      options: (Object.keys(REGULATORS) as RegulatorModel[]).map((k) => ({ value: k, label: `${REGULATORS[k].label} · patillas ${REGULATORS[k].pins.map((p) => p.toUpperCase()).join('-')}` })),
    },
  ],
  electrical: {
    model: 'regulator',
    documentation: 'Modos: regulando (fuente de Vout; la entrada aporta la corriente de salida + Iq), en caída (Vout = Vin − caída) y apagado. Avisa por encima de su corriente máxima y de ≈ 1,5 W sin disipador.',
  },
  specs: [
    ['L7805', '5 V, 1,5 A, caída 2 V, patillas IN-GND-OUT'],
    ['LD1117V33', '3,3 V, 0,8 A, caída 1,1 V, patillas GND-OUT-IN'],
  ],
};
