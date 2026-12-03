import { describe, expect, it } from 'vitest';
import { compileArduino } from '../../firmware/build/arduinoBuild';
import { createEsp32Hal, type IoPort } from './esp32Hal';
import { runMicroPython } from './engines/micropython';
import { runWasmSketch } from './engines/wasmSketch';
import { Ssd1306, type DisplayFrame, type PeripheralSnapshot } from './peripherals';

const ENV = { temperature: 24.37, humidity: 61.24, lux: 512, pressure: 1013 };

/** Banco de pruebas: BH1750 y OLED en I2C (SDA 21, SCL 22), DHT22 en GPIO4, HC-SR04 (TRIG 5, ECHO 18). */
const SNAP: PeripheralSnapshot = {
  env: ENV,
  i2c: [
    { id: 'lux1', kind: 'bh1750', address: 0x23, sda: [21], scl: [22], powered: true },
    { id: 'oled1', kind: 'ssd1306', address: 0x3c, sda: [21], scl: [22], powered: true },
  ],
  dht: [{ id: 'dht1', kind: 'dht22', gpios: [4], powered: true }],
  sonar: [{ id: 'us1', trig: [5], echo: [18], powered: true, distanceCm: 50 }],
};

function bench(budgetUs = 3_000_000, snap = SNAP) {
  let t = 0;
  const out: string[] = [];
  const displays: Record<string, DisplayFrame> = {};
  const port: IoPort = {
    voltage: () => NaN,
    setPin: () => {},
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
  return { hal: createEsp32Hal(port), out, displays, text: () => out.join('') };
}

describe('SSD1306 a nivel de comando', () => {
  it('sin bomba de carga la pantalla no se enciende aunque reciba 0xAF', () => {
    const d = new Ssd1306();
    d.write(Uint8Array.from([0x00, 0xaf]));
    expect(d.frame.on).toBe(true);
    expect(d.frame.chargePump).toBe(false);
    d.write(Uint8Array.from([0x00, 0x8d, 0x14]));
    expect(d.frame.chargePump).toBe(true);
  });
  it('escribe la GDDRAM en direccionamiento horizontal con ventana de columnas y páginas', () => {
    const d = new Ssd1306();
    d.write(Uint8Array.from([0x00, 0x20, 0x00, 0x21, 10, 11, 0x22, 2, 3]));
    d.write(Uint8Array.from([0x40, 1, 2, 3, 4]));
    expect([d.frame.ram[2 * 128 + 10], d.frame.ram[2 * 128 + 11], d.frame.ram[3 * 128 + 10], d.frame.ram[3 * 128 + 11]]).toEqual([1, 2, 3, 4]);
  });
});

describe('periféricos desde MicroPython', () => {
  it('escanea el bus I2C y lee el BH1750 respetando su tiempo de conversión', async () => {
    const b = bench();
    await runMicroPython(
      `from machine import I2C, Pin
import time
i2c = I2C(0, scl=Pin(22), sda=Pin(21))
print(i2c.scan())
i2c.writeto(0x23, b"\\x10")
print(list(i2c.readfrom(0x23, 2)))
time.sleep_ms(180)
d = i2c.readfrom(0x23, 2)
print((d[0] << 8 | d[1]) / 1.2)
try:
    i2c.writeto(0x40, b"\\x00")
except OSError as e:
    print("ENODEV", e.args[0])`,
      b.hal,
      { stdout: (s) => b.out.push(s) },
    );
    const lines = b.text().trim().split('\n');
    expect(lines[0]).toBe('[35, 60]');
    expect(lines[1]).toBe('[0, 0]'); // aún no ha terminado la conversión
    expect(Number(lines[2])).toBeCloseTo(512, 0);
    expect(lines[3]).toBe('ENODEV 19');
  });

  it('el controlador ssd1306 inicializa la pantalla y dibuja texto por I2C', async () => {
    const b = bench();
    const r = await runMicroPython(
      `from machine import I2C, Pin
import ssd1306
oled = ssd1306.SSD1306_I2C(128, 64, I2C(0, scl=Pin(22), sda=Pin(21)))
oled.text("Hola", 0, 0)
oled.show()`,
      b.hal,
      { stdout: (s) => b.out.push(s) },
    );
    expect(r.outcome).toBe('finished');
    const f = b.displays.oled1;
    expect(f.on && f.chargePump).toBe(true);
    // 'H' en la columna 0..7 de la página 0 (el driver usa segmentos invertidos: A1)
    expect(f.flipX && f.flipY).toBe(true);
    expect([...f.ram.slice(0, 32)].some((x) => x !== 0)).toBe(true);
    expect([...f.ram.slice(128)].every((x) => x === 0)).toBe(true);
  });

  it('lee el DHT22 con su resolución y mide distancia con el HC-SR04', async () => {
    const b = bench();
    await runMicroPython(
      `import dht, machine, time
from machine import Pin
s = dht.DHT22(Pin(4))
s.measure()
print(s.temperature(), s.humidity())
trig = Pin(5, Pin.OUT); echo = Pin(18, Pin.IN)
trig.on(); time.sleep_us(10); trig.off()
us = machine.time_pulse_us(echo, 1, 30000)
print(us, round(us * 0.0343 / 2, 1))
try:
    dht.DHT22(Pin(15)).measure()
except OSError as e:
    print("timeout", e.args[0])`,
      b.hal,
      { stdout: (s) => b.out.push(s) },
    );
    const lines = b.text().trim().split('\n').filter((l) => !l.startsWith('[dht]'));
    expect(lines[0]).toBe('24.4 61.2');
    const [us, cm] = lines[1].split(' ').map(Number);
    expect(us).toBeGreaterThan(2850);
    expect(us).toBeLessThan(2950); // 2·0,5 m / 345,9 m/s
    expect(cm).toBeCloseTo(50, 0);
    expect(lines[2]).toBe('timeout 110');
  });

  it('un módulo sin alimentación no responde en el bus', async () => {
    const b = bench(3_000_000, { ...SNAP, i2c: SNAP.i2c.map((d) => ({ ...d, powered: false })) });
    await runMicroPython('from machine import I2C, Pin\nprint(I2C(0, scl=Pin(22), sda=Pin(21)).scan())', b.hal, { stdout: (s) => b.out.push(s) });
    expect(b.text().trim()).toBe('[]');
  });
});

describe('periféricos desde Arduino C++', () => {
  it('Wire, DHT, pulseIn y Servo compilan y funcionan', async () => {
    const build = await compileArduino(`
#include <Wire.h>
#include <DHT.h>
#include <ESP32Servo.h>
DHT dht(4, DHT22);
Servo servo;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  dht.begin();
  servo.attach(13);
  servo.write(90);
  Wire.beginTransmission(0x23); Wire.write(0x10);
  Serial.printf("ack=%d\\n", Wire.endTransmission());
  Wire.beginTransmission(0x50);
  Serial.printf("nack=%d\\n", Wire.endTransmission());
  delay(200);
  Wire.requestFrom(0x23, 2);
  int raw = (Wire.read() << 8) | Wire.read();
  Serial.printf("lux=%d\\n", (int)(raw / 1.2 + 0.5));
  Serial.printf("t=%.1f h=%.1f\\n", dht.readTemperature(), dht.readHumidity());
  pinMode(5, OUTPUT); pinMode(18, INPUT);
  digitalWrite(5, HIGH); delayMicroseconds(10); digitalWrite(5, LOW);
  Serial.printf("cm=%lu\\n", pulseIn(18, HIGH, 30000) / 58);
}
void loop() { delay(1000); }`);
    expect(build.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const b = bench();
    const pins: string[] = [];
    runWasmSketch(build.wasm!, b.hal, { stdout: (s) => b.out.push(s), maxLoops: 1 });
    const text = b.text();
    expect(text).toContain('ack=0');
    expect(text).toContain('nack=2');
    expect(text).toContain('lux=512');
    expect(text).toContain('t=24.4 h=61.2');
    expect(text).toMatch(/cm=(49|50)/);
    void pins;
    const servo = b.hal.pins().get(13);
    expect(servo?.mode).toBe('pwm');
    // 90° → pulso de 1472 µs a 50 Hz
    if (servo?.mode === 'pwm') expect(servo.duty * 20000).toBeCloseTo(1472, -1);
  });
});
