import type { Netlist, PlacedPin } from './netlist';
import { netOfTerminal } from './netlist';
import { getDefinition } from './registry';
import type { CircuitDoc, PinRole, TerminalRef } from './types';
import { terminalKey } from './types';

/**
 * Verificación eléctrica TOPOLÓGICA (Fase 1).
 *
 * Solo usa la estructura de la netlist: qué pines comparten nodo. No calcula tensiones ni
 * corrientes; eso lo hará el solucionador nodal de la Fase 2. Cada regla describe un error
 * real de montaje que se puede detectar sin simular.
 */

export type Severity = 'error' | 'warning' | 'info';

export interface ErcIssue {
  id: string;
  severity: Severity;
  code: string;
  title: string;
  detail: string;
  instances: string[];
  terminals: TerminalRef[];
  net?: string;
}

const DRIVERS: PinRole[] = ['gpio', 'power-out', 'power-in'];
const SUPPLIES: PinRole[] = ['power-out', 'power-in'];

export function runErc(doc: CircuitDoc, nl: Netlist): ErcIssue[] {
  const issues: ErcIssue[] = [];
  const push = (i: Omit<ErcIssue, 'id'>) =>
    issues.push({ ...i, id: `${i.code}:${i.instances.join(',')}:${i.net ?? ''}:${issues.length}` });

  const pinsOfNet = (netId: string): PlacedPin[] =>
    (nl.netById.get(netId)?.terminals ?? [])
      .map((t) => nl.pins.get(terminalKey(t)))
      .filter((p): p is PlacedPin => !!p);

  const label = (p: PlacedPin) => `${p.instance.label}.${p.pin.label}`;

  /** Nodos alcanzables desde `netId` atravesando una resistencia (un salto). */
  const throughResistors = (netId: string): string[] => {
    const out: string[] = [];
    for (const rid of doc.order) {
      const r = doc.instances[rid];
      if (!r || getDefinition(r.type)?.electrical.model !== 'resistor') continue;
      const a = nl.netOf.get(`${rid}/p1`);
      const b = nl.netOf.get(`${rid}/p2`);
      if (a === netId && b && b !== netId) out.push(b);
      if (b === netId && a && a !== netId) out.push(a);
    }
    return out;
  };

  // ── Por nodo ──────────────────────────────────────────────────────────
  for (const net of nl.nets) {
    if (net.componentTerminals.length < 2) continue;
    const pins = pinsOfNet(net.id);
    const grounds = pins.filter((p) => p.pin.role === 'ground');
    const supplies = pins.filter((p) => SUPPLIES.includes(p.pin.role));
    const gpios = pins.filter((p) => p.pin.role === 'gpio' || p.pin.role === 'gpio-input');

    if (grounds.length && supplies.length) {
      const s = supplies[0];
      push({
        severity: 'error',
        code: 'short-supply-ground',
        title: `Cortocircuito: ${s.pin.label} unido a GND`,
        detail: `${label(s)} y ${label(grounds[0])} están en el mismo nodo. Con la placa alimentada, la fuente queda en corto; el regulador o el puerto USB pueden dañarse.`,
        instances: [...new Set([s.instance.id, grounds[0].instance.id])],
        terminals: [s.ref, grounds[0].ref],
        net: net.id,
      });
    }

    // Fuentes distintas: mismo pin en dos placas, o 3V3 y VIN de la misma placa.
    const distinctSupplies = new Map<string, PlacedPin>();
    for (const s of supplies) distinctSupplies.set(`${s.instance.id}:${s.pin.name ?? s.pin.label}`, s);
    if (distinctSupplies.size > 1) {
      const list = [...distinctSupplies.values()];
      push({
        severity: 'error',
        code: 'supply-conflict',
        title: 'Dos fuentes distintas en el mismo nodo',
        detail: `${list.map(label).join(' y ')} quedan unidas. Cada salida intenta imponer su propia tensión y circula corriente entre ellas.`,
        instances: [...new Set(list.map((p) => p.instance.id))],
        terminals: list.map((p) => p.ref),
        net: net.id,
      });
    }

    for (const g of gpios) {
      if (g.pin.role === 'gpio' && (grounds.length || supplies.length)) {
        const other = grounds[0] ?? supplies[0];
        const toGround = !!grounds.length;
        push({
          severity: 'warning',
          code: 'gpio-hard-tied',
          title: `${g.pin.name ?? g.pin.label} conectado directo a ${toGround ? 'GND' : other.pin.label}`,
          detail: toGround
            ? `Si el programa configura ${g.pin.name} como salida en ALTO se produce un cortocircuito. Para una entrada, use una resistencia de pull-down o el pull-up interno.`
            : `Si el programa configura ${g.pin.name} como salida en BAJO se produce un cortocircuito. Para una entrada, use una resistencia de pull-up.`,
          instances: [g.instance.id],
          terminals: [g.ref, other.ref],
          net: net.id,
        });
      }
      const bc = g.pin.bootConstraint;
      if (bc) {
        const level = grounds.length ? 'low' : supplies.length ? 'high' : undefined;
        if (level && level === bc.avoid) {
          push({
            severity: 'warning',
            code: 'boot-strapping',
            title: `${g.pin.name}: nivel ${level === 'high' ? 'ALTO' : 'BAJO'} fijo en el arranque`,
            detail: bc.message,
            instances: [g.instance.id],
            terminals: [g.ref],
            net: net.id,
          });
        }
      }
    }
  }

  // ── Por componente ────────────────────────────────────────────────────
  for (const id of doc.order) {
    const inst = doc.instances[id];
    const def = inst && getDefinition(inst.type);
    if (!inst || !def || def.isMountSurface) continue;
    const placed = [...nl.pins.values()].filter((p) => p.instance.id === id);
    const isTwoTerminal = def.electrical.model === 'resistor' || def.electrical.model === 'led';
    if (!isTwoTerminal) continue;

    const [p1, p2] = placed;
    const n1 = netOfTerminal(nl, p1.ref);
    const n2 = netOfTerminal(nl, p2.ref);
    const connected = (p: PlacedPin) => (netOfTerminal(nl, p.ref)?.componentTerminals.length ?? 0) > 1;

    if (n1 && n1 === n2) {
      push({
        severity: 'warning',
        code: 'bypassed',
        title: `${inst.label} puenteado`,
        detail: `Sus dos terminales están en el mismo nodo (${n1.name}); no circula corriente por él. En una protoboard suele pasar al colocarlo en una sola columna.`,
        instances: [id],
        terminals: [p1.ref, p2.ref],
        net: n1.id,
      });
      continue;
    }

    const c1 = connected(p1);
    const c2 = connected(p2);
    if (!c1 && !c2) {
      push({
        severity: 'info',
        code: 'unconnected',
        title: `${inst.label} sin conectar`,
        detail: 'Ninguno de sus terminales comparte nodo con otro componente.',
        instances: [id],
        terminals: [],
      });
    } else if (!c1 || !c2) {
      const loose = c1 ? p2 : p1;
      push({
        severity: 'warning',
        code: 'floating-terminal',
        title: `${label(loose)} al aire`,
        detail: `Un terminal de ${inst.label} no comparte nodo con ningún otro componente, así que el circuito está abierto.`,
        instances: [id],
        terminals: [loose.ref],
      });
    }

    if (def.electrical.model === 'led' && n1 && n2) {
      const anode = placed.find((p) => p.pin.role === 'anode')!;
      const cathode = placed.find((p) => p.pin.role === 'cathode')!;
      const aPins = pinsOfNet(netOfTerminal(nl, anode.ref)!.id);
      const kPins = pinsOfNet(netOfTerminal(nl, cathode.ref)!.id);
      const aDriver = aPins.find((p) => DRIVERS.includes(p.pin.role));
      const kGround = kPins.find((p) => p.pin.role === 'ground');
      const aGround = aPins.find((p) => p.pin.role === 'ground');
      const kConnected = kPins.filter((p) => p.instance.id !== id && p.pin.role !== 'socket');
      // Lado del ánodo: su nodo y los que se alcanzan a través de una resistencia en serie.
      const anodeNet = netOfTerminal(nl, anode.ref)!.id;
      const anodeSide = [anodeNet, ...throughResistors(anodeNet)].flatMap(pinsOfNet);
      const realDriver = anodeSide.some((p) => DRIVERS.includes(p.pin.role));
      const inputOnly = realDriver ? undefined : anodeSide.find((p) => p.pin.role === 'gpio-input');

      if (aDriver && kGround) {
        push({
          severity: 'warning',
          code: 'led-no-resistor',
          title: `${inst.label} sin resistencia limitadora`,
          detail: `El ánodo va directo a ${label(aDriver)} y el cátodo a GND. La corriente solo la limitaría la resistencia interna del pin o de la fuente: el LED o el GPIO pueden dañarse. Añada una resistencia en serie (220 Ω–1 kΩ a 3,3 V).`,
          instances: [id],
          terminals: [anode.ref, cathode.ref],
        });
      }
      if (aGround && kConnected.length) {
        push({
          severity: 'warning',
          code: 'led-reversed',
          title: `${inst.label} con polaridad invertida`,
          detail: `El ánodo (pata larga) está unido a GND y el cátodo va hacia ${label(kConnected[0])}. Un LED solo conduce con el ánodo a mayor tensión que el cátodo, así que no encenderá. Gírelo 180°.`,
          instances: [id],
          terminals: [anode.ref, cathode.ref],
        });
      }
      if (inputOnly) {
        push({
          severity: 'error',
          code: 'input-only-output',
          title: `${inputOnly.pin.name} no puede manejar ${inst.label}`,
          detail: `${inputOnly.pin.name} es un pin de solo entrada (no tiene etapa de salida). Use un GPIO con salida, por ejemplo GPIO2, GPIO4 o GPIO5.`,
          instances: [id, inputOnly.instance.id],
          terminals: [inputOnly.ref, anode.ref],
        });
      }
    }
  }

  // ── Huecos con más de un terminal ─────────────────────────────────────
  for (const [socketKey, users] of nl.socketUsage) {
    if (users.length < 2) continue;
    const socket = nl.pins.get(socketKey);
    if (!socket) continue;
    const insts = users.filter((u) => !u.instance.startsWith('wire:')).map((u) => u.instance);
    push({
      severity: 'warning',
      code: 'socket-overfilled',
      title: `Hueco ${socket.pin.label} con ${users.length} terminales`,
      detail: 'En una protoboard cada hueco admite una sola pata o cable. Mueva uno a otro hueco de la misma tira.',
      instances: [...new Set([socket.instance.id, ...insts])],
      terminals: [socket.ref],
    });
  }

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}
