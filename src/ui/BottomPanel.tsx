import { useState, type ReactNode } from 'react';
import type { ErcIssue } from '../core/erc';
import { meaningfulNets } from '../core/netlist';
import { terminalKey } from '../core/types';
import { volts } from '../sim/format';
import { useIssues, useLab, useNetlist, useSolution } from '../store/labStore';
import { CodeTab, LinksTab, SerialTab } from './code/FirmwarePanels';
import { NetTab } from './NetPanels';
import { HardwareTab } from './HardwareTab';

type Tab = 'nets' | 'erc' | 'code' | 'serial' | 'links' | 'net' | 'hw';

function NetsTab() {
  const nl = useNetlist();
  const sim = useSolution();
  const selection = useLab((s) => s.selection);
  const select = useLab((s) => s.select);
  const nets = meaningfulNets(nl).filter((n) => n.componentTerminals.length > 1 || n.wires.length > 0);
  if (!nets.length) {
    return (
      <p className="px-4 py-4 text-[13px] text-ink-faint">
        Todavía no hay conexiones. Inserte las patas de dos componentes en la misma tira de la protoboard o tienda un
        cable con la herramienta Cable (W).
      </p>
    );
  }
  return (
    <table className="w-full border-collapse text-[13px]">
      <thead className="sticky top-0 bg-panel-2">
        <tr className="text-left">
          <th className="label w-28 px-4 py-1.5 font-semibold">Nodo</th>
          <th className="label w-28 px-2 py-1.5 text-right font-semibold">Tensión</th>
          <th className="label px-2 py-1.5 font-semibold">Terminales de componentes</th>
          <th className="label w-24 px-2 py-1.5 text-right font-semibold">Huecos</th>
          <th className="label w-20 px-4 py-1.5 text-right font-semibold">Cables</th>
        </tr>
      </thead>
      <tbody>
        {nets.map((n) => {
          const active = selection?.kind === 'net' && selection.id === n.id;
          return (
            <tr
              key={n.id}
              onClick={() => select({ kind: 'net', id: n.id })}
              className={`cursor-pointer border-t border-seam/60 ${active ? 'bg-probe-soft' : 'hover:bg-raised/60'}`}
            >
              <td className={`px-4 py-1.5 font-mono text-[12px] ${active ? 'text-probe' : 'text-cont'}`}>{n.name}</td>
              <td className="px-2 py-1.5 text-right font-mono text-[12px]">
                {sim.status === 'ok' && sim.netVoltage.has(n.id) ? volts(sim.netVoltage.get(n.id)!) : <span className="text-ink-faint">—</span>}
              </td>
              <td className="px-2 py-1.5">
                <span className="flex flex-wrap gap-x-2.5 gap-y-0.5">
                  {n.componentTerminals.map((t) => {
                    const p = nl.pins.get(terminalKey(t))!;
                    return (
                      <span key={terminalKey(t)} className="whitespace-nowrap">
                        <span className="font-cond font-semibold">{p.instance.label}</span>
                        <span className="text-ink-dim">.{p.pin.label}</span>
                      </span>
                    );
                  })}
                </span>
              </td>
              <td className="px-2 py-1.5 text-right font-mono text-[12px] text-ink-dim">
                {n.terminals.length - n.componentTerminals.length}
              </td>
              <td className="px-4 py-1.5 text-right font-mono text-[12px] text-ink-dim">{n.wires.length}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const SEV: Record<ErcIssue['severity'], { glyph: string; color: string; name: string }> = {
  error: { glyph: '●', color: 'text-fault', name: 'Error' },
  warning: { glyph: '▲', color: 'text-amber', name: 'Aviso' },
  info: { glyph: '○', color: 'text-ink-dim', name: 'Nota' },
};

function ErcTab() {
  const issues = useIssues();
  const select = useLab((s) => s.select);
  const focus = (i: ErcIssue) => {
    if (i.terminals[0]) select({ kind: 'pin', ref: i.terminals[0] });
    else if (i.instances[0]) select({ kind: 'instance', id: i.instances[0] });
  };
  return (
    <div>
      <p className="border-b border-seam/60 px-4 py-2 text-[12px] leading-snug text-ink-faint">
        Dos niveles: la verificación topológica revisa qué terminales comparten nodo, y la simulación eléctrica (MNA)
        comprueba tensiones, corrientes y potencias reales de cada componente.
      </p>
      {issues.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-cont">Sin problemas detectados en las conexiones.</p>
      ) : (
        <ul>
          {issues.map((i) => (
            <li key={i.id} className="border-b border-seam/50 last:border-b-0">
              <button onClick={() => focus(i)} className="flex w-full gap-3 px-4 py-2 text-left hover:bg-raised/60">
                <span className={`mt-px w-3 shrink-0 text-[11px] ${SEV[i.severity].color}`} aria-label={SEV[i.severity].name}>
                  {SEV[i.severity].glyph}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">{i.title}</span>
                  <span className="block max-w-[80ch] text-[12.5px] leading-snug text-ink-dim">{i.detail}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BottomPanel() {
  const [tab, setTab] = useState<Tab>('nets');
  const issues = useIssues();
  const nl = useNetlist();
  const netCount = meaningfulNets(nl).filter((n) => n.componentTerminals.length > 1 || n.wires.length > 0).length;
  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.filter((i) => i.severity === 'warning').length;
  const running = useLab((s) => Object.values(s.boards).some((b) => b.status === 'running'));
  const linkCount = useLab((s) => Object.keys(s.links).length);

  const tabs: { id: Tab; label: string; badge?: ReactNode; pending?: boolean }[] = [
    { id: 'nets', label: 'Conexiones', badge: <span className="font-mono text-[11px] text-ink-faint">{netCount}</span> },
    {
      id: 'erc',
      label: 'Verificación',
      badge:
        errors || warnings ? (
          <span className={`font-mono text-[11px] ${errors ? 'text-fault' : 'text-amber'}`}>{errors + warnings}</span>
        ) : (
          <span className="h-1.5 w-1.5 rounded-full bg-cont" />
        ),
    },
    { id: 'code', label: 'Código', badge: running ? <span className="h-1.5 w-1.5 rounded-full bg-cont" title="Firmware en ejecución" /> : undefined },
    { id: 'serial', label: 'Monitor serie' },
    { id: 'links', label: 'Enlaces UART', badge: linkCount ? <span className="font-mono text-[11px] text-ink-faint">{linkCount}</span> : undefined },
    { id: 'net', label: 'Red MQTT' },
    { id: 'hw', label: 'Hardware real' },
  ];

  return (
    <section className="enamel flex h-full min-h-0 flex-col" aria-label="Panel inferior">
      <div role="tablist" className="flex h-9 shrink-0 items-end gap-0.5 border-b border-seam px-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`relative flex h-8 items-center gap-2 px-3 font-cond text-[13.5px] font-semibold transition-colors ${
              tab === t.id ? 'text-ink' : t.pending ? 'text-ink-faint hover:text-ink-dim' : 'text-ink-dim hover:text-ink'
            }`}
          >
            {t.label}
            {t.badge}
            {t.pending && <span className="font-mono text-[10px] text-ink-faint">F3</span>}
            {tab === t.id && <span className="absolute inset-x-2 -bottom-px h-[2px] rounded-full bg-probe" />}
          </button>
        ))}
      </div>
      <div className={`min-h-0 flex-1 ${tab === 'code' || tab === 'serial' || tab === 'net' || tab === 'hw' ? 'overflow-hidden' : 'scroll-thin overflow-y-auto'}`}>
        {tab === 'nets' && <NetsTab />}
        {tab === 'erc' && <ErcTab />}
        {tab === 'code' && <CodeTab />}
        {tab === 'serial' && <SerialTab />}
        {tab === 'links' && <LinksTab />}
        {tab === 'net' && <NetTab />}
        {tab === 'hw' && <HardwareTab />}
      </div>
    </section>
  );
}
