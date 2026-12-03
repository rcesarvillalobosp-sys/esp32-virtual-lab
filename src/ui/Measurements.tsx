import { useEffect, useState, type ReactNode } from 'react';
import { netOfTerminal } from '../core/netlist';
import type { Instance, PinDefinition, TerminalRef } from '../core/types';
import { PSU_LIMITS } from '../parts/bench-psu/definition';
import { gpioOf, IO_MODES, ioMode } from '../parts/esp32-devkit-v1/electrical';
import { DMM_MODES } from '../parts/multimeter/definition';
import { RESISTOR_RATING } from '../parts/resistor/electrical';
import { amps, volts, watts } from '../sim/format';
import { useInstanceSim, useLab, useNetlist, useSolution } from '../store/labStore';
import { readoutDigits, SevenSeg, type SegTone } from './SevenSeg';
import { runBoard, stopBoard } from '../firmware/runtime';
import { SensorPanel } from './SensorPanels';

/* ───────────────────────── Piezas comunes ───────────────────────── */

export function Block({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-seam px-3.5 py-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="label">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Readout({ value, unit, label, tone = 'green', cells = 5, height = 26 }: { value: number; unit: string; label: string; tone?: SegTone; cells?: number; height?: number }) {
  const d = readoutDigits(value, unit, cells - 1);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11.5px] text-ink-dim">{label}</span>
      <SevenSeg value={d.text} unit={d.unit} cells={cells} height={height} tone={tone} label={label} />
    </div>
  );
}

/** Barra de carga respecto a un máximo (potencia, corriente). */
function LoadBar({ ratio, label }: { ratio: number; label: string }) {
  const pct = Math.min(1.2, Math.max(0, ratio));
  const color = ratio > 1 ? 'bg-fault' : ratio > 0.6 ? 'bg-amber' : 'bg-cont';
  return (
    <div className="mt-2">
      <div className="mb-1 flex justify-between text-[11.5px] text-ink-dim">
        <span>{label}</span>
        <span className="font-mono">{Math.round(ratio * 100)} %</span>
      </div>
      <div className="relative h-1.5 overflow-hidden rounded-full bg-panel-2 shadow-[inset_0_1px_2px_rgba(0,0,0,0.12)]">
        <div className={`absolute inset-y-0 left-0 rounded-full ${color}`} style={{ width: `${(pct / 1.2) * 100}%` }} />
        <div className="absolute inset-y-0 w-px bg-ink-faint" style={{ left: `${100 / 1.2}%` }} />
      </div>
    </div>
  );
}

const NoPower = ({ text }: { text: string }) => <p className="text-[12.5px] leading-snug text-ink-faint">{text}</p>;

/* ───────────────────────── Medidas por componente ───────────────────────── */

function ResistorMeasure({ inst }: { inst: Instance }) {
  const sim = useInstanceSim(inst.id);
  const v = sim?.values;
  if (!v) return null;
  return (
    <Block title="Medidas simuladas">
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Tensión" value={Math.abs(Number(v.v))} unit="V" cells={4} />
        <Readout label="Corriente" value={Math.abs(Number(v.i))} unit="A" cells={4} tone="cyan" />
      </div>
      <LoadBar ratio={Number(v.p) / RESISTOR_RATING} label={`Potencia: ${watts(Number(v.p))} de 0,25 W`} />
    </Block>
  );
}

