import { useEffect, useState, type ReactNode } from 'react';
import { netOfTerminal } from '../core/netlist';
import { getDefinition, getPins, resolveParams } from '../core/registry';
import { colorBands, formatResistance, isE24, parseResistance, BAND_HEX, BAND_NAME_ES } from '../core/resistor';
import type { ComponentDefinition, Instance, ParamSchema, SupportLevel, TerminalRef } from '../core/types';
import { terminalKey, WIRE_COLORS } from '../core/types';
import { WIRE_HEX, WIRE_NAME_ES } from '../scene/Wires';
import { useIssues, useLab, useNetlist } from '../store/labStore';
import { Esp32Pinout, PinoutLegend } from './Esp32Pinout';
import { Icon } from './glyphs';
import { DmmPanel, GpioControl, InstanceMeasurements, NodeVoltage, PsuPanel } from './Measurements';
import { SHORTCUTS } from './useShortcuts';
import { RoomPanel } from './RoomPanel';
import { EnvironmentPanel } from './SensorPanels';
import { FuncGenPanel, ScopePanel } from './InstrumentPanels';
import { LogicPanel } from './LogicPanel';
import { RouterPanel } from './NetPanels';

const fmt = (n: number, d = 2) => n.toLocaleString('es', { minimumFractionDigits: d, maximumFractionDigits: d });

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="border-t border-seam px-3.5 py-3 first:border-t-0">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="label">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Row({ k, v, mono }: { k: string; v: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[3px] text-[13px]">
      <span className="shrink-0 text-ink-dim">{k}</span>
      <span className={`text-right ${mono ? 'font-mono text-[12px]' : ''}`}>{v}</span>
    </div>
  );
}

const SUPPORT_TEXT: Record<SupportLevel, string> = { ready: 'Listo', partial: 'Parcial', planned: 'Pendiente' };
const SUPPORT_COLOR: Record<SupportLevel, string> = { ready: '#127d43', partial: '#a8680a', planned: '#9aa5a2' };

function SupportBadges({ def }: { def: ComponentDefinition }) {
  const entries: [string, SupportLevel | undefined][] = [
    ['Modelo 3D', def.support.visual],
    ['Eléctrico', def.support.electrical],
    ['Firmware', def.support.firmware],
  ];
  return (
    <div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {entries
          .filter(([, l]) => l)
          .map(([name, l]) => (
            <span key={name} className="inline-flex items-center gap-1.5 text-[12px] text-ink-dim">
              <span className="h-[7px] w-[7px] rounded-full" style={{ background: SUPPORT_COLOR[l!] }} />
              {name}: <span className="text-ink">{SUPPORT_TEXT[l!]}</span>
            </span>
          ))}
      </div>
      {def.support.notes && <p className="mt-1.5 text-[12px] leading-snug text-ink-faint">{def.support.notes}</p>}
    </div>
  );
}

/* ───────────────────────── Editor de parámetros ───────────────────────── */

function ResistanceField({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(formatResistance(value));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(formatResistance(value));
    setError(null);
  }, [value]);
  const commit = () => {
    const v = parseResistance(text);
    if (v === null) {
      setError('Escriba un valor como 220, 4k7 o 1M.');
      return;
    }
    setError(null);
    onCommit(v);
  };
  return (
    <div>
      <input
        className="field font-mono"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        aria-invalid={!!error}
        aria-label="Resistencia"
      />
      {error && <p className="mt-1 text-[12px] text-fault">{error}</p>}
    </div>
  );
}

