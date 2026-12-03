/** Geometría común de los módulos con tira de pines (datos puros, sin Three.js). */
import { PITCH } from '../core/geometry';
import type { PinDefinition, PinRole } from '../core/types';

export const HEADER_H = 2.5;
export const PCB_T = 1.6;
export const PCB_TOP = HEADER_H + PCB_T;

/** Pines de una tira macho en fila: x = 0, P, 2P… sobre z = 0. */
export function headerPins(list: { id: string; label: string; name: string; role: PinRole; notes?: string[] }[]): PinDefinition[] {
  return list.map((p, k) => ({
    ...p,
    local: { x: k * PITCH, z: 0 },
    attachY: PCB_TOP + 1.1,
    mount: 'male' as const,
  }));
}

/** Huella de un módulo: placa de `width` × `depth` centrada en `cx`, hacia −Z desde la fila. */
export const moduleFootprint = (cx: number, width: number, depth: number, height: number) => ({
  minX: cx - width / 2,
  maxX: cx + width / 2,
  minZ: -depth + 2,
  maxZ: 2,
  height,
});
