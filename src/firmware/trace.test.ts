import { describe, expect, it } from 'vitest';
import { emptyTrace, measureChannel, pinLevelAt, recordPins, recordUart, sampleColumns, uartFrames, uartLevelAt } from './trace';

describe('trazas del analizador lógico', () => {
  it('reconstruye niveles de salida y la onda PWM con su fase', () => {
    const tr = emptyTrace();
    recordPins(tr, [
      [2, { mode: 'output', level: 1 }, 100],
      [2, { mode: 'output', level: 0 }, 300],
      [5, { mode: 'pwm', freq: 1000, duty: 0.25 }, 1000],
    ]);
    const p2 = tr.pins.get(2)!;
    expect([pinLevelAt(p2, 50), pinLevelAt(p2, 150), pinLevelAt(p2, 350)]).toEqual([2, 1, 0]);
    const p5 = tr.pins.get(5)!;
    expect(pinLevelAt(p5, 1100)).toBe(1); // 100 µs de 1000: dentro del 25 %
    expect(pinLevelAt(p5, 1400)).toBe(0);
    expect(pinLevelAt(p5, 2100)).toBe(1); // siguiente periodo
    const m = measureChannel({ kind: 'pin', trace: p5, label: '' }, 1000, 11_000, 1);
    expect(m.freq).toBeCloseTo(1000, 3);
    expect(m.duty).toBeCloseTo(0.25, 2);
  });

  it('sintetiza tramas UART 8N1 consecutivas desde la hora de escritura', () => {
    const tr = emptyTrace();
    // 'A' = 0x41 = 0100 0001, LSB primero: 1,0,0,0,0,0,1,0. A 9600 baudios un bit dura 104,17 µs.
    recordUart(tr, 2, 9600, [0x41, 0x42], [0, 0]);
    const u = tr.uarts.get(2)!;
    const bit = 1e6 / 9600;
    const at = (n: number) => uartLevelAt(u, n * bit + bit / 2);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(at)).toEqual([0, 1, 0, 0, 0, 0, 0, 1, 0, 1]);
    // El segundo byte empieza al terminar el primero (FIFO), no a la vez.
    expect(u.start[1]).toBeCloseTo(10 * bit, 6);
    expect(uartLevelAt(u, 20 * bit + 5)).toBe(1); // reposo
    expect(uartFrames(u, 0, 25 * bit).map((f) => f.byte)).toEqual([0x41, 0x42]);
  });

  it('marca las columnas con flancos aunque el pulso sea más corto que la columna', () => {
    const tr = emptyTrace();
    recordPins(tr, [
      [4, { mode: 'output', level: 0 }, 0],
      [4, { mode: 'output', level: 1 }, 5000],
      [4, { mode: 'output', level: 0 }, 5001],
    ]);
    const cols = sampleColumns({ kind: 'pin', trace: tr.pins.get(4)!, label: '' }, 0, 10_000, 10);
    expect(Array.from(cols)).toEqual([0, 0, 0, 0, 0, 3, 0, 0, 0, 0]);
  });

  it('conserva solo los últimos 10 s y el nivel previo a la ventana', () => {
    const tr = emptyTrace();
    const ev: [number, { mode: 'output'; level: 0 | 1 }, number][] = [];
    for (let k = 0; k < 30; k++) ev.push([2, { mode: 'output', level: (k % 2) as 0 | 1 }, k * 1e6]);
    recordPins(tr, ev);
    const p = tr.pins.get(2)!;
    expect(p.t[0]).toBeLessThan(29e6 - 10e6);
    expect(p.t.length).toBeLessThanOrEqual(12);
  });
});
