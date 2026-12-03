/**
 * Memoria compartida entre el hilo principal (circuito) y el worker de cada placa.
 *
 *   Float64 [0..39]  tensión de cada GPIO respecto a GND de la placa (NaN si se desconoce)
 *   Float64 [40]     1 si la placa tiene alimentación
 *   Int32   [0]      palabra para Atomics.wait (esperas de delay/sleep)
 *   Int32   [1+2p]   cabeza del buffer de recepción de la UART p (lo avanza el worker)
 *   Int32   [2+2p]   cola del buffer de recepción de la UART p (la avanza el hilo principal)
 *   Int32   [7]      versión del buzón de periféricos (la incrementa el hilo principal)
 *   Int32   [8], [9] cabeza y cola del anillo de red (paquetes Wi-Fi/MQTT hacia la placa)
 *   Uint8   3 × 4096 buffers circulares de recepción (UART0 = consola, UART1, UART2)
 *   Uint8   16 KB    anillo de red: tramas [longitud u16 LE][JSON UTF-8]
 *   Uint8   32 KB    buzón: longitud (Int32) + JSON con la foto de periféricos y el ambiente
 */
export const UART_BUF = 4096;
export const MAILBOX = 32 * 1024;
export const NET_BUF = 16 * 1024;
/** Índice del anillo de red (detrás de las 3 UART). */
export const NET_RING = 3;
const F64 = 48;
const I32 = 12;
const RINGS = [UART_BUF, UART_BUF, UART_BUF, NET_BUF];
const RING_BYTES = RINGS.reduce((a, b) => a + b, 0);
const ringOffset = (p: number) => RINGS.slice(0, p).reduce((a, b) => a + b, 0);
/** Índices de cabeza y cola de cada anillo en ctrl (el [7] es la versión del buzón). */
const HEAD = (p: number) => (p === NET_RING ? 8 : 1 + 2 * p);
const TAIL = (p: number) => (p === NET_RING ? 9 : 2 + 2 * p);

export interface SharedViews {
  volts: Float64Array;
  ctrl: Int32Array;
  rx: Uint8Array[];
  mailbox: Uint8Array;
  mailboxLen: Int32Array;
}

export function createShared(): SharedArrayBuffer {
  const sab = new SharedArrayBuffer(F64 * 8 + I32 * 4 + RING_BYTES + MAILBOX);
  views(sab).volts.fill(NaN);
  return sab;
}

export function views(sab: SharedArrayBuffer): SharedViews {
  return {
    volts: new Float64Array(sab, 0, F64),
    ctrl: new Int32Array(sab, F64 * 8, I32),
    rx: RINGS.map((size, p) => new Uint8Array(sab, F64 * 8 + I32 * 4 + ringOffset(p), size)),
    mailboxLen: new Int32Array(sab, F64 * 8 + I32 * 4 + RING_BYTES, 1),
    mailbox: new Uint8Array(sab, F64 * 8 + I32 * 4 + RING_BYTES + 4, MAILBOX - 4),
  };
}

/** Hilo principal: publica la foto de periféricos (se lee de forma perezosa en el worker). */
export function writeMailbox(v: SharedViews, data: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  if (bytes.length > v.mailbox.length) return false;
  v.mailbox.set(bytes);
  Atomics.store(v.mailboxLen, 0, bytes.length);
  Atomics.add(v.ctrl, 7, 1);
  return true;
}

/** Worker: lee el buzón si cambió desde la última versión. */
export function readMailbox<T>(v: SharedViews, last: { version: number; value: T }): T {
  const version = Atomics.load(v.ctrl, 7);
  if (version === last.version) return last.value;
  const len = Atomics.load(v.mailboxLen, 0);
  // La copia evita leer un buffer compartido con TextDecoder (no lo admite).
  last.value = JSON.parse(new TextDecoder().decode(v.mailbox.slice(0, len))) as T;
  last.version = version;
  return last.value;
}

/** Productor (hilo principal): añade bytes recibidos. Devuelve los que no cupieron. */
export function rxPush(v: SharedViews, port: number, bytes: ArrayLike<number>): number {
  let dropped = 0;
  const size = v.rx[port].length;
  for (let i = 0; i < bytes.length; i++) {
    const head = Atomics.load(v.ctrl, HEAD(port));
    const tail = Atomics.load(v.ctrl, TAIL(port));
    const next = (tail + 1) % size;
    if (next === head) {
      dropped++;
      continue;
    }
    v.rx[port][tail] = bytes[i] & 0xff;
    Atomics.store(v.ctrl, TAIL(port), next);
  }
  return dropped;
}

/** Consumidor (worker). */
export function rxAvailable(v: SharedViews, port: number): number {
  const head = Atomics.load(v.ctrl, HEAD(port));
  const tail = Atomics.load(v.ctrl, TAIL(port));
  const size = v.rx[port].length;
  return (tail - head + size) % size;
}

