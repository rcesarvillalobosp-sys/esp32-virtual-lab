/**
 * Gestor de ejecución del firmware (hilo principal).
 *
 * - Arranca un Web Worker por placa con su programa (MicroPython o sketch compilado).
 * - Aplica al circuito los cambios de GPIO que publica el firmware (una vez por fotograma).
 * - Devuelve al firmware las tensiones simuladas de sus pines (ADC, digitalRead).
 * - Transporta los bytes de las UART entre placas según el cableado, con el retardo de la
 *   velocidad en baudios y el modelo de canal (BER, baudios distintos, GND común).
 */
import { getDefinition } from '../core/registry';
import type { FirmwareLanguage } from '../core/types';
import type { FirmwarePin } from '../parts/esp32-devkit-v1/electrical';
import { currentSolution, getNetlist, useLab } from '../store/labStore';
import type { Diagnostic } from '../../firmware/build/prototypes';
import { defaultFirmware } from './examples';
import { linkKey, resolveLinks, type UartEndpoint } from './links';
import { createShared, rxPush, views, writeMailbox, type FromWorker, type SharedViews } from './shared';
import { buildSnapshot } from './snapshot';
import { seededRandom, uartSeconds, uartTransfer } from './uartLine';
import { emptyTrace, recordPins, recordUart, type BoardTrace } from './trace';
import { apsFor, csiLinkFor, netAttach, netDetach, netHandle } from '../net/hub';
import { pruneSteppers, resetBoardLevels, stepperInputs, trackSteppers } from '../parts/stepper/runtime';

interface Board {
  id: string;
  worker: Worker;
  v: SharedViews;
  runId: number;
  uarts: Map<number, UartEndpoint>;
  consoleBaud: number;
  /** Trazas digitales para el analizador lógico. */
  trace: BoardTrace;
  /** Origen absoluto del reloj de la placa (ms, performance.timeOrigin + now del worker): alinea placas y el modo en vivo. */
  startedAt: number;
  /** Avisos de cableado ya mostrados en la consola (uno por texto). */
  warned: Set<string>;
  /** Última foto de periféricos escrita (para no reescribir el buzón si no cambia). */
  snapshot: string;
}

const boards = new Map<string, Board>();
const pendingPins: Record<string, [number, FirmwarePin][]> = {};
let pinFrame = 0;
/** Respaldo de rAF: en una pestaña oculta los fotogramas no llegan y los GPIO no se aplicarían. */
let pinTimer = 0;
let runCounter = 0;
const linkBusyUntil = new Map<string, number>();
const linkRng = new Map<string, () => number>();
const latin1 = new TextDecoder('latin1');
const utf8 = new TextEncoder();

/** SharedArrayBuffer solo existe con aislamiento entre orígenes (cabeceras COOP/COEP). */
export const firmwareSupported = () => typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true;

export const isRunning = (id: string) => boards.has(id);

/** Traza digital de una placa en ejecución (o la de su última ejecución). */
export function boardTrace(id: string): { trace: BoardTrace; startedAt: number; uarts: { port: number; tx: number; baud: number }[] } | undefined {
  const b = boards.get(id) ?? lastBoards.get(id);
  if (!b) return undefined;
  const uarts = [{ port: 0, tx: 1, baud: b.consoleBaud }, ...[...b.uarts.values()].map((u) => ({ port: u.port, tx: u.tx, baud: u.baud }))];
  return { trace: b.trace, startedAt: b.startedAt, uarts };
}
/** Placas detenidas: se conserva su traza para poder analizarla después. */
const lastBoards = new Map<string, Board>();

const label = (id: string) => useLab.getState().doc.instances[id]?.label ?? id;

function flushPins() {
  if (pinFrame) cancelAnimationFrame(pinFrame);
  if (pinTimer) clearTimeout(pinTimer);
  pinFrame = 0;
  pinTimer = 0;
  const changes = { ...pendingPins };
  for (const k of Object.keys(pendingPins)) delete pendingPins[k];
  if (Object.keys(changes).length) useLab.getState().applyPins(changes);
}

