import { getDefinition, getPins } from '../core/registry';
import type { PinDefinition, TerminalRef } from '../core/types';
import { useLab, useNetlist } from '../store/labStore';
import { netOfTerminal } from '../core/netlist';
import { gpioOf, ioMode } from '../parts/esp32-devkit-v1/electrical';

/**
 * Pinout interactivo del ESP32 DevKit V1 (vista superior, antena arriba, como en la placa).
 * Cada pin se puede seleccionar; el color indica su papel y el punto verde que está conectado.
 */

const ROLE_STYLE: Record<string, { fill: string; text: string }> = {
  ground: { fill: '#dadedb', text: '#384244' },
  'power-out': { fill: '#f6d8d3', text: '#952a20' },
  'power-in': { fill: '#f6d8d3', text: '#952a20' },
  enable: { fill: '#e4def4', text: '#4b3b86' },
  'gpio-input': { fill: '#f5e6c3', text: '#76500a' },
  gpio: { fill: '#d3ecef', text: '#075e6b' },
};

export function Esp32Pinout({ instanceId }: { instanceId: string }) {
  const inst = useLab((s) => s.doc.instances[instanceId]);
  const selection = useLab((s) => s.selection);
  const hover = useLab((s) => s.hover);
  const select = useLab((s) => s.select);
  const setHover = useLab((s) => s.setHover);
  const nl = useNetlist();
  const def = inst && getDefinition(inst.type);
  if (!inst || !def) return null;
  const pins = getPins(def, inst.params).list;
  const left = pins.filter((p) => p.id.startsWith('L'));
  const right = pins.filter((p) => p.id.startsWith('R'));

  const W = 268;
  const rowH = 17;
  const top = 46;
  const H = top + 15 * rowH + 30;
  const bx = 92;
  const bw = W - 2 * bx;

  const isActive = (p: PinDefinition) => {
    const r: TerminalRef = { instance: instanceId, pin: p.id };
    const s = selection?.kind === 'pin' && selection.ref.instance === instanceId && selection.ref.pin === p.id;
    const h = hover?.instance === instanceId && hover.pin === p.id;
    return { r, s, h };
  };

  /** Estado del GPIO sin firmware: salida ALTO/BAJO o resistencia de pull. */
  const ioBadge = (p: PinDefinition) => {
    const gpio = gpioOf(p.name);
    if (gpio === null) return null;
    const mode = ioMode(inst.params, gpio, p.role === 'gpio-input');
    if (mode === 'high') return { text: 'H', color: '#ff7a5c' };
    if (mode === 'low') return { text: 'L', color: '#6ee6f4' };
    if (mode === 'pullup') return { text: '↑', color: '#b9c4c0' };
    if (mode === 'pulldown') return { text: '↓', color: '#b9c4c0' };
    return null;
  };

  const pinRow = (p: PinDefinition, i: number, side: 'L' | 'R') => {
    const y = top + i * rowH;
    const { r, s, h } = isActive(p);
    const style = ROLE_STYLE[p.role] ?? ROLE_STYLE.gpio;
    const connected = (netOfTerminal(nl, r)?.componentTerminals.length ?? 0) > 1;
    const padX = side === 'L' ? bx + 6 : bx + bw - 6;
    const labelW = 40;
    const lx = side === 'L' ? 6 : W - 6 - labelW;
    return (
      <g
        key={p.id}
        role="button"
        tabIndex={0}
        aria-label={`${p.label}${p.name && p.name !== p.label ? ` (${p.name})` : ''}`}
        onClick={() => select({ kind: 'pin', ref: r })}
        onKeyDown={(e) => e.key === 'Enter' && select({ kind: 'pin', ref: r })}
        onMouseEnter={() => setHover(r)}
        onMouseLeave={() => setHover(null)}
        style={{ cursor: 'pointer', outline: 'none' }}
      >
        <line
          x1={side === 'L' ? lx + labelW : padX}
          x2={side === 'L' ? padX : lx}
          y1={y}
          y2={y}
          stroke={s || h ? '#08788a' : '#a9b3ae'}
          strokeWidth={1}
        />
        <rect
          x={lx}
          y={y - 7}
          width={labelW}
          height={14}
          rx={2}
          fill={style.fill}
          stroke={s ? '#08788a' : h ? 'rgba(8,120,138,0.6)' : 'transparent'}
          strokeWidth={1.2}
        />
        <text
          x={lx + labelW / 2}
          y={y + 0.5}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize="10.5"
          fontFamily="Barlow Semi Condensed"
          fontWeight="600"
          fill={style.text}
        >
          {p.label}
        </text>
        <circle cx={padX} cy={y} r={3.2} fill={s || h ? '#6ee6f4' : '#c7a24a'} />
        {connected && <circle cx={side === 'L' ? lx - 0 + labelW + 7 : lx - 7} cy={y} r={2.3} fill="#17924f" />}
        {ioBadge(p) && (
          <text
            x={side === 'L' ? padX + 10 : padX - 10}
            y={y + 0.5}
            fontSize="9.5"
            fontWeight="700"
            textAnchor="middle"
            dominantBaseline="middle"
            fontFamily="JetBrains Mono"
            fill={ioBadge(p)!.color}
          >
            {ioBadge(p)!.text}
          </text>
        )}
        {p.strapping && (
          <text
            x={side === 'L' ? lx + labelW + 14 : lx - 14}
            y={y + 0.5}
            fontSize="9"
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#b97a07"
          >
            ◆
          </text>
        )}
      </g>
    );
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="select-none" aria-label="Pinout del ESP32 DevKit V1">
      {/* Placa */}
      <rect x={bx} y={8} width={bw} height={H - 14} rx={4} fill="#141a24" stroke="#2c3644" />
      {/* Módulo con antena */}
      <rect x={bx + 12} y={14} width={bw - 24} height={88} rx={2} fill="#c6cbd1" opacity={0.18} />
      <path
        d={`M${bx + 18} 22h${bw - 36}v6h-${bw - 36}v6h${bw - 36}v6h-${bw - 36}`}
        stroke="#c7a24a"
        strokeWidth={1.2}
        fill="none"
        opacity={0.7}
      />
      <text x={W / 2} y={74} textAnchor="middle" fontSize="9.5" fill="#93a0aa" fontFamily="Barlow Semi Condensed">
        ESP32-WROOM-32
      </text>
      {/* USB */}
      <rect x={W / 2 - 12} y={H - 16} width={24} height={12} rx={1.5} fill="#8d949b" />
      {left.map((p, i) => pinRow(p, i, 'L'))}
      {right.map((p, i) => pinRow(p, i, 'R'))}
    </svg>
  );
}

export function PinoutLegend() {
  const items: [string, string][] = [
    ['#3aa7b5', 'GPIO'],
    ['#c8962e', 'Solo entrada'],
    ['#d0675b', 'Alimentación'],
    ['#8b9592', 'GND'],
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-dim">
      {items.map(([c, l]) => (
        <span key={l} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px]" style={{ background: c }} />
          {l}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className="text-[9px] text-amber">◆</span>Arranque
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-full bg-cont" />
        Conectado
      </span>
      <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">H / L / ↑ / ↓</span>
      <span>Salida alta, baja, pull-up, pull-down</span>
    </div>
  );
}
