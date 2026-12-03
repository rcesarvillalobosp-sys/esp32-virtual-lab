/**
 * Fuentes de los canales del analizador lógico: para cada borne D0–D7 se busca en su nodo
 * eléctrico un GPIO de alguna placa con firmware (su traza de eventos) o el TX de una UART (sus
 * tramas). Si no hay ninguno, el canal muestra el nivel en continua del circuito.
 */
import type { Netlist } from '../core/netlist';
import { terminalKey, type CircuitDoc } from '../core/types';
import { pinIdForGpio } from '../parts/esp32-devkit-v1/electrical';
import { LA_CHANNELS, LA_THRESHOLD } from '../parts/logic-analyzer/definition';
import type { SimResult } from '../sim/simulate';
import type { BoardTrace, ChannelSource } from '../firmware/trace';

export interface TraceRef {
  trace: BoardTrace;
  /** Origen absoluto (ms) del reloj de la placa. */
  startedAt: number;
  uarts: { port: number; tx: number; baud: number }[];
}

/** Fuente de un canal con el desfase (µs) que lleva su reloj al de referencia. */
export interface ResolvedChannel {
  src: ChannelSource;
  /** Tiempo de referencia = tiempo de la placa + offset. */
  offset: number;
  board?: string;
}

export function resolveChannels(
  doc: CircuitDoc,
  nl: Netlist,
  sim: SimResult,
  analyzer: string,
  traceOf: (board: string) => TraceRef | undefined,
): { channels: ResolvedChannel[]; refStart: number } {
  const boards = doc.order.filter((id) => doc.instances[id]?.type === 'esp32-devkit-v1');
  const refs = new Map(boards.map((b) => [b, traceOf(b)] as const));
  const starts = [...refs.values()].filter(Boolean).map((r) => r!.startedAt);
  const refStart = starts.length ? Math.min(...starts) : 0;
  const gndNet = nl.netOf.get(terminalKey({ instance: analyzer, pin: 'gnd' }));
  const vGnd = gndNet ? (sim.netVoltage.get(gndNet) ?? 0) : 0;

  const channels: ResolvedChannel[] = [];
  for (let k = 0; k < LA_CHANNELS; k++) {
    const net = nl.netOf.get(terminalKey({ instance: analyzer, pin: `d${k}` }));
    const n = net ? nl.netById.get(net) : undefined;
    const wired = !!n && n.componentTerminals.some((t) => t.instance !== analyzer);
    if (!wired || !net) {
      channels.push({ src: { kind: 'none', label: 'sin conectar' }, offset: 0 });
      continue;
    }
    let found: ResolvedChannel | undefined;
    for (const b of boards) {
      const r = refs.get(b);
      if (!r) continue;
      const label = doc.instances[b].label;
      const offset = (r.startedAt - refStart) * 1000;
      for (let g = 0; g < 40 && !found; g++) {
        const pid = pinIdForGpio(g);
        if (!pid || nl.netOf.get(`${b}/${pid}`) !== net) continue;
        const u = r.uarts.find((x) => x.tx === g);
        const ut = u ? r.trace.uarts.get(u.port) : undefined;
        if (u && ut) found = { src: { kind: 'uart', trace: ut, label: `${label} GPIO${g} · TX${u.port} ${u.baud} bd` }, offset, board: b };
        else {
          const pt = r.trace.pins.get(g);
          if (pt) found = { src: { kind: 'pin', trace: pt, label: `${label} GPIO${g}` }, offset, board: b };
        }
      }
      if (found) break;
    }
    if (!found) {
      const v = (sim.netVoltage.get(net) ?? NaN) - vGnd;
      const level = Number.isFinite(v) ? (v >= LA_THRESHOLD ? 1 : 0) : 2;
      found = { src: { kind: 'static', level, label: Number.isFinite(v) ? `nivel en continua (${v.toFixed(2).replace('.', ',')} V)` : 'sin datos' }, offset: 0 };
    }
    channels.push(found);
  }
  return { channels, refStart };
}

/** Último instante con datos (µs, reloj de referencia). */
export function latestTime(channels: ResolvedChannel[]) {
  let t = 0;
  for (const c of channels) {
    if (c.src.kind === 'pin' || c.src.kind === 'uart') {
      const tr = c.src.trace;
      const last = c.src.kind === 'pin' ? (tr as { t: number[] }).t.at(-1) : (tr as { busyUntil: number }).busyUntil;
      if (last !== undefined) t = Math.max(t, last + c.offset);
    }
  }
  return t;
}