function LedMeasure({ inst }: { inst: Instance }) {
  const sim = useInstanceSim(inst.id);
  const v = sim?.values;
  if (!v) return null;
  const i = Number(v.i);
  return (
    <Block title="Medidas simuladas" aside={<span className={`text-[12px] ${i > 0.03 ? 'text-fault' : i > 2e-5 ? 'text-cont' : 'text-ink-faint'}`}>{String(v.state)}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Tensión directa" value={Number(v.v)} unit="V" cells={4} />
        <Readout label="Corriente" value={Math.max(0, i)} unit="A" cells={4} tone="cyan" />
      </div>
      <LoadBar ratio={i / 0.02} label="Corriente respecto a 20 mA" />
    </Block>
  );
}

function Esp32Power({ inst }: { inst: Instance }) {
  const sim = useInstanceSim(inst.id);
  const v = sim?.values;
  if (!v) return null;
  const MODE: Record<string, string> = { reg: 'regulando', dropout: 'sin margen (caída)', limit: 'limitando corriente', off: 'apagado' };
  return (
    <Block title="Alimentación simulada" aside={<span className={`text-[12px] ${v.powered ? 'text-cont' : 'text-ink-faint'}`}>{v.powered ? 'encendida' : 'sin tensión'}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="VIN" value={Number(v.vin)} unit="V" cells={4} tone="red" />
        <Readout label="3V3" value={Number(v.v3)} unit="V" cells={4} />
      </div>
      <div className="mt-2 space-y-0.5 text-[12.5px]">
        <div className="flex justify-between">
          <span className="text-ink-dim">Regulador AMS1117</span>
          <span>{MODE[String(v.regMode)] ?? String(v.regMode)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ink-dim">Corriente en 3V3</span>
          <span className="font-mono text-[12px]">{amps(Number(v.iReg))}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ink-dim">Consumo desde USB</span>
          <span className="font-mono text-[12px]">{amps(Number(v.iUsb))}</span>
        </div>
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Sin firmware (fase 3): el consumo del chip es una estimación fija de 40 mA y los GPIO están en su estado
        de reset o en el que fije en cada pin.
      </p>
    </Block>
  );
}

/* ───────────────────────── Fuente de laboratorio ───────────────────────── */

export function NumberKnob({
  label,
  unit,
  value,
  min,
  max,
  step,
  onCommit,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = (raw: string) => {
    const n = Number(raw.replace(',', '.'));
    if (!Number.isFinite(n)) return setDraft(String(value));
    onCommit(Math.min(max, Math.max(min, Math.round(n / step) * step)));
  };
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline justify-between text-[12.5px] text-ink-dim">
        {label}
        <span className="flex items-baseline gap-1">
          <input
            className="field h-6 w-16 px-1.5 text-right font-mono text-[12px]"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && commit((e.target as HTMLInputElement).value)}
            aria-label={`${label} (${unit})`}
          />
          <span className="w-3 text-[12px]">{unit}</span>
        </span>
      </span>
      <input
        type="range"
        className="slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onCommit(Number(e.target.value))}
        aria-label={label}
      />
    </label>
  );
}

export function PsuPanel({ inst }: { inst: Instance }) {
  const sim = useInstanceSim(inst.id);
  const update = useLab((s) => s.updateParams);
  const startWire = useLab((s) => s.startWireFrom);
  const on = inst.params.output === 'on';
  const v = sim?.values;
  const mode = String(v?.mode ?? 'OFF');
  const vset = Number(inst.params.voltage ?? 5);
  const iset = Number(inst.params.current ?? 0.5);
  return (
    <Block
      title="Panel frontal"
      aside={
        <span className="flex gap-1.5 font-mono text-[11px]">
          <span className={mode === 'CV' ? 'text-cont' : 'text-ink-faint'}>CV</span>
          <span className={mode === 'CC' ? 'text-fault' : 'text-ink-faint'}>CC</span>
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        <Readout label={on ? 'Tensión de salida' : 'Tensión ajustada'} value={on ? Number(v?.v ?? 0) : vset} unit="V" tone={on ? 'red' : 'dim'} cells={4} />
        <Readout label={on ? 'Corriente entregada' : 'Límite ajustado'} value={on ? Math.max(0, Number(v?.i ?? 0)) : iset} unit="A" tone={on ? 'green' : 'dim'} cells={4} />
      </div>
      <div className="mt-3 space-y-3">
        <NumberKnob label="Tensión" unit="V" value={vset} min={0} max={PSU_LIMITS.vMax} step={0.1} onCommit={(n) => update(inst.id, { voltage: Number(n.toFixed(1)) })} />
        <NumberKnob label="Límite de corriente" unit="A" value={iset} min={0} max={PSU_LIMITS.iMax} step={0.01} onCommit={(n) => update(inst.id, { current: Number(n.toFixed(2)) })} />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <button className={`key ${on ? 'key--stop' : 'key--go'}`} onClick={() => update(inst.id, { output: on ? 'off' : 'on' })}>
          {on ? 'Apagar salida' : 'Encender salida'}
        </button>
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'pos' })} title="Tender un cable desde el borne +">
          Cable desde +
        </button>
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'neg' })} title="Tender un cable desde el borne −">
          Cable desde −
        </button>
      </div>
      {on && <p className="mt-2 text-[12px] text-ink-dim">Potencia entregada: {watts(Math.max(0, Number(v?.p ?? 0)))}</p>}
    </Block>
  );
}

/* ───────────────────────── Multímetro ───────────────────────── */

