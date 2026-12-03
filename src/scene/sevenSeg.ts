/**
 * Dígitos de 7 segmentos dibujados con polígonos (como en un LCD o un display LED real).
 * Se usan en las pantallas 3D de los instrumentos y en las lecturas de la interfaz.
 */

//        a
//      f   b
//        g
//      e   c
//        d
const SEGMENTS: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc',
  '8': 'abcdefg', '9': 'abcdfg', '-': 'g', ' ': '', O: 'abcdef', L: 'def', F: 'aefg', U: 'bcdef', S: 'acdfg',
  E: 'adefg', C: 'adef', P: 'abefg', A: 'abcefg', H: 'bcefg', n: 'ceg', o: 'cdeg', r: 'eg', d: 'bcdeg', t: 'defg',
};

export interface SegStyle {
  on: string;
  off?: string;
  /** Inclinación de los dígitos (radianes, como en los displays reales). */
  skew?: number;
}

/** Ancho de un dígito para una altura dada. */
export const segWidth = (h: number) => h * 0.56;

function drawSegment(ctx: CanvasRenderingContext2D, seg: string, x: number, y: number, w: number, h: number, t: number) {
  const hh = h / 2;
  const g = t * 0.12;
  const horiz = (yy: number) => {
    ctx.beginPath();
    ctx.moveTo(x + g + t / 2, yy);
    ctx.lineTo(x + g + t, yy - t / 2);
    ctx.lineTo(x + w - g - t, yy - t / 2);
    ctx.lineTo(x + w - g - t / 2, yy);
    ctx.lineTo(x + w - g - t, yy + t / 2);
    ctx.lineTo(x + g + t, yy + t / 2);
    ctx.closePath();
    ctx.fill();
  };
  const vert = (xx: number, y0: number, y1: number) => {
    ctx.beginPath();
    ctx.moveTo(xx, y0 + g + t / 2);
    ctx.lineTo(xx + t / 2, y0 + g + t);
    ctx.lineTo(xx + t / 2, y1 - g - t);
    ctx.lineTo(xx, y1 - g - t / 2);
    ctx.lineTo(xx - t / 2, y1 - g - t);
    ctx.lineTo(xx - t / 2, y0 + g + t);
    ctx.closePath();
    ctx.fill();
  };
  switch (seg) {
    case 'a': return horiz(y + t / 2);
    case 'g': return horiz(y + hh);
    case 'd': return horiz(y + h - t / 2);
    case 'f': return vert(x + t / 2, y, y + hh);
    case 'b': return vert(x + w - t / 2, y, y + hh);
    case 'e': return vert(x + t / 2, y + hh, y + h);
    case 'c': return vert(x + w - t / 2, y + hh, y + h);
  }
}

/**
 * Dibuja `text` alineado a la derecha en una caja de `cells` dígitos que termina en `right`.
 * El punto decimal no ocupa celda (va pegado al dígito anterior, como en un display real).
 */
export function drawSevenSeg(
  ctx: CanvasRenderingContext2D,
  text: string,
  right: number,
  top: number,
  h: number,
  cells: number,
  style: SegStyle,
) {
  const w = segWidth(h);
  const gap = h * 0.16;
  const t = h * 0.12;
  const glyphs: { ch: string; dot: boolean }[] = [];
  for (const ch of text) {
    if (ch === '.' || ch === ',') {
      if (glyphs.length) glyphs[glyphs.length - 1].dot = true;
      else glyphs.push({ ch: ' ', dot: true });
    } else glyphs.push({ ch, dot: false });
  }
  while (glyphs.length < cells) glyphs.unshift({ ch: ' ', dot: false });
  const shown = glyphs.slice(-cells);
  ctx.save();
  const skew = style.skew ?? 0.1;
  ctx.transform(1, 0, -skew, 1, skew * (top + h), 0);
  shown.forEach((gl, k) => {
    const x = right - (cells - k) * (w + gap) + gap;
    const lit = SEGMENTS[gl.ch] ?? '';
    for (const seg of 'abcdefg') {
      const on = lit.includes(seg);
      if (!on && !style.off) continue;
      ctx.fillStyle = on ? style.on : style.off!;
      drawSegment(ctx, seg, x, top, w, h, t);
    }
    if (gl.dot || style.off) {
      ctx.fillStyle = gl.dot ? style.on : style.off!;
      ctx.beginPath();
      ctx.arc(x + w + gap / 2, top + h - t / 2, t * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  ctx.restore();
}
