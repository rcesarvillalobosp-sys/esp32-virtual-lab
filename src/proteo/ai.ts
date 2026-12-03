/**
 * IA (Fase 14): elegir cómo cruzar lo que hay delante, pesando riesgo, energía y tiempo.
 *
 * 1. **Lo que mide.** Del mapa de la Fase 11 y del suelo de la Fase 12, en un pasillo de 40 cm de
 *    ancho de 15 cm a 1,2 m por delante: la altura del escalón (lo más alto que vio) y el agarre
 *    (el peor plausible, sin las dos celdas peores).
 * 2. **Lo que aprendió.** De ensayos físicos (cada modo contra escalones y suelos distintos): una
 *    regresión logística por modo da la probabilidad de cruzar, y una lineal el tiempo y la energía
 *    que gasta cuando cruza.
 * 3. **Lo que decide.** El modo con menor coste esperado: tiempo + energía + riesgo, con pesos según
 *    la prioridad. Si ninguno pasa de la probabilidad mínima, no cruza.
 *
 * Solo usa la odometría, el mapa y el suelo reconocido: nada del simulador.
 */
import type { Guard } from './perception';
import { Odometry } from './worldmap';

export type Mode = 'cuatro' | 'andar';
export const MODES: Mode[] = ['cuatro', 'andar'];
export const MODE_LABEL: Record<Mode, string> = { cuatro: 'Cuatro ruedas', andar: 'A cuatro patas' };
/** Límite de cada intento (s): más allá se da por no cruzado. */
export const LIMIT: Record<Mode, number> = { cuatro: 15, andar: 150 };

export interface Features {
  /** Altura del escalón que mide (m). */
  h: number;
  /** Agarre que supone (μ). */
  mu: number;
  /** Celdas vistas en el pasillo (si faltan, no decide). */
  cells?: number;
}
/** Celdas vistas que hacen falta para decidir (el pasillo tiene unas 190; un escalón alto tapa lo de detrás y se ven unas 80). */
export const MIN_CELLS = 40;

/** Pasillo donde mira: x de 15 cm a 1,2 m, z ±20 cm (marco del robot). */
const AHEAD = { x0: 0.15, x1: 1.2, z: 0.2 };

export function perceive(g: Guard): Features {
  const o = g.odo;
  const hs: number[] = [];
  let cells = 0;
  const mus: number[] = [];
  const c = g.map?.cell ?? 0.05;
  for (let x = AHEAD.x0; x <= AHEAD.x1; x += c)
    for (let z = -AHEAD.z; z <= AHEAD.z; z += c) {
      const [ox, oz] = Odometry.toOdom(o, x, z);
      const cell = g.map?.get(ox, oz);
      if (cell) cells++;
      if (cell && Number.isFinite(cell.h)) hs.push(cell.h);
      const gc = g.ground?.get(ox, oz);
      if (gc && gc.n >= 5) mus.push(gc.mu);
    }
  // Lo más alto sin el 2 % más alto (puntos sueltos con ruido); el agarre, sin las dos celdas peores.
  hs.sort((a, b) => a - b);
  mus.sort((a, b) => a - b);
  return { h: Math.max(0, hs[Math.floor(hs.length * 0.98)] ?? 0), mu: mus[Math.min(2, mus.length - 1)] ?? 0.08, cells };
}

/** Rasgos para los modelos: [1, h en cm, μ]. */
const x = (f: Features) => [1, f.h * 100, f.mu];
const sig = (z: number) => 1 / (1 + Math.exp(-z));
const dot = (w: number[], v: number[]) => w.reduce((a, wi, i) => a + wi * v[i], 0);

/** Regresión logística con descenso de gradiente y una regularización pequeña (determinista). */
export function logistic(xs: number[][], ys: number[], iters = 20000, lr = 0.05, l2 = 1e-3) {
  const w = new Array(xs[0].length).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = w.map((wi, j) => (j ? l2 * wi : 0));
    xs.forEach((xi, n) => {
      const e = sig(dot(w, xi)) - ys[n];
      xi.forEach((v, j) => (g[j] += (e * v) / xs.length));
    });
    w.forEach((_, j) => (w[j] -= lr * g[j]));
  }
  return w;
}