export function DmmPanel({ inst }: { inst: Instance }) {
  const sim = useInstanceSim(inst.id);
  const update = useLab((s) => s.updateParams);
  const startWire = useLab((s) => s.startWireFrom);
  const mode = String(inst.params.mode ?? 'vdc');
  const v = sim?.values;
  const display = String(v?.display ?? '');
  const unit = String(v?.unit ?? '');
  const fuses: [string, string][] = [
    ['fuseMA', '400 mA'],
    ['fuseA', '10 A'],
  ];
  return (
    <Block title="Multímetro" aside={v?.beep ? <span className="font-mono text-[12px] text-cont">♪ continuidad</span> : undefined}>
      <SevenSeg value={mode === 'off' ? '' : display || '----'} unit={mode === 'off' ? '' : unit} cells={5} height={36} tone={display === 'OL' || display === 'FUSE' ? 'amber' : 'green'} label="Lectura" className="w-full justify-end" />
      <div className="mt-2.5 grid grid-cols-4 gap-1" role="radiogroup" aria-label="Función del multímetro">
        {DMM_MODES.map((m) => (
          <button
            key={m.value}
            role="radio"
            aria-checked={mode === m.value}
            aria-pressed={mode === m.value}
            title={m.label}
            className="key justify-center px-1 font-mono text-[12px]"
            onClick={() => update(inst.id, { mode: m.value })}
          >
            {m.short}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[12px] leading-snug text-ink-dim">{DMM_MODES.find((m) => m.value === mode)?.label}. También puede girar el selector haciendo clic en él (Mayús + clic retrocede).</p>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'VO' })}>
          <span className="h-2.5 w-2.5 rounded-full bg-[#c8302a]" /> Punta roja (VΩ)
        </button>
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'COM' })}>
          <span className="h-2.5 w-2.5 rounded-full bg-[#1b1d1f]" /> Punta negra (COM)
        </button>
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'mA' })}>
          Roja a mA
        </button>
        <button className="key" onClick={() => startWire({ instance: inst.id, pin: 'A' })}>
          Roja a 10A
        </button>
      </div>
      <div className="mt-3 space-y-1">
        {fuses.map(([key, name]) => {
          const blown = inst.params[key] === 'blown';
          return (
            <div key={key} className="flex items-center justify-between text-[12.5px]">
              <span className="text-ink-dim">Fusible de {name}</span>
              {blown ? (
                <button className="key h-6 text-[12px]" onClick={() => update(inst.id, { [key]: 'ok' })}>
                  <span className="text-fault">fundido</span> · Reemplazar
                </button>
              ) : (
                <span className="text-cont">bien</span>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Tensión: punta roja en VΩ y en paralelo. Corriente: punta roja en mA o 10A y el multímetro en serie, abriendo el
        circuito. Los jacks de corriente están siempre unidos a COM por su derivación.
      </p>
    </Block>
  );
}

/** Giro del potenciómetro y tensión en su cursor. */
function PotPanel({ inst }: { inst: Instance }) {
  const sim = useInstanceSim(inst.id);
  const update = useLab((s) => s.updateParams);
  const pos = Number(inst.params.position ?? 50);
  return (
    <Block title="Giro" aside={<span className="font-mono text-[12px]">{pos} %</span>}>
      <input type="range" className="slider" min={0} max={100} step={1} value={pos} onChange={(e) => update(inst.id, { position: Number(e.target.value) })} aria-label="Giro del potenciómetro" />
      {sim && (
        <div className="mt-2">
          <Readout label="Tensión en el cursor (W)" value={Number(sim.values.vW)} unit="V" cells={4} />
        </div>
      )}
      <p className="mt-2 text-[11.5px] text-ink-faint">También puede girarlo arrastrando su eje en la escena 3D.</p>
    </Block>
  );
}

/** Estado del firmware de una placa y acceso a su código. */
function FirmwareStatus({ inst }: { inst: Instance }) {
  const board = useLab((s) => s.boards[inst.id]);
  const lang = useLab((s) => s.doc.firmware?.[inst.id]?.language ?? 'micropython');
  const setCodeBoard = useLab((s) => s.setCodeBoard);
  const status = board?.status ?? 'idle';
  const TEXT = { idle: 'sin ejecutar', building: 'compilando', running: 'en ejecución', finished: 'terminado', error: 'error', stopped: 'detenido (en reset)' };
  return (
    <Block title="Firmware" aside={<span className={`text-[12px] ${status === 'running' ? 'text-cont' : status === 'error' ? 'text-fault' : 'text-ink-faint'}`}>{TEXT[status]}</span>}>
      <p className="text-[12.5px] text-ink-dim">
        {lang === 'micropython' ? 'MicroPython (intérprete real)' : 'Arduino C++ (compilado con Clang)'}
        {board?.uarts && Object.keys(board.uarts).filter((p) => p !== '0').length > 0 &&
          `; UART: ${Object.entries(board.uarts)
            .filter(([p]) => p !== '0')
            .map(([p, u]) => `UART${p} ${u.baud} bd (TX ${u.tx}, RX ${u.rx})`)
            .join(', ')}`}
      </p>
      {board?.message && <p className="mt-1 font-mono text-[11.5px] text-fault">{board.message}</p>}
      <div className="mt-2 flex gap-1.5">
        {status === 'running' ? (
          <button className="key key--stop" onClick={() => stopBoard(inst.id)}>
            ■ Detener
          </button>
        ) : (
          <button className="key key--go" onClick={() => void runBoard(inst.id)}>
            ▶ Ejecutar
          </button>
        )}
        <button className="key" onClick={() => setCodeBoard(inst.id)} title="Mostrar su programa en la pestaña Código">
          Ver código
        </button>
      </div>
    </Block>
  );
}

export function InstanceMeasurements({ inst }: { inst: Instance }) {
  switch (inst.type) {
    case 'potentiometer':
      return <PotPanel inst={inst} />;
    case 'resistor':
      return <ResistorMeasure inst={inst} />;
    case 'led-5mm':
      return <LedMeasure inst={inst} />;
    case 'esp32-devkit-v1':
      return (
        <>
          <FirmwareStatus inst={inst} />
          <Esp32Power inst={inst} />
        </>
      );
    default:
      return <SensorPanel inst={inst} />;
  }
}

/* ───────────────────────── Pines ───────────────────────── */

export function NodeVoltage({ terminal }: { terminal: TerminalRef }) {
  const nl = useNetlist();
  const sim = useSolution();
  const net = netOfTerminal(nl, terminal);
  const v = net ? sim.netVoltage.get(net.id) : undefined;
  if (!net || v === undefined || sim.status === 'empty') {
    return <NoPower text="Este nodo no forma parte de ningún circuito con componentes eléctricos." />;
  }
  if (sim.status === 'no-converge') return <NoPower text="La simulación no converge: no hay tensión fiable." />;
  return (
    <div className="flex items-end justify-between gap-3">
      <Readout label={`Respecto a ${sim.netReference.get(net.id) ?? 'GND'}`} value={v} unit="V" cells={5} height={28} />
      {sim.status === 'no-sources' && <span className="pb-1 text-[11.5px] text-ink-faint">sin alimentación</span>}
    </div>
  );
}

export function GpioControl({ instanceId, pin }: { instanceId: string; pin: PinDefinition }) {
  const inst = useLab((s) => s.doc.instances[instanceId]);
  const setIo = useLab((s) => s.setIoMode);
  const sim = useInstanceSim(instanceId);
  const gpio = gpioOf(pin.name);
  const fwPin = useLab((s) => (gpio === null ? undefined : s.fwPins[instanceId]?.[gpio]));
  if (gpio === null || !inst) return null;
  const inputOnly = pin.role === 'gpio-input';
  const mode = ioMode(inst.params, gpio, inputOnly);
  const i = Number(sim?.values[`io${gpio}.i`] ?? 0);
  const fw = fwPin;
  if (fw) {
    const desc =
      fw.mode === 'output' ? `salida en ${fw.level ? 'ALTO' : 'BAJO'}` : fw.mode === 'pwm' ? `PWM a ${fw.freq} Hz, ciclo de trabajo ${(fw.duty * 100).toFixed(1)} %` : fw.mode;
    return (
      <div>
        <p className="text-[12.5px]">
          Controlado por el firmware: <span className="font-mono text-[12px] text-probe">{desc}</span>
        </p>
        <div className="mt-2 flex justify-between text-[12.5px]">
          <span className="text-ink-dim">Corriente media que entrega</span>
          <span className="font-mono text-[12px]">{amps(i)}</span>
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="grid grid-cols-5 gap-1" role="radiogroup" aria-label={`Estado de ${pin.name}`}>
        {IO_MODES.map((m) => (
          <button
            key={m.value}
            role="radio"
            aria-checked={mode === m.value}
            aria-pressed={mode === m.value}
            disabled={inputOnly && m.value !== 'input'}
            className="key justify-center px-0.5 text-[11.5px]"
            onClick={() => setIo(instanceId, gpio, m.value)}
            title={m.label}
          >
            {m.label.replace('Salida ', '')}
          </button>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[12.5px]">
        <span className="text-ink-dim">Corriente que entrega el pin</span>
        <span className={`font-mono text-[12px] ${Math.abs(i) > 0.02 ? 'text-fault' : ''}`}>{amps(i)}</span>
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Control manual del pin mientras no hay firmware (fase 3). {inputOnly ? 'GPIO34–39 son solo entrada.' : `Salida: ≈ 30 Ω a 3V3 en ALTO, ≈ 25 Ω a GND en BAJO; pulls de 45 kΩ. ${volts(3.3)} es el nivel alto.`}
      </p>
    </div>
  );
}
