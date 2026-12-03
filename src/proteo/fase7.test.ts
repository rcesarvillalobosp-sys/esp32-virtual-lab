/**
 * Fase 7: modo articulado, a cuatro patas, con pasos (gateo estáticamente estable).
 *
 * Todo lo mide el banco de pruebas con la verdad del simulador; los controladores solo reciben
 * `sim.sensors()` (tiempo, encoders, IMU, células de carga).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { initPhysics, ProteoSim } from './sim';
import { ACTUATORS, DIM } from './model';
import { CORNERS, FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { Crawl, FOUR_OFFSETS, WALK_OFFSETS } from './crawl';
import { limbIK } from './limbik';
import { slab, type TerrainPiece } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

const deg = (d: number) => (d * Math.PI) / 180;
const quat = (q: { x: number; y: number; z: number; w: number }) => new THREE.Quaternion(q.x, q.y, q.z, q.w);
const pitchOf = (q: { x: number; y: number; z: number; w: number }) => Math.asin(new THREE.Vector3(1, 0, 0).applyQuaternion(quat(q)).y);
const rollOf = (q: { x: number; y: number; z: number; w: number }) => Math.asin(new THREE.Vector3(0, 0, 1).applyQuaternion(quat(q)).y);

/** Escalón de `h` m de alto cuyo borde está en x = `edge`, todo a lo ancho. */
const stepTerrain = (h: number, edge = 0.15): TerrainPiece[] => [
  slab('Hormigón', -5, 5, -5, 5, 'hormigon'),
  { name: 'Escalón', pos: { x: edge + 1, y: h / 2, z: 0 }, half: { x: 1, y: h / 2, z: 1 }, surface: 'hormigon' },
];

type Event = { at: number; act: (m: ProteoModes, t: number) => void };

/**
 * Proteo en cuatro ruedas (soporte 0,6 s) sobre un terreno; corre `secs` s con los eventos dados.
 * Mide, mientras anda: cabeceo, alabeo, margen real del centro de masa en el polígono de las ruedas
 * que tocan y tiempo con menos de tres ruedas apoyadas.
 */
function run(secs: number, events: Event[], terrain: TerrainPiece[] = [slab('Hormigón', -5, 5, -5, 5, 'hormigon')]) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, terrain });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  const ev = [...events].sort((a, b) => a.at - b.at);
  let peak = 0;
  let body = '';
  let pitchMin = Infinity,
    pitchMax = -Infinity,
    rollMax = 0,
    marginMin = Infinity,
    fewer = 0;
  const stages: string[] = [];
  const self = new Map<string, { depth: number; at: string; link: unknown }>();
  const steps = Math.round(secs * 480);
  for (let i = 0; i < steps; i++) {
    const t = i / 480;
    while (ev.length && ev[0].at <= t) ev.shift()!.act(m, t);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (stages[stages.length - 1]?.split('@')[0] !== m.stage) stages.push(`${m.stage}@${t.toFixed(1)}`);
    if (i % 24 === 0) {
      const s = sim.state();
      for (const rt of sim.joints) peak = Math.max(peak, Math.abs(rt.act.tau) / ACTUATORS[rt.spec.actuator].peak);
      for (const c of sim.selfContacts()) {
        const T = s.links.get('torso')!;
        const loc = new THREE.Vector3(c.at.x - T.p.x, c.at.y - T.p.y, c.at.z - T.p.z).applyQuaternion(new THREE.Quaternion(T.q.x, T.q.y, T.q.z, T.q.w).invert());
        if (c.depth > (self.get(c.pair)?.depth ?? -1)) self.set(c.pair, { depth: +(c.depth * 1000).toFixed(1), at: `${m.stage}@${t.toFixed(1)}`, link: [loc.x, loc.y, loc.z].map((v) => +v.toFixed(3)) });
      }
      const bc = s.contacts.find((c) => c.role !== 'rueda');
      if (bc && !body) body = `${bc.link}@${t.toFixed(1)}`;
      if (m.stage === 'andar') {
        const p = pitchOf(s.truth.base.q);
        pitchMin = Math.min(pitchMin, p);
        pitchMax = Math.max(pitchMax, p);
        rollMax = Math.max(rollMax, Math.abs(rollOf(s.truth.base.q)));
        const sup = s.contacts.filter((c) => c.role === 'rueda').map((c) => s.links.get(c.link)!.p);
        if (sup.length < 3) fewer += 0.05;
        else marginMin = Math.min(marginMin, Crawl.margin({ x: s.truth.com.x, z: s.truth.com.z }, sup.map((p) => ({ x: p.x, z: p.z }))));
      }
    }
  }
  return { sim, m, s: sim.state(), peak, body, pitchMin, pitchMax, rollMax, marginMin, fewer, stages, self };
}

