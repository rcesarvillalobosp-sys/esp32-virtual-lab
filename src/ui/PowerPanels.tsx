/** Paneles del inspector para la Fase 6: motor DC y semiconductores de potencia. */
import type { Instance } from '../core/types';
import { VISUAL_SLOWDOWN } from '../parts/dc-motor/Model';
import { amps, si, volts, watts } from '../sim/format';
import { useInstanceSim, useLab } from '../store/labStore';
import { HALF_STEPS_PER_REV } from '../parts/stepper/track';
import { Block, Readout } from './Measurements';

const Line = ({ k, v, tone }: { k: string; v: string; tone?: string }) => (
  <div className="flex justify-between text-[12.5px]">
    <span className="text-ink-dim">{k}</span>
    <span className={`font-mono text-[12px] ${tone ?? ''}`}>{v}</span>
  </div>
);

/** Estado a partir de la velocidad media (con PWM, los textos de una sola variante no sirven). */
const motorState = (rpm: number) => (Math.abs(rpm) < 10 ? 'parado' : rpm > 0 ? 'gira (horario)' : 'gira (antihorario)');

export function MotorPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  return (
    <Block title="Eje" aside={<span className={`text-[12px] ${Math.abs(Number(v.rpm)) > 10 ? 'text-cont' : 'text-ink-faint'}`}>{motorState(Number(v.rpm))}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Velocidad" value={Math.abs(Number(v.rpm))} unit="rpm" cells={5} />
        <Readout label="Corriente" value={Math.abs(Number(v.i))} unit="A" cells={4} tone="cyan" />
      </div>
      <div className="mt-2 space-y-0.5">
        <Line k="Tensión en bornes" v={volts(Number(v.v))} />
        <Line k="Par" v={si(Number(v.torque), 'N·m', 3)} />
        <Line k="Potencia eléctrica / mecánica" v={`${watts(Number(v.pIn))} / ${watts(Number(v.pMech))}`} />
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Régimen permanente (en continua). Con PWM es el valor medio aproximado; el arranque y el rizado de corriente se ven con
        el osciloscopio. La hélice de la escena gira a 1/{VISUAL_SLOWDOWN} de la velocidad real.
      </p>
    </Block>
  );
}

export function BjtPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  return (
    <Block title="Punto de trabajo" aside={<span className="text-[12px] text-ink-dim">{String(v.region)}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Ic" value={Math.max(0, Number(v.ic))} unit="A" cells={4} tone="cyan" />
        <Readout label="Vce" value={Number(v.vce)} unit="V" cells={4} />
      </div>
      <div className="mt-2 space-y-0.5">
        <Line k="Ib" v={amps(Number(v.ib))} />
        <Line k="Vbe" v={volts(Number(v.vbe))} />
        <Line k="Ic / Ib" v={Number(v.beta) ? Number(v.beta).toFixed(0) : '—'} />
        <Line k="Disipación" v={watts(Number(v.p))} />
      </div>
    </Block>
  );
}

export function MosfetPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  const rds = Number(v.rds);
  return (
    <Block title="Punto de trabajo" aside={<span className="text-[12px] text-ink-dim">{String(v.state)}</span>}>
      <p className="mb-2 text-[11.5px] text-ink-faint">Con PWM en la puerta son valores medios; la conmutación se ve con el osciloscopio.</p>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Id" value={Math.abs(Number(v.id))} unit="A" cells={4} tone="cyan" />
        <Readout label="Vgs" value={Number(v.vgs)} unit="V" cells={4} />
      </div>
      <div className="mt-2 space-y-0.5">
        <Line k="Vds" v={volts(Number(v.vds))} />
        <Line k="Rds" v={Number.isFinite(rds) ? si(rds, 'Ω', 3) : 'abierto'} />
        <Line k="Disipación" v={watts(Number(v.p))} />
      </div>
    </Block>
  );
}

export function DiodePanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  return (
    <Block title="Medidas" aside={<span className="text-[12px] text-ink-dim">{String(v.state)}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Tensión" value={Number(v.v)} unit="V" cells={4} />
        <Readout label="Corriente" value={Math.max(0, Number(v.i))} unit="A" cells={4} tone="cyan" />
      </div>
    </Block>
  );
}

