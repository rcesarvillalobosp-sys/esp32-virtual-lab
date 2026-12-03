/**
 * Panel del analizador lógico: 8 canales con sus flancos reales, decodificación de tramas UART,
 * medidas de frecuencia y ciclo, ventana ajustable, disparo por flanco y modo en vivo.
 */
import { useEffect, useRef, useState } from 'react';
import type { Instance } from '../core/types';
import { boardTrace } from '../firmware/runtime';
import { lastTriggerBefore, measurePin, sampleColumns, uartFrames, type ChannelSource } from '../firmware/trace';
import { latestTime, resolveChannels, type ResolvedChannel } from '../instruments/logic';
import { LA_CHANNELS, LA_COLORS, LA_SPANS } from '../parts/logic-analyzer/definition';
import { si } from '../sim/format';
import { currentSolution, getNetlist, useLab } from '../store/labStore';
import { Block } from './Measurements';

const W = 600;
const LABEL_W = 46;
const ROW_H = 34;
const HEAD = 22;
const H = HEAD + ROW_H * LA_CHANNELS + 4;
const FONT = '"JetBrains Mono", "Consolas", monospace';

/** Desplaza una fuente al reloj de referencia. */
const shifted = (c: ResolvedChannel, t: number) => t - c.offset;

function draw(ctx: CanvasRenderingContext2D, channels: ResolvedChannel[], t0: number, t1: number) {
  ctx.fillStyle = '#0b0f12';
  ctx.fillRect(0, 0, W, H);
  const gw = W - LABEL_W;
  const span = t1 - t0;
  // regla de tiempo: 10 divisiones
  ctx.font = `10px ${FONT}`;
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 10; i++) {
    const x = LABEL_W + (i * gw) / 10;
    ctx.fillStyle = 'rgba(160,190,200,0.12)';
    ctx.fillRect(x, HEAD, 1, H - HEAD);
    if (i % 2 === 0 && i < 10) {
      ctx.fillStyle = '#8fa3ab';
      ctx.textAlign = 'left';
      ctx.fillText(`+${si((i * span) / 10 / 1e6, 's', 2).replace(' ', '')}`, x + 3, HEAD / 2);
    }
  }
  channels.forEach((c, k) => {
    const y0 = HEAD + k * ROW_H;
    const hi = y0 + 8;
    const lo = y0 + ROW_H - 8;
    const mid = (hi + lo) / 2;
    ctx.fillStyle = k % 2 ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect(0, y0, W, ROW_H);
    ctx.fillStyle = LA_COLORS[k] === '#1b1d1f' ? '#c5ccd0' : LA_COLORS[k];
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(`D${k}`, 6, mid);
    if (c.src.kind === 'none') {
      ctx.fillStyle = '#4b585e';
      ctx.font = `10px ${FONT}`;
      ctx.fillText('—', LABEL_W + 6, mid);
      return;
    }
    const cols = sampleColumns(
      c.src.kind === 'static' ? c.src : withOffset(c.src, c.offset),
      t0,
      t1,
      gw,
    );
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let prevY = -1;
    for (let x = 0; x < gw; x++) {
      const v = cols[x];
      const px = LABEL_W + x + 0.5;
      if (v === 3) {
        ctx.moveTo(px, hi);
        ctx.lineTo(px, lo);
        prevY = -1;
        continue;
      }
      const y = v === 1 ? hi : v === 0 ? lo : mid;
      if (prevY >= 0 && prevY !== y) {
        ctx.moveTo(px, prevY);
        ctx.lineTo(px, y);
      }
      ctx.moveTo(px - 0.5, y);
      ctx.lineTo(px + 0.5, y);
      prevY = y;
    }
    ctx.stroke();
    // Bytes de UART decodificados encima de sus tramas.
    if (c.src.kind === 'uart') {
      const frames = uartFrames(c.src.trace, shifted(c, t0), shifted(c, t1));
      ctx.font = `10px ${FONT}`;
      ctx.textAlign = 'center';
      for (const f of frames) {
        const xa = LABEL_W + ((f.start + c.offset - t0) / span) * gw;
        const xb = LABEL_W + ((f.end + c.offset - t0) / span) * gw;
        if (xb - xa < 16) continue;
        const ch = f.byte >= 32 && f.byte < 127 ? String.fromCharCode(f.byte) : f.byte === 10 ? '\\n' : f.byte === 13 ? '\\r' : '';
        ctx.fillStyle = 'rgba(11,15,18,0.75)';
        ctx.fillRect(xa + 1, mid - 6, xb - xa - 2, 12);
        ctx.fillStyle = '#f2f5f7';
        ctx.fillText(xb - xa > 34 && ch ? `${f.byte.toString(16).toUpperCase().padStart(2, '0')} '${ch}'` : f.byte.toString(16).toUpperCase().padStart(2, '0'), (xa + xb) / 2, mid);
      }
    }
  });
}

