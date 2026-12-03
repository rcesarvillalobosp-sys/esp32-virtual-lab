import type { Esp32Hal } from '../esp32Hal';
import { SIM_BOOT, SIM_DHT, SIM_MACHINE, SIM_NETWORK, SIM_SCHED, SIM_SSD1306, SIM_TIME, SIM_UMQTT } from './micropythonLib';

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string) => Uint8Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));

/**
 * Motor MicroPython: el intérprete oficial de MicroPython compilado a WebAssembly ejecuta el
 * programa del usuario tal cual. Solo `machine` y `time` están simulados (llaman a la HAL).
 */

type LoadMicroPython = (opts: Record<string, unknown>) => Promise<{
  registerJsModule(name: string, module: unknown): void;
  runPython(code: string): unknown;
  FS: { writeFile(path: string, data: string): void };
}>;

export interface RunResult {
  outcome: 'finished' | 'error' | 'reset';
  message?: string;
  line?: number;
}

/** Extrae la línea del programa de un traceback de MicroPython. */
export function tracebackLine(text: string): number | undefined {
  const all = [...text.matchAll(/File "<stdin>", line (\d+)/g)];
  return all.length ? Number(all[all.length - 1][1]) : undefined;
}

export async function runMicroPython(
  code: string,
  hal: Esp32Hal,
  opts: { wasmUrl?: string; stdout: (text: string) => void; loader?: () => Promise<unknown> },
): Promise<RunResult> {
  await (opts.loader ? opts.loader() : import('@micropython/micropython-webassembly-pyscript'));
  const load = (globalThis as unknown as { loadMicroPython: LoadMicroPython }).loadMicroPython;
  const decoder = new TextDecoder();
  // La salida llega byte a byte: decodificar en modo flujo para no partir caracteres UTF-8.
  const out = (b: Uint8Array | string) => {
    const text = typeof b === 'string' ? b : decoder.decode(b, { stream: true });
    if (text) opts.stdout(text);
  };
  const mp = await load({
    url: opts.wasmUrl,
    heapsize: 2 * 1024 * 1024,
    linebuffer: false,
    stdout: out,
    stderr: out,
  });

  const outLevel = (gpio: number) => {
    const p = hal.pins().get(gpio);
    return p?.mode === 'output' ? p.level : 0;
  };
  mp.registerJsModule('_hal', {
    pin_mode: (g: number, m: number) => hal.pinMode(g, m),
    digital_write: (g: number, v: number) => hal.digitalWrite(g, v),
    digital_read: (g: number) => hal.digitalRead(g),
    out_level: outLevel,
    adc_check: (g: number) => hal.adcCheck(g),
    adc_read: (g: number, bits: number, atten: number) => hal.analogRead(g, bits, atten),
    adc_uv: (g: number, atten: number) => hal.analogMilliVolts(g, atten) * 1000,
    pwm: (g: number, f: number, frac: number) => hal.pwm(g, f, frac),
    pwm_detach: (g: number) => hal.pwmDetach(g),
    sleep_us: (us: number) => hal.sleepUs(us),
    micros: () => hal.micros(),
    epoch: () => Date.now() / 1000,
    localtime: (secs: number) => {
      const d = secs < 0 ? new Date() : new Date(secs * 1000);
      return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), (d.getDay() + 6) % 7, 0];
    },
    serial_write: (s: string) => hal.serialWrite(s),
    serial_available: () => hal.serialAvailable(),
    serial_read: () => hal.serialRead(),
    uart_init: (id: number, baud: number, tx: number, rx: number) =>
      hal.uartInit(id, baud, tx < 0 ? undefined : tx, rx < 0 ? undefined : rx),
    // Los bytes llegan en hexadecimal (un 0x00 cortaría una cadena entre Python y JS).
    uart_write: (id: number, hex: string) =>
      hal.uartWrite(id, Uint8Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16))),
    uart_available: (id: number) => hal.uartAvailable(id),
    uart_read: (id: number) => hal.uartRead(id),
    i2c_init: (bus: number, sda: number, scl: number, freq: number) => hal.i2cInit(bus, sda, scl, freq),
    i2c_scan: (bus: number) => hal.i2cScan(bus).join(','),
    i2c_write: (bus: number, addr: number, hex: string) => (hal.i2cWrite(bus, addr, fromHex(hex)) ? 1 : 0),
    i2c_read: (bus: number, addr: number, n: number) => {
      const r = hal.i2cRead(bus, addr, n);
      return r ? toHex(r) : '-';
    },
    dht_read: (gpio: number, kind: string) => {
      const r = hal.dhtRead(gpio, kind === 'dht11' ? 'dht11' : 'dht22');
      return typeof r === 'string' ? `ERR:${r}` : `${r.temperature},${r.humidity}`;
    },
    pulse_in: (gpio: number, level: number, timeout: number) => hal.pulseIn(gpio, level, timeout),
    // ── Red (Wi-Fi y MQTT): payloads en hexadecimal, resultados como texto o JSON ──
    wifi_connect: (ssid: string, key: string) => hal.net.wifiConnect(String(ssid), String(key ?? '')),
    wifi_disconnect: () => hal.net.wifiDisconnect(),
    wifi_status: () => hal.net.wifiStatus(),
    wifi_info: () => JSON.stringify(hal.net.wifiInfo()),
    wifi_scan: () => JSON.stringify(hal.wifiScan()),
    csi_enable: (rate: number) => hal.csiEnable(Number(rate)),
    // "rssi,t_ms,hex" (128 bytes en hexadecimal) o "" sin conexión.
    csi_read: () => {
      const r = hal.csiRead();
      return r ? `${r.rssi},${r.tMs},${Array.from(r.buf, (b) => (b & 0xff).toString(16).padStart(2, '0')).join('')}` : '';
    },
    mqtt_connect: (json: string) => {
      const o = JSON.parse(String(json));
      const [h, rc] = hal.net.mqttConnect({ ...o, will: o.will && { ...o.will, payload: fromHex(o.will.payload) } });
      return `${h},${rc}`;
    },
    mqtt_sub: (h: number, topic: string, qos: number) => hal.net.mqttSubscribe(h, String(topic), qos ? 1 : 0),
    mqtt_unsub: (h: number, topic: string) => hal.net.mqttUnsubscribe(h, String(topic)),
    mqtt_pub: (h: number, topic: string, payloadHex: string, qos: number, retain: boolean) => hal.net.mqttPublish(h, String(topic), fromHex(String(payloadHex)), qos ? 1 : 0, !!retain),
    mqtt_check: (h: number, wait: boolean) => {
      const m = wait ? hal.net.mqttWait(h) : hal.net.mqttCheck(h);
      return m ? JSON.stringify({ topic: m.topic, payload: toHex(m.payload), retain: m.retain }) : '';
    },
    mqtt_connected: (h: number) => hal.net.mqttConnected(h),
    mqtt_disconnect: (h: number) => hal.net.mqttDisconnect(h),
  });
  mp.FS.writeFile('/_sim_sched.py', SIM_SCHED);
  mp.FS.writeFile('/_sim_network.py', SIM_NETWORK);
  mp.FS.writeFile('/_sim_umqtt.py', SIM_UMQTT);
  mp.FS.writeFile('/_sim_machine.py', SIM_MACHINE);
  mp.FS.writeFile('/_sim_time.py', SIM_TIME);
  mp.FS.writeFile('/_sim_dht.py', SIM_DHT);
  mp.FS.writeFile('/_sim_ssd1306.py', SIM_SSD1306);
  mp.runPython(SIM_BOOT);

  try {
    mp.runPython(code);
    return { outcome: 'finished' };
  } catch (err) {
    const message = String((err as Error)?.message ?? err);
    if (message.includes('SystemExit') && message.includes('reset')) return { outcome: 'reset', message };
    return { outcome: 'error', message, line: tracebackLine(message) };
  }
}
