/**
 * Paneles del inspector para los instrumentos de la Fase 5 (osciloscopio y generador de
 * funciones) y para los componentes reactivos (condensadores y bobinas).
 */
import { useEffect, useRef } from 'react';
import type { Instance } from '../core/types';
import { request } from '../instruments/scopeClient';
import { fmtDiv, paintScope, scopeView } from '../instruments/scopeScreen';
import { FG_LIMITS, WAVEFORMS } from '../parts/func-gen/definition';
import { fgSettings } from '../parts/func-gen/electrical';
import { TIMEBASES, VOLT_DIVS } from '../parts/oscilloscope/definition';
import { si, volts } from '../sim/format';
import { useInstanceSim, useLab } from '../store/labStore';
import { Block, NumberKnob, Readout } from './Measurements';

/* ───────────────────────── Osciloscopio ───────────────────────── */

/** Selector de una escala con botones ◀ ▶, como los mandos de pasos de un osciloscopio. */
function Stepper({ label, value, list, unit, onChange }: { label: string; value: number; list: number[]; unit: string; onChange: (v: number) => void }) {
  const i = Math.max(0, list.findIndex((v) => Math.abs(v - value) < v * 1e-6));
  return (
    <div className="flex items-center justify-between gap-2 text-[12.5px]">
      <span className="text-ink-dim">{label}</span>
      <span className="flex items-center gap-1">
        <button className="key h-6 w-6 justify-center px-0" disabled={i === 0} onClick={() => onChange(list[i - 1])} aria-label={`${label}: menos`}>
          ◀
        </button>
        <span className="w-[72px] text-center font-mono text-[12px]">{fmtDiv(list[i], unit)}/div</span>
        <button className="key h-6 w-6 justify-center px-0" disabled={i === list.length - 1} onClick={() => onChange(list[i + 1])} aria-label={`${label}: más`}>
          ▶
        </button>
      </span>
    </div>
  );
}

const Segmented = ({ value, options, onChange, label }: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; label: string }) => (
  <div className="flex gap-0.5" role="radiogroup" aria-label={label}>
    {options.map((o) => (
      <button key={o.value} role="radio" aria-checked={value === o.value} aria-pressed={value === o.value} className="key h-6 px-2 text-[12px]" onClick={() => onChange(o.value)}>
        {o.label}
      </button>
    ))}
  </div>
);

export function ScopePanel({ inst }: { inst: Instance }) {
  const cap = useLab((s) => s.captures[inst.id]);
  const busy = useLab((s) => Boolean(s.scopeBusy[inst.id]));
  const update = useLab((s) => s.updateParams);
  const startWire = useLab((s) => s.startWireFrom);
  const p = inst.params;
  const view = scopeView(p);
  const ref = useRef<HTMLCanvasElement>(null);
  const viewKey = JSON.stringify(view);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (c && ctx) paintScope(ctx, c.width, c.height, cap, view, busy && !cap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cap, viewKey, busy]);
  const set = (patch: Record<string, string | number>) => update(inst.id, patch);
  const CPL = [
    { value: 'dc', label: 'DC' },
    { value: 'ac', label: 'AC' },
    { value: 'off', label: 'Off' },
  ];
  return (
    <Block
      title="Pantalla"
      aside={
        <button className="key h-6 text-[12px]" onClick={() => request(inst.id)} disabled={busy} title="Repetir la captura">
          {busy ? 'Adquiriendo…' : '↻ Capturar'}
        </button>
      }
    >
      <canvas ref={ref} width={600} height={384} className="block w-full rounded-[4px] shadow-[inset_0_1px_3px_rgba(0,0,0,0.6)]" aria-label="Pantalla del osciloscopio" />
      {cap && (
        <p className="mt-1 text-[11px] text-ink-faint">
          Transitorio de {Math.round((2 * cap.timebase * 10) / cap.dt)} pasos de {si(cap.dt, 's', 2)} en {Math.round(cap.ms)} ms
          {cap.failedSteps ? ` · ${cap.failedSteps} pasos sin converger` : ''}
          {cap.undersampled ? ' · base de tiempos lenta para la señal: reduzca s/div' : ''}
        </p>
      )}
      <div className="mt-3 space-y-2">
        <Stepper label="Horizontal" value={view.timebase} list={TIMEBASES} unit="s" onChange={(v) => set({ timebase: String(v) })} />
        {([0, 1] as const).map((ch) => (
          <div key={ch} className="space-y-1.5 rounded-[4px] border border-seam px-2 py-1.5">
            <div className="flex items-center justify-between">
              <span className="font-cond text-[13px] font-semibold" style={{ color: ch === 0 ? '#b8930a' : '#1d86b0' }}>
                CH{ch + 1}
              </span>
              <Segmented label={`Acoplamiento CH${ch + 1}`} value={view.cpl[ch]} options={CPL} onChange={(v) => set({ [`cpl${ch + 1}`]: v })} />
            </div>
            <Stepper label="Vertical" value={view.vdiv[ch]} list={VOLT_DIVS} unit="V" onChange={(v) => set({ [`vdiv${ch + 1}`]: String(v) })} />
            <label className="flex items-center justify-between gap-2 text-[12.5px]">
              <span className="text-ink-dim">Posición</span>
              <input type="range" className="slider w-[140px]" min={-4} max={4} step={0.2} value={view.pos[ch]} onChange={(e) => set({ [`pos${ch + 1}`]: Number(e.target.value) })} aria-label={`Posición CH${ch + 1}`} />
            </label>
          </div>
        ))}
        <div className="space-y-1.5 rounded-[4px] border border-seam px-2 py-1.5">
          <div className="flex items-center justify-between">
            <span className="font-cond text-[13px] font-semibold">Disparo</span>
            <span className="flex gap-1.5">
              <Segmented label="Fuente de disparo" value={view.trigSrc} options={[{ value: 'ch1', label: 'CH1' }, { value: 'ch2', label: 'CH2' }]} onChange={(v) => set({ trigSrc: v })} />
              <Segmented label="Flanco" value={view.trigSlope} options={[{ value: 'rise', label: '↑' }, { value: 'fall', label: '↓' }]} onChange={(v) => set({ trigSlope: v })} />
            </span>
          </div>
          <NumberKnob label="Nivel" unit="V" value={view.trigLevel} min={-20} max={20} step={0.05} onCommit={(n) => set({ trigLevel: Number(n.toFixed(2)) })} />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'ch1' })}>
          <span className="h-2.5 w-2.5 rounded-full bg-[#f2cf3d]" /> Sonda CH1
        </button>
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'ch2' })}>
          <span className="h-2.5 w-2.5 rounded-full bg-[#3ec3ef]" /> Sonda CH2
        </button>
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'gnd' })}>
          <span className="h-2.5 w-2.5 rounded-full bg-[#1b1d1f]" /> Pinza GND
        </button>
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Cada captura simula el circuito en el tiempo (Euler implícito, paso fijo) partiendo de su punto de operación, con el PWM
        real del firmware y el generador. Se vuelve a capturar sola al cambiar el circuito o los GPIO.
      </p>
    </Block>
  );
}

