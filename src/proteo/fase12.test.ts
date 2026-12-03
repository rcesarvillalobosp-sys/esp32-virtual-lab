/**
 * Fase 12: reconocer el terreno. El banco compara con la verdad del simulador (de qué material es
 * cada pieza); el robot solo usa la nube con su color, los encoders, la IMU y las ruedas.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { initPhysics, ProteoSim } from './sim';
import { LINKS, toWorld } from './model';
import { FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { corners, Guard } from './perception';
import { block, materials, slab, type SurfaceId, type TerrainPiece } from './terrain';
import { COLOR_MODEL, fit, MATERIAL_IDS, MATERIALS, type Material } from './ground';

beforeAll(async () => {
  await initPhysics();
});

/** En cuatro ruedas con cámaras y freno, pidiendo `v` desde 1 s. */
function run(terrain: TerrainPiece[], v: number, secs: number, guard: Guard, ground = 0) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, cameras: true, terrain, ground });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  m.guard = guard;
  const start = sim.state().truth.base.p;
  const r = { front: -Infinity, minY: Infinity, decels: new Set<number>(), odoErr: 0 };
  for (let i = 0; i < secs * 480; i++) {
    m.v = i / 480 > 1 ? v : 0;
    m.look(sim.depth);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (i % 24 === 0) {
      const s = sim.state();
      r.front = Math.max(r.front, Math.max(...LINKS.flatMap((l) => l.shapes.flatMap((sh) => corners(sh).map((c) => toWorld(s.links.get(l.id)!, c).x)))));
      r.minY = Math.min(r.minY, s.truth.base.p.y);
      r.decels.add(Math.round(guard.info.decel * 100) / 100);
      r.odoErr = Math.max(r.odoErr, Math.abs(guard.odo.x - (s.truth.base.p.x - start.x)));
    }
  }
  return { ...r, sim, m, start };
}

describe('calibración del color', () => {
  it('el modelo de a bordo sale de 2 s parado sobre cada material', () => {
    const samples = {} as Record<Material, number[]>;
    for (const mat of MATERIAL_IDS) {
      const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 100, cameras: true, terrain: [slab('s', -20, 20, -20, 20, mat as SurfaceId)] });
      sim.holdPose(FOUR_SUSP.q);
      samples[mat] = [];
      let last = -1;
      for (let i = 0; i < 2.2 * 480; i++) {
        sim.step();
        const f = sim.depth;
        if (!f || f.t === last) continue;
        last = f.t;
        // En el banco se sabe qué puntos son suelo: es la etiqueta de la calibración.
        const tr = sim.depthTruth(f);
        f.points.forEach((p, k) => tr[k] === 'terreno' && samples[mat].push(p.rgb));
      }
    }
    const m = fit(samples);
    for (const mat of MATERIAL_IDS)
      for (const k of [0, 1, 2]) {
        // La exposición cambia en cada captura: con otra semilla el brillo medio cambia ~0,1 σ.
        expect(Math.abs(m[mat].mean[k] - COLOR_MODEL[mat].mean[k]), `${mat} ${k}`).toBeLessThan(0.2 * COLOR_MODEL[mat].sd[k]);
        expect(Math.abs(m[mat].sd[k] - COLOR_MODEL[mat].sd[k]), `${mat} ${k}`).toBeLessThan(0.2 * COLOR_MODEL[mat].sd[k]);
      }
  }, 120_000);
});

describe('reconocer el suelo', () => {
  // Franjas de 50 cm de cada material a lo largo de x; el robot las cruza a 0,3 m/s.
  const STRIPES: [Material, number, number][] = [
    ['hormigon', -20, 0.4],
    ['madera', 0.4, 0.9],
    ['metal', 0.9, 1.4],
    ['mojado', 1.4, 1.9],
    ['hielo', 1.9, 2.4],
    ['hormigon', 2.4, 20],
  ];
  const floor = STRIPES.map(([m, x0, x1]) => slab(MATERIALS[m].label, x0, x1, -20, 20, m as SurfaceId));
  const truthAt = (x: number) => STRIPES.find(([, x0, x1]) => x >= x0 && x < x1)?.[0];

  it('cruzando cinco materiales: acierta el material y nunca supone más agarre del que hay', () => {
    const g = new Guard();
    const r = run(floor, 0.3, 9, g);
    const cell = g.ground!.cell;
    const rows: Record<string, { n: number; ok: number; optimistic: number }> = {};
    for (const [k, c] of g.ground!.cells) {
      const [i, j] = k.split(',').map(Number);
      const x = (i + 0.5) * cell + r.start.x,
        z = (j + 0.5) * cell + r.start.z;
      const tr = truthAt(x);
      // Lejos de las juntas entre franjas, dentro de 1 m a los lados y con votos suficientes.
      if (!tr || Math.abs(z) > 1 || STRIPES.some(([, x0]) => Math.abs(x - x0) < cell) || MATERIAL_IDS.reduce((a, m) => a + c.votes[m], 0) + c.unknown < 5) continue;
      const row = (rows[tr] ??= { n: 0, ok: 0, optimistic: 0 });
      row.n++;
      if (c.best === tr) row.ok++;
      if (c.mu > MATERIALS[tr].mu + 1e-9) row.optimistic++;
    }
    console.log('reconocimiento (celdas, acierto, optimistas):', Object.entries(rows).map(([m, x]) => `${m} ${x.n} ${((100 * x.ok) / x.n).toFixed(0)}% ${x.optimistic}`).join(' | '));
    for (const m of MATERIAL_IDS) {
      expect(rows[m].n, m).toBeGreaterThan(30);
      expect(rows[m].ok / rows[m].n, m).toBeGreaterThan(0.7);
      expect(rows[m].optimistic / rows[m].n, m).toBeLessThan(0.05);
    }
  }, 240_000);
});

