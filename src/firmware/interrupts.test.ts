import { describe, expect, it } from 'vitest';
import { compileArduino } from '../../firmware/build/arduinoBuild';
import { createEsp32Hal, type IoPort } from './esp32Hal';
import { runMicroPython } from './engines/micropython';
import { runWasmSketch } from './engines/wasmSketch';
import { EMPTY_SNAPSHOT } from './peripherals';
import { PWM_DAC_PY } from './examplesSignals';

/** Puerto con reloj simulado y una señal cuadrada de 100 Hz en GPIO4. */
function bench(budgetUs: number) {
  let t = 0;
  const out: string[] = [];
  const port: IoPort = {
    voltage: (g) => (g === 4 ? ((t / 1e6) * 100) % 1 < 0.5 ? 3.3 : 0 : NaN),
    setPin: () => {},
    sleep: (us) => {
      t += us;
      if (t > budgetUs) throw new Error('__fin__');
    },
    now: () => t,
    serialOut: (s) => out.push(s),
    serialAvailable: () => 0,
    serialRead: () => -1,
    warn: (w) => out.push(`[aviso] ${w}\n`),
    uartConfig: () => {},
    uartWrite: () => {},
    uartAvailable: () => 0,
    uartRead: () => -1,
    peripherals: () => EMPTY_SNAPSHOT,
    display: () => {},
  };
  return { hal: createEsp32Hal(port), out, text: () => out.join('') };
}

describe('interrupciones y temporizadores', () => {
  it('MicroPython: Timer periódico y Pin.irq por flanco de subida', async () => {
    const out: string[] = [];
    const b2 = bench(5_000_000);
    await runMicroPython(
      `from machine import Pin, Timer
import time
n = 0
edges = 0
def tick(t):
    global n
    n += 1
def on_edge(p):
    global edges
    edges += 1
tim = Timer(0)
tim.init(period=10, mode=Timer.PERIODIC, callback=tick)
Pin(4, Pin.IN).irq(handler=on_edge, trigger=Pin.IRQ_RISING)
time.sleep_ms(1000)
tim.deinit()
print("timer", n, "flancos", edges)
once = []
Timer(1, mode=Timer.ONE_SHOT, period=50, callback=lambda t: once.append(time.ticks_ms()))
time.sleep_ms(200)
print("unico", len(once))`,
      b2.hal,
      { stdout: (s) => out.push(s) },
    );
    const text = out.join('');
    const m = /timer (\d+) flancos (\d+)/.exec(text);
    expect(m, text).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(99);
    expect(Number(m![1])).toBeLessThanOrEqual(100);
    expect(Number(m![2])).toBeGreaterThanOrEqual(99);
    expect(Number(m![2])).toBeLessThanOrEqual(101);
    expect(text).toContain('unico 1');
  });

  it('Arduino: attachInterrupt y timerAlarm (API 3.x)', async () => {
    const build = await compileArduino(`
volatile int ticks = 0;
volatile int edges = 0;
hw_timer_t* tim = nullptr;
void IRAM_ATTR onTimer() { ticks++; }
void IRAM_ATTR onEdge() { edges++; }
void setup() {
  Serial.begin(115200);
  pinMode(4, INPUT);
  attachInterrupt(digitalPinToInterrupt(4), onEdge, FALLING);
  tim = timerBegin(1000000);          // 1 MHz
  timerAttachInterrupt(tim, &onTimer);
  timerAlarm(tim, 5000, true, 0);     // cada 5 ms
  delay(1000);
  noInterrupts();
  int t = ticks, e = edges;
  interrupts();
  Serial.printf("timer %d flancos %d\\n", t, e);
  timerEnd(tim);
}
void loop() { delay(1000); }
`);
    expect(build.ok, build.log).toBe(true);
    const b = bench(1_500_000);
    try {
      runWasmSketch(build.wasm!, b.hal, { stdout: (s) => b.out.push(s), maxLoops: 1 });
    } catch {
      /* fin del presupuesto de tiempo */
    }
    const m = /timer (\d+) flancos (\d+)/.exec(b.text());
    expect(m, b.text()).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(199);
    expect(Number(m![1])).toBeLessThanOrEqual(200);
    expect(Number(m![2])).toBeGreaterThanOrEqual(99);
    expect(Number(m![2])).toBeLessThanOrEqual(101);
  });

  it('el firmware del DAC por PWM recorre la senoidal desde la interrupción', async () => {
    let t = 0;
    const out: string[] = [];
    const duties: number[] = [];
    const uart: number[] = [];
    const port: IoPort = {
      voltage: () => 1.65,
      setPin: (g, s) => {
        if (g === 25 && s.mode === 'pwm') duties.push(s.duty);
      },
      sleep: (us) => {
        t += us;
        if (t > 2_100_000) throw new Error('__fin__');
      },
      now: () => t,
      serialOut: (s) => out.push(s),
      serialAvailable: () => 0,
      serialRead: () => -1,
      warn: (w) => out.push(`[aviso] ${w}\n`),
      uartConfig: () => {},
      uartWrite: (_p, b) => uart.push(...b),
      uartAvailable: () => 0,
      uartRead: () => -1,
      peripherals: () => EMPTY_SNAPSHOT,
      display: () => {},
    };
    await runMicroPython(PWM_DAC_PY, createEsp32Hal(port), { stdout: (s) => out.push(s) });
    const text = out.join('');
    expect(text).toContain('t_ms,consigna_V,vout_V,error_mV,duty_pct');
    // ≈ 100 actualizaciones por segundo durante 2 s
    expect(duties.length).toBeGreaterThan(190);
    expect(Math.max(...duties)).toBeGreaterThan(0.8); // (1,65 + 1,2) / 3,3 ≈ 0,86 en el pico
    expect(Math.min(...duties)).toBeLessThan(0.5);
    expect(new TextDecoder().decode(Uint8Array.from(uart))).toMatch(/^\d+,[\d.]+,1\.650/);
    expect(text).not.toContain('[aviso]');
  });
});