function ParamField({ schema, inst }: { schema: ParamSchema; inst: Instance }) {
  const update = useLab((s) => s.updateParams);
  const value = inst.params[schema.key] ?? schema.default;
  let control: ReactNode;
  switch (schema.kind) {
    case 'resistance':
      control = <ResistanceField value={Number(value)} onCommit={(v) => update(inst.id, { [schema.key]: v })} />;
      break;
    case 'select':
      control = (
        <select
          className="field"
          value={String(value)}
          onChange={(e) => update(inst.id, { [schema.key]: e.target.value })}
          aria-label={schema.label}
        >
          {schema.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    case 'number': {
      const n = Number(value);
      const set = (v: number) => update(inst.id, { [schema.key]: Math.min(schema.max ?? v, Math.max(schema.min ?? v, v)) });
      control = (
        <div className="flex items-center gap-1.5">
          <button className="key key--icon" onClick={() => set(n - (schema.step ?? 1))} disabled={n <= (schema.min ?? -Infinity)} aria-label="Menos">
            −
          </button>
          <span className="readout flex h-7 flex-1 items-center justify-center font-mono text-[13px] text-probe">
            {n} {schema.unit}
          </span>
          <button className="key key--icon" onClick={() => set(n + (schema.step ?? 1))} disabled={n >= (schema.max ?? Infinity)} aria-label="Más">
            +
          </button>
        </div>
      );
      break;
    }
  }
  return (
    <label className="mb-2.5 block last:mb-0">
      <span className="mb-1 block text-[12.5px] text-ink-dim">{schema.label}</span>
      {control}
      {schema.help && <span className="mt-1 block text-[11.5px] text-ink-faint">{schema.help}</span>}
    </label>
  );
}

function ResistorBands({ inst }: { inst: Instance }) {
  const ohms = Number(inst.params.resistance);
  const tol = Number(inst.params.tolerance);
  const bands = colorBands(ohms, tol);
  return (
    <div className="mt-2">
      <div className="flex items-center gap-1">
        {bands.map((b, i) => (
          <span
            key={i}
            title={BAND_NAME_ES[b]}
            className={`h-5 w-3 rounded-[2px] ${i === bands.length - 1 ? 'ml-2' : ''}`}
            style={{ background: BAND_HEX[b], boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.12)' }}
          />
        ))}
        <span className="ml-2 text-[12px] text-ink-dim">{bands.map((b) => BAND_NAME_ES[b]).join(', ')}</span>
      </div>
      {!isE24(ohms) && tol >= 5 && (
        <p className="mt-1.5 text-[12px] text-amber">
          {formatResistance(ohms)} no pertenece a la serie E24; en tolerancia ±5 % no se fabrica.
        </p>
      )}
    </div>
  );
}

/* ───────────────────────── Vistas del inspector ───────────────────────── */

function LabelField({ inst }: { inst: Instance }) {
  const setLabel = useLab((s) => s.setLabel);
  const [draft, setDraft] = useState(inst.label);
  useEffect(() => setDraft(inst.label), [inst.label]);
  return (
    <input
      aria-label="Referencia"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => (draft.trim() ? setLabel(inst.id, draft) : setDraft(inst.label))}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className="w-20 rounded-[3px] border border-transparent bg-transparent px-1 font-cond text-[22px] font-bold text-probe hover:border-seam focus:border-probe focus:outline-none"
    />
  );
}

function InstanceView({ inst }: { inst: Instance }) {
  const def = getDefinition(inst.type)!;
  const nl = useNetlist();
  const issues = useIssues().filter((i) => i.instances.includes(inst.id));
  const params = resolveParams(def, inst.params);
  const pins = getPins(def, params).list;
  const mount = nl.mounts.get(inst.id);
  const surface = mount && useLab.getState().doc.instances[mount.surface];
  const select = useLab((s) => s.select);
  const rotate = useLab((s) => s.rotateSelection);
  const del = useLab((s) => s.deleteSelection);

  return (
    <>
      <Section title="Componente">
        <div className="flex items-center gap-2">
          <LabelField inst={inst} />
          <div className="min-w-0">
            <div className="truncate font-cond text-[15px] font-semibold">{def.name}</div>
            <div className="text-[12px] text-ink-faint">v{def.version}</div>
          </div>
        </div>
        <p className="mt-2 text-[12.5px] leading-snug text-ink-dim">{def.description}</p>
        <div className="mt-2.5">
          <SupportBadges def={def} />
        </div>
      </Section>

      {inst.type === 'bench-psu' && <PsuPanel inst={inst} />}
      {inst.type === 'multimeter' && <DmmPanel inst={inst} />}
      {inst.type === 'oscilloscope' && <ScopePanel inst={inst} />}
      {inst.type === 'func-gen' && <FuncGenPanel inst={inst} />}
      {inst.type === 'logic-analyzer' && <LogicPanel inst={inst} />}
      {inst.type === 'wifi-router' && <RouterPanel inst={inst} />}
      {inst.type === 'wifi-router' && <RoomPanel />}

      {issues.length > 0 && (
        <Section title="Verificación">
          <ul className="space-y-2">
            {issues.map((i) => (
              <li key={i.id} className="text-[12.5px] leading-snug">
                <span className={i.severity === 'error' ? 'text-fault' : i.severity === 'warning' ? 'text-amber' : 'text-ink-dim'}>
                  {i.title}
                </span>
                <span className="block text-ink-faint">{i.detail}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {def.params.some((p) => !p.hidden) && (
        <Section title="Parámetros">
          {def.params
            .filter((p) => !p.hidden)
            .map((p) => (
              <ParamField key={p.key} schema={p} inst={inst} />
            ))}
          {inst.type === 'resistor' && <ResistorBands inst={inst} />}
        </Section>
      )}

      <InstanceMeasurements inst={inst} />

      {inst.type === 'esp32-devkit-v1' && (
        <Section title="Pinout" aside={<span className="text-[11.5px] text-ink-faint">Clic en un pin</span>}>
          <Esp32Pinout instanceId={inst.id} />
          <div className="mt-2">
            <PinoutLegend />
          </div>
        </Section>
      )}

      {inst.type !== 'esp32-devkit-v1' && !def.isMountSurface && (
        <Section title="Terminales">
          {pins.map((p) => {
            const ref = { instance: inst.id, pin: p.id };
            const net = netOfTerminal(nl, ref);
            const others = net ? net.componentTerminals.length - 1 : 0;
            return (
              <button
                key={p.id}
                onClick={() => select({ kind: 'pin', ref })}
                className="flex w-full items-baseline justify-between gap-2 rounded-[3px] px-1.5 py-1 text-left text-[13px] hover:bg-raised"
              >
                <span>
                  <span className="font-cond font-semibold">{p.label}</span>{' '}
                  <span className="text-ink-dim">{p.name}</span>
                </span>
                <span className={`font-mono text-[11.5px] ${others > 0 ? 'text-cont' : 'text-ink-faint'}`}>
                  {others > 0 ? net!.name : 'al aire'}
                </span>
              </button>
            );
          })}
        </Section>
      )}

      <Section title="Colocación">
        <Row k="Posición X" v={`${fmt(inst.position.x)} mm`} mono />
        <Row k="Posición Z" v={`${fmt(inst.position.z)} mm`} mono />
        <Row k="Giro" v={`${inst.rotation * 90}°`} mono />
        <Row k="Apoyo" v={surface ? `insertado en ${surface.label}` : 'sobre la mesa'} />
        <div className="mt-2.5 flex gap-1.5">
          <button className="key" onClick={rotate}>
            <Icon.Rotate /> Girar 90°
          </button>
          <button className="key" onClick={del}>
            <Icon.Trash /> Eliminar
          </button>
        </div>
      </Section>

      <Section title="Ficha técnica">
        {def.specs.map(([k, v]) => (
          <Row key={k} k={k} v={v} />
        ))}
        <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">{def.electrical.documentation}</p>
      </Section>
    </>
  );
}

function PinView({ terminal: r }: { terminal: TerminalRef }) {
  const nl = useNetlist();
  const select = useLab((s) => s.select);
  const placed = nl.pins.get(terminalKey(r));
  if (!placed) return <EmptyView />;
  const { pin, instance } = placed;
  const net = netOfTerminal(nl, r);
  const isSocket = pin.mount === 'socket';
  const members = net?.componentTerminals.filter((t) => terminalKey(t) !== terminalKey(r)) ?? [];
  const holes = net ? net.terminals.length - net.componentTerminals.length : 0;
  return (
    <>
      <Section title={isSocket ? 'Hueco de protoboard' : 'Pin'}>
        <div className="flex items-baseline gap-2">
          <span className="font-cond text-[22px] font-bold text-probe">{pin.label}</span>
          {pin.name && pin.name !== pin.label && <span className="font-mono text-[13px] text-ink-dim">{pin.name}</span>}
        </div>
        <button className="mt-0.5 text-[12.5px] text-ink-dim hover:text-ink" onClick={() => select({ kind: 'instance', id: instance.id })}>
          de {instance.label}, {getDefinition(instance.type)?.shortName}
        </button>
      </Section>
      <Section title="Tensión del nodo (simulada)">
        <NodeVoltage terminal={r} />
      </Section>
      {instance.type === 'esp32-devkit-v1' && (pin.role === 'gpio' || pin.role === 'gpio-input') && (
        <Section title="Estado del pin">
          <GpioControl instanceId={instance.id} pin={pin} />
        </Section>
      )}
      {pin.functions && pin.functions.length > 0 && (
        <Section title="Funciones">
          <div className="flex flex-wrap gap-1">
            {pin.functions.map((f) => (
              <span key={f} className="readout px-1.5 py-0.5 font-mono text-[11.5px] text-lcd-cyan">
                {f}
              </span>
            ))}
          </div>
        </Section>
      )}
      {(pin.vMax || pin.iMaxRecommended) && (
        <Section title="Límites eléctricos">
          {pin.vMax && <Row k="Tensión máxima" v={`${fmt(pin.vMax, 1)} V`} mono />}
          {pin.iMaxRecommended && <Row k="Corriente recomendada" v={`${pin.iMaxRecommended} mA`} mono />}
          {pin.iMaxAbsolute && <Row k="Corriente máxima absoluta" v={`${pin.iMaxAbsolute} mA`} mono />}
        </Section>
      )}
      {pin.notes && pin.notes.length > 0 && (
        <Section title="Restricciones">
          <ul className="space-y-1.5">
            {pin.notes.map((n) => (
              <li key={n} className="text-[12.5px] leading-snug text-ink-dim">
                {n}
              </li>
            ))}
            {pin.bootConstraint && <li className="text-[12.5px] leading-snug text-amber">{pin.bootConstraint.message}</li>}
          </ul>
        </Section>
      )}
      <Section title="Nodo" aside={net && <span className="font-mono text-[12px] text-cont">{net.name}</span>}>
        {members.length === 0 ? (
          <p className="text-[12.5px] text-ink-faint">
            {isSocket && holes > 0
              ? `Unido internamente a ${holes} huecos, pero sin ningún componente.`
              : 'Este terminal no comparte nodo con ningún componente.'}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {members.map((t) => {
              const p = nl.pins.get(terminalKey(t))!;
              return (
                <li key={terminalKey(t)}>
                  <button
                    onClick={() => select({ kind: 'pin', ref: t })}
                    className="flex w-full justify-between rounded-[3px] px-1.5 py-[3px] text-left text-[13px] hover:bg-raised"
                  >
                    <span>
                      <span className="font-cond font-semibold">{p.instance.label}</span>.{p.pin.label}
                    </span>
                    <span className="text-[12px] text-ink-faint">{p.pin.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {holes > 0 && members.length > 0 && (
          <p className="mt-1.5 text-[12px] text-ink-faint">Además, {holes} huecos de protoboard en el mismo nodo.</p>
        )}
      </Section>
    </>
  );
}

function WireView({ id }: { id: string }) {
  const wire = useLab((s) => s.doc.wires[id]);
  const setColor = useLab((s) => s.setWireColorOf);
  const setBer = useLab((s) => s.setWireBer);
  const del = useLab((s) => s.deleteSelection);
  const select = useLab((s) => s.select);
  const nl = useNetlist();
  if (!wire) return <EmptyView />;
  const end = (t: TerminalRef) => {
    const p = nl.pins.get(terminalKey(t));
    return p ? `${p.instance.label}.${p.pin.label}` : '—';
  };
  const pa = nl.pins.get(terminalKey(wire.a));
  const pb = nl.pins.get(terminalKey(wire.b));
  const span = pa && pb ? Math.hypot(pa.world.x - pb.world.x, pa.world.z - pb.world.z) : 0;
  const net = netOfTerminal(nl, wire.a);
  return (
    <>
      <Section title="Cable">
        <div className="flex items-center gap-2 font-cond text-[17px] font-semibold">
          <button className="hover:text-probe" onClick={() => select({ kind: 'pin', ref: wire.a })}>
            {end(wire.a)}
          </button>
          <span className="text-ink-faint">→</span>
          <button className="hover:text-probe" onClick={() => select({ kind: 'pin', ref: wire.b })}>
            {end(wire.b)}
          </button>
        </div>
        <Row k="Distancia entre extremos" v={`${fmt(span, 1)} mm`} mono />
        <Row k="Nodo" v={<span className="font-mono text-cont">{net?.name}</span>} />
      </Section>
      <Section title="Color">
        <div className="flex flex-wrap gap-1.5">
          {WIRE_COLORS.map((c) => (
            <button
              key={c}
              title={WIRE_NAME_ES[c]}
              aria-label={`Color ${WIRE_NAME_ES[c]}`}
              aria-pressed={wire.color === c}
              onClick={() => setColor(id, c)}
              className="h-6 w-6 rounded-full"
              style={{
                background: WIRE_HEX[c],
                boxShadow: wire.color === c ? '0 0 0 2px #e7eae5, 0 0 0 3.5px #08788a' : 'inset 0 0 0 1px rgba(0,0,0,0.18)',
              }}
            />
          ))}
        </div>
        <p className="mt-2 text-[12px] text-ink-faint">Por convención: rojo para alimentación, negro para GND.</p>
      </Section>
      <Section title="Canal (ruido)" aside={<span className="font-mono text-[12px]">BER {wire.ber ? wire.ber.toExponential(0) : '0'}</span>}>
        <select
          className="field"
          value={String(wire.ber ?? 0)}
          onChange={(e) => setBer(id, Number(e.target.value))}
          aria-label="Tasa de error de bit del canal"
        >
          {[0, 1e-4, 1e-3, 3e-3, 1e-2, 3e-2, 0.1].map((b) => (
            <option key={b} value={b}>
              {b === 0 ? 'Sin ruido (canal ideal)' : `BER ${b.toExponential(0)}: ~${Math.round((1 - Math.pow(1 - b, 70)) * 100)} % de tramas de 7 bytes con error`}
            </option>
          ))}
        </select>
        <p className="mt-1.5 text-[11.5px] leading-snug text-ink-faint">
          Modelo de canal: cada bit de una señal UART que pase por este cable se invierte con esa probabilidad
          (secuencia pseudoaleatoria reproducible). Afecta a los enlaces cuyo TX está en este nodo.
        </p>
      </Section>
      <Section title="Acciones">
        <button className="key" onClick={del}>
          <Icon.Trash /> Eliminar cable
        </button>
      </Section>
    </>
  );
}

function NetView({ id }: { id: string }) {
  const nl = useNetlist();
  const select = useLab((s) => s.select);
  const net = nl.netById.get(id);
  if (!net) return <EmptyView />;
  return (
    <Section title="Nodo" aside={<span className="font-mono text-[12px] text-cont">{net.name}</span>}>
      <ul className="space-y-0.5">
        {net.componentTerminals.map((t) => {
          const p = nl.pins.get(terminalKey(t))!;
          return (
            <li key={terminalKey(t)}>
              <button
                onClick={() => select({ kind: 'pin', ref: t })}
                className="flex w-full justify-between rounded-[3px] px-1.5 py-[3px] text-left text-[13px] hover:bg-raised"
              >
                <span>
                  <span className="font-cond font-semibold">{p.instance.label}</span>.{p.pin.label}
                </span>
                <span className="text-[12px] text-ink-faint">{p.pin.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[12px] text-ink-faint">
        {net.terminals.length - net.componentTerminals.length} huecos de protoboard y {net.wires.length} cables en este nodo.
      </p>
    </Section>
  );
}

function EmptyView() {
  const doc = useLab((s) => s.doc);
  const nl = useNetlist();
  const nets = nl.nets.filter((n) => n.componentTerminals.length > 1).length;
  return (
    <>
      <Section title="Banco">
        <Row k="Piezas" v={doc.order.length} mono />
        <Row k="Cables" v={doc.wireOrder.length} mono />
        <Row k="Nodos con conexión" v={nets} mono />
        <p className="mt-2 text-[12.5px] leading-snug text-ink-dim">
          {doc.order.length === 0
            ? 'La mesa está vacía. Tome un componente del catálogo y haga clic sobre la alfombrilla para colocarlo.'
            : 'Seleccione una pieza, un pin o un cable para ver sus datos. Al pasar el cursor por un pin se ilumina en verde todo su nodo.'}
        </p>
      </Section>
      <EnvironmentPanel />
      <RoomPanel />
      <Section title="Atajos de teclado">
        <dl className="space-y-1">
          {SHORTCUTS.map(([k, a]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 text-[12.5px]">
              <dt className="shrink-0 font-mono text-[11.5px] text-probe">{k}</dt>
              <dd className="text-right text-ink-dim">{a}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Cámara">
        <p className="text-[12.5px] leading-snug text-ink-dim">
          Arrastre con el botón izquierdo sobre la mesa para orbitar, con el derecho para desplazar y use la rueda para
          acercar hacia el cursor.
        </p>
      </Section>
    </>
  );
}

export function Inspector() {
  const selection = useLab((s) => s.selection);
  const inst = useLab((s) => (s.selection?.kind === 'instance' ? s.doc.instances[s.selection.id] : undefined));
  let body: ReactNode;
  if (selection?.kind === 'instance' && inst) body = <InstanceView inst={inst} />;
  else if (selection?.kind === 'pin') body = <PinView terminal={selection.ref} />;
  else if (selection?.kind === 'wire') body = <WireView id={selection.id} />;
  else if (selection?.kind === 'net') body = <NetView id={selection.id} />;
  else body = <EmptyView />;
  return (
    <aside className="enamel scroll-thin h-full overflow-y-auto" aria-label="Propiedades">
      {body}
    </aside>
  );
}