describe('frenar según el suelo', () => {
  // Plataforma de 60 cm cuyo suelo es del material dado; el borde en x = 1,6.
  const edge = (m: SurfaceId) => [slab('Hormigón', -20, 20, -20, 20, 'hormigon'), block('Plataforma', -3, 1.6, -1.5, 1.5, 0, 0.6, m)];

  it('a 1,2 m/s hacia el borde sobre hielo: reconociéndolo, las ruedas no patinan y para con margen', () => {
    const blind = run(edge('hielo'), 1.2, 7, new Guard(true, false), 0.6);
    const seen = run(edge('hielo'), 1.2, 7, new Guard(), 0.6);
    const cm = (x: number) => ((1.6 - x) * 100).toFixed(1);
    console.log('hielo 1,2 m/s: sin reconocer, punta a', cm(blind.front), 'cm del borde, error de odometría', (blind.odoErr * 100).toFixed(0), 'cm, patinando', blind.m.drive.slipTime.toFixed(2), 's | reconociendo: a', cm(seen.front), 'cm, error', (seen.odoErr * 100).toFixed(1), 'cm, frenada', [...seen.decels].join('/'), 'm/s², bajo el robot', seen.m.guard!.info.under);
    expect(blind.odoErr).toBeGreaterThan(0.2);
    expect(seen.odoErr).toBeLessThan(0.03);
    expect(seen.minY).toBeGreaterThan(0.8);
    expect(1.6 - seen.front).toBeGreaterThan(0.02);
    expect(seen.m.guard!.info.under).toBe('hielo');
  }, 240_000);

  it('franjas de cinco materiales hasta un borde sobre hielo, a 1,2 m/s: frena antes de entrar en el hielo y para', () => {
    const r = run(materials(), 1.2, 9, new Guard(), 0.6);
    const blind = run(materials(), 1.2, 9, new Guard(true, false), 0.6);
    const cm = (x: number) => ((2.6 - x) * 100).toFixed(1);
    console.log('franjas 1,2 m/s: punta a', cm(r.front), 'cm del borde, error de odometría', (r.odoErr * 100).toFixed(1), 'cm, frenadas', [...r.decels].join('/'), '| sin reconocer: punta a', cm(blind.front), 'cm, torso a', blind.minY.toFixed(2), 'm, error', (blind.odoErr * 100).toFixed(0), 'cm');
    expect(r.minY).toBeGreaterThan(0.8);
    // Para a 2,0 cm (3,6 cm antes de corregir en la Fase 13 cómo se quita el rumbo de la orientación).
    expect(2.6 - r.front).toBeGreaterThan(0.015);
    expect(r.odoErr).toBeLessThan(0.05);
  }, 240_000);

  it('en hormigón no cambia nada: frena como en la Fase 10', () => {
    const a = run(edge('hormigon'), 1.2, 5, new Guard(true, false), 0.6);
    const b = run(edge('hormigon'), 1.2, 5, new Guard(), 0.6);
    console.log('hormigón 1,2 m/s: sin reconocer a', ((1.6 - a.front) * 100).toFixed(1), 'cm; reconociendo a', ((1.6 - b.front) * 100).toFixed(1), 'cm, frenada', [...b.decels].join('/'));
    expect(b.front).toBeLessThan(1.6);
    expect(Math.abs(a.front - b.front)).toBeLessThan(0.03);
  }, 240_000);
});

describe('reglas', () => {
  it('el reconocimiento no lee la verdad del simulador', () => {
    const src = readFileSync(new URL('./ground.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/\.truth\b|\.state\(\)|\.contacts\b|depthTruth|SURFACES|from '\.\/terrain'/);
  });

  it('es determinista', () => {
    const go = () => {
      const g = new Guard();
      run([slab('Hielo', -20, 20, -20, 20, 'hielo')], 0.3, 2, g);
      return [...g.ground!.cells.values()].map((c) => c.best).join();
    };
    expect(go()).toBe(go());
  }, 120_000);
});
