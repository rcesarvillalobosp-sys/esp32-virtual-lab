import { describe, expect, it } from 'vitest';
import { addInstance, addWire } from '../core/circuit';
import { snapVec } from '../core/geometry';
import { emptyDoc } from '../core/persistence';
import type { CircuitDoc } from '../core/types';
import { colX, railPinAt, rowZ } from '../parts/breadboard/definition';
import { registerInstalledParts } from '../parts/definitions';
import { ELECTRICAL_MODELS } from '../parts/electrical';
import { captureScope, chooseStep } from './scope';

registerInstalledParts();

/**
 * Generador → R (10 kΩ) → C (cerámico) a GND, en la protoboard. CH1 en la salida del
 * generador, CH2 en el condensador.
 */
function rcBench(params: { freq: number; wave: string; cap: number; timebase: number }): CircuitDoc {
  let doc = emptyDoc('RC');
  const bb = (pin: string) => ({ instance: 'bb1', pin });
  const at = (col: number, rowY: number) => ({ x: colX(col), z: rowZ(rowY) });
  doc = addInstance(doc, 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;
  doc = addInstance(doc, 'resistor', at(20, 1), 0, { resistance: 10000, tolerance: '5', leadSpacing: 4 }, 'r1').doc;
  doc = addInstance(doc, 'capacitor-ceramic', at(24, 3), 0, { capacitance: String(params.cap) }, 'c1').doc;
  doc = addInstance(doc, 'func-gen', snapVec({ x: -60, z: -150 }), 0, { wave: params.wave, freq: params.freq, vpp: 2, offset: 1, output: 'on' }, 'fg1').doc;
  doc = addInstance(doc, 'oscilloscope', snapVec({ x: 160, z: -150 }), 0, { timebase: String(params.timebase), vdiv1: '0.5', vdiv2: '0.5', trigLevel: 1 }, 'osc1').doc;
  const fg = (pin: string) => ({ instance: 'fg1', pin });
  const osc = (pin: string) => ({ instance: 'osc1', pin });
  doc = addWire(doc, fg('out'), bb('a20'), 'yellow', 'w1').doc;
  doc = addWire(doc, fg('com'), bb(railPinAt('bn', 27)!), 'black', 'w2').doc;
  doc = addWire(doc, bb('a26'), bb(railPinAt('bn', 28)!), 'black', 'w3').doc; // C a GND (pata en la columna 26)
  doc = addWire(doc, osc('ch1'), bb('b20'), 'yellow', 'w4').doc;
  doc = addWire(doc, osc('ch2'), bb('b24'), 'blue', 'w5').doc;
  doc = addWire(doc, osc('gnd'), bb(railPinAt('bn', 33)!), 'black', 'w6').doc;
  return doc;
}

describe('osciloscopio', () => {
  it('elige el paso según la ventana y la señal más rápida', () => {
    expect(chooseStep(2e-3, []).dt).toBeCloseTo(1e-6, 12);
    expect(chooseStep(0.5e-3, [100e3]).dt).toBeCloseTo(2e-7, 12); // 1/(50·f)
    expect(chooseStep(2e-3, [100e3]).dt).toBeCloseTo((2 * 2e-3) / 12_000, 12); // tope de pasos
    const slow = chooseStep(1, [100e3]);
    expect(slow.undersampled).toBe(true);
  });

  it('mide la salida del generador: 2 Vpp, 1 V de offset, 1 kHz, disparado', () => {
    const cap = captureScope(rcBench({ freq: 1000, wave: 'square', cap: 1e-9, timebase: 500e-6 }), {}, 'osc1', ELECTRICAL_MODELS);
    expect(cap.status).toBe('ok');
    expect(cap.triggered).toBe(true);
    const s = cap.traces[0].stats;
    // 50 Ω de salida contra 10 kΩ + 1 MΩ del canal: la amplitud apenas baja.
    expect(s.vpp).toBeGreaterThan(1.98);
    expect(s.vpp).toBeLessThan(2.0);
    expect(s.mean).toBeCloseTo(1, 1);
    expect(s.freq!).toBeCloseTo(1000, -1);
    expect(s.duty!).toBeCloseTo(0.5, 1);
    expect(cap.traces[0].connected && cap.traces[1].connected).toBe(true);
  });

  it('el RC atenúa una senoidal por encima de su frecuencia de corte', () => {
    // fc = 1/(2π·10 kΩ·100 nF) ≈ 159 Hz; a 1,59 kHz (10·fc) la ganancia es ≈ 1/√101 ≈ 0,0995
    const cap = captureScope(rcBench({ freq: 1591.5, wave: 'sine', cap: 100e-9, timebase: 1e-3 }), {}, 'osc1', ELECTRICAL_MODELS);
    const gain = cap.traces[1].stats.vpp / cap.traces[0].stats.vpp;
    expect(gain).toBeCloseTo(1 / Math.sqrt(101), 2);
    expect(cap.traces[1].stats.mean).toBeCloseTo(1, 1); // la continua pasa
  });
});
