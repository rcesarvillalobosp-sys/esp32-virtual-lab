/**
 * Código de colores de resistencias (IEC 60062) y utilidades de valores.
 */

export const BAND_COLORS = [
  'black',
  'brown',
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'violet',
  'grey',
  'white',
] as const;

export type BandColor = (typeof BAND_COLORS)[number] | 'gold' | 'silver';

export const BAND_HEX: Record<BandColor, string> = {
  black: '#1b1b1b',
  brown: '#6b3a1e',
  red: '#c4231c',
  orange: '#e3731c',
  yellow: '#e8c51b',
  green: '#2f8f3a',
  blue: '#2459b8',
  violet: '#7a3fb0',
  grey: '#8c8c8c',
  white: '#f2f2f2',
  gold: '#c9a227',
  silver: '#b9bec4',
};

export const BAND_NAME_ES: Record<BandColor, string> = {
  black: 'negro',
  brown: 'marrón',
  red: 'rojo',
  orange: 'naranja',
  yellow: 'amarillo',
  green: 'verde',
  blue: 'azul',
  violet: 'violeta',
  grey: 'gris',
  white: 'blanco',
  gold: 'oro',
  silver: 'plata',
};

const TOLERANCE_COLOR: Record<string, BandColor> = {
  '1': 'brown',
  '2': 'red',
  '5': 'gold',
  '10': 'silver',
};

export const E24 = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8,
  7.5, 8.2, 9.1,
];

/**
 * Interpreta valores como "220", "4k7", "4.7k", "10K", "1M", "2,2 kΩ", "0R47".
 * Devuelve ohmios o null si no es válido.
 */
export function parseResistance(input: string): number | null {
  const s = input.trim().replace(/\s|Ω|ohm(s)?/gi, '').replace(',', '.');
  if (!s) return null;
  const m = /^(\d*\.?\d*)([rRkKmMgG]?)(\d*)$/.exec(s);
  if (!m) return null;
  const [, whole, suffix, frac] = m;
  if (!whole && !frac) return null;
  const mult = { '': 1, r: 1, R: 1, k: 1e3, K: 1e3, m: 1e6, M: 1e6, g: 1e9, G: 1e9 }[suffix] ?? 1;
  let num: number;
  if (frac) {
    if (whole.includes('.') || !suffix) return null;
    num = parseFloat(`${whole || '0'}.${frac}`);
  } else {
    num = parseFloat(whole);
  }
  if (!Number.isFinite(num) || num <= 0) return null;
  const v = num * mult;
  return v > 1e9 ? null : roundSig(v, 4);
}

const roundSig = (v: number, digits: number) => {
  const p = Math.pow(10, digits - Math.ceil(Math.log10(Math.abs(v))));
  return Math.round(v * p) / p;
};

export function formatResistance(ohms: number): string {
  const fmt = (n: number) =>
    n.toLocaleString('es', { maximumFractionDigits: 2, useGrouping: false });
  if (ohms >= 1e6) return `${fmt(ohms / 1e6)} MΩ`;
  if (ohms >= 1e3) return `${fmt(ohms / 1e3)} kΩ`;
  return `${fmt(ohms)} Ω`;
}

/** Notación compacta usada en las placas: 4k7, 220R, 1M. */
export function compactResistance(ohms: number): string {
  const pick = (n: number, unit: string) => {
    const [i, d] = String(roundSig(n, 3)).split('.');
    return d ? `${i}${unit}${d}` : `${i}${unit === 'R' ? 'R' : unit}`;
  };
  if (ohms >= 1e6) return pick(ohms / 1e6, 'M');
  if (ohms >= 1e3) return pick(ohms / 1e3, 'k');
  return pick(ohms, 'R');
}

/**
 * Bandas de color. Tolerancia 5 % o 10 % → 4 bandas (2 cifras); 1 % o 2 % → 5 bandas (3 cifras).
 * Si el valor no cabe en 2 cifras significativas, se usan 5 bandas igualmente.
 */
export function colorBands(ohms: number, tolerancePct: number): BandColor[] {
  const tol = TOLERANCE_COLOR[String(tolerancePct)] ?? 'gold';
  let digits = tolerancePct <= 2 ? 3 : 2;
  const sig = (d: number) => {
    const exp = Math.floor(Math.log10(ohms)) - (d - 1);
    const mant = Math.round(ohms / Math.pow(10, exp));
    return { exp, mant };
  };
  let { exp, mant } = sig(digits);
  if (digits === 2 && Math.abs(mant * Math.pow(10, exp) - ohms) / ohms > 1e-6) {
    digits = 3;
    ({ exp, mant } = sig(3));
  }
  if (mant >= Math.pow(10, digits)) {
    mant /= 10;
    exp += 1;
  }
  const digitColors = String(mant)
    .padStart(digits, '0')
    .split('')
    .map((c) => BAND_COLORS[Number(c)]);
  let multiplier: BandColor;
  if (exp === -1) multiplier = 'gold';
  else if (exp === -2) multiplier = 'silver';
  else multiplier = BAND_COLORS[Math.max(0, Math.min(9, exp))];
  return [...digitColors, multiplier, tol];
}

export function isE24(ohms: number) {
  const exp = Math.floor(Math.log10(ohms));
  const m = roundSig(ohms / Math.pow(10, exp), 2);
  return E24.some((e) => Math.abs(e - m) < 1e-9);
}
