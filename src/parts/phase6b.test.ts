import { describe, expect, it } from 'vitest';
import { addInstance, addWire } from '../core/circuit';
import { buildNetlist } from '../core/netlist';
import { emptyDoc } from '../core/persistence';
import type { CircuitDoc, Params } from '../core/types';
import { simulate } from '../sim/simulate';
import { registerInstalledParts } from './definitions';
import { ELECTRICAL_MODELS } from './electrical';
import { createStepperDoc } from './examples';
import { getDefinition } from '../core/registry';
import { terminalKey } from '../core/types';
import { stepperInputs } from './stepper/runtime';
import { applyCoils, fieldAngle, HALF_STEPS_PER_REV, newStepper, shaftAngle } from './stepper/track';
import { trackSteppers } from './stepper/runtime';
import type { PinRuntime } from '../firmware/esp32Hal';

registerInstalledParts();

function bench(parts: [string, string, Params][], wires: [string, string][]) {
  let doc: CircuitDoc = emptyDoc('banco');
  parts.forEach(([id, type, params], k) => (doc = addInstance(doc, type, { x: k * 300, z: 0 }, 0, params, id).doc));
  wires.forEach(([a, b], k) => {
    const [ia, pa] = a.split('/');
    const [ib, pb] = b.split('/');
    doc = addWire(doc, { instance: ia, pin: pa }, { instance: ib, pin: pb }, 'red', `w${k}`).doc;
  });
  return simulate(doc, buildNetlist(doc), ELECTRICAL_MODELS);
}
const psu = (v: number, i = 3): Params => ({ voltage: v, current: i, output: 'on' });
const HALF_SEQ: [boolean, boolean, boolean, boolean][] = [
  [true, false, false, false],
  [true, true, false, false],
  [false, true, false, false],
  [false, true, true, false],
  [false, false, true, false],
  [false, false, true, true],
  [false, false, false, true],
  [true, false, false, true],
];

describe('motor paso a paso: seguimiento del rotor', () => {
  it('ángulos del campo: bobinas solas a 90° y parejas a 45°', () => {
    expect(fieldAngle([true, false, false, false])).toBeCloseTo(0, 6);
    expect(fieldAngle([true, true, false, false])).toBeCloseTo(45, 6);
    expect(fieldAngle([false, false, false, true])).toBeCloseTo(270, 6);
    expect(fieldAngle([true, false, true, false])).toBeNull();
  });

  it('una vuelta del eje = 4076 medios pasos; la secuencia inversa vuelve atrás', () => {
    const s = newStepper();
    let t = 0;
    const n = Math.round(HALF_STEPS_PER_REV);
    for (let k = 0; k <= n; k++) applyCoils(s, HALF_SEQ[k % 8], (t += 2000));
    expect(shaftAngle(s)).toBeCloseTo(360, 0);
    expect(s.missed).toBe(0);
    expect(s.rpm).toBeCloseTo(60e6 / (2000 * HALF_STEPS_PER_REV), 2); // ≈ 7,4 rpm
    for (let k = n; k >= 0; k--) applyCoils(s, HALF_SEQ[k % 8], (t += 2000));
    expect(shaftAngle(s)).toBeCloseTo(0, 0);
  });

  it('demasiado rápido pierde el sincronismo: casi no avanza y cuenta pasos perdidos', () => {
    const s = newStepper();
    let t = 0;
    for (let k = 0; k < 400; k++) applyCoils(s, HALF_SEQ[k % 8], (t += 300)); // 300 µs < 1,2 ms
    expect(s.missed).toBeGreaterThan(300);
    expect(Math.abs(s.halfSteps)).toBeLessThan(400 / 4); // muy por debajo de los 400 pedidos
  });
});