export function StepperPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  const st = useLab((s) => s.steppers[inst.id]);
  if (!v) return null;
  const turns = st ? st.halfSteps / HALF_STEPS_PER_REV : 0;
  return (
    <Block title="Eje" aside={<span className={`text-[12px] ${v.powered ? 'text-cont' : 'text-ink-faint'}`}>{v.powered ? 'alimentado' : 'sin 5 V'}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Ángulo" value={st ? ((st.angle % 360) + 360) % 360 : 0} unit="°" cells={4} />
        <Readout label="Medios pasos" value={st?.halfSteps ?? 0} unit="" cells={5} tone="cyan" />
      </div>
      <div className="mt-2 space-y-0.5">
        <Line k="Vueltas del eje" v={turns.toFixed(3).replace('.', ',')} />
        <Line k="Velocidad (último paso)" v={st ? `${Math.abs(st.rpm).toFixed(1).replace('.', ',')} rpm` : '—'} />
        <Line k="Pasos perdidos" v={String(st?.missed ?? 0)} tone={st?.missed ? 'text-amber' : undefined} />
        <Line k="Bobinas A B C D" v={[1, 2, 3, 4].map((k) => (v[`on${k}`] ? '●' : '○')).join(' ')} />
        <Line k="Corriente total" v={amps(Number(v.iTotal))} />
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        La posición sale de la secuencia real de los GPIO, con su instante (µs). Por encima de ≈ 830 medios pasos/s el rotor no la
        sigue y pierde pasos. Las bobinas de la tabla son las del estado actual en continua.
      </p>
    </Block>
  );
}

export function L298Panel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  const MODE: Record<string, string> = { high: 'alto', low: 'bajo', off: 'abierto' };
  return (
    <Block title="Puentes" aside={<span className={`text-[12px] ${v.logic ? 'text-cont' : 'text-amber'}`}>{v.logic ? 'lógica a 5 V' : 'lógica sin alimentar'}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Motor A (OUT1−OUT2)" value={Number(v.vA)} unit="V" cells={4} />
        <Readout label="Motor B (OUT3−OUT4)" value={Number(v.vB)} unit="V" cells={4} />
      </div>
      <div className="mt-2 space-y-0.5">
        {[1, 2, 3, 4].map((k) => (
          <Line key={k} k={`OUT${k}`} v={`${MODE[String(v[`mode${k}`])] ?? '—'} · ${amps(Math.abs(Number(v[`i${k}`])))}`} />
        ))}
        <Line k="VS / +5V" v={`${volts(Number(v.vs))} / ${volts(Number(v.v5))}`} />
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">Con PWM en ENA/ENB son valores medios; la conmutación se ve con el osciloscopio.</p>
    </Block>
  );
}

export function OptoPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  return (
    <Block title="Transferencia" aside={<span className="text-[12px] text-ink-dim">{String(v.state)}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="If (LED)" value={Math.max(0, Number(v.iF))} unit="A" cells={4} tone="red" />
        <Readout label="Ic" value={Math.max(0, Number(v.ic))} unit="A" cells={4} tone="cyan" />
      </div>
      <div className="mt-2 space-y-0.5">
        <Line k="Vce" v={volts(Number(v.vce))} />
        <Line k="Ic / If" v={Number(v.ctr) ? `${Math.round(Number(v.ctr) * 100)} %` : '—'} />
      </div>
    </Block>
  );
}

export function RegulatorPanel({ inst }: { inst: Instance }) {
  const v = useInstanceSim(inst.id)?.values;
  if (!v) return null;
  const MODE: Record<string, string> = { reg: 'regulando', dropout: 'sin margen', limit: 'limitando', off: 'apagado' };
  return (
    <Block title="Regulación" aside={<span className="text-[12px] text-ink-dim">{MODE[String(v.mode)] ?? String(v.mode)}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Readout label="Salida" value={Number(v.vout)} unit="V" cells={4} />
        <Readout label="Corriente" value={Math.max(0, Number(v.iout))} unit="A" cells={4} tone="cyan" />
      </div>
      <div className="mt-2 space-y-0.5">
        <Line k="Entrada" v={volts(Number(v.vin))} />
        <Line k="Disipación" v={watts(Number(v.p))} tone={Number(v.p) > 1.5 ? 'text-amber' : undefined} />
        <Line k="Rendimiento" v={Number(v.eff) ? `${Math.round(Number(v.eff) * 100)} %` : '—'} />
      </div>
    </Block>
  );
}
