/**
 * Fase 9: levantarse solo, con la física y con autocolisiones. Mide el banco con la verdad del
 * simulador; los controladores solo reciben `sim.sensors()`.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { initPhysics, ProteoSim } from './sim';
import { ACTUATORS, type Q } from './model';
import { CORNERS, FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { lying } from './recovery';

beforeAll(async () => {
  await initPhysics();
});

const ax = (x: number, y: number, z: number, a: number): Q => {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(x, y, z), a);
  return { x: q.x, y: q.y, z: q.z, w: q.w };
};
const LYING = {
  'boca abajo': ax(0, 0, 1, -Math.PI / 2),
  'boca arriba': ax(0, 0, 1, Math.PI / 2),
  'sobre el costado izquierdo': ax(1, 0, 0, -Math.PI / 2),
  'sobre el costado derecho': ax(1, 0, 0, Math.PI / 2),
};
const pitchOf = (q: Q) => Math.asin(new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).y);

/** Proteo tumbado con las juntas rectas (o de pie en cuatro ruedas, con `att` nulo), `secs` s. */
function run(att: Q | null, secs: number, act: (m: ProteoModes, sim: ProteoSim, t: number) => void = () => {}) {
  const sim = att ? new ProteoSim({ q: {}, attitude: att }) : new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6 });
  if (!att) sim.holdPose(FOUR_SUSP.q);
  // Tumbado: encendido en el suelo, sin moverse mientras calibra la IMU.
  const m = new ProteoModes(att ? 'caido' : 'cuatro');
  const r = { peak: 0, depth: 0, stages: [] as string[], lyings: [] as string[] };
  for (let i = 0; i < secs * 480; i++) {
    const t = i / 480;
    act(m, sim, t);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (r.stages.at(-1)?.split('@')[0] !== m.stage) r.stages.push(`${m.stage}@${t.toFixed(1)}`);
    if (m.stage === 'levantarse' && m.recovery.info.attempts && r.lyings.at(-1) !== m.recovery.info.routine + m.recovery.info.attempts) r.lyings.push(m.recovery.info.routine + m.recovery.info.attempts);
    for (const rt of sim.joints) r.peak = Math.max(r.peak, Math.abs(rt.act.tau) / ACTUATORS[rt.spec.actuator].peak);
    if (i % 12 === 0) for (const c of sim.selfContacts()) r.depth = Math.max(r.depth, c.depth);
  }
  const s = sim.state();
  return { ...r, m, s, sim, pitch: pitchOf(s.truth.base.q) };
}

describe('cómo está tumbado (IMU)', () => {
  it('distingue boca abajo, boca arriba y de costado, y cuatro ruedas cuenta como boca abajo', () => {
    const q = (o: Q) => new THREE.Quaternion(o.x, o.y, o.z, o.w);
    expect(lying(q(LYING['boca abajo']))).toBe('boca-abajo');
    expect(lying(q(LYING['boca arriba']))).toBe('boca-arriba');
    expect(lying(q(LYING['sobre el costado izquierdo']))).toBe('costado');
    expect(lying(q(LYING['sobre el costado derecho']))).toBe('costado');
    expect(lying(q(FOUR_SUSP.attitude))).toBe('boca-abajo');
  });
});

describe('se levanta solo hasta cuatro ruedas', () => {
  for (const [name, att] of Object.entries(LYING))
    it(name, () => {
      let p22 = { x: 0, y: 0, z: 0 };
      const r = run(att, 25, (m, sim, t) => {
        // Al acabar, conduce 2 s hacia delante: vuelve a funcionar como antes.
        if (m.stage === 'cuatro' && m.recovery.info.state === 'hecho') m.v = t > 22 && t < 24 ? 0.3 : 0;
        if (Math.abs(t - 22) < 1e-6) p22 = sim.state().truth.base.p;
      });
      const done = r.stages.find((s) => s.startsWith('cuatro@'));
      console.log(name, ':', r.stages.join(' → '), '| rutinas', r.lyings.join(' → '), '| cabeceo', ((r.pitch * 180) / Math.PI).toFixed(1), '° | par', (r.peak * 100).toFixed(0), '% | autocolisión', (r.depth * 1000).toFixed(1), 'mm');
      expect(done, 'acaba en cuatro ruedas').toBeDefined();
      expect(parseFloat(done!.split('@')[1])).toBeLessThan(21);
      expect(r.pitch).toBeGreaterThan((-82 * Math.PI) / 180);
      expect(r.pitch).toBeLessThan((-68 * Math.PI) / 180);
      for (const c of CORNERS) expect(r.s.loads[c] ?? 0, c).toBeGreaterThan(10);
      expect(r.s.contacts.filter((c) => c.role !== 'rueda')).toEqual([]);
      expect(r.peak).toBeLessThanOrEqual(1);
      // Los eslabones se tocan entre sí, pero no se atraviesan (lo que el solver deja hundirse un contacto cargado).
      expect(r.depth).toBeLessThan(0.005);
      expect(Math.hypot(r.s.truth.base.p.x - p22.x, r.s.truth.base.p.z - p22.z), 'conduce después').toBeGreaterThan(0.3);
    }, 180_000);
});

describe('vuelco en cuatro ruedas', () => {
  it('un empujón lateral fuerte lo vuelca; lo nota con la IMU y se levanta', () => {
    const r = run(null, 26, (_m, sim, t) => sim.setExternalForce('torso', t > 2 && t < 2.3 ? { x: 0, y: 40, z: 250 } : null));
    console.log('vuelco:', r.stages.join(' → '), '| rutinas', r.lyings.join(' → '), '| corte de batería', r.sim.battery.s.cutoff);
    expect(r.stages[1]).toMatch(/^caido@2\./);
    expect(r.stages.at(-1)).toMatch(/^cuatro@/);
    for (const c of CORNERS) expect(r.s.loads[c] ?? 0, c).toBeGreaterThan(10);
  }, 180_000);

  it('en cuatro ruedas quieto no se cree volcado', () => {
    const r = run(null, 3);
    expect(r.stages).toEqual(['cuatro@0.0']);
  }, 60_000);
});

describe('reglas', () => {
  it('levantarse solo lee sensores', () => {
    for (const f of ['recovery.ts', 'transform.ts']) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/\.truth\b|\.state\(\)|\.contacts\b|\.links\b|selfContacts/);
    }
  });

  it('es determinista', () => {
    const a = run(LYING['boca arriba'], 6);
    const b = run(LYING['boca arriba'], 6);
    expect(JSON.stringify(a.s.truth.base)).toBe(JSON.stringify(b.s.truth.base));
  }, 120_000);
});
