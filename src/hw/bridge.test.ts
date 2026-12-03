import { describe, expect, it } from 'vitest';
import { encode, mirrorCommand, parse, splitLines } from './bridge';

describe('protocolo del puente con el ESP32 real', () => {
  it('codifica las órdenes', () => {
    expect(encode({ op: 'hello' })).toBe('?\n');
    expect(encode({ op: 'write', gpio: 2, value: 1 })).toBe('W 2 1\n');
    expect(encode({ op: 'pwm', gpio: 25, freq: 5000, duty: 0.5 })).toBe('P 25 5000 512\n');
    expect(encode({ op: 'pwm', gpio: 25, freq: 5000, duty: 1.4 })).toBe('P 25 5000 1023\n');
  });

  it('interpreta las respuestas', () => {
    expect(parse('LAB-BRIDGE 1 esp32')).toEqual({ kind: 'hello', version: 1, platform: 'esp32' });
    expect(parse('r 4 1\r')).toEqual({ kind: 'read', gpio: 4, value: 1 });
    expect(parse('a 34 1650')).toEqual({ kind: 'adc', gpio: 34, mv: 1650 });
    expect(parse('ok P 25 5000 512')).toEqual({ kind: 'ok', op: 'P', args: [25, 5000, 512] });
    expect(parse('err GPIO6 está unido a la flash')).toEqual({ kind: 'error', text: 'GPIO6 está unido a la flash' });
    expect(parse('>>> ')).toEqual({ kind: 'other', text: '>>>' });
  });

  it('separa líneas de un flujo por trozos', () => {
    const a = splitLines('r 4 1\na 34 16');
    expect(a).toEqual({ lines: ['r 4 1'], rest: 'a 34 16' });
    expect(splitLines(a.rest + '50\r\n').lines).toEqual(['a 34 1650']);
  });

  it('modo espejo: salidas, PWM y entradas', () => {
    expect(mirrorCommand(2, { mode: 'output', level: 1 })).toEqual({ op: 'write', gpio: 2, value: 1 });
    expect(mirrorCommand(25, { mode: 'pwm', freq: 1000, duty: 0.25 })).toEqual({ op: 'pwm', gpio: 25, freq: 1000, duty: 0.25 });
    expect(mirrorCommand(4, { mode: 'pullup' })).toEqual({ op: 'release', gpio: 4 });
  });
});
