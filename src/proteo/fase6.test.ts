/**
 * Fase 6: cuatro ruedas, transformación con la física (dos ⇄ cuatro ruedas) y suspensión activa.
 *
 * Todo lo mide el banco de pruebas con la verdad del simulador; los controladores solo reciben
 * `sim.sensors()` (tiempo, encoders, IMU, células de carga).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { initPhysics, ProteoSim } from './sim';
import { ACTUATORS } from './model';
import { CORNERS, FOUR_SUSP, pitchQ, TWO_WHEELS } from './poses';
import { ProteoModes, type Stage } from './transform';
import { slab, type TerrainPiece } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

const deg = (d: number) => (d * Math.PI) / 180;
const quat = (q: { x: number; y: number; z: number; w: number }) => new THREE.Quaternion(q.x, q.y, q.z, q.w);
/** Cabeceo del torso (rad, + morro arriba) y alabeo (rad) en el mundo. */
const pitchOf = (q: { x: number; y: number; z: number; w: number }) => Math.asin(new THREE.Vector3(1, 0, 0).applyQuaternion(quat(q)).y);
const rollOf = (q: { x: number; y: number; z: number; w: number }) => Math.asin(new THREE.Vector3(0, 0, 1).applyQuaternion(quat(q)).y);

type Event = { at: number; act: (m: ProteoModes, t: number) => void };

/**
 * Arranca en dos ruedas (soporte de 0,6 s), corre `secs` segundos con los eventos dados y mide.
 * Muestras cada 0,05 s.
 */
function ride(secs: number, events: Event[]) {
  const sim = new ProteoSim({ q: TWO_WHEELS, attitude: pitchQ(-0.03), holdUntil: 0.6 });
  sim.holdPose(TWO_WHEELS);
  const m = new ProteoModes('dos');
  const stages: { stage: Stage; t: number }[] = [{ stage: 'dos', t: 0 }];
  const accepted: boolean[] = [];
  let bodyContact = '',
    peak = 0,
    peakJ = '';
  const four: { t: number; pitch: number; arm: number; leg: number; x: number }[] = [];
  const pending = [...events].sort((a, b) => a.at - b.at);
  for (let i = 0; i < secs * 480; i++) {
    const t = i / 480;
    while (pending.length && pending[0].at <= t) {
      const e = pending.shift()!;
      const before = m.info.note;
      e.act(m, sim.t);
      accepted.push(m.info.note === before || m.info.note === '');
    }
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (stages[stages.length - 1].stage !== m.stage) stages.push({ stage: m.stage, t });
    if (i % 24 === 0) {
      const s = sim.state();
      const c = s.contacts.find((k) => k.role !== 'rueda');
      if (c && !bodyContact) bodyContact = `${c.link}@${t.toFixed(2)}`;
      for (const rt of sim.joints) {
        const r = Math.abs(rt.act.tau) / ACTUATORS[rt.spec.actuator].peak;
        if (r > peak) (peak = r), (peakJ = `${rt.spec.id}@${t.toFixed(2)}`);
      }
      if (m.stage === 'apoyar' || m.stage === 'cuatro' || m.stage === 'recoger')
        four.push({ t, pitch: pitchOf(s.truth.base.q), arm: m.info.armLoad, leg: m.info.legLoad, x: s.truth.base.p.x });
    }
  }
  return { sim, m, s: sim.state(), stages, bodyContact, peak, peakJ, four, accepted };
}

const at = (st: { stage: Stage; t: number }[], stage: Stage) => st.find((s) => s.stage === stage)?.t ?? NaN;

