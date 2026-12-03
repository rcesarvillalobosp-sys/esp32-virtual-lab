/// <reference lib="webworker" />
/**
 * Worker de captura del osciloscopio: el análisis transitorio puede tardar decenas o cientos de
 * milisegundos, así que se ejecuta fuera del hilo de la interfaz.
 */
import type { CircuitDoc } from '../core/types';
import { registerInstalledParts } from '../parts/definitions';
import { ELECTRICAL_MODELS } from '../parts/electrical';
import { captureScope, type FirmwarePins, type ScopeCapture } from './scope';

registerInstalledParts();

export interface CaptureRequest {
  seq: number;
  id: string;
  doc: CircuitDoc;
  pins: FirmwarePins;
}

export type CaptureReply = { seq: number; id: string; capture?: ScopeCapture; error?: string };

self.onmessage = (e: MessageEvent<CaptureRequest>) => {
  const { seq, id, doc, pins } = e.data;
  try {
    const capture = captureScope(doc, pins, id, ELECTRICAL_MODELS);
    const transfer = capture.traces.flatMap((t) => [t.min.buffer, t.max.buffer]) as ArrayBuffer[];
    (self as DedicatedWorkerGlobalScope).postMessage({ seq, id, capture } satisfies CaptureReply, transfer);
  } catch (err) {
    (self as DedicatedWorkerGlobalScope).postMessage({ seq, id, error: (err as Error).message } satisfies CaptureReply);
  }
};