export function rxPop(v: SharedViews, port: number): number {
  const head = Atomics.load(v.ctrl, HEAD(port));
  if (head === Atomics.load(v.ctrl, TAIL(port))) return -1;
  const b = v.rx[port][head];
  Atomics.store(v.ctrl, HEAD(port), (head + 1) % v.rx[port].length);
  return b;
}

/**
 * Hilo principal: escribe un paquete de red completo (longitud + JSON) y solo entonces publica la
 * cola, así el worker nunca ve una trama a medias. Devuelve false si no cabe (se descarta).
 */
export function netPush(v: SharedViews, msg: unknown): boolean {
  const data = new TextEncoder().encode(JSON.stringify(msg));
  const ring = v.rx[NET_RING];
  const size = ring.length;
  const head = Atomics.load(v.ctrl, HEAD(NET_RING));
  let tail = Atomics.load(v.ctrl, TAIL(NET_RING));
  const free = (head - tail - 1 + size) % size;
  if (data.length + 2 > free || data.length > 0xffff) return false;
  const put = (b: number) => {
    ring[tail] = b;
    tail = (tail + 1) % size;
  };
  put(data.length & 0xff);
  put(data.length >> 8);
  for (const b of data) put(b);
  Atomics.store(v.ctrl, TAIL(NET_RING), tail);
  return true;
}

/** Worker: siguiente paquete de red, o null si no hay ninguno completo. */
export function netPop<T = unknown>(v: SharedViews): T | null {
  const ring = v.rx[NET_RING];
  const size = ring.length;
  let head = Atomics.load(v.ctrl, HEAD(NET_RING));
  const tail = Atomics.load(v.ctrl, TAIL(NET_RING));
  const avail = (tail - head + size) % size;
  if (avail < 2) return null;
  const len = ring[head] | (ring[(head + 1) % size] << 8);
  if (avail < len + 2) return null;
  head = (head + 2) % size;
  const data = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    data[i] = ring[head];
    head = (head + 1) % size;
  }
  Atomics.store(v.ctrl, HEAD(NET_RING), head);
  return JSON.parse(new TextDecoder().decode(data)) as T;
}

/* ───────── Mensajes worker ↔ hilo principal ───────── */

import type { PinRuntime } from './esp32Hal';
import type { RunResult } from './engines/micropython';
import type { DisplayFrame } from './peripherals';

export type Engine = 'micropython' | 'wasm';

export type ToWorker = {
  type: 'start';
  engine: Engine;
  code?: string;
  wasm?: Uint8Array;
  wasmUrl?: string;
  sab: SharedArrayBuffer;
};

export type FromWorker =
  | {
      type: 'batch';
      pins: [number, PinRuntime][];
      console: string;
      uart: [number, Uint8Array][];
      /** Cada cambio de GPIO con su instante (µs desde el arranque): para el analizador lógico. */
      events: [number, PinRuntime, number][];
      /** Instante de escritura (µs) de cada byte de `uart`, en el mismo orden. */
      uartTimes: [number, Float64Array][];
      /** Origen absoluto (ms, performance.timeOrigin + now) del reloj de la placa. */
      origin: number;
    }
  | { type: 'uart-config'; port: number; baud: number; tx: number; rx: number }
  | { type: 'warn'; text: string }
  | { type: 'net'; req: NetRequest }
  | { type: 'display'; id: string; frame: DisplayFrame }
  | { type: 'done'; result: RunResult };

/** Peticiones de red del firmware (worker → hilo principal). Payloads en hexadecimal. */
export type NetRequest =
  | { op: 'wifi-connect'; ssid: string; password: string }
  | { op: 'wifi-disconnect' }
  | { op: 'mqtt-connect'; h: number; clientId: string; host: string; port: number; clean: boolean; user?: string; password?: string; will?: { topic: string; payload: string; qos: 0 | 1; retain: boolean } }
  | { op: 'mqtt-sub'; h: number; topic: string; qos: 0 | 1 }
  | { op: 'mqtt-unsub'; h: number; topic: string }
  | { op: 'mqtt-pub'; h: number; topic: string; payload: string; qos: 0 | 1; retain: boolean }
  | { op: 'mqtt-disconnect'; h: number };

/** Paquetes de red hacia el firmware (hilo principal → worker, por el anillo de red). */
export type NetPacket =
  | { t: 'wifi'; ok: true; ip: string; ssid: string; rssi: number; channel: number }
  | { t: 'wifi'; ok: false; reason: 'no-ap' | 'wrong-password' | 'weak' }
  | { t: 'wifi-lost'; reason: string }
  | { t: 'rssi'; rssi: number }
  | { t: 'connack'; h: number; rc: number; sessionPresent?: boolean }
  | { t: 'suback'; h: number; topic: string; qos: number }
  | { t: 'puback'; h: number }
  | { t: 'msg'; h: number; topic: string; payload: string; qos: number; retain: boolean }
  | { t: 'mqtt-closed'; h: number; reason: string };
