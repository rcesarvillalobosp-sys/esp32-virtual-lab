/**
 * Comparación de la IA con las reglas en la física. Delante del robot hay un bloque que ocupa
 * todo el paso; cada controlador lo afronta durante 14 s. Resultado:
 * - «cruzó»: está encima del bloque, con el centro del cuerpo 25 cm más allá del canto, sin volcar;
 * - «atascado»: no cruzó y acabó delante del bloque (en su ancho, sin pasar el canto) sin
 *   moverse en los últimos 3 s, o volcó;
 * - «rodeó»: no cruzó pero tampoco se quedó atascado (giró y siguió por otro lado).
 *
 * Lo que se puntúa («bien»): cruzar si alguna marcha puede (hasta 4,6 cm, según las pruebas de
 * entrenamiento) y, si no, rodearlo sin pasar más de 1 s empujando contra el canto. Además se mide
 * el tiempo empujando contra el canto (tocándolo sin estar encima y casi sin avanzar) y el esfuerzo
 * (servos saturados).
 */
/** Altura más alta que alguna marcha cruzó en las pruebas de entrenamiento (m). */
export const CROSSABLE = 0.046;
import type RAPIER from '@dimforge/rapier3d-compat';
import type { SpiderModel } from './ai';
import { SpiderCosim } from './cosim';
import { explore, SpiderAI } from './controller';
import { GAITS } from './spider';
import { rand, TRIAL_EDGE, trialBlock } from './trials';
import { SpiderSim, type SpiderState } from './world';

export type Policy = 'ia' | 'reglas-normal' | 'reglas-terreno';
export const POLICIES: Record<Policy, string> = {
  ia: 'IA (modelo aprendido)',
  'reglas-normal': 'Reglas, marcha normal',
  'reglas-terreno': 'Reglas, terreno difícil',
};

export interface BenchRun {
  policy: Policy | 'firmware';
  height: number;
  outcome: 'cruzó' | 'rodeó' | 'atascado';
  /** Fracción media de servos saturados. */
  saturation: number;
  /** Segundos empujando contra el canto: tocándolo, sin estar encima y casi sin avanzar. */
  pushing: number;
  /** Hizo lo mejor posible: cruzó si se podía; si no, lo evitó sin empujar más de 1 s. */
  good: boolean;
}

/**
 * El árbitro de una prueba: mira el estado cada 0,05 s y al final dice qué pasó. Es el mismo para
 * los controladores de TypeScript y para el firmware del ESP32.
 */
class Judge {
  private track: { t: number; x: number; z: number }[] = [];
  private sat = 0;
  private n = 0;
  private crossed = false;
  private pushing = 0;
  constructor(
    private height: number,
    private sim: SpiderSim,
    private block: RAPIER.Collider,
  ) {}

  observe(s: SpiderState) {
    this.sat += s.servos.flat().filter((x) => x.saturated).length / 18;
    this.n++;
    // Cruzar es estar encima: más allá del canto, dentro del ancho del bloque y sobre él.
    if (s.body.p.x > TRIAL_EDGE + 0.25 && Math.abs(s.body.p.z) < 0.4 && s.under?.name === 'bloque' && !s.flipped) this.crossed = true;
    this.track.push({ t: s.t, x: s.body.p.x, z: s.body.p.z });
    const back = this.track.find((p) => p.t >= s.t - 0.5)!;
    const speed = Math.hypot(s.body.p.x - back.x, s.body.p.z - back.z) / Math.max(0.05, s.t - back.t);
    if (s.under?.name !== 'bloque' && speed < 0.01 && this.sim.touches(this.block)) this.pushing += 0.05;
  }

  result(policy: Policy | 'firmware', end: SpiderState) {
    const recent = this.track.filter((p) => p.t >= end.t - 3);
    const moved = recent.length ? Math.hypot(recent[recent.length - 1].x - recent[0].x, recent[recent.length - 1].z - recent[0].z) : 0;
    const inFront = Math.abs(end.body.p.z) < 0.45 && end.body.p.x < TRIAL_EDGE + 0.25;
    const outcome: BenchRun['outcome'] = end.flipped ? 'atascado' : this.crossed ? 'cruzó' : inFront && moved < 0.03 ? 'atascado' : 'rodeó';
    const good = this.height <= CROSSABLE ? outcome === 'cruzó' : outcome !== 'cruzó' && outcome !== 'atascado' && this.pushing <= 1;
    return { policy, height: this.height, outcome, saturation: this.sat / Math.max(1, this.n), pushing: this.pushing, good };
  }
}

export function runPolicy(policy: Policy, height: number, seed: number, model: SpiderModel, seconds = 14): BenchRun {
  const r = rand(seed);
  const sim = new SpiderSim({ x: 0.3, z: (r() - 0.5) * 0.2, yaw: (r() - 0.5) * 0.3, seed });
  const block = sim.addPiece(trialBlock(height));
  sim.gait = { ...GAITS[policy === 'reglas-terreno' ? 'terreno' : 'normal'].params };
  sim.run(1);
  const judge = new Judge(height, sim, block);
  const ai = policy === 'ia' ? new SpiderAI(model) : null;
  const turn = { side: 0 };
  for (let i = 0; i < seconds * 240; i++) {
    if (i % 12 === 0) {
      const s = sim.state();
      if (ai) {
        const d = ai.step(s);
        sim.cmd = d.cmd;
        sim.gait = { ...GAITS[d.gait].params };
      } else sim.cmd = explore(s, turn).cmd;
      judge.observe(s);
    }
    sim.step();
  }
  const end = sim.state();
  const res = judge.result(policy, end) as BenchRun;
  sim.dispose();
  return res;
}

/**
 * La misma prueba con el firmware real del ESP32 (compilado a WebAssembly) controlando el robot
 * en cosimulación: el firmware lee los sensores por I2C y GPIO y mueve los servos por los PCA9685.
 */
export function runFirmware(wasm: Uint8Array, height: number, seed: number, seconds = 15) {
  const r = rand(seed);
  let judge: Judge | null = null;
  let steps = 0;
  const co = new SpiderCosim(
    { x: 0.3, z: (r() - 0.5) * 0.2, yaw: (r() - 0.5) * 0.3, seed },
    {
      onStep: (sim) => {
        if (steps++ % 12 === 0 && judge) judge.observe(sim.state());
      },
    },
  );
  const block = co.sim.addPiece(trialBlock(height));
  judge = new Judge(height, co.sim, block);
  co.run(wasm, seconds);
  const res = { ...judge.result('firmware', co.sim.state()), serial: co.serial };
  co.sim.dispose();
  return res;
}
