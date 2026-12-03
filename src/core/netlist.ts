import { CONTACT_TOLERANCE, cellKey, distance2D, localToWorld } from './geometry';
import { getDefinition, getPins, resolveParams } from './registry';
import type {
  CircuitDoc,
  ComponentDefinition,
  Instance,
  Params,
  PinDefinition,
  TerminalRef,
  Vec2,
} from './types';
import { terminalKey } from './types';

export interface PlacedPin {
  key: string;
  ref: TerminalRef;
  pin: PinDefinition;
  instance: Instance;
  def: ComponentDefinition;
  world: Vec2;
}

export interface Contact {
  male: TerminalRef;
  socket: TerminalRef;
}

export interface Net {
  id: string;
  name: string;
  /** Todos los terminales (incluye huecos de protoboard). */
  terminals: TerminalRef[];
  /** Terminales que no son huecos: patas y pines de componentes. */
  componentTerminals: TerminalRef[];
  wires: string[];
}

export interface Mount {
  surface: string;
  baseY: number;
}

export interface Netlist {
  pins: Map<string, PlacedPin>;
  nets: Net[];
  netById: Map<string, Net>;
  /** terminalKey → id del nodo */
  netOf: Map<string, string>;
  contacts: Contact[];
  /** terminalKey del hueco → terminales (patas y cables) que lo ocupan */
  socketUsage: Map<string, TerminalRef[]>;
  /** instancia montada sobre una superficie (protoboard) */
  mounts: Map<string, Mount>;
  /** tipos de componente presentes en el documento pero sin plugin instalado */
  missingTypes: string[];
}

/* ───────────── unión-búsqueda ───────────── */

class DisjointSet {
  private parent: number[] = [];
  private rank: number[] = [];
  add() {
    this.parent.push(this.parent.length);
    this.rank.push(0);
    return this.parent.length - 1;
  }
  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]];
      i = this.parent[i];
    }
    return i;
  }
  union(a: number, b: number) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (this.rank[ra] < this.rank[rb]) this.parent[ra] = rb;
    else if (this.rank[ra] > this.rank[rb]) this.parent[rb] = ra;
    else {
      this.parent[rb] = ra;
      this.rank[ra]++;
    }
  }
}

/** Posiciones en mundo de todos los pines de una instancia. */
export function placePins(instance: Instance, def: ComponentDefinition): PlacedPin[] {
  const params = resolveParams(def, instance.params);
  return getPins(def, params).list.map((pin) => {
    const ref = { instance: instance.id, pin: pin.id };
    return {
      key: terminalKey(ref),
      ref,
      pin,
      instance,
      def,
      world: localToWorld(pin.local, instance.position, instance.rotation),
    };
  });
}

/** Índice espacial de huecos (socket) por celda de rejilla. */
function indexSockets(pins: Iterable<PlacedPin>) {
  const index = new Map<string, PlacedPin[]>();
  for (const p of pins) {
    if (p.pin.mount !== 'socket') continue;
    const k = cellKey(p.world);
    const list = index.get(k);
    if (list) list.push(p);
    else index.set(k, [p]);
  }
  return index;
}

function findSocket(index: Map<string, PlacedPin[]>, male: PlacedPin, exclude?: Set<string>) {
  const candidates = index.get(cellKey(male.world));
  if (!candidates) return undefined;
  return candidates.find(
    (s) =>
      s.instance.id !== male.instance.id &&
      !exclude?.has(s.instance.id) &&
      distance2D(s.world, male.world) <= CONTACT_TOLERANCE,
  );
}

const surfaceHeight = (def: ComponentDefinition, params: Params) => def.footprint(params).height;

