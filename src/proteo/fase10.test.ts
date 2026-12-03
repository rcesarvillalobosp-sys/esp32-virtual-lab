/**
 * Fase 10: percepción 360° con seis cámaras de profundidad y frenado por sensores. El banco mide con
 * la verdad del simulador; el robot solo recibe la nube de puntos, los encoders y la IMU.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { initPhysics, ProteoSim, type ProteoOptions } from './sim';
import { LINKS, toWorld, type V3 } from './model';
import { CORNERS, FOUR_SUSP, STAND, TWO_WHEELS } from './poses';
import { ProteoModes } from './transform';
import { CAMERAS, corners, Guard, selfMask, type DepthFrame } from './perception';
import { block, FLAT, ledge, walls, type TerrainPiece } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

/** Punto más adelantado del robot (verdad) en x. */
const frontX = (sim: ProteoSim) => {
  const L = sim.state().links;
  return Math.max(...LINKS.flatMap((l) => l.shapes.flatMap((s) => corners(s).map((c) => toWorld(L.get(l.id)!, c).x))));
};
const backX = (sim: ProteoSim) => {
  const L = sim.state().links;
  return Math.min(...LINKS.flatMap((l) => l.shapes.flatMap((s) => corners(s).map((c) => toWorld(L.get(l.id)!, c).x))));
};

/** En cuatro ruedas, pide `v` desde 1 s durante `secs`, con o sin freno por sensores. */
function drive(terrain: TerrainPiece[], v: number, secs: number, guard: boolean, ground = 0) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, cameras: true, terrain, ground });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  // Fase 10: solo con la última nube (la memoria es de la Fase 11).
  if (guard) m.guard = new Guard(false);
  const r = { minY: Infinity, front: -Infinity, back: Infinity, wheelX: -Infinity, stages: new Set<string>(), body: 0, why: '' };
  for (let i = 0; i < secs * 480; i++) {
    const t = i / 480;
    m.v = t > 1 ? v : 0;
    m.look(sim.depth);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    r.stages.add(m.stage);
    if (i % 24 === 0) {
      const s = sim.state();
      r.minY = Math.min(r.minY, s.truth.base.p.y);
      r.front = Math.max(r.front, frontX(sim));
      r.back = Math.min(r.back, backX(sim));
      r.wheelX = Math.max(r.wheelX, ...CORNERS.map((c) => s.links.get(c)!.p.x));
      r.body = Math.max(r.body, s.contacts.filter((c) => c.role === 'cuerpo').length);
    }
  }
  r.why = v > 0 ? (m.guard?.info.whyAhead ?? '') : (m.guard?.info.whyBehind ?? '');
  return { ...r, sim, m };
}

/** Sujeto en una postura (grúa), con las cámaras: devuelve la última captura. */
function look(opts: ProteoOptions, secs = 0.5) {
  const sim = new ProteoSim({ ...opts, holdUntil: 100, cameras: true });
  sim.holdPose(opts.q ?? {});
  for (let i = 0; i < secs * 480; i++) sim.step();
  return { sim, f: sim.depth! };
}
/** Puntos de una captura en el mundo (con la pose verdadera del torso: el robot está quieto). */
const world = (sim: ProteoSim, f: DepthFrame): V3[] => {
  const b = sim.state().truth.base;
  return f.points.map((p) => toWorld(b, p.p));
};

const ROOM: TerrainPiece[] = [...FLAT, block('N', -1.6, 1.6, 1.5, 1.6, 0, 2), block('S', -1.6, 1.6, -1.6, -1.5, 0, 2), block('E', 1.5, 1.6, -1.5, 1.5, 0, 2), block('O', -1.6, -1.5, -1.5, 1.5, 0, 2)];
const POSTURES: Record<string, ProteoOptions> = {
  'cuatro ruedas': { q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude },
  'dos ruedas': { q: TWO_WHEELS },
  'de pie': { q: STAND },
};