describe('motor paso a paso: eventos del firmware', () => {
  it('paso completo de dos fases escrito pin a pin: cada paso son 2 medios pasos, sin perder ninguno', () => {
    // IN1..IN4 = GPIO 19, 18, 5, 17. Secuencia AB → BC → CD → DA cada 4 ms, escribiendo un pin
    // y luego el otro con 5 µs de diferencia (como digitalWrite seguidos).
    const inputs = new Map<number, [string, number][]>([
      [19, [['m', 0]]],
      [18, [['m', 1]]],
      [5, [['m', 2]]],
      [17, [['m', 3]]],
    ]);
    const gp = [19, 18, 5, 17];
    const out = (level: 0 | 1): PinRuntime => ({ mode: 'output', level });
    const seq = [
      [1, 1, 0, 0],
      [0, 1, 1, 0],
      [0, 0, 1, 1],
      [1, 0, 0, 1],
    ];
    const events: [number, PinRuntime, number][] = [];
    let t = 1000;
    let prev = [0, 0, 0, 0];
    for (let n = 0; n < 4 * 32; n++) {
      const s = seq[n % 4];
      let dt = 0;
      for (let k = 0; k < 4; k++) if (s[k] !== prev[k]) events.push([gp[k], out(s[k] as 0 | 1), t + 5 * dt++]);
      prev = s;
      t += 4000;
    }
    const v = trackSteppers('u1', events, inputs, () => true).get('m')!;
    expect(v.missed).toBe(0);
    expect(v.halfSteps).toBe(2 * (4 * 32 - 1)); // el primer patrón solo alinea el rotor
  });
});

describe('ULN2003 con el 28BYJ-48', () => {
  it('una entrada a 3,3 V activa su bobina (≈ 80 mA) y su LED; las demás no', () => {
    const r = bench(
      [
        ['p5', 'bench-psu', psu(5)],
        ['pin', 'bench-psu', psu(3.3)],
        ['m', 'stepper-28byj48', {}],
      ],
      [
        ['p5/pos', 'm/vcc'],
        ['p5/neg', 'm/gnd'],
        ['pin/pos', 'm/in1'],
        ['pin/neg', 'm/gnd'],
      ],
    );
    const v = r.instances.get('m')!.values;
    expect(Number(v.coil1)).toBeGreaterThan(0.07);
    expect(Number(v.coil1)).toBeLessThan(0.095); // (5 V − Vce(sat) darlington) / 50 Ω
    expect(Number(v.coil2)).toBeLessThan(1e-4);
    expect(Number(v.led1)).toBeGreaterThan(0.5);
    expect(v.powered).toBe(true);
  });
});

describe('L298N', () => {
  const run = (in1: number, in2: number, ena: number, vs = 9) =>
    bench(
      [
        ['ps', 'bench-psu', psu(vs)],
        ['l1', 'bench-psu', psu(in1)],
        ['l2', 'bench-psu', psu(in2)],
        ['le', 'bench-psu', psu(ena)],
        ['h', 'l298n-module', {}],
        ['m', 'dc-motor', { load: 'fan' }],
      ],
      [
        ['ps/pos', 'h/vs'],
        ['ps/neg', 'h/gnd'],
        ['l1/pos', 'h/in1'],
        ['l2/pos', 'h/in2'],
        ['le/pos', 'h/ena'],
        ['l1/neg', 'h/gnd'],
        ['l2/neg', 'h/gnd'],
        ['le/neg', 'h/gnd'],
        ['h/out1', 'm/p'],
        ['h/out2', 'm/n'],
      ],
    );

  it('IN1/IN2 eligen el sentido; la caída del puente reduce la tensión en el motor', () => {
    const fwd = run(3.3, 0, 3.3);
    const rev = run(0, 3.3, 3.3);
    const vf = Number(fwd.instances.get('m')!.values.v);
    expect(vf).toBeGreaterThan(9 - 3);
    expect(vf).toBeLessThan(9 - 1.6); // caídas de saturación del L298
    expect(Number(fwd.instances.get('m')!.values.rpm)).toBeGreaterThan(1000);
    expect(Number(rev.instances.get('m')!.values.rpm)).toBeLessThan(-1000);
  });

  it('con ENA bajo las salidas quedan abiertas y con IN1 = IN2 el motor frena', () => {
    expect(Math.abs(Number(run(3.3, 0, 0).instances.get('m')!.values.i))).toBeLessThan(1e-3);
    expect(Math.abs(Number(run(3.3, 3.3, 3.3).instances.get('m')!.values.rpm))).toBeLessThan(1);
  });

  it('con VS < 7 V el regulador no da 5 V: la lógica no funciona y lo avisa', () => {
    const r = run(3.3, 0, 3.3, 6);
    expect(Math.abs(Number(r.instances.get('m')!.values.i))).toBeLessThan(1e-3);
    expect(r.issues.some((i) => i.code === 'l298-logic')).toBe(true);
  });
});

