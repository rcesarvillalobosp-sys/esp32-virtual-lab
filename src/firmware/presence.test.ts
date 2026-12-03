/**
 * Proyecto «Presencia por Wi-Fi» de extremo a extremo: el firmware real (Arduino con la biblioteca
 * csi_presence en C, y su traducción a MicroPython) lee el CSI del modelo de canal mientras una
 * persona entra caminando, se queda quieta y se va.
 */
import { describe, expect, it } from 'vitest';
import { compileArduino } from '../../firmware/build/arduinoBuild';
import type { Person } from '../net/csi';
import { createEsp32Hal, type IoPort } from './esp32Hal';
import { runMicroPython } from './engines/micropython';
import { runWasmSketch } from './engines/wasmSketch';
import { PRESENCE_INO, PRESENCE_PY } from './examplesPresence';
import { EMPTY_SNAPSHOT } from './peripherals';
import type { NetPacket } from './shared';

/** Guion de la sala (s de simulación): vacía mientras calibra, camina, se queda quieta y se va. */
const ESCENA: [number, Person][] = [
  [0, { mode: 'none', x: 3, y: 2.3 }],
  [40, { mode: 'walking', x: 3, y: 2 }],
  [60, { mode: 'still', x: 3, y: 2.3 }],
  [85, { mode: 'none', x: 3, y: 2.3 }],
];
const FIN_S = 110;
const personAt = (s: number) => [...ESCENA].reverse().find(([t]) => s >= t)![1];

function port(out: string[]) {
  let t = 0;
  const inbox: NetPacket[] = [];
  const p: IoPort = {
    voltage: () => NaN,
    setPin: () => {},
    sleep: (us) => {
      t += us;
      if (t > FIN_S * 1e6) throw new Error('__fin__');
    },
    now: () => t,
    serialOut: (s) => out.push(s),
    serialAvailable: () => 0,
    serialRead: () => -1,
    warn: () => {},
    uartConfig: () => {},
    uartWrite: () => {},
    uartAvailable: () => 0,
    uartRead: () => -1,
    peripherals: () => ({
      ...EMPTY_SNAPSHOT,
      env: { ...EMPTY_SNAPSHOT.env, person: personAt(t / 1e6) },
      aps: [{ ssid: 'LabESP32', rssi: -50, channel: 6, open: false }],
      csi: { distance: 4, rssi: -50, channel: 6 },
    }),
    display: () => {},
    netSend: (req) => {
      if (req.op === 'wifi-connect') inbox.push({ t: 'wifi', ok: true, ip: '192.168.4.100', ssid: 'LabESP32', rssi: -50, channel: 6 });
    },
    netRecv: () => inbox.shift() ?? null,
  };
  return p;
}

/** Estados de las líneas JSON por segundo de simulación. */
function estados(text: string) {
  return text
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l) as { t: number; estado: string; mov: number; umbral_mov: number; pres: number; umbral_pres: number })
    .map((j) => ({ s: j.t / 1000, ...j }));
}

function comprobar(text: string) {
  const e = estados(text);
  const en = (a: number, b: number) => e.filter((x) => x.s >= a && x.s < b).map((x) => x.estado);
  if (process.env.TRAZA) console.log(e.map((x) => `${x.s.toFixed(0)}:${x.estado[0]} m=${x.mov.toExponential(1)}/${x.umbral_mov.toExponential(1)} p=${x.pres.toFixed(3)}/${x.umbral_pres.toFixed(3)}`).join('\n'));
  expect(e.length).toBeGreaterThan(90);
  // Calibración terminada y sala vacía sin falsas alarmas (de 25 a 40 s).
  expect(en(25, 40).every((s) => s === 'vacio')).toBe(true);
  // Caminando: movimiento detectado en menos de 3 s.
  expect(en(40, 43)).toContain('movimiento');
  // Quieta: nunca "vacío" mientras está (deja 5 s para que la media de 3 s se asiente).
  expect(en(65, 85).every((s) => s !== 'vacio')).toBe(true);
  expect(en(65, 85)).toContain('presencia');
  // Se va: vuelve a vacío (retención de 5 s + media de 3 s + histéresis).
  expect(en(100, FIN_S).every((s) => s === 'vacio')).toBe(true);
  return e;
}

describe('Presencia por Wi-Fi en el laboratorio', () => {
  it('Arduino con la biblioteca csi_presence en C', async () => {
    const build = await compileArduino(PRESENCE_INO);
    expect(build.log).not.toMatch(/error/);
    expect(build.ok).toBe(true);
    const out: string[] = [];
    try {
      runWasmSketch(build.wasm!, createEsp32Hal(port(out)), { stdout: (s) => out.push(s) });
    } catch (err) {
      if ((err as Error).message !== '__fin__') throw err;
    }
    const text = out.join('');
    expect(text).toMatch(/Calibrando 20 s/);
    comprobar(text);
  });

  it('MicroPython con el algoritmo traducido', async () => {
    const out: string[] = [];
    await runMicroPython(PRESENCE_PY, createEsp32Hal(port(out)), { stdout: (s) => out.push(s) });
    const text = out.join('');
    expect(text).toMatch(/Calibrado: umbral movimiento/);
    comprobar(text);
  });
});
