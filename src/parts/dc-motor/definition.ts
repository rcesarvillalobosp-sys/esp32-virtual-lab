import type { ComponentDefinition } from '../../core/types';

/**
 * Motor de corriente continua de imanes permanentes tipo "130" (3–6 V).
 * Parámetros ajustados a sus datos típicos a 6 V: ≈ 11 000 rpm y 0,15 A en vacío, ≈ 2 A con el
 * eje bloqueado.
 */
export const MOTOR = {
  /** Resistencia del inducido (Ω) e inductancia (H). */
  ra: 3,
  la: 1e-3,
  /** Constante de par y de fuerza contraelectromotriz (V·s/rad = N·m/A). */
  k: 0.0048,
  /** Fricción viscosa propia (N·m·s/rad) e inercia del rotor (kg·m²). */
  b: 6.25e-7,
  j: 1e-7,
  vMax: 6,
};

/** Carga mecánica en el eje: fricción viscosa adicional (N·m·s/rad). */
export const MOTOR_LOADS = {
  free: { label: 'Libre (solo el rotor)', b: 0 },
  fan: { label: 'Hélice pequeña', b: 1.5e-6 },
  heavy: { label: 'Carga pesada', b: 8e-6 },
  stall: { label: 'Eje bloqueado', b: 1 },
} as const;
export type MotorLoad = keyof typeof MOTOR_LOADS;

export const MOTOR_DIM = { can: 20, len: 25, shaft: 9 };
export const MOTOR_POST_X = [-4, 4];

export const dcMotor: ComponentDefinition = {
  id: 'dc-motor',
  name: 'Motor DC de 3–6 V (tipo 130)',
  shortName: 'Motor DC',
  category: 'actuators',
  version: '1.0.0',
  description:
    'Motor de escobillas: la corriente produce par (τ = k·i) y el giro genera una tensión opuesta (fcem = k·ω). Gira al revés si se invierte la polaridad. Nunca se conecta directo a un GPIO: necesita un transistor, MOSFET o driver.',
  designator: 'M',
  support: {
    visual: 'ready',
    electrical: 'ready',
    notes: 'Modelo electromecánico lineal: R, L, fcem, inercia y fricción viscosa. Sin rozamiento seco ni rizado de escobillas. La animación gira a 1/200 de la velocidad real.',
  },
  footprint: () => ({ minX: -MOTOR_DIM.len / 2 - MOTOR_DIM.shaft - 8, maxX: MOTOR_DIM.len / 2 + 2, minZ: -MOTOR_DIM.can / 2, maxZ: MOTOR_DIM.can / 2 + 8, height: MOTOR_DIM.can + 2 }),
  pins: () => [
    { id: 'p', label: '+', name: 'Terminal + (rojo)', local: { x: MOTOR_POST_X[1], z: MOTOR_DIM.can / 2 + 6 }, attachY: 4, mount: 'post', role: 'passive', preferredWire: 'red' },
    { id: 'n', label: '−', name: 'Terminal − (negro)', local: { x: MOTOR_POST_X[0], z: MOTOR_DIM.can / 2 + 6 }, attachY: 4, mount: 'post', role: 'passive', preferredWire: 'black' },
  ],
  params: [
    {
      key: 'load',
      label: 'Carga en el eje',
      kind: 'select',
      default: 'fan',
      options: (Object.keys(MOTOR_LOADS) as MotorLoad[]).map((k) => ({ value: k, label: MOTOR_LOADS[k].label })),
    },
  ],
  electrical: {
    model: 'dc-motor',
    documentation:
      'Inducido: Ra = 3 Ω, La = 1 mH y fcem k·ω (k = 4,8 mV·s/rad). Mecánica como circuito análogo: ω es la tensión de un nodo interno, la inercia J un condensador, la fricción una conductancia y el par k·i una fuente de corriente. En continua da el régimen permanente; en el transitorio, el arranque.',
  },
  specs: [
    ['Tensión', '3–6 V'],
    ['En vacío (6 V)', '≈ 11 000 rpm, 0,15 A'],
    ['Bloqueado (6 V)', '2 A'],
    ['Constante k', '4,8 mN·m/A'],
  ],
};
