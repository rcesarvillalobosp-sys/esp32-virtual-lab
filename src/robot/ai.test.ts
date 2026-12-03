import { beforeAll, describe, expect, it } from 'vitest';
import { decide, fitLogistic, pSuccess, type SpiderModel } from './ai';
import model from './aiModel.json';
import { runPolicy } from './bench';
import { initPhysics } from './world';

const M = model as SpiderModel;

describe('IA del robot araña', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('el ajuste logístico recupera una frontera conocida', () => {
    const x = Array.from({ length: 80 }, (_, i) => i / 10); // 0…8 cm
    const y = x.map((v) => (v < 4 ? 1 : 0));
    const f = fitLogistic(x, y);
    expect(-f.a / f.b).toBeGreaterThan(3.8);
    expect(-f.a / f.b).toBeLessThan(4.2);
  });

  it('el modelo entrenado tiene sentido: más alto, menos probable; terreno difícil llega más alto', () => {
    for (const g of ['normal', 'terreno'] as const) {
      expect(M.gaits[g].b).toBeLessThan(0);
      expect(M.gaits[g].testAccuracy).toBeGreaterThanOrEqual(0.85);
    }
    expect(-M.gaits.terreno.a / M.gaits.terreno.b).toBeGreaterThan(-M.gaits.normal.a / M.gaits.normal.b);
    expect(decide(M, 0.02).choice).toBe('normal');
    expect(decide(M, 0.065).choice).toBe('rodear');
    expect(pSuccess(M.gaits.terreno, 0.04)).toBeGreaterThan(pSuccess(M.gaits.normal, 0.04));
  });

  it('en la física: la IA cruza 2,5 y 4 cm y rodea 6 cm; las reglas con marcha normal no cruzan 4 cm aunque se podía', () => {
    expect(runPolicy('ia', 0.025, 9001, M).outcome).toBe('cruzó');
    expect(runPolicy('ia', 0.04, 9002, M).outcome).toBe('cruzó');
    expect(runPolicy('ia', 0.06, 9003, M).outcome).toBe('rodeó');
    const rules = runPolicy('reglas-normal', 0.04, 9002, M);
    expect(rules.outcome).not.toBe('cruzó');
    expect(rules.good).toBe(false);
  }, 120_000);
});
