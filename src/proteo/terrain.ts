/**
 * Terreno de Proteo: piezas rígidas (cajas, giradas o no) con su material.
 *
 * El rozamiento es el de un neumático o una suela de goma sobre cada material (valores típicos de
 * tablas goma–superficie, en seco salvo «hielo» y «baldosa mojada»). Rapier usa rozamiento de
 * Coulomb: el mismo coeficiente parado que deslizando. Un neumático real agarra algo más con un
 * deslizamiento pequeño (≈ 10 %) y menos girando en vacío; eso no está modelado (ver limitaciones).
 */
export const SURFACES = {
  hormigon: { label: 'Hormigón', mu: 0.8, color: '#b9b6ae' },
  madera: { label: 'Madera', mu: 0.55, color: '#b08a5a' },
  metal: { label: 'Chapa de acero', mu: 0.45, color: '#8f989e' },
  mojado: { label: 'Baldosa mojada', mu: 0.3, color: '#9fb4bf' },
  hielo: { label: 'Hielo', mu: 0.1, color: '#d6ecf5' },
} as const;
export type SurfaceId = keyof typeof SURFACES;

export interface TerrainPiece {
  name: string;
  pos: { x: number; y: number; z: number };
  half: { x: number; y: number; z: number };
  /** Giro alrededor de z (rad): rampas a lo largo de x. */
  rotZ?: number;
  /** Giro alrededor de x (rad): pendientes laterales (+: baja hacia +z). Se aplica antes que rotZ. */
  rotX?: number;
  surface: SurfaceId;
}

/** Losa plana con la cara de arriba a la altura 0. */
export function slab(name: string, x0: number, x1: number, z0: number, z1: number, surface: SurfaceId, top = 0): TerrainPiece {
  return { name, pos: { x: (x0 + x1) / 2, y: top - 0.05, z: (z0 + z1) / 2 }, half: { x: (x1 - x0) / 2, y: 0.05, z: (z1 - z0) / 2 }, surface };
}

/**
 * Rampa que empieza en el suelo en x0 y sube con pendiente `deg` a lo largo de `length` (m), más
 * una meseta de `flat` m arriba. Devuelve las dos piezas.
 */
export function ramp(name: string, x0: number, z0: number, z1: number, deg: number, length: number, flat: number, surface: SurfaceId = 'hormigon'): TerrainPiece[] {
  const a = (deg * Math.PI) / 180;
  const th = 0.05; // medio grosor
  const hl = length / 2;
  // Centro de la caja: el punto medio de la cara de arriba menos medio grosor en la normal.
  const cx = x0 + hl * Math.cos(a) + th * Math.sin(a);
  const cy = hl * Math.sin(a) - th * Math.cos(a);
  const top = length * Math.sin(a);
  const xEnd = x0 + length * Math.cos(a);
  return [
    { name: `${name} (${deg}°)`, pos: { x: cx, y: cy, z: (z0 + z1) / 2 }, half: { x: hl, y: th, z: (z1 - z0) / 2 }, rotZ: a, surface },
    { name: `${name}: meseta`, pos: { x: xEnd + flat / 2, y: top / 2, z: (z0 + z1) / 2 }, half: { x: flat / 2, y: top / 2, z: (z1 - z0) / 2 }, surface },
  ];
}

/**
 * Colina (paso D): suelo, subida de `deg` grados y `length` m desde x0, meseta de `flat` m y bajada
 * igual. Todo a lo ancho de z ∈ [−w, w].
 */
export function hill(deg: number, x0 = 0.8, length = 2, flat = 1, surface: SurfaceId = 'hormigon', w = 3): TerrainPiece[] {
  const a = (deg * Math.PI) / 180;
  const up = ramp('Subida', x0, -w, w, deg, length, flat, surface);
  const x1 = x0 + length * Math.cos(a) + flat;
  const th = 0.05, hl = length / 2;
  const down: TerrainPiece = {
    name: `Bajada (${deg}°)`,
    pos: { x: x1 + hl * Math.cos(a) - th * Math.sin(a), y: hl * Math.sin(a) - th * Math.cos(a), z: 0 },
    half: { x: hl, y: th, z: w },
    rotZ: -a,
    surface,
  };
  return [slab('Suelo', -5, x1 + length * Math.cos(a) + 5, -w, w, surface), ...up, down];
}

/** Ladera (paso D): plano que baja `deg` grados hacia +z, con la cara de arriba en y = 0 sobre z = 0. */
export function sideSlope(deg: number, surface: SurfaceId = 'hormigon'): TerrainPiece[] {
  const a = (deg * Math.PI) / 180;
  return [{ name: `Ladera (${deg}°)`, pos: { x: 3, y: -0.05 * Math.cos(a), z: 0.05 * Math.sin(a) * -1 }, half: { x: 8, y: 0.05, z: 6 }, rotX: a, surface }];
}

/** Suelo plano de hormigón (el de la Fase 2). */
export const FLAT: TerrainPiece[] = [slab('Hormigón', -20, 20, -20, 20, 'hormigon')];

