import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';

/**
 * Protoboard de 830 puntos: 63 columnas × 10 filas (a-e / f-j separadas por el canal central de
 * 0,3") y cuatro rieles de alimentación de 50 puntos en grupos de 5.
 *
 * Marco local: columnas en X (columna 32 en x = 0), filas en Z (la fila "a" hacia el usuario).
 * La coordenada "rowY" cuenta pasos de rejilla: a=0…e=4, f=7…j=11; rieles en −4, −3, 14 y 15.
 */

export const BB_COLUMNS = 63;
export const BB_ROWS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] as const;
export const BB_HEIGHT = 8.5;
export const BB_LENGTH = 165.1;
export const BB_WIDTH = 54.6;

const ROW_Y: Record<(typeof BB_ROWS)[number], number> = {
  a: 0, b: 1, c: 2, d: 3, e: 4, f: 7, g: 8, h: 9, i: 10, j: 11,
};

export const colX = (col: number) => (col - 32) * PITCH;
export const rowZ = (rowY: number) => -(rowY - 5) * PITCH;

export type RailId = 'tp' | 'tn' | 'bp' | 'bn';
export const RAILS: { id: RailId; rowY: number; polarity: '+' | '−'; side: 'superior' | 'inferior' }[] = [
  { id: 'bp', rowY: -4, polarity: '+', side: 'inferior' },
  { id: 'bn', rowY: -3, polarity: '−', side: 'inferior' },
  { id: 'tn', rowY: 14, polarity: '−', side: 'superior' },
  { id: 'tp', rowY: 15, polarity: '+', side: 'superior' },
];

/** Columnas con hueco de riel: grupos de 5 con un hueco vacío entre grupos (50 en total). */
export const RAIL_COLUMNS = Array.from({ length: 59 }, (_, i) => i + 3).filter((c) => (c - 3) % 6 !== 5);

/** Bordes del cuerpo en el marco local. */
export const BB_BOUNDS = {
  minX: -BB_LENGTH / 2,
  maxX: BB_LENGTH / 2,
  maxZ: rowZ(-4) + 3.17,
  minZ: rowZ(15) - 3.17,
};

/** Id del hueco de riel en una columna dada, o undefined si esa columna es un hueco vacío. */
export function railPinAt(rail: RailId, col: number): string | undefined {
  const i = RAIL_COLUMNS.indexOf(col);
  return i < 0 ? undefined : `${rail}${i + 1}`;
}

function buildPins(): PinDefinition[] {
  const pins: PinDefinition[] = [];
  for (let col = 1; col <= BB_COLUMNS; col++) {
    for (const row of BB_ROWS) {
      pins.push({
        id: `${row}${col}`,
        label: `${row}${col}`,
        name: `Fila ${row}, columna ${col}`,
        local: { x: colX(col), z: rowZ(ROW_Y[row]) },
        attachY: BB_HEIGHT,
        mount: 'socket',
        role: 'socket',
      });
    }
  }
  for (const rail of RAILS) {
    RAIL_COLUMNS.forEach((col, i) => {
      pins.push({
        id: `${rail.id}${i + 1}`,
        label: `${rail.polarity}${i + 1}`,
        name: `Riel ${rail.polarity} ${rail.side}, hueco ${i + 1}`,
        local: { x: colX(col), z: rowZ(rail.rowY) },
        attachY: BB_HEIGHT,
        mount: 'socket',
        role: 'socket',
      });
    });
  }
  return pins;
}

function buildGroups(): string[][] {
  const groups: string[][] = [];
  for (let col = 1; col <= BB_COLUMNS; col++) {
    groups.push(['a', 'b', 'c', 'd', 'e'].map((r) => `${r}${col}`));
    groups.push(['f', 'g', 'h', 'i', 'j'].map((r) => `${r}${col}`));
  }
  for (const rail of RAILS) {
    groups.push(RAIL_COLUMNS.map((_, i) => `${rail.id}${i + 1}`));
  }
  return groups;
}

const PINS = buildPins();
const GROUPS = buildGroups();

export const breadboard830: ComponentDefinition = {
  id: 'breadboard-830',
  name: 'Protoboard de 830 puntos',
  shortName: 'Protoboard 830',
  category: 'prototyping',
  version: '1.0.0',
  description:
    'Placa de prototipos sin soldadura: 630 puntos en tiras de 5 y 200 puntos en cuatro rieles de alimentación continuos.',
  designator: 'BB',
  isMountSurface: true,
  support: {
    visual: 'ready',
    electrical: 'ready',
    notes: 'Distribución interna completa: tiras a-e y f-j por columna, canal central y rieles continuos.',
  },
  footprint: () => ({ ...BB_BOUNDS, height: BB_HEIGHT }),
  pins: () => PINS,
  internalConnections: () => GROUPS,
  params: [],
  electrical: {
    model: 'breadboard',
    documentation:
      'Cada tira se modela como un único nodo (contactos ideales). La resistencia real de contacto (10–20 mΩ) y la capacidad entre tiras (2–25 pF) se desprecian; el solucionador puede añadirlas para análisis de alta frecuencia.',
  },
  specs: [
    ['Puntos', '830 (630 + 4 × 50)'],
    ['Paso', '2,54 mm (0,1")'],
    ['Canal central', '7,62 mm (0,3"), para circuitos DIP'],
    ['Rieles', 'continuos en toda la longitud'],
    ['Cable admitido', '20–29 AWG'],
    ['Medidas', '165,1 × 54,6 × 8,5 mm'],
  ],
};
