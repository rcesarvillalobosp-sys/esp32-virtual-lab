/**
 * Conexión con una placa real por USB (Web Serial, Chrome/Edge de escritorio). El navegador pide
 * permiso al usuario para cada puerto: no se abre nada sin su elección en el diálogo del sistema.
 * Mantiene un registro de líneas y avisa a los oyentes (la interfaz) en cada cambio.
 */
import { encode, parse, splitLines, type BridgeCommand, type BridgeReply } from './bridge';

/* Tipos mínimos de la API Web Serial (no están en lib.dom de TypeScript). */
interface SerialPortLike {
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo?(): { usbVendorId?: number; usbProductId?: number };
}
interface SerialLike {
  requestPort(o?: unknown): Promise<SerialPortLike>;
}

export const serialSupported = () => typeof navigator !== 'undefined' && 'serial' in navigator && typeof window !== 'undefined' && window.isSecureContext;

export interface HwLine {
  id: number;
  dir: 'in' | 'out' | 'sys';
  text: string;
  at: number;
}

export interface HwState {
  connected: boolean;
  baud: number;
  info: string;
  lines: HwLine[];
  bridge: { version: number; platform: string } | null;
  lastReply: BridgeReply | null;
  error: string;
}

let state: HwState = { connected: false, baud: 115200, info: '', lines: [], bridge: null, lastReply: null, error: '' };
const listeners = new Set<() => void>();
let port: SerialPortLike | null = null;
let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
let seq = 0;
let rest = '';
const enc = new TextEncoder();

function set(patch: Partial<HwState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
function addLine(dir: HwLine['dir'], text: string) {
  set({ lines: [...state.lines, { id: ++seq, dir, text, at: Date.now() }].slice(-400) });
}

export const hw = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },

  /** Abre el diálogo del navegador para elegir el puerto (debe llamarse desde un clic). */
  async connect(baud: number) {
    if (!serialSupported()) return set({ error: 'Este navegador no tiene Web Serial (use Chrome o Edge de escritorio, con https o localhost).' });
    try {
      const serial = (navigator as unknown as { serial: SerialLike }).serial;
      port = await serial.requestPort({ filters: [] });
      await port.open({ baudRate: baud });
      const i = port.getInfo?.() ?? {};
      const vid = i.usbVendorId?.toString(16).padStart(4, '0');
      const chip = vid === '10c4' ? 'CP210x' : vid === '1a86' ? 'CH340' : vid === '303a' ? 'USB nativo de Espressif' : vid === '0403' ? 'FTDI' : 'puerto serie';
      set({ connected: true, baud, info: `${chip}${vid ? ` (VID ${vid})` : ''}`, error: '', bridge: null });
      addLine('sys', `[conectado a ${baud} baudios: ${chip}]`);
      void readLoop();
    } catch (e) {
      const msg = (e as Error).name === 'NotFoundError' ? 'No se eligió ningún puerto.' : (e as Error).message;
      set({ error: msg });
    }
  },

  async disconnect() {
    try {
      await reader?.cancel();
    } catch {
      /* ya cerrado */
    }
    try {
      await port?.close();
    } catch {
      /* ya cerrado */
    }
    port = null;
    reader = null;
    set({ connected: false, bridge: null });
    addLine('sys', '[desconectado]');
  },

  async write(text: string, echo = true) {
    if (!port?.writable) return;
    const w = port.writable.getWriter();
    try {
      await w.write(enc.encode(text));
      if (echo) addLine('out', text.replace(/\r?\n$/, ''));
    } finally {
      w.releaseLock();
    }
  },

  send(c: BridgeCommand, echo = true) {
    return hw.write(encode(c), echo);
  },

  clear() {
    set({ lines: [] });
  },
};

async function readLoop() {
  const dec = new TextDecoder();
  while (port?.readable) {
    reader = port.readable.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        rest += dec.decode(value, { stream: true });
        const r = splitLines(rest);
        rest = r.rest;
        for (const line of r.lines) {
          addLine('in', line);
          const p = parse(line);
          if (p.kind === 'hello') set({ bridge: { version: p.version, platform: p.platform } });
          if (p.kind !== 'other') set({ lastReply: p });
        }
      }
    } catch (e) {
      addLine('sys', `[error de lectura: ${(e as Error).message}]`);
      break;
    } finally {
      reader?.releaseLock();
    }
  }
  if (state.connected) set({ connected: false, bridge: null });
}
