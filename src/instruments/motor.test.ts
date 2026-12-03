import { describe, expect, it } from 'vitest';
import { buildNetlist } from '../core/netlist';
import { getDefinition } from '../core/registry';
import { terminalKey, type CircuitDoc } from '../core/types';
import { registerInstalledParts } from '../parts/definitions';
import { ELECTRICAL_MODELS } from '../parts/electrical';
import { createMotorDoc } from '../parts/examples';
import { simulateWithFirmware } from '../sim/firmwareSim';
import { simulate } from '../sim/simulate';
import { captureScope } from './scope';

registerInstalledParts();

const pwm = (duty: number) => ({ u1: { 25: { mode: 'pwm' as const, freq: 20000, duty } } });
const dc = (doc: CircuitDoc, duty: number) => simulateWithFirmware(doc, pwm(duty), buildNetlist(doc), ELECTRICAL_MODELS);

describe('proyecto motor DC por PWM', () => {
  const doc = createMotorDoc();

  it('todas las patas quedan insertadas y sin firmware el motor está parado', () => {
    const nl = buildNetlist(doc);
    const inserted = new Set(nl.contacts.map((c) => terminalKey(c.male)));
    for (const id of doc.order) {
      const inst = doc.instances[id];
      const def = getDefinition(inst.type)!;
      if (def.isMountSurface) continue;
      for (const p of def.pins(inst.params)) if (p.mount === 'male') expect(inserted.has(`${id}/${p.id}`), `${id}/${p.id}`).toBe(true);
    }
    const r = simulate(doc, nl, ELECTRICAL_MODELS);
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(Math.abs(Number(r.instances.get('m1')!.values.rpm))).toBeLessThan(1); // puerta a GND por R2
  });

  it('la velocidad media crece con el ciclo de trabajo', () => {
    const full = Number(dc(doc, 1).instances.get('m1')!.values.rpm);
    const half = Number(dc(doc, 0.5).instances.get('m1')!.values.rpm);
    expect(full).toBeGreaterThan(5000);
    expect(half / full).toBeCloseTo(0.5, 1);
  });

  it('el osciloscopio: drenador entre ≈ 0 V y 6 V + Vf del diodo; puerta de 0 a 3,3 V', () => {
    const cap = captureScope(doc, pwm(0.5), 'osc1', ELECTRICAL_MODELS);
    expect(cap.status).toBe('ok');
    const g = cap.traces[0].stats;
    const d = cap.traces[1].stats;
    expect(g.freq!).toBeCloseTo(20000, -2);
    expect(g.vMax).toBeGreaterThan(3.1);
    expect(d.vMin).toBeLessThan(0.1); // MOSFET conduciendo
    // Apagado: la corriente del motor sigue por el diodo → drenador ≈ 6 V + 0,7 V
    expect(d.vMax).toBeGreaterThan(6.4);
    expect(d.vMax).toBeLessThan(7.2);
    expect(cap.ms).toBeLessThan(10_000); // holgado: con todas las suites en paralelo la máquina va cargada
  });

  it('sin el diodo de rueda libre aparece el pico inductivo, recortado por la avalancha del MOSFET', () => {
    const { d1: _gone, ...instances } = doc.instances;
    const noDiode = { ...doc, instances, order: doc.order.filter((id) => id !== 'd1'), wires: { ...doc.wires }, wireOrder: [...doc.wireOrder] };
    const cap = captureScope(noDiode, pwm(0.5), 'osc1', ELECTRICAL_MODELS);
    // L·di/dt sin camino de corriente: muchos voltios más que la alimentación.
    expect(cap.traces[1].stats.vMax).toBeGreaterThan(20);
    // ...hasta que el MOSFET entra en avalancha (≈ 60 V), como el real.
    expect(cap.traces[1].stats.vMax).toBeLessThan(62);
  });
});
