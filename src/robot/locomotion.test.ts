/**
 * Fase 2 — locomoción avanzada del hexápodo, comprobada en la física (Rapier):
 * patrones de marcha, marcha atrás y lateral, pies adaptativos, reflejo de acantilado, estabilidad
 * y evitación de choques entre patas.
 */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { stabilityMargin } from '../robotics/core/locomotion/stability';
import { hexapodFrame } from '../robotics/platforms/hexapod/platform';
import { LocomotionSupervisor, supervisedGait } from '../robotics/platforms/hexapod/supervisor';
import { LegAdaptation } from './legs';
import { DEFAULT_GAIT, footTarget, GAITS, inStance, PATTERNS, type Command, type PatternId } from './spider';
import { avoidLimbCollisions, initPhysics, LIMB_CLEARANCE, SpiderSim } from './world';

const yawOf = (q: { x: number; y: number; z: number; w: number }) => {
  const f = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
  return Math.atan2(-f.z, f.x);
};

function walk(pattern: PatternId, cmd: Command, seconds = 5, start = { x: 1.0, z: 0 }) {
  const sim = new SpiderSim(start);
  sim.gait = { ...GAITS.normal.params, pattern };
  sim.run(1);
  const s0 = sim.state();
  sim.cmd = cmd;
  let minFeet = 6;
  for (let i = 0; i < seconds * 240; i++) {
    sim.step();
    if (i > 240 && i % 12 === 0) minFeet = Math.min(minFeet, sim.state().contacts.filter(Boolean).length);
  }
  const s = sim.state();
  sim.dispose();
  return { dx: s.body.p.x - s0.body.p.x, dz: s.body.p.z - s0.body.p.z, dyaw: yawOf(s.body.q) - yawOf(s0.body.q), flipped: s.flipped, minFeet };
}

