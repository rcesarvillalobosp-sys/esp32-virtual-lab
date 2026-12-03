/**
 * Solucionador DC por análisis nodal modificado (MNA).
 *
 * Incógnitas: tensión de cada nodo (el nodo 0 es la referencia, 0 V) y la corriente de rama de
 * cada fuente de tensión ideal. Los elementos no lineales (diodos, cargas) se linealizan con
 * Newton-Raphson usando su modelo compañero (conductancia + fuente de corriente equivalente).
 * Los dispositivos con modos (fuente CV/CC, regulador) se resuelven con un bucle exterior que
 * cambia de modo hasta que la solución es coherente con el modo elegido.
 *
 * Convenciones:
 *  - R  { a, b }       corriente positiva de a hacia b a través del elemento.
 *  - V  { p, n, v }    V(p) − V(n) = v. La variable de rama es la corriente de p a n POR DENTRO
 *                      de la fuente; la corriente entregada al circuito es su opuesta.
 *  - I  { p, n, i }    i circula de p a n por dentro del elemento (sale del nodo p, entra en n).
 *  - D  { a, k }       diodo de Shockley: I = Is·(e^(V/(n·Vt)) − 1).
 *  - NL { a, b, f }    corriente no lineal de a a b, f(V) devuelve corriente y derivada.
 *  - CCCS              corriente = ganancia × corriente entregada por la fuente `ctrl`, de a a b.
 *  - VCVS { p, n, cp, cn, gain }  V(p) − V(n) = ganancia · (V(cp) − V(cn)) (rama propia).
 *  - FET { d, g, s, kp, vth, lambda }  MOSFET de canal N, modelo cuadrático (nivel 1):
 *                      corte si Vgs < Vth; triodo Id = kp·(Vov·Vds − Vds²/2); saturación
 *                      Id = kp/2·Vov²·(1 + λ·Vds). Simétrico en drenador y fuente.
 *  - C  { a, b, c }    condensador. En continua es un circuito abierto.
 *  - L  { a, b, l }    bobina. En continua es un cortocircuito (variable de rama: corriente de a
 *                      hacia b por dentro de la bobina).
 *
 * Análisis transitorio (solveTransient): Euler implícito con paso fijo. Cada condensador se
 * sustituye en cada paso por su modelo compañero (G = C/Δt en paralelo con una fuente que
 * recuerda la tensión anterior) y cada bobina por V = (L/Δt)·(I − I_anterior). Las resistencias
 * con `rt` y las fuentes con `wave` cambian con el tiempo (salidas PWM, generador de funciones).
 * Euler implícito es estable y no oscila en los flancos del PWM; a cambio amortigua un poco los
 * circuitos resonantes si Δt no es pequeño frente al periodo.
 */

export const VT = 0.025852; // tensión térmica a 300 K (V)
const GMIN = 1e-12; // conductancia mínima a referencia: evita matrices singulares con nodos flotantes
const VNTOL = 1e-6;
const RELTOL = 1e-6;
const MAX_ITER = 200;
const EXP_LIMIT = 80;

export type Element =
  | { kind: 'R'; id: string; a: number; b: number; r: number; rt?: (t: number) => number }
  | { kind: 'V'; id: string; p: number; n: number; v: number; source?: boolean; wave?: (t: number) => number }
  | { kind: 'I'; id: string; p: number; n: number; i: number; source?: boolean; wave?: (t: number) => number }
  | { kind: 'VCVS'; id: string; p: number; n: number; cp: number; cn: number; gain: number }
  | { kind: 'FET'; id: string; d: number; g: number; s: number; kp: number; vth: number; lambda: number }
  | { kind: 'C'; id: string; a: number; b: number; c: number }
  | { kind: 'L'; id: string; a: number; b: number; l: number }
  | { kind: 'D'; id: string; a: number; k: number; is: number; n: number }
  | { kind: 'NL'; id: string; a: number; b: number; f: (v: number) => { i: number; g: number } }
  | { kind: 'CCCS'; id: string; a: number; b: number; ctrl: string; gain: number };

