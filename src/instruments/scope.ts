/**
 * Captura del osciloscopio: un análisis transitorio real del circuito (simulateTransient) con
 * el estado actual del firmware (niveles de los GPIO y PWM con su frecuencia y ciclo reales).
 *
 * Como un osciloscopio digital:
 *  - se simula un tramo previo para estabilizar y luego 1,5 ventanas;
 *  - se busca el disparo (cruce del nivel con el flanco elegido) y se muestra la ventana de
 *    10 divisiones con el disparo en la primera división;
 *  - la traza se reduce a 500 columnas con detección de picos (mínimo y máximo por columna),
 *    así una señal más rápida que la base de tiempos se ve como una banda, no como un alias.
 * Función pura: no depende del navegador (se ejecuta en un Web Worker).
 */
import { buildNetlist } from '../core/netlist';
import { getDefinition, resolveParams } from '../core/registry';
import { terminalKey, type CircuitDoc } from '../core/types';
import { firmwareParams, pwmWave, type FirmwarePin } from '../parts/esp32-devkit-v1/electrical';
import { fgSettings } from '../parts/func-gen/electrical';
import { SCOPE_DIVS } from '../parts/oscilloscope/definition';
import { simulateTransient, type ModelRegistry } from '../sim/simulate';
import { simulateWithFirmware } from '../sim/firmwareSim';

export const SCREEN_COLUMNS = 500;
/** Pasos máximos por captura (coste: cada paso resuelve el sistema completo). */
export const MAX_STEPS = 12_000;

export interface ChannelStats {
  vMin: number;
  vMax: number;
  vpp: number;
  mean: number;
  /** Frecuencia medida por cruces de la media (con histéresis), si hay al menos dos periodos. */
  freq?: number;
  /** Ciclo de trabajo (fracción del periodo por encima de la media). */
  duty?: number;
}

export interface ScopeTrace {
  /** Mínimo y máximo de cada columna (V, ya con acoplamiento AC aplicado). */
  min: Float32Array;
  max: Float32Array;
  stats: ChannelStats;
  connected: boolean;
}

export interface ScopeCapture {
  id: string;
  status: 'ok' | 'no-converge' | 'empty';
  timebase: number;
  /** Paso de simulación usado (s). */
  dt: number;
  triggered: boolean;
  /** La base de tiempos es demasiado lenta para el paso necesario: la señal rápida se submuestrea. */
  undersampled: boolean;
  traces: [ScopeTrace, ScopeTrace];
  failedSteps: number;
  ms: number;
  /** Momento de la captura (Date.now()) para la interfaz. */
  at: number;
}

export type FirmwarePins = Record<string, Record<number, FirmwarePin>>;

/** Documento con los parámetros de las placas sustituidos por el estado del firmware. */
export function withFirmware(doc: CircuitDoc, pins: FirmwarePins): CircuitDoc {
  const instances = { ...doc.instances };
  for (const [id, p] of Object.entries(pins)) {
    const inst = instances[id];
    if (!inst) continue;
    instances[id] = { ...inst, params: firmwareParams(inst.params, p, (g) => (p[g]?.mode === 'pwm' && (p[g] as { duty: number }).duty >= 0.5 ? 1 : 0)) };
  }
  return { ...doc, instances };
}

/** Frecuencias de las fuentes periódicas del circuito (PWM y generadores encendidos). */
export function signalFrequencies(doc: CircuitDoc): number[] {
  const out: number[] = [];
  for (const id of doc.order) {
    const inst = doc.instances[id];
    if (!inst) continue;
    if (inst.type === 'func-gen') {
      const s = fgSettings(inst.params);
      if (s.on && s.vpp > 0) out.push(s.freq);
    }
    for (const [k, v] of Object.entries(inst.params)) {
      if (!/^pwm\d+$/.test(k)) continue;
      const w = pwmWave(v);
      if (w && w.duty > 0 && w.duty < 1) out.push(w.freq);
    }
  }
  return out;
}

/** Paso de simulación: 2000 pasos por ventana o 1/50 del periodo más corto, lo que sea menor. */
export function chooseStep(window: number, freqs: number[]) {
  const fMax = freqs.length ? Math.max(...freqs) : 0;
  let dt = window / 2000;
  if (fMax > 0) dt = Math.min(dt, 1 / fMax / 50);
  const total = 2 * window; // 0,5 ventana de estabilización + 1,5 de registro
  let undersampled = false;
  if (total / dt > MAX_STEPS) {
    dt = total / MAX_STEPS;
    undersampled = fMax > 0 && dt > 1 / fMax / 10;
  }
  return { dt, undersampled };
}

