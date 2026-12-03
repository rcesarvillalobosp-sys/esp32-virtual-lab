import type { ComponentDefinition, Params, PinDefinition } from './types';

/**
 * Registro de definiciones de componentes. Los plugins se registran al arrancar
 * (src/parts/index.ts). El núcleo nunca conoce componentes concretos.
 */
const definitions = new Map<string, ComponentDefinition>();

export function registerDefinition(def: ComponentDefinition) {
  if (definitions.has(def.id)) {
    throw new Error(`Componente duplicado en el registro: ${def.id}`);
  }
  definitions.set(def.id, def);
}

export function getDefinition(id: string): ComponentDefinition | undefined {
  return definitions.get(id);
}

export function requireDefinition(id: string): ComponentDefinition {
  const def = definitions.get(id);
  if (!def) throw new Error(`Componente no registrado: ${id}`);
  return def;
}

export function listDefinitions(): ComponentDefinition[] {
  return [...definitions.values()];
}

/** Parámetros por defecto, mezclados con los guardados. */
export function resolveParams(def: ComponentDefinition, params: Params = {}): Params {
  const out: Params = {};
  for (const p of def.params) out[p.key] = p.default;
  return { ...out, ...params };
}

/* Caché de pines por (tipo, parámetros): la protoboard tiene 830 y se consulta a menudo. */
const pinCache = new Map<string, { list: PinDefinition[]; byId: Map<string, PinDefinition> }>();

export function getPins(def: ComponentDefinition, params: Params) {
  const key = `${def.id}|${JSON.stringify(params)}`;
  let entry = pinCache.get(key);
  if (!entry) {
    const list = def.pins(params);
    entry = { list, byId: new Map(list.map((p) => [p.id, p])) };
    pinCache.set(key, entry);
    if (pinCache.size > 500) pinCache.delete(pinCache.keys().next().value!);
  }
  return entry;
}

/** Solo para pruebas. */
export function __resetRegistry() {
  definitions.clear();
  pinCache.clear();
}
