/**
 * Compilación real de sketches Arduino con Clang/LLD (YoWASP, compilado a WebAssembly).
 * Corre en Node (servidor de desarrollo o servicio de compilación); no ejecuta código nativo:
 * tanto el compilador como el resultado son WebAssembly aislado.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDiagnostics, preprocessSketch, type Diagnostic } from './prototypes';

const HAL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'arduino');
// -I. permite `#include <Wire.h>`, `<DHT.h>`… con las cabeceras de la HAL.
const TARGET = ['--target=wasm32-wasip1', '-O2', '-fno-exceptions', '-fno-rtti', '-I.'];
/** Modelo "reactor": sin main(); el simulador llama a setup() y loop(). Solo al enlazar. */
const LINK = [...TARGET, '-mexec-model=reactor'];

export interface BuildResult {
  ok: boolean;
  wasm?: Uint8Array;
  diagnostics: Diagnostic[];
  log: string;
  ms: number;
}

type ClangModule = typeof import('@yowasp/clang');
let clangPromise: Promise<ClangModule> | null = null;
let halObjects: Record<string, Uint8Array> | null = null;
let queue: Promise<unknown> = Promise.resolve();

const loadClang = () => (clangPromise ??= import('@yowasp/clang'));

async function run(args: string[], files: Record<string, string | Uint8Array>) {
  // `runClang` existe en el paquete (ver su README) aunque sus tipos solo declaran `commands`.
  const { runClang } = (await loadClang()) as unknown as {
    runClang: (args: string[], files: Record<string, string | Uint8Array>, opts: object) => Promise<Record<string, unknown>>;
  };
  let stderr = '';
  const decoder = new TextDecoder();
  const options = {
    stdout: (b: Uint8Array | null) => {
      if (b) stderr += decoder.decode(b);
    },
    stderr: (b: Uint8Array | null) => {
      if (b) stderr += decoder.decode(b);
    },
  };
  try {
    const out = (await runClang(args, files, options)) as Record<string, unknown> | undefined;
    return { ok: true, out: out ?? {}, stderr };
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err) return { ok: false, out: {}, stderr };
    throw err;
  }
}

/**
 * Fuentes de la HAL: Arduino.h/.cpp, las cabeceras de biblioteca (Wire.h, DHT.h, Servo.h…) y las
 * bibliotecas en C (csi_presence.c, copia de la del proyecto esp32-wifi-presence).
 */
function halSources(): Record<string, string> {
  return Object.fromEntries(
    readdirSync(HAL_DIR)
      .filter((f) => /\.(h|c|cpp)$/.test(f))
      .map((f) => [f, readFileSync(join(HAL_DIR, f), 'utf8')]),
  );
}

/** Bibliotecas en C99 que se enlazan con cada sketch (se compilan tal cual, como C). */
const C_LIBS = ['csi_presence.c'];

/** Compila la HAL una vez y la reutiliza en cada sketch: Arduino.o y un .o por biblioteca en C. */
async function ensureHal(): Promise<Record<string, Uint8Array>> {
  if (halObjects) return halObjects;
  const objs: Record<string, Uint8Array> = {};
  const r = await run(['clang++', ...TARGET, '-c', 'Arduino.cpp', '-o', 'Arduino.o'], halSources());
  const obj = r.out['Arduino.o'];
  if (!r.ok || !(obj instanceof Uint8Array)) throw new Error(`No se pudo compilar la HAL de Arduino:\n${r.stderr}`);
  objs['Arduino.o'] = obj;
  for (const lib of C_LIBS) {
    const o = lib.replace(/\.c$/, '.o');
    const c = await run(['clang', '--target=wasm32-wasip1', '-O2', '-std=c99', '-I.', '-c', lib, '-o', o], halSources());
    const co = c.out[o];
    if (!c.ok || !(co instanceof Uint8Array)) throw new Error(`No se pudo compilar ${lib}:\n${c.stderr}`);
    objs[o] = co;
  }
  halObjects = objs;
  return objs;
}

export function compileArduino(source: string): Promise<BuildResult> {
  const job = queue.then(async (): Promise<BuildResult> => {
    const t0 = performance.now();
    const hal = await ensureHal();
    const files = { ...halSources(), 'sketch.cpp': preprocessSketch(source), ...hal };
    const compile = await run(['clang++', ...TARGET, '-Wall', '-c', 'sketch.cpp', '-o', 'sketch.o'], files);
    const sketchObj = compile.out['sketch.o'];
    if (!compile.ok || !(sketchObj instanceof Uint8Array)) {
      return { ok: false, diagnostics: parseDiagnostics(compile.stderr), log: compile.stderr, ms: performance.now() - t0 };
    }
    const link = await run(['clang++', ...LINK, 'sketch.o', ...Object.keys(hal), '-o', 'firmware.wasm'], {
      'sketch.o': sketchObj,
      ...hal,
    });
    const wasm = link.out['firmware.wasm'];
    const log = [compile.stderr, link.stderr].filter(Boolean).join('\n');
    if (!link.ok || !(wasm instanceof Uint8Array)) {
      return { ok: false, diagnostics: parseDiagnostics(link.stderr), log: log || 'Error de enlazado.', ms: performance.now() - t0 };
    }
    return { ok: true, wasm, diagnostics: parseDiagnostics(compile.stderr), log, ms: performance.now() - t0 };
  });
  queue = job.catch(() => undefined);
  return job;
}
