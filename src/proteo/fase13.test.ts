/**
 * Fase 13: SLAM y navegación. El banco compara con la verdad del simulador (dónde está el robot de
 * verdad); el robot solo usa la nube, los encoders, la IMU, su mapa y su odometría.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { initPhysics, ProteoSim } from './sim';
import { FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { Guard } from './perception';
import { clear, Navigator, plan } from './nav';
import { WorldMap } from './worldmap';
import { room } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

const LOG = !!process.env.FASE13_LOG;

/** En la sala, en cuatro ruedas: va a cada punto en orden (el siguiente al llegar), hasta `secs`. */
function tour(points: [number, number][], secs: number, slam = true) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, cameras: true, terrain: room() });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  m.guard = new Guard();
  m.guard.slam = slam;
  m.nav = new Navigator();
  const s0 = sim.state().truth.base.p;
  const r = { reached: 0, t: 0, maxErr: 0, finalErr: 0, minY: Infinity, stages: new Set<string>(), goalErr: [] as number[] };
  let k = 0;
  for (let i = 0; i < secs * 480; i++) {
    const nav = m.nav!;
    if (i === 480 || (i > 480 && nav.info.state === 'llegado')) {
      if (k > 0 && nav.info.state === 'llegado') {
        // Dónde está de verdad al dar el punto por alcanzado.
        const b = sim.state().truth.base.p;
        r.goalErr.push(Math.hypot(b.x - s0.x - points[k - 1][0], b.z - s0.z - points[k - 1][1]));
        r.reached = k;
      }
      if (k === points.length) break;
      nav.go(...points[k++]);
    }
    m.look(sim.depth);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (i % 48 === 0) {
      const b = sim.state().truth.base.p;
      const e = Math.hypot(m.guard.odo.x - (b.x - s0.x), m.guard.odo.z - (b.z - s0.z));
      r.maxErr = Math.max(r.maxErr, e);
      r.finalErr = e;
      r.minY = Math.min(r.minY, b.y);
      r.stages.add(m.stage);
      if (process.env.FASE13_LOG === '2' && i % 960 === 0) console.log('T', (i / 480).toFixed(0), k, m.nav!.info.state, 'odo', m.guard.odo.x.toFixed(2), m.guard.odo.z.toFixed(2), 'true', (b.x - s0.x).toFixed(2), (b.z - s0.z).toFixed(2), 'err', m.nav!.info.err.toFixed(2), 'v', m.drive.vCmd.toFixed(2), m.drive.turnCmd.toFixed(2), 'ahead', m.guard.info.ahead, m.guard.info.whyAhead, 'path', m.nav!.path.length, 'corr', m.guard.corrections);
    }
  }
  r.t = sim.t;
  if (LOG) console.log('TOUR', slam, JSON.stringify({ ...r, stages: [...r.stages], corr: m.guard.corrections, dist: m.guard.odo.dist, state: m.nav!.info.state }));
  return { ...r, m };
}

describe('plan', () => {
  it('rodea un muro dejando el radio del robot y no pasa por donde no cabe', () => {
    const map = new WorldMap();
    // Muro de z = −1 a 1 en x = 1 (obstáculo), con suelo visto alrededor.
    for (let x = -1; x <= 3; x += 0.05) for (let z = -2; z <= 2; z += 0.05) map.cells.set(map.key(x, z), { cls: 'libre', h: 0, t: 0 });
    for (let z = -1; z <= 1; z += 0.05) map.cells.set(map.key(1, z), { cls: 'obstaculo', h: 0.4, t: 0 });
    const p = plan(map, [0, 0], [2, 0], 0.3)!;
    expect(p).not.toBeNull();
    expect(clear(map, p, 0.29)).toBe(true);
    // Rodea por un extremo: pasa a más de 1 + 0,3 m del eje.
    expect(Math.max(...p.map((q) => Math.abs(q[1])))).toBeGreaterThan(1.25);
    // Con un radio que no cabe entre el muro y otro, no hay camino.
    for (let z = -2; z <= 2; z += 0.05) if (Math.abs(z) > 1.4) map.cells.set(map.key(1, z), { cls: 'obstaculo', h: 0.4, t: 0 });
    expect(plan(map, [0, 0], [2, 0], 0.3)).toBeNull();
    expect(plan(map, [0, 0], [2, 0], 0.15)).not.toBeNull();
  });
});

describe('navegar', () => {
  it('llega a un punto detrás de una caja que no ve al empezar, sin tocarla ni caer', () => {
    const r = tour([[2.4, 0]], 60);
    expect(r.reached).toBe(1);
    expect(r.goalErr[0]).toBeLessThan(0.2);
    expect(r.minY).toBeGreaterThan(0.25);
    expect([...r.stages]).toEqual(['cuatro']);
  }, 600_000);
});

describe('SLAM', () => {
  // Dos vueltas a un círculo de 1,2 m de radio entre la caja y la pared, en 16 puntos.
  const WP = Array.from({ length: 16 }, (_, i): [number, number] => {
    const f = ((i + 1) * Math.PI) / 4;
    return [-0.2 + 1.2 * Math.sin(f), -1.25 + 1.2 * Math.cos(f)];
  });
  let on: ReturnType<typeof tour>, off: ReturnType<typeof tour>;
  beforeAll(() => {
    on = tour(WP, 200, true);
    off = tour(WP, 200, false);
  }, 900_000);

  it('una vuelta por la sala: con SLAM la odometría no se aleja de la verdad', () => {
    expect(on.reached).toBe(WP.length);
    // Cuerpo v2: máximo 17,4 cm (con el v1, 11,8 cm).
    expect(on.maxErr).toBeLessThan(0.2);
    expect([...on.stages]).toEqual(['cuatro']);
  });
  it('sin SLAM, la misma vuelta acumula más error', () => {
    // Cuerpo v2: la odometría sola deriva menos (máximo 19,8 cm; con el v1, 25,4 cm), y el SLAM ya no
    // divide el error máximo por dos: lo baja poco. Al final de la vuelta sí lo corrige: 1,8 cm frente a 8,7.
    expect(off.reached).toBe(WP.length);
    expect(off.maxErr).toBeGreaterThan(on.maxErr);
    expect(off.finalErr).toBeGreaterThan(3 * on.finalErr);
  });
});

describe('reglas', () => {
  it('la navegación y el SLAM no leen la verdad del simulador', () => {
    for (const f of ['./nav.ts', './slam.ts']) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/\.truth\b|\.state\(\)|\.contacts\b|depthTruth|from '\.\/sim'|from '\.\/terrain'/);
    }
  });

  it('es determinista', () => {
    const go = () => {
      const r = tour([[1.5, 0.6]], 6);
      return [r.m.guard!.odo.x, r.m.guard!.odo.z, r.m.guard!.corrections, r.m.nav!.path.length].join();
    };
    expect(go()).toBe(go());
  }, 900_000);
});
