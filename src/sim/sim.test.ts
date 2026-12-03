import { describe, expect, it } from 'vitest';
import { addInstance, addWire, updateInstance } from '../core/circuit';
import { buildNetlist, netOfTerminal } from '../core/netlist';
import { emptyDoc } from '../core/persistence';
import { colX, railPinAt, rowZ } from '../parts/breadboard/definition';
import { registerInstalledParts } from '../parts/definitions';
import { ELECTRICAL_MODELS } from '../parts/electrical';
import { createStarterDoc } from '../parts/examples';
import type { CircuitDoc, Params, TerminalRef } from '../core/types';
import { diodeCurrent } from './mna';
import { simulate } from './simulate';

registerInstalledParts();

const run = (doc: CircuitDoc) => {
  const nl = buildNetlist(doc);
  return { nl, sim: simulate(doc, nl, ELECTRICAL_MODELS) };
};
const bb = (pin: string): TerminalRef => ({ instance: 'bb1', pin });
const volt = (doc: CircuitDoc, ref: TerminalRef) => {
  const { nl, sim } = run(doc);
  return sim.netVoltage.get(netOfTerminal(nl, ref)!.id)!;
};

/** Banco con protoboard y fuente de laboratorio cableada a las columnas `plus` y `minus` (fila a). */
function bench(v: number, iLim: number, plus: number, minus: number) {
  let doc = addInstance(emptyDoc(), 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;
  doc = addInstance(doc, 'bench-psu', { x: -220, z: -60 }, 0, { voltage: v, current: iLim, output: 'on' }, 'ps').doc;
  doc = addWire(doc, { instance: 'ps', pin: 'pos' }, bb(`a${plus}`), 'red').doc;
  doc = addWire(doc, { instance: 'ps', pin: 'neg' }, bb(`a${minus}`), 'black').doc;
  return doc;
}
const resistorAt = (doc: CircuitDoc, id: string, col: number, row: number, ohms: number, spacing = 4) =>
  addInstance(doc, 'resistor', { x: colX(col), z: rowZ(row) }, 0, { resistance: ohms, leadSpacing: spacing }, id).doc;

describe('modelo de diodo', () => {
  it('es continuo y monótono, sin desbordar', () => {
    let prev = -Infinity;
    for (let v = -2; v <= 6; v += 0.05) {
      const { i, g } = diodeCurrent(v, 1e-14, 1);
      expect(Number.isFinite(i)).toBe(true);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(i).toBeGreaterThanOrEqual(prev);
      prev = i;
    }
  });
});

describe('leyes de Ohm y Kirchhoff', () => {
  it('divisor de tensión de 1 kΩ + 1 kΩ con 10 V da 5 V', () => {
    let doc = bench(10, 1, 10, 18);
    doc = resistorAt(doc, 'r1', 10, 1, 1000);
    doc = resistorAt(doc, 'r2', 14, 2, 1000);
    const { sim } = run(doc);
    expect(sim.status).toBe('ok');
    expect(volt(doc, bb('e14'))).toBeCloseTo(5, 3);
    const r1 = sim.instances.get('r1')!.values;
    expect(Number(r1.i)).toBeCloseTo(0.005, 6);
    expect(Number(r1.p)).toBeCloseTo(0.025, 5);
  });

  it('resistencias en paralelo: 1 kΩ ∥ 1 kΩ consumen el doble', () => {
    let doc = bench(5, 1, 10, 14);
    doc = resistorAt(doc, 'r1', 10, 1, 1000);
    doc = resistorAt(doc, 'r2', 10, 2, 1000);
    const { sim } = run(doc);
    expect(Number(sim.instances.get('ps')!.values.i)).toBeCloseTo(0.01, 5);
  });

  it('LED rojo con 220 Ω a 5 V: ≈ 13 mA y Vf ≈ 2 V', () => {
    let doc = bench(5, 1, 10, 20);
    doc = resistorAt(doc, 'r1', 10, 1, 220, 5);
    doc = addInstance(doc, 'led-5mm', { x: colX(15), z: rowZ(2) }, 0, { color: 'red' }, 'd1').doc;
    doc = addWire(doc, bb('c16'), bb('c20'), 'black').doc;
    const { sim } = run(doc);
    const led = sim.instances.get('d1')!.values;
    expect(Number(led.i)).toBeGreaterThan(0.012);
    expect(Number(led.i)).toBeLessThan(0.0145);
    expect(Number(led.v)).toBeGreaterThan(1.85);
    expect(Number(led.v)).toBeLessThan(2.05);
    expect(led.state).toBe('encendido');
  });

  it('un LED sin resistencia a 5 V se quema y lo informa', () => {
    let doc = bench(5, 1, 15, 16);
    doc = addInstance(doc, 'led-5mm', { x: colX(15), z: rowZ(2) }, 0, { color: 'red' }, 'd1').doc;
    const { sim } = run(doc);
    expect(sim.issues.map((i) => i.code)).toContain('led-overcurrent');
  });
});

describe('fuente de laboratorio', () => {
  it('pasa a corriente constante si la carga pide más que el límite', () => {
    let doc = bench(5, 0.1, 10, 14);
    doc = resistorAt(doc, 'r1', 10, 1, 10);
    const { sim } = run(doc);
    const ps = sim.instances.get('ps')!.values;
    expect(ps.mode).toBe('CC');
    expect(Number(ps.i)).toBeCloseTo(0.1, 4);
    expect(Number(ps.v)).toBeCloseTo(1.0, 3);
    expect(sim.issues.map((i) => i.code)).toContain('psu-current-limit');
  });

  it('apagada no entrega tensión', () => {
    let doc = bench(5, 1, 10, 14);
    doc = resistorAt(doc, 'r1', 10, 1, 1000);
    doc = updateInstance(doc, 'ps', { params: { voltage: 5, current: 1, output: 'off' } });
    const { sim } = run(doc);
    expect(sim.status).toBe('no-sources');
    expect(Number(sim.instances.get('ps')!.values.v)).toBeCloseTo(0, 6);
  });
});

describe('multímetro', () => {
  const withMeter = (doc: CircuitDoc, params: Params, red: TerminalRef, black: TerminalRef, jack = 'VO') => {
    doc = addInstance(doc, 'multimeter', { x: 220, z: -60 }, 0, params, 'mm').doc;
    doc = addWire(doc, { instance: 'mm', pin: jack }, red, 'red').doc;
    return addWire(doc, { instance: 'mm', pin: 'COM' }, black, 'black').doc;
  };

  it('el voltímetro de 10 MΩ carga un divisor de alta impedancia', () => {
    let doc = bench(10, 1, 10, 18);
    doc = resistorAt(doc, 'r1', 10, 1, 1e6);
    doc = resistorAt(doc, 'r2', 14, 2, 1e6);
    doc = withMeter(doc, { mode: 'vdc' }, bb('d14'), bb('d18'));
    const { sim } = run(doc);
    const expected = (10 * (1e6 * 1e7) / (1e6 + 1e7)) / (1e6 + (1e6 * 1e7) / (1e6 + 1e7));
    const mm = sim.instances.get('mm')!.values;
    expect(Number(mm.value)).toBeCloseTo(expected, 4);
    expect(mm.display).toBe('4.762');
  });

  it('el óhmetro mide 4,7 kΩ con autorrango y OL al aire', () => {
    let doc = addInstance(emptyDoc(), 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;
    doc = resistorAt(doc, 'r1', 10, 1, 4700);
    const doc2 = withMeter(doc, { mode: 'ohm' }, bb('a10'), bb('a14'));
    const mm = run(doc2).sim.instances.get('mm')!.values;
    expect(Number(mm.value)).toBeCloseTo(4700, 0);
    expect(mm.unit).toBe('kΩ');
    const open = withMeter(doc, { mode: 'ohm' }, bb('a30'), bb('a40'));
    expect(run(open).sim.instances.get('mm')!.values.display).toBe('OL');
  });

  it('el amperímetro en serie mide la corriente del circuito', () => {
    let doc = bench(5, 1, 10, 20);
    doc = resistorAt(doc, 'r1', 14, 1, 1000);
    doc = withMeter(doc, { mode: 'ma' }, bb('c10'), bb('c14'), 'mA');
    doc = addWire(doc, bb('c18'), bb('c20'), 'black').doc;
    const mm = run(doc).sim.instances.get('mm')!.values;
    expect(Number(mm.value)).toBeCloseTo(5 / 1001.1, 5);
  });

  it('medir tensión con la punta en el jack mA funde el fusible', () => {
    let doc = bench(5, 3, 10, 14);
    doc = withMeter(doc, { mode: 'vdc' }, bb('c10'), bb('c14'), 'mA');
    const { sim } = run(doc);
    const ev = sim.instances.get('mm')!.events ?? [];
    expect(ev.map((e) => e.param)).toContain('fuseMA');
  });
});

describe('ESP32 DevKit V1', () => {
  it('alimentado por USB: VIN ≈ 4,7 V y 3V3 = 3,3 V, LED de encendido iluminado', () => {
    const doc = createStarterDoc();
    const { sim } = run(doc);
    const u1 = sim.instances.get('u1')!.values;
    expect(sim.status).toBe('ok');
    expect(Number(u1.v3)).toBeCloseTo(3.3, 2);
    expect(Number(u1.vin)).toBeGreaterThan(4.55);
    expect(Number(u1.vin)).toBeLessThan(4.8);
    expect(Number(u1.pwrLed)).toBeGreaterThan(0.3);
    expect(u1.regMode).toBe('reg');
  });

  it('GPIO2 en reset (pull-down) deja el LED apagado; en ALTO lo enciende', () => {
    const off = run(createStarterDoc()).sim.instances.get('d1')!.values;
    expect(Number(off.i)).toBeLessThan(1e-5);

    let doc = createStarterDoc();
    doc = updateInstance(doc, 'u1', { params: { ...doc.instances.u1.params, io2: 'high' } });
    const { sim } = run(doc);
    const led = sim.instances.get('d1')!.values;
    // (3,3 V − Vf) / (220 Ω + ~30 Ω de salida) ≈ 5 mA
    expect(Number(led.i)).toBeGreaterThan(0.004);
    expect(Number(led.i)).toBeLessThan(0.0065);
    expect(Number(sim.instances.get('u1')!.values.io2Led)).toBeGreaterThan(0.1);
  });

  it('sin USB y sin otra alimentación, todo está a 0 V', () => {
    let doc = createStarterDoc();
    doc = updateInstance(doc, 'u1', { params: { usb: 'off', io2: 'high' } });
    const { sim } = run(doc);
    expect(sim.status).toBe('no-sources');
    expect(Number(sim.instances.get('u1')!.values.v3)).toBeCloseTo(0, 3);
  });

  it('3V3 en corto con GND: el regulador entra en límite de corriente', () => {
    let doc = createStarterDoc();
    doc = addWire(doc, bb('a7'), bb(railPinAt('bn', 9)!), 'red').doc;
    const codes = run(doc).sim.issues.map((i) => i.code);
    expect(codes).toContain('reg-current-limit');
  });

  it('5 V en un GPIO hace conducir los diodos de protección', () => {
    let doc = createStarterDoc();
    // VIN (columna 7, fila i) a la tira de GPIO2 (columna 10, fila a).
    doc = addWire(doc, bb('j7'), bb('a28'), 'red').doc;
    const codes = run(doc).sim.issues.map((i) => i.code);
    expect(codes).toContain('gpio-clamp');
    expect(codes).toContain('gpio-overvoltage');
  });

  it('el ejemplo con multímetro mide la tensión directa del LED', () => {
    const { sim } = run(createStarterDoc(true));
    const mm = sim.instances.get('mm1')!.values;
    const led = sim.instances.get('d1')!.values;
    expect(Number(mm.value)).toBeCloseTo(Number(led.v), 3);
    expect(Number(mm.value)).toBeGreaterThan(1.7);
    expect(Number(mm.value)).toBeLessThan(1.95);
    expect(sim.issues.filter((i) => i.severity !== 'info')).toEqual([]);
  });

  it('el resultado es determinista', () => {
    const a = run(createStarterDoc()).sim;
    const b = run(createStarterDoc()).sim;
    expect([...a.netVoltage.entries()]).toEqual([...b.netVoltage.entries()]);
  });
});
