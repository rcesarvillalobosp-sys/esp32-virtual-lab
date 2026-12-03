/**
 * Modelo de línea serie asíncrona (UART, 8N1) a nivel de bit.
 *
 * El transmisor genera la forma de onda NRZ de cada byte (arranque 0, 8 bits de datos con el
 * menos significativo primero, parada 1). El canal puede invertir bits con una tasa de error
 * (BER) reproducible. El receptor detecta el flanco de bajada del bit de arranque y muestrea
 * en el centro de cada bit a SU propia velocidad: si los baudios no coinciden, aparecen bytes
 * corruptos y errores de trama, como en un enlace real.
 */

/** Generador pseudoaleatorio determinista (mulberry32): mismas condiciones, mismos errores. */
export function seededRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface TransferResult {
  bytes: number[];
  framingErrors: number;
  bitErrors: number;
}

export function uartTransfer(
  data: ArrayLike<number>,
  txBaud: number,
  rxBaud: number,
  ber = 0,
  rng: () => number = Math.random,
): TransferResult {
  const n = data.length;
  if (!n) return { bytes: [], framingErrors: 0, bitErrors: 0 };
  // 1. Tren de bits del transmisor.
  const bits: number[] = [];
  for (let k = 0; k < n; k++) {
    const b = data[k] & 0xff;
    bits.push(0);
    for (let i = 0; i < 8; i++) bits.push((b >> i) & 1);
    bits.push(1);
  }
  let bitErrors = 0;
  if (ber > 0) {
    for (let i = 0; i < bits.length; i++) {
      if (rng() < ber) {
        bits[i] ^= 1;
        bitErrors++;
      }
    }
  }
  const sameRate = Math.abs(rxBaud - txBaud) / txBaud < 1e-9;
  if (sameRate && bitErrors === 0) return { bytes: Array.from(data, (b) => b & 0xff), framingErrors: 0, bitErrors: 0 };

  // 2. Receptor muestreando a su velocidad. Tiempo en unidades de bit del transmisor.
  const total = bits.length;
  const level = (t: number) => {
    const i = Math.floor(t);
    return i < 0 || i >= total ? 1 : bits[i];
  };
  const ratio = txBaud / rxBaud; // duración de un bit del receptor, en bits del transmisor
  const step = 1 / 16;
  const out: number[] = [];
  let framingErrors = 0;
  let t = 0;
  let prev = 1;
  while (t < total) {
    const cur = level(t);
    if (prev === 1 && cur === 0) {
      // flanco de arranque: comprobar el centro del bit de arranque
      if (level(t + ratio * 0.5) !== 0) {
        prev = cur;
        t += step;
        continue;
      }
      let byte = 0;
      for (let i = 0; i < 8; i++) byte |= level(t + ratio * (1.5 + i)) << i;
      const stopAt = t + ratio * 9.5;
      if (level(stopAt) !== 1) framingErrors++;
      out.push(byte);
      t = stopAt;
      prev = level(t);
      continue;
    }
    prev = cur;
    t += step;
  }
  return { bytes: out, framingErrors, bitErrors };
}

/** Duración de la transmisión de `n` bytes 8N1 (s). */
export const uartSeconds = (n: number, baud: number) => (n * 10) / baud;
