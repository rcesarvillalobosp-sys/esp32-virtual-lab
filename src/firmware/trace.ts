/**
 * Trazas digitales de las placas para el analizador lógico.
 *
 * El worker de cada placa registra cada cambio de GPIO con su instante (µs desde el arranque,
 * el mismo reloj que ve el programa en micros()/ticks_us()) y la hora de escritura de cada byte
 * de UART. Aquí se guardan los últimos `RETAIN_US` y se reconstruye el nivel de un pin en
 * cualquier instante:
 *  - salida: el nivel escrito; PWM: la onda cuadrada del LEDC (frecuencia y ciclo reales, con
 *    la fase contada desde que se configuró); entrada: alta impedancia ("Z");
 *  - TX de una UART: tramas 8N1 a la velocidad configurada, una tras otra desde la hora de
 *    escritura (como la FIFO de transmisión), con la línea en reposo a nivel alto.
 * Funciones puras y deterministas: se prueban sin navegador.
 */
import type { PinRuntime } from './esp32Hal';

export const RETAIN_US = 10_000_000;

export interface PinTrace {
  /** Instantes (µs) y estados, en orden. */
  t: number[];
  s: PinRuntime[];
}

export interface UartTrace {
  baud: number;
  /** Inicio (µs) de cada trama y su byte. */
  start: number[];
  byte: number[];
  /** Fin de la última trama: la siguiente no puede empezar antes. */
  busyUntil: number;
}

export interface BoardTrace {
  pins: Map<number, PinTrace>;
  uarts: Map<number, UartTrace>;
  /** Último instante conocido (µs) de esta placa. */
  now: number;
}

export const emptyTrace = (): BoardTrace => ({ pins: new Map(), uarts: new Map(), now: 0 });

function prune<T extends { t: number[] }>(tr: T, before: number, extra: unknown[][]) {
  // Se conserva el último evento anterior a la ventana: define el nivel al principio.
  let k = 0;
  while (k + 1 < tr.t.length && tr.t[k + 1] < before) k++;
  if (k > 0) {
    tr.t.splice(0, k);
    for (const arr of extra) arr.splice(0, k);
  }
}

export function recordPins(tr: BoardTrace, events: [number, PinRuntime, number][]) {
  for (const [g, s, t] of events) {
    let p = tr.pins.get(g);
    if (!p) tr.pins.set(g, (p = { t: [], s: [] }));
    p.t.push(t);
    p.s.push(s);
    if (t > tr.now) tr.now = t;
  }
  const before = tr.now - RETAIN_US;
  for (const p of tr.pins.values()) prune(p, before, [p.s]);
}

/** Añade bytes escritos en una UART. Duración de una trama 8N1: 10 bits / baudios. */
export function recordUart(tr: BoardTrace, port: number, baud: number, bytes: ArrayLike<number>, times: ArrayLike<number>) {
  let u = tr.uarts.get(port);
  if (!u || u.baud !== baud) tr.uarts.set(port, (u = { baud, start: [], byte: [], busyUntil: 0 }));
  const frame = 10e6 / baud;
  for (let k = 0; k < bytes.length; k++) {
    const s = Math.max(times[k], u.busyUntil);
    u.start.push(s);
    u.byte.push(bytes[k]);
    u.busyUntil = s + frame;
    if (u.busyUntil > tr.now) tr.now = u.busyUntil;
  }
  const before = tr.now - RETAIN_US;
  let k = 0;
  while (k < u.start.length && u.start[k] + frame < before) k++;
  if (k) {
    u.start.splice(0, k);
    u.byte.splice(0, k);
  }
}

