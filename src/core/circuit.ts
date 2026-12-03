import { localToWorld, nextTurn, rotateLocal } from './geometry';
import { getDefinition, getPins, requireDefinition, resolveParams } from './registry';
import type { CircuitDoc, Instance, Params, QuarterTurn, TerminalRef, Vec2, Wire, WireColor } from './types';
import { sameTerminal } from './types';

/**
 * Operaciones puras sobre el documento. Devuelven un documento nuevo (inmutable),
 * lo que permite deshacer/rehacer guardando referencias.
 */

let counter = 0;
export const newId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const touch = (doc: CircuitDoc): CircuitDoc => ({ ...doc, updatedAt: new Date().toISOString() });

export function nextLabel(doc: CircuitDoc, designator: string) {
  let max = 0;
  for (const id of doc.order) {
    const m = new RegExp(`^${designator}(\\d+)$`).exec(doc.instances[id]?.label ?? '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${designator}${max + 1}`;
}

export function addInstance(
  doc: CircuitDoc,
  type: string,
  position: Vec2,
  rotation: QuarterTurn = 0,
  params: Params = {},
  id = newId('c'),
): { doc: CircuitDoc; id: string } {
  const def = requireDefinition(type);
  const inst: Instance = {
    id,
    type,
    label: nextLabel(doc, def.designator),
    position,
    rotation,
    params: resolveParams(def, params),
  };
  return {
    id,
    doc: touch({ ...doc, instances: { ...doc.instances, [id]: inst }, order: [...doc.order, id] }),
  };
}

export function updateInstance(doc: CircuitDoc, id: string, patch: Partial<Instance>): CircuitDoc {
  const inst = doc.instances[id];
  if (!inst) return doc;
  const next = { ...inst, ...patch };
  let wires = doc.wires;
  let wireOrder = doc.wireOrder;
  // Si cambian los parámetros y algún pin deja de existir, se retiran sus cables.
  if (patch.params) {
    const def = getDefinition(inst.type);
    if (def) {
      const pins = getPins(def, resolveParams(def, next.params)).byId;
      const dead = doc.wireOrder.filter((wid) => {
        const w = doc.wires[wid];
        return (w.a.instance === id && !pins.has(w.a.pin)) || (w.b.instance === id && !pins.has(w.b.pin));
      });
      if (dead.length) {
        wires = { ...doc.wires };
        for (const d of dead) delete wires[d];
        wireOrder = doc.wireOrder.filter((w) => !dead.includes(w));
      }
    }
  }
  return touch({ ...doc, instances: { ...doc.instances, [id]: next }, wires, wireOrder });
}

/** Mueve varias instancias a la vez (p. ej. la protoboard con lo que lleva insertado). */
export function moveInstances(doc: CircuitDoc, moves: Record<string, Vec2>): CircuitDoc {
  const instances = { ...doc.instances };
  let changed = false;
  for (const [id, pos] of Object.entries(moves)) {
    const inst = instances[id];
    if (!inst || (inst.position.x === pos.x && inst.position.z === pos.z)) continue;
    instances[id] = { ...inst, position: pos };
    changed = true;
  }
  return changed ? touch({ ...doc, instances }) : doc;
}

/**
 * Gira una instancia 90° alrededor de su origen. Las instancias "llevadas" (insertadas en ella)
 * giran alrededor del mismo origen para conservar su posición relativa.
 */
export function rotateInstance(doc: CircuitDoc, id: string, carried: string[] = [], delta = 1): CircuitDoc {
  const host = doc.instances[id];
  if (!host) return doc;
  const instances = { ...doc.instances };
  instances[id] = { ...host, rotation: nextTurn(host.rotation, delta) };
  const turn = (((delta % 4) + 4) % 4) as QuarterTurn;
  for (const cid of carried) {
    const c = instances[cid];
    if (!c) continue;
    const rel = { x: c.position.x - host.position.x, z: c.position.z - host.position.z };
    const r = rotateLocal(rel, turn);
    instances[cid] = {
      ...c,
      position: localToWorld(r, host.position, 0),
      rotation: nextTurn(c.rotation, delta),
    };
  }
  return touch({ ...doc, instances });
}

export function removeInstances(doc: CircuitDoc, ids: string[]): CircuitDoc {
  const set = new Set(ids);
  const instances = { ...doc.instances };
  for (const id of ids) delete instances[id];
  const wires = { ...doc.wires };
  const wireOrder = doc.wireOrder.filter((wid) => {
    const w = doc.wires[wid];
    const dead = set.has(w.a.instance) || set.has(w.b.instance);
    if (dead) delete wires[wid];
    return !dead;
  });
  return touch({ ...doc, instances, order: doc.order.filter((i) => !set.has(i)), wires, wireOrder });
}

export function addWire(
  doc: CircuitDoc,
  a: TerminalRef,
  b: TerminalRef,
  color: WireColor,
  id = newId('w'),
): { doc: CircuitDoc; id: string | null } {
  if (sameTerminal(a, b)) return { doc, id: null };
  const exists = doc.wireOrder.some((wid) => {
    const w = doc.wires[wid];
    return (sameTerminal(w.a, a) && sameTerminal(w.b, b)) || (sameTerminal(w.a, b) && sameTerminal(w.b, a));
  });
  if (exists) return { doc, id: null };
  const wire: Wire = { id, a, b, color };
  return {
    id,
    doc: touch({ ...doc, wires: { ...doc.wires, [id]: wire }, wireOrder: [...doc.wireOrder, id] }),
  };
}

export function updateWire(doc: CircuitDoc, id: string, patch: Partial<Wire>): CircuitDoc {
  const w = doc.wires[id];
  if (!w) return doc;
  return touch({ ...doc, wires: { ...doc.wires, [id]: { ...w, ...patch } } });
}

export function removeWire(doc: CircuitDoc, id: string): CircuitDoc {
  if (!doc.wires[id]) return doc;
  const wires = { ...doc.wires };
  delete wires[id];
  return touch({ ...doc, wires, wireOrder: doc.wireOrder.filter((w) => w !== id) });
}