export interface Device {
  id: string;
  mode: string;
  /** Todos los modos posibles (para saber qué nodos puede llegar a unir). */
  modes: string[];
  elements(mode: string): Element[];
  /** Con la solución obtenida en `mode`, devuelve el modo correcto (el mismo si es coherente). */
  decide(view: SolutionView, mode: string): string;
}

export interface SolutionView {
  v(node: number): number;
  /** Corriente a través de un elemento (convención de cada tipo); para V, la corriente entregada. */
  i(elementId: string): number;
  has(elementId: string): boolean;
}

export interface DCSolution extends SolutionView {
  converged: boolean;
  iterations: number;
  passes: number;
  singular: boolean;
  modes: Map<string, string>;
  elements: Element[];
}

/* ───────────────────────────── Diodo ───────────────────────────── */

export function diodeCurrent(vd: number, is: number, n: number) {
  const nvt = n * VT;
  const x = vd / nvt;
  if (x > EXP_LIMIT) {
    const e = Math.exp(EXP_LIMIT);
    return { i: is * (e * (1 + x - EXP_LIMIT) - 1), g: (is * e) / nvt };
  }
  if (x < -40) return { i: -is, g: is / nvt / 1e17 };
  const e = Math.exp(x);
  return { i: is * (e - 1), g: (is * e) / nvt };
}

/** Limitación de tensión de unión (equivalente a pnjlim de SPICE). */
function pnjlim(vnew: number, vold: number, nvt: number, vcrit: number) {
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * nvt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / nvt;
      return { v: arg > 0 ? vold + nvt * Math.log(arg) : vcrit, limited: true };
    }
    return { v: nvt * Math.log(vnew / nvt), limited: true };
  }
  return { v: vnew, limited: false };
}

/* ───────────────────────────── Álgebra lineal ───────────────────────────── */

/** Eliminación gaussiana con pivoteo parcial. Devuelve null si la matriz es singular. */
function solveLinear(A: Float64Array, z: Float64Array, N: number): Float64Array | null {
  const a = A;
  const b = z;
  for (let col = 0; col < N; col++) {
    let piv = col;
    let max = Math.abs(a[col * N + col]);
    for (let r = col + 1; r < N; r++) {
      const v = Math.abs(a[r * N + col]);
      if (v > max) {
        max = v;
        piv = r;
      }
    }
    if (max < 1e-30) return null;
    if (piv !== col) {
      for (let c = col; c < N; c++) {
        const t = a[col * N + c];
        a[col * N + c] = a[piv * N + c];
        a[piv * N + c] = t;
      }
      const t = b[col];
      b[col] = b[piv];
      b[piv] = t;
    }
    const d = a[col * N + col];
    for (let r = col + 1; r < N; r++) {
      const f = a[r * N + col] / d;
      if (f === 0) continue;
      for (let c = col; c < N; c++) a[r * N + c] -= f * a[col * N + c];
      b[r] -= f * b[col];
    }
  }
  const x = new Float64Array(N);
  for (let r = N - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < N; c++) s -= a[r * N + c] * x[c];
    x[r] = s / a[r * N + r];
  }
  return x;
}

/* ───────────────────────────── Newton-Raphson ───────────────────────────── */

interface NewtonResult {
  x: Float64Array;
  converged: boolean;
  iterations: number;
  singular: boolean;
}

/** Paso del análisis transitorio: instante, paso y estado (tensión de C, corriente de L). */
interface TransientStep {
  t: number;
  dt: number;
  state: Map<string, number>;
}

/** Elementos con variable de rama propia en la matriz: fuentes de tensión y bobinas. */
const hasBranch = (e: Element) => e.kind === 'V' || e.kind === 'L' || e.kind === 'VCVS';

