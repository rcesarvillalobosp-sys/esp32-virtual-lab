/**
 * Cliente del worker de captura (hilo principal). Cada osciloscopio del banco vuelve a capturar
 * cuando cambia el circuito o el estado del firmware (con un pequeño retardo para agrupar
 * cambios). La captura depende solo del documento y del estado de los GPIO, así que no hace falta
 * refrescarla si no cambian.
 */
import { useLab } from '../store/labStore';
import type { CaptureReply, CaptureRequest } from './scopeWorker';

const DEBOUNCE_MS = 150;

let worker: Worker | null = null;
let seq = 0;
const inflight = new Map<string, number>();
const pending = new Set<string>();
let timer = 0;

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./scopeWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<CaptureReply>) => {
    const { id, capture, error, seq: s } = e.data;
    if (inflight.get(id) !== s) return;
    inflight.delete(id);
    const st = useLab.getState();
    if (capture) st.setCapture(id, capture);
    if (error) st.notify(`Osciloscopio: ${error}`, 'warning');
    st.setScopeBusy(id, false);
    if (pending.delete(id)) request(id);
  };
  return worker;
}

const scopeIds = () => {
  const doc = useLab.getState().doc;
  return doc.order.filter((id) => doc.instances[id]?.type === 'oscilloscope');
};

/** Pide una captura; si ya hay una en curso para ese osciloscopio, se repite al terminar. */
export function request(id: string) {
  if (inflight.has(id)) {
    pending.add(id);
    return;
  }
  const st = useLab.getState();
  if (!st.doc.instances[id]) return;
  const msg: CaptureRequest = { seq: ++seq, id, doc: st.doc, pins: st.fwPins };
  inflight.set(id, msg.seq);
  st.setScopeBusy(id, true);
  ensureWorker().postMessage(msg);
}

function schedule() {
  // Limitación, no rebote: con firmware cambiando GPIO cada pocos ms un rebote no dispararía nunca.
  if (timer) return;
  timer = window.setTimeout(() => {
    timer = 0;
    for (const id of scopeIds()) request(id);
  }, DEBOUNCE_MS);
}

useLab.subscribe((s, prev) => {
  if (s.doc !== prev.doc || s.fwPins !== prev.fwPins) {
    if (s.drag) return; // durante el arrastre no se recalcula
    if (scopeIds().length) schedule();
  }
});

// Captura inicial (proyecto restaurado con un osciloscopio ya colocado).
schedule();
