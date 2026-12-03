/// <reference lib="webworker" />
/**
 * Worker de una placa ESP32: ejecuta su firmware (MicroPython o sketch compilado) sin
 * bloquear la interfaz. Las esperas usan Atomics.wait; las tensiones del circuito y los bytes
 * recibidos por UART llegan por memoria compartida; el resto se envía en lotes cada ~15 ms.
 */
import mpWasmUrl from '@micropython/micropython-webassembly-pyscript/micropython.wasm?url';
import { runMicroPython } from './engines/micropython';
import { runWasmSketch } from './engines/wasmSketch';
import { createEsp32Hal, type IoPort, type PinRuntime } from './esp32Hal';
import { EMPTY_SNAPSHOT, type DisplayFrame } from './peripherals';
import { netPop, readMailbox, rxAvailable, rxPop, views, type FromWorker, type NetPacket, type ToWorker } from './shared';

const utf8 = new TextEncoder();
const post = (m: FromWorker, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  if (e.data.type !== 'start') return;
  const { engine, code, wasm, sab } = e.data;
  const v = views(sab);
  const t0 = performance.now();
  const pins = new Map<number, PinRuntime>();
  const uartOut = new Map<number, number[]>();
  const uartTimes = new Map<number, number[]>();
  /** Registro de cambios de GPIO con su instante; se limita para no saturar el hilo principal. */
  let events: [number, PinRuntime, number][] = [];
  const MAX_EVENTS = 20_000;
  let consoleText = '';
  const mailbox = { version: -1, value: EMPTY_SNAPSHOT };
  const lastDisplay = new Map<string, number>();
  const pendingDisplay = new Map<string, DisplayFrame>();
  let lastFlush = performance.now();

  const flush = () => {
    lastFlush = performance.now();
    for (const [id, frame] of pendingDisplay) {
      lastDisplay.set(id, lastFlush);
      post({ type: 'display', id, frame: { ...frame, ram: frame.ram.slice() } });
    }
    pendingDisplay.clear();
    if (!pins.size && !consoleText && !uartOut.size && !events.length) return;
    const uart: [number, Uint8Array][] = [...uartOut].map(([p, b]) => [p, Uint8Array.from(b)]);
    const times: [number, Float64Array][] = [...uartTimes].map(([p, t]) => [p, Float64Array.from(t)]);
    post({ type: 'batch', pins: [...pins], console: consoleText, uart, events, uartTimes: times, origin: performance.timeOrigin + t0 }, [...uart.map(([, b]) => b.buffer), ...times.map(([, t]) => t.buffer)]);
    pins.clear();
    uartOut.clear();
    uartTimes.clear();
    events = [];
    consoleText = '';
  };
  const maybeFlush = () => {
    if (performance.now() - lastFlush > 15) flush();
  };

  const port: IoPort = {
    voltage: (g) => (v.volts[40] === 1 ? v.volts[g] : NaN),
    setPin: (g, s) => {
      pins.set(g, s);
      if (events.length < MAX_EVENTS) events.push([g, s, port.now()]);
      maybeFlush();
    },
    sleep: (us) => {
      flush();
      if (us > 0) Atomics.wait(v.ctrl, 0, 0, us / 1000);
    },
    now: () => (performance.now() - t0) * 1000,
    serialOut: (t) => {
      consoleText += t;
      // La consola es la UART0 (TX = GPIO1): también se registra para el analizador.
      const q = uartOut.get(0) ?? [];
      const tq = uartTimes.get(0) ?? [];
      const now = port.now();
      for (const b of utf8.encode(t)) {
        q.push(b);
        tq.push(now);
      }
      uartOut.set(0, q);
      uartTimes.set(0, tq);
      maybeFlush();
    },
    serialAvailable: () => rxAvailable(v, 0),
    serialRead: () => rxPop(v, 0),
    warn: (text) => post({ type: 'warn', text }),
    uartConfig: (p, baud, tx, rx) => post({ type: 'uart-config', port: p, baud, tx, rx }),
    uartWrite: (p, bytes) => {
      const q = uartOut.get(p) ?? [];
      const tq = uartTimes.get(p) ?? [];
      const t = port.now();
      for (const b of bytes) {
        q.push(b);
        tq.push(t);
      }
      uartOut.set(p, q);
      uartTimes.set(p, tq);
      maybeFlush();
    },
    uartAvailable: (p) => rxAvailable(v, p),
    uartRead: (p) => rxPop(v, p),
    peripherals: () => readMailbox(v, mailbox),
    netSend: (req) => {
      flush();
      post({ type: 'net', req });
    },
    netRecv: () => netPop<NetPacket>(v),
    display: (id, frame) => {
      // Se envía como mucho ~30 veces por segundo por pantalla.
      const now = performance.now();
      if (now - (lastDisplay.get(id) ?? 0) < 33) {
        pendingDisplay.set(id, frame);
        return;
      }
      lastDisplay.set(id, now);
      pendingDisplay.delete(id);
      post({ type: 'display', id, frame: { ...frame, ram: frame.ram.slice() } });
    },
  };
  const hal = createEsp32Hal(port);

  try {
    const result =
      engine === 'micropython'
        ? await runMicroPython(code ?? '', hal, { wasmUrl: mpWasmUrl, stdout: port.serialOut })
        : runWasmSketch(wasm!, hal, {
            stdout: port.serialOut,
            shouldStop: () => {
              maybeFlush();
              return false;
            },
          });
    flush();
    post({ type: 'done', result });
  } catch (err) {
    flush();
    post({ type: 'done', result: { outcome: 'error', message: String((err as Error)?.message ?? err) } });
  }
};
