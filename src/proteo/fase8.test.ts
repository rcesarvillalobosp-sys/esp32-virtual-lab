/**
 * Fase 8: saltos y aterrizajes, con la física. Mide el banco con la verdad del simulador; los
 * controladores solo reciben `sim.sensors()`.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { initPhysics, ProteoSim } from './sim';
import { ACTUATORS } from './model';
import { CORNERS, FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { H_MAX, H_MIN, JUMP_PARAMS, poseAt } from './jump';

beforeAll(async () => {
  await initPhysics();
});

const pitchOf = (q: { x: number; y: number; z: number; w: number }) => Math.asin(new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).y);
const deg = (r: number) => (r * 180) / Math.PI;

/**
 * Proteo en cuatro ruedas, soltado de su soporte a los 0,6 s a `drop` m del suelo; corre `secs` s
 * con las órdenes de `act`. Devuelve lo medido desde que lo sueltan.
 */
function run(secs: number, act: (m: ProteoModes, t: number) => void, opts: { drop?: number; catchFalls?: boolean } = {}) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, ground: opts.drop ?? 0 });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  m.catchFalls = opts.catchFalls ?? true;
  const r = { peak: 0, body: '', pitch: [Infinity, -Infinity], comY0: 0, comYMax: -Infinity, airAfter: 0, stages: [] as string[] };
  for (let i = 0; i < secs * 480; i++) {
    const t = i / 480;
    act(m, t);
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (r.stages.at(-1)?.split('@')[0] !== m.stage) r.stages.push(`${m.stage}@${t.toFixed(2)}`);
    const s = sim.state();
    for (const rt of sim.joints) r.peak = Math.max(r.peak, Math.abs(rt.act.tau) / ACTUATORS[rt.spec.actuator].peak);
    const bc = s.contacts.find((c) => c.role !== 'rueda');
    if (bc && !r.body) r.body = `${bc.link}@${t.toFixed(2)}`;
    if (t < 0.6) continue;
    if (i === 480) r.comY0 = s.truth.com.y;
    if (t > 1) r.comYMax = Math.max(r.comYMax, s.truth.com.y);
    const p = pitchOf(s.truth.base.q);
    r.pitch = [Math.min(r.pitch[0], p), Math.max(r.pitch[1], p)];
    if (t > 1.5 && m.stage === 'cuatro' && CORNERS.every((c) => (s.loads[c] ?? 0) < 5)) r.airAfter += 1 / 480;
  }
  return { ...r, m, s: sim.state() };
}

describe('postura del salto', () => {
  it('la tabla de posturas va de 10 cm agachado a 3 cm estirado, y a la altura 0 es la de cuatro ruedas', () => {
    expect(H_MIN).toBeLessThanOrEqual(-JUMP_PARAMS.crouch);
    expect(H_MAX).toBeGreaterThanOrEqual(0.03);
    const q = poseAt(0);
    for (const [id, v] of Object.entries(FOUR_SUSP.q)) expect(Math.abs((q[id] ?? 0) - v), id).toBeLessThan(0.01);
  });
});

