import { create } from 'zustand';
import {
  addInstance,
  addWire,
  moveInstances,
  removeInstances,
  removeWire,
  rotateInstance,
  updateInstance,
  updateWire,
} from '../core/circuit';
import { runErc, type ErcIssue } from '../core/erc';
import { clean, nextTurn, snapVec } from '../core/geometry';
import { buildNetlist, type Netlist } from '../core/netlist';
import { deserializeDoc, emptyDoc, serializeDoc } from '../core/persistence';
import { getDefinition, resolveParams } from '../core/registry';
import type { CircuitDoc, Params, QuarterTurn, TerminalRef, Vec2, WireColor } from '../core/types';
import { sameTerminal, terminalKey } from '../core/types';
import { registerInstalledParts } from '../parts/definitions';
import { ELECTRICAL_MODELS } from '../parts/electrical';
import { createPresenceDoc, createIotDoc, createMotorDoc, createStepperDoc, createPwmDacDoc, createStarterDoc, createTelemetryDoc, createWeatherDoc } from '../parts/examples';
import { ioKey, pinIdForGpio, type FirmwarePin, type IoMode } from '../parts/esp32-devkit-v1/electrical';
import { type SimResult } from '../sim/simulate';
import { simulateWithFirmware as simulateFirmware } from '../sim/firmwareSim';
import type { Diagnostic } from '../../firmware/build/prototypes';
import { DEFAULT_ENVIRONMENT, type Environment, type FirmwareLanguage, type FirmwareSource } from '../core/types';
import type { DisplayFrame } from '../firmware/peripherals';
import type { ScopeCapture } from '../instruments/scope';
import type { StepperView } from '../parts/stepper/runtime';
import { EMPTY_NET, type NetState } from '../net/state';
import { defaultFirmware } from '../firmware/examples';

registerInstalledParts();

export type Tool = 'select' | 'wire';

export type Selection =
  | { kind: 'instance'; id: string }
  | { kind: 'wire'; id: string }
  | { kind: 'pin'; ref: TerminalRef }
  | { kind: 'net'; id: string }
  | null;

export interface Placement {
  type: string;
  rotation: QuarterTurn;
  params: Params;
  position: Vec2 | null;
}

export interface Notice {
  id: number;
  text: string;
  tone: 'info' | 'warning' | 'error';
}

interface DragState {
  id: string;
  carried: string[];
  origin: Record<string, Vec2>;
}

export type BoardStatus = 'idle' | 'building' | 'running' | 'finished' | 'error' | 'stopped';

export interface BoardState {
  status: BoardStatus;
  language: FirmwareLanguage;
  message?: string;
  line?: number;
  diagnostics?: Diagnostic[];
  buildLog?: string;
  startedAt?: number;
  uarts: Record<number, { baud: number; tx: number; rx: number }>;
}

export interface ConsoleLine {
  t: number;
  text: string;
  kind: 'out' | 'in' | 'sys' | 'err';
}

export interface RunRecord {
  id: number;
  board: string;
  boardLabel: string;
  language: FirmwareLanguage;
  startedAt: number;
  endedAt?: number;
  outcome?: 'finished' | 'error' | 'stopped' | 'build-error' | 'brownout';
  detail?: string;
  buildMs?: number;
}

export interface LinkStats {
  from: string;
  fromPort: number;
  to: string;
  toPort: number;
  txBaud: number;
  rxBaud: number;
  bytesSent: number;
  bytesReceived: number;
  framingErrors: number;
  bitErrors: number;
  ber: number;
  status: 'ok' | 'no-ground';
  lastAt: number;
}

export interface LabState {
  /* ── Firmware (estado de ejecución, no forma parte del historial de deshacer) ── */
  fwPins: FirmwarePins;
  boards: Record<string, BoardState>;
  consoles: Record<string, ConsoleLine[]>;
  runs: RunRecord[];
  links: Record<string, LinkStats>;
  /** Placa cuyo código y monitor serie se muestran. */
  codeBoard: string | null;
  monitorBaud: number;