/**
 * Corriente de drenador (de d a s) de un MOSFET de canal N y sus derivadas respecto a Vgs y Vds.
 * Si Vds < 0 los papeles de drenador y fuente se intercambian.
 */
export function fetCurrent(vgs: number, vds: number, kp: number, vth: number, lambda: number): { id: number; gm: number; gds: number } {
  if (vds < 0) {
    // intercambio: vgd = vgs − vds hace de vgs, −vds de vds; la corriente cambia de signo
    const r = fetCurrent(vgs - vds, -vds, kp, vth, lambda);
    // id(vgs, vds) = −r.id(vgs − vds, −vds)  ⇒  ∂/∂vgs = −r.gm,  ∂/∂vds = r.gm + r.gds
    return { id: -r.id, gm: -r.gm, gds: r.gm + r.gds };
  }
  const vov = vgs - vth;
  if (vov <= 0) return { id: 0, gm: 0, gds: 0 };
  if (vds < vov) {
    const id = kp * (vov * vds - (vds * vds) / 2) * (1 + lambda * vds);
    const gm = kp * vds * (1 + lambda * vds);
    const gds = kp * (vov - vds) * (1 + lambda * vds) + kp * (vov * vds - (vds * vds) / 2) * lambda;
    return { id, gm, gds };
  }
  const id = (kp / 2) * vov * vov * (1 + lambda * vds);
  return { id, gm: kp * vov * (1 + lambda * vds), gds: (kp / 2) * vov * vov * lambda };
}

