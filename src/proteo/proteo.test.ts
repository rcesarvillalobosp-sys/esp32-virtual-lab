/**
 * Fase 2 de Proteo: modelo articulado, actuadores y física básica.
 * Criterios en docs/robotica/proteo/fase1-diseno.md (apartado 10).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ACTUATORS, ENCODER_RES, JOINT, JOINTS, TOTAL_MASS } from './model';
import { clampTorque, torqueLimit } from './actuators';
import { DT, GRAVITY, initPhysics, ProteoSim } from './sim';
import { BATTERY } from './power';
import { CROUCH, fourWheels } from './poses';

beforeAll(async () => {
  await initPhysics();
});

const deg = (d: number) => (d * Math.PI) / 180;
const tiltOf = (q: { x: number; y: number; z: number; w: number }) => {
  // Ángulo entre el «arriba» del torso y la vertical.
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
  return Math.acos(Math.min(1, up.y));
};

describe('modelo mecánico', () => {
  it('tiene 18 juntas y 4 ruedas, con los grados de libertad del diseño (sin cabeza)', () => {
    expect(JOINTS.length).toBe(22);
    expect(JOINTS.filter((j) => j.wheel).length).toBe(4);
    const dof = (limb: string) => JOINTS.filter((j) => j.limb === limb && !j.wheel).length;
    expect([dof('pierna-izq'), dof('pierna-der'), dof('brazo-izq'), dof('brazo-der')]).toEqual([5, 5, 4, 4]);
    expect(JOINTS.some((j) => j.id.startsWith('cuello'))).toBe(false);
    // Continuas: los dos hombros (con anillo rozante) y las ruedas (motor de buje, sin anillo).
    expect(JOINTS.filter((j) => !j.limits).map((j) => j.id).sort()).toEqual(
      ['hombro-cabeceo-der', 'hombro-cabeceo-izq', 'rueda-mano-der', 'rueda-mano-izq', 'rueda-pie-der', 'rueda-pie-izq'].sort(),
    );
    expect(JOINTS.filter((j) => j.slipRing).map((j) => j.id).sort()).toEqual(['hombro-cabeceo-der', 'hombro-cabeceo-izq']);
    expect(TOTAL_MASS).toBeCloseTo(17.61, 2);
  });

  it('los recorridos de los dos lados son simétricos (espejo)', () => {
    for (const j of JOINTS.filter((x) => x.id.endsWith('-der') && x.limits)) {
      const l = JOINT.get(j.id.replace(/-der$/, '-izq'))!;
      if (j.axis === 'x') expect([-l.limits![1], -l.limits![0]]).toEqual([...j.limits!]);
      else expect(l.limits).toEqual(j.limits);
    }
  });
});

describe('actuadores', () => {
  it('curva par–velocidad: todo el par parado, nada en vacío, todo al frenar', () => {
    const G = ACTUATORS.G;
    expect(torqueLimit(G, 0, 1)).toBe(G.peak);
    expect(torqueLimit(G, G.speed / 2, 1)).toBeCloseTo(G.peak / 2);
    expect(torqueLimit(G, G.speed, 1)).toBe(0);
    expect(torqueLimit(G, G.speed / 2, -1)).toBe(G.peak);
    expect(clampTorque(G, 0, 500)).toBe(G.peak);
  });
});

describe('física en el banco (torso colgado)', () => {
  it('el centro de masa del modelo coincide con el de Rapier', () => {
    const sim = new ProteoSim({ rig: 1 });
    const pose = { 'cadera-cabeceo-der': 0.6, 'rodilla-der': -1.1, 'hombro-cabeceo-izq': -1.4, 'codo-izq': 1.2 };
    sim.holdPose(pose);
    for (const t of [0, 2]) {
      sim.run(t);
      const s = sim.state();
      expect(s.truth.mass).toBeCloseTo(TOTAL_MASS, 3);
      const e = Math.hypot(s.comModel.x - s.truth.com.x, s.comModel.y - s.truth.com.y, s.comModel.z - s.truth.com.z);
      expect(e).toBeLessThan(0.001);
    }
    sim.dispose();
  });

  it('sigue las posturas pedidas sin pasar nunca del par del motor', () => {
    const sim = new ProteoSim({ rig: 1 });
    const pose = {
      'cadera-cabeceo-der': 0.5,
      'rodilla-der': -1.0,
      'cadera-alabeo-der': -0.3,
      'cadera-guinada-izq': 0.4,
      'zapata-der': 1.5,
      'hombro-cabeceo-izq': -1.2,
      'hombro-alabeo-izq': 0.8,
      'humeral-der': 0.8,
      'codo-izq': 1.0,
    };
    sim.holdPose(pose);
    let over = 0;
    for (let i = 0; i < Math.round(2 / DT); i++) {
      sim.step();
      for (const rt of sim.joints) if (Math.abs(rt.act.tau) > ACTUATORS[rt.spec.actuator].peak + 1e-9) over++;
    }
    expect(over).toBe(0);
    for (const [id, q] of Object.entries(pose)) expect(Math.abs(sim.trueAngle(id) - q), id).toBeLessThan(deg(2.5));
    sim.dispose();
  });

  it('no sale de los recorridos aunque se le pida o se le empuje', () => {
    const sim = new ProteoSim({ rig: 1 });
    sim.holdPose({ 'rodilla-der': 1.0, 'codo-der': -1.0, 'zapata-izq': 99 });
    // Además, par de empuje contra los topes.
    sim.command('rodilla-izq', { kp: 0, kd: 0, tau: 30 });
    sim.run(2);
    const lim = (id: string) => JOINT.get(id)!.limits!;
    expect(sim.trueAngle('rodilla-der')).toBeLessThan(lim('rodilla-der')[1] + deg(0.5));
    expect(sim.trueAngle('rodilla-izq')).toBeLessThan(lim('rodilla-izq')[1] + deg(1));
    expect(sim.trueAngle('codo-der')).toBeGreaterThan(lim('codo-der')[0] - deg(0.5));
    expect(sim.trueAngle('zapata-izq')).toBeLessThan(lim('zapata-izq')[1] + deg(1));
    sim.dispose();
  });

  it('el hombro gira sin límite y el encoder cuenta las vueltas', () => {
    const sim = new ProteoSim({ rig: 1 });
    sim.holdPose({});
    sim.command('hombro-cabeceo-der', { kp: 0, dq: 6, kd: 2 });
    sim.run(3);
    const q = sim.trueAngle('hombro-cabeceo-der');
    expect(q).toBeGreaterThan(2 * 2 * Math.PI);
    const enc = sim.state().joints.find((j) => j.id === 'hombro-cabeceo-der')!.q;
    expect(Math.abs(enc - q)).toBeLessThanOrEqual(ENCODER_RES / 2 + 1e-12);
    sim.dispose();
  });

  it('una rueda en el aire no pasa de su velocidad en vacío (proporcional a la tensión de la batería)', () => {
    const sim = new ProteoSim({ rig: 1 });
    sim.holdPose({});
    sim.command('rueda-pie-der', { kp: 0, kd: 0, tau: 10 });
    sim.run(3);
    const st = sim.state();
    const w = st.joints.find((j) => j.id === 'rueda-pie-der')!;
    const noLoad = (ACTUATORS.R.speed * st.battery.voltage) / BATTERY.nominal;
    expect(w.dq).toBeLessThanOrEqual(noLoad + 0.5);
    expect(w.dq).toBeGreaterThan(0.8 * noLoad);
    // Cerca del vacío el motor apenas da par.
    expect(Math.abs(w.tau)).toBeLessThan(ACTUATORS.R.peak * 0.2);
    sim.dispose();
  });
});

describe('física en el suelo', () => {
  const weight = TOTAL_MASS * GRAVITY;

  it('de pie: apoya en las dos zapatas y las fuerzas suman el peso', () => {
    const sim = new ProteoSim({});
    sim.holdPose({});
    sim.run(3);
    const s = sim.state();
    expect(s.contacts.map((c) => c.role)).toEqual(['zapata', 'zapata']);
    expect(s.contacts.reduce((a, c) => a + c.force, 0)).toBeGreaterThan(0.9 * weight);
    expect(s.contacts.reduce((a, c) => a + c.force, 0)).toBeLessThan(1.1 * weight);
    expect(tiltOf(s.truth.base.q)).toBeLessThan(deg(1));
    sim.dispose();
  });

  it('agachado: aguanta sin caer y con la rodilla dentro de su par continuo', () => {
    const sim = new ProteoSim({ q: CROUCH });
    sim.holdPose(CROUCH);
    sim.run(3);
    const s = sim.state();
    expect(s.contacts.every((c) => c.role === 'zapata')).toBe(true);
    expect(tiltOf(s.truth.base.q)).toBeLessThan(deg(8));
    for (const id of ['rodilla-izq', 'rodilla-der']) expect(Math.abs(s.joints.find((j) => j.id === id)!.tau)).toBeLessThan(ACTUATORS.G.continuous);
    sim.dispose();
  });

  it('cuatro ruedas: apoya en las cuatro, estable y sin forzar los motores', () => {
    const f = fourWheels();
    const sim = new ProteoSim({ q: f.q, attitude: f.attitude });
    sim.holdPose(f.q);
    sim.run(0.5);
    const start = sim.state().truth.base;
    sim.run(2.5);
    const s = sim.state();
    expect(s.contacts.map((c) => c.role).sort()).toEqual(['rueda', 'rueda', 'rueda', 'rueda']);
    const total = s.contacts.reduce((a, c) => a + c.force, 0);
    expect(total).toBeGreaterThan(0.9 * weight);
    expect(total).toBeLessThan(1.1 * weight);
    // No se mueve: ni gira ni se desplaza.
    const dq = new THREE.Quaternion(start.q.x, start.q.y, start.q.z, start.q.w).angleTo(new THREE.Quaternion(s.truth.base.q.x, s.truth.base.q.y, s.truth.base.q.z, s.truth.base.q.w));
    expect(dq).toBeLessThan(deg(1));
    expect(Math.hypot(s.truth.base.p.x - start.p.x, s.truth.base.p.z - start.p.z)).toBeLessThan(0.01);
    for (const j of s.joints) expect(Math.abs(j.tau), j.id).toBeLessThan(ACTUATORS[JOINT.get(j.id)!.actuator].continuous);
    sim.dispose();
  });

  it('es determinista: dos ejecuciones iguales dan exactamente lo mismo', () => {
    const run = () => {
      const sim = new ProteoSim({ q: CROUCH });
      sim.holdPose(CROUCH);
      sim.run(1);
      sim.holdPose({});
      sim.run(1);
      const b = sim.state().truth.base;
      sim.dispose();
      return JSON.stringify(b);
    };
    expect(run()).toBe(run());
  });
});
