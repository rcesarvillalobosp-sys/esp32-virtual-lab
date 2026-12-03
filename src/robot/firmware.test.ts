/**
 * El firmware real del robot araña (Arduino C++ compilado con Clang a WebAssembly) en
 * cosimulación con la física: habla con los sensores y los servos solo por I2C y GPIO.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { compileArduino } from '../../firmware/build/arduinoBuild';
import { SPIDER_INO } from '../firmware/examplesRobot';
import { runFirmware } from './bench';
import { SpiderCosim } from './cosim';
import { initPhysics } from './world';

let wasm: Uint8Array;

describe('firmware del robot araña', () => {
  beforeAll(async () => {
    await initPhysics();
    const b = await compileArduino(SPIDER_INO);
    if (!b.ok || !b.wasm) throw new Error(b.diagnostics.map((d) => `${d.line}: ${d.message}`).join('\n'));
    wasm = b.wasm;
  }, 120_000);

  it('identifica sus sensores por I2C, se pone de pie con los PCA9685 y anda', () => {
    const co = new SpiderCosim({ x: 0.3, z: 0, seed: 1 });
    co.run(wasm, 7);
    const s = co.sim.state();
    expect(co.serial).toContain('WHO_AM_I = 0x68');
    expect(co.serial).toContain('modelo = 0xEE');
    // 50 Hz en los PCA9685: pulsos de servo (500–2500 µs) en los 9 primeros canales de cada uno.
    for (const id of ['pca-izq', 'pca-der']) for (let ch = 0; ch < 9; ch++) expect(co.pulses[id][ch]).toBeGreaterThan(500);
    expect(s.body.p.y).toBeGreaterThan(0.07);
    expect(s.body.p.x).toBeGreaterThan(0.6);
    expect(s.flipped).toBe(false);
    const lines = co.serial
      .split('\n')
      .filter((l) => l.startsWith('{"t"'))
      .map((l) => JSON.parse(l) as { laser_mm: number });
    expect(lines.length).toBeGreaterThan(8);
    expect(lines.at(-1)!.laser_mm).toBeGreaterThan(150);
    co.sim.dispose();
  }, 120_000);

  it('cruza un obstáculo de 2,5 cm y rodea uno de 6,5 cm', () => {
    expect(runFirmware(wasm, 0.025, 5003).outcome).toBe('cruzó');
    const tall = runFirmware(wasm, 0.065, 5011);
    expect(tall.outcome).toBe('rodeó');
    expect(tall.good).toBe(true);
  }, 120_000);
});
