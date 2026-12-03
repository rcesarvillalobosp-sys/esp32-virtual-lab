/**
 * Fase 11: modelo del mundo (odometría y mapa de celdas). El banco compara con la verdad del
 * simulador; el robot solo usa la nube, los encoders, la IMU y las ruedas.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { initPhysics, ProteoSim } from './sim';
import { FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { Guard } from './perception';
import { FLAT, walls, type TerrainPiece } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

type Cmd = (t: number) => [number, number];
/** En cuatro ruedas con cámaras y freno con memoria, siguiendo `cmd(t)` = [avance, giro]. */
function run(terrain: TerrainPiece[], secs: number, cmd: Cmd, extra?: (m: ProteoModes, sim: ProteoSim, t: number) => void) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, cameras: true, terrain });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  m.guard = new Guard();
  const start = sim.state().truth.base.p;
  for (let i = 0; i < secs * 480; i++) {
    const t = i / 480;
    [m.v, m.turn] = cmd(t);
    m.look(sim.depth);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    extra?.(m, sim, t);
    sim.step();
  }
  return { sim, m, g: m.guard!, start };
}

const yawOf = (q: { x: number; y: number; z: number; w: number }) => {
  // Rumbo de la tapa (eje y del cuerpo) en el plano, como la odometría.
  const fx = 2 * (q.x * q.y - q.w * q.z),
    fz = 2 * (q.y * q.z + q.w * q.x);
  return Math.atan2(-fz, fx);
};

describe('odometría', () => {
  it('1,2 m recto, un giro en el sitio y 0,9 m más: error final pequeño frente al recorrido', () => {
    const r = run(FLAT, 11, (t) => (t > 1 && t < 5 ? [0.3, 0] : t >= 5 && t < 7 ? [0, 0.8] : t >= 7 && t < 10 ? [0.3, 0] : [0, 0]));
    const s = r.sim.state().truth.base;
    const [dx, dz] = [s.p.x - r.start.x, s.p.z - r.start.z];
    const err = Math.hypot(r.g.odo.x - dx, r.g.odo.z - dz);
    const yawErr = Math.abs(Math.atan2(Math.sin(r.g.odo.yaw - yawOf(s.q)), Math.cos(r.g.odo.yaw - yawOf(s.q))));
    console.log('odometría:', 'recorrido', r.g.odo.dist.toFixed(2), 'm; estimada', r.g.odo.x.toFixed(3), r.g.odo.z.toFixed(3), '| verdad', dx.toFixed(3), dz.toFixed(3), '| error', (err * 100).toFixed(1), 'cm,', ((yawErr * 180) / Math.PI).toFixed(2), '° de rumbo');
    expect(r.g.odo.dist).toBeGreaterThan(1.8);
    expect(err / r.g.odo.dist).toBeLessThan(0.05);
    expect(yawErr).toBeLessThan((3 * Math.PI) / 180);
  }, 240_000);
});

describe('giro en el sitio (lazo con el giróscopo)', () => {
  it('sigue un giro pedido de 0,25 rad/s y recorta a 0,3 rad/s lo que pida de más, sin descargar ruedas', () => {
    const turned = (w: number) => {
      let y = 0,
        prev = 0,
        minLoad = Infinity;
      const r = run(FLAT, 3.2, (t) => (t > 1 && t < 3 ? [0, w] : [0, 0]), (_m, sim, t) => {
        if (Math.round(t * 480) % 12) return;
        const st = sim.state();
        const yy = yawOf(st.truth.base.q);
        if (t > 1) y += Math.atan2(Math.sin(yy - prev), Math.cos(yy - prev));
        prev = yy;
        if (t > 1.2 && t < 3) minLoad = Math.min(minLoad, ...['rueda-mano-izq', 'rueda-mano-der', 'rueda-pie-izq', 'rueda-pie-der'].map((c) => st.loads[c] ?? 0));
      });
      return { deg: (y * 180) / Math.PI, minLoad, stage: r.m.stage };
    };
    const [slow, fast] = [turned(0.25), turned(0.8)];
    console.log('giro en el sitio: pedido 28,6° →', slow.deg.toFixed(1), '° | pedido 91,7° (más del máximo) →', fast.deg.toFixed(1), '°, carga mínima', fast.minLoad.toFixed(0), 'N');
    expect(slow.deg).toBeGreaterThan(28.6 * 0.8);
    expect(slow.deg).toBeLessThan(28.6 * 1.1);
    expect(fast.deg).toBeLessThan(0.3 * 2 * 57.3 * 1.1);
    expect(fast.minLoad).toBeGreaterThan(10);
    expect(fast.stage).toBe('cuatro');
  }, 240_000);
});