describe('salto en el sitio', () => {
  let r: ReturnType<typeof run>;
  beforeAll(() => {
    r = run(5, (m, t) => {
      if (t >= 1.5 && t < 1.5 + 1 / 480) m.toJump(t);
    });
    console.log('salto:', r.stages.join(' → '), '| vuelo', r.m.jump.info.flight.toFixed(3), 's | sube', ((r.comYMax - r.comY0) * 100).toFixed(1), 'cm | cabeceo', deg(r.pitch[0]).toFixed(1), '…', deg(r.pitch[1]).toFixed(1), '° | par', (r.peak * 100).toFixed(0), '% |', r.body || 'sin contacto de cuerpo');
  }, 120_000);

  it('despega y vuela al menos 0,2 s (medido por las células de carga)', () => {
    expect(r.m.jump.info.jumps).toBe(1);
    expect(r.m.jump.info.flight).toBeGreaterThan(0.2);
  });

  it('el centro de masa sube al menos 6 cm sobre la postura de cuatro ruedas', () => {
    expect(r.comYMax - r.comY0).toBeGreaterThan(0.06);
  });

  it('el cuerpo no gira: cabeceo entre −82° y −70°', () => {
    expect(r.pitch[0]).toBeGreaterThan((-82 * Math.PI) / 180);
    expect(r.pitch[1]).toBeLessThan((-70 * Math.PI) / 180);
  });

  it('aterriza sobre las cuatro ruedas, sin tocar con nada más, y vuelve a cuatro ruedas', () => {
    expect(r.body).toBe('');
    expect(r.peak).toBeLessThanOrEqual(1);
    expect(r.stages.map((s) => s.split('@')[0])).toEqual(['cuatro', 'saltar', 'cuatro']);
    for (const c of CORNERS) expect(r.s.loads[c] ?? 0, c).toBeGreaterThan(15);
    expect(Math.abs(r.s.truth.base.p.x)).toBeLessThan(0.05);
  });

  it('no salta calibrando la IMU ni en marcha', () => {
    const c = run(1, (m, t) => {
      if (t >= 0.2 && t < 0.2 + 1 / 480) expect(m.toJump(t)).toBe(false);
    });
    expect(c.stages.map((s) => s.split('@')[0])).toEqual(['cuatro']);
    const d = run(3, (m, t) => {
      m.v = t > 1 ? 0.3 : 0;
      if (t >= 2.5 && t < 2.5 + 1 / 480) expect(m.toJump(t)).toBe(false);
    });
    expect(d.stages.map((s) => s.split('@')[0])).toEqual(['cuatro']);
  }, 60_000);
});

describe('caída desde 60 cm', () => {
  it('la detecta (acelerómetro y células de carga), aterriza blando y aguanta; sin control cabecea más y toca con una zapata', () => {
    const on = run(4, () => {}, { drop: 0.6 });
    const off = run(4, () => {}, { drop: 0.6, catchFalls: false });
    console.log('caída 60 cm: con aterrizaje', on.stages.join(' → '), 'cabeceo', deg(on.pitch[0]).toFixed(1), '…', deg(on.pitch[1]).toFixed(1), '° rebote', on.airAfter.toFixed(2), 's | sin', 'cabeceo', deg(off.pitch[0]).toFixed(1), '…', deg(off.pitch[1]).toFixed(1), '° rebote', off.airAfter.toFixed(2), 's');
    expect(on.stages[1]).toMatch(/^saltar@0\.6/);
    expect(on.stages.at(-1)).toMatch(/^cuatro/);
    expect(on.body).toBe('');
    // Con el cuerpo v2 (brazos y ruedas más pesados), sin el aterrizaje cabecea hasta casi 90° y una zapata
    // toca el suelo (con el v1 aguantaba sin tocar). El aterrizaje es ahora necesario.
    expect(off.body).toMatch(/^zapata/);
    expect(on.airAfter).toBe(0);
    // Con el aterrizaje el cuerpo cabecea menos que sin él.
    expect(on.pitch[1] - on.pitch[0]).toBeLessThan(off.pitch[1] - off.pitch[0]);
  }, 120_000);

  it('en el suelo, con el soporte de arranque, no confunde estar colgado con caer', () => {
    const r = run(2, () => {});
    expect(r.stages).toEqual(['cuatro@0.00']);
  }, 60_000);
});

describe('reglas', () => {
  it('el salto solo lee sensores', () => {
    for (const f of ['jump.ts', 'transform.ts']) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/\.truth\b|\.state\(\)|\.contacts\b|\.links\b/);
    }
  });

  it('es determinista', () => {
    const go = (m: ProteoModes, t: number) => {
      if (t >= 1.5 && t < 1.5 + 1 / 480) m.toJump(t);
    };
    const a = run(3.5, go);
    const b = run(3.5, go);
    expect(JSON.stringify(a.s.truth.base)).toBe(JSON.stringify(b.s.truth.base));
  }, 120_000);
});
