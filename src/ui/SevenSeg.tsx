/**
 * Lectura de instrumento con dígitos de 7 segmentos en una ventana oscura empotrada.
 * Los segmentos apagados se intuyen, como en un display real.
 */

const SEGMENTS: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc',
  '8': 'abcdefg', '9': 'abcdfg', '-': 'g', ' ': '', O: 'abcdef', L: 'def', F: 'aefg', U: 'bcdef', S: 'acdfg',
  E: 'adefg', C: 'adef', P: 'abefg', A: 'abcefg', H: 'bcefg', n: 'ceg', o: 'cdeg', r: 'eg', d: 'bcdeg', t: 'defg',
};

function segPath(seg: string, x: number, h: number, t: number) {
  const w = h * 0.56;
  const hh = h / 2;
  const g = t * 0.12;
  const horiz = (y: number) =>
    `M${x + g + t / 2} ${y}L${x + g + t} ${y - t / 2}L${x + w - g - t} ${y - t / 2}L${x + w - g - t / 2} ${y}L${x + w - g - t} ${y + t / 2}L${x + g + t} ${y + t / 2}Z`;
  const vert = (xx: number, y0: number, y1: number) =>
    `M${xx} ${y0 + g + t / 2}L${xx + t / 2} ${y0 + g + t}L${xx + t / 2} ${y1 - g - t}L${xx} ${y1 - g - t / 2}L${xx - t / 2} ${y1 - g - t}L${xx - t / 2} ${y0 + g + t}Z`;
  switch (seg) {
    case 'a': return horiz(t / 2);
    case 'g': return horiz(hh);
    case 'd': return horiz(h - t / 2);
    case 'f': return vert(x + t / 2, 0, hh);
    case 'b': return vert(x + w - t / 2, 0, hh);
    case 'e': return vert(x + t / 2, hh, h);
    case 'c': return vert(x + w - t / 2, hh, h);
  }
  return '';
}

export type SegTone = 'green' | 'cyan' | 'red' | 'amber' | 'dim';
const TONES: Record<SegTone, string> = {
  green: '#7ef0b7',
  cyan: '#6ee6f4',
  red: '#ff6a4d',
  amber: '#ffc24d',
  dim: '#55706a',
};

export function SevenSeg({
  value,
  unit,
  cells = 5,
  height = 30,
  tone = 'green',
  label,
  className = '',
}: {
  value: string;
  unit?: string;
  cells?: number;
  height?: number;
  tone?: SegTone;
  label?: string;
  className?: string;
}) {
  const h = height;
  const w = h * 0.56;
  const gap = h * 0.18;
  const t = h * 0.12;
  const glyphs: { ch: string; dot: boolean }[] = [];
  for (const ch of value) {
    if ((ch === '.' || ch === ',') && glyphs.length) glyphs[glyphs.length - 1].dot = true;
    else glyphs.push({ ch, dot: false });
  }
  while (glyphs.length < cells) glyphs.unshift({ ch: ' ', dot: false });
  const shown = glyphs.slice(-cells);
  const width = cells * (w + gap);
  const color = TONES[tone];
  return (
    <div className={`readout inline-flex items-end gap-1.5 px-2.5 py-2 ${className}`} role="img" aria-label={`${label ? `${label}: ` : ''}${value} ${unit ?? ''}`}>
      <svg width={width} height={h} viewBox={`0 0 ${width} ${h}`} style={{ overflow: 'visible' }}>
        <g transform={`skewX(-6) translate(${h * 0.05} 0)`}>
          {shown.map((gl, k) => {
            const x = k * (w + gap);
            const lit = SEGMENTS[gl.ch] ?? '';
            return (
              <g key={k}>
                {'abcdefg'.split('').map((s) => (
                  <path key={s} d={segPath(s, x, h, t)} fill={lit.includes(s) ? color : 'rgba(255,255,255,0.045)'} />
                ))}
                <circle cx={x + w + gap / 2} cy={h - t / 2} r={t * 0.62} fill={gl.dot ? color : 'rgba(255,255,255,0.045)'} />
              </g>
            );
          })}
        </g>
      </svg>
      {unit && (
        <span className="pb-px font-cond text-[15px] font-semibold leading-none" style={{ color }}>
          {unit}
        </span>
      )}
    </div>
  );
}

/** Texto de 4–5 cifras para un valor físico con prefijo SI (para las lecturas). */
export function readoutDigits(value: number, unit: string, digits = 4): { text: string; unit: string } {
  if (!Number.isFinite(value)) return { text: '----', unit };
  const abs = Math.abs(value);
  const prefixes: [number, string][] = [
    [1e6, 'M'],
    [1e3, 'k'],
    [1, ''],
    [1e-3, 'm'],
    [1e-6, 'µ'],
  ];
  let [scale, prefix] = prefixes.find(([s]) => abs >= s * 0.9995) ?? [1e-6, 'µ'];
  if (abs < 1e-9) [scale, prefix] = [1, ''];
  const scaled = value / scale;
  const intDigits = Math.max(1, Math.floor(Math.log10(Math.abs(scaled) || 1)) + 1);
  return { text: scaled.toFixed(Math.max(0, digits - intDigits)), unit: `${prefix}${unit}` };
}