describe('mapa', () => {
  it('ida hasta la pared y vuelta hasta la caja: el mapa los pone donde están', () => {
    const r = run(walls(), 13, (t) => (t > 1 && t < 6 ? [0.3, 0] : t >= 6 && t < 12 ? [-0.3, 0] : [0, 0]));
    const map = r.g.map!;
    // Celdas de obstáculo, en el mundo (la odometría empieza en el torso, mirando a +x).
    const obs = [...map.cells].filter(([, c]) => c.cls === 'obstaculo').map(([k]) => k.split(',').map((n) => (+n + 0.5) * map.cell)).map(([x, z]) => [x + r.start.x, z + r.start.z]);
    const near = ([x, z]: number[], x0: number, x1: number, z0: number, z1: number, pad = 0.05) => x > x0 - pad && x < x1 + pad && z > z0 - pad && z < z1 + pad;
    const good = obs.filter((p) => near(p, 1.2, 1.3, -1.5, 1.5) || near(p, -1.05, -0.8, -0.2, 0.2)).length;
    const covered = (x: number, z0: number, z1: number) => {
      const bins = Math.round((z1 - z0) / map.cell);
      let n = 0;
      for (let k = 0; k < bins; k++) if (obs.some(([ox, oz]) => Math.abs(ox - x) < 0.06 && Math.abs(oz - (z0 + (k + 0.5) * map.cell)) < 0.04)) n++;
      return n / bins;
    };
    const wall = covered(1.225, -0.4, 0.4),
      box = covered(-0.775, -0.2, 0.2);
    console.log('mapa:', map.counts, '| obstáculos bien puestos', good, 'de', obs.length, '| cara de la pared (±40 cm) cubierta', (wall * 100).toFixed(0), '%, cara de la caja', (box * 100).toFixed(0), '%');
    expect(good / obs.length).toBeGreaterThan(0.9);
    expect(wall).toBeGreaterThan(0.8);
    expect(box).toBeGreaterThan(0.8);
  }, 240_000);

  it('recuerda el suelo que ya no ve: detrás no queda la franja ciega bajo las piernas', () => {
    const plain = new Guard(false);
    const r = run(FLAT, 4, (t) => (t > 1 && t < 3 ? [0.3, 0] : [0, 0]), (m, sim, t) => {
      if (Math.round(t * 480) % 2) return;
      plain.track(t, m.drive.vEst, m.est.q);
      if (sim.depth) plain.update(sim.depth, Object.fromEntries(sim.sensors().joints.map((j) => [j.id, j.q])), m.est.q);
    });
    r.g.limit(-0.1, r.sim.t, 0);
    console.log('detrás: con memoria', r.g.info.behind, r.g.info.whyBehind, '| sin memoria', plain.info.behind?.toFixed(2), plain.info.whyBehind);
    expect(plain.info.whyBehind).toBe('no ve el suelo');
    expect(r.g.info.whyBehind).not.toBe('no ve el suelo');
  }, 240_000);
});

describe('reglas', () => {
  it('el modelo del mundo no lee la verdad del simulador', () => {
    for (const f of ['worldmap.ts', 'perception.ts']) expect(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'), f).not.toMatch(/\.truth\b|\.state\(\)|\.contacts\b|depthTruth/);
  });

  it('es determinista', () => {
    const go = () => run(FLAT, 2.5, (t) => (t > 1 ? [0.3, 0.2] : [0, 0])).g;
    const [a, b] = [go(), go()];
    expect([a.odo.x, a.odo.z, a.map!.cells.size]).toEqual([b.odo.x, b.odo.z, b.map!.cells.size]);
  }, 120_000);
});