/** Fuente con su reloj llevado al de referencia (para muestrear en tiempo de referencia). */
function withOffset(src: ChannelSource, offset: number): ChannelSource {
  if (!offset || (src.kind !== 'pin' && src.kind !== 'uart')) return src;
  if (src.kind === 'pin') return { ...src, trace: { t: src.trace.t.map((t) => t + offset), s: src.trace.s } };
  return { ...src, trace: { ...src.trace, start: src.trace.start.map((t) => t + offset), busyUntil: src.trace.busyUntil + offset } };
}

export function LogicPanel({ inst }: { inst: Instance }) {
  const update = useLab((s) => s.updateParams);
  const startWire = useLab((s) => s.startWireFrom);
  const doc = useLab((s) => s.doc);
  const running = useLab((s) => Object.values(s.boards).some((b) => b.status === 'running'));
  const span = (Number(inst.params.span) || 10e-3) * 1e6;
  const trigger = String(inst.params.trigger ?? 'none');
  const [live, setLive] = useState(true);
  const [frozen, setFrozen] = useState<{ t0: number; t1: number } | null>(null);
  const [tick, setTick] = useState(0);
  const [info, setInfo] = useState<{ labels: string[]; measures: string[]; triggered: boolean }>({ labels: [], measures: [], triggered: false });
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!live) return;
    const h = window.setInterval(() => setTick((n) => n + 1), 200);
    return () => clearInterval(h);
  }, [live]);

  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const { channels, refStart } = resolveChannels(doc, getNetlist(doc), currentSolution(), inst.id, boardTrace);
    // En vivo: hasta "ahora" menos 30 ms, lo que tardan en llegar los lotes del worker (cada ~15 ms).
    let t1 = running && live ? (performance.timeOrigin + performance.now() - refStart - 30) * 1000 : latestTime(channels);
    let triggered = false;
    if (frozen && !live) t1 = frozen.t1;
    else if (trigger !== 'none') {
      // Último flanco del canal de disparo que deje ver el 90 % de la ventana después de él.
      const c = channels[Number(trigger.slice(1))];
      if (c) {
        const edge = lastTriggerBefore(c.src, t1 - 0.9 * span - c.offset);
        if (edge !== undefined) {
          t1 = edge + c.offset + 0.9 * span;
          triggered = true;
        }
      }
    }
    const t0 = t1 - span;
    draw(ctx, channels, t0, t1);
    setInfo({
      labels: channels.map((c) => c.src.label),
      measures: channels.map((c) => {
        if (c.src.kind === 'uart') {
          const n = uartFrames(c.src.trace, t0 - c.offset, t1 - c.offset).length;
          return n ? `${n} trama${n === 1 ? '' : 's'} 8N1` : 'línea en reposo';
        }
        if (c.src.kind !== 'pin') return '';
        const m = measurePin(c.src.trace, t0 - c.offset, t1 - c.offset);
        if (m.pwm) return `PWM ${si(m.pwm.freq, 'Hz', 3)} · ${(m.pwm.duty * 100).toFixed(1).replace('.', ',')} %`;
        return m.freq ? `${si(m.freq, 'Hz', 3)}${m.duty !== undefined ? ` · ${Math.round(m.duty * 100)} %` : ''}` : m.edges ? `${m.edges} flancos` : 'sin flancos';
      }),
      triggered,
    });
    if (!live && !frozen) setFrozen({ t0, t1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, doc, span, trigger, live, frozen, running]);

  const i = Math.max(0, LA_SPANS.findIndex((s) => Math.abs(s * 1e6 - span) < 1e-3));
  const setSpan = (k: number) => update(inst.id, { span: String(LA_SPANS[Math.min(LA_SPANS.length - 1, Math.max(0, k))]) });
  return (
    <Block
      title="Captura"
      aside={
        <button
          className={`key h-6 text-[12px] ${live ? 'key--stop' : 'key--go'}`}
          onClick={() => {
            setLive(!live);
            setFrozen(null);
          }}
        >
          {live ? '■ Congelar' : '▶ En vivo'}
        </button>
      }
    >
      <canvas ref={ref} width={W} height={H} className="block w-full rounded-[4px]" aria-label="Pantalla del analizador lógico" />
      <div className="mt-2 flex items-center justify-between gap-2 text-[12.5px]">
        <span className="text-ink-dim">Ventana</span>
        <span className="flex items-center gap-1">
          <button className="key h-6 w-6 justify-center px-0" disabled={i === 0} onClick={() => setSpan(i - 1)} aria-label="Ventana más corta">
            ◀
          </button>
          <span className="w-[64px] text-center font-mono text-[12px]">{si(span / 1e6, 's', 2)}</span>
          <button className="key h-6 w-6 justify-center px-0" disabled={i === LA_SPANS.length - 1} onClick={() => setSpan(i + 1)} aria-label="Ventana más larga">
            ▶
          </button>
        </span>
        <label className="flex items-center gap-1.5">
          <span className="text-ink-dim">Disparo</span>
          <select className="field h-6 px-1 text-[12px]" value={trigger} onChange={(e) => update(inst.id, { trigger: e.target.value })} aria-label="Canal de disparo">
            <option value="none">libre</option>
            {Array.from({ length: LA_CHANNELS }, (_, k) => (
              <option key={k} value={`d${k}`}>
                D{k}
              </option>
            ))}
          </select>
          {trigger !== 'none' && <span className={`text-[11.5px] ${info.triggered ? 'text-cont' : 'text-amber'}`}>{info.triggered ? 'disparado' : 'esperando'}</span>}
        </label>
      </div>
      <table className="mt-2 w-full text-[11.5px]">
        <tbody>
          {info.labels.map((l, k) => (
            <tr key={k} className="align-baseline">
              <td className="w-8 font-mono font-semibold" style={{ color: LA_COLORS[k] === '#1b1d1f' ? undefined : LA_COLORS[k] }}>
                D{k}
              </td>
              <td className="text-ink-dim">{l}</td>
              <td className="text-right font-mono">{info.measures[k]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex flex-wrap gap-1">
        {Array.from({ length: LA_CHANNELS }, (_, k) => (
          <button key={k} className="key h-6 px-2 text-[12px]" onClick={() => startWire({ instance: inst.id, pin: `d${k}` })} title={`Tender la sonda D${k}`}>
            D{k}
          </button>
        ))}
        <button className="key h-6 px-2 text-[12px]" onClick={() => startWire({ instance: inst.id, pin: 'gnd' })}>
          GND
        </button>
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Los flancos son los que escribe el firmware, con el reloj de la placa (µs). Las tramas UART se reconstruyen bit a bit desde
        la hora de escritura de cada byte. Con varias placas, sus relojes se alinean con el reloj absoluto del navegador.
      </p>
    </Block>
  );
}