describe('optoacoplador y reguladores', () => {
  it('PC817: Ic ≈ CTR·If en activa y satura con una carga grande', () => {
    const run = (rc: number) =>
      bench(
        [
          ['pl', 'bench-psu', psu(3.3)],
          ['rl', 'resistor', { resistance: 220, tolerance: '5', leadSpacing: 4 }],
          ['ps', 'bench-psu', psu(5)],
          ['rc', 'resistor', { resistance: rc, tolerance: '5', leadSpacing: 4 }],
          ['u', 'optocoupler-pc817', {}],
        ],
        [
          ['pl/pos', 'rl/p1'],
          ['rl/p2', 'u/A'],
          ['u/K', 'pl/neg'],
          ['ps/pos', 'rc/p1'],
          ['rc/p2', 'u/C'],
          ['u/E', 'ps/neg'],
        ],
      ).instances.get('u')!.values;
    const active = run(100); // Ic ≈ 9 mA → 0,9 V en 100 Ω: activa
    expect(Number(active.iF)).toBeCloseTo((3.3 - 1.15) / 222, 2);
    expect(Number(active.ctr)).toBeCloseTo(1, 1);
    const sat = run(10_000); // como mucho 0,5 mA: saturado
    expect(Number(sat.vce)).toBeLessThan(0.4);
  });

  it('L7805: 5 V con 9 V en la entrada; potencia (9 − 5)·I; en caída con 6 V', () => {
    const run = (vin: number, load: number) =>
      bench(
        [
          ['ps', 'bench-psu', psu(vin)],
          ['u', 'linear-regulator', { model: 'L7805' }],
          ['rl', 'resistor', { resistance: load, tolerance: '5', leadSpacing: 4 }],
        ],
        [
          ['ps/pos', 'u/in'],
          ['ps/neg', 'u/gnd'],
          ['u/out', 'rl/p1'],
          ['rl/p2', 'ps/neg'],
        ],
      ).instances.get('u')!.values;
    const ok = run(9, 10);
    expect(Number(ok.vout)).toBeCloseTo(5, 1);
    expect(Number(ok.p)).toBeCloseTo((9 - 5) * 0.5, 1);
    const drop = run(6, 10);
    expect(drop.mode).toBe('dropout');
    expect(Number(drop.vout)).toBeCloseTo(4, 1);
  });
});

describe('proyecto paso a paso', () => {
  it('montaje: patas insertadas, driver alimentado desde VIN y entradas en GPIO19/18/5/17', () => {
    const doc = createStepperDoc();
    const nl = buildNetlist(doc);
    const inserted = new Set(nl.contacts.map((c) => terminalKey(c.male)));
    for (const id of doc.order) {
      const inst = doc.instances[id];
      const def = getDefinition(inst.type)!;
      if (def.isMountSurface) continue;
      for (const p of def.pins(inst.params)) if (p.mount === 'male') expect(inserted.has(`${id}/${p.id}`), `${id}/${p.id}`).toBe(true);
    }
    const r = simulate(doc, nl, ELECTRICAL_MODELS);
    expect(r.instances.get('m1')!.values.powered).toBe(true);
    const inputs = stepperInputs(doc, nl, 'u1');
    expect([...inputs.entries()].map(([g, l]) => [g, l[0][1]]).sort((a, b) => a[1] - b[1])).toEqual([
      [19, 0],
      [18, 1],
      [5, 2],
      [17, 3],
    ]);
  });
});