/**
 * Pista de pruebas de la Fase 3, tres carriles a lo largo de x (el robot empieza en x = 0):
 * - z ∈ [−0,6, 0,6]: hormigón, 2 m de hielo y 2 m de baldosa mojada;
 * - z ∈ [0,9, 2,1]: rampa de 10° de 2 m con meseta;
 * - z ∈ [−2,1, −0,9]: mitad hielo / mitad hormigón a lo ancho (agarre distinto a cada lado).
 */
export function testTrack(): TerrainPiece[] {
  return [
    slab('Hormigón', -3, 2, -0.6, 0.6, 'hormigon'),
    slab('Hielo', 2, 4, -0.6, 0.6, 'hielo'),
    slab('Baldosa mojada', 4, 6, -0.6, 0.6, 'mojado'),
    slab('Hormigón', 6, 12, -0.6, 0.6, 'hormigon'),
    slab('Hormigón', -3, 12, 0.6, 0.9, 'hormigon'),
    slab('Hormigón', -3, 1, 0.9, 2.1, 'hormigon'),
    ...ramp('Rampa', 1, 0.9, 2.1, 10, 2, 2),
    slab('Hormigón', -3, 12, -0.9, -0.6, 'hormigon'),
    slab('Hormigón', -3, 1, -2.1, -0.9, 'hormigon'),
    slab('Hielo (lado derecho)', 1, 6, -1.5, -0.9, 'hielo'),
    slab('Hormigón (lado izquierdo)', 1, 6, -2.1, -1.5, 'hormigon'),
    slab('Hormigón', 6, 12, -2.1, -0.9, 'hormigon'),
    // Bordes: suelo de hormigón alrededor.
    slab('Hormigón', -20, 20, 2.1, 20, 'hormigon'),
    slab('Hormigón', -20, 20, -20, -2.1, 'hormigon'),
    slab('Hormigón', -20, -3, -2.1, 2.1, 'hormigon'),
    slab('Hormigón', 12, 20, -2.1, 2.1, 'hormigon'),
  ];
}

/** Bloque macizo (paredes, cajas, mesas) de x0–x1, z0–z1 y y0–y1. */
export const block = (name: string, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, surface: SurfaceId = 'madera'): TerrainPiece => ({
  name,
  pos: { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2 },
  half: { x: (x1 - x0) / 2, y: (y1 - y0) / 2, z: (z1 - z0) / 2 },
  surface,
});

/** Banco de la Fase 10: una plataforma de 60 cm que acaba 1 m por delante del robot, sobre el suelo. */
export const ledge = (): TerrainPiece[] => [slab('Hormigón', -20, 20, -20, 20, 'hormigon'), block('Plataforma', -3, 1, -1.5, 1.5, 0, 0.6)];
/** Pared de 50 cm a 1,2 m por delante y una caja de 25 cm a 0,8 m por detrás. */
export const walls = (): TerrainPiece[] => [...FLAT, block('Pared', 1.2, 1.3, -1.5, 1.5, 0, 0.5), block('Caja', -1.05, -0.8, -0.2, 0.2, 0, 0.25, 'metal')];

/** Fase 12: plataforma de 60 cm con franjas de cinco materiales (hormigón, madera, chapa, mojado, hielo) y el borde en x = 2,6. */
export const materials = (): TerrainPiece[] => [
  slab('Hormigón', -20, 20, -20, 20, 'hormigon'),
  ...(
    [
      ['hormigon', -3, 0.4],
      ['madera', 0.4, 0.9],
      ['metal', 0.9, 1.4],
      ['mojado', 1.4, 1.9],
      ['hielo', 1.9, 2.6],
    ] as [SurfaceId, number, number][]
  ).map(([s, x0, x1]) => block(SURFACES[s].label, x0, x1, -1.5, 1.5, 0, 0.6, s)),
];

/** Fase 13: sala de 6 × 6 m (paredes de 50 cm) con una caja de 40 × 50 cm a 1,4 m delante del punto de partida y otra en una esquina. */
export const room = (): TerrainPiece[] => [
  ...FLAT,
  block('Pared norte', -3.1, 3.1, -3.1, -3, 0, 0.5),
  block('Pared sur', -3.1, 3.1, 3, 3.1, 0, 0.5),
  block('Pared este', 3, 3.1, -3, 3, 0, 0.5),
  block('Pared oeste', -3.1, -3, -3, 3, 0, 0.5),
  block('Caja', 1.4, 1.8, -0.25, 0.25, 0, 0.3, 'metal'),
  block('Caja', -2.2, -1.6, 1.4, 2.0, 0, 0.4),
];

/** Fase 14: escalón de `h` m todo a lo ancho con el borde en x = `edge`, suelo y escalón del mismo material. */
export const stepOn = (h: number, surface: SurfaceId, edge = 0.4): TerrainPiece[] => [
  slab(SURFACES[surface].label, -20, 20, -20, 20, surface),
  ...(h > 0 ? [block('Escalón', edge, edge + 2, -1.5, 1.5, 0, h, surface)] : []),
];
