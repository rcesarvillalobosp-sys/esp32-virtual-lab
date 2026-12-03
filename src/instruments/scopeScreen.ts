/**
 * Dibuja la pantalla del osciloscopio (retícula de 10 × 8 divisiones, trazas con detección de
 * picos, nivel de disparo y medidas). La usan el modelo 3D y el panel del inspector.
 */
import { SCOPE_DIVS } from '../parts/oscilloscope/definition';
import { si } from '../sim/format';
import type { ScopeCapture } from './scope';

export interface ScopeView {
  vdiv: [number, number];
  pos: [number, number];
  cpl: [string, string];
  timebase: number;
  trigSrc: 'ch1' | 'ch2';
  trigLevel: number;
  trigSlope: 'rise' | 'fall';
}

export const TRACE_COLORS = ['#f2cf3d', '#3ec3ef'] as const;
const FONT = '"JetBrains Mono", "Consolas", monospace';

export const fmtDiv = (v: number, unit: string) => si(v, unit, 2).replace(' ', '');

export function paintScope(ctx: CanvasRenderingContext2D, W: number, H: number, cap: ScopeCapture | undefined, view: ScopeView, busy = false) {
  const top = Math.round(H * 0.09);
  const bottom = Math.round(H * 0.17);
  const gh = H - top - bottom;
  const gw = W;
  const dx = gw / SCOPE_DIVS.x;
  const dy = gh / SCOPE_DIVS.y;
  const fs = Math.max(9, Math.round(H / 26));

  ctx.fillStyle = '#071012';
  ctx.fillRect(0, 0, W, H);

  // Retícula: puntos cada 1/5 de división, ejes centrales con marcas.
  ctx.fillStyle = 'rgba(150,190,190,0.28)';
  for (let i = 0; i <= SCOPE_DIVS.x; i++) for (let j = 0; j <= SCOPE_DIVS.y * 5; j++) ctx.fillRect(i * dx - 0.5, top + (j * dy) / 5 - 0.5, 1, 1);
  for (let j = 0; j <= SCOPE_DIVS.y; j++) for (let i = 0; i <= SCOPE_DIVS.x * 5; i++) ctx.fillRect((i * dx) / 5 - 0.5, top + j * dy - 0.5, 1, 1);
  ctx.fillStyle = 'rgba(150,190,190,0.45)';
  for (let i = 0; i <= SCOPE_DIVS.x * 5; i++) ctx.fillRect((i * dx) / 5 - 0.5, top + gh / 2 - 2, 1, 4);
  for (let j = 0; j <= SCOPE_DIVS.y * 5; j++) ctx.fillRect(gw / 2 - 2, top + (j * dy) / 5 - 0.5, 4, 1);
  ctx.strokeStyle = 'rgba(150,190,190,0.35)';
  ctx.strokeRect(0.5, top + 0.5, gw - 1, gh - 1);

  const yOf = (ch: 0 | 1, v: number) => top + gh / 2 - (v / view.vdiv[ch] + view.pos[ch]) * dy;

  // Marcadores de referencia (0 V) de cada canal a la izquierda.
  ([0, 1] as const).forEach((ch) => {
    if (view.cpl[ch] === 'off') return;
    const y = Math.min(top + gh - 4, Math.max(top + 4, yOf(ch, 0)));
    ctx.fillStyle = TRACE_COLORS[ch];
    ctx.beginPath();
    ctx.moveTo(0, y - 5);
    ctx.lineTo(8, y);
    ctx.lineTo(0, y + 5);
    ctx.fill();
  });

  if (cap) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, gw, gh);
    ctx.clip();
    ([0, 1] as const).forEach((ch) => {
      const tr = cap.traces[ch];
      if (view.cpl[ch] === 'off' || !tr.connected) return;
      ctx.strokeStyle = TRACE_COLORS[ch];
      const n = tr.min.length;
      ctx.lineWidth = Math.max(1.6, (gw / n) * 1.05);
      ctx.beginPath();
      for (let c = 0; c < n; c++) {
        const x = (c + 0.5) * (gw / n);
        let lo = tr.min[c];
        let hi = tr.max[c];
        if (c > 0) {
          // une con la columna anterior para que la traza sea continua
          lo = Math.min(lo, tr.max[c - 1]);
          hi = Math.max(hi, tr.min[c - 1]);
        }
        // un tramo plano (mínimo = máximo) se dibuja con el grosor de la línea, no con 0 px
        const yHi = yOf(ch, hi);
        const yLo = yOf(ch, lo);
        const pad = yLo - yHi < 1.5 ? 0.9 : 0;
        ctx.moveTo(x, yHi - pad);
        ctx.lineTo(x, yLo + pad);
      }
      ctx.stroke();
    });
    ctx.restore();
    // nivel de disparo
    const tch = view.trigSrc === 'ch2' ? 1 : 0;
    const ty = Math.min(top + gh - 4, Math.max(top + 4, yOf(tch, view.trigLevel)));
    ctx.fillStyle = '#ff8a3d';
    ctx.beginPath();
    ctx.moveTo(gw, ty - 5);
    ctx.lineTo(gw - 8, ty);
    ctx.lineTo(gw, ty + 5);
    ctx.fill();
    ctx.fillRect(gw / SCOPE_DIVS.x - 0.5, top, 1, 6);
  } else {
    ctx.fillStyle = 'rgba(200,230,230,0.6)';
    ctx.font = `${fs}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(busy ? 'Adquiriendo…' : 'Sin captura', gw / 2, top + gh / 2 - fs);
  }

  // Cabecera: estado, base de tiempos y disparo.
  ctx.font = `${fs}px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const state = busy ? 'ADQ…' : !cap ? 'STOP' : cap.triggered ? "Trig'd" : 'Auto';
  ctx.fillStyle = cap?.triggered ? '#5be38a' : '#ff8a3d';
  ctx.fillText(state, 4, top / 2);
  ctx.fillStyle = '#dfe9e9';
  ctx.fillText(`M ${fmtDiv(view.timebase, 's')}`, W * 0.22, top / 2);
  ctx.fillStyle = TRACE_COLORS[view.trigSrc === 'ch2' ? 1 : 0];
  ctx.textAlign = 'right';
  ctx.fillText(`${view.trigSrc.toUpperCase()} ${view.trigSlope === 'fall' ? '↓' : '↑'} ${fmtDiv(view.trigLevel, 'V')}`, W - 4, top / 2);
  if (cap?.undersampled) {
    ctx.fillStyle = '#ff8a3d';
    ctx.textAlign = 'center';
    ctx.fillText('submuestreado', W * 0.6, top / 2);
  }

  // Pie: escala y medidas de cada canal.
  ([0, 1] as const).forEach((ch) => {
    const y = top + gh + (bottom / 4) * (ch === 0 ? 1.1 : 2.9);
    const off = view.cpl[ch] === 'off';
    ctx.textAlign = 'left';
    ctx.fillStyle = off ? '#566' : TRACE_COLORS[ch];
    ctx.fillText(`${ch + 1} ${fmtDiv(view.vdiv[ch], 'V')}${view.cpl[ch] === 'ac' ? '~' : ''}`, 4, y);
    const tr = cap?.traces[ch];
    if (!tr || off) return;
    ctx.fillStyle = '#c9d6d6';
    const st = tr.stats;
    const parts = !tr.connected
      ? ['sin conectar']
      : [`Vpp ${fmtDiv(st.vpp, 'V')}`, `Med ${fmtDiv(st.mean, 'V')}`, st.freq ? `f ${fmtDiv(st.freq, 'Hz')}` : 'f —', st.duty !== undefined ? `D ${Math.round(st.duty * 100)}%` : ''];
    ctx.fillText(parts.filter(Boolean).join('  '), W * 0.2, y);
  });
}

/** Ajustes de pantalla a partir de los parámetros de la instancia. */
export function scopeView(params: Record<string, unknown>): ScopeView {
  return {
    vdiv: [Number(params.vdiv1) || 1, Number(params.vdiv2) || 1],
    pos: [Number(params.pos1) || 0, Number(params.pos2 ?? -2) || 0],
    cpl: [String(params.cpl1 ?? 'dc'), String(params.cpl2 ?? 'dc')],
    timebase: Number(params.timebase) || 200e-6,
    trigSrc: params.trigSrc === 'ch2' ? 'ch2' : 'ch1',
    trigLevel: Number(params.trigLevel ?? 1),
    trigSlope: params.trigSlope === 'fall' ? 'fall' : 'rise',
  };
}