/* ───────────────────────── Generador de funciones ───────────────────────── */

export function FuncGenPanel({ inst }: { inst: Instance }) {
  const update = useLab((s) => s.updateParams);
  const startWire = useLab((s) => s.startWireFrom);
  const s = fgSettings(inst.params);
  const set = (patch: Record<string, string | number>) => update(inst.id, patch);
  // La frecuencia se ajusta en escala logarítmica (0,1 Hz – 100 kHz).
  const lf = Math.log10(s.freq);
  return (
    <Block title="Panel frontal" aside={<span className={`text-[12px] ${s.on ? 'text-amber' : 'text-ink-faint'}`}>{s.on ? 'salida activa' : 'salida apagada'}</span>}>
      <Segmented label="Forma de onda" value={s.wave} options={WAVEFORMS} onChange={(v) => set({ wave: v })} />
      <div className="mt-3 space-y-3">
        <label className="block">
          <span className="mb-1 flex items-baseline justify-between text-[12.5px] text-ink-dim">
            Frecuencia
            <span className="flex items-baseline gap-1">
              <input
                key={s.freq}
                className="field h-6 w-20 px-1.5 text-right font-mono text-[12px]"
                defaultValue={String(s.freq)}
                onBlur={(e) => {
                  const n = Number(e.target.value.replace(',', '.'));
                  if (n > 0) set({ freq: Math.min(FG_LIMITS.fMax, Math.max(FG_LIMITS.fMin, n)) });
                }}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                aria-label="Frecuencia (Hz)"
              />
              <span className="text-[12px]">Hz</span>
            </span>
          </span>
          <input
            type="range"
            className="slider"
            min={-1}
            max={5}
            step={0.01}
            value={lf}
            onChange={(e) => set({ freq: Number((10 ** Number(e.target.value)).toPrecision(3)) })}
            aria-label="Frecuencia (escala logarítmica)"
          />
        </label>
        <NumberKnob label="Amplitud" unit="Vpp" value={s.vpp} min={0} max={FG_LIMITS.vppMax} step={0.05} onCommit={(n) => set({ vpp: Number(n.toFixed(2)) })} />
        <NumberKnob label="Offset" unit="V" value={s.offset} min={-FG_LIMITS.offsetMax} max={FG_LIMITS.offsetMax} step={0.05} onCommit={(n) => set({ offset: Number(n.toFixed(2)) })} />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <button className={`key ${s.on ? 'key--stop' : 'key--go'}`} onClick={() => set({ output: s.on ? 'off' : 'on' })}>
          {s.on ? 'Apagar salida' : 'Encender salida'}
        </button>
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'out' })}>
          Cable desde OUT
        </button>
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'com' })}>
          Cable desde COM
        </button>
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Señal entre {volts(s.offset - s.vpp / 2)} y {volts(s.offset + s.vpp / 2)} en vacío, con 50 Ω en serie. La vista en continua
        (tablas y multímetro) solo ve su valor medio; la forma de onda se ve con el osciloscopio.
      </p>
    </Block>
  );
}

/* ───────────────────────── Condensadores y bobinas ───────────────────────── */

export function CapacitorPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  return (
    <Block title="En continua">
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Tensión" value={Math.abs(Number(v.v))} unit="V" cells={4} />
        <Readout label="Energía" value={Number(v.energy)} unit="J" cells={4} tone="cyan" />
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">En régimen permanente no circula corriente (circuito abierto). Su carga y descarga se ven con el osciloscopio.</p>
    </Block>
  );
}

export function InductorPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  return (
    <Block title="En continua">
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Corriente" value={Math.abs(Number(v.i))} unit="A" cells={4} tone="cyan" />
        <Readout label="Caída (DCR)" value={Math.abs(Number(v.v))} unit="V" cells={4} />
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">Energía almacenada: {si(Number(v.energy), 'J', 3)}.</p>
    </Block>
  );
}
