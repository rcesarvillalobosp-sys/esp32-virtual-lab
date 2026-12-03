import { runClang } from '@yowasp/clang';
import { readFileSync } from 'node:fs';
import { WASI } from 'node:wasi';
const root = process.argv[2];
const files = {
  'improv.h': readFileSync(`${root}/components/improv_serial/include/improv.h`, 'utf8'),
  'improv.c': readFileSync(`${root}/components/improv_serial/improv.c`, 'utf8'),
  'test.c': readFileSync(`${root}/tests/test_improv.c`, 'utf8'),
};
let out;
try {
  out = await runClang(['clang', '--target=wasm32-wasip1', '-O2', '-std=c99', '-Wall', '-Wextra', '-Werror', '-I.', 'improv.c', 'test.c', '-o', 'test.wasm'], files);
} catch (e) { console.error('ERROR DE COMPILACIÓN\n', e.message); process.exit(2); }
const wasi = new WASI({ version: 'preview1', args: ['test'], returnOnExit: true });
const inst = await WebAssembly.instantiate(await WebAssembly.compile(out['test.wasm']), wasi.getImportObject());
process.exit(wasi.start(inst));