  setFirmwareSource(id: string, language: FirmwareLanguage, text: string): void;
  setFirmwareLanguage(id: string, language: FirmwareLanguage): void;
  setCodeBoard(id: string): void;
  setMonitorBaud(baud: number): void;
  patchBoard(id: string, patch: Partial<BoardState>): void;
  applyPins(changes: Record<string, [number, FirmwarePin][]>): void;
  clearPins(id: string): void;
  appendConsole(id: string, text: string, kind?: ConsoleLine['kind']): void;
  clearConsole(id: string): void;
  addRun(run: RunRecord): void;
  updateRun(id: number, patch: Partial<RunRecord>): void;
  updateLink(key: string, stats: LinkStats): void;
  setWireBer(id: string, ber: number): void;
  /** Último contenido de cada pantalla (por id de instancia), publicado por el firmware. */
  displays: Record<string, DisplayFrame>;
  setDisplay(id: string, frame: DisplayFrame): void;
  /** Silencia los zumbadores del banco. */
  muted: boolean;
  setMuted(muted: boolean): void;
  /** Condiciones ambientales del banco (no entran en deshacer: son como mover un mando). */
  setEnvironment(patch: Partial<Environment>): void;
  /** Última captura de cada osciloscopio y si hay una en curso. */
  captures: Record<string, ScopeCapture>;
  scopeBusy: Record<string, boolean>;
  setCapture(id: string, capture: ScopeCapture): void;
  setScopeBusy(id: string, busy: boolean): void;
  /** Posición de los motores paso a paso (según los pasos que da el firmware). */
  steppers: Record<string, StepperView>;
  /** Red Wi-Fi/MQTT del laboratorio. */
  net: NetState;
  setNet(patch: Partial<NetState>): void;
  setSteppers(changed: Map<string, StepperView>): void;

  doc: CircuitDoc;
  past: CircuitDoc[];
  future: CircuitDoc[];
  tool: Tool;
  wireColor: WireColor;
  selection: Selection;
  hover: TerminalRef | null;
  placement: Placement | null;
  wireDraft: { from: TerminalRef } | null;
  cursor: { x: number; y: number; z: number } | null;
  drag: DragState | null;
  lastSavedAt: number | null;
  notice: Notice | null;

  setTool(tool: Tool): void;
  setWireColor(color: WireColor): void;
  select(sel: Selection): void;
  setHover(ref: TerminalRef | null): void;
  setCursor(p: { x: number; y: number; z: number } | null): void;

  startPlacement(type: string): void;
  movePlacement(pos: Vec2 | null): void;
  commitPlacement(keepPlacing: boolean): void;
  cancelPlacement(): void;

  beginDrag(id: string): void;
  dragTo(pos: Vec2): void;
  endDrag(): void;

  rotateSelection(): void;
  deleteSelection(): void;
  updateParams(id: string, patch: Params): void;
  setLabel(id: string, label: string): void;
  setWireColorOf(id: string, color: WireColor): void;

  clickTerminal(ref: TerminalRef): void;
  cancelWire(): void;
  /** Empieza un cable desde un terminal (p. ej. una punta del multímetro). */
  startWireFrom(ref: TerminalRef): void;
  setIoMode(instanceId: string, gpio: number, mode: IoMode): void;

  undo(): void;
  redo(): void;
  newProject(): void;
  loadExample(name?: 'led' | 'telemetry' | 'weather' | 'signals' | 'motor' | 'stepper' | 'iot' | 'presencia'): void;
  loadDoc(doc: CircuitDoc, warnings?: string[]): void;
  rename(name: string): void;
  markSaved(at: number): void;
  notify(text: string, tone?: Notice['tone']): void;
}

const HISTORY_LIMIT = 100;
export const AUTOSAVE_KEY = 'esp32-virtual-lab:autosave';

/* ── Netlist y verificación derivadas, memorizadas por referencia de documento ── */

const netlistCache = new WeakMap<CircuitDoc, Netlist>();
export function getNetlist(doc: CircuitDoc): Netlist {
  let nl = netlistCache.get(doc);
  if (!nl) {
    nl = buildNetlist(doc);
    netlistCache.set(doc, nl);
  }
  return nl;
}

/** Estado de los GPIO que impone el firmware de cada placa en ejecución. */
export type FirmwarePins = Record<string, Record<number, FirmwarePin>>;
const NO_PINS: FirmwarePins = {};

const simulateWithFirmware = (doc: CircuitDoc, pins: FirmwarePins) => simulateFirmware(doc, pins, getNetlist(doc), ELECTRICAL_MODELS);