describe('cámaras de profundidad', () => {
  it('ven alrededor en las tres posturas: casi todo el horizonte de una sala de 3 × 3 m (franja de ±0,3 m a la altura del torso)', () => {
    const out: Record<string, string> = {};
    const covers: Record<string, number> = {};
    for (const [name, o] of Object.entries(POSTURES)) {
      const { sim, f } = look({ ...o, terrain: ROOM });
      const b = sim.state().truth.base.p;
      const truth = sim.depthTruth(f);
      const bins = new Set<number>();
      world(sim, f).forEach((p, i) => {
        if (truth[i] === 'terreno' && Math.abs(p.y - b.y) < 0.3 && Math.hypot(p.x - b.x, p.z - b.z) > 1.3) bins.add(Math.floor(((Math.atan2(p.z - b.z, p.x - b.x) + Math.PI) / (2 * Math.PI)) * 72));
      });
      const cover = bins.size / 72;
      const self = truth.filter((x) => x === 'robot').length / truth.length;
      const miss = Array.from({ length: 72 }, (_, k) => k).filter((k) => !bins.has(k)).map((k) => k * 5 - 180);
      out[name + ' sin ver'] = miss.join(' ');
      out[name] = `${(cover * 100).toFixed(0)} % del horizonte, ${(self * 100).toFixed(0)} % de puntos sobre el propio cuerpo`;
      covers[name] = cover;
    }
    console.log('cobertura:', JSON.stringify(out));
    for (const [name, c] of Object.entries(covers)) expect(c, name).toBeGreaterThan(0.9);
  }, 60_000);

  it('a bordo separa los puntos del propio cuerpo con los encoders', () => {
    for (const o of Object.values(POSTURES)) {
      const { sim, f } = look({ ...o, terrain: ROOM });
      const truth = sim.depthTruth(f);
      const mask = selfMask(f.points, Object.fromEntries(sim.sensors().joints.map((j) => [j.id, j.q])));
      const robot = truth.filter((x) => x === 'robot').length;
      const hit = mask.filter((m, i) => m && truth[i] === 'robot').length;
      const wrong = mask.filter((m, i) => m && truth[i] === 'terreno').length;
      console.log('autofiltro:', hit, 'de', robot, 'del cuerpo marcados;', wrong, 'del entorno marcados por error');
      expect(hit / Math.max(1, robot)).toBeGreaterThan(0.95);
      // El inflado de 2 cm se come el suelo justo bajo las ruedas y las zapatas (de pie, ~1 %).
      expect(wrong / truth.length).toBeLessThan(0.02);
    }
  }, 60_000);

  it('no ven a través de las cosas: una caja detrás de una pared no da puntos', () => {
    const box = block('Oculta', 1.4, 1.6, -0.2, 0.2, 0, 0.4, 'metal');
    const n = (terrain: TerrainPiece[]) => {
      const { sim, f } = look({ ...POSTURES['cuatro ruedas'], terrain });
      return world(sim, f).filter((p) => p.x > 1.39 && p.x < 1.61 && Math.abs(p.z) < 0.21 && p.y > 0.02 && p.y < 0.41).length;
    };
    const [hidden, open] = [n([...walls(), box]), n([...FLAT, box])];
    console.log('caja oculta:', hidden, 'puntos; sin la pared:', open);
    expect(hidden).toBe(0);
    expect(open).toBeGreaterThan(4);
  }, 60_000);

  it('ruido de distancia como el de la ficha (σ ≈ 0,3 cm + 0,5 % de la distancia) sobre una pared plana', () => {
    const { sim, f } = look({ ...POSTURES['de pie'], terrain: [...FLAT, block('Pared', 1, 1.1, -2, 2, 0, 2)] });
    const xs = world(sim, f).filter((p) => p.x > 0.9 && p.y > 0.3);
    const mean = xs.reduce((a, p) => a + p.x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, p) => a + (p.x - mean) ** 2, 0) / xs.length);
    console.log('pared a 1 m:', xs.length, 'puntos, media', mean.toFixed(4), 'm, σ', (sd * 1000).toFixed(1), 'mm');
    expect(Math.abs(mean - 1)).toBeLessThan(0.003);
    expect(sd).toBeGreaterThan(0.004);
    expect(sd).toBeLessThan(0.02);
  }, 60_000);
});

describe('frenado por sensores en cuatro ruedas', () => {
  it('borde de una plataforma de 60 cm: con el freno para antes; sin él cae', () => {
    const on = drive(ledge(), 0.3, 9, true, 0.6);
    const off = drive(ledge(), 0.3, 9, false, 0.6);
    console.log('borde: con freno, rueda delantera a', ((1 - on.wheelX) * 100).toFixed(1), 'cm del borde, punta del cuerpo a', ((1 - on.front) * 100).toFixed(1), 'cm (', on.why, ') | sin freno: torso baja a', off.minY.toFixed(2), 'm, etapas', [...off.stages].join(','));
    expect(on.wheelX).toBeLessThan(1);
    expect(on.minY).toBeGreaterThan(0.6);
    expect(on.why).toMatch(/hueco|suelo/);
    expect(off.minY).toBeLessThan(0.5);
  }, 180_000);

  it('pared delante: para sin tocarla; sin el freno choca', () => {
    const on = drive(walls(), 0.3, 8, true);
    const off = drive(walls(), 0.3, 8, false);
    console.log('pared: con freno, hueco', ((1.2 - on.front) * 100).toFixed(1), 'cm (', on.why, ') | sin freno, punta en', off.front.toFixed(3), 'm, contactos de cuerpo', off.body);
    expect(on.front).toBeLessThan(1.2);
    expect(on.body).toBe(0);
    expect(on.why).toBe('obstáculo');
    expect(off.front).toBeGreaterThan(1.19);
  }, 180_000);

  it('marcha atrás: para antes de la caja que tiene detrás', () => {
    const on = drive(walls(), -0.3, 8, true);
    console.log('caja detrás: hueco', ((on.back + 0.8) * 100).toFixed(1), 'cm (', on.why, ')');
    expect(on.back).toBeGreaterThan(-0.8);
    expect(on.body).toBe(0);
  }, 180_000);

  it('sin nube reciente no se mueve (cámaras apagadas o colgadas)', () => {
    const g = new Guard();
    expect(g.limit(0.3, 1, 0)).toBe(0);
  });
});

describe('reglas', () => {
  it('la percepción a bordo no lee la verdad del simulador', () => {
    for (const f of ['perception.ts', 'transform.ts']) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/\.truth\b|\.state\(\)|\.contacts\b|depthTruth|selfContacts/);
    }
  });

  it('es determinista', () => {
    const a = look(POSTURES['cuatro ruedas']).f;
    const b = look(POSTURES['cuatro ruedas']).f;
    expect(JSON.stringify(a.points)).toBe(JSON.stringify(b.points));
    expect(CAMERAS).toHaveLength(10);
  }, 60_000);
});

void THREE;
