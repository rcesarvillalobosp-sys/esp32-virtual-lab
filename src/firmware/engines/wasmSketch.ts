import type { Esp32Hal } from '../esp32Hal';
import type { RunResult } from './micropython';

/**
 * Ejecuta un sketch Arduino compilado a WebAssembly (wasm32-wasip1, modelo "reactor"):
 * llama a setup() una vez y a loop() indefinidamente, como el núcleo de Arduino-ESP32.
 * La API Arduino del sketch importa sus funciones de hardware del módulo "hal".
 */

class ExitSignal extends Error {
  constructor(public code: number) {
    super(`exit(${code})`);
  }
}

const ENOSYS = 52;

export function runWasmSketch(
  wasm: Uint8Array,
  hal: Esp32Hal,
  opts: { stdout: (text: string) => void; maxLoops?: number; shouldStop?: () => boolean },
): RunResult {
  let memory: WebAssembly.Memory | undefined;
  const mem = () => new DataView(memory!.buffer);
  const bytes = (ptr: number, len: number) => new Uint8Array(memory!.buffer, ptr, len);
  const decoder = new TextDecoder();
  const str = (ptr: number, len: number) => (len > 0 ? decoder.decode(bytes(ptr, len)) : '');
  /** Copia un texto en un búfer de C (sin el NUL; el C++ deja sitio) y devuelve su longitud. */
  const putStr = (ptr: number, cap: number, s: string) => {
    const b = new TextEncoder().encode(s).subarray(0, cap);
    bytes(ptr, b.length).set(b);
    return b.length;
  };
  /** Estados de WiFi.status() de arduino-esp32. */
  const WL = { idle: 0, 'no-ap': 1, connected: 3, 'wrong-password': 4, lost: 5, connecting: 6 } as const;
  let scan: { ssid: string; rssi: number; channel: number; open: boolean }[] = [];

  const wasi: Record<string, (...a: number[]) => number | void> = {
    fd_write(fd, iovs, n, nwritten) {
      let total = 0;
      let text = '';
      for (let i = 0; i < n; i++) {
        const p = mem().getUint32(iovs + i * 8, true);
        const l = mem().getUint32(iovs + i * 8 + 4, true);
        text += decoder.decode(bytes(p, l));
        total += l;
      }
      if (fd === 1 || fd === 2) opts.stdout(text);
      mem().setUint32(nwritten, total, true);
      return 0;
    },
    fd_close: () => 0,
    fd_seek: () => ENOSYS,
    fd_fdstat_get(_fd, buf) {
      mem().setUint8(buf, 2); // character device
      return 0;
    },
    proc_exit(code) {
      throw new ExitSignal(code);
    },
    clock_time_get(_id, _precision, out) {
      mem().setBigUint64(out, BigInt(Math.round(Date.now() * 1e6)), true);
      return 0;
    },
    random_get(buf, len) {
      crypto.getRandomValues(bytes(buf, len));
      return 0;
    },
    environ_sizes_get(count, size) {
      mem().setUint32(count, 0, true);
      mem().setUint32(size, 0, true);
      return 0;
    },
    environ_get: () => 0,
    args_sizes_get(count, size) {
      mem().setUint32(count, 0, true);
      mem().setUint32(size, 0, true);
      return 0;
    },
    args_get: () => 0,
  };
  const wasiProxy = new Proxy(wasi, { get: (t, k: string) => t[k] ?? (() => ENOSYS) });

  const halImports = {
    pin_mode: (pin: number, mode: number) => {
      const err = hal.pinMode(pin, mode);
      if (err) opts.stdout(`\n[simulador] ${err}\n`);
    },
    digital_write: (pin: number, level: number) => hal.digitalWrite(pin, level),
    digital_read: (pin: number) => hal.digitalRead(pin),
    analog_read: (pin: number, bits: number) => hal.analogRead(pin, bits, 3),
    analog_mv: (pin: number) => hal.analogMilliVolts(pin, 3),
    pwm: (pin: number, freq: number, bits: number, duty: number) => {
      const full = Math.pow(2, bits) - 1;
      const fraction = duty >= full ? 1 : duty / Math.pow(2, bits);
      const err = hal.pwm(pin, freq, fraction);
      if (err) opts.stdout(`\n[simulador] ${err}\n`);
      return err ? 0 : 1;
    },
    pwm_detach: (pin: number) => hal.pwmDetach(pin),
    delay_us: (us: number) => hal.sleepUs(us),
    micros: () => hal.micros(),
    uart_begin: (port: number, baud: number, rx: number, tx: number) => {
      const err = hal.uartInit(port, baud, tx < 0 ? undefined : tx, rx < 0 ? undefined : rx);
      if (err) opts.stdout(`\n[simulador] ${err}\n`);
      return err ? 0 : 1;
    },
    uart_write: (port: number, ptr: number, len: number) => {
      const err = hal.uartWrite(port, bytes(ptr, len).slice());
      if (err) opts.stdout(`\n[simulador] ${err}\n`);
    },
    uart_available: (port: number) => hal.uartAvailable(port),
    uart_read: (port: number) => hal.uartRead(port),
    i2c_init: (bus: number, sda: number, scl: number, freq: number) => {
      const err = hal.i2cInit(bus, sda, scl, freq);
      if (err) opts.stdout(`\n[simulador] Wire: ${err}\n`);
      return err ? 0 : 1;
    },
    i2c_write: (bus: number, addr: number, ptr: number, len: number) => (hal.i2cWrite(bus, addr, bytes(ptr, len).slice()) ? 1 : 0),
    i2c_read: (bus: number, addr: number, ptr: number, n: number) => {
      const r = hal.i2cRead(bus, addr, n);
      if (!r) return 0;
      bytes(ptr, r.length).set(r);
      return r.length;
    },
    dht_read: (gpio: number, kind: number, tPtr: number, hPtr: number) => {
      const r = hal.dhtRead(gpio, kind === 11 ? 'dht11' : 'dht22');
      if (typeof r === 'string') {
        opts.stdout(`\n[simulador] ${r}\n`);
        return 0;
      }
      mem().setFloat32(tPtr, r.temperature, true);
      mem().setFloat32(hPtr, r.humidity, true);
      return 1;
    },
    pulse_in: (gpio: number, level: number, timeout: number) => hal.pulseIn(gpio, level, timeout),

    /* ── Wi-Fi y MQTT (WiFi.h y PubSubClient, ver firmware/arduino/Net.cpp) ── */
    net_wifi_begin: (s: number, sl: number, p: number, pl: number) => hal.net.wifiConnect(str(s, sl), str(p, pl)),
    net_wifi_status: () => WL[hal.net.wifiStatus()],
    net_wifi_disconnect: () => hal.net.wifiDisconnect(),
    net_wifi_rssi: () => (hal.net.wifiStatus() === 'connected' ? Math.round(hal.net.wifiInfo().rssi) : 0),
    net_wifi_ip: (buf: number, len: number) => putStr(buf, len, hal.net.wifiInfo().ip),
    net_wifi_ssid: (buf: number, len: number) => putStr(buf, len, hal.net.wifiStatus() === 'connected' ? hal.net.wifiInfo().ssid : ''),
    net_wifi_scan: () => {
      scan = hal.wifiScan();
      return scan.length;
    },
    net_wifi_scan_item: (i: number, buf: number, len: number, rssiPtr: number, chPtr: number) => {
      const a = scan[i];
      if (!a) return 0;
      mem().setInt32(rssiPtr, Math.round(a.rssi), true);
      mem().setInt32(chPtr, a.channel, true);
      return putStr(buf, len, a.ssid);
    },
    net_csi_enable: (rate: number) => hal.csiEnable(rate),
    net_csi_read: (buf: number, cap: number, rssiPtr: number, tPtr: number) => {
      const r = hal.csiRead();
      if (!r) return 0;
      const n = Math.min(cap, r.buf.length);
      bytes(buf, n).set(new Uint8Array(r.buf.buffer, r.buf.byteOffset, n));
      mem().setInt32(rssiPtr, r.rssi, true);
      mem().setUint32(tPtr, r.tMs >>> 0, true);
      return n;
    },
    net_mqtt_connect: (...a: number[]) => {
      const [id, idl, host, hl, port, clean, user, ul, pass, pl, wt, wtl, wm, wml, wq, wr, rcPtr] = a;
      const [h, rc] = hal.net.mqttConnect({
        clientId: str(id, idl),
        host: str(host, hl),
        port,
        clean: !!clean,
        user: ul >= 0 ? str(user, ul) : undefined,
        password: ul >= 0 ? str(pass, pl) : undefined,
        will: wtl >= 0 ? { topic: str(wt, wtl), payload: bytes(wm, wml).slice(), qos: wq ? 1 : 0, retain: !!wr } : undefined,
      });
      mem().setInt32(rcPtr, rc, true);
      return h;
    },
    net_mqtt_sub: (h: number, t: number, tl: number, qos: number) => hal.net.mqttSubscribe(h, str(t, tl), qos ? 1 : 0),
    net_mqtt_unsub: (h: number, t: number, tl: number) => hal.net.mqttUnsubscribe(h, str(t, tl)),
    net_mqtt_pub: (h: number, t: number, tl: number, p: number, pl: number, qos: number, retain: number) =>
      hal.net.mqttPublish(h, str(t, tl), bytes(p, pl).slice(), qos ? 1 : 0, !!retain),
    net_mqtt_check: (h: number, tBuf: number, tCap: number, pBuf: number, pCap: number, lenPtr: number) => {
      const m = hal.net.mqttCheck(h);
      if (!m) return 0;
      const t = new TextEncoder().encode(m.topic).subarray(0, tCap);
      bytes(tBuf, t.length).set(t);
      bytes(pBuf, Math.min(pCap, m.payload.length)).set(m.payload.subarray(0, pCap));
      mem().setInt32(lenPtr, m.payload.length, true);
      return t.length;
    },
    net_mqtt_connected: (h: number) => (hal.net.mqttConnected(h) ? 1 : 0),
    net_mqtt_disconnect: (h: number) => hal.net.mqttDisconnect(h),
  };

  const module = new WebAssembly.Module(wasm as BufferSource);
  const instance = new WebAssembly.Instance(module, { hal: halImports, wasi_snapshot_preview1: wasiProxy });
  const ex = instance.exports as Record<string, unknown>;
  memory = ex.memory as WebAssembly.Memory;
  try {
    (ex._initialize as (() => void) | undefined)?.();
    (ex.sketch_setup as () => void)();
    const loop = ex.sketch_loop as () => void;
    for (let n = 0; opts.maxLoops === undefined || n < opts.maxLoops; n++) {
      loop();
      if (opts.shouldStop?.()) break;
    }
    return { outcome: 'finished' };
  } catch (err) {
    if (err instanceof ExitSignal) return { outcome: 'finished', message: `El programa terminó con exit(${err.code}).` };
    const msg = err instanceof WebAssembly.RuntimeError ? `Excepción del procesador: ${err.message}` : String((err as Error)?.message ?? err);
    return { outcome: 'error', message: msg };
  }
}