const simCache = new WeakMap<CircuitDoc, { pins: FirmwarePins; sim: SimResult }>();
/** Solución eléctrica DC del documento (motor MNA propio), con el estado del firmware. */
export function getSolution(doc: CircuitDoc, pins: FirmwarePins = NO_PINS): SimResult {
  const hit = simCache.get(doc);
  if (hit && hit.pins === pins) return hit.sim;
  const sim = simulateWithFirmware(doc, pins);
  simCache.set(doc, { pins, sim });
  return sim;
}

const ercCache = new WeakMap<CircuitDoc, { pins: FirmwarePins; issues: ErcIssue[] }>();
/** Incidencias: verificación topológica + comprobaciones eléctricas de la simulación. */
export function getIssues(doc: CircuitDoc, pins: FirmwarePins = NO_PINS): ErcIssue[] {
  const hit = ercCache.get(doc);
  if (hit && hit.pins === pins) return hit.issues;
  const order = { error: 0, warning: 1, info: 2 } as const;
  const issues = [...getSolution(doc, pins).issues, ...runErc(doc, getNetlist(doc))].sort(
    (a, b) => order[a.severity] - order[b.severity],
  );
  ercCache.set(doc, { pins, issues });
  return issues;
}

export const useNetlist = () => getNetlist(useLab((s) => s.doc));
export const useIssues = () => {
  const doc = useLab((s) => s.doc);
  const pins = useLab((s) => s.fwPins);
  return getIssues(doc, pins);
};
export const useSolution = () => {
  const doc = useLab((s) => s.doc);
  const pins = useLab((s) => s.fwPins);
  return getSolution(doc, pins);
};
/** Resultado de simulación de una instancia (lecturas, brillo de LED…). */
export const useInstanceSim = (id: string) => useLab((s) => getSolution(s.doc, s.fwPins).instances.get(id));
export const currentSolution = () => {
  const s = useLab.getState();
  return getSolution(s.doc, s.fwPins);
};

/** Instancias insertadas sobre una superficie (se mueven y giran con ella). */
export function carriedBy(doc: CircuitDoc, id: string): string[] {
  const nl = getNetlist(doc);
  return doc.order.filter((other) => nl.mounts.get(other)?.surface === id);
}

function initialDoc(): { doc: CircuitDoc; restored: boolean; warnings: string[] } {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (raw) {
      const { doc, warnings } = deserializeDoc(JSON.parse(raw));
      return { doc, restored: true, warnings };
    }
  } catch (err) {
    console.warn('No se pudo restaurar el autoguardado:', err);
  }
  return { doc: createStarterDoc(true), restored: false, warnings: [] };
}

const boot = initialDoc();
let noticeCounter = 0;