function stats(v: Float32Array): ChannelStats {
  let vMin = Infinity;
  let vMax = -Infinity;
  let sum = 0;
  for (const x of v) {
    if (x < vMin) vMin = x;
    if (x > vMax) vMax = x;
    sum += x;
  }
  const mean = sum / v.length;
  const s: ChannelStats = { vMin, vMax, vpp: vMax - vMin, mean };
  if (s.vpp < 1e-3) return s;
  const hyst = s.vpp * 0.1;
  const rises: number[] = [];
  const falls: number[] = [];
  let state = v[0] > mean;
  for (let k = 1; k < v.length; k++) {
    if (!state && v[k] > mean + hyst) {
      state = true;
      rises.push(k);
    } else if (state && v[k] < mean - hyst) {
      state = false;
      falls.push(k);
    }
  }
  if (rises.length >= 2) {
    const period = (rises.at(-1)! - rises[0]) / (rises.length - 1);
    s.freq = period;
    const f = falls.find((x) => x > rises[0]);
    if (f !== undefined) s.duty = (f - rises[0]) / period;
  }
  return s;
}

/** Reduce una serie a columnas con su mínimo y máximo (detección de picos). */
function decimate(v: Float32Array, cols: number) {
  const min = new Float32Array(cols);
  const max = new Float32Array(cols);
  for (let c = 0; c < cols; c++) {
    const a = Math.floor((c * v.length) / cols);
    const b = Math.max(a + 1, Math.floor(((c + 1) * v.length) / cols));
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = a; k < b && k < v.length; k++) {
      if (v[k] < lo) lo = v[k];
      if (v[k] > hi) hi = v[k];
    }
    min[c] = lo;
    max[c] = hi;
  }
  return { min, max };
}

export function captureScope(doc0: CircuitDoc, pins: FirmwarePins, id: string, models: ModelRegistry): ScopeCapture {
  const started = performance.now();
  const doc = withFirmware(doc0, pins);
  const inst = doc.instances[id];
  const def = inst && getDefinition(inst.type);
  const p = def ? resolveParams(def, inst.params) : {};
  const timebase = Number(p.timebase) || 200e-6;
  const window = timebase * SCOPE_DIVS.x;
  const { dt, undersampled } = chooseStep(window, signalFrequencies(doc));
  const nl = buildNetlist(doc);
  const net = (pin: string) => nl.netOf.get(terminalKey({ instance: id, pin }));
  const gnd = net('gnd');
  const connected = (pin: string) => {
    const n = net(pin);
    const nn = n ? nl.netById.get(n) : undefined;
    return !!nn && nn.componentTerminals.some((t) => t.instance !== id);
  };
  // Estado inicial: promedio de las variantes del PWM (como la vista en continua). Así un motor
  // o un filtro arrancan con su velocidad o tensión media y no con la de una puerta a media tensión.
  const initialState = simulateWithFirmware(doc0, pins, buildNetlist(doc0), models).reactive;
  const cap = simulateTransient(doc, nl, models, {
    initialState,
    tStop: 2 * window,
    tRecord: 0.5 * window,
    dt,
    probes: [
      { plus: net('ch1'), minus: gnd },
      { plus: net('ch2'), minus: gnd },
    ],
  });

  // Disparo: primer cruce del nivel en la primera media ventana registrada.
  const W = Math.round(window / dt);
  const pre = Math.round(W / SCOPE_DIVS.x);
  const src = p.trigSrc === 'ch2' ? cap.series[1] : cap.series[0];
  const level = Number(p.trigLevel) || 0;
  const rise = p.trigSlope !== 'fall';
  let start = 0;
  let triggered = false;
  for (let k = Math.max(1, pre); k < Math.min(src.length - W + pre, pre + W / 2); k++) {
    const crossed = rise ? src[k - 1] < level && src[k] >= level : src[k - 1] > level && src[k] <= level;
    if (crossed) {
      start = k - pre;
      triggered = true;
      break;
    }
  }

  const traces = cap.series.map((s, ch) => {
    const view = s.subarray(start, start + W);
    const cpl = String(p[ch === 0 ? 'cpl1' : 'cpl2']);
    const st = stats(view);
    if (st.freq) st.freq = 1 / (st.freq * dt);
    const shifted = cpl === 'ac' ? view.map((x) => x - st.mean) : view;
    const { min, max } = decimate(shifted, SCREEN_COLUMNS);
    return { min, max, stats: st, connected: connected(ch === 0 ? 'ch1' : 'ch2') && !!gnd };
  }) as [ScopeTrace, ScopeTrace];

  return {
    id,
    status: cap.status,
    timebase,
    dt,
    triggered,
    undersampled,
    traces,
    failedSteps: cap.failedSteps,
    ms: performance.now() - started,
    at: Date.now(),
  };
}
