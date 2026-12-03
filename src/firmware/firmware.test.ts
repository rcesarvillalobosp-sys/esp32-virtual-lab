import { describe, expect, it } from 'vitest';
import { compileArduino } from '../../firmware/build/arduinoBuild';
import { findPrototypes, preprocessSketch } from '../../firmware/build/prototypes';
import { adcRaw, createEsp32Hal, type IoPort, type PinRuntime } from './esp32Hal';
import { runMicroPython, tracebackLine } from './engines/micropython';
import { runWasmSketch } from './engines/wasmSketch';
import { seededRandom, uartTransfer } from './uartLine';
import { EMPTY_SNAPSHOT, type DisplayFrame, type PeripheralSnapshot } from './peripherals';

/** Puerto de pruebas: tiempo virtual (sleep avanza el reloj) y tensiones fijas por pin. */
function fakePort(voltages: Record<number, number> = {}, budgetUs = 5_000_000, snapshot: PeripheralSnapshot = EMPTY_SNAPSHOT) {
  let t = 0;
  const events: string[] = [];
  const serial: string[] = [];
  const warnings: string[] = [];
  const displays: Record<string, DisplayFrame> = {};
  const port: IoPort = {
    peripherals: () => snapshot,
    display: (id, frame) => (displays[id] = { ...frame, ram: frame.ram.slice() }),
    voltage: (g) => voltages[g] ?? NaN,
    setPin: (g, s: PinRuntime) => events.push(`${g}:${s.mode}${'level' in s ? s.level : ''}${'duty' in s ? `@${s.duty.toFixed(3)}` : ''}`),
    sleep: (us) => {
      t += us;
      if (t > budgetUs) throw new Error('__budget__');
    },
    now: () => t,
    serialOut: (s) => serial.push(s),
    serialAvailable: () => 0,
    serialRead: () => -1,
    warn: (w) => warnings.push(w),
    // Lazo de retorno: lo que sale por TX de una UART vuelve por su RX.
    uartConfig: (p, baud) => events.push(`uart${p}@${baud}`),
    uartWrite: (p, bytes) => (uartRx[p] ??= []).push(...bytes),
    uartAvailable: (p) => uartRx[p]?.length ?? 0,
    uartRead: (p) => uartRx[p]?.shift() ?? -1,
  };
  const uartRx: Record<number, number[]> = {};
  return { port, events, serial, warnings, displays, time: () => t };
}

describe('línea UART 8N1', () => {
  const msg = Array.from(new TextEncoder().encode('Hola, enlace'));
  it('transmite sin errores a la misma velocidad', () => {
    expect(uartTransfer(msg, 9600, 9600).bytes).toEqual(msg);
  });
  it('corrompe los datos si los baudios no coinciden', () => {
    const r = uartTransfer(msg, 9600, 115200);
    expect(r.bytes).not.toEqual(msg);
  });
  it('tolera un 2 % de diferencia de reloj', () => {
    expect(uartTransfer(msg, 9600, 9600 * 1.02).bytes).toEqual(msg);
  });
  it('la BER introduce errores reproducibles', () => {
    const a = uartTransfer(msg, 9600, 9600, 0.02, seededRandom(7));
    const b = uartTransfer(msg, 9600, 9600, 0.02, seededRandom(7));
    expect(a).toEqual(b);
    expect(a.bitErrors).toBeGreaterThan(0);
  });
});

describe('HAL del ESP32', () => {
  it('convierte tensiones en lecturas de ADC con atenuación de 11 dB', () => {
    expect(adcRaw(0, 12)).toBe(0);
    expect(adcRaw(3.3, 12)).toBe(4095);
    expect(adcRaw(1.625, 12)).toBe(Math.round(((1.625 - 0.15) / (3.1 - 0.15)) * 4095));
  });

  it('rechaza salidas en pines de solo entrada y ADC en pines sin ADC', () => {
    const { port } = fakePort();
    const hal = createEsp32Hal(port);
    expect(hal.pinMode(34, 0x03)).toMatch(/solo entrada/);
    expect(hal.adcCheck(5)).toMatch(/no tiene ADC/);
    expect(hal.pinMode(7, 0x03)).toMatch(/flash/);
    expect(hal.pinMode(2, 0x03)).toBe('');
  });
});

