/**
 * Fase 14: IA que elige el modo. Los ensayos de entrenamiento y validación salen de la física
 * (ai.data.test.ts) y están guardados en ai-data.json; aquí se comprueba lo que se aprende de ellos,
 * que las decisiones mejoran a los modos fijos en los escalones que no vio y que un ensayo se repite igual.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decide, linear, logistic, MODES, PRIORITIES, train, type Mode, type Priority } from './ai';
import { BRAIN, DATA, type Row } from './aibrain';
import { initPhysics, trial } from './aitrial';

const LOG = !!process.env.FASE14_LOG;
const train_ = DATA.rows.filter((r) => r.set === 'train');
const val = DATA.rows.filter((r) => r.set === 'val');
/** Cada terreno de validación (escalón y suelo) con lo que pasó en cada modo. */
const cases = [...new Set(val.map((r) => `${r.hTrue}|${r.surface}`))].map((k) => Object.fromEntries(val.filter((r) => `${r.hTrue}|${r.surface}` === k).map((r) => [r.mode, r])) as Record<Mode, Row>);

/** Lo que cuesta de verdad una elección en un caso (con lo que pasó en el ensayo). */
function outcome(c: Record<Mode, Row>, choice: Mode | null, prio: Priority) {
  const P = PRIORITIES[prio];
  if (!choice) return { crossed: 0, failed: 0, time: 0, wh: 0, cost: P.miss };
  const r = c[choice];
  return { crossed: +r.ok, failed: +!r.ok, time: r.time, wh: r.wh, cost: r.time + P.energy * r.wh + (r.ok ? 0 : P.risk + P.miss) };
}
const sum = (rows: ReturnType<typeof outcome>[]) => rows.reduce((a, r) => ({ crossed: a.crossed + r.crossed, failed: a.failed + r.failed, time: a.time + r.time, wh: a.wh + r.wh, cost: a.cost + r.cost }), { crossed: 0, failed: 0, time: 0, wh: 0, cost: 0 });

describe('aprender', () => {
  it('la regresión logística y la lineal recuperan lo que se les da', () => {
    const xs = Array.from({ length: 40 }, (_, i) => [1, i / 4, (i % 5) / 5]);
    const w = logistic(xs, xs.map((x) => +(x[1] < 5)));
    expect(xs.every((x) => (1 / (1 + Math.exp(-(w[0] + w[1] * x[1] + w[2] * x[2]))) > 0.5) === x[1] < 5)).toBe(true);
    const l = linear(xs, xs.map((x) => 2 + 3 * x[1] - x[2]));
    [2, 3, -1].forEach((v, i) => expect(l[i]).toBeCloseTo(v, 4));
  });

  it(`hay ensayos de los dos modos en los cinco suelos, y de entrenamiento y validación`, () => {
    expect(train_.length).toBe(70);
    expect(val.length).toBe(60);
    for (const m of MODES) expect(new Set(train_.filter((r) => r.mode === m).map((r) => r.surface)).size).toBe(5);
  });

  it('en los escalones que no vio, acierta si cada modo cruza', () => {
    const hits = val.filter((r) => (decide(BRAIN, r).options.find((o) => o.mode === r.mode)!.p >= 0.5) === r.ok).length;
    if (LOG) console.log('acierto en validación:', hits, 'de', val.length);
    expect(hits / val.length).toBeGreaterThan(0.85);
  });
});

