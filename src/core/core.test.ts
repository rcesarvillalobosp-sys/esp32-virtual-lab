import { beforeAll, describe, expect, it } from 'vitest';
import { registerInstalledParts } from '../parts/definitions';
import { createStarterDoc } from '../parts/examples';
import { addInstance, addWire, moveInstances, removeInstances, removeWire, rotateInstance } from './circuit';
import { runErc } from './erc';
import { PITCH, localToWorld, rotateLocal, worldToLocal } from './geometry';
import { buildNetlist, meaningfulNets, netOfTerminal } from './netlist';
import { deserializeDoc, emptyDoc, ProjectFileError, serializeDoc } from './persistence';
import { requireDefinition } from './registry';
import { colorBands, compactResistance, parseResistance } from './resistor';
import type { CircuitDoc, QuarterTurn, TerminalRef } from './types';
import { colX, railPinAt, rowZ } from '../parts/breadboard/definition';

registerInstalledParts();
beforeAll(() => registerInstalledParts());

const bb = (pin: string): TerminalRef => ({ instance: 'bb1', pin });
const same = (doc: CircuitDoc, a: TerminalRef, b: TerminalRef) => {
  const nl = buildNetlist(doc);
  const na = netOfTerminal(nl, a);
  return !!na && na === netOfTerminal(nl, b);
};
const withBoard = () => addInstance(emptyDoc(), 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;

describe('geometría', () => {
  it('giros de 90° conservan la rejilla y son reversibles', () => {
    const p = { x: 3 * PITCH, z: -2 * PITCH };
    for (const r of [0, 1, 2, 3] as QuarterTurn[]) {
      const w = localToWorld(p, { x: PITCH, z: 5 * PITCH }, r);
      expect(Math.abs(w.x / PITCH - Math.round(w.x / PITCH))).toBeLessThan(1e-9);
      const back = worldToLocal(w, { x: PITCH, z: 5 * PITCH }, r);
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.z).toBeCloseTo(p.z, 9);
    }
    expect(rotateLocal({ x: 1, z: 0 }, 1)).toEqual({ x: 0, z: -1 });
  });
});

describe('protoboard de 830 puntos', () => {
  it('tiene 830 huecos', () => {
    const def = requireDefinition('breadboard-830');
    expect(def.pins({}).length).toBe(830);
  });

  it('une a-e y f-j de cada columna, pero no a través del canal', () => {
    const doc = withBoard();
    expect(same(doc, bb('a12'), bb('e12'))).toBe(true);
    expect(same(doc, bb('f12'), bb('j12'))).toBe(true);
    expect(same(doc, bb('e12'), bb('f12'))).toBe(false);
    expect(same(doc, bb('a12'), bb('a13'))).toBe(false);
  });

  it('los rieles son continuos y + y − están separados', () => {
    const doc = withBoard();
    expect(same(doc, bb('tp1'), bb('tp50'))).toBe(true);
    expect(same(doc, bb('bn1'), bb('bn50'))).toBe(true);
    expect(same(doc, bb('bp1'), bb('bn1'))).toBe(false);
    expect(same(doc, bb('tp1'), bb('bp1'))).toBe(false);
    expect(railPinAt('bn', 8)).toBeUndefined();
  });
});

describe('netlist del montaje de ejemplo', () => {
  const doc = createStarterDoc();
  const nl = buildNetlist(doc);

  it('inserta el ESP32 en las filas b e i y lo monta sobre la protoboard', () => {
    const d2 = netOfTerminal(nl, { instance: 'u1', pin: 'R12' })!;
    expect(d2.name).toBe('GPIO2');
    expect(d2.terminals).toContainEqual(bb('b10'));
    const en = netOfTerminal(nl, { instance: 'u1', pin: 'L1' })!;
    expect(en.terminals).toContainEqual(bb('i21'));
    expect(nl.mounts.get('u1')?.baseY).toBe(8.5);
    expect(nl.mounts.get('r1')?.surface).toBe('bb1');
  });

  it('sigue el recorrido GPIO2 → R1 → LED → GND', () => {
    expect(same(doc, { instance: 'u1', pin: 'R12' }, { instance: 'r1', pin: 'p1' })).toBe(true);
    expect(same(doc, { instance: 'r1', pin: 'p2' }, { instance: 'd1', pin: 'A' })).toBe(true);
    expect(same(doc, { instance: 'd1', pin: 'K' }, { instance: 'u1', pin: 'R14' })).toBe(true);
    const gnd = netOfTerminal(nl, { instance: 'd1', pin: 'K' })!;
    expect(gnd.name).toBe('GND');
    // Los dos pines GND del ESP32 están unidos internamente.
    expect(same(doc, { instance: 'u1', pin: 'L14' }, { instance: 'u1', pin: 'R14' })).toBe(true);
  });

  it('no tiene errores ni avisos', () => {
    const issues = runErc(doc, nl).filter((i) => i.severity !== 'info');
    expect(issues).toEqual([]);
  });

  it('es determinista', () => {
    const a = meaningfulNets(buildNetlist(doc)).map((n) => [n.id, n.name, n.terminals.length]);
    const b = meaningfulNets(buildNetlist(createStarterDoc())).map((n) => [n.id, n.name, n.terminals.length]);
    expect(a).toEqual(b);
  });
});

