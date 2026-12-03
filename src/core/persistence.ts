import { z } from 'zod';
import { getDefinition, getPins, resolveParams } from './registry';
import type { CircuitDoc, Instance, Wire } from './types';
import { DEFAULT_ENVIRONMENT, WIRE_COLORS } from './types';

/**
 * Formato de archivo de proyecto. Cualquier cambio incompatible sube `schemaVersion`
 * y añade una migración en MIGRATIONS.
 */
export const FILE_FORMAT = 'esp32-virtual-lab';
/** v1: circuito. v2: firmware de cada placa y ruido de canal de los cables. v3: ambiente. */
export const SCHEMA_VERSION = 3;

const vec2 = z.object({ x: z.number().finite(), z: z.number().finite() });
const terminal = z.object({ instance: z.string().min(1), pin: z.string().min(1) });

const instanceSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  label: z.string(),
  position: vec2,
  rotation: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});

const wireSchema = z.object({
  id: z.string().min(1),
  a: terminal,
  b: terminal,
  color: z.enum(WIRE_COLORS),
  ber: z.number().min(0).max(0.5).optional(),
});

const firmwareSchema = z.object({
  language: z.enum(['micropython', 'arduino']),
  micropython: z.string(),
  arduino: z.string(),
});

const fileSchema = z.object({
  format: z.literal(FILE_FORMAT),
  schemaVersion: z.number().int().positive(),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  circuit: z.object({
    instances: z.array(instanceSchema),
    wires: z.array(wireSchema),
  }),
  firmware: z.record(z.string(), firmwareSchema),
  environment: z.object({
    temperature: z.number().min(-40).max(125),
    humidity: z.number().min(0).max(100),
    lux: z.number().min(0).max(200000),
    pressure: z.number().min(300).max(1100),
    person: z
      .object({ mode: z.enum(['none', 'still', 'walking', 'roaming']), x: z.number().min(0).max(6), y: z.number().min(0).max(4) })
      .optional(),
  }),
});

export type ProjectFile = z.infer<typeof fileSchema>;

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;
/** MIGRATIONS[n] convierte un archivo de la versión n a la n+1. */
const MIGRATIONS: Record<number, Migration> = {
  1: (raw) => ({ ...raw, schemaVersion: 2, firmware: {} }),
  2: (raw) => ({ ...raw, schemaVersion: 3, environment: { ...DEFAULT_ENVIRONMENT } }),
};

export function serializeDoc(doc: CircuitDoc): ProjectFile {
  return {
    format: FILE_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    name: doc.name,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    circuit: {
      instances: doc.order.map((id) => doc.instances[id]).filter(Boolean),
      wires: doc.wireOrder.map((id) => doc.wires[id]).filter(Boolean),
    },
    firmware: Object.fromEntries(Object.entries(doc.firmware ?? {}).filter(([id]) => doc.instances[id])),
    environment: doc.environment ?? { ...DEFAULT_ENVIRONMENT },
  };
}

export interface LoadResult {
  doc: CircuitDoc;
  warnings: string[];
}

export class ProjectFileError extends Error {}

export function deserializeDoc(input: unknown): LoadResult {
  if (!input || typeof input !== 'object') {
    throw new ProjectFileError('El archivo no contiene un objeto JSON.');
  }
  let raw = input as Record<string, unknown>;
  if (raw.format !== FILE_FORMAT) {
    throw new ProjectFileError('No es un proyecto de ESP32 Virtual Lab (falta "format").');
  }
  let version = Number(raw.schemaVersion);
  if (version > SCHEMA_VERSION) {
    throw new ProjectFileError(
      `El proyecto usa el formato v${version} y esta versión del laboratorio solo lee hasta v${SCHEMA_VERSION}. Actualice la aplicación.`,
    );
  }
  while (version < SCHEMA_VERSION) {
    const migrate = MIGRATIONS[version];
    if (!migrate) throw new ProjectFileError(`No hay migración desde el formato v${version}.`);
    raw = migrate(raw);
    version++;
  }

  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ProjectFileError(
      `Proyecto dañado: ${first.path.join('.') || 'raíz'} — ${first.message}`,
    );
  }

  const file = parsed.data;
  const warnings: string[] = [];
  const instances: Record<string, Instance> = {};
  const order: string[] = [];
  for (const inst of file.circuit.instances) {
    if (instances[inst.id]) {
      warnings.push(`Componente duplicado ${inst.id} omitido.`);
      continue;
    }
    if (!getDefinition(inst.type)) {
      warnings.push(
        `"${inst.label}" usa el componente "${inst.type}", que no está instalado; se omitió.`,
      );
      continue;
    }
    instances[inst.id] = inst;
    order.push(inst.id);
  }

  const wires: Record<string, Wire> = {};
  const wireOrder: string[] = [];
  const pinExists = (t: { instance: string; pin: string }) => {
    const inst = instances[t.instance];
    if (!inst) return false;
    const def = getDefinition(inst.type)!;
    return getPins(def, resolveParams(def, inst.params)).byId.has(t.pin);
  };
  for (const w of file.circuit.wires) {
    if (!pinExists(w.a) || !pinExists(w.b)) {
      warnings.push(`Cable ${w.id} apunta a un terminal inexistente; se omitió.`);
      continue;
    }
    wires[w.id] = w;
    wireOrder.push(w.id);
  }

  return {
    doc: {
      name: file.name,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
      instances,
      order,
      wires,
      wireOrder,
      firmware: Object.fromEntries(Object.entries(file.firmware).filter(([id]) => instances[id])),
      environment: file.environment,
    },
    warnings,
  };
}

export function emptyDoc(name = 'Proyecto sin título'): CircuitDoc {
  const now = new Date().toISOString();
  return { name, instances: {}, order: [], wires: {}, wireOrder: [], createdAt: now, updatedAt: now };
}