describe('decidir', () => {
  const table = (prio: Priority) => {
    const ai = sum(cases.map((c) => outcome(c, decide(BRAIN, c.cuatro, prio).choice, prio)));
    const fixed = Object.fromEntries(MODES.map((m) => [m, sum(cases.map((c) => outcome(c, m, prio)))])) as Record<Mode, ReturnType<typeof sum>>;
    // El mejor posible sabiendo lo que iba a pasar.
    const best = sum(cases.map((c) => [null, ...MODES].map((m) => outcome(c, m as Mode | null, prio)).sort((a, b) => a.cost - b.cost)[0]));
    if (LOG) console.log(prio, JSON.stringify({ ia: ai, ...fixed, mejor: best }));
    return { ai, fixed, best };
  };

  it('en los 30 terrenos de validación, mejor que cualquier modo fijo', () => {
    const { ai, fixed, best } = table('equilibrada');
    for (const m of MODES) expect(ai.cost).toBeLessThan(fixed[m].cost);
    // No se lanza a cruzar donde iba a fallar más que el mejor modo fijo en fallos (gatear).
    expect(ai.failed).toBeLessThanOrEqual(fixed.andar.failed + 2);
    // Y menos tiempo que gateando siempre. Medido: 89 % con el cuerpo v2 (con el v1, 68 %): ahora gatear
    // no falla nunca y las ruedas suben hasta 4 cm, así que la IA gatea menos veces pero gana menos en cada una.
    expect(ai.time).toBeLessThan(0.95 * fixed.andar.time);
    // Cerca del mejor posible sabiendo el resultado (medido: 1,28 veces su coste).
    expect(ai.cost).toBeLessThan(1.35 * best.cost);
  });

  it('la prioridad cambia la decisión: «segura» no falla más que «rápida», y «ahorro» rueda donde las demás gatean', () => {
    const fast = table('rapida').ai,
      safe = table('segura').ai;
    expect(safe.failed).toBeLessThanOrEqual(fast.failed);
    // Con el cuerpo v2 gatear no falla nunca y en los 30 terrenos de validación todas las prioridades
    // eligen igual. La diferencia sale en un barrido: entre 4,5 y 5,5 cm en suelo que agarra, «ahorro»
    // se arriesga en ruedas (gatear gasta 40 veces más) y las demás gatean.
    const sweep = [0.7, 0.4, 0.08].flatMap((mu) => Array.from({ length: 15 }, (_, i) => ({ h: i * 0.005, mu })));
    const differ = sweep.filter((f) => decide(BRAIN, f, 'ahorro').choice !== decide(BRAIN, f, 'segura').choice);
    expect(differ.length).toBeGreaterThan(0);
    expect(differ.every((f) => decide(BRAIN, f, 'ahorro').choice === 'cuatro')).toBe(true);
  });
});

describe('con la física', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('mira, decide y cruza: 1 cm de hormigón en ruedas, 4 cm de hormigón y 2 cm de hielo a cuatro patas', () => {
    for (const [h, s, want] of [
      [0.01, 'hormigon', 'cuatro'],
      [0.04, 'hormigon', 'andar'],
      [0.02, 'hielo', 'andar'],
    ] as const) {
      const d = decide(BRAIN, trial(h, s, null).f);
      if (LOG) console.log(h, s, JSON.stringify(d));
      expect(d.choice, `${h} ${s}`).toBe(want);
      const r = trial(h, s, d.choice).r!;
      expect(r.ok, `${h} ${s}`).toBe(true);
      expect(r.fell || r.touched).toBe(false);
    }
  }, 600_000);

  it('los ensayos se repiten igual (el guardado sale de la física)', () => {
    const row = train_.find((r) => r.mode === 'cuatro' && r.hTrue === 0.02 && r.surface === 'hormigon')!;
    const r = trial(row.hTrue, 'hormigon', 'cuatro').r!;
    expect([r.h, r.mu, r.ok, r.time, r.wh]).toEqual([row.h, row.mu, row.ok, row.time, row.wh]);
  }, 300_000);
});

describe('reglas', () => {
  it('la IA no lee la verdad del simulador', () => {
    const src = readFileSync(new URL('./ai.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/\.truth\b|\.state\(\)|\.contacts\b|depthTruth|from '\.\/sim'|from '\.\/terrain'|hTrue|surface/);
  });
  it('sin haber visto el pasillo no decide', () => {
    const d = decide(BRAIN, { h: 0, mu: 0.08, cells: 0 });
    expect([d.choice, d.blind]).toEqual([null, true]);
  });
  it('entrenar es determinista', () => {
    expect(JSON.stringify(train(train_))).toBe(JSON.stringify(BRAIN));
  });
});
