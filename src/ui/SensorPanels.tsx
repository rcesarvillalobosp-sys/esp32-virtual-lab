/**
 * Paneles del inspector para sensores y actuadores, y el panel del ambiente del banco
 * (temperatura, humedad, luz y presión que leen los sensores).
 */
import { useEffect, useRef } from 'react';
import { DEFAULT_ENVIRONMENT, type Instance } from '../core/types';
import { dhtReading, sonarEchoUs, soundSpeed } from '../firmware/peripherals';
import { paintFrame } from '../parts/oled/Model';
import { servoAngle } from '../parts/servo/Model';
import { amps, volts } from '../sim/format';
import { pwmOnNet, useInstanceSim, useLab } from '../store/labStore';
import { Block, Readout } from './Measurements';
import { CapacitorPanel, InductorPanel } from './InstrumentPanels';
import { BjtPanel, DiodePanel, L298Panel, MosfetPanel, MotorPanel, OptoPanel, RegulatorPanel, StepperPanel } from './PowerPanels';

/* ───────────────────────── Ambiente del banco ───────────────────────── */

/** Escala logarítmica para la iluminación: 0 → 0 lx, 1 → 100 000 lx. */
const LUX_MAX = 100_000;
const luxToSlider = (lux: number) => (lux <= 0 ? 0 : Math.log10(1 + lux) / Math.log10(1 + LUX_MAX));
const sliderToLux = (s: number) => Math.round(10 ** (s * Math.log10(1 + LUX_MAX)) - 1);
const LUX_MARKS: [number, string][] = [
  [1, 'noche'],
  [300, 'interior'],
  [10_000, 'nublado'],
  [100_000, 'sol'],
];

function EnvSlider({
  label,
  unit,
  value,
  min,
  max,
  step,
  onChange,
  format = (v) => v.toFixed(1).replace('.', ','),
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  return (
    <label className="block">
      <span className="mb-0.5 flex items-baseline justify-between text-[12.5px] text-ink-dim">
        {label}
        <span className="font-mono text-[12px] text-ink">
          {format(value)} {unit}
        </span>
      </span>
      <input type="range" className="slider" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
    </label>
  );
}

export function EnvironmentPanel({ compact = false }: { compact?: boolean }) {
  const stored = useLab((s) => s.doc.environment);
  const env = { ...DEFAULT_ENVIRONMENT, ...stored };
  const set = useLab((s) => s.setEnvironment);
  return (
    <Block
      title="Ambiente del banco"
      aside={
        <button className="text-[11.5px] text-ink-faint hover:text-ink" onClick={() => set({ ...DEFAULT_ENVIRONMENT })} title="22 °C, 45 %, 300 lx, 1013 hPa">
          Restablecer
        </button>
      }
    >
      <div className="space-y-2.5">
        <EnvSlider label="Temperatura" unit="°C" value={env.temperature} min={-20} max={60} step={0.1} onChange={(v) => set({ temperature: v })} />
        <EnvSlider label="Humedad relativa" unit="%" value={env.humidity} min={0} max={100} step={0.5} onChange={(v) => set({ humidity: v })} />
        <div>
          <EnvSlider
            label="Iluminación"
            unit="lx"
            value={luxToSlider(env.lux)}
            min={0}
            max={1}
            step={0.001}
            onChange={(s) => set({ lux: sliderToLux(s) })}
            format={() => env.lux.toLocaleString('es')}
          />
          <div className="relative mt-0.5 h-3 text-[10.5px] text-ink-faint">
            {LUX_MARKS.map(([lux, name]) => (
              <button
                key={lux}
                className="absolute -translate-x-1/2 hover:text-ink"
                style={{ left: `${luxToSlider(lux) * 100}%` }}
                onClick={() => set({ lux })}
                title={`${lux.toLocaleString('es')} lx`}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
        {!compact && (
          <EnvSlider label="Presión" unit="hPa" value={env.pressure} min={870} max={1085} step={0.25} onChange={(v) => set({ pressure: v })} format={(v) => v.toFixed(1).replace('.', ',')} />
        )}
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Es lo que miden los sensores del banco. Los cambios se aplican al momento al circuito y al firmware en ejecución.
      </p>
    </Block>
  );
}

/* ───────────────────────── Sensores ───────────────────────── */

const Line = ({ k, v, tone }: { k: string; v: string; tone?: string }) => (
  <div className="flex justify-between text-[12.5px]">
    <span className="text-ink-dim">{k}</span>
    <span className={`font-mono text-[12px] ${tone ?? ''}`}>{v}</span>
  </div>
);

const Powered = ({ on }: { on: boolean }) => <span className={`text-[12px] ${on ? 'text-cont' : 'text-ink-faint'}`}>{on ? 'alimentado' : 'sin tensión'}</span>;

function LdrPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  return (
    <Block title="Medidas simuladas">
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Resistencia" value={Number(v.r)} unit="Ω" cells={4} tone="cyan" />
        <Readout label="Tensión" value={Math.abs(Number(v.v))} unit="V" cells={4} />
      </div>
      <p className="mt-2 text-[12px] text-ink-dim">Con {Number(v.lux).toLocaleString('es')} lx del ambiente.</p>
    </Block>
  );
}

function TempAnalogPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  return (
    <Block title="Salida" aside={<Powered on={Boolean(v.powered)} />}>
      <Readout label="Vout" value={Number(v.vout)} unit="V" cells={4} />
      <p className="mt-2 text-[12px] text-ink-dim">Temperatura del ambiente: {Number(v.temperature).toFixed(1).replace('.', ',')} °C.</p>
    </Block>
  );
}

function DhtPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  const stored = useLab((s) => s.doc.environment);
  const env = { ...DEFAULT_ENVIRONMENT, ...stored };
  if (!v) return null;
  const kind = v.kind === 'dht11' ? 'dht11' : 'dht22';
  const r = dhtReading(kind, env);
  return (
    <Block title="Lectura del sensor" aside={<Powered on={Boolean(v.powered)} />}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Temperatura" value={r.temperature} unit="°C" cells={4} tone="red" />
        <Readout label="Humedad" value={r.humidity} unit="%" cells={4} tone="cyan" />
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Es lo que devolverá <code>measure()</code> con la resolución del {kind.toUpperCase()}. Sin alimentación o sin GND común
        la lectura falla con OSError 110 (sin respuesta).
      </p>
    </Block>
  );
}

function Bh1750Panel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  const count = Math.min(65535, Math.round(Number(v.lux) * 1.2));
  return (
    <Block title="Sensor" aside={<Powered on={Boolean(v.powered)} />}>
      <Readout label="Iluminación (modo H)" value={count / 1.2} unit="lx" cells={5} />
      <div className="mt-2 space-y-0.5">
        <Line k="Dirección I2C" v={`0x${Number(v.address).toString(16).toUpperCase()}`} />
        <Line k="Cuenta de 16 bits" v={String(count)} />
      </div>
    </Block>
  );
}

function SonarPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  const update = useLab((s) => s.updateParams);
  const temp = useLab((s) => s.doc.environment?.temperature ?? DEFAULT_ENVIRONMENT.temperature);
  const d = Number(inst.params.distance ?? 50);
  const echo = sonarEchoUs(d, temp);
  return (
    <Block title="Obstáculo" aside={<Powered on={Boolean(v?.powered)} />}>
      <EnvSlider label="Distancia" unit="cm" value={d} min={2} max={450} step={1} onChange={(n) => update(inst.id, { distance: n })} format={(n) => String(n)} />
      <div className="mt-2 space-y-0.5">
        <Line k="Pulso de eco" v={echo === null ? 'sin eco' : `${Math.round(echo)} µs`} tone={echo === null ? 'text-amber' : undefined} />
        <Line k="Velocidad del sonido" v={`${soundSpeed(temp).toFixed(1)} m/s`} />
      </div>
    </Block>
  );
}

/* ───────────────────────── Actuadores ───────────────────────── */

function OledPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  const stored = useLab((s) => s.displays[inst.id]);
  const frame = v?.powered ? stored : undefined;
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (ctx) paintFrame(ctx, frame);
  }, [frame]);
  const state = !v?.powered ? 'sin tensión' : !stored ? 'sin inicializar' : !stored.chargePump ? 'bomba de carga apagada' : stored.on ? 'encendida' : 'apagada (0xAE)';
  return (
    <Block title="Pantalla" aside={<span className={`text-[12px] ${frame?.on && frame.chargePump ? 'text-cont' : 'text-ink-faint'}`}>{state}</span>}>
      <div className="rounded-[4px] bg-[#0a0d12] p-2 shadow-[inset_0_1px_3px_rgba(0,0,0,0.6)]">
        <canvas ref={ref} width={128} height={64} className="block w-full [image-rendering:pixelated]" aria-label="Contenido de la pantalla OLED" />
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Imagen reconstruida desde la GDDRAM que escribe el firmware (dirección 0x{Number(v?.address ?? 60).toString(16).toUpperCase()}).
      </p>
    </Block>
  );
}

function RelayPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  const on = Boolean(v.on);
  return (
    <Block title="Relé" aside={<span className={`text-[12px] ${on ? 'text-cont' : 'text-ink-faint'}`}>{on ? 'activado' : 'en reposo'}</span>}>
      <div className="grid grid-cols-3 gap-1 text-center font-mono text-[12px]">
        <span className={`rounded-[3px] py-1 ${on ? 'bg-cont/15 text-cont' : 'bg-panel-2 text-ink-faint'}`}>COM–NO</span>
        <span className="py-1 text-ink-faint">{on ? '◀' : '▶'}</span>
        <span className={`rounded-[3px] py-1 ${!on ? 'bg-cont/15 text-cont' : 'bg-panel-2 text-ink-faint'}`}>COM–NC</span>
      </div>
      <div className="mt-2 space-y-0.5">
        <Line k="Corriente de bobina" v={amps(Number(v.coilCurrent))} />
      </div>
    </Block>
  );
}

function ServoPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  const doc = useLab((s) => s.doc);
  const fwPins = useLab((s) => s.fwPins);
  const pwm = pwmOnNet(doc, fwPins, inst.id, 'sig');
  const angle = pwm ? servoAngle(pwm.duty, pwm.freq) : undefined;
  const pulse = pwm && pwm.freq > 0 ? (pwm.duty / pwm.freq) * 1e6 : undefined;
  return (
    <Block title="Posición" aside={<Powered on={Boolean(v?.powered)} />}>
      <Readout label="Ángulo" value={v?.powered && angle !== undefined ? angle : 0} unit="°" cells={4} tone={angle === undefined ? 'dim' : 'green'} />
      <div className="mt-2 space-y-0.5">
        <Line k="Señal en SIG" v={pwm ? (pwm.freq ? `GPIO${pwm.gpio}: ${pwm.freq} Hz` : `GPIO${pwm.gpio}: nivel fijo`) : 'sin PWM'} />
        <Line k="Ancho de pulso" v={pulse === undefined ? '—' : `${Math.round(pulse)} µs`} tone={pwm && angle === undefined ? 'text-amber' : undefined} />
        {v && <Line k="Alimentación" v={volts(Number(v.supply))} tone={Number(v.supply) < 4 ? 'text-amber' : undefined} />}
      </div>
    </Block>
  );
}

function BuzzerPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  const muted = useLab((s) => s.muted);
  const setMuted = useLab((s) => s.setMuted);
  if (!v) return null;
  return (
    <Block title="Zumbador" aside={<span className={`text-[12px] ${v.sounding ? 'text-amber' : 'text-ink-faint'}`}>{v.sounding ? '♪ sonando' : 'en silencio'}</span>}>
      <div className="space-y-0.5">
        <Line k="Tensión" v={volts(Number(v.v))} />
        <Line k="Corriente" v={amps(Math.abs(Number(v.current)))} />
      </div>
      <button className="key mt-2" onClick={() => setMuted(!muted)} aria-pressed={muted}>
        {muted ? 'Activar sonido' : 'Silenciar zumbadores'}
      </button>
    </Block>
  );
}

/** Panel específico de una instancia de sensor o actuador (o null si no tiene). */
export function SensorPanel({ inst }: { inst: Instance }) {
  switch (inst.type) {
    case 'ldr':
      return (
        <>
          <LdrPanel inst={inst} />
          <EnvironmentPanel compact />
        </>
      );
    case 'temp-analog':
      return (
        <>
          <TempAnalogPanel inst={inst} />
          <EnvironmentPanel compact />
        </>
      );
    case 'dht-module':
      return (
        <>
          <DhtPanel inst={inst} />
          <EnvironmentPanel compact />
        </>
      );
    case 'bh1750-module':
      return (
        <>
          <Bh1750Panel inst={inst} />
          <EnvironmentPanel compact />
        </>
      );
    case 'hc-sr04':
      return <SonarPanel inst={inst} />;
    case 'oled-ssd1306':
      return <OledPanel inst={inst} />;
    case 'relay-module':
      return <RelayPanel inst={inst} />;
    case 'servo-sg90':
      return <ServoPanel inst={inst} />;
    case 'buzzer-active':
      return <BuzzerPanel inst={inst} />;
    case 'capacitor-ceramic':
    case 'capacitor-electrolytic':
      return <CapacitorPanel inst={inst} />;
    case 'inductor':
      return <InductorPanel inst={inst} />;
    case 'dc-motor':
      return <MotorPanel inst={inst} />;
    case 'npn-2n2222':
    case 'pnp-2n2907':
      return <BjtPanel inst={inst} />;
    case 'mosfet-irlz44n':
      return <MosfetPanel inst={inst} />;
    case 'diode-1n4007':
      return <DiodePanel inst={inst} />;
    case 'stepper-28byj48':
      return <StepperPanel inst={inst} />;
    case 'l298n-module':
      return <L298Panel inst={inst} />;
    case 'optocoupler-pc817':
      return <OptoPanel inst={inst} />;
    case 'linear-regulator':
      return <RegulatorPanel inst={inst} />;
    default:
      return null;
  }
}
