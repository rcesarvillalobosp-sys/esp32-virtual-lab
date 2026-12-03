/** Formato de magnitudes con prefijos SI y coma decimal. */

const PREFIXES: [number, string][] = [
  [1e9, 'G'],
  [1e6, 'M'],
  [1e3, 'k'],
  [1, ''],
  [1e-3, 'm'],
  [1e-6, 'µ'],
  [1e-9, 'n'],
  [1e-12, 'p'],
];

export function si(value: number, unit: string, digits = 3): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs < 1e-12) return `0 ${unit}`;
  const [scale, prefix] = PREFIXES.find(([s]) => abs >= s * 0.9995) ?? PREFIXES[PREFIXES.length - 1];
  const scaled = value / scale;
  const decimals = Math.max(0, digits - 1 - Math.floor(Math.log10(Math.abs(scaled) || 1)));
  return `${scaled.toLocaleString('es', { minimumFractionDigits: Math.min(decimals, 3), maximumFractionDigits: Math.min(decimals, 3) })} ${prefix}${unit}`;
}

export const volts = (v: number) => si(v, 'V', 3);
export const amps = (i: number) => si(i, 'A', 3);
export const watts = (p: number) => si(p, 'W', 3);
export const ohms = (r: number) => si(r, 'Ω', 4);

/**
 * Lectura de un instrumento de 6000 cuentas: devuelve los dígitos (con punto decimal) y el
 * prefijo, como en una pantalla de 7 segmentos. "OL" cuando se sale de escala.
 */
export function meterDigits(value: number, unit: string, maxAbs = Infinity): { text: string; unit: string } {
  if (!Number.isFinite(value) || Math.abs(value) > maxAbs) return { text: 'OL', unit };
  const abs = Math.abs(value);
  let scale = 1;
  let prefix = '';
  for (const [s, p] of PREFIXES) {
    if (abs >= s * 0.6 || s === 1e-9) {
      scale = s;
      prefix = p;
      break;
    }
  }
  if (abs < 1e-12) {
    scale = 1;
    prefix = '';
  }
  const scaled = value / scale;
  const intDigits = Math.max(1, Math.floor(Math.log10(Math.abs(scaled) || 1)) + 1);
  const decimals = Math.max(0, 4 - intDigits);
  return { text: scaled.toFixed(decimals), unit: `${prefix}${unit}` };
}
