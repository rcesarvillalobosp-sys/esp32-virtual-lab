/// <reference lib="webworker" />
/**
 * Worker del robot araña con firmware: la física de Rapier y el programa del ESP32 (WebAssembly)
 * en cosimulación, con el mismo reloj, sin bloquear la interfaz. Va a tiempo real: si la
 * simulación se adelanta, espera (Atomics.wait); si se queda atrás, sigue lo más rápido que puede.
 * Publica el estado del robot ~30 veces por segundo y la consola serie cada 100 ms.
 */
import { SpiderCosim } from './cosim';
import { initPhysics, type SpiderState } from './world';

export type ToCosim = { type: 'start'; wasm: Uint8Array; start: { x: number; z: number; yaw?: number } } | { type: 'pause'; paused: boolean };

export type FromCosim =
  | { type: 'state'; state: SpiderState; pulses: Record<string, (number | null)[]>; behind: number }
  | { type: 'serial'; text: string }
  | { type: 'done'; result: unknown }
  | { type: 'error'; message: string };

const post = (m: FromCosim) => (self as DedicatedWorkerGlobalScope).postMessage(m);
let paused = false;
const sleeper = new Int32Array(new SharedArrayBuffer(4));

self.onmessage = async (e: MessageEvent<ToCosim>) => {
  const m = e.data;
  if (m.type === 'pause') {
    paused = m.paused;
    return;
  }
  try {
    await initPhysics();
    let serial = '';
    let lastSerial = performance.now();
    let steps = 0;
    let t0 = performance.now();
    let behind = 0;
    let co: SpiderCosim | null = null;
    co = new SpiderCosim(
      { ...m.start, seed: 7 },
      {
        onStep: (sim) => {
          if (steps++ % 8 === 0) post({ type: 'state', state: sim.state(), pulses: co?.pulses ?? {}, behind });
        },
        pace: (simUs) => {
          // Pausa: el reloj de la simulación se detiene (y el de la pared se descuenta).
          while (paused) {
            const p0 = performance.now();
            Atomics.wait(sleeper, 0, 0, 50);
            t0 += performance.now() - p0;
          }
          const ahead = simUs / 1000 - (performance.now() - t0);
          if (ahead > 4) Atomics.wait(sleeper, 0, 0, ahead);
          behind = Math.max(0, -ahead);
          if (serial && performance.now() - lastSerial > 100) {
            post({ type: 'serial', text: serial });
            serial = '';
            lastSerial = performance.now();
          }
        },
        stdout: (s) => (serial += s),
      },
    );
    const result = co.run(m.wasm);
    post({ type: 'done', result });
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.message ?? err) });
  }
};