describe('verificación topológica', () => {
  const codes = (doc: CircuitDoc) => runErc(doc, buildNetlist(doc)).map((i) => i.code);

  it('detecta un LED sin resistencia limitadora', () => {
    let doc = createStarterDoc();
    doc = removeInstances(doc, ['r1']);
    // Puente directo de la tira 28 a la 32.
    doc = addWire(doc, bb('c28'), bb('c32'), 'yellow').doc;
    expect(codes(doc)).toContain('led-no-resistor');
  });

  it('detecta 3V3 en corto con GND', () => {
    let doc = createStarterDoc();
    doc = addWire(doc, bb('a7'), bb(railPinAt('bn', 9)!), 'red').doc;
    expect(codes(doc)).toContain('short-supply-ground');
  });

  it('detecta un LED invertido', () => {
    let doc = createStarterDoc();
    doc = rotateInstance(doc, 'd1', [], 2); // ahora el ánodo queda en la tira 32 y el cátodo en la 31
    doc = moveInstances(doc, { d1: { x: colX(33), z: rowZ(4) } }); // A en e33 (GND), K en e32
    expect(codes(doc)).toContain('led-reversed');
  });

  it('detecta una resistencia puenteada en una sola tira', () => {
    let doc = withBoard();
    doc = addInstance(doc, 'resistor', { x: colX(12), z: rowZ(0) }, 1, { leadSpacing: 4 }, 'rx').doc;
    expect(codes(doc)).toContain('bypassed');
  });

  it('detecta un GPIO de solo entrada manejando un LED', () => {
    let doc = createStarterDoc();
    // D34 (L4) está en la columna 18, fila i. Se lleva a la resistencia en lugar de GPIO2.
    doc = removeWire(doc, 'w1');
    doc = addWire(doc, bb('j18'), bb('a28'), 'green').doc;
    expect(codes(doc)).toContain('input-only-output');
  });

  it('detecta GPIO12 forzado a ALTO en el arranque', () => {
    let doc = createStarterDoc();
    // GPIO12 (L12) está en la columna 10, fila i; 3V3 (R15) en la columna 7, fila b.
    doc = addWire(doc, bb('j10'), bb('a7'), 'red').doc;
    expect(codes(doc)).toContain('boot-strapping');
  });
});

describe('persistencia', () => {
  it('guarda y recupera el proyecto sin pérdidas', () => {
    const doc = createStarterDoc();
    const json = JSON.parse(JSON.stringify(serializeDoc(doc)));
    const { doc: back, warnings } = deserializeDoc(json);
    expect(warnings).toEqual([]);
    expect(back.order).toEqual(doc.order);
    expect(back.instances).toEqual(doc.instances);
    expect(back.wires).toEqual(doc.wires);
  });

  it('omite componentes sin plugin y avisa', () => {
    const file = serializeDoc(createStarterDoc());
    file.circuit.instances.push({
      id: 'x1',
      type: 'sensor-inexistente',
      label: 'X1',
      position: { x: 0, z: 0 },
      rotation: 0,
      params: {},
    });
    const { doc, warnings } = deserializeDoc(file);
    expect(doc.instances.x1).toBeUndefined();
    expect(warnings[0]).toMatch(/no está instalado/);
  });

  it('migra proyectos del formato v1 al v2 (firmware vacío)', () => {
    const v2 = serializeDoc(createStarterDoc());
    const { firmware: _f, ...rest } = v2;
    void _f;
    const { doc } = deserializeDoc({ ...rest, schemaVersion: 1 });
    expect(doc.firmware).toEqual({});
    expect(doc.environment?.temperature).toBe(22);
    expect(doc.order).toEqual(createStarterDoc().order);
  });

  it('rechaza formatos futuros y archivos ajenos', () => {
    const file = { ...serializeDoc(createStarterDoc()), schemaVersion: 99 };
    expect(() => deserializeDoc(file)).toThrow(ProjectFileError);
    expect(() => deserializeDoc({ hola: 1 })).toThrow(ProjectFileError);
  });
});

describe('resistencias', () => {
  it('interpreta notaciones habituales', () => {
    expect(parseResistance('220')).toBe(220);
    expect(parseResistance('4k7')).toBe(4700);
    expect(parseResistance('4.7k')).toBe(4700);
    expect(parseResistance('2,2 kΩ')).toBe(2200);
    expect(parseResistance('0R47')).toBe(0.47);
    expect(parseResistance('1M')).toBe(1e6);
    expect(parseResistance('abc')).toBeNull();
    expect(parseResistance('-5')).toBeNull();
  });

  it('genera el código de colores', () => {
    expect(colorBands(220, 5)).toEqual(['red', 'red', 'brown', 'gold']);
    expect(colorBands(4700, 5)).toEqual(['yellow', 'violet', 'red', 'gold']);
    expect(colorBands(10000, 1)).toEqual(['brown', 'black', 'black', 'red', 'brown']);
    expect(colorBands(4.7, 5)).toEqual(['yellow', 'violet', 'gold', 'gold']);
    expect(colorBands(1, 5)).toEqual(['brown', 'black', 'gold', 'gold']);
    expect(compactResistance(4700)).toBe('4k7');
    expect(compactResistance(220)).toBe('220R');
  });
});
