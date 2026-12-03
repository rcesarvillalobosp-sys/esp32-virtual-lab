/**
 * IA del robot araña: un modelo aprendido de pruebas en la física, no reglas escritas a mano.
 *
 * Qué aprende: para cada marcha, la probabilidad de pasar un obstáculo según la altura que
 * percibe el sensor de suelo, P(pasa | altura) = 1 / (1 + e^−(a + b·altura)) (regresión
 * logística). También el esfuerzo medio de los servos con cada marcha.
 *
 * Cómo decide: cada opción tiene una utilidad.
 * - Cada marcha: P(pasa) − peso del esfuerzo · saturación media.
 * - Rodear: un valor fijo, `AVOID_UTILITY`, porque rodear siempre funciona pero cuesta camino.
 * Elige la de más utilidad. Así, sin que nadie le diga «a partir de 4 cm usa terreno difícil», los
 * umbrales salen de lo que ha vivido el robot.
 *
 * El modelo se entrena con `npm run train:spider`, que ejecuta las pruebas de `trials.ts` en la
 * física y guarda `aiModel.json`.
 */
import type { GaitMode } from './spider';
import type { Trial } from './trials';

export interface LogisticFit {
  a: number;
  b: number;
  /** Aciertos en las pruebas reservadas (no usadas para ajustar). */
  testAccuracy: number;
  trainN: number;
  testN: number;
}

export interface SpiderModel {
  trainedAt: string;
  trials: number;
  gaits: Record<GaitMode, LogisticFit & { saturation: number }>;
  /** Las pruebas (compactas) para dibujar de dónde sale el modelo: [altura percibida, éxito 0/1, marcha 0 normal / 1 terreno]. */
  data: [number, number, number][];
  /**
   * Comparación con las reglas en obstáculos nuevos (otras semillas):
   * [controlador, altura real (m), resultado, saturación, segundos empujando, hizo lo mejor (0/1)].
   */
  bench?: [string, number, string, number, number, number][];
}

export const EFFORT_WEIGHT = 0.5;
/** Utilidad de rodear: por debajo de un 40 % de probabilidad de pasar, mejor rodear. */
export const AVOID_UTILITY = 0.4;

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
export const pSuccess = (f: { a: number; b: number }, heightM: number) => sigmoid(f.a + f.b * heightM * 100);

/**
 * Ajuste logístico por máxima verosimilitud (Newton-Raphson) con la altura en cm. Una pequeña
 * regularización evita coeficientes infinitos si los datos se separan perfectamente.
 */
export function fitLogistic(x: number[], y: number[], l2 = 0.01): { a: number; b: number } {
  let a = 0,
    b = 0;
  for (let it = 0; it < 50; it++) {
    let ga = 0,
      gb = 0,
      haa = l2,
      hab = 0,
      hbb = l2;
    x.forEach((xi, i) => {
      const p = sigmoid(a + b * xi);
      const w = p * (1 - p);
      ga += y[i] - p;
      gb += (y[i] - p) * xi;
      haa += w;
      hab += w * xi;
      hbb += w * xi * xi;
    });
    ga -= l2 * a;
    gb -= l2 * b;
    const det = haa * hbb - hab * hab;
    if (Math.abs(det) < 1e-12) break;
    const da = (hbb * ga - hab * gb) / det,
      db = (haa * gb - hab * ga) / det;
    a += da;
    b += db;
    if (Math.abs(da) + Math.abs(db) < 1e-8) break;
  }
  return { a, b };
}

/** Entrena el modelo con pruebas: 80 % para ajustar y 20 % reservado para medir aciertos. */
export function train(trials: Trial[]): SpiderModel {
  const gaits = {} as SpiderModel['gaits'];
  for (const g of ['normal', 'terreno'] as GaitMode[]) {
    const ts = trials.filter((t) => t.gait === g);
    const test = ts.filter((_, i) => i % 5 === 4),
      fit = ts.filter((_, i) => i % 5 !== 4);
    const m = fitLogistic(
      fit.map((t) => t.sensed * 100),
      fit.map((t) => (t.success ? 1 : 0)),
    );
    const acc = test.filter((t) => pSuccess(m, t.sensed) >= 0.5 === t.success).length / Math.max(1, test.length);
    gaits[g] = {
      ...m,
      testAccuracy: acc,
      trainN: fit.length,
      testN: test.length,
      saturation: ts.reduce((s, t) => s + t.saturation, 0) / Math.max(1, ts.length),
    };
  }
  return {
    trainedAt: new Date().toISOString().slice(0, 10),
    trials: trials.length,
    gaits,
    data: trials.map((t) => [Math.round(t.sensed * 1000) / 1000, t.success ? 1 : 0, t.gait === 'normal' ? 0 : 1]),
  };
}

export type Choice = GaitMode | 'rodear';

export interface AiDecision {
  choice: Choice;
  /** Probabilidad de pasar con cada marcha y utilidad de cada opción. */
  p: Record<GaitMode, number>;
  utility: Record<Choice, number>;
}

/** Decide con el modelo: la opción de más utilidad para la altura percibida delante. */
export function decide(model: SpiderModel, sensedHeight: number): AiDecision {
  const p = { normal: pSuccess(model.gaits.normal, sensedHeight), terreno: pSuccess(model.gaits.terreno, sensedHeight) };
  const utility: Record<Choice, number> = {
    normal: p.normal - EFFORT_WEIGHT * model.gaits.normal.saturation,
    terreno: p.terreno - EFFORT_WEIGHT * model.gaits.terreno.saturation,
    rodear: AVOID_UTILITY,
  };
  const choice = (Object.keys(utility) as Choice[]).reduce((a, b) => (utility[b] > utility[a] ? b : a));
  return { choice, p, utility };
}