describe('transformación dos ⇄ cuatro ruedas, con la física', () => {
  // Ida y vuelta: a cuatro ruedas a los 3 s, conduce 0,3 m/s de 10,5 a 12,5 s, para, y vuelve a dos ruedas a los 15 s.
  let r: ReturnType<typeof ride>;
  beforeAll(() => {
    r = ride(26, [
      { at: 3, act: (m, t) => m.toFour(t) },
      { at: 10.5, act: (m) => (m.v = 0.3) },
      { at: 12.5, act: (m) => (m.v = 0) },
      { at: 15, act: (m, t) => m.toTwo(t) },
    ]);
    console.log(
      'Fase 6 ida y vuelta:',
      r.stages.map((s) => `${s.stage}@${s.t.toFixed(2)}`).join(' → '),
      '| par pico',
      r.peak.toFixed(2),
      r.peakJ,
      '| contacto de cuerpo',
      r.bodyContact || 'ninguno',
    );
  }, 300_000);

  it('de dos a cuatro ruedas: pliega, apoya los brazos y llega a cuatro ruedas sin tocar el suelo con el cuerpo', () => {
    expect(r.stages.map((s) => s.stage).slice(0, 4)).toEqual(['dos', 'plegar', 'apoyar', 'cuatro']);
    const t4 = at(r.stages, 'cuatro');
    expect(t4 - 3).toBeLessThan(8.5);
    // Ya en cuatro ruedas, parado (antes de conducir): torso a −75° ± 4°, el peso repartido en los dos ejes.
    const still = r.four.filter((f) => f.t > t4 + 0.5 && f.t < 10.5);
    const pitch = still.map((f) => f.pitch);
    expect(Math.min(...pitch)).toBeGreaterThan(deg(-79));
    expect(Math.max(...pitch)).toBeLessThan(deg(-71));
    const arm = still.reduce((a, f) => a + f.arm, 0) / still.length,
      leg = still.reduce((a, f) => a + f.leg, 0) / still.length;
    console.log('cuatro ruedas, parado: brazos', arm.toFixed(0), 'N, piernas', leg.toFixed(0), 'N');
    expect(arm).toBeGreaterThan(55);
    expect(leg).toBeGreaterThan(40);
  });

  it('apoyarse: el cabeceo no sale de −90°…−70° y ninguna pareja de ruedas se descarga (< 10 N) más de 0,3 s seguidos', () => {
    const t0 = at(r.stages, 'apoyar'),
      t1 = at(r.stages, 'cuatro');
    const lean = r.four.filter((f) => f.t >= t0 && f.t < t1);
    const pitch = lean.map((f) => f.pitch);
    // Vaivén medido de la carga entre brazos y piernas: se documenta, con su peor caso.
    let run = 0,
      worst = 0;
    for (const f of lean) {
      run = Math.min(f.arm, f.leg) < 10 ? run + 0.05 : 0;
      worst = Math.max(worst, run);
    }
    console.log('apoyar: cabeceo', (Math.min(...pitch) * 57.3).toFixed(1), '…', (Math.max(...pitch) * 57.3).toFixed(1), '°; carga mínima brazos', Math.min(...lean.map((f) => f.arm)).toFixed(0), 'N, piernas', Math.min(...lean.map((f) => f.leg)).toFixed(0), 'N; peor tramo con una pareja < 10 N:', worst.toFixed(2), 's');
    expect(Math.min(...pitch)).toBeGreaterThan(deg(-90));
    expect(Math.max(...pitch)).toBeLessThan(deg(-70));
    expect(worst).toBeLessThanOrEqual(0.3 + 1e-9);
  });

  it('en cuatro ruedas conduce y frena (Fase 3) tras transformarse', () => {
    const before = r.four.filter((f) => f.t > 10 && f.t < 10.5);
    const after = r.four.filter((f) => f.t > 14 && f.t < 15);
    const moved = after[0].x - before[0].x;
    console.log('cuatro ruedas: avanza', moved.toFixed(2), 'm en 2 s a 0,3 m/s');
    expect(moved).toBeGreaterThan(0.35);
    expect(moved).toBeLessThan(0.75);
    // Parado antes de volver a dos ruedas.
    expect(Math.abs(after[after.length - 1].x - after[0].x)).toBeLessThan(0.01);
  });

  it('de cuatro a dos ruedas: recoge, se levanta y queda en equilibrio', () => {
    expect(r.stages.map((s) => s.stage).slice(3)).toEqual(['cuatro', 'recoger', 'levantar', 'dos']);
    const tDos = r.stages[r.stages.length - 1].t;
    expect(tDos - 15).toBeLessThan(6.5);
    // Al final, recto sobre dos ruedas.
    expect(Math.abs(pitchOf(r.s.truth.base.q))).toBeLessThan(deg(5));
    expect(r.m.two?.info?.fallen).toBe(false);
  });

  it('en todo el recorrido: nada más que las ruedas toca el suelo y ningún motor pasa de su par pico', () => {
    expect(r.bodyContact).toBe('');
    expect(r.peak).toBeLessThanOrEqual(1);
  });

  it('se niega a transformarse si no está parado y equilibrado', () => {
    const q = ride(3, [
      { at: 0.2, act: (m, t) => m.toFour(t) }, // calibrando la IMU
      { at: 1.5, act: (m) => (m.v = 0.6) },
      { at: 2.8, act: (m, t) => m.toFour(t) }, // en marcha
    ]);
    expect(q.stages.map((s) => s.stage)).toEqual(['dos']);
    expect(q.m.info.note).toMatch(/Para/);
  }, 60_000);
});