export const useLab = create<LabState>((set, get) => {
  /** Aplica un cambio guardando el estado anterior en el historial. */
  const commit = (next: CircuitDoc, extra: Partial<LabState> = {}) => {
    const { doc, past } = get();
    if (next === doc) {
      if (Object.keys(extra).length) set(extra);
      return;
    }
    set({ doc: next, past: [...past, doc].slice(-HISTORY_LIMIT), future: [], ...extra });
  };

  const clearTransient = {
    selection: null,
    hover: null,
    placement: null,
    wireDraft: null,
    drag: null,
  } satisfies Partial<LabState>;

  /** El código del firmware no entra en deshacer/rehacer: se conserva el actual. */
  const keepFirmware = (restored: CircuitDoc): CircuitDoc => ({ ...restored, firmware: get().doc.firmware });
  const MAX_CONSOLE = 1500;
  let consoleSeq = 0;

  return {
    fwPins: NO_PINS,
    boards: {},
    consoles: {},
    runs: [],
    links: {},
    codeBoard: boot.doc.order.find((id) => boot.doc.instances[id]?.type === 'esp32-devkit-v1') ?? null,
    monitorBaud: 115200,

    setFirmwareSource: (id, language, text) => {
      const doc = get().doc;
      const cur = doc.firmware?.[id] ?? defaultFirmware();
      if (cur[language] === text) return;
      set({ doc: { ...doc, firmware: { ...doc.firmware, [id]: { ...cur, [language]: text } }, updatedAt: new Date().toISOString() } });
    },
    setFirmwareLanguage: (id, language) => {
      const doc = get().doc;
      const cur: FirmwareSource = doc.firmware?.[id] ?? defaultFirmware();
      set({ doc: { ...doc, firmware: { ...doc.firmware, [id]: { ...cur, language } } } });
    },
    setCodeBoard: (codeBoard) => set({ codeBoard }),
    setMonitorBaud: (monitorBaud) => set({ monitorBaud }),
    patchBoard: (id, patch) => {
      const cur = get().boards[id] ?? { status: 'idle', language: 'micropython', uarts: {} };
      set({ boards: { ...get().boards, [id]: { ...cur, ...patch } } });
    },
    applyPins: (changes) => {
      const next: FirmwarePins = { ...get().fwPins };
      for (const [id, list] of Object.entries(changes)) {
        const pins = { ...(next[id] ?? {}) };
        for (const [g, s] of list) pins[g] = s;
        next[id] = pins;
      }
      set({ fwPins: next });
    },
    clearPins: (id) => {
      if (!get().fwPins[id]) return;
      const next = { ...get().fwPins };
      delete next[id];
      set({ fwPins: Object.keys(next).length ? next : NO_PINS });
    },
    appendConsole: (id, text, kind = 'out') => {
      if (!text) return;
      const lines = [...(get().consoles[id] ?? [])];
      // La salida llega por trozos: se completa la última línea si no terminó en salto.
      const parts = text.split('\n');
      parts.forEach((part, k) => {
        const last = lines[lines.length - 1];
        if (k === 0 && last && last.kind === kind && !last.text.endsWith('\n') && kind === 'out') {
          lines[lines.length - 1] = { ...last, text: last.text + part };
        } else if (k < parts.length - 1 || part) {
          lines.push({ t: Date.now() + consoleSeq++ * 1e-6, text: part, kind });
        }
        if (k < parts.length - 1) {
          const l = lines[lines.length - 1];
          lines[lines.length - 1] = { ...l, text: l.text.replace(/\r$/, '') + '\n' };
        }
      });
      set({ consoles: { ...get().consoles, [id]: lines.slice(-MAX_CONSOLE) } });
    },
    clearConsole: (id) => set({ consoles: { ...get().consoles, [id]: [] } }),
    addRun: (run) => set({ runs: [run, ...get().runs].slice(0, 50) }),
    updateRun: (id, patch) => set({ runs: get().runs.map((r) => (r.id === id ? { ...r, ...patch } : r)) }),
    updateLink: (key, stats) => set({ links: { ...get().links, [key]: stats } }),
    setWireBer: (id, ber) => {
      const w = get().doc.wires[id];
      if (!w) return;
      commit(updateWire(get().doc, id, { ber: ber > 0 ? ber : undefined }));
    },

    steppers: {},
    net: EMPTY_NET,
    setNet: (patch) => set({ net: { ...get().net, ...patch } }),
    setSteppers: (changed) => set({ steppers: { ...get().steppers, ...Object.fromEntries(changed) } }),
    captures: {},
    scopeBusy: {},
    setCapture: (id, capture) => set({ captures: { ...get().captures, [id]: capture } }),
    setScopeBusy: (id, busy) => set({ scopeBusy: { ...get().scopeBusy, [id]: busy } }),
    displays: {},
    setDisplay: (id, frame) => set({ displays: { ...get().displays, [id]: frame } }),
    muted: false,
    setMuted: (muted) => set({ muted }),
    setEnvironment: (patch) => {
      const doc = get().doc;
      const environment = { ...DEFAULT_ENVIRONMENT, ...doc.environment, ...patch };
      set({ doc: { ...doc, environment, updatedAt: new Date().toISOString() } });
    },

    doc: boot.doc,
    past: [],
    future: [],
    tool: 'select',
    wireColor: 'red',
    selection: null,
    hover: null,
    placement: null,
    wireDraft: null,
    cursor: null,
    drag: null,
    lastSavedAt: boot.restored ? Date.now() : null,
    notice: boot.warnings.length
      ? { id: ++noticeCounter, text: boot.warnings.join(' '), tone: 'warning' }
      : null,

    setTool: (tool) => set({ tool, wireDraft: null, placement: null }),
    setWireColor: (wireColor) => {
      const sel = get().selection;
      if (sel?.kind === 'wire') get().setWireColorOf(sel.id, wireColor);
      set({ wireColor });
    },
    select: (selection) => set({ selection }),
    setHover: (hover) => {
      const cur = get().hover;
      if (cur === hover || (cur && hover && sameTerminal(cur, hover))) return;
      set({ hover });
    },
    setCursor: (cursor) => set({ cursor }),

    startPlacement: (type) => {
      const def = getDefinition(type);
      if (!def) return;
      set({
        placement: { type, rotation: 0, params: resolveParams(def), position: null },
        tool: 'select',
        wireDraft: null,
        selection: null,
      });
    },
    movePlacement: (pos) => {
      const pl = get().placement;
      if (!pl) return;
      const position = pos ? snapVec(pos) : null;
      if (pl.position && position && pl.position.x === position.x && pl.position.z === position.z) return;
      set({ placement: { ...pl, position } });
    },
    commitPlacement: (keepPlacing) => {
      const pl = get().placement;
      if (!pl?.position) return;
      const { doc, id } = addInstance(get().doc, pl.type, pl.position, pl.rotation, pl.params);
      commit(doc, {
        placement: keepPlacing ? pl : null,
        selection: keepPlacing ? null : { kind: 'instance', id },
      });
    },
    cancelPlacement: () => set({ placement: null }),

    beginDrag: (id) => {
      const { doc, past } = get();
      const carried = carriedBy(doc, id);
      const origin: Record<string, Vec2> = {};
      for (const i of [id, ...carried]) origin[i] = doc.instances[i].position;
      set({
        drag: { id, carried, origin },
        past: [...past, doc].slice(-HISTORY_LIMIT),
        future: [],
        selection: { kind: 'instance', id },
      });
    },
    dragTo: (pos) => {
      const { drag, doc } = get();
      if (!drag) return;
      const target = snapVec(pos);
      const o = drag.origin[drag.id];
      const dx = target.x - o.x;
      const dz = target.z - o.z;
      const moves: Record<string, Vec2> = {};
      for (const [i, p] of Object.entries(drag.origin)) moves[i] = { x: clean(p.x + dx), z: clean(p.z + dz) };
      const next = moveInstances(doc, moves);
      if (next !== doc) set({ doc: next });
    },
    endDrag: () => {
      const { drag, past, doc } = get();
      if (!drag) return;
      // Si no hubo movimiento, se descarta la entrada de historial creada al empezar.
      const before = past[past.length - 1];
      const unchanged = before && before.instances[drag.id]?.position === doc.instances[drag.id]?.position;
      set({ drag: null, past: unchanged ? past.slice(0, -1) : past });
    },

    rotateSelection: () => {
      const { placement, selection, doc } = get();
      if (placement) {
        set({ placement: { ...placement, rotation: nextTurn(placement.rotation) } });
        return;
      }
      if (selection?.kind !== 'instance') return;
      commit(rotateInstance(doc, selection.id, carriedBy(doc, selection.id)));
    },
    deleteSelection: () => {
      const { selection, doc } = get();
      if (selection?.kind === 'instance') commit(removeInstances(doc, [selection.id]), { selection: null, hover: null });
      else if (selection?.kind === 'wire') commit(removeWire(doc, selection.id), { selection: null });
    },
    updateParams: (id, patch) => {
      const inst = get().doc.instances[id];
      if (!inst) return;
      commit(updateInstance(get().doc, id, { params: { ...inst.params, ...patch } }));
    },
    setLabel: (id, label) => {
      const clean = label.trim();
      if (!clean) return;
      commit(updateInstance(get().doc, id, { label: clean }));
    },
    setWireColorOf: (id, color) => commit(updateWire(get().doc, id, { color })),

    clickTerminal: (ref) => {
      const { wireDraft, doc, wireColor } = get();
      if (!wireDraft) {
        set({ wireDraft: { from: ref }, selection: null });
        return;
      }
      if (sameTerminal(wireDraft.from, ref)) {
        set({ wireDraft: null });
        return;
      }
      // Las puntas del multímetro y los bornes de la fuente proponen su color (rojo / negro).
      const nl = getNetlist(doc);
      const preferred =
        nl.pins.get(terminalKey(wireDraft.from))?.pin.preferredWire ?? nl.pins.get(terminalKey(ref))?.pin.preferredWire;
      const { doc: next, id } = addWire(doc, wireDraft.from, ref, preferred ?? wireColor);
      if (!id) {
        get().notify('Esos dos terminales ya están unidos por un cable.', 'info');
        set({ wireDraft: null });
        return;
      }
      commit(next, { wireDraft: null, selection: { kind: 'wire', id } });
    },
    cancelWire: () => set({ wireDraft: null }),
    startWireFrom: (ref) => set({ tool: 'wire', wireDraft: { from: ref }, placement: null, selection: null }),
    setIoMode: (instanceId, gpio, mode) => {
      const inst = get().doc.instances[instanceId];
      if (!inst) return;
      commit(updateInstance(get().doc, instanceId, { params: { ...inst.params, [ioKey(gpio)]: mode } }));
    },

    undo: () => {
      const { past, doc, future } = get();
      if (!past.length) return;
      set({ doc: keepFirmware(past[past.length - 1]), past: past.slice(0, -1), future: [doc, ...future], ...clearTransient });
    },
    redo: () => {
      const { past, doc, future } = get();
      if (!future.length) return;
      set({ doc: keepFirmware(future[0]), future: future.slice(1), past: [...past, doc], ...clearTransient });
    },
    newProject: () => commit(emptyDoc(), clearTransient),
    loadExample: (name = 'led') => {
      const doc = name === 'telemetry' ? createTelemetryDoc() : name === 'weather' ? createWeatherDoc() : name === 'signals' ? createPwmDacDoc() : name === 'motor' ? createMotorDoc() : name === 'stepper' ? createStepperDoc() : name === 'iot' ? createIotDoc() : name === 'presencia' ? createPresenceDoc() : createStarterDoc(true);
      commit(doc, { ...clearTransient, codeBoard: doc.order.find((id) => doc.instances[id]?.type === 'esp32-devkit-v1') ?? null });
    },
    loadDoc: (doc, warnings = []) => {
      commit(doc, clearTransient);
      if (warnings.length) get().notify(warnings.join(' '), 'warning');
      else get().notify(`Proyecto "${doc.name}" abierto.`, 'info');
    },
    rename: (name) => {
      const clean = name.trim();
      if (!clean || clean === get().doc.name) return;
      commit({ ...get().doc, name: clean, updatedAt: new Date().toISOString() });
    },
    markSaved: (lastSavedAt) => set({ lastSavedAt }),
    notify: (text, tone = 'info') => set({ notice: { id: ++noticeCounter, text, tone } }),
  };
});

