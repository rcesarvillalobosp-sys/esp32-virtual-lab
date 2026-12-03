import { describe, expect, it } from 'vitest';
import { buildNetlist } from '../core/netlist';
import { getDefinition } from '../core/registry';
import { DEFAULT_ENVIRONMENT, terminalKey, type CircuitDoc } from '../core/types';
import { buildSnapshot } from '../firmware/snapshot';
import { simulate } from '../sim/simulate';
import { registerInstalledParts } from './definitions';
import { ELECTRICAL_MODELS } from './electrical';
import { createWeatherDoc } from './examples';
import { ldrResistance } from './ldr/electrical';
import { servoAngle } from './servo/Model';
import { tempOutput } from './temp-analog/electrical';

registerInstalledParts();

const run = (doc: CircuitDoc) => {
  const nl = buildNetlist(doc);
  return { nl, sim: simulate(doc, nl, ELECTRICAL_MODELS) };
};
const withParams = (doc: CircuitDoc, id: string, params: Record<string, string | number | boolean>) => ({
  ...doc,
  instances: { ...doc.instances, [id]: { ...doc.instances[id], params: { ...doc.instances[id].params, ...params } } },
});

describe('modelos de sensores', () => {
  it('LDR: ley potencial con límites de 100 Ω y 1 MΩ', () => {
    expect(ldrResistance(10, 15000, 0.7)).toBeCloseTo(15000, 0);
    expect(ldrResistance(100, 15000, 0.7)).toBeCloseTo(15000 * 10 ** -0.7, 0);
    expect(ldrResistance(0, 15000, 0.7)).toBe(1e6);
    expect(ldrResistance(1e7, 15000, 0.7)).toBe(100);
  });
  it('TMP36 y LM35: 10 mV/°C con su desplazamiento y su rango', () => {
    expect(tempOutput('TMP36', 25)).toBeCloseTo(0.75, 6);
    expect(tempOutput('LM35', 25)).toBeCloseTo(0.25, 6);
    expect(tempOutput('LM35', -10)).toBeCloseTo(0.02, 6); // recortado a 2 °C
  });
  it('servo: ángulo a partir del pulso a 50 Hz', () => {
    expect(servoAngle(500e-6 * 50, 50)).toBeCloseTo(0, 3);
    expect(servoAngle(1450e-6 * 50, 50)).toBeCloseTo(90, 3);
    expect(servoAngle(2400e-6 * 50, 50)).toBeCloseTo(180, 3);
    expect(servoAngle(0.5, 1000)).toBeUndefined(); // un PWM de LED no es una señal de servo
  });
});

describe('estación meteorológica', () => {
  const doc = createWeatherDoc();

  it('todas las patas de los componentes quedan insertadas en la protoboard', () => {
    const nl = buildNetlist(doc);
    const inserted = new Set(nl.contacts.map((c) => terminalKey(c.male)));
    for (const id of doc.order) {
      const inst = doc.instances[id];
      const def = getDefinition(inst.type)!;
      if (def.isMountSurface) continue;
      for (const p of def.pins(inst.params)) {
        if (p.mount !== 'male') continue;
        expect(inserted.has(`${id}/${p.id}`), `${id}/${p.id}`).toBe(true);
      }
    }
  });

  it('los módulos tienen alimentación y la foto de periféricos ve su cableado', () => {
    const { nl, sim } = run(doc);
    for (const id of ['dht1', 'lux1', 'oled1']) expect(sim.instances.get(id)?.values.powered, id).toBe(true);
    const { snapshot, warnings } = buildSnapshot(doc, nl, sim, 'u1');
    expect(warnings).toEqual([]);
    expect(snapshot.env).toEqual(DEFAULT_ENVIRONMENT);
    expect(snapshot.dht).toEqual([{ id: 'dht1', kind: 'dht22', gpios: [4], powered: true }]);
    expect(snapshot.i2c.map((d) => [d.id, d.kind, d.address, d.sda, d.scl, d.powered])).toEqual([
      ['lux1', 'bh1750', 0x23, [21], [22], true],
      ['oled1', 'ssd1306', 0x3c, [21], [22], true],
    ]);
  });

  it('el relé conmuta los contactos: con IN en alto se enciende el LED "ventilador"', () => {
    const off = run(doc).sim;
    expect(off.instances.get('k1')?.values.on).toBe(false);
    expect(Number(off.instances.get('d2')?.values.brightness)).toBe(0);
    const on = run(withParams(doc, 'u1', { io26: 'high' })).sim;
    expect(on.instances.get('k1')?.values.on).toBe(true);
    expect(Number(on.instances.get('k1')?.values.coilCurrent)).toBeGreaterThan(0.05);
    expect(Number(on.instances.get('d2')?.values.brightness)).toBeGreaterThan(0.2);
  });

  it('el relé no cierra con la bobina a 3,3 V y lo avisa', () => {
    // Bobina alimentada desde el riel de 3V3 en lugar de VIN.
    const w = doc.wires['w-relay-v'];
    const bad: CircuitDoc = { ...withParams(doc, 'u1', { io26: 'high' }), wires: { ...doc.wires, 'w-relay-v': { ...w, b: { instance: 'bb1', pin: 'bp45' } } } };
    const r = run(bad).sim;
    expect(r.instances.get('k1')?.values.on).toBe(false);
    expect(r.issues.some((i) => i.code === 'relay-low-coil')).toBe(true);
  });

  it('el zumbador suena con su GPIO en alto', () => {
    const r = run(withParams(doc, 'u1', { io25: 'high' })).sim;
    expect(r.instances.get('bz1')?.values.sounding).toBe(true);
  });

  it('sin GND común el módulo no aparece alimentado ante la placa', () => {
    const { ['w-dht-g']: _gone, ...wires } = doc.wires;
    const cut = { ...doc, wires, wireOrder: doc.wireOrder.filter((id) => id !== 'w-dht-g') };
    const { nl, sim } = run(cut);
    expect(buildSnapshot(cut, nl, sim, 'u1').snapshot.dht[0]?.powered).toBe(false);
  });
});