/** Proteo ya en cuatro ruedas sobre un terreno, con la suspensión encendida o apagada; mide a los 6 s. */
function stand(terrain: TerrainPiece[], opts: { roll?: number; ground?: number; suspension: boolean }) {
  const A = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), opts.roll ?? 0).multiply(quat(FOUR_SUSP.attitude));
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: { x: A.x, y: A.y, z: A.z, w: A.w }, terrain, ground: opts.ground ?? 0, holdUntil: 0.6 });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  m.susp.enabled = opts.suspension;
  let peak = 0;
  for (let i = 0; i < 6 * 480; i++) {
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (i % 24 === 0) for (const rt of sim.joints) peak = Math.max(peak, Math.abs(rt.act.tau) / ACTUATORS[rt.spec.actuator].peak);
  }
  const s = sim.state();
  return {
    roll: rollOf(s.truth.base.q),
    pitch: pitchOf(s.truth.base.q),
    loads: CORNERS.map((c) => s.loads[c] ?? 0),
    body: s.contacts.some((c) => c.role !== 'rueda'),
    ext: m.susp.info!.ext,
    peak,
  };
}

describe('suspensión activa en cuatro ruedas', () => {
  it('en pendiente lateral de 8°, nivela el cuerpo (pasiva: 8° de alabeo)', () => {
    const SL = deg(8);
    const t: TerrainPiece[] = [{ name: 'pendiente', pos: { x: 0, y: -0.05, z: 0 }, half: { x: 5, y: 0.05, z: 5 }, rotX: SL, surface: 'hormigon' }];
    const off = stand(t, { roll: SL, ground: 0.03, suspension: false });
    const on = stand(t, { roll: SL, ground: 0.03, suspension: true });
    console.log('pendiente 8°: alabeo pasiva', (off.roll * 57.3).toFixed(1), '°, activa', (on.roll * 57.3).toFixed(1), '°; recorridos', on.ext.map((e) => (e * 100).toFixed(1)).join('/'), 'cm; cargas', on.loads.map((l) => l.toFixed(0)).join('/'), 'N');
    expect(Math.abs(off.roll)).toBeGreaterThan(deg(7));
    expect(Math.abs(on.roll)).toBeLessThan(deg(1.5));
    expect(on.body || off.body).toBe(false);
    expect(Math.min(...on.loads)).toBeGreaterThan(10);
    expect(on.peak).toBeLessThanOrEqual(1);
  });

  it('con una rueda sobre un bloque de 3 cm, reparte la carga entre las cuatro (pasiva: una rueda en el aire)', () => {
    // La rueda del brazo izquierdo, sobre el bloque.
    const p = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude }).state().links.get('rueda-mano-izq')!.p;
    const t: TerrainPiece[] = [slab('Hormigón', -5, 5, -5, 5, 'hormigon'), { name: 'Bloque', pos: { x: p.x, y: 0.015, z: p.z }, half: { x: 0.1, y: 0.015, z: 0.05 }, surface: 'hormigon' }];
    const off = stand(t, { ground: 0.035, suspension: false });
    const on = stand(t, { ground: 0.035, suspension: true });
    const spread = (l: number[]) => Math.min(...l) / Math.max(...l);
    console.log('bloque 3 cm: cargas pasiva', off.loads.map((l) => l.toFixed(0)).join('/'), 'N, activa', on.loads.map((l) => l.toFixed(0)).join('/'), 'N; alabeo pasiva', (off.roll * 57.3).toFixed(1), '°, activa', (on.roll * 57.3).toFixed(1), '°');
    expect(Math.min(...off.loads)).toBeLessThan(10);
    expect(spread(on.loads)).toBeGreaterThan(0.45);
    expect(Math.abs(on.roll)).toBeLessThan(Math.abs(off.roll) / 2);
    expect(on.body).toBe(false);
  });

  it('en suelo llano no mueve nada: recorridos < 5 mm y cuerpo a −75°', () => {
    const on = stand([slab('Hormigón', -5, 5, -5, 5, 'hormigon')], { suspension: true });
    expect(Math.max(...on.ext.map(Math.abs))).toBeLessThan(0.005);
    expect(Math.abs(on.pitch - deg(-75))).toBeLessThan(deg(2));
    expect(Math.abs(on.roll)).toBeLessThan(deg(1));
  });
});

describe('reglas', () => {
  it('los controladores de la Fase 6 solo leen sensores (no tocan la verdad del simulador)', () => {
    for (const f of ['transform.ts', 'suspension.ts', 'wheels.ts']) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/\.truth\b|\.state\(\)|\.contacts\b/);
    }
    const sens = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude }).sensors() as unknown as Record<string, unknown>;
    expect(Object.keys(sens).sort()).toEqual(['imu', 'joints', 'loads', 't']);
  });

  it('es determinista', () => {
    const a = ride(9, [{ at: 3, act: (m, t) => m.toFour(t) }]);
    const b = ride(9, [{ at: 3, act: (m, t) => m.toFour(t) }]);
    expect(JSON.stringify(a.s.truth.base)).toBe(JSON.stringify(b.s.truth.base));
  }, 120_000);
});
