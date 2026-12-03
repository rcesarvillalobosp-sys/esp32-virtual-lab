import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_GAIT, footTarget, forwardLeg, GAITS, inverseLeg, MOUNTS } from './spider';
import { initPhysics, SpiderSim } from './world';

const yawOf = (q: { x: number; y: number; z: number; w: number }) => {
  const f = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
  return Math.atan2(-f.z, f.x);
};

describe('robot araña: cinemática', () => {
  it('la cinemática inversa pone el pie donde se pide', () => {
    for (let leg = 0; leg < 6; leg++)
      for (const ph of [0, 0.2, 0.5, 0.7]) {
        const p = footTarget(leg, ph, { vx: 0.1, turn: 0.4 }, DEFAULT_GAIT);
        const a = inverseLeg(leg, p);
        expect(a.reachable).toBe(true);
        const f = forwardLeg(leg, a);
        expect(Math.hypot(f.x - p.x, f.y - p.y, f.z - p.z)).toBeLessThan(1e-6);
      }
    expect(MOUNTS).toHaveLength(6);
  });
});

describe('robot araña: física', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('se sostiene de pie con sus servos y no vuelca', () => {
    const sim = new SpiderSim();
    sim.run(2);
    const s = sim.state();
    console.log('pie', s.body.p.y.toFixed(3), s.servos.map((l) => l.map((x) => (x.angle - x.command).toFixed(3)).join(',')).join(' | '));
    expect(s.flipped).toBe(false);
    expect(s.body.p.y).toBeGreaterThan(0.05);
    for (const leg of s.servos) for (const x of leg) expect(Math.abs(x.angle - x.command)).toBeLessThan(0.15);
    sim.dispose();
  });

  it('camina hacia delante y gira', () => {
    const sim = new SpiderSim({ x: 0.3, z: 0 });
    sim.run(1);
    const x0 = sim.state().body.p.x;
    sim.cmd = { vx: 0.08, turn: 0 };
    sim.run(5);
    const s = sim.state();
    console.log('avance', (s.body.p.x - x0).toFixed(3), 'z', s.body.p.z.toFixed(3), 'altura', s.body.p.y.toFixed(3));
    expect(s.body.p.x - x0).toBeGreaterThan(0.2);
    const yaw0 = yawOf(s.body.q);
    sim.cmd = { vx: 0, turn: 0.6 };
    sim.run(4);
    const yaw1 = yawOf(sim.state().body.q);
    console.log('giro', (yaw1 - yaw0).toFixed(2));
    expect(yaw1 - yaw0).toBeGreaterThan(0.6);
    sim.dispose();
  });

  it('obstáculos: el cable y el escalón de 3 cm piden levantar el pie; el bordillo de 4,5 cm, el modo «terreno difícil»', () => {
    const walk = (x: number, z: number, gait: typeof DEFAULT_GAIT, seconds = 8) => {
      const sim = new SpiderSim({ x, z });
      sim.gait = { ...gait };
      sim.run(1);
      sim.cmd = { vx: 0.08, turn: 0 };
      sim.run(seconds);
      const s = sim.state();
      sim.dispose();
      return s;
    };
    // Cable de 1,6 cm en x = 1,1: con 1,5 cm de levantamiento se atasca; con la marcha normal (3,5 cm) lo cruza.
    expect(walk(0.85, 0.3, { ...DEFAULT_GAIT, lift: 0.015 }).body.p.x).toBeLessThan(1.1);
    expect(walk(0.85, 0.3, GAITS.normal.params).body.p.x).toBeGreaterThan(1.35);
    // Escalón de 3 cm en x = 2,2 (z = −0,75): con el pie a 1,5 cm se queda delante; con la marcha normal sube.
    expect(walk(1.95, -0.75, { ...DEFAULT_GAIT, lift: 0.015 }).body.p.x).toBeLessThan(2.25);
    const step = walk(1.95, -0.75, GAITS.normal.params);
    expect(step.body.p.x).toBeGreaterThan(2.35);
    expect(step.body.p.y).toBeGreaterThan(0.03 + 0.05);
    // Bordillo de 4,5 cm (z = −0,25): la marcha normal se queda delante; en terreno difícil sube.
    expect(walk(1.95, -0.25, GAITS.normal.params).body.p.x).toBeLessThan(2.25);
    const kerb = walk(1.95, -0.25, GAITS.terreno.params);
    expect(kerb.body.p.x).toBeGreaterThan(2.35);
    expect(kerb.body.p.y).toBeGreaterThan(0.045 + 0.06);
    expect(kerb.flipped).toBe(false);
  });
});
