import { describe, expect, it } from 'vitest';
import { buildNetlist } from '../core/netlist';
import { registerInstalledParts } from '../parts/definitions';
import { ELECTRICAL_MODELS } from '../parts/electrical';
import { createTelemetryDoc } from '../parts/examples';
import { simulate } from '../sim/simulate';
import { createEsp32Hal, type IoPort, type PinRuntime } from './esp32Hal';
import { runMicroPython } from './engines/micropython';
import { LINK_COMMON, TELEMETRY_RX_PY, TELEMETRY_TX_PY } from './examples';
import { resolveLinks } from './links';
import { EMPTY_SNAPSHOT, type DisplayFrame, type PeripheralSnapshot } from './peripherals';

registerInstalledParts();

/* Implementación de referencia en JS del formato de trama (para comprobar el firmware). */
const crc8 = (data: number[]) => {
  let crc = 0;
  for (const b of data) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc;
};
const frame = (tipo: number, seq: number, datos: number[] = []) => {
  const cuerpo = [tipo, seq, datos.length, ...datos];
  return [0x02, ...cuerpo, crc8(cuerpo)];
};
/** Extrae tramas completas de un flujo de bytes. */
const parseFrames = (bytes: number[]) => {
  const out: { tipo: number; seq: number; datos: number[]; ok: boolean }[] = [];
  for (let i = 0; i < bytes.length; ) {
    if (bytes[i] !== 0x02) {
      i++;
      continue;
    }
    const len = bytes[i + 3];
    const cuerpo = bytes.slice(i + 1, i + 4 + len);
    out.push({ tipo: cuerpo[0], seq: cuerpo[1], datos: cuerpo.slice(3), ok: crc8(cuerpo) === bytes[i + 4 + len] });
    i += 5 + len;
  }
  return out;
};

function port(opts: { volts?: Record<number, number>; budgetUs: number; onTx?: (bytes: number[], rx: number[]) => void; rx?: number[]; snapshot?: PeripheralSnapshot; onDisplay?: (id: string, f: DisplayFrame) => void }) {
  let t = 0;
  const serial: string[] = [];
  const pins: [number, PinRuntime][] = [];
  const tx: number[] = [];
  const rx = opts.rx ?? [];
  const p: IoPort = {
    peripherals: () => opts.snapshot ?? EMPTY_SNAPSHOT,
    display: (id, frame) => opts.onDisplay?.(id, frame),
    voltage: (g) => opts.volts?.[g] ?? NaN,
    setPin: (g, s) => pins.push([g, s]),
    sleep: (us) => {
      t += us;
      if (t > opts.budgetUs) throw new Error('__fin__');
    },
    now: () => t,
    serialOut: (s) => serial.push(s),
    serialAvailable: () => 0,
    serialRead: () => -1,
    warn: (w) => serial.push(`[aviso] ${w}`),
    uartConfig: () => {},
    uartWrite: (_p, b) => {
      tx.push(...b);
      opts.onTx?.(Array.from(b), rx);
    },
    uartAvailable: () => rx.length,
    uartRead: () => rx.shift() ?? -1,
  };
  return { p, serial, pins, tx, time: () => t };
}

describe('protocolo de enlace (MicroPython)', () => {
  it('CRC-8 coincide con el valor de verificación estándar y la trama se reconstruye', async () => {
    const f = port({ budgetUs: 1e9 });
    const r = await runMicroPython(
      `${LINK_COMMON}
print(hex(crc8(b"123456789")))
t = armar_trama(DATO, 5, b"\\x08\\x00")
rx = Receptor()
res = [rx.alimentar(b) for b in t]
print(res[-1])
mala = bytearray(t); mala[5] ^= 0x10
rx2 = Receptor()
print([rx2.alimentar(b) for b in mala][-1])`,
      createEsp32Hal(f.p),
      { stdout: (s) => f.serial.push(s) },
    );
    expect(r.outcome).toBe('finished');
    const lines = f.serial.join('').trim().split('\n');
    expect(lines[0]).toBe('0xf4'); // CRC-8/SMBUS("123456789") = 0xF4
    expect(lines[1]).toBe("(16, 5, b'\\x08\\x00')");
    expect(lines[2]).toBe("('CRC', 5, None)");
    expect(frame(0x10, 5, [8, 0])).toEqual([2, 0x10, 5, 2, 8, 0, crc8([0x10, 5, 2, 8, 0])]);
  });
});

