import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';
import { compileArduino } from './arduinoBuild';

/**
 * Servicio de compilación: POST /api/firmware/arduino { source } →
 * { ok, wasm (base64), diagnostics, log, ms }. Disponible en `vite dev` y `vite preview`;
 * en producción se puede alojar igual en un servicio Node.
 */
const MAX_SOURCE = 256 * 1024;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_SOURCE) {
        reject(new Error('El sketch supera 256 KB.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handle(req: IncomingMessage, res: ServerResponse, next: () => void) {
  if (req.url !== '/api/firmware/arduino') return next();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, log: 'Use POST.' }));
    return;
  }
  try {
    const { source } = JSON.parse(await readBody(req)) as { source?: unknown };
    if (typeof source !== 'string') throw new Error('Falta el código fuente.');
    const r = await compileArduino(source);
    res.end(
      JSON.stringify({
        ok: r.ok,
        diagnostics: r.diagnostics,
        log: r.log,
        ms: Math.round(r.ms),
        wasm: r.wasm ? Buffer.from(r.wasm).toString('base64') : undefined,
      }),
    );
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ ok: false, diagnostics: [], log: (err as Error).message }));
  }
}

/**
 * Sketches de ejemplo que se precompilan al construir la versión estática (Cloudflare Pages no
 * tiene un Node para el servicio de compilación): /prebuilt/<sha256 del código>.wasm. El
 * cliente los usa si el código no se ha modificado (src/firmware/runtime.ts).
 */
async function exampleSketches(): Promise<string[]> {
  const ex = await import('../../src/firmware/examples');
  const all = [...ex.FIRMWARE_EXAMPLES.filter((e) => e.language === 'arduino').map((e) => e.code), ex.defaultFirmware().arduino];
  for (const v of Object.values(ex)) if (typeof v === 'string' && /void\s+setup\s*\(/.test(v)) all.push(v);
  return [...new Set(all)];
}

export const sketchHash = (source: string) => createHash('sha256').update(source, 'utf8').digest('hex');

export function firmwareBuildPlugin(): Plugin {
  return {
    name: 'esp32lab-firmware-build',
    async generateBundle() {
      const sketches = await exampleSketches();
      for (const src of sketches) {
        const r = await compileArduino(src);
        if (!r.ok || !r.wasm) throw new Error(`No compila un sketch de ejemplo:\n${r.log}`);
        this.emitFile({ type: 'asset', fileName: `prebuilt/${sketchHash(src)}.wasm`, source: r.wasm });
      }
      this.info(`${sketches.length} sketches de ejemplo precompilados en /prebuilt`);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => void handle(req, res, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => void handle(req, res, next));
    },
  };
}