describe('cinemática inversa de las extremidades', () => {
  it('pone cada rueda en su sitio de cuatro ruedas y de gateo (error < 3 mm)', () => {
    const att = quat(FOUR_SUSP.attitude);
    for (const offsets of [FOUR_OFFSETS, WALK_OFFSETS]) {
      CORNERS.forEach((c, i) => {
        // Desde una semilla desplazada: la de cuatro ruedas con todas las juntas 0,1 rad movidas.
        // Como en el control (60 Hz), cada llamada parte de la anterior.
        let q = Object.fromEntries(Object.entries(FOUR_SUSP.q).map(([k, v]) => [k, v + 0.1]));
        let err = Infinity;
        for (let k = 0; k < 10; k++) ({ q, err } = limbIK(c, offsets[i], att, q, 6));
        // No llega a 0: la junta que sobra mantiene el eje de la rueda horizontal y se lleva hasta ~2 mm.
        expect(err, c).toBeLessThan(0.003);
      });
    }
  });

  it('margen en un polígono: dentro positivo, fuera negativo', () => {
    const sq = [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: 1 }, { x: 0, z: 1 }];
    expect(Crawl.margin({ x: 0.5, z: 0.5 }, sq)).toBeCloseTo(0.5, 6);
    expect(Crawl.margin({ x: 0.9, z: 0.5 }, sq)).toBeCloseTo(0.1, 6);
    expect(Crawl.margin({ x: 1.2, z: 0.5 }, sq)).toBeCloseTo(-0.2, 6);
  });
});

describe('gateo en llano', () => {
  // Cuatro ruedas → andar (1 s) → avanza desde los 10 s → vuelve a ruedas a los 40 s → conduce 2 s.
  let r: ReturnType<typeof run>;
  let xBack = 0,
    xDrive = 0;
  beforeAll(() => {
    r = run(56, [
      { at: 0.2, act: (m, t) => m.toWalk(t) }, // calibrando: se niega
      { at: 1, act: (m, t) => m.toWalk(t) },
      { at: 10, act: (m) => (m.v = 0.3) },
      { at: 40, act: (m) => ((m.v = 0), m.toWheels()) },
      { at: 52, act: (m) => (m.v = m.stage === 'cuatro' ? 0.3 : 0) },
      { at: 54, act: (m) => (m.v = 0) },
    ]);
    console.log('gateo:', r.stages.join(' → '), '| cabeceo', (r.pitchMin * 57.3).toFixed(1), '…', (r.pitchMax * 57.3).toFixed(1), '° | alabeo máx', (r.rollMax * 57.3).toFixed(1), '° | margen mín', (r.marginMin * 100).toFixed(1), 'cm | par', (r.peak * 100).toFixed(0), '%', '| autocolisiones', JSON.stringify([...r.self]));
  }, 600_000);

  it('se niega a andar mientras calibra la IMU, y luego empieza', () => {
    expect(r.stages[0]).toBe('cuatro@0.0');
    expect(r.stages[1]).toMatch(/^andar@1\.0/);
  });

  it('avanza y vuelve a cuatro ruedas antes de 12 s después de pedirlo', () => {
    const back = r.stages.find((s) => s.startsWith('cuatro@') && parseFloat(s.split('@')[1]) > 40);
    expect(back).toBeDefined();
    expect(parseFloat(back!.split('@')[1])).toBeLessThan(52);
    // x medida al final (tras 2 s de conducción a 0,3 m/s): conduce de nuevo.
    xBack = r.s.truth.base.p.x;
    expect(xBack).toBeGreaterThan(0.25 + 0.4);
    xDrive = xBack;
  });

  it('el cuerpo va estable: cabeceo −75° ± 5°, alabeo < 4°', () => {
    expect(r.pitchMin).toBeGreaterThan(deg(-80));
    expect(r.pitchMax).toBeLessThan(deg(-70));
    expect(r.rollMax).toBeLessThan(deg(4));
  });

  it('el centro de masa nunca sale del polígono de apoyo real (margen ≥ 0,5 cm; siempre ≥ 3 ruedas)', () => {
    expect(r.fewer).toBe(0);
    // Con el cuerpo v2 (brazos y ruedas más pesados) el mínimo medido es 0,7 cm; con el v1 pasaba de 1 cm.
    expect(r.marginMin).toBeGreaterThan(0.005);
  });

  it('solo las ruedas tocan el suelo y ningún motor pasa de su par pico', () => {
    expect(r.body).toBe('');
    expect(r.peak).toBeLessThanOrEqual(1);
    expect(xDrive).toBeGreaterThan(0);
  });
});

