import { describe, expect, it } from 'vitest';
import { addInstance, addWire } from '../core/circuit';
import { buildNetlist } from '../core/netlist';
import { emptyDoc } from '../core/persistence';
import type { CircuitDoc, Params } from '../core/types';
import { fetCurrent } from '../sim/mna';
import { simulate } from '../sim/simulate';
import { registerInstalledParts } from './definitions';
import { MOTOR } from './dc-motor/definition';
import { ELECTRICAL_MODELS } from './electrical';

registerInstalledParts();

/** Banco mínimo: piezas sueltas unidas con cables directamente entre sus terminales. */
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

describe('motor DC', () => {
  it('régimen en vacío a 6 V: i = V/(Ra + k²/b), ω = k·i/b', () => {
    const r = bench(
      [
        ['ps', 'bench-psu', psu(6)],
        ['m', 'dc-motor', { load: 'free' }],
      ],
      [
        ['ps/pos', 'm/p'],
        ['ps/neg', 'm/n'],
      ],
    );
    const v = r.instances.get('m')!.values;
    const i = 6 / (MOTOR.ra + (MOTOR.k * MOTOR.k) / MOTOR.b);
    expect(Number(v.i)).toBeCloseTo(i, 3); // ≈ 0,150 A
    expect(Number(v.rpm)).toBeCloseTo((((MOTOR.k * i) / MOTOR.b) * 60) / (2 * Math.PI), -1); // ≈ 11 000 rpm
  });

  it('con el eje bloqueado solo queda la resistencia del inducido y avisa', () => {
    const r = bench(
      [
        ['ps', 'bench-psu', psu(6)],
        ['m', 'dc-motor', { load: 'stall' }],
      ],
      [
        ['ps/pos', 'm/p'],
        ['ps/neg', 'm/n'],
      ],
    );
    expect(Number(r.instances.get('m')!.values.i)).toBeCloseTo(6 / (MOTOR.ra + 0.01), 3); // + 10 mΩ de la fuente
    expect(r.issues.some((i) => i.code === 'motor-stall')).toBe(true);
  });

  it('gira al revés con la polaridad invertida', () => {
    const r = bench(
      [
        ['ps', 'bench-psu', psu(6)],
        ['m', 'dc-motor', { load: 'free' }],
      ],
      [
        ['ps/pos', 'm/n'],
        ['ps/neg', 'm/p'],
      ],
    );
    expect(Number(r.instances.get('m')!.values.rpm)).toBeLessThan(-10_000);
  });
});

describe('MOSFET IRLZ44N', () => {
  it('modelo cuadrático: corte, triodo y saturación con derivadas coherentes', () => {
    expect(fetCurrent(1, 5, 14.2, 1.8, 0).id).toBe(0);
    // Rds(on) con Vgs = 5 V y Vds pequeño ≈ 1/(kp·Vov) = 22 mΩ
    const on = fetCurrent(5, 0.01, 14.2, 1.8, 0);
    expect(0.01 / on.id).toBeCloseTo(0.022, 3);
    const h = 1e-6;
    for (const [vgs, vds] of [
      [3.3, 0.5],
      [3.3, 3],
      [2.5, -0.4],
    ]) {
      const f = fetCurrent(vgs, vds, 14.2, 1.8, 0.002);
      const dg = (fetCurrent(vgs + h, vds, 14.2, 1.8, 0.002).id - f.id) / h;
      const dd = (fetCurrent(vgs, vds + h, 14.2, 1.8, 0.002).id - f.id) / h;
      expect(f.gm).toBeCloseTo(dg, 2);
      expect(f.gds).toBeCloseTo(dd, 2);
    }
  });

  it('como interruptor de un motor: conduce con 3,3 V en la puerta y corta con 0 V', () => {
    const circuit = (vg: number) =>
      bench(
        [
          ['ps', 'bench-psu', psu(6)],
          ['pg', 'bench-psu', psu(vg)],
          ['m', 'dc-motor', { load: 'free' }],
          ['q', 'mosfet-irlz44n', {}],
        ],
        [
          ['ps/pos', 'm/p'],
          ['m/n', 'q/D'],
          ['q/S', 'ps/neg'],
          ['pg/pos', 'q/G'],
          ['pg/neg', 'ps/neg'],
        ],
      );
    const on = circuit(3.3);
    const q = on.instances.get('q')!.values;
    expect(Number(q.id)).toBeCloseTo(0.15, 2);
    expect(Number(q.rds)).toBeGreaterThan(0.03);
    expect(Number(q.rds)).toBeLessThan(0.06);
    expect(Number(on.instances.get('m')!.values.rpm)).toBeGreaterThan(10_000);
    const off = circuit(0);
    expect(Math.abs(Number(off.instances.get('m')!.values.i))).toBeLessThan(1e-6);
  });
});

