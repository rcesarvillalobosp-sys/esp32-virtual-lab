/**
 * Proteo v2, paso C: de rodar a trotar y de trotar a rodar sin pararse.
 *
 * El banco mide con la verdad del simulador; el robot solo recibe `sim.sensors()`. Los umbrales tienen
 * al lado el valor medido.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, ProteoSim } from './sim';
import { FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';

beforeAll(async () => {
  await initPhysics();
});

/** Rueda a `v` desde 1,5 s, pide trotar a los 4 s y volver a rodar a los 10 s. */
function run(v: number) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6 });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  let body: string | null = null, toTrot = -1, toWheels = -1;
  const trace: { t: number; x: number; st: string }[] = [];
  for (let i = 0; i < 15 * 480; i++) {
    const t = i / 480;
    m.v = t > 1.5 ? v : 0;
    if (t >= 4 && toTrot < 0 && m.toWalk(t, 'trote')) toTrot = t;
    if (t >= 10 && toWheels < 0 && m.trot && m.toWheels()) toWheels = t;
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (i % 24 === 0) {
      const s = sim.state();
      const bc = s.contacts.find((c) => c.role !== 'rueda');
      if (bc && !body) body = bc.link;
      trace.push({ t, x: s.truth.base.p.x, st: m.trot ? 'trote' : m.stage });
    }
  }
  const first = (st: string, after: number) => trace.find((p) => p.t > after && p.st === st)?.t ?? Infinity;
  /** Velocidad media más baja (ventanas de 0,2 s) entre `a` y `b`. */
  const vMin = (a: number, b: number) => {
    let lo = Infinity;
    for (let k = 4; k < trace.length; k++) if (trace[k - 4].t >= a && trace[k].t <= b) lo = Math.min(lo, (trace[k].x - trace[k - 4].x) / (trace[k].t - trace[k - 4].t));
    return lo;
  };
  const trotAt = first('trote', toTrot), wheelsAt = first('cuatro', toWheels);
  return { m, body, toTrot, toWheels, trotAt, wheelsAt, vMin, x: trace.at(-1)!.x };
}

describe('Paso C: cambio de modo en marcha', () => {
  it('a 0,25 m/s pasa de rodar a trotar y vuelve, sin pararse ni tocar el suelo', () => {
    const r = run(0.25);
    expect(r.body).toBeNull();
    expect(r.toTrot).toBeGreaterThan(0);
    expect(r.toWheels).toBeGreaterThan(0);
    expect(r.m.stage).toBe('cuatro');
    // Medido: 0,6 s y 0,7 s para cada cambio.
    expect(r.trotAt - r.toTrot).toBeLessThan(1);
    expect(r.wheelsAt - r.toWheels).toBeLessThan(1);
    // Medido: no baja de unos 0,18 m/s en ningún cambio.
    expect(r.vMin(r.toTrot, r.trotAt + 0.5)).toBeGreaterThan(0.12);
    expect(r.vMin(r.toWheels, r.wheelsAt + 0.5)).toBeGreaterThan(0.12);
    // Medido: 3,7 m en total.
    expect(r.x).toBeGreaterThan(3.2);
  }, 900_000);

  it('también parado, y a 0,35 m/s', () => {
    for (const v of [0, 0.35]) {
      const r = run(v);
      expect(r.body).toBeNull();
      expect(r.m.stage).toBe('cuatro');
      expect(r.trotAt - r.toTrot).toBeLessThan(1);
    }
  }, 900_000);

  it('rechaza empezar a trotar a más de 0,8 m/s (antes, 0,35)', () => {
    const r = run(1.0);
    expect(r.toTrot).toBeLessThan(0);
    expect(r.m.info.note).toMatch(/Demasiado rápido/);
    expect(r.body).toBeNull();
  }, 900_000);
});