/** SHA-256 en hexadecimal del código (misma clave que firmware/build/vitePlugin.ts). */
async function sketchHash(source: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Sketch de ejemplo precompilado al construir la versión estática (si el código no cambió). */
async function prebuilt(source: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}prebuilt/${await sketchHash(source)}.wasm`);
    if (!res.ok) return null;
    const b = new Uint8Array(await res.arrayBuffer());
    // Un alojamiento estático puede responder index.html a una ruta inexistente: se exige "\0asm".
    return b.length > 8 && b[0] === 0 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d ? b : null;
  } catch {
    return null;
  }
}

export const NO_COMPILER =
  'Esta versión publicada no incluye el compilador de Arduino: los sketches de ejemplo sin cambios se ejecutan precompilados. Para ejecutar tus cambios usa MicroPython, o ejecuta el laboratorio en tu ordenador (npm run dev), que compila con Clang.';

/** Compila un sketch: precompilado si existe; si no, en el servicio de compilación (Clang a WebAssembly). */
export async function buildArduino(source: string): Promise<{ ok: boolean; wasm?: Uint8Array; diagnostics: Diagnostic[]; log: string; ms: number }> {
  const t0 = performance.now();
  const pre = await prebuilt(source);
  if (pre) return { ok: true, wasm: pre, diagnostics: [], log: 'precompilado', ms: Math.round(performance.now() - t0) };
  const res = await fetch('/api/firmware/arduino', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  });
  if (!(res.headers.get('Content-Type') ?? '').includes('application/json')) throw new Error(NO_COMPILER);
  const body = (await res.json()) as { ok: boolean; wasm?: string; diagnostics?: Diagnostic[]; log?: string; ms?: number };
  const wasm = body.wasm ? Uint8Array.from(atob(body.wasm), (c) => c.charCodeAt(0)) : undefined;
  return { ok: body.ok, wasm, diagnostics: body.diagnostics ?? [], log: body.log ?? '', ms: body.ms ?? 0 };
}

export async function runBoard(id: string) {
  const st = useLab.getState();
  const inst = st.doc.instances[id];
  if (!inst || getDefinition(inst.type)?.electrical.model !== 'mcu-esp32') return;
  stopBoard(id, 'stopped', undefined, true);
  const src = st.doc.firmware?.[id] ?? defaultFirmware();
  const language: FirmwareLanguage = src.language;

  if (!firmwareSupported()) {
    st.patchBoard(id, { status: 'error', language, message: 'El navegador no permite memoria compartida (falta el aislamiento COOP/COEP del servidor).' });
    return;
  }
  const powered = Boolean(currentSolution().instances.get(id)?.values.powered);
  if (!powered) {
    st.patchBoard(id, { status: 'error', language, message: `${inst.label} no tiene alimentación: conecte el cable USB o alimente VIN (5 V) o 3V3.`, diagnostics: [] });
    st.appendConsole(id, `[${inst.label} sin alimentación: no arranca]`, 'sys');
    return;
  }

  const runId = ++runCounter;
  const run = { id: runId, board: id, boardLabel: inst.label, language, startedAt: Date.now() };
  let wasm: Uint8Array | undefined;
  if (language === 'arduino') {
    st.patchBoard(id, { status: 'building', language, message: 'Compilando con Clang…', diagnostics: [], line: undefined });
    try {
      const b = await buildArduino(src.arduino);
      useLab.getState().patchBoard(id, { diagnostics: b.diagnostics, buildLog: b.log });
      if (!b.ok || !b.wasm) {
        const first = b.diagnostics.find((d) => d.severity === 'error');
        useLab.getState().patchBoard(id, { status: 'error', message: first ? `Línea ${first.line}: ${first.message}` : 'Error de compilación.', line: first?.line });
        useLab.getState().addRun({ ...run, endedAt: Date.now(), outcome: 'build-error', detail: first?.message, buildMs: b.ms });
        return;
      }
      wasm = b.wasm;
      const how = b.log === 'precompilado' ? 'precompilado' : `compilado en ${b.ms} ms`;
      useLab.getState().appendConsole(id, `[${how}: ${(b.wasm.length / 1024).toFixed(1)} KB]`, 'sys');
      Object.assign(run, { buildMs: b.ms });
    } catch (err) {
      const m = (err as Error).message;
      useLab.getState().patchBoard(id, { status: 'error', message: m === NO_COMPILER ? m : `No se pudo contactar con el servicio de compilación: ${m}` });
      return;
    }
  }

  const sab = createShared();
  const v = views(sab);
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const board: Board = { id, worker, v, runId, uarts: new Map(), consoleBaud: 115200, warned: new Set(), snapshot: '', trace: emptyTrace(), startedAt: performance.timeOrigin + performance.now() };
  boards.set(id, board);
  netAttach(id, v);
  resetBoardLevels(id);
  syncVoltages();

  worker.onmessage = (e: MessageEvent<FromWorker>) => handleMessage(board, e.data);
  worker.onerror = (e) => stopBoard(id, 'error', e.message);
  useLab.getState().patchBoard(id, { status: 'running', language, message: undefined, line: undefined, startedAt: Date.now(), uarts: {} });
  useLab.getState().addRun(run);
  useLab.getState().appendConsole(id, `[${inst.label} arranca: ${language === 'micropython' ? 'MicroPython' : 'Arduino C++'}]`, 'sys');
  worker.postMessage({ type: 'start', engine: language === 'micropython' ? 'micropython' : 'wasm', code: src.micropython, wasm, sab });
}

function handleMessage(board: Board, m: FromWorker) {
  const st = useLab.getState();
  switch (m.type) {
    case 'batch': {
      if (m.pins.length) {
        (pendingPins[board.id] ??= []).push(...(m.pins as [number, FirmwarePin][]));
        if (!pinFrame) {
          pinFrame = requestAnimationFrame(flushPins);
          pinTimer = window.setTimeout(flushPins, 50);
        }
      }
      if (m.console) st.appendConsole(board.id, monitorView(board, m.console));
      for (const [port, bytes] of m.uart) transmit(board, port, bytes);
      board.startedAt = m.origin; // reloj absoluto de la placa (común a todos los hilos)
      if (m.events.length) {
        recordPins(board.trace, m.events);
        const changed = trackSteppers(board.id, m.events, stepperInputs(st.doc, getNetlist(st.doc), board.id), (id) =>
          Boolean(currentSolution().instances.get(id)?.values.powered),
        );
        if (changed.size) st.setSteppers(changed);
      }
      for (const [port, times] of m.uartTimes) {
        const bytes = m.uart.find(([p]) => p === port)?.[1];
        const baud = port === 0 ? board.consoleBaud : board.uarts.get(port)?.baud;
        if (bytes && baud) recordUart(board.trace, port, baud, bytes, times);
      }
      break;
    }
    case 'uart-config': {
      if (m.port === 0) board.consoleBaud = m.baud;
      else board.uarts.set(m.port, { board: board.id, port: m.port, baud: m.baud, tx: m.tx, rx: m.rx });
      const cur = st.boards[board.id];
      st.patchBoard(board.id, { uarts: { ...(cur?.uarts ?? {}), [m.port]: { baud: m.baud, tx: m.tx, rx: m.rx } } });
      break;
    }
    case 'display':
      st.setDisplay(m.id, m.frame);
      break;
    case 'net':
      netHandle(board.id, m.req);
      break;
    case 'warn':
      st.appendConsole(board.id, `[aviso] ${m.text}`, 'err');
      break;
    case 'done': {
      const r = m.result;
      boards.delete(board.id);
      lastBoards.set(board.id, board);
      netDetach(board.id);
      board.worker.terminate();
      flushPins();
      if (r.outcome === 'error') {
        st.appendConsole(board.id, r.message ?? 'Error', 'err');
        st.patchBoard(board.id, { status: 'error', message: firstLine(r.message), line: r.line });
      } else {
        st.appendConsole(board.id, r.outcome === 'reset' ? '[machine.reset()]' : '[el programa terminó]', 'sys');
        st.patchBoard(board.id, { status: 'finished', message: r.message });
      }
      st.updateRun(board.runId, { endedAt: Date.now(), outcome: r.outcome === 'error' ? 'error' : 'finished', detail: firstLine(r.message) });
      if (r.outcome === 'reset') void runBoard(board.id);
      break;
    }
  }
}

const firstLine = (s?: string) => s?.split('\n').filter(Boolean).pop();

/** El monitor serie interpreta los bytes a SU velocidad: si no coincide con la de la placa, basura. */
function monitorView(board: Board, text: string) {
  const mon = useLab.getState().monitorBaud;
  if (mon === board.consoleBaud) return text;
  return latin1.decode(Uint8Array.from(uartTransfer(utf8.encode(text), board.consoleBaud, mon).bytes));
}

/** Entrega los bytes transmitidos por una UART a las UART receptoras cableadas a su TX. */
function transmit(from: Board, port: number, bytes: Uint8Array) {
  const ep = from.uarts.get(port);
  if (!ep) return;
  const st = useLab.getState();
  const endpoints = [...boards.values()].flatMap((b) => [...b.uarts.values()]);
  const links = resolveLinks(st.doc, getNetlist(st.doc), endpoints).filter((l) => l.from.board === from.id && l.from.port === port);
  const now = performance.now();
  for (const link of links) {
    const prev = st.links[link.key];
    const stats = {
      from: link.from.board,
      fromPort: link.from.port,
      to: link.to.board,
      toPort: link.to.port,
      txBaud: link.from.baud,
      rxBaud: link.to.baud,
      bytesSent: (prev?.bytesSent ?? 0) + bytes.length,
      bytesReceived: prev?.bytesReceived ?? 0,
      framingErrors: prev?.framingErrors ?? 0,
      bitErrors: prev?.bitErrors ?? 0,
      ber: link.ber,
      status: link.commonGround ? ('ok' as const) : ('no-ground' as const),
      lastAt: Date.now(),
    };
    if (!link.commonGround) {
      // Sin GND común el receptor no ve niveles lógicos válidos: no recibe nada.
      st.updateLink(link.key, stats);
      continue;
    }
    let rng = linkRng.get(link.key);
    if (!rng) {
      rng = seededRandom([...link.key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7));
      linkRng.set(link.key, rng);
    }
    const r = uartTransfer(bytes, link.from.baud, link.to.baud, link.ber, rng);
    stats.bytesReceived += r.bytes.length;
    stats.framingErrors += r.framingErrors;
    stats.bitErrors += r.bitErrors;
    st.updateLink(link.key, stats);
    // Los bytes llegan cuando termina su transmisión a la velocidad del transmisor.
    const start = Math.max(now, linkBusyUntil.get(link.key) ?? 0);
    const end = start + uartSeconds(bytes.length, link.from.baud) * 1000;
    linkBusyUntil.set(link.key, end);
    const target = link.to.board;
    const toPort = link.to.port;
    setTimeout(() => {
      const b = boards.get(target);
      if (b) rxPush(b.v, toPort, r.bytes);
    }, end - now);
  }
}

/** Envía texto desde el monitor serie a la UART0 (consola) de la placa. */
export function sendSerial(id: string, text: string) {
  const b = boards.get(id);
  if (!b) return;
  rxPush(b.v, 0, utf8.encode(text));
  useLab.getState().appendConsole(id, text.replace(/\r?\n$/, ''), 'in');
}

export function stopBoard(id: string, outcome: 'stopped' | 'brownout' | 'error' = 'stopped', detail?: string, silent = false) {
  const b = boards.get(id);
  if (!b) return;
  boards.delete(id);
  lastBoards.set(id, b);
  netDetach(id);
  b.worker.terminate();
  delete pendingPins[id];
  const st = useLab.getState();
  // Detener equivale a mantener la placa en reset: los GPIO vuelven a su estado de reset.
  st.clearPins(id);
  if (!silent) {
    const msg = outcome === 'brownout' ? `Brown-out: 3V3 cayó por debajo de 2,6 V y ${label(id)} se reinicia.` : detail;
    st.patchBoard(id, { status: outcome === 'stopped' ? 'stopped' : 'error', message: msg });
    st.appendConsole(id, outcome === 'stopped' ? '[detenido]' : `[${msg}]`, outcome === 'stopped' ? 'sys' : 'err');
  }
  st.updateRun(b.runId, { endedAt: Date.now(), outcome, detail });
}

export function stopAll() {
  for (const id of [...boards.keys()]) stopBoard(id);
}

/** Escribe en la memoria compartida de cada placa las tensiones de sus GPIO. */
function syncVoltages() {
  if (!boards.size) return;
  const sim = currentSolution();
  const st = useLab.getState();
  const nl = getNetlist(st.doc);
  for (const b of boards.values()) {
    if (!st.doc.instances[b.id]) {
      stopBoard(b.id, 'stopped', 'La placa se eliminó del banco.');
      continue;
    }
    const vals = sim.instances.get(b.id)?.values;
    if (!vals || !vals.powered) {
      stopBoard(b.id, 'brownout');
      continue;
    }
    for (let g = 0; g < 40; g++) {
      const v = vals[`io${g}.v`];
      b.v.volts[g] = typeof v === 'number' ? v : NaN;
    }
    b.v.volts[40] = 1;
    const { snapshot, warnings } = buildSnapshot(st.doc, nl, sim, b.id);
    snapshot.aps = apsFor(b.id);
    snapshot.csi = csiLinkFor(b.id);
    const json = JSON.stringify(snapshot);
    if (json !== b.snapshot) {
      b.snapshot = json;
      writeMailbox(b.v, snapshot);
    }
    for (const w of warnings) {
      if (b.warned.has(w)) continue;
      b.warned.add(w);
      st.appendConsole(b.id, `[aviso] ${w}`, 'err');
    }
  }
}

useLab.subscribe((s, prev) => {
  if (s.doc !== prev.doc || s.fwPins !== prev.fwPins) {
    if (s.doc !== prev.doc) pruneSteppers(s.doc);
    syncVoltages();
    forgetUnpoweredDisplays();
  } else if (s.net.stations !== prev.net.stations) {
    syncVoltages(); // asociación o pérdida de red: cambia el enlace del CSI
  }
});

/** Una pantalla que pierde la alimentación pierde su GDDRAM: al volver arranca en negro. */
function forgetUnpoweredDisplays() {
  const st = useLab.getState();
  const ids = Object.keys(st.displays);
  if (!ids.length) return;
  const sim = currentSolution();
  const keep = Object.fromEntries(
    Object.entries(st.displays).filter(([id]) => st.doc.instances[id] && sim.instances.get(id)?.values.powered),
  );
  if (Object.keys(keep).length !== ids.length) useLab.setState({ displays: keep });
}

export { linkKey };