describe('transistor NPN y diodo', () => {
  it('saturado como interruptor: Vce(sat) < 0,3 V e Ic fijada por la carga', () => {
    // 5 V → 100 Ω → C;  3,3 V → 1 kΩ → B;  E a GND.  Ib ≈ 2,6 mA ≫ Ic/β
    const r = bench(
      [
        ['ps', 'bench-psu', psu(5)],
        ['pb', 'bench-psu', psu(3.3)],
        ['rc', 'resistor', { resistance: 100, tolerance: '5', leadSpacing: 4 }],
        ['rb', 'resistor', { resistance: 1000, tolerance: '5', leadSpacing: 4 }],
        ['q', 'npn-2n2222', {}],
      ],
      [
        ['ps/pos', 'rc/p1'],
        ['rc/p2', 'q/C'],
        ['pb/pos', 'rb/p1'],
        ['rb/p2', 'q/B'],
        ['q/E', 'ps/neg'],
        ['pb/neg', 'ps/neg'],
      ],
    );
    const q = r.instances.get('q')!.values;
    expect(q.region).toBe('saturación');
    expect(Number(q.vce)).toBeLessThan(0.3);
    expect(Number(q.ic)).toBeGreaterThan(0.046);
    expect(Number(q.ib)).toBeCloseTo((3.3 - Number(q.vbe)) / 1010, 4);
  });

  it('en zona activa Ic ≈ β·Ib', () => {
    // Base con 100 kΩ: Ib ≈ 26 µA → Ic ≈ 3,9 mA, sin saturar con 100 Ω de carga
    const r = bench(
      [
        ['ps', 'bench-psu', psu(5)],
        ['pb', 'bench-psu', psu(3.3)],
        ['rc', 'resistor', { resistance: 100, tolerance: '5', leadSpacing: 4 }],
        ['rb', 'resistor', { resistance: 100_000, tolerance: '5', leadSpacing: 4 }],
        ['q', 'npn-2n2222', {}],
      ],
      [
        ['ps/pos', 'rc/p1'],
        ['rc/p2', 'q/C'],
        ['pb/pos', 'rb/p1'],
        ['rb/p2', 'q/B'],
        ['q/E', 'ps/neg'],
        ['pb/neg', 'ps/neg'],
      ],
    );
    const q = r.instances.get('q')!.values;
    expect(q.region).toBe('activa');
    expect(Number(q.beta)).toBeCloseTo(150, -1);
  });

  it('el 1N4007 conduce ≈ 0,93 V con 1 A', () => {
    // 2 V → 1 Ω → diodo: I ≈ (2 − 0,93)/1 ≈ 1 A
    const r = bench(
      [
        ['ps', 'bench-psu', psu(1.95)],
        ['r', 'resistor', { resistance: 1, tolerance: '5', leadSpacing: 4 }],
        ['d', 'diode-1n4007', {}],
      ],
      [
        ['ps/pos', 'r/p1'],
        ['r/p2', 'd/A'],
        ['d/K', 'ps/neg'],
      ],
    );
    const d = r.instances.get('d')!.values;
    expect(Number(d.v)).toBeGreaterThan(0.88);
    expect(Number(d.v)).toBeLessThan(0.97);
  });
});
