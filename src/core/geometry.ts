import type { Footprint, QuarterTurn, Vec2 } from './types';

/** Paso estándar de inserción: 0,1 pulgadas. */
export const PITCH = 2.54;

/** Tolerancia para considerar que una pata cae dentro de un hueco (mm). */
export const CONTACT_TOLERANCE = 0.5;

/** Redondeo para evitar errores de coma flotante acumulados (0,01 µm). */
export const clean = (v: number) => Math.round(v * 1e5) / 1e5;

export const snapToGrid = (v: number) => clean(Math.round(v / PITCH) * PITCH);

export const snapVec = (p: Vec2): Vec2 => ({ x: snapToGrid(p.x), z: snapToGrid(p.z) });

/**
 * Gira un punto local un número de cuartos de vuelta alrededor de +Y.
 * Antihorario visto desde arriba: (x, z) → (z, −x).
 */
export function rotateLocal(p: Vec2, r: QuarterTurn): Vec2 {
  switch (r) {
    case 0:
      return { x: p.x, z: p.z };
    case 1:
      return { x: p.z, z: -p.x };
    case 2:
      return { x: -p.x, z: -p.z };
    case 3:
      return { x: -p.z, z: p.x };
  }
}

export function localToWorld(local: Vec2, position: Vec2, rotation: QuarterTurn): Vec2 {
  const r = rotateLocal(local, rotation);
  return { x: clean(position.x + r.x), z: clean(position.z + r.z) };
}

export function worldToLocal(world: Vec2, position: Vec2, rotation: QuarterTurn): Vec2 {
  const d = { x: world.x - position.x, z: world.z - position.z };
  return rotateLocal(d, ((4 - rotation) % 4) as QuarterTurn);
}

/** Ángulo en radianes para Three.js (rotación alrededor de +Y). */
export const turnToRadians = (r: QuarterTurn) => (r * Math.PI) / 2;

export const nextTurn = (r: QuarterTurn, delta = 1): QuarterTurn =>
  ((((r + delta) % 4) + 4) % 4) as QuarterTurn;

/** Rectángulo de la huella en coordenadas de mundo. */
export function footprintWorld(fp: Footprint, position: Vec2, rotation: QuarterTurn) {
  const corners = [
    { x: fp.minX, z: fp.minZ },
    { x: fp.maxX, z: fp.minZ },
    { x: fp.minX, z: fp.maxZ },
    { x: fp.maxX, z: fp.maxZ },
  ].map((c) => localToWorld(c, position, rotation));
  return {
    minX: Math.min(...corners.map((c) => c.x)),
    maxX: Math.max(...corners.map((c) => c.x)),
    minZ: Math.min(...corners.map((c) => c.z)),
    maxZ: Math.max(...corners.map((c) => c.z)),
  };
}

export const distance2D = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

/** Clave de celda de rejilla para búsquedas espaciales. */
export const cellKey = (p: Vec2) => `${Math.round(p.x / PITCH)}:${Math.round(p.z / PITCH)}`;
