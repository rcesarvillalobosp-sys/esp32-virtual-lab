import { describe, expect, it } from 'vitest';
import { createEsp32Hal, type IoPort, type PinRuntime } from './esp32Hal';
import { runMicroPython } from './engines/micropython';
import { WEATHER_PY } from './examplesSensors';
import type { DisplayFrame, PeripheralSnapshot } from './peripherals';

/** Ejecuta el firmware de la estación con el reloj simulado hasta agotar `budgetUs`. */
async function runWeather(env: PeripheralSnapshot['env'], budgetUs = 4_500_000) {
  const snap: PeripheralSnapshot = {
    env,
    i2c: [
      { id: 'lux1', kind: 'bh1750', address: 0x23, sda: [21], scl: [22], powered: true },
      { id: 'oled1', kind: 'ssd1306', address: 0x3c, sda: [21], scl: [22], powered: true },
    ],
    dht: [{ id: 'dht1', kind: 'dht22', gpios: [4], powered: true }],
    sonar: [],
  };
  let t = 0;
  const out: string[] = [];
  const pins = new Map<number, PinRuntime[]>();
  const displays: Record<string, DisplayFrame> = {};
  const port: IoPort = {
    voltage: () => NaN,
    setPin: (g, s) => pins.set(g, [...(pins.get(g) ?? []), s]),
    sleep: (us) => {
      t += us;
      if (t > budgetUs) throw new Error('__fin__');
    },
    now: () => t,
    serialOut: (s) => out.push(s),
    serialAvailable: () => 0,
    serialRead: () => -1,
    warn: (w) => out.push(`[aviso] ${w}`),
    uartConfig: () => {},
    uartWrite: () => {},
    uartAvailable: () => 0,
    uartRead: () => -1,
    peripherals: () => snap,
    display: (id, f) => (displays[id] = { ...f, ram: f.ram.slice() }),
  };
  await runMicroPython(WEATHER_PY, createEsp32Hal(port), { stdout: (s) => out.push(s) });
  const lines = out.join('').split('\n');
  const rows = lines.filter((l) => /^\d+,/.test(l)).map((l) => l.split(','));
  const level = (g: number) => {
    const s = pins.get(g)?.at(-1);
    return s && s.mode === 'output' ? s.level : undefined;
  };
  return { lines, rows, level, pins, displays };
}

describe('firmware de la estación meteorológica', () => {
  it('registra en CSV las medidas del ambiente y deja la ventilación apagada a 22 °C', async () => {
    const r = await runWeather({ temperature: 22, humidity: 45, lux: 300, pressure: 1013 });
    expect(r.lines).toContain('# Dispositivos I2C: [\'0x23\', \'0x3c\']');
    expect(r.lines).toContain('t_ms,temp_c,hum_pct,lux,ventilador,alarma');
    expect(r.rows.length).toBeGreaterThanOrEqual(2);
    const [, temp, hum, lux, vent, alarma] = r.rows[0];
    expect([temp, hum, lux, vent, alarma]).toEqual(['22.0', '45.0', '300', '0', '0']);
    expect(r.level(26)).toBe(0);
    // La OLED recibió la inicialización (bomba de carga + encendido) y una imagen.
    const f = r.displays.oled1;
    expect(f?.on && f.chargePump).toBe(true);
    expect(f.ram.some((b) => b !== 0)).toBe(true);
  });

  it('enciende el relé por encima de 28 °C y pita con humedad > 80 %', async () => {
    const r = await runWeather({ temperature: 30.2, humidity: 85, lux: 12000, pressure: 1013 });
    const [, temp, hum, lux, vent, alarma] = r.rows[0];
    expect([temp, hum, vent, alarma]).toEqual(['30.2', '85.0', '1', '1']);
    expect(Number(lux)).toBe(12000);
    expect(r.level(26)).toBe(1);
    const beeps = (r.pins.get(25) ?? []).filter((s) => s.mode === 'output' && s.level === 1).length;
    expect(beeps).toBeGreaterThanOrEqual(3);
  });
});