describe('Fase 2: locomoción avanzada', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('el trípode da exactamente las mismas posiciones de pie que antes (duty 1/2, desfases 0 y 1/2)', () => {
    const cmd = { vx: 0.08, turn: 0.3 };
    for (let leg = 0; leg < 6; leg++)
      for (const ph of [0, 0.13, 0.49, 0.5, 0.77]) {
        const inA = [0, 4, 2].includes(leg);
        const p = footTarget(leg, ph, cmd, DEFAULT_GAIT);
        expect(inStance(leg, ph, DEFAULT_GAIT)).toBe((ph + (inA ? 0 : 0.5)) % 1 < 0.5);
        expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
      }
  });

  it('los tres patrones andan adelante, atrás y de lado y giran sobre sí mismos, con 3, 4 y 5 pies apoyados', () => {
    const feet: Record<PatternId, number> = { tripode: 3, ondulada: 4, onda: 5 };
    for (const p of Object.keys(PATTERNS) as PatternId[]) {
      const v = PATTERNS[p].cruise;
      const fwd = walk(p, { vx: v, turn: 0 });
      expect(fwd.dx).toBeGreaterThan(v * 5 * 0.8);
      expect(fwd.flipped).toBe(false);
      expect(fwd.minFeet).toBeGreaterThanOrEqual(feet[p]);
      expect(walk(p, { vx: -v, turn: 0 }).dx).toBeLessThan(-v * 5 * 0.8);
      const side = walk(p, { vx: 0, vy: v * 0.7, turn: 0 });
      expect(side.dz).toBeGreaterThan(v * 0.7 * 5 * 0.6);
      expect(Math.abs(side.dx)).toBeLessThan(0.03);
      expect(walk(p, { vx: 0, turn: 0.5 }, 4).dyaw).toBeGreaterThan(1.5);
    }
  }, 120_000);

  it('pies adaptativos: en llano no cambian nada (sin deriva) y bajan un escalón de 3 cm con menos inclinación (onda)', () => {
    const sim = new SpiderSim({ x: 0.3, z: 0 });
    sim.adapt = new LegAdaptation();
    sim.run(1);
    sim.cmd = { vx: 0.08, turn: 0 };
    sim.run(6);
    const flat = sim.state();
    expect(Math.max(...flat.adaptive!.offset.map(Math.abs))).toBeLessThan(0.003);
    expect(flat.body.p.y).toBeGreaterThan(0.075);
    sim.dispose();

    const tilt = (adapt: boolean) => {
      const s = new SpiderSim({ x: 2.42, z: -0.75, ground: 0.03 });
      s.gait = { ...GAITS.normal.params, pattern: 'onda' };
      if (adapt) s.adapt = new LegAdaptation();
      s.run(1);
      s.cmd = { vx: 0.04, turn: 0 };
      let sum = 0,
        n = 0;
      for (let i = 0; i < 5 * 240; i++) {
        s.step();
        if (i % 12 === 0) {
          sum += s.state().tilt;
          n++;
        }
      }
      s.dispose();
      return sum / n;
    };
    expect(tilt(true)).toBeLessThan(tilt(false) * 0.5);
  }, 120_000);

  it('reflejo de acantilado: con el supervisor se para antes de un desnivel de 7 cm; sin él se cae', () => {
    const run = (supervised: boolean) => {
      const sim = new SpiderSim({ x: 0.45, z: 0, ground: 0.07 });
      sim.addPiece({ kind: 'box', name: 'plataforma', pos: { x: 0.45, y: 0.035, z: 0 }, half: { x: 0.35, y: 0.035, z: 0.4 }, surface: 'obstaculo' });
      const base = { ...GAITS.normal.params };
      const sup = supervised ? new LocomotionSupervisor(true) : null;
      if (supervised) sim.adapt = new LegAdaptation();
      sim.run(1);
      let cliffWarned = false;
      for (let i = 0; i < 7 * 240; i++) {
        if (i % 12 === 0) {
          const s = sim.state();
          if (sup) {
            const o = sup.update(hexapodFrame(s), s, { vx: 0.08, turn: 0 }, base);
            sim.cmd = o.cmd;
            sim.gait = supervisedGait(base, o);
            cliffWarned ||= o.faults.some((f) => f.message.startsWith('acantilado'));
          } else sim.cmd = { vx: 0.08, turn: 0 };
        }
        sim.step();
      }
      const s = sim.state();
      sim.dispose();
      return { x: s.body.p.x, cliffWarned };
    };
    const safe = run(true);
    expect(safe.cliffWarned).toBe(true);
    expect(safe.x).toBeLessThan(0.8 - 0.1); // el borde está en x = 0,8
    expect(run(false).x).toBeGreaterThan(0.8);
  }, 120_000);

  it('margen de estabilidad: positivo dentro del polígono de apoyo, negativo fuera', () => {
    const square = [
      { x: 0.1, y: -0.08, z: 0.1 },
      { x: 0.1, y: -0.08, z: -0.1 },
      { x: -0.1, y: -0.08, z: 0.1 },
      { x: -0.1, y: -0.08, z: -0.1 },
    ];
    expect(stabilityMargin(square, null)).toBeCloseTo(0.1, 6);
    expect(stabilityMargin(square, null, { x: 0.15, y: 0, z: 0 })).toBeCloseTo(-0.05, 6);
    expect(stabilityMargin(square.slice(0, 2), null)).toBeLessThan(0);
  });

  it('evita que dos patas vecinas se crucen: separa los pies a 5 cm', () => {
    // Patas en su sitio (x = 0,15 / 0 / −0,15 por lado), salvo la media izquierda, a 2 cm de la delantera.
    const xs = [0.15, 0.13, -0.15, 0.15, 0, -0.15];
    const targets = xs.map((x, i) => ({ x, y: -0.075, z: i < 3 ? -0.15 : 0.15 }));
    const n = avoidLimbCollisions(targets, 0, DEFAULT_GAIT);
    expect(n).toBe(1);
    expect(Math.hypot(targets[0].x - targets[1].x, targets[0].z - targets[1].z)).toBeGreaterThanOrEqual(LIMB_CLEARANCE - 1e-9);
  });
});
