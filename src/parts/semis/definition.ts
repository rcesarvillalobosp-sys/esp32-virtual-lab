import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';

/** Semiconductores discretos: diodo rectificador, transistor NPN y MOSFET de nivel lógico. */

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

/** Parámetros de los modelos (datos de catálogo típicos). */
export const D1N4007 = { vf: 0.93, iRef: 1, n: 1.8, rs: 0.03, ifMax: 1, vrMax: 1000 };
export const Q2N2222 = { is: 1e-14, isBC: 2e-14, betaF: 150, betaR: 4, rb: 10, rc: 0.3, icMax: 0.6, pMax: 0.5, vceoMax: 40 };
/** IRLZ44N: Vth ≈ 1,8 V; kp ajustado a Rds(on) ≈ 22 mΩ con Vgs = 5 V y ≈ 50 mΩ con 3,3 V. */
export const MOS_IRLZ44N = { vth: 1.8, kp: 14.2, lambda: 0.002, vgsMax: 16, vdsMax: 55, idMax: 47, pNoSink: 2, vAval: 59.3 };

export const DIODE_SPACING = 4 * PITCH;

export const diode1n4007: ComponentDefinition = {
  id: 'diode-1n4007',
  name: 'Diodo rectificador 1N4007',
  shortName: '1N4007',
  category: 'semiconductors',
  version: '1.0.0',
  description: 'Diodo de silicio de 1 A / 1000 V. La franja plateada marca el cátodo. Uso típico: protección contra la inversa y diodo de rueda libre en cargas inductivas (motores, relés).',
  designator: 'D',
  support: { visual: 'ready', electrical: 'ready', notes: 'Modelo de Shockley con resistencia serie. Sin tiempo de recuperación inversa ni ruptura.' },
  footprint: () => ({ minX: -1, maxX: DIODE_SPACING + 1, minZ: -1.8, maxZ: 1.8, height: 4 }),
  pins: () => [leg('A', 'A', 'Ánodo', 0, 'anode'), leg('K', 'K', 'Cátodo (franja)', DIODE_SPACING, 'cathode', ['Lado de la franja plateada.'])],
  params: [],
  electrical: { model: 'diode', documentation: 'I = Is·(e^(V/(n·Vt)) − 1) ajustado a Vf = 0,93 V con 1 A, con 30 mΩ en serie.' },
  specs: [
    ['Corriente media', '1 A'],
    ['Tensión inversa', '1000 V'],
    ['Vf', '≈ 0,7 V a 10 mA, 0,93 V a 1 A'],
  ],
};

export const npn2n2222: ComponentDefinition = {
  id: 'npn-2n2222',
  name: 'Transistor NPN PN2222A',
  shortName: 'NPN 2N2222',
  category: 'semiconductors',
  version: '1.0.0',
  description:
    'Transistor bipolar de pequeña señal (600 mA, 40 V). Como interruptor: corriente de base ≥ Ic/10 para saturarlo. Patillaje con la cara plana al frente: E, B, C.',
  designator: 'Q',
  support: { visual: 'ready', electrical: 'ready', notes: 'Modelo de Ebers-Moll de transporte (βF = 150, βR = 4). Sin capacidades ni efecto Early.' },
  footprint: () => ({ minX: -1.2, maxX: 2 * PITCH + 1.2, minZ: -2.2, maxZ: 1.6, height: 9 }),
  pins: () => [leg('E', 'E', 'Emisor', 0), leg('B', 'B', 'Base', PITCH), leg('C', 'C', 'Colector', 2 * PITCH)],
  params: [],
  electrical: { model: 'bjt', documentation: 'Ebers-Moll: diodos B-E y B-C con fuentes controladas βF·I_F (C→E) y βR·I_R (E→C). Saturación, corte y zona activa salen del modelo.' },
  specs: [
    ['Ic máx.', '600 mA'],
    ['Vceo', '40 V'],
    ['hFE', '100–300 (modelo: 150)'],
    ['Potencia', '0,5 W'],
  ],
};

export const mosfetIrlz44n: ComponentDefinition = {
  id: 'mosfet-irlz44n',
  name: 'MOSFET de canal N IRLZ44N (nivel lógico)',
  shortName: 'MOSFET IRLZ44N',
  category: 'semiconductors',
  version: '1.0.0',
  description:
    'Interruptor de potencia controlado por tensión: con 3,3 V en la puerta conduce con unas decenas de mΩ. Patillaje (frente con el texto): G, D, S. Lleva diodo interno de S a D.',
  designator: 'Q',
  support: { visual: 'ready', electrical: 'ready', notes: 'Modelo cuadrático (nivel 1) con diodo de cuerpo y avalancha a ≈ 60 V. Sin capacidades de puerta.' },
  footprint: () => ({ minX: -2.5, maxX: 2 * PITCH + 2.5, minZ: -3, maxZ: 2, height: 22 }),
  pins: () => [
    leg('G', 'G', 'Puerta', 0, 'passive', ['Póngale una resistencia de 10 kΩ a S para que no quede flotando.']),
    leg('D', 'D', 'Drenador', PITCH),
    leg('S', 'S', 'Fuente', 2 * PITCH),
  ],
  params: [],
  electrical: { model: 'mosfet', documentation: 'Id = kp/2·(Vgs − Vth)² en saturación, kp·((Vgs − Vth)·Vds − Vds²/2) en triodo; Vth = 1,8 V, kp = 14,2 A/V². Diodo de cuerpo S → D.' },
  specs: [
    ['Vds', '55 V'],
    ['Id', '47 A (con disipador)'],
    ['Rds(on)', '22 mΩ (Vgs = 5 V), ≈ 50 mΩ (3,3 V)'],
    ['Vgs máx.', '±16 V'],
  ],
};

export const pnp2n2907: ComponentDefinition = {
  ...npn2n2222,
  id: 'pnp-2n2907',
  name: 'Transistor PNP PN2907A',
  shortName: 'PNP 2N2907',
  description:
    'Complementario del PN2222A (600 mA, 40 V). Conmuta el lado alto: emisor a la alimentación y la carga en el colector; conduce cuando la base está por debajo del emisor. Patillaje con la cara plana al frente: E, B, C.',
  electrical: { model: 'bjt-pnp', documentation: 'Ebers-Moll de transporte con polaridad PNP: diodos E-B y C-B y fuentes βF·I_F (E→C) y βR·I_R (C→E).' },
};