/* ── Autoguardado en el navegador (cada cambio, con retardo) ── */

function persistNow() {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(serializeDoc(useLab.getState().doc)));
    useLab.getState().markSaved(Date.now());
  } catch (err) {
    useLab.getState().notify(`No se pudo guardar en el navegador: ${(err as Error).message}`, 'error');
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
useLab.subscribe((state, prev) => {
  const dragEnded = !!prev.drag && !state.drag;
  if ((state.doc === prev.doc && !dragEnded) || state.drag) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, 500);
});

/*
 * Consecuencias físicas de la simulación que cambian el estado (un fusible fundido sigue
 * fundido aunque se quite el corto). Se aplican sin entrada de historial: son efecto, no acción.
 */
useLab.subscribe((state, prev) => {
  if ((state.doc === prev.doc && state.fwPins === prev.fwPins) || state.drag) return;
  const sim = getSolution(state.doc, state.fwPins);
  let doc = state.doc;
  const messages: string[] = [];
  for (const [id, rep] of sim.instances) {
    for (const ev of rep.events ?? []) {
      const inst = doc.instances[id];
      if (!inst || inst.params[ev.param] === ev.value) continue;
      doc = updateInstance(doc, id, { params: { ...inst.params, [ev.param]: ev.value } });
      messages.push(ev.message);
    }
  }
  if (doc !== state.doc) {
    useLab.setState({ doc });
    useLab.getState().notify(messages.join(' '), 'error');
  }
});

// Primera ejecución: el montaje de ejemplo queda guardado desde el principio.
if (!boot.restored) setTimeout(persistNow, 0);

/**
 * PWM del firmware presente en el nodo eléctrico de un pin (p. ej. la señal de un servo):
 * busca un GPIO de alguna placa en ejecución que comparta nodo con ese pin.
 */
export function pwmOnNet(doc: CircuitDoc, pins: FirmwarePins, instance: string, pin: string) {
  const nl = getNetlist(doc);
  const net = nl.netOf.get(`${instance}/${pin}`);
  if (!net) return undefined;
  for (const [board, list] of Object.entries(pins)) {
    for (const [g, s] of Object.entries(list)) {
      const pid = pinIdForGpio(Number(g));
      if (pid && nl.netOf.get(`${board}/${pid}`) === net) {
        if (s.mode === 'pwm') return { duty: s.duty, freq: s.freq, gpio: Number(g), board };
        if (s.mode === 'output') return { duty: s.level, freq: 0, gpio: Number(g), board };
      }
    }
  }
  return undefined;
}