/** Índice del último elemento ≤ t (búsqueda binaria), o −1. */
export function lastAtOrBefore(ts: number[], t: number) {
  let lo = 0;
  let hi = ts.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ts[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** Nivel: 0, 1 o 2 (alta impedancia / sin datos). */
export type Level = 0 | 1 | 2;

export function pinLevelAt(p: PinTrace, t: number): Level {
  const k = lastAtOrBefore(p.t, t);
  if (k < 0) return 2;
  const s = p.s[k];
  if (s.mode === 'output') return s.level;
  if (s.mode === 'pwm') {
    if (s.duty <= 0) return 0;
    if (s.duty >= 1) return 1;
    const ph = (((t - p.t[k]) * 1e-6 * s.freq) % 1 + 1) % 1;
    return ph < s.duty ? 1 : 0;
  }
  return 2;
}

export function uartLevelAt(u: UartTrace, t: number): Level {
  const k = lastAtOrBefore(u.start, t);
  if (k < 0) return 1;
  const bit = Math.floor(((t - u.start[k]) * u.baud) / 1e6);
  if (bit >= 10) return 1; // reposo
  if (bit === 0) return 0; // bit de arranque
  if (bit === 9) return 1; // bit de parada
  return ((u.byte[k] >> (bit - 1)) & 1) as Level;
}

/** Fuente de un canal del analizador. */
export type ChannelSource =
  | { kind: 'pin'; trace: PinTrace; label: string }
  | { kind: 'uart'; trace: UartTrace; label: string }
  | { kind: 'static'; level: Level; label: string }
  | { kind: 'none'; label: string };

export const levelAt = (src: ChannelSource, t: number): Level =>
  src.kind === 'pin' ? pinLevelAt(src.trace, t) : src.kind === 'uart' ? uartLevelAt(src.trace, t) : src.kind === 'static' ? src.level : 2;

/**
 * Muestrea un canal en `cols` columnas entre t0 y t1. Cada columna: 0, 1, 2 (Z) o 3 (hubo
 * flancos dentro de la columna). Se muestrean 8 puntos por columna además de los flancos
 * exactos de las salidas.
 */
export function sampleColumns(src: ChannelSource, t0: number, t1: number, cols: number): Uint8Array {
  const out = new Uint8Array(cols);
  const dt = (t1 - t0) / cols;
  for (let c = 0; c < cols; c++) {
    const a = t0 + c * dt;
    const first = levelAt(src, a);
    let mixed = false;
    for (let k = 1; k <= 8 && !mixed; k++) if (levelAt(src, a + (k * dt) / 8.0001) !== first) mixed = true;
    if (!mixed && src.kind === 'pin') {
      // un pulso más corto que la octava parte de la columna también cuenta
      const i0 = lastAtOrBefore(src.trace.t, a);
      let i1 = lastAtOrBefore(src.trace.t, a + dt);
      while (i1 > i0 && src.trace.t[i1] >= a + dt) i1--; // columna semiabierta [a, a + dt)
      if (i1 > i0) mixed = true;
    }
    out[c] = mixed ? 3 : first;
  }
  return out;
}

/** Flancos de subida/bajada de un canal en [t0, t1] (resolución `step`). */
export function measureChannel(src: ChannelSource, t0: number, t1: number, step: number) {
  const rises: number[] = [];
  const falls: number[] = [];
  let prev = levelAt(src, t0);
  for (let t = t0 + step; t <= t1; t += step) {
    const v = levelAt(src, t);
    if (prev === 0 && v === 1) rises.push(t);
    if (prev === 1 && v === 0) falls.push(t);
    if (v !== 2) prev = v;
  }
  if (rises.length < 2) return { edges: rises.length + falls.length };
  const period = (rises.at(-1)! - rises[0]) / (rises.length - 1);
  const f = falls.find((x) => x > rises[0]);
  return { edges: rises.length + falls.length, freq: 1e6 / period, duty: f !== undefined ? (f - rises[0]) / period : undefined };
}

/** Bytes de UART cuya trama cae dentro de [t0, t1], para rotularlos en la pantalla. */
export function uartFrames(u: UartTrace, t0: number, t1: number) {
  const frame = 10e6 / u.baud;
  const out: { start: number; end: number; byte: number }[] = [];
  let k = Math.max(0, lastAtOrBefore(u.start, t0));
  for (; k < u.start.length && u.start[k] <= t1; k++) if (u.start[k] + frame >= t0) out.push({ start: u.start[k], end: u.start[k] + frame, byte: u.byte[k] });
  return out;
}

/**
 * Medida exacta de un pin a partir de sus eventos (sin muestrear, así no hay alias):
 * en PWM, la frecuencia y el ciclo programados; si no, flancos de las salidas en la ventana.
 */
export function measurePin(p: PinTrace, t0: number, t1: number): { pwm?: { freq: number; duty: number }; edges: number; freq?: number; duty?: number } {
  const k = lastAtOrBefore(p.t, t1);
  const last = k >= 0 ? p.s[k] : undefined;
  if (last?.mode === 'pwm' && last.duty > 0 && last.duty < 1) return { pwm: { freq: last.freq, duty: last.duty }, edges: 0 };
  const rises: number[] = [];
  const falls: number[] = [];
  let prev = pinLevelAt(p, t0);
  for (let i = Math.max(0, lastAtOrBefore(p.t, t0) + 1); i < p.t.length && p.t[i] <= t1; i++) {
    const s = p.s[i];
    const v = s.mode === 'output' ? s.level : 2;
    if (prev === 0 && v === 1) rises.push(p.t[i]);
    if (prev === 1 && v === 0) falls.push(p.t[i]);
    if (v !== 2) prev = v;
  }
  const edges = rises.length + falls.length;
  if (rises.length < 2) return { edges };
  const period = (rises.at(-1)! - rises[0]) / (rises.length - 1);
  const f = falls.find((x) => x > rises[0]);
  return { edges, freq: 1e6 / period, duty: f !== undefined ? (f - rises[0]) / period : undefined };
}

/**
 * Último flanco de disparo en o antes de t (µs, reloj de la placa): subida de una salida,
 * comienzo de periodo de un PWM o bit de arranque de una trama UART. undefined si no hay.
 */
export function lastTriggerBefore(src: ChannelSource, t: number): number | undefined {
  if (src.kind === 'uart') {
    const k = lastAtOrBefore(src.trace.start, t);
    return k >= 0 ? src.trace.start[k] : undefined;
  }
  if (src.kind !== 'pin') return undefined;
  const p = src.trace;
  for (let k = lastAtOrBefore(p.t, t); k >= 0; k--) {
    const s = p.s[k];
    if (s.mode === 'pwm' && s.duty > 0 && s.duty < 1) {
      const n = Math.floor((t - p.t[k]) * 1e-6 * s.freq);
      return p.t[k] + (n * 1e6) / s.freq;
    }
    if (s.mode === 'output' && s.level === 1 && k > 0) {
      const prev = p.s[k - 1];
      if (prev.mode === 'output' && prev.level === 0) return p.t[k];
    }
  }
  return undefined;
}
