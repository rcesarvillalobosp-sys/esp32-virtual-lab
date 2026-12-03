import type { ErcIssue } from '../core/erc';
import type { Netlist } from '../core/netlist';
import { getDefinition, resolveParams } from '../core/registry';
import type { CircuitDoc } from '../core/types';
import { DEFAULT_ENVIRONMENT, terminalKey } from '../core/types';
import type { BuildContext, ElectricalModel, InstanceReport, ReportContext } from './api';
import { solveDC, solveTransient, type Device, type Element, type SolutionView } from './mna';

/**
 * Orquesta la simulación DC: convierte la netlist en nodos, pide a cada componente sus
 * elementos eléctricos, resuelve y devuelve tensiones, corrientes, lecturas e incidencias.
 * Es una función pura del documento: el mismo circuito da siempre el mismo resultado.
 */

export type SimStatus = 'ok' | 'no-sources' | 'no-converge' | 'empty';

export interface SimResult {
  status: SimStatus;
  nodes: number;
  iterations: number;
  passes: number;
  /** Tensión de cada net respecto a su referencia (V). Solo nets con elementos. */
  netVoltage: Map<string, number>;
  /** Nombre de la referencia de cada net ("GND" o la net elegida en un circuito aislado). */
  netReference: Map<string, string>;
  instances: Map<string, InstanceReport>;
  issues: ErcIssue[];
  /** Estado de los elementos reactivos en continua: tensión de cada C y corriente de cada L. */
  reactive?: Map<string, number>;
}

export type ModelRegistry = Record<string, ElectricalModel>;

/**
 * Combina soluciones de variantes del mismo circuito con sus pesos (p. ej. los estados alto y
 * bajo de una salida PWM ponderados por el ciclo de trabajo). Tensiones y valores numéricos se
 * promedian; textos y estados se toman de la variante de mayor peso; las incidencias y los
 * eventos se unen (una corriente de pico excesiva es un problema aunque la media no lo sea).
 */