export function buildNetlist(doc: CircuitDoc): Netlist {
  const pins = new Map<string, PlacedPin>();
  const missing = new Set<string>();

  for (const id of doc.order) {
    const inst = doc.instances[id];
    if (!inst) continue;
    const def = getDefinition(inst.type);
    if (!def) {
      missing.add(inst.type);
      continue;
    }
    for (const p of placePins(inst, def)) pins.set(p.key, p);
  }

  const ds = new DisjointSet();
  const indexOf = new Map<string, number>();
  for (const key of pins.keys()) indexOf.set(key, ds.add());
  const unite = (a: string, b: string) => {
    const ia = indexOf.get(a);
    const ib = indexOf.get(b);
    if (ia !== undefined && ib !== undefined) ds.union(ia, ib);
  };

  // 1. Conexiones internas declaradas por cada componente.
  for (const id of doc.order) {
    const inst = doc.instances[id];
    const def = inst && getDefinition(inst.type);
    if (!inst || !def?.internalConnections) continue;
    for (const group of def.internalConnections(resolveParams(def, inst.params))) {
      for (let i = 1; i < group.length; i++) {
        unite(`${id}/${group[0]}`, `${id}/${group[i]}`);
      }
    }
  }

  // 2. Contactos: patas insertadas en huecos.
  const sockets = indexSockets(pins.values());
  const contacts: Contact[] = [];
  const socketUsage = new Map<string, TerminalRef[]>();
  const mounts = new Map<string, Mount>();
  for (const p of pins.values()) {
    if (p.pin.mount !== 'male') continue;
    const s = findSocket(sockets, p);
    if (!s) continue;
    contacts.push({ male: p.ref, socket: s.ref });
    unite(p.key, s.key);
    const usage = socketUsage.get(s.key);
    if (usage) usage.push(p.ref);
    else socketUsage.set(s.key, [p.ref]);
    if (s.def.isMountSurface && !mounts.has(p.instance.id)) {
      mounts.set(p.instance.id, {
        surface: s.instance.id,
        baseY: surfaceHeight(s.def, resolveParams(s.def, s.instance.params)),
      });
    }
  }

  // 3. Cables.
  for (const wid of doc.wireOrder) {
    const w = doc.wires[wid];
    if (!w) continue;
    const ka = terminalKey(w.a);
    const kb = terminalKey(w.b);
    if (!pins.has(ka) || !pins.has(kb)) continue;
    unite(ka, kb);
    for (const k of [ka, kb]) {
      const pp = pins.get(k)!;
      if (pp.pin.mount !== 'socket') continue;
      const ref = { instance: `wire:${wid}`, pin: k === ka ? 'a' : 'b' };
      const usage = socketUsage.get(k);
      if (usage) usage.push(ref);
      else socketUsage.set(k, [ref]);
    }
  }

  // 4. Agrupar en nodos, en orden determinista (orden del documento y de los pines).
  const groups = new Map<number, PlacedPin[]>();
  for (const [key, p] of pins) {
    const root = ds.find(indexOf.get(key)!);
    const g = groups.get(root);
    if (g) g.push(p);
    else groups.set(root, [p]);
  }

  const wireNets = new Map<number, string[]>();
  for (const wid of doc.wireOrder) {
    const w = doc.wires[wid];
    const i = w && indexOf.get(terminalKey(w.a));
    if (i === undefined || i === null) continue;
    const root = ds.find(i);
    const list = wireNets.get(root);
    if (list) list.push(wid);
    else wireNets.set(root, [wid]);
  }

  const nets: Net[] = [];
  const netOf = new Map<string, string>();
  const usedNames = new Map<string, number>();
  let anonymous = 0;
  for (const [root, members] of groups) {
    const id = `n${nets.length + 1}`;
    const componentMembers = members.filter((m) => m.pin.mount !== 'socket' || !m.def.isMountSurface);
    let base = netName(members);
    if (!base) base = componentMembers.length ? `N${++anonymous}` : '';
    let name = base;
    if (base) {
      const n = (usedNames.get(base) ?? 0) + 1;
      usedNames.set(base, n);
      if (n > 1) name = `${base} (${n})`;
    }
    const net: Net = {
      id,
      name: name || id,
      terminals: members.map((m) => m.ref),
      componentTerminals: componentMembers.map((m) => m.ref),
      wires: wireNets.get(root) ?? [],
    };
    nets.push(net);
    for (const m of members) netOf.set(m.key, id);
  }

  return {
    pins,
    nets,
    netById: new Map(nets.map((n) => [n.id, n])),
    netOf,
    contacts,
    socketUsage,
    mounts,
    missingTypes: [...missing],
  };
}

const NAME_PRIORITY: Partial<Record<PinDefinition['role'], number>> = {
  ground: 0,
  'power-out': 1,
  'power-in': 2,
  gpio: 3,
  'gpio-input': 3,
  enable: 4,
};

/** Nombre de un nodo según el pin de mayor prioridad (GND, 3V3, VIN, GPIOx…). */
function netName(members: PlacedPin[]): string {
  let best: PlacedPin | undefined;
  for (const m of members) {
    const pr = NAME_PRIORITY[m.pin.role];
    if (pr === undefined) continue;
    if (!best || pr < NAME_PRIORITY[best.pin.role]!) best = m;
  }
  if (!best) return '';
  if (best.pin.role === 'ground') return 'GND';
  return best.pin.name ?? best.pin.label;
}

/** Nodos con al menos un terminal de componente: los que interesan al usuario. */
export const meaningfulNets = (nl: Netlist) => nl.nets.filter((n) => n.componentTerminals.length > 0);

export function netOfTerminal(nl: Netlist, ref: TerminalRef): Net | undefined {
  const id = nl.netOf.get(terminalKey(ref));
  return id ? nl.netById.get(id) : undefined;
}

/**
 * Comprueba dónde quedarían insertadas las patas de un componente que todavía no está
 * en el documento (fantasma de colocación). Devuelve la altura de montaje.
 */
export function probeMount(
  doc: CircuitDoc,
  nl: Netlist,
  candidate: Instance,
  def: ComponentDefinition,
  exclude: Set<string> = new Set(),
): Mount | undefined {
  const sockets = indexSockets(
    [...nl.pins.values()].filter((p) => p.def.isMountSurface && !exclude.has(p.instance.id)),
  );
  for (const p of placePins(candidate, def)) {
    if (p.pin.mount !== 'male') continue;
    const s = findSocket(sockets, p, exclude);
    if (s) {
      const surface = doc.instances[s.instance.id];
      return {
        surface: s.instance.id,
        baseY: surfaceHeight(s.def, resolveParams(s.def, surface?.params)),
      };
    }
  }
  return undefined;
}
