/**
 * Fase 14: genera los ensayos de entrenamiento y de validación (solo con AI_TRAIN=1; tarda minutos).
 * AI_PART=k/n reparte la tabla entre n procesos. Cada uno escribe ai-data-part-k.json; se juntan,
 * ordenados por conjunto, altura, suelo y modo, en ai-data.json ({ trainedAt, rows }).
 */
import { beforeAll, describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { initPhysics, trial, type Trial } from './aitrial';
import { MODES } from './ai';
import type { SurfaceId } from './terrain';

const SURF: SurfaceId[] = ['hormigon', 'madera', 'metal', 'mojado', 'hielo'];
/** Entrenamiento: escalones de 0 a 6 cm cada centímetro; validación: los intermedios. */
export const GRID = {
  train: [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06],
  val: [0.005, 0.015, 0.025, 0.035, 0.045, 0.055],
};

describe.skipIf(!process.env.AI_TRAIN)('ensayos', () => {
  beforeAll(async () => {
    await initPhysics();
  });
  it('genera', () => {
    const [k, n] = (process.env.AI_PART ?? '0/1').split('/').map(Number);
    const jobs = (['train', 'val'] as const).flatMap((set) => GRID[set].flatMap((h) => SURF.flatMap((s) => MODES.map((mode) => ({ set, h, s, mode })))));
    const out: (Trial & { set: string })[] = [];
    jobs.forEach((j, i) => {
      if (i % n !== k) return;
      const { r } = trial(j.h, j.s, j.mode);
      out.push({ set: j.set, ...r! });
      console.log(j.set, j.h, j.s, j.mode, r!.ok, r!.time.toFixed(1));
    });
    writeFileSync(new URL(`./ai-data-part-${k}.json`, import.meta.url), JSON.stringify(out));
  }, 3_600_000);
});
