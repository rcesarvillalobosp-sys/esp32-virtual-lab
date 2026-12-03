import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { firmwareBuildPlugin } from './firmware/build/vitePlugin';

/**
 * Aislamiento entre orígenes (COOP/COEP): habilita SharedArrayBuffer y Atomics.wait, que el
 * firmware usa para esperar (delay/sleep) sin bloquear la interfaz y para leer en tiempo real
 * las tensiones del circuito (ADC, digitalRead).
 */
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [react(), tailwindcss(), firmwareBuildPlugin()],
  server: { port: 5173, strictPort: true, headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@micropython/micropython-webassembly-pyscript'] },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'firmware/**/*.test.ts'],
    testTimeout: 120_000,
  },
});
