/**
 * Reconocer el terreno (Fase 12): de qué material es el suelo que ve y cuánto agarra.
 *
 * - **Por la vista.** Cada punto de suelo de la nube trae el color que vio la cámara. El color
 *   cambia con la exposición automática, la luz y el ruido; por eso se mira el tono (proporción de
 *   rojo y de azul) y el brillo, y cada material se describe con su media y su dispersión
 *   (`fit`, a partir de muestras de calibración). Un color lejos de todos es «desconocido».
 * - **En el mapa.** Cada celda acumula los votos de todo lo que se vio en ella. Si dos materiales se
 *   confunden (el hielo y la baldosa mojada se parecen), la celda se queda con el agarre del peor.
 * - **Agarre.** Cada material tiene un rango de fricción de catálogo; se usa el extremo bajo. El freno
 *   cuenta con la deceleración que permite el agarre del suelo que va a pisar.
 *
 * Todo a bordo: lee la nube (posición y color), la pose de la odometría y nada del simulador.
 */
import { Odometry, type Pose2 } from './worldmap';
import type { V3 } from './model';

/** Materiales que conoce el robot: nombre, fricción mínima de catálogo y color para dibujarlo. */
export const MATERIALS = {
  hormigon: { label: 'Hormigón', mu: 0.7, draw: '#b9b6ae' },
  madera: { label: 'Madera', mu: 0.45, draw: '#b08a5a' },
  metal: { label: 'Chapa', mu: 0.4, draw: '#8f989e' },
  mojado: { label: 'Mojado', mu: 0.25, draw: '#6f9fb8' },
  hielo: { label: 'Hielo', mu: 0.08, draw: '#e2f3fa' },
} as const;
export type Material = keyof typeof MATERIALS;
export const MATERIAL_IDS = Object.keys(MATERIALS) as Material[];
/** Agarre que se supone donde no se sabe qué hay (el peor del catálogo). */
export const MU_UNKNOWN = Math.min(...MATERIAL_IDS.map((m) => MATERIALS[m].mu));

/** Tono (r, b sobre la suma) y brillo (log de la media) de un color 0xRRGGBB. */
export function features(rgb: number): [number, number, number] {
  const r = (rgb >> 16) & 255,
    g = (rgb >> 8) & 255,
    b = rgb & 255;
  const s = Math.max(1, r + g + b);
  return [r / s, b / s, Math.log(s / 765)];
}

/** Modelo de cada material: media y desviación de cada rasgo. */
export type ColorModel = Record<Material, { mean: number[]; sd: number[] }>;

/** Ajusta el modelo con muestras de calibración (colores de suelo de cada material). */
export function fit(samples: Record<Material, number[]>): ColorModel {
  return Object.fromEntries(
    MATERIAL_IDS.map((m) => {
      const F = samples[m].map(features);
      const mean = [0, 1, 2].map((k) => F.reduce((a, f) => a + f[k], 0) / F.length);
      const sd = [0, 1, 2].map((k) => Math.max(k < 2 ? 0.004 : 0.02, Math.sqrt(F.reduce((a, f) => a + (f[k] - mean[k]) ** 2, 0) / F.length)));
      return [m, { mean, sd }];
    }),
  ) as ColorModel;
}

/**
 * El modelo de a bordo: sale de la calibración de `fase12.test.ts` (2 s parado sobre cada material,
 * unos 28.000 colores de suelo de cada uno), redondeado. La prueba comprueba que coincide.
 */
export const COLOR_MODEL: ColorModel = {
  hormigon: { mean: [0.3420, 0.3216, -0.3472], sd: [0.0099, 0.0098, 0.1226] },
  madera: { mean: [0.4357, 0.2227, -0.6429], sd: [0.0135, 0.0135, 0.1214] },
  metal: { mean: [0.3156, 0.3489, -0.5238], sd: [0.0117, 0.0117, 0.1243] },
  mojado: { mean: [0.3000, 0.3604, -0.3709], sd: [0.0101, 0.0100, 0.1196] },
  hielo: { mean: [0.3130, 0.3475, -0.1179], sd: [0.0102, 0.0091, 0.1008] },
};

/** Probabilidad de cada material para un color (o null si no se parece a ninguno: más de 4σ). */
export function classify(rgb: number, model: ColorModel = COLOR_MODEL): Record<Material, number> | null {
  const f = features(rgb);
  const d2 = MATERIAL_IDS.map((m) => f.reduce((a, x, k) => a + ((x - model[m].mean[k]) / model[m].sd[k]) ** 2, 0));
  if (Math.min(...d2) > 3 * 16) return null;
  const w = d2.map((d) => Math.exp(-(d - Math.min(...d2)) / 2));
  const s = w.reduce((a, b) => a + b, 0);
  return Object.fromEntries(MATERIAL_IDS.map((m, i) => [m, w[i] / s])) as Record<Material, number>;
}

export interface GroundCell {
  votes: Record<Material, number>;
  unknown: number;
  /** Puntos vistos en la celda. */
  n: number;
  /** Material más votado, su parte de los votos y el agarre que se supone (el del peor plausible). */
  best: Material | null;
  share: number;
  mu: number;
}

/** Mapa de materiales, con las mismas celdas que el `WorldMap`. */
export class GroundMap {
  readonly cell = 0.05;
  readonly cells = new Map<string, GroundCell>();
  /** Un material cuenta para el agarre si tiene al menos esta parte de los votos. */
  plausible = 0.2;
  key = (x: number, z: number) => `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
  get(x: number, z: number) {
    return this.cells.get(this.key(x, z));
  }

  /** Añade los puntos de suelo de una nube nivelada (alto respecto al suelo de las ruedas `g0`). */
  integrate(points: { p: V3; rgb: number }[], g0: number, pose: Pose2, flat: number, model: ColorModel = COLOR_MODEL) {
    for (const q of points) {
      if (Math.abs(q.p.y - g0) > flat) continue;
      const k = this.key(...Odometry.toOdom(pose, q.p.x, q.p.z));
      const c = this.cells.get(k) ?? { votes: Object.fromEntries(MATERIAL_IDS.map((m) => [m, 0])) as Record<Material, number>, unknown: 0, n: 0, best: null, share: 0, mu: MU_UNKNOWN };
      c.n++;
      const p = classify(q.rgb, model);
      if (p) for (const m of MATERIAL_IDS) c.votes[m] += p[m];
      else c.unknown++;
      const total = MATERIAL_IDS.reduce((a, m) => a + c.votes[m], 0) + c.unknown;
      const best = MATERIAL_IDS.reduce((a, m) => (c.votes[m] > c.votes[a] ? m : a));
      c.best = c.votes[best] > c.unknown ? best : null;
      c.share = c.best ? c.votes[best] / total : 0;
      c.mu = c.unknown / total >= this.plausible ? MU_UNKNOWN : Math.min(...MATERIAL_IDS.filter((m) => c.votes[m] / total >= this.plausible).map((m) => MATERIALS[m].mu));
      this.cells.set(k, c);
    }
  }
}

/**
 * Deceleración (m/s²) que permite un agarre μ con las cuatro ruedas, con un 30 % de reserva: es el
 * límite de las ruedas. El freno planifica con el 70 % de eso, para que el lazo tenga margen.
 */
export const decelFor = (mu: number) => 0.7 * 9.81 * mu;