/** Mínimos cuadrados (ecuaciones normales, con un poco de cresta). */
export function linear(xs: number[][], ys: number[], ridge = 1e-6) {
  const k = xs[0].length;
  const A = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => xs.reduce((a, r) => a + r[i] * r[j], 0) + (i === j ? ridge : 0)));
  const b = Array.from({ length: k }, (_, i) => xs.reduce((a, r, n) => a + r[i] * ys[n], 0));
  // Gauss con pivote.
  for (let i = 0; i < k; i++) {
    const p = A.slice(i).reduce((m, r, j) => (Math.abs(r[i]) > Math.abs(A[m][i]) ? i + j : m), i);
    [A[i], A[p]] = [A[p], A[i]];
    [b[i], b[p]] = [b[p], b[i]];
    for (let j = i + 1; j < k; j++) {
      const f = A[j][i] / A[i][i];
      for (let c = i; c < k; c++) A[j][c] -= f * A[i][c];
      b[j] -= f * b[i];
    }
  }
  const w = new Array(k).fill(0);
  for (let i = k - 1; i >= 0; i--) w[i] = (b[i] - A[i].slice(i + 1).reduce((a, v, j) => a + v * w[i + 1 + j], 0)) / A[i][i];
  return w;
}

/** Un ensayo de entrenamiento: lo que midió, el modo y lo que pasó. */
export interface Sample extends Features {
  mode: Mode;
  ok: boolean;
  time: number;
  wh: number;
}

export interface ModeModel {
  /** Probabilidad de cruzar: sig(w·[1, h cm, μ]). */
  pOk: number[];
  /** Tiempo y energía al cruzar: lineales en [1, h cm, μ]. */
  time: number[];
  wh: number[];
  /** Lo que se pierde al fallar: el tiempo y la energía del intento entero (media). */
  failTime: number;
  failWh: number;
}

export type Brain = Record<Mode, ModeModel>;

export function train(samples: Sample[]): Brain {
  const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
  return Object.fromEntries(
    MODES.map((mode) => {
      const s = samples.filter((q) => q.mode === mode);
      const ok = s.filter((q) => q.ok);
      const bad = s.filter((q) => !q.ok);
      const fit = (key: 'time' | 'wh') => (ok.length >= 3 ? linear(ok.map(x), ok.map((q) => q[key])) : [mean(s.map((q) => q[key])), 0, 0]);
      return [mode, { pOk: logistic(s.map(x), s.map((q) => +q.ok)), time: fit('time'), wh: fit('wh'), failTime: mean(bad.map((q) => q.time)), failWh: mean(bad.map((q) => q.wh)) }];
    }),
  ) as Brain;
}

/**
 * Prioridades, en segundos equivalentes: cada Wh cuesta `energy`; fallar, `risk` (un golpe o quedarse
 * atascado) más `miss` (no haber llegado: lo mismo que no intentarlo). Por debajo de `pMin` no lo intenta.
 */
export const PRIORITIES = {
  equilibrada: { label: 'Equilibrada', energy: 60, risk: 120, miss: 600, pMin: 0.6 },
  rapida: { label: 'Rápida', energy: 10, risk: 40, miss: 600, pMin: 0.4 },
  segura: { label: 'Segura', energy: 60, risk: 600, miss: 600, pMin: 0.9 },
  ahorro: { label: 'Ahorro de batería', energy: 400, risk: 120, miss: 600, pMin: 0.6 },
};
export type Priority = keyof typeof PRIORITIES;

export interface Option {
  mode: Mode;
  p: number;
  time: number;
  wh: number;
  cost: number;
}

export interface Decision {
  features: Features;
  options: Option[];
  /** El elegido, o null si ninguno es bastante probable (o no ha visto el pasillo): no cruza. */
  choice: Mode | null;
  /** No ha visto lo bastante del pasillo para decidir. */
  blind: boolean;
}

export function decide(brain: Brain, f: Features, prio: Priority = 'equilibrada'): Decision {
  const P = PRIORITIES[prio];
  const options = MODES.map((mode) => {
    const b = brain[mode];
    const p = sig(dot(b.pOk, x(f)));
    const [time, wh] = [Math.max(0, dot(b.time, x(f))), Math.max(0, dot(b.wh, x(f)))];
    // Esperado: si cruza, su tiempo y energía; si falla, lo perdido en el intento, el riesgo y no haber llegado.
    const cost = p * (time + P.energy * wh) + (1 - p) * (b.failTime + P.energy * b.failWh + P.risk + P.miss);
    return { mode, p, time, wh, cost };
  });
  const ok = options.filter((o) => o.p >= P.pMin).sort((a, b) => a.cost - b.cost);
  const blind = f.cells !== undefined && f.cells < MIN_CELLS;
  return { features: f, options, choice: blind ? null : (ok[0]?.mode ?? null), blind };
}