function newton(
  nodeCount: number,
  els: Element[],
  vIndex: Map<string, number>,
  x0: Float64Array | undefined,
  scale: number,
  tr?: TransientStep,
): NewtonResult {
  const nN = nodeCount - 1;
  const N = nN + vIndex.size;
  if (N === 0) return { x: new Float64Array(0), converged: true, iterations: 0, singular: false };
  let x: Float64Array = x0 && x0.length === N ? Float64Array.from(x0) : new Float64Array(N);
  const vd = new Map<string, number>();
  const V = (node: number, xx: Float64Array) => (node === 0 ? 0 : xx[node - 1]);

  for (let it = 1; it <= MAX_ITER; it++) {
    const A = new Float64Array(N * N);
    const z = new Float64Array(N);
    const add = (r: number, c: number, val: number) => {
      if (r > 0 && c > 0) A[(r - 1) * N + (c - 1)] += val;
    };
    const addRow = (r: number, colIdx: number, val: number) => {
      if (r > 0) A[(r - 1) * N + colIdx] += val;
    };
    const addZ = (r: number, val: number) => {
      if (r > 0) z[r - 1] += val;
    };
    const conductance = (a: number, b: number, g: number) => {
      add(a, a, g);
      add(b, b, g);
      add(a, b, -g);
      add(b, a, -g);
    };
    let limited = false;

    for (const e of els) {
      switch (e.kind) {
        case 'R':
          conductance(e.a, e.b, 1 / (tr && e.rt ? e.rt(tr.t) : e.r));
          break;
        case 'V': {
          const j = vIndex.get(e.id)!;
          addRow(e.p, j, 1);
          addRow(e.n, j, -1);
          if (e.p > 0) A[j * N + (e.p - 1)] += 1;
          if (e.n > 0) A[j * N + (e.n - 1)] -= 1;
          z[j] += (tr && e.wave ? e.wave(tr.t) : e.v) * (e.source ? scale : 1);
          break;
        }
        case 'VCVS': {
          const j = vIndex.get(e.id)!;
          addRow(e.p, j, 1);
          addRow(e.n, j, -1);
          if (e.p > 0) A[j * N + (e.p - 1)] += 1;
          if (e.n > 0) A[j * N + (e.n - 1)] -= 1;
          if (e.cp > 0) A[j * N + (e.cp - 1)] -= e.gain;
          if (e.cn > 0) A[j * N + (e.cn - 1)] += e.gain;
          break;
        }
        case 'FET': {
          const vgs = V(e.g, x) - V(e.s, x);
          const vds = V(e.d, x) - V(e.s, x);
          const { id, gm, gds } = fetCurrent(vgs, vds, e.kp, e.vth, e.lambda);
          // Id(d→s) ≈ id + gm·Δvgs + gds·Δvds  →  fuente equivalente ieq = id − gm·vgs − gds·vds
          const ieq = id - gm * vgs - gds * vds;
          add(e.d, e.d, gds + GMIN);
          add(e.d, e.s, -gds - gm - GMIN);
          add(e.d, e.g, gm);
          add(e.s, e.d, -gds - GMIN);
          add(e.s, e.s, gds + gm + GMIN);
          add(e.s, e.g, -gm);
          addZ(e.d, -ieq);
          addZ(e.s, ieq);
          break;
        }
        case 'C': {
          if (!tr) break; // abierto en continua
          const g = e.c / tr.dt;
          const vPrev = tr.state.get(e.id) ?? 0;
          conductance(e.a, e.b, g);
          addZ(e.a, g * vPrev);
          addZ(e.b, -g * vPrev);
          break;
        }
        case 'L': {
          const j = vIndex.get(e.id)!;
          addRow(e.a, j, 1);
          addRow(e.b, j, -1);
          if (e.a > 0) A[j * N + (e.a - 1)] += 1;
          if (e.b > 0) A[j * N + (e.b - 1)] -= 1;
          if (tr) {
            // V(a) − V(b) = (L/Δt)·(I − I_anterior)
            const req = e.l / tr.dt;
            A[j * N + j] -= req;
            z[j] -= req * (tr.state.get(e.id) ?? 0);
          }
          break;
        }
        case 'I': {
          const i = (tr && e.wave ? e.wave(tr.t) : e.i) * (e.source ? scale : 1);
          addZ(e.p, -i);
          addZ(e.n, i);
          break;
        }
        case 'D': {
          const nvt = e.n * VT;
          const vcrit = nvt * Math.log(nvt / (Math.SQRT2 * e.is));
          const raw = V(e.a, x) - V(e.k, x);
          const old = vd.get(e.id) ?? 0;
          const lim = pnjlim(raw, old, nvt, vcrit);
          if (lim.limited) limited = true;
          vd.set(e.id, lim.v);
          const { i, g } = diodeCurrent(lim.v, e.is, e.n);
          conductance(e.a, e.k, g + GMIN);
          const ieq = i - g * lim.v;
          addZ(e.a, -ieq);
          addZ(e.k, ieq);
          break;
        }
        case 'NL': {
          const v = V(e.a, x) - V(e.b, x);
          const { i, g } = e.f(v);
          conductance(e.a, e.b, g + GMIN);
          const ieq = i - g * v;
          addZ(e.a, -ieq);
          addZ(e.b, ieq);
          break;
        }
        case 'CCCS': {
          const j = vIndex.get(e.ctrl);
          if (j === undefined) break;
          // corriente entregada por ctrl = −x[j]; circula de a a b
          addRow(e.a, j, -e.gain);
          addRow(e.b, j, e.gain);
          break;
        }
      }
    }
    for (let k = 0; k < nN; k++) A[k * N + k] += GMIN;

    const xNew = solveLinear(A, z, N);
    if (!xNew) return { x, converged: false, iterations: it, singular: true };
    let ok = !limited;
    for (let k = 0; k < N && ok; k++) {
      const tol = k < nN ? VNTOL + RELTOL * Math.max(Math.abs(xNew[k]), Math.abs(x[k])) : 1e-9 + 1e-6 * Math.abs(xNew[k]);
      if (Math.abs(xNew[k] - x[k]) > tol) ok = false;
    }
    x = xNew;
    if (ok && it > 1) return { x, converged: true, iterations: it, singular: false };
  }
  return { x, converged: false, iterations: MAX_ITER, singular: false };
}

/* ───────────────────────────── API ───────────────────────────── */

