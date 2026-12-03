import { describe, expect, it } from 'vitest';
import { buildNetlist } from '../core/netlist';
import { getDefinition } from '../core/registry';
import { terminalKey } from '../core/types';
import { emptyTrace, recordPins, recordUart } from '../firmware/trace';
import { registerInstalledParts } from '../parts/definitions';
import { ELECTRICAL_MODELS } from '../parts/electrical';
import { createPwmDacDoc } from '../parts/examples';
import { simulate } from '../sim/simulate';
import { resolveChannels } from './logic';
import { captureScope } from './scope';

registerInstalledParts();

describe('proyecto DAC por PWM', () => {
  const doc = createPwmDacDoc();

  it('todas las patas quedan insertadas y no hay incidencias', () => {
    const nl = buildNetlist(doc);
    const inserted = new Set(nl.contacts.map((c) => terminalKey(c.male)));
    for (const id of doc.order) {
      const inst = doc.instances[id];
      const def = getDefinition(inst.type)!;
      if (def.isMountSurface) continue;
      for (const p of def.pins(inst.params)) if (p.mount === 'male') expect(inserted.has(`${id}/${p.id}`), `${id}/${p.id}`).toBe(true);
    }
    const sim = simulate(doc, nl, ELECTRICAL_MODELS);
    expect(sim.status).toBe('ok');
    expect(sim.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('el osciloscopio ve el PWM real del firmware y el rizado del RC', () => {
    // Estado de los GPIO como lo deja el firmware: PWM de 5 kHz al 50 % en GPIO25.
    const pins = { u1: { 25: { mode: 'pwm' as const, freq: 5000, duty: 0.5 }, 2: { mode: 'output' as const, level: 1 as const } } };
    const cap = captureScope(doc, pins, 'osc1', ELECTRICAL_MODELS);
    expect(cap.status).toBe('ok');
    expect(cap.triggered).toBe(true);
    const ch1 = cap.traces[0].stats;
    expect(ch1.freq!).toBeCloseTo(5000, -1);
    expect(ch1.duty!).toBeCloseTo(0.5, 1);
    expect(ch1.vMax).toBeGreaterThan(3.2); // salida alta ≈ 3,3 V (caída en los 30 Ω de la etapa)
    expect(ch1.vMin).toBeLessThan(0.05);
    const ch2 = cap.traces[1].stats;
    // Media ≈ D·VCC y rizado ≈ VCC·D·(1−D)/(f·R·C) = 3,3·0,25/(5000·0,01) ≈ 16,5 mV
    expect(ch2.mean).toBeCloseTo(1.65, 1);
    expect(ch2.vpp * 1000).toBeGreaterThan(14);
    expect(ch2.vpp * 1000).toBeLessThan(18);
    // Coste: debe caber de sobra en el worker.
    expect(cap.ms).toBeLessThan(10_000); // holgado: con todas las suites en paralelo la máquina va cargada
  });

  it('el analizador asigna cada canal a su GPIO o a la UART que lo maneja', () => {
    const nl = buildNetlist(doc);
    const sim = simulate(doc, nl, ELECTRICAL_MODELS);
    const trace = emptyTrace();
    recordPins(trace, [
      [25, { mode: 'pwm', freq: 5000, duty: 0.5 }, 1000],
      [2, { mode: 'output', level: 1 }, 2000],
    ]);
    recordUart(trace, 2, 115200, [0x31], [3000]);
    const { channels } = resolveChannels(doc, nl, sim, 'la1', (b) => (b === 'u1' ? { trace, startedAt: 0, uarts: [{ port: 2, tx: 17, baud: 115200 }] } : undefined));
    expect(channels[0].src.kind).toBe('pin');
    expect(channels[0].src.label).toContain('GPIO25');
    expect(channels[1].src.label).toContain('GPIO2');
    expect(channels[2].src.kind).toBe('uart');
    expect(channels[3].src.kind).toBe('none');
  });
});