describe('MicroPython (intérprete real en WebAssembly)', () => {
  it('ejecuta un parpadeo con machine.Pin y time.sleep', async () => {
    const f = fakePort({}, 2_100_000);
    const hal = createEsp32Hal(f.port);
    const r = await runMicroPython(
      `from machine import Pin
import time
led = Pin(2, Pin.OUT)
print("inicio")
while True:
    led.value(not led.value())
    time.sleep(0.5)`,
      hal,
      { stdout: (s) => f.serial.push(s) },
    );
    // el presupuesto de tiempo virtual corta el bucle infinito
    expect(r.outcome).toBe('error');
    expect(f.serial.join('')).toContain('inicio');
    expect(f.events.slice(0, 3)).toEqual(['2:output0', '2:output1', '2:output0']);
    expect(f.time()).toBeGreaterThanOrEqual(2_000_000);
  });

  it('lee el ADC y genera PWM', async () => {
    const f = fakePort({ 34: 1.625 });
    const hal = createEsp32Hal(f.port);
    const r = await runMicroPython(
      `from machine import ADC, Pin, PWM
adc = ADC(Pin(34))
adc.atten(ADC.ATTN_11DB)
print(adc.read())
p = PWM(Pin(4), freq=1000, duty_u16=16384)`,
      hal,
      { stdout: (s) => f.serial.push(s) },
    );
    expect(r.outcome).toBe('finished');
    expect(f.serial.join('').trim()).toBe(String(adcRaw(1.625, 12, 3)));
    expect(f.events).toContain('4:pwm@0.250');
  });

  it('usa la UART2 en los pines 17/16 y recibe sus propios bytes en lazo', async () => {
    const f = fakePort();
    const hal = createEsp32Hal(f.port);
    const r = await runMicroPython(
      `from machine import UART
u = UART(2, baudrate=9600, tx=17, rx=16)
u.write(b"\\x7e\\x01\\xff")
print(list(u.read()))`,
      hal,
      { stdout: (s) => f.serial.push(s) },
    );
    expect(r.outcome).toBe('finished');
    expect(f.events).toEqual(expect.arrayContaining(['17:output1', '16:pullup', 'uart2@9600']));
    expect(f.serial.join('').trim()).toBe('[126, 1, 255]');
  });

  it('informa los errores con la línea del programa', async () => {
    const f = fakePort();
    const hal = createEsp32Hal(f.port);
    const r = await runMicroPython('from machine import Pin\n\nPin(35, Pin.OUT)', hal, { stdout: () => {} });
    expect(r.outcome).toBe('error');
    expect(r.message).toMatch(/solo entrada/);
    expect(r.line).toBe(3);
    expect(tracebackLine('File "<stdin>", line 7, in <module>')).toBe(7);
  });
});

describe('Arduino C++ (compilado con Clang a WebAssembly)', () => {
  it('genera prototipos como el IDE de Arduino y conserva las líneas', () => {
    const src = 'int led = 2;\nvoid setup() { blink(3); }\nvoid loop() {}\nvoid blink(int n, int ms = 100) {\n  (void)n; (void)ms;\n}\n';
    expect(findPrototypes(src).map((p) => p.text)).toContain('void blink(int n, int ms);');
    const out = preprocessSketch(src);
    expect(out).toMatch(/#line 2 "sketch.ino"/);
    expect(out.indexOf('void blink(int n, int ms);')).toBeLessThan(out.indexOf('void setup()'));
  });

  it('compila y ejecuta un sketch real: GPIO, Serial, analogRead y LEDC', async () => {
    const build = await compileArduino(`
const int LED = 2;
void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  ledcAttach(4, 5000, 8);
  Serial.println("hola");
  Serial2.begin(9600);
  Serial2.write((uint8_t)0x7E);
  Serial.printf("rx=%d\\n", Serial2.read());
}
void loop() {
  digitalWrite(LED, HIGH);
  int raw = analogRead(34);
  Serial.printf("adc=%d\\n", raw);
  ledcWrite(4, 64);
  delay(500);
  digitalWrite(LED, LOW);
  delay(500);
}`);
    expect(build.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(build.ok).toBe(true);
    const f = fakePort({ 34: 3.3 });
    const hal = createEsp32Hal(f.port);
    const r = runWasmSketch(build.wasm!, hal, { stdout: (s) => f.serial.push(s), maxLoops: 2 });
    expect(r.outcome).toBe('finished');
    expect(f.serial.join('')).toContain('hola');
    expect(f.serial.join('')).toContain('adc=4095');
    expect(f.serial.join('')).toContain('rx=126');
    expect(f.events).toEqual(expect.arrayContaining(['2:output0', '2:output1', '4:pwm@0.250']));
    expect(f.time()).toBe(2_000_000);
  });

  it('devuelve los errores de compilación en las líneas del sketch', async () => {
    const build = await compileArduino('void setup() {\n  pinMode(2, OUTPUT)\n}\nvoid loop() {}\n');
    expect(build.ok).toBe(false);
    const err = build.diagnostics.find((d) => d.severity === 'error')!;
    expect(err.file).toBe('sketch.ino');
    expect(err.line).toBe(2);
  });
});