function makeView(nodeCount: number, els: Element[], vIndex: Map<string, number>, x: Float64Array, tr?: TransientStep): SolutionView {
  const byId = new Map(els.map((e) => [e.id, e]));
  const V = (node: number) => (node <= 0 || node >= nodeCount ? 0 : x[node - 1] ?? 0);
  return {
    v: V,
    has: (id) => byId.has(id),
    i: (id) => {
      const e = byId.get(id);
      if (!e) return 0;
      switch (e.kind) {
        case 'R':
          return (V(e.a) - V(e.b)) / (tr && e.rt ? e.rt(tr.t) : e.r);
        case 'V':
          return -(x[vIndex.get(e.id)!] ?? 0);
        case 'I':
          return tr && e.wave ? e.wave(tr.t) : e.i;
        case 'VCVS':
          return -(x[vIndex.get(e.id)!] ?? 0);
        case 'FET':
          return fetCurrent(V(e.g) - V(e.s), V(e.d) - V(e.s), e.kp, e.vth, e.lambda).id;
        case 'C':
          return tr ? (e.c / tr.dt) * (V(e.a) - V(e.b) - (tr.state.get(e.id) ?? 0)) : 0;
        case 'L':
          return x[vIndex.get(e.id)!] ?? 0;
        case 'D':
          return diodeCurrent(V(e.a) - V(e.k), e.is, e.n).i;
        case 'NL':
          return e.f(V(e.a) - V(e.b)).i;
        case 'CCCS': {
          const j = vIndex.get(e.ctrl);
          return j === undefined ? 0 : -e.gain * x[j];
        }
      }
    },
  };
}

export function solveDC(nodeCount: number, staticEls: Element[], devices: Device[]): DCSolution {
  let x: Float64Array | undefined;
  let iterations = 0;
  let last: { els: Element[]; vIndex: Map<string, number>; res: NewtonResult } | undefined;
  const MAX_PASSES = 24;
  let passes = 0;
  const visited = new Set<string>([devices.map((d) => d.mode).join('|')]);
  let oscillating = false;

  for (; passes < MAX_PASSES; passes++) {
    const els = [...staticEls, ...devices.flatMap((d) => d.elements(d.mode))];
    const vIndex = new Map<string, number>();
    els.filter(hasBranch).forEach((e, i) => vIndex.set(e.id, nodeCount - 1 + i));
    if (x && x.length !== nodeCount - 1 + vIndex.size) x = undefined;

    let res = newton(nodeCount, els, vIndex, x, 1);
    iterations += res.iterations;
    if (!res.converged && !res.singular) {
      // Respaldo: se suben las fuentes poco a poco, partiendo de la solución anterior.
      let xs: Float64Array | undefined;
      for (let s = 1; s <= 10; s++) {
        res = newton(nodeCount, els, vIndex, xs, s / 10);
        iterations += res.iterations;
        if (!res.converged) break;
        xs = res.x;
      }
    }
    last = { els, vIndex, res };
    x = res.x;

    // Aunque Newton no haya convergido, la última iteración suele bastar para ver que un
    // dispositivo está en el modo equivocado (p. ej. un regulador en corto que debe limitar).
    const view = makeView(nodeCount, els, vIndex, res.x);
    let changed = false;
    for (const d of devices) {
      const next = d.decide(view, d.mode);
      if (next !== d.mode) {
        d.mode = next;
        changed = true;
      }
    }
    if (!res.converged) x = undefined;
    if (!changed) break;
    // Un ciclo de modos (A → B → A) no tiene solución coherente: se detiene.
    const signature = devices.map((d) => d.mode).join('|');
    if (visited.has(signature)) {
      oscillating = true;
      break;
    }
    visited.add(signature);
  }

  const { els, vIndex, res } = last!;
  return {
    ...makeView(nodeCount, els, vIndex, res.x),
    converged: res.converged && passes < MAX_PASSES && !oscillating,
    iterations,
    passes: passes + 1,
    singular: res.singular,
    modes: new Map(devices.map((d) => [d.id, d.mode])),
    elements: els,
  };
}