describe('escalón de 4 cm', () => {
  it('sobre ruedas lo sube: con las ruedas de 17 cm (con las de 11 cm, no subía)', () => {
    const r = run(6, [{ at: 1, act: (m) => (m.v = 0.3) }], stepTerrain(0.04));
    const ys = CORNERS.map((c) => r.s.links.get(c)!.p.y);
    console.log('ruedas contra el escalón: alturas', ys.map((y) => y.toFixed(3)).join('/'), 'x', r.s.truth.base.p.x.toFixed(2));
    // Centro de la rueda: en el suelo vale R; arriba, R + 4 cm.
    for (const y of ys) expect(y).toBeGreaterThan(DIM.wheelRadius + 0.03);
    expect(r.body).toBe('');
  }, 300_000);

  it('a cuatro patas lo sube con las cuatro ruedas, sin tocar con nada más', () => {
    const r = run(82, [
      { at: 1, act: (m, t) => m.toWalk(t) },
      { at: 8, act: (m) => (m.v = 0.3) },
    ], stepTerrain(0.04));
    const ys = CORNERS.map((c) => r.s.links.get(c)!.p.y);
    console.log('escalón a cuatro patas: alturas', ys.map((y) => y.toFixed(3)).join('/'), '| margen mín', (r.marginMin * 100).toFixed(1), 'cm | par', (r.peak * 100).toFixed(0), '% |', r.m.info.note);
    for (const y of ys) expect(y).toBeGreaterThan(DIM.wheelRadius + 0.03);
    expect(r.body).toBe('');
    expect(r.peak).toBeLessThanOrEqual(1);
    expect(r.fewer).toBe(0);
    expect(r.marginMin).toBeGreaterThan(0.005); // v2: 0,8 cm medido (v1: > 1 cm)
    expect(r.pitchMin).toBeGreaterThan(deg(-80));
    expect(r.pitchMax).toBeLessThan(deg(-70));
  }, 600_000);
});

describe('reglas', () => {
  it('el gateo solo lee sensores (no toca la verdad del simulador)', () => {
    for (const f of ['crawl.ts', 'limbik.ts', 'transform.ts']) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/\.truth\b|\.state\(\)|\.contacts\b|\.links\b/);
    }
  });

  it('es determinista', () => {
    const ev: Event[] = [
      { at: 1, act: (m, t) => m.toWalk(t) },
      { at: 6, act: (m) => (m.v = 0.3) },
    ];
    const a = run(14, ev);
    const b = run(14, ev);
    expect(JSON.stringify(a.s.truth.base)).toBe(JSON.stringify(b.s.truth.base));
  }, 300_000);
});