export function mergeResults(parts: { sim: SimResult; weight: number }[]): SimResult {
  const live = parts.filter((p) => p.weight > 0);
  if (live.length === 1) return live[0].sim;
  const total = live.reduce((s, p) => s + p.weight, 0) || 1;
  const heaviest = live.reduce((a, b) => (b.weight > a.weight ? b : a));
  const netVoltage = new Map<string, number>();
  for (const p of live) for (const [k, v] of p.sim.netVoltage) netVoltage.set(k, (netVoltage.get(k) ?? 0) + (v * p.weight) / total);
  const instances = new Map<string, InstanceReport>();
  for (const [id, rep] of heaviest.sim.instances) {
    const values: InstanceReport['values'] = {};
    for (const [k, v] of Object.entries(rep.values)) {
      if (typeof v !== 'number') {
        values[k] = v;
        continue;
      }
      values[k] = live.reduce((s, p) => s + Number(p.sim.instances.get(id)?.values[k] ?? 0) * p.weight, 0) / total;
    }
    const seen = new Set<string>();
    const issues = live.flatMap((p) => p.sim.instances.get(id)?.issues ?? []).filter((i) => {
      const key = `${i.code}|${i.title}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const events = live.flatMap((p) => p.sim.instances.get(id)?.events ?? []);
    instances.set(id, { values, issues, events });
  }
  const seenIssues = new Set<string>();
  const issues = live
    .flatMap((p) => p.sim.issues)
    .filter((i) => {
      const key = `${i.code}|${i.title}`;
      if (seenIssues.has(key)) return false;
      seenIssues.add(key);
      return true;
    });
  const status = live.some((p) => p.sim.status === 'no-converge') ? 'no-converge' : heaviest.sim.status;
  const reactive = new Map<string, number>();
  for (const p of live) for (const [k, v] of p.sim.reactive ?? []) reactive.set(k, (reactive.get(k) ?? 0) + (v * p.weight) / total);
  return {
    ...heaviest.sim,
    status,
    iterations: live.reduce((s, p) => s + p.sim.iterations, 0),
    netVoltage,
    instances,
    issues,
    reactive,
  };
}

class UnionFind {
  p: number[] = [];
  find(i: number): number {
    while (this.p[i] !== undefined && this.p[i] !== i) i = this.p[i] = this.p[this.p[i]] ?? this.p[i];
    return i;
  }
  ensure(i: number) {
    if (this.p[i] === undefined) this.p[i] = i;
  }
  union(a: number, b: number) {
    this.ensure(a);
    this.ensure(b);
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.p[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

const terminalsOf = (e: Element): number[] => {
  switch (e.kind) {
    case 'R':
    case 'NL':
    case 'CCCS':
      return [e.a, e.b];
    case 'V':
    case 'I':
      return [e.p, e.n];
    case 'D':
      return [e.a, e.k];
    case 'C':
    case 'L':
      return [e.a, e.b];
    case 'VCVS':
      return [e.p, e.n];
    case 'FET':
      return [e.d, e.s];
  }
};

/** Sistema de ecuaciones de un documento: nodos, elementos y dispositivos de cada componente. */
interface CircuitSystem {
  env: CircuitDoc['environment'] & object;
  refNet: string | undefined;
  nodeCount: number;
  nodeNet: (string | undefined)[];
  netNode: Map<string, number>;
  staticEls: Element[];
  tieEls: Element[];
  devices: Device[];
  built: { id: string; model: ElectricalModel }[];
  uf: UnionFind;
  islandRef: Map<number, number>;
}

function buildSystem(doc: CircuitDoc, nl: Netlist, models: ModelRegistry, transient: boolean): CircuitSystem {
  const env = doc.environment ?? DEFAULT_ENVIRONMENT;
  // Referencia global: la net de GND; si no hay, el borne − de una fuente.
  let refNet: string | undefined;
  for (const pref of ['ground', 'supply-neg'] as const) {
    for (const p of nl.pins.values()) {
      if (p.pin.role === pref) {
        refNet = nl.netOf.get(p.key);
        break;
      }
    }
    if (refNet) break;
  }

  const netNode = new Map<string, number>();
  const nodeNet: (string | undefined)[] = [refNet];
  if (refNet) netNode.set(refNet, 0);
  let nodeCount = 1;
  const newNode = (net?: string) => {
    nodeNet[nodeCount] = net;
    return nodeCount++;
  };
  const nodeForNet = (net: string) => {
    let n = netNode.get(net);
    if (n === undefined) {
      n = newNode(net);
      netNode.set(net, n);
    }
    return n;
  };

  const staticEls: Element[] = [];
  const devices: Device[] = [];
  const deviceOwner = new Map<string, string>();
  const built: { id: string; model: ElectricalModel }[] = [];

  for (const id of doc.order) {
    const inst = doc.instances[id];
    const def = inst && getDefinition(inst.type);
    const model = def && models[def.electrical.model];
    if (!inst || !def || !model) continue;
    const params = resolveParams(def, inst.params);
    const internals = new Map<string, number>();
    const ctx: BuildContext = {
      env,
      transient,
      pin: (pinId) => {
        const net = nl.netOf.get(terminalKey({ instance: id, pin: pinId }));
        if (!net) throw new Error(`${inst.label}: pin ${pinId} sin net`);
        return nodeForNet(net);
      },
      internal: (name) => {
        let n = internals.get(name);
        if (n === undefined) {
          n = newNode();
          internals.set(name, n);
        }
        return n;
      },
      connected: (pinId) => {
        const net = nl.netOf.get(terminalKey({ instance: id, pin: pinId }));
        const n = net ? nl.netById.get(net) : undefined;
        return !!n && n.componentTerminals.some((t) => t.instance !== id);
      },
      add: (el) => staticEls.push(el),
      device: (d) => {
        devices.push(d);
        deviceOwner.set(d.id, id);
      },
      id: (local) => `${id}:${local}`,
    };
    model.build(inst, params, ctx);
    built.push({ id, model });
  }

  // Circuitos aislados (sin camino eléctrico a la referencia): se fija una referencia propia
  // con una resistencia de 1 Ω a 0 V. Como no hay otro camino, por ella no circula corriente.
  const uf = new UnionFind();
  for (let n = 0; n < nodeCount; n++) uf.ensure(n);
  const allEls = [...staticEls, ...devices.flatMap((d) => d.modes.flatMap((m) => d.elements(m)))];
  for (const e of allEls) {
    const [a, b] = terminalsOf(e);
    uf.union(a, b);
  }
  const tieEls: Element[] = [];
  const islandRef = new Map<number, number>();
  for (let n = 1; n < nodeCount; n++) {
    const root = uf.find(n);
    if (root === uf.find(0)) continue;
    if (!islandRef.has(root)) {
      islandRef.set(root, n);
      tieEls.push({ kind: 'R', id: `__tie${n}`, a: n, b: 0, r: 1 });
    }
  }
  return { env, refNet, nodeCount, nodeNet, netNode, staticEls, tieEls, devices, built, uf, islandRef };
}

export function simulate(doc: CircuitDoc, nl: Netlist, models: ModelRegistry): SimResult {
  const { env, refNet, nodeCount, nodeNet, netNode, staticEls, tieEls, devices, built, uf, islandRef } = buildSystem(doc, nl, models, false);
  if (nodeCount === 1 && staticEls.length === 0 && devices.length === 0) {
    return {
      status: 'empty',
      nodes: 0,
      iterations: 0,
      passes: 0,
      netVoltage: new Map(),
      netReference: new Map(),
      instances: new Map(),
      issues: [],
    };
  }

  const sol = solveDC(nodeCount, [...staticEls, ...tieEls], devices);
  const isActiveSource = (e: Element) => (e.kind === 'V' || e.kind === 'I') && e.source && (e.kind === 'V' ? e.v : e.i) !== 0;
  const hasSources = sol.elements.some(isActiveSource);
  const poweredIslands = new Map<number, Set<string>>();
  for (const e of sol.elements) {
    if (!isActiveSource(e)) continue;
    const root = uf.find(terminalsOf(e)[0]);
    const owner = e.id.split(':')[0];
    const set = poweredIslands.get(root) ?? new Set<string>();
    set.add(owner);
    poweredIslands.set(root, set);
  }

  const netVoltage = new Map<string, number>();
  const netReference = new Map<string, string>();
  const refName = (node: number) => {
    if (uf.find(node) === uf.find(0)) return refNet ? (nl.netById.get(refNet)?.name ?? 'GND') : 'referencia';
    const r = islandRef.get(uf.find(node));
    const net = r !== undefined ? nodeNet[r] : undefined;
    return net ? (nl.netById.get(net)?.name ?? net) : 'referencia local';
  };
  for (const [net, node] of netNode) {
    netVoltage.set(net, sol.converged ? sol.v(node) : NaN);
    netReference.set(net, refName(node));
  }

  const instances = new Map<string, InstanceReport>();
  const issues: ErcIssue[] = [];
  if (sol.converged) {
    for (const { id, model } of built) {
      if (!model.report) continue;
      const inst = doc.instances[id];
      const def = getDefinition(inst.type)!;
      const params = resolveParams(def, inst.params);
      const ctx: ReportContext = {
        env,
        v: sol.v,
        i: (eid) => sol.i(`${id}:${eid}`),
        has: (eid) => sol.has(`${id}:${eid}`),
        pinVoltage: (pinId) => {
          const net = nl.netOf.get(terminalKey({ instance: id, pin: pinId }));
          const node = net !== undefined ? netNode.get(net) : undefined;
          return node === undefined ? 0 : sol.v(node);
        },
        mode: (local) => sol.modes.get(`${id}:${local}`),
        islandHasSource: (pinId) => {
          const net = nl.netOf.get(terminalKey({ instance: id, pin: pinId }));
          const node = net !== undefined ? netNode.get(net) : undefined;
          if (node === undefined) return false;
          const owners = poweredIslands.get(uf.find(node));
          return !!owners && [...owners].some((o) => o !== id);
        },
      };
      const rep = model.report(inst, params, ctx);
      instances.set(id, rep);
      rep.issues?.forEach((iss, k) => issues.push({ ...iss, id: `sim:${id}:${iss.code}:${k}`, instances: [id] }));
    }
  } else {
    issues.push({
      id: 'sim:no-converge',
      severity: 'error',
      code: 'no-converge',
      title: 'La simulación no converge',
      detail: sol.singular
        ? 'El sistema de ecuaciones es singular: revise fuentes ideales en paralelo o lazos sin resistencia.'
        : 'El método de Newton no encontró una solución estable. No se muestran tensiones ni corrientes.',
      instances: [],
      terminals: [],
    });
  }

  const reactive = new Map<string, number>();
  if (sol.converged)
    for (const e of sol.elements) {
      if (e.kind === 'C') reactive.set(e.id, sol.v(e.a) - sol.v(e.b));
      if (e.kind === 'L') reactive.set(e.id, sol.i(e.id));
    }
  const order = { error: 0, warning: 1, info: 2 } as const;
  return {
    reactive,
    status: !sol.converged ? 'no-converge' : hasSources ? 'ok' : 'no-sources',
    nodes: nodeCount,
    iterations: sol.iterations,
    passes: sol.passes,
    netVoltage,
    netReference,
    instances,
    issues: issues.sort((a, b) => order[a.severity] - order[b.severity]),
  };
}

/* ───────────────────────────── Análisis transitorio ───────────────────────────── */

/** Sonda diferencial: tensión de la net `plus` respecto a la net `minus` (o a la referencia). */
export interface Probe {
  plus?: string;
  minus?: string;
}

export interface TransientCapture {
  status: 'ok' | 'empty' | 'no-converge';
  dt: number;
  /** Instante del primer y del último paso (s). */
  t0: number;
  /** Una serie por sonda con la tensión en cada paso desde t0. */
  series: Float32Array[];
  failedSteps: number;
}

/**
 * Simula el circuito en el tiempo con paso fijo `dt` durante `tStop` y registra la tensión de
 * cada sonda a partir de `tRecord` (los pasos anteriores sirven para estabilizar). Los modelos
 * se construyen en modo transitorio: condensadores, bobinas, PWM y generadores actúan en el tiempo.
 */
export function simulateTransient(
  doc: CircuitDoc,
  nl: Netlist,
  models: ModelRegistry,
  opts: { tStop: number; dt: number; tRecord?: number; probes: Probe[]; initialState?: Map<string, number> },
): TransientCapture {
  const sys = buildSystem(doc, nl, models, true);
  const tRecord = opts.tRecord ?? 0;
  const n = Math.max(0, Math.round((opts.tStop - tRecord) / opts.dt));
  const series = opts.probes.map(() => new Float32Array(n));
  if (sys.nodeCount === 1 && sys.staticEls.length === 0 && sys.devices.length === 0)
    return { status: 'empty', dt: opts.dt, t0: tRecord, series, failedSteps: 0 };
  const nodes = opts.probes.map((p) => [p.plus ? sys.netNode.get(p.plus) : 0, p.minus ? sys.netNode.get(p.minus) : 0] as const);
  const firstRecorded = Math.round(tRecord / opts.dt) + 1;
  let k = 0;
  const res = solveTransient(sys.nodeCount, [...sys.staticEls, ...sys.tieEls], sys.devices, {
    tStop: opts.tStop,
    dt: opts.dt,
    initialState: opts.initialState,
    onStep: (_t, view: SolutionView) => {
      k++;
      const idx = k - firstRecorded;
      if (idx < 0 || idx >= n) return;
      nodes.forEach(([a, b], s) => {
        series[s][idx] = a === undefined || b === undefined ? NaN : view.v(a) - view.v(b);
      });
    },
  });
  return {
    status: res.initial.converged ? 'ok' : 'no-converge',
    dt: opts.dt,
    t0: firstRecorded * opts.dt,
    series,
    failedSteps: res.failedSteps,
  };
}