/* ───────────────────────────── Análisis transitorio ───────────────────────────── */

export interface TransientOptions {
  /** Duración simulada (s) y paso fijo (s). */
  tStop: number;
  dt: number;
  /**
   * Estado inicial de condensadores (V) y bobinas (A) que sustituye al del punto de operación,
   * p. ej. el promedio de las variantes de un PWM.
   */
  initialState?: Map<string, number>;
  /** Se llama tras cada paso con la solución en el instante t. */
  onStep(t: number, view: SolutionView): void;
}

export interface TransientResult {
  steps: number;
  /** Pasos en los que Newton no convergió (la solución de ese paso es aproximada). */
  failedSteps: number;
  /** Solución en continua de partida (punto de operación). */
  initial: DCSolution;
}

/**
 * Análisis transitorio desde el punto de operación en continua: los condensadores parten con la
 * tensión que tienen en continua y las bobinas con su corriente. Los dispositivos con modos se
 * reevalúan en cada paso.
 */
export function solveTransient(nodeCount: number, staticEls: Element[], devices: Device[], opts: TransientOptions): TransientResult {
  const initial = solveDC(nodeCount, staticEls, devices);
  const state = new Map<string, number>();
  for (const e of initial.elements) {
    if (e.kind === 'C') state.set(e.id, initial.converged ? initial.v(e.a) - initial.v(e.b) : 0);
    if (e.kind === 'L') state.set(e.id, initial.converged ? initial.i(e.id) : 0);
  }
  // Los condensadores de modos no activos en continua también necesitan estado.
  for (const d of devices) for (const m of d.modes) for (const e of d.elements(m)) if ((e.kind === 'C' || e.kind === 'L') && !state.has(e.id)) state.set(e.id, 0);

  for (const [k, v] of opts.initialState ?? []) if (state.has(k) && Number.isFinite(v)) state.set(k, v);
  const steps = Math.max(1, Math.round(opts.tStop / opts.dt));
  let x: Float64Array | undefined;
  let failedSteps = 0;
  for (let k = 1; k <= steps; k++) {
    const tr: TransientStep = { t: k * opts.dt, dt: opts.dt, state };
    let els: Element[] = [];
    let vIndex = new Map<string, number>();
    let res: NewtonResult | undefined;
    for (let pass = 0; pass < 6; pass++) {
      els = [...staticEls, ...devices.flatMap((d) => d.elements(d.mode))];
      vIndex = new Map<string, number>();
      els.filter(hasBranch).forEach((e, i) => vIndex.set(e.id, nodeCount - 1 + i));
      if (x && x.length !== nodeCount - 1 + vIndex.size) x = undefined;
      res = newton(nodeCount, els, vIndex, x, 1, tr);
      x = res.x;
      const view = makeView(nodeCount, els, vIndex, res.x, tr);
      let changed = false;
      for (const d of devices) {
        const next = d.decide(view, d.mode);
        if (next !== d.mode) {
          d.mode = next;
          changed = true;
        }
      }
      if (!changed) break;
    }
    if (!res!.converged) failedSteps++;
    const view = makeView(nodeCount, els, vIndex, res!.x, tr);
    opts.onStep(tr.t, view);
    for (const e of els) {
      if (e.kind === 'C') state.set(e.id, view.v(e.a) - view.v(e.b));
      if (e.kind === 'L') state.set(e.id, view.i(e.id));
    }
  }
  return { steps, failedSteps, initial };
}

/* ───────────────────────────── Parámetros de diodos ───────────────────────────── */

/** Calcula Is para que el diodo conduzca `iRef` con una tensión de unión `vj`. */
export const saturationCurrent = (vj: number, iRef: number, n: number) => iRef / (Math.exp(vj / (n * VT)) - 1);