describe('proyecto de telemetría UART', () => {
  it('el transmisor envía la lectura del ADC y avanza la secuencia con cada ACK', async () => {
    const f = port({
      volts: { 34: 1.625 },
      budgetUs: 1_000_000,
      // receptor de referencia: confirma cada trama de datos válida
      onTx: (bytes, rx) => {
        for (const fr of parseFrames(bytes)) if (fr.ok && fr.tipo === 0x10) rx.push(...frame(0x06, fr.seq));
      },
    });
    await runMicroPython(TELEMETRY_TX_PY, createEsp32Hal(f.p), { stdout: (s) => f.serial.push(s) });
    const out = f.serial.join('');
    expect(out).toContain('Transmisor listo');
    expect(out).toMatch(/TX #\s+0 valor=\s*\d+\s+ACK\s+\(1 intento\)/);
    expect(out).toMatch(/TX #\s+2 valor=/);
    const frames = parseFrames(f.tx);
    expect(frames.every((x) => x.ok && x.tipo === 0x10)).toBe(true);
    expect(frames.map((x) => x.seq).slice(0, 3)).toEqual([0, 1, 2]);
  });

  it('el transmisor retransmite si no llega el ACK y da la trama por perdida tras 3 reintentos', async () => {
    // 4 envíos × 250 ms de espera del ACK
    const f = port({ volts: { 34: 0.5 }, budgetUs: 1_200_000 });
    await runMicroPython(TELEMETRY_TX_PY, createEsp32Hal(f.p), { stdout: (s) => f.serial.push(s) });
    const frames = parseFrames(f.tx);
    expect(frames.slice(0, 4).map((x) => x.seq)).toEqual([0, 0, 0, 0]);
    expect(f.serial.join('')).toMatch(/TX #\s+0 .*PERDIDA\s+\(4 intentos\)/);
  });

  it('el receptor confirma, rechaza tramas corruptas, detecta duplicados y ajusta el PWM', async () => {
    const valida = frame(0x10, 0, [0x08, 0x00]); // 2048
    const corrupta = frame(0x10, 1, [0x0f, 0xff]);
    corrupta[5] ^= 0x04;
    const f = port({ budgetUs: 200_000, rx: [...valida, ...corrupta, ...valida] });
    await runMicroPython(TELEMETRY_RX_PY, createEsp32Hal(f.p), { stdout: (s) => f.serial.push(s) });
    const replies = parseFrames(f.tx).map((x) => [x.tipo, x.seq]);
    expect(replies).toEqual([
      [0x06, 0],
      [0x15, 1],
      [0x06, 0],
    ]);
    const out = f.serial.join('');
    expect(out).toMatch(/RX #\s+0\s+valor=2048/);
    expect(out).toContain('CRC erróneo');
    expect(out).toContain('duplicada');
    const pwm = f.pins.filter(([g, s]) => g === 4 && s.mode === 'pwm').pop()![1] as { duty: number };
    expect(pwm.duty).toBeCloseTo(2048 / 4095, 3);
  });

  it('el montaje forma dos enlaces UART cruzados con GND común y ambas placas alimentadas', () => {
    const doc = createTelemetryDoc();
    const nl = buildNetlist(doc);
    const ep = (board: string) => ({ board, port: 2, baud: 9600, tx: 17, rx: 16 });
    const links = resolveLinks(doc, nl, [ep('u1'), ep('u2')]);
    expect(links.map((l) => l.key).sort()).toEqual(['u1:2->u2:2', 'u2:2->u1:2']);
    expect(links.every((l) => l.commonGround)).toBe(true);
    const sim = simulate(doc, nl, ELECTRICAL_MODELS);
    expect(sim.instances.get('u1')!.values.powered).toBe(true);
    expect(sim.instances.get('u2')!.values.powered).toBe(true);
    // El cursor del potenciómetro (50 %) lleva la mitad de 3V3 a GPIO34.
    expect(Number(sim.instances.get('u1')!.values['io34.v'])).toBeCloseTo(3.3 / 2, 1);
  });
});
