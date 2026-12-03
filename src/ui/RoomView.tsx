/**
 * Vista de la sala: a la izquierda lo físico (planta, campo del router, persona, enlaces) y a la
 * derecha lo matemático (suma de caminos, fasores, CSI por subportadora, cascada, puntuaciones y
 * tomografía). Todo sale del modelo de src/net/csi.ts y del medidor de src/net/rti.ts: es el mismo
 * canal que lee el ESP32 simulado, calculado aquí con su propio reloj.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { DEFAULT_ENVIRONMENT } from '../core/types';
import {
  C,
  channelFreqHz,
  DEFAULT_PERSON,
  fieldMap,
  FURNITURE,
  pathsBetween,
  personAt,
  ROOM,
  ROUTER_POS,
  SC_SPACING,
  type Person,
  type PersonMode,
  type Pt,
} from '../net/csi';
import { buildLinks, evaluateConfig, LinkMeter, MAX_NODES, NODE_POS, RATE_HZ, rtiImage, Z_DETECT, type ConfigResult, type LinkSample } from '../net/rti';
import { useLab } from '../store/labStore';
import { Room3D } from './RoomView3D';

export const useRoomView = create<{ open: boolean; setOpen: (o: boolean) => void; view: '2d' | '3d'; setView: (v: '2d' | '3d') => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  view: '2d',
  setView: (view) => set({ view }),
}));

const MODES: [PersonMode, string][] = [
  ['none', 'Nadie'],
  ['still', 'Quieta'],
  ['walking', 'Cruzando'],
  ['roaming', 'Recorriendo la sala'],
];
/** Orden de frecuencia: −26…−1, 1…26 (índices del búfer 38…63 y 1…26). */
const FREQ_ORDER = [...Array.from({ length: 26 }, (_, i) => 38 + i), ...Array.from({ length: 25 }, (_, i) => 2 + i)];
const HISTORY = 10 * RATE_HZ;
const FC = channelFreqHz(6);

/* ───────────── Colores (tokens del laboratorio) ───────────── */

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const ramp = (stops: string[]) => {
  const c = stops.map(hex);
  return (u: number): RGB => {
    const x = (Number.isFinite(u) ? Math.min(1, Math.max(0, u)) : 0) * (c.length - 1);
    const i = Math.min(c.length - 2, Math.floor(x)),
      f = x - i;
    return [0, 1, 2].map((k) => c[i][k] + (c[i + 1][k] - c[i][k]) * f) as RGB;
  };
};
/** Campo: papel → verde azulado → tinta (más señal = más oscuro). */
const FIELD_RAMP = ramp(['#f6f7f4', '#cfe6e8', '#5fb3bd', '#08788a', '#1c3f46']);
/** Perturbación: papel → ámbar → rojo. */
const PERT_RAMP = ramp(['#f6f7f4', '#f6e8c9', '#e0a845', '#c3352a']);
/** Cascada: azul (baja) – papel (igual que vacía) – ámbar/rojo (sube). */
const DIV_RAMP = ramp(['#08788a', '#9fd0d6', '#f6f7f4', '#f0c879', '#c3352a']);
const css = (c: RGB) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const zColor = (z: number) => (z >= Z_DETECT ? '#c3352a' : z >= Z_DETECT / 2 ? '#a8680a' : '#7a8786');

/* ───────────── Simulación ───────────── */

interface SimState {
  t: number;
  samples: LinkSample[];
  zHist: number[][];
  waterfall: Float32Array[];
  trail: Pt[];
}

function useRoomSim(person: Person, nodes: number, mesh: boolean, paused: boolean) {
  const links = useMemo(() => buildLinks(nodes, mesh), [nodes, mesh]);
  const meters = useMemo(() => {
    const m = links.map((l, i) => new LinkMeter(l, 31 + i * 7919));
    m.forEach((x) => x.calibrate());
    return m;
  }, [links]);
  const sim = useRef<SimState>({
    t: 0,
    samples: [],
    zHist: [],
    waterfall: [],
    trail: [],
  });
  const personRef = useRef(person);
  personRef.current = person;
  const [, tick] = useState(0);

  useEffect(() => {
    sim.current = {
      t: 100,
      samples: [],
      zHist: links.map(() => []),
      waterfall: [],
      trail: [],
    };
  }, [links]);

  useEffect(() => {
    if (paused) return;
    let frame = 0;
    const id = window.setInterval(() => {
      const s = sim.current;
      s.t += 1 / RATE_HZ;
      s.samples = meters.map((m) => m.step(personRef.current, s.t));
      s.samples.forEach((x, i) => {
        const h = (s.zHist[i] ??= []);
        h.push(x.z);
        if (h.length > 2 * HISTORY) h.shift();
      });
      const first = s.samples[0];
      if (first) {
        const row = new Float32Array(FREQ_ORDER.length);
        FREQ_ORDER.forEach((k, i) => (row[i] = first.profile[k] / (first.base[k] || 1)));
        s.waterfall.push(row);
        if (s.waterfall.length > HISTORY) s.waterfall.shift();
      }
      if (personRef.current.mode !== 'none') {
        s.trail.push(personAt(personRef.current, s.t));
        if (s.trail.length > 4 * RATE_HZ) s.trail.shift();
      } else s.trail = [];
      if (++frame % 2 === 0) tick((n) => n + 1);
    }, 1000 / RATE_HZ);
    return () => window.clearInterval(id);
  }, [meters, paused]);

  return { links, sim: sim.current };
}

/* ───────────── Lienzo con DPR ───────────── */

function useCanvas(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth,
      h = c.clientHeight;
    if (c.width !== Math.round(w * dpr)) c.width = Math.round(w * dpr);
    if (c.height !== Math.round(h * dpr)) c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    draw(g, w, h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/* ───────────── Vista ───────────── */

export function RoomView() {
  const open = useRoomView((s) => s.open);
  if (!open) return null;
  return <RoomViewBody />;
}

function RoomViewBody() {
  const close = useRoomView((s) => s.setOpen);
  const stored = useLab((s) => s.doc.environment);
  const setEnv = useLab((s) => s.setEnvironment);
  const person = {
    ...DEFAULT_PERSON,
    ...(stored ?? DEFAULT_ENVIRONMENT).person,
  } as Person;
  const setPerson = (p: Partial<Person>) => setEnv({ person: { ...person, ...p } });
  const [nodes, setNodes] = useState(1);
  const [mesh, setMesh] = useState(false);
  const [layer, setLayer] = useState<'field' | 'pert'>('pert');
  const [paused, setPaused] = useState(false);
  const view = useRoomView((s) => s.view);
  const setView = useRoomView((s) => s.setView);
  const [selected, setSelected] = useState(0);
  const { links, sim } = useRoomSim(person, nodes, mesh, paused || view === '3d');
  const sel = Math.min(selected, links.length - 1);
  const pos = person.mode === 'none' ? null : personAt(person, sim.t);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close(false);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [close]);

  return (
    <div className="fixed inset-0 z-50 flex bg-ink/30 p-3" role="dialog" aria-modal="true" aria-label="Vista de la sala">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-seam-strong bg-panel shadow-xl">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-seam px-4 py-2.5">
          <h2 className="mr-2 text-[15px] font-semibold">Presencia por Wi-Fi: la sala y sus datos</h2>
          <Segmented
            label="Vista"
            value={view}
            options={[
              ['2d', 'Planta 2D'],
              ['3d', 'Volumen 3D'],
            ]}
            onChange={setView}
          />
          {view === '2d' && (
            <>
              <Segmented label="Persona" value={person.mode} options={MODES} onChange={(m) => setPerson({ mode: m })} />
              <Segmented
                label="ESP32"
                value={nodes}
                options={Array.from({ length: MAX_NODES }, (_, i) => [i + 1, String(i + 1)] as [number, string])}
                onChange={setNodes}
              />
              <label className="flex items-center gap-1.5 text-[12.5px] text-ink-dim" title="Los ESP32 también se miden entre sí, no solo con el router">
                <input type="checkbox" aria-label="Malla entre ESP32" checked={mesh} onChange={(e) => setMesh(e.target.checked)} disabled={nodes < 2} /> malla
                entre ESP32
              </label>
            </>
          )}
          <div className="ml-auto flex gap-2">
            <button className="rounded border border-seam-strong px-2.5 py-1 text-[12.5px] hover:bg-raised" onClick={() => setPaused(!paused)}>
              {paused ? 'Reanudar' : 'Pausar'}
            </button>
            <button className="rounded border border-seam-strong px-2.5 py-1 text-[12.5px] hover:bg-raised" onClick={() => close(false)}>
              Cerrar
            </button>
          </div>
        </header>

        {view === '3d' ? (
          <Room3D paused={paused} />
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-auto lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:overflow-hidden">
            {/* ── Lo físico ── */}
            <section className="flex min-h-0 flex-col border-seam p-4 lg:border-r">
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <h3 className="label">Lo físico: la sala vista desde arriba</h3>
                <Segmented
                  label="Capa"
                  value={layer}
                  options={[
                    ['pert', 'Lo que cambia la persona'],
                    ['field', 'Campo del router'],
                  ]}
                  onChange={setLayer}
                />
              </div>
              <PhysicalRoom
                person={person}
                pos={pos}
                trail={sim.trail}
                links={links}
                samples={sim.samples}
                selected={sel}
                onSelect={setSelected}
                layer={layer}
                onMove={(p) =>
                  setPerson(
                    person.mode === 'walking'
                      ? { x: p.x }
                      : {
                          mode: person.mode === 'none' || person.mode === 'roaming' ? 'still' : person.mode,
                          ...p,
                        },
                  )
                }
              />
              <p className="mt-2 text-[12px] leading-snug text-ink-dim">
                {layer === 'pert'
                  ? 'Diferencia entre el campo con la persona y el de la sala vacía, |E − E₀| respecto a |E₀| (de −30 a 0 dB): la sombra detrás de ella y las ondas que dispersa. Es la «deformación» del espacio que los ESP32 intentan percibir.'
                  : 'Intensidad del campo del router en cada punto, |E| (dB). Las franjas son interferencias entre el camino directo y los rebotes, separadas media longitud de onda (≈ 6 cm).'}{' '}
                Arrastre a la persona para moverla. Las líneas son los enlaces: gris en calma, ámbar si se alteran y rojo cuando superan el umbral.
              </p>
              <RtiPanel links={links} samples={sim.samples} truth={pos} />
            </section>

            {/* ── Lo matemático ── */}
            <section className="min-h-0 space-y-4 overflow-auto p-4">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="label">Lo matemático: lo que dicen los datos</h3>
                <select
                  className="rounded border border-seam-strong bg-raised px-1.5 py-0.5 text-[12.5px]"
                  value={sel}
                  onChange={(e) => setSelected(Number(e.target.value))}
                  aria-label="Enlace"
                >
                  {links.map((l, i) => (
                    <option key={l.id} value={i}>
                      Enlace {l.label} ({l.len.toFixed(1).replace('.', ',')} m)
                    </option>
                  ))}
                </select>
              </div>
              <PathsAndPhasors tx={links[sel].tx} rx={links[sel].rx} pos={pos} />
              <Spectrum sample={sim.samples[sel]} />
              {sel === 0 && <Waterfall rows={sim.waterfall} />}
              <Scores links={links} zHist={sim.zHist} samples={sim.samples} selected={sel} />
              <Experiment />
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center gap-1.5" role="radiogroup" aria-label={label}>
      <span className="text-[12px] text-ink-faint">{label}</span>
      <div className="flex overflow-hidden rounded border border-seam-strong">
        {options.map(([v, t]) => (
          <button
            key={String(v)}
            role="radio"
            aria-checked={value === v}
            onClick={() => onChange(v)}
            className={`px-2 py-0.5 text-[12.5px] ${value === v ? 'bg-probe text-white' : 'bg-raised text-ink-dim hover:text-ink'}`}
          >
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ───────────── Sala física ───────────── */

const GRID = { nx: 150, ny: 100 };

function PhysicalRoom({
  person,
  pos,
  trail,
  links,
  samples,
  selected,
  onSelect,
  layer,
  onMove,
}: {
  person: Person;
  pos: Pt | null;
  trail: Pt[];
  links: ReturnType<typeof buildLinks>;
  samples: LinkSample[];
  selected: number;
  onSelect: (i: number) => void;
  layer: 'field' | 'pert';
  onMove: (p: Pt) => void;
}) {
  const heat = useRef<HTMLCanvasElement | null>(null);
  heat.current ??= document.createElement('canvas');
  const px = pos ? `${pos.x.toFixed(2)},${pos.y.toFixed(2)}` : '';

  // El mapa del campo solo se recalcula cuando la persona se mueve de forma visible.
  useMemo(() => {
    const { nx, ny } = GRID;
    const { field, pert, empty } = fieldMap(ROUTER_POS, FC, pos, nx, ny);
    const c = heat.current!;
    c.width = nx;
    c.height = ny;
    const g = c.getContext('2d')!;
    const img = g.createImageData(nx, ny);
    let ref = 0;
    for (const v of field) ref = Math.max(ref, v);
    for (let i = 0; i < nx * ny; i++) {
      let col: RGB;
      if (layer === 'field') {
        const db = 20 * Math.log10(field[i] / ref + 1e-9); // 0 … −40 dB
        col = FIELD_RAMP((db + 40) / 40);
      } else {
        // Perturbación relativa al campo vacío, en dB: −30 dB (nada) … 0 dB (tan fuerte como el campo).
        const db = 20 * Math.log10(pert[i] / Math.max(1e-12, empty[i]) + 1e-9);
        col = PERT_RAMP((db + 30) / 30);
      }
      img.data.set([col[0], col[1], col[2], 255], i * 4);
    }
    g.putImageData(img, 0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [px, layer]);

  const ref = useCanvas(
    (g, w, h) => {
      const s = Math.min(w / ROOM.width, h / ROOM.depth);
      const ox = (w - ROOM.width * s) / 2,
        oy = (h - ROOM.depth * s) / 2;
      const X = (x: number) => ox + x * s,
        Y = (y: number) => oy + y * s;
      g.imageSmoothingEnabled = true;
      g.drawImage(heat.current!, X(0), Y(0), ROOM.width * s, ROOM.depth * s);
      // Paredes
      g.strokeStyle = '#1c2628';
      g.lineWidth = 3;
      g.strokeRect(X(0), Y(0), ROOM.width * s, ROOM.depth * s);
      // Muebles
      g.fillStyle = 'rgba(76,90,92,.55)';
      for (const f of FURNITURE) g.fillRect(X(f.x) - f.s * 0.35 * s, Y(f.y) - f.s * 0.25 * s, f.s * 0.7 * s, f.s * 0.5 * s);
      // Enlaces
      links.forEach((l, i) => {
        const z = samples[i]?.z ?? 0;
        g.strokeStyle = zColor(z);
        g.lineWidth = i === selected ? 3.2 : 1.8;
        g.setLineDash(i === selected ? [] : [6, 4]);
        g.beginPath();
        g.moveTo(X(l.tx.x), Y(l.tx.y));
        g.lineTo(X(l.rx.x), Y(l.rx.y));
        g.stroke();
      });
      g.setLineDash([]);
      // Router y ESP32
      g.fillStyle = '#1c2628';
      g.fillRect(X(ROUTER_POS.x) - 10, Y(ROUTER_POS.y) - 7, 20, 14);
      label(g, 'Router', X(ROUTER_POS.x), Y(ROUTER_POS.y) + 22);
      const nodes = new Set(links.flatMap((l) => [l.tx, l.rx]).filter((p) => p !== ROUTER_POS));
      [...nodes].forEach((p) => {
        g.fillStyle = '#08788a';
        g.fillRect(X(p.x) - 6, Y(p.y) - 10, 12, 20);
        label(g, `ESP32 ${NODE_POS.indexOf(p) + 1}`, X(p.x), Y(p.y) + (p.y > 3 ? -16 : 24));
      });
      // Rastro y persona
      if (trail.length > 1) {
        g.strokeStyle = 'rgba(168,104,10,.45)';
        g.lineWidth = 2;
        g.beginPath();
        trail.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))));
        g.stroke();
      }
      if (pos) {
        g.fillStyle = '#f6e8c9';
        g.strokeStyle = '#a8680a';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(X(pos.x), Y(pos.y), 0.2 * s, 0, 2 * Math.PI);
        g.fill();
        g.stroke();
        g.fillStyle = '#a8680a';
        g.beginPath();
        g.arc(X(pos.x), Y(pos.y), 0.08 * s, 0, 2 * Math.PI);
        g.fill();
      }
      g.fillStyle = '#4c5a5c';
      g.font = '11px Barlow, sans-serif';
      g.textAlign = 'right';
      g.fillText(
        `${ROOM.width} × ${ROOM.depth} m · canal 6 (${(FC / 1e9).toFixed(3)} GHz, λ = ${((C / FC) * 100).toFixed(1)} cm)`,
        X(ROOM.width) - 6,
        Y(ROOM.depth) - 6,
      );
    },
    [px, layer, links, samples, selected, trail.length, person.mode],
  );

  const toRoom = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const s = Math.min(r.width / ROOM.width, r.height / ROOM.depth);
    const ox = (r.width - ROOM.width * s) / 2,
      oy = (r.height - ROOM.depth * s) / 2;
    return {
      x: (e.clientX - r.left - ox) / s,
      y: (e.clientY - r.top - oy) / s,
    };
  };
  const dragging = useRef(false);
  return (
    <canvas
      ref={ref}
      className="aspect-[3/2] w-full max-h-[52vh] cursor-crosshair touch-none rounded border border-seam-strong bg-raised-2"
      aria-label="Planta de la sala"
      onPointerDown={(e) => {
        const p = toRoom(e);
        // ¿Cerca de un enlace? lo selecciona; si no, mueve a la persona.
        const hit = links.findIndex((l) => {
          const dx = l.rx.x - l.tx.x,
            dy = l.rx.y - l.tx.y;
          const u = Math.max(0, Math.min(1, ((p.x - l.tx.x) * dx + (p.y - l.tx.y) * dy) / (dx * dx + dy * dy)));
          return Math.hypot(l.tx.x + u * dx - p.x, l.tx.y + u * dy - p.y) < 0.08;
        });
        if (hit >= 0 && (!pos || Math.hypot(pos.x - p.x, pos.y - p.y) > 0.3)) return onSelect(hit);
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        onMove(clampRoom(p));
      }}
      onPointerMove={(e) => dragging.current && onMove(clampRoom(toRoom(e)))}
      onPointerUp={() => (dragging.current = false)}
    />
  );
}

const clampRoom = (p: Pt) => ({
  x: Math.round(Math.min(ROOM.width - 0.25, Math.max(0.25, p.x)) * 20) / 20,
  y: Math.round(Math.min(ROOM.depth - 0.25, Math.max(0.25, p.y)) * 20) / 20,
});

function label(g: CanvasRenderingContext2D, t: string, x: number, y: number) {
  g.font = '600 11.5px Barlow, sans-serif';
  g.textAlign = 'center';
  g.fillStyle = 'rgba(246,247,244,.85)';
  const w = g.measureText(t).width;
  g.fillRect(x - w / 2 - 3, y - 10, w + 6, 14);
  g.fillStyle = '#1c2628';
  g.fillText(t, x, y);
}

/* ───────────── Tomografía ───────────── */

function RtiPanel({ links, samples, truth }: { links: ReturnType<typeof buildLinks>; samples: LinkSample[]; truth: Pt | null }) {
  const z = samples.map((s) => s.z);
  const r = links.length > 1 ? rtiImage(links, z, 60, 40) : null;
  const err = r?.estimate && truth ? Math.hypot(r.estimate.x - truth.x, r.estimate.y - truth.y) : null;
  const ref = useCanvas(
    (g, w, h) => {
      if (!r) return;
      const s = Math.min(w / ROOM.width, h / ROOM.depth);
      const off = document.createElement('canvas');
      off.width = 60;
      off.height = 40;
      const og = off.getContext('2d')!;
      const img = og.createImageData(60, 40);
      for (let i = 0; i < r.img.length; i++) {
        const c = PERT_RAMP(r.max > 0 ? r.img[i] / r.max : 0);
        img.data.set([c[0], c[1], c[2], 255], i * 4);
      }
      og.putImageData(img, 0, 0);
      g.drawImage(off, 0, 0, ROOM.width * s, ROOM.depth * s);
      g.strokeStyle = '#1c2628';
      g.lineWidth = 2;
      g.strokeRect(0, 0, ROOM.width * s, ROOM.depth * s);
      if (truth) {
        g.strokeStyle = '#a8680a';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(truth.x * s, truth.y * s, 7, 0, 2 * Math.PI);
        g.stroke();
      }
      if (r.estimate) {
        g.strokeStyle = '#1c2628';
        g.lineWidth = 2.5;
        const { x, y } = r.estimate;
        g.beginPath();
        g.moveTo(x * s - 7, y * s - 7);
        g.lineTo(x * s + 7, y * s + 7);
        g.moveTo(x * s + 7, y * s - 7);
        g.lineTo(x * s - 7, y * s + 7);
        g.stroke();
      }
    },
    [samples],
  );
  return (
    <div className="mt-3 flex gap-3 border-t border-seam pt-3">
      <canvas ref={ref} className={`h-[120px] w-[180px] shrink-0 rounded bg-raised-2 ${links.length === 1 ? 'hidden' : ''}`} aria-label="Imagen tomográfica" />
      <div className="text-[12px] leading-snug text-ink-dim">
        <p className="mb-1 font-semibold text-ink">¿Dónde está? Tomografía de radio</p>
        {links.length === 1 ? (
          <p>
            Con <b>un solo enlace</b> se sabe si alguien altera el canal, pero no dónde: cualquier punto de su elipse produce el mismo efecto. Suba el número de
            ESP32 para que los enlaces se crucen.
          </p>
        ) : (
          <>
            <p>
              Cada enlace alterado «vota» por los puntos de su elipse (modelo de Wilson y Patwari): x(p) = Σ w·log(1 + z/{Z_DETECT}). La cruz es la estimación y
              el círculo, la posición real.
            </p>
            <p className="mt-1 font-mono text-[12px] text-ink">
              {!truth ? 'sala vacía' : r?.estimate ? `error ${err!.toFixed(2).replace('.', ',')} m` : 'sin detección (ningún enlace supera el umbral)'}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/* ───────────── Suma de caminos y fasores ───────────── */

function PathsAndPhasors({ tx, rx, pos }: { tx: Pt; rx: Pt; pos: Pt | null }) {
  const lambda = C / FC;
  const paths = pathsBetween(tx, rx, lambda, pos);
  const vec = paths.map((p) => {
    const ph = p.phase0 - (2 * Math.PI * FC * p.len) / C;
    return { ...p, re: p.amp * Math.cos(ph), im: p.amp * Math.sin(ph), ph };
  });
  const total = vec.reduce((a, v) => [a[0] + v.re, a[1] + v.im], [0, 0]);
  const scale = Math.max(...vec.map((v) => v.amp)) || 1;
  const W = 210,
    H = 210,
    cx = W / 2,
    cy = H / 2,
    R = 0.95 * (W / 2);
  const span = vec.reduce((s, v) => s + v.amp, 0) || 1;
  const k = R / Math.max(span * 0.55, scale);
  // La cadena de fasores se centra en el dibujo.
  let mnx = 0,
    mxx = 0,
    mny = 0,
    mxy = 0,
    ax = 0,
    ay = 0;
  for (const v of vec) {
    ax += v.re * k;
    ay -= v.im * k;
    mnx = Math.min(mnx, ax);
    mxx = Math.max(mxx, ax);
    mny = Math.min(mny, ay);
    mxy = Math.max(mxy, ay);
  }
  const ox = cx - (mnx + mxx) / 2,
    oy = cy - (mny + mxy) / 2;
  let x = ox,
    y = oy;
  const arrows = vec.map((v) => {
    const a = {
      x0: x,
      y0: y,
      x1: x + v.re * k,
      y1: y - v.im * k,
      kind: v.kind,
    };
    x = a.x1;
    y = a.y1;
    return a;
  });
  const color = (kind: string) => (kind === 'persona' ? '#c3352a' : kind === 'directo' ? '#1c2628' : kind === 'pared' ? '#08788a' : '#7a8786');
  const db = (a: number) => (20 * Math.log10(a / paths[0].amp)).toFixed(1).replace('.', ',');
  return (
    <div>
      <p className="mb-1.5 text-[13px] leading-snug">
        El ESP32 no ve a la persona: ve <b>la suma de todos los caminos</b> por los que llega la señal. En cada subportadora k:
      </p>
      <p className="mb-2 rounded bg-raised px-3 py-2 text-center font-mono text-[14px]">
        H(f<sub>k</sub>) = Σ<sub>i</sub> a<sub>i</sub> · e
        <sup>
          −j·2π·f<sub>k</sub>·L<sub>i</sub>/c
        </sup>
      </p>
      <div className="flex flex-wrap gap-4">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-[210px] shrink-0 rounded border border-seam bg-raised-2" role="img" aria-label="Diagrama de fasores">
          <line x1={0} x2={W} y1={cy} y2={cy} stroke="#dde2dc" />
          <line y1={0} y2={H} x1={cx} x2={cx} stroke="#dde2dc" />
          {arrows.map((a, i) => (
            <line key={i} x1={a.x0} y1={a.y0} x2={a.x1} y2={a.y1} stroke={color(a.kind)} strokeWidth={a.kind === 'persona' ? 3 : 2} markerEnd="url(#punta)" />
          ))}
          <line x1={ox} y1={oy} x2={ox + total[0] * k} y2={oy - total[1] * k} stroke="#a8680a" strokeWidth={2.5} strokeDasharray="5 3" />
          <defs>
            <marker id="punta" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,0 L6,3 L0,6 z" fill="context-stroke" />
            </marker>
          </defs>
          <text x={6} y={14} fontSize={10.5} fill="#4c5a5c">
            fasores a {(FC / 1e9).toFixed(3)} GHz
          </text>
          <text x={6} y={H - 6} fontSize={10.5} fill="#a8680a">
            - - suma H
          </text>
        </svg>
        <table className="min-w-[220px] flex-1 text-[12px]">
          <thead>
            <tr className="text-left text-ink-faint">
              <th className="font-normal">Camino</th>
              <th className="text-right font-normal">L (m)</th>
              <th className="text-right font-normal">a (dB)</th>
              <th className="text-right font-normal">fase</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {vec.map((v, i) => (
              <tr key={i} style={{ color: color(v.kind) }}>
                <td className="font-sans">{v.kind}</td>
                <td className="text-right">{v.len.toFixed(3)}</td>
                <td className="text-right">{db(v.amp)}</td>
                <td className="text-right">{((((((v.ph * 180) / Math.PI) % 360) + 540) % 360) - 180).toFixed(0)}°</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-[12px] leading-snug text-ink-dim">
        Cuando la persona se mueve 6 cm (media λ), la longitud de su camino cambia 12 cm y su fasor (rojo) da una vuelta entera: la suma oscila. Como cada
        subportadora tiene otra frecuencia (± {(26 * SC_SPACING) / 1e6} MHz), la oscilación es distinta en cada una y el perfil «ondula».
      </p>
    </div>
  );
}

/* ───────────── CSI por subportadora ───────────── */

function Spectrum({ sample }: { sample?: LinkSample }) {
  const ref = useCanvas(
    (g, w, h) => {
      if (!sample) return;
      const pad = { l: 34, r: 8, t: 8, b: 20 };
      const xs = (i: number) => pad.l + (i / (FREQ_ORDER.length - 1)) * (w - pad.l - pad.r);
      const vals = FREQ_ORDER.flatMap((k) => [sample.profile[k], sample.base[k]]);
      const lo = Math.min(...vals) * 0.9,
        hi = Math.max(...vals) * 1.05;
      const ys = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
      g.font = '10.5px Barlow, sans-serif';
      g.fillStyle = '#7a8786';
      g.textAlign = 'center';
      g.fillText('−26', xs(0), h - 5);
      g.fillText('subportadora', xs(FREQ_ORDER.length / 2), h - 5);
      g.fillText('+26', xs(FREQ_ORDER.length - 1), h - 5);
      g.textAlign = 'right';
      g.fillText(hi.toFixed(2), pad.l - 4, pad.t + 8);
      g.fillText(lo.toFixed(2), pad.l - 4, h - pad.b);
      const line = (f: (k: number) => number, col: string, dash: number[], wd: number) => {
        g.strokeStyle = col;
        g.lineWidth = wd;
        g.setLineDash(dash);
        g.beginPath();
        FREQ_ORDER.forEach((k, i) => (i ? g.lineTo(xs(i), ys(f(k))) : g.moveTo(xs(i), ys(f(k)))));
        g.stroke();
        g.setLineDash([]);
      };
      // Área entre las dos curvas: la desviación que mide el detector
      g.fillStyle = 'rgba(195,53,42,.16)';
      g.beginPath();
      FREQ_ORDER.forEach((k, i) => (i ? g.lineTo(xs(i), ys(sample.profile[k])) : g.moveTo(xs(i), ys(sample.profile[k]))));
      [...FREQ_ORDER].reverse().forEach((k, i) => g.lineTo(xs(FREQ_ORDER.length - 1 - i), ys(sample.base[k])));
      g.fill();
      line((k) => sample.base[k], '#7a8786', [5, 4], 1.5);
      line((k) => sample.profile[k], '#08788a', [], 2);
    },
    [sample],
  );
  return (
    <figure className="m-0">
      <figcaption className="mb-1 text-[13px]">
        <b>CSI por subportadora</b> <span className="text-ink-dim">(amplitud / su media): ahora</span> <span className="text-probe">━</span>{' '}
        <span className="text-ink-dim">frente a la sala vacía</span> <span className="text-ink-faint">╌</span>
      </figcaption>
      <canvas ref={ref} className="h-[130px] w-full rounded border border-seam bg-raised-2" aria-label="Perfil del CSI" />
      {sample && (
        <p className="mt-1 text-[12px] text-ink-dim">
          Área sombreada = desviación del perfil, d = Σ|p − p₀| / Σp₀ ={' '}
          <span className="font-mono text-ink">{(sample.deviation * 100).toFixed(2).replace('.', ',')} %</span> · turbulencia σ/μ ={' '}
          <span className="font-mono text-ink">{sample.turbulence.toFixed(3).replace('.', ',')}</span>
        </p>
      )}
    </figure>
  );
}

function Waterfall({ rows }: { rows: Float32Array[] }) {
  // Escala automática: ± el percentil 98 de la desviación en los últimos 10 s (mínimo ± 0,5 %).
  const devs: number[] = [];
  for (let j = 0; j < rows.length; j += 4) for (const v of rows[j]) devs.push(Math.abs(v - 1));
  devs.sort((a, b) => a - b);
  const span = Math.max(0.005, devs[Math.floor(devs.length * 0.98)] ?? 0);
  const ref = useCanvas(
    (g, w, h) => {
      if (!rows.length) return;
      const nx = FREQ_ORDER.length,
        ny = HISTORY;
      const off = document.createElement('canvas');
      off.width = nx;
      off.height = ny;
      const og = off.getContext('2d')!;
      const img = og.createImageData(nx, ny);
      rows.forEach((r, j) => {
        const row = ny - rows.length + j;
        r.forEach((v, i) => {
          const c = DIV_RAMP(0.5 + (v - 1) / (2 * span));
          img.data.set([c[0], c[1], c[2], 255], (row * nx + i) * 4);
        });
      });
      og.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = false;
      g.drawImage(off, 0, 0, w, h);
    },
    [rows.length, rows[rows.length - 1]],
  );
  return (
    <figure className="m-0">
      <figcaption className="mb-1 text-[13px]">
        <b>Cascada de los últimos 10 s</b> <span className="text-ink-dim">(cada fila, un instante; abajo el más reciente). Color = perfil / perfil vacío:</span>{' '}
        <span style={{ color: css(DIV_RAMP(0.1)) }}>baja</span> · <span className="text-ink-faint">igual</span> ·{' '}
        <span style={{ color: css(DIV_RAMP(0.9)) }}>sube</span>{' '}
        <span className="font-mono text-[12px] text-ink-dim">(escala ± {(span * 100).toFixed(1).replace('.', ',')} %)</span>
      </figcaption>
      <canvas ref={ref} className="h-[110px] w-full rounded border border-seam" aria-label="Cascada del CSI" />
      <p className="mt-1 text-[12px] text-ink-dim">
        Caminando aparecen bandas diagonales que se desplazan (el movimiento); quieta, la imagen se fija con otro color que la sala vacía (la presencia).
      </p>
    </figure>
  );
}

/* ───────────── Puntuaciones ───────────── */

function Scores({ links, zHist, samples, selected }: { links: ReturnType<typeof buildLinks>; zHist: number[][]; samples: LinkSample[]; selected: number }) {
  const ref = useCanvas(
    (g, w, h) => {
      const pad = { l: 28, r: 8, t: 6, b: 16 };
      const zmax = 40;
      const ys = (z: number) => pad.t + (1 - Math.log1p(Math.max(0, z)) / Math.log1p(zmax)) * (h - pad.t - pad.b);
      const xs = (i: number) => pad.l + (i / (2 * HISTORY - 1)) * (w - pad.l - pad.r);
      g.font = '10.5px Barlow, sans-serif';
      g.fillStyle = '#7a8786';
      g.textAlign = 'right';
      for (const z of [0, Z_DETECT, 40]) g.fillText(String(z), pad.l - 4, ys(z) + 3);
      g.textAlign = 'left';
      g.fillText('−20 s', pad.l, h - 3);
      g.textAlign = 'right';
      g.fillText('ahora', w - pad.r, h - 3);
      g.strokeStyle = '#c3352a';
      g.setLineDash([6, 4]);
      g.beginPath();
      g.moveTo(pad.l, ys(Z_DETECT));
      g.lineTo(w - pad.r, ys(Z_DETECT));
      g.stroke();
      g.setLineDash([]);
      zHist.forEach((hst, li) => {
        const off = 2 * HISTORY - hst.length;
        g.strokeStyle = li === selected ? '#08788a' : 'rgba(76,90,92,.45)';
        g.lineWidth = li === selected ? 2 : 1;
        g.beginPath();
        hst.forEach((z, i) => (i ? g.lineTo(xs(off + i), ys(z)) : g.moveTo(xs(off + i), ys(z))));
        g.stroke();
      });
    },
    [zHist.map((h) => h.length).join(), samples],
  );
  const s = samples[selected];
  const moving = s && s.motion > s.motionThreshold;
  return (
    <figure className="m-0">
      <figcaption className="mb-1 text-[13px]">
        <b>Puntuación de cada enlace</b>{' '}
        <span className="text-ink-dim">z = (d − μ) / σ respecto al ruido de la calibración en vacío; umbral z = {Z_DETECT}</span>
      </figcaption>
      <canvas ref={ref} className="h-[120px] w-full rounded border border-seam bg-raised-2" aria-label="Puntuaciones" />
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {links.map((l, i) => {
          const z = samples[i]?.z ?? 0;
          return (
            <span key={l.id} className="rounded border px-1.5 py-0.5 font-mono text-[11.5px]" style={{ borderColor: zColor(z), color: zColor(z) }}>
              {l.label}: z {z.toFixed(1).replace('.', ',')}
            </span>
          );
        })}
      </div>
      {s && (
        <p className="mt-1 text-[12px] text-ink-dim">
          Movimiento en el enlace elegido: varianza de la turbulencia en 1 s ={' '}
          <span className={`font-mono ${moving ? 'text-fault' : 'text-ink'}`}>{s.motion.toExponential(1)}</span> (umbral {s.motionThreshold.toExponential(1)})
          {moving ? ' → hay movimiento' : ''}.
        </p>
      )}
    </figure>
  );
}

/* ───────────── Experimento ───────────── */

const CONFIGS: [number, boolean][] = [
  [1, false],
  [2, false],
  [2, true],
  [3, false],
  [3, true],
  [4, false],
  [4, true],
];

function Experiment() {
  const [rows, setRows] = useState<ConfigResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    setRows([]);
    let i = 0;
    const next = () => {
      if (i >= CONFIGS.length) return setBusy(false);
      const [n, m] = CONFIGS[i++];
      const r = evaluateConfig(n, m);
      setRows((old) => [...(old ?? []), r]);
      window.setTimeout(next, 0);
    };
    window.setTimeout(next, 30);
  };
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  return (
    <div className="border-t border-seam pt-3">
      <p className="mb-1 text-[13px]">
        <b>¿Más ESP32, más precisión?</b>{' '}
        <span className="text-ink-dim">
          Se comprueba: la persona recorre la sala 40 s y luego la sala queda vacía 20 s, con cada configuración y el mismo ruido.
        </span>
      </p>
      <button className="mb-2 rounded bg-probe px-3 py-1 text-[12.5px] font-semibold text-white disabled:opacity-50" onClick={run} disabled={busy}>
        {busy ? 'Midiendo…' : rows ? 'Repetir la medida' : 'Medir precisión por número de ESP32'}
      </button>
      {rows && rows.length > 0 && (
        <table className="w-full text-[12.5px]">
          <thead>
            <tr className="text-left text-ink-faint">
              <th className="font-normal">ESP32</th>
              <th className="font-normal">Enlaces</th>
              <th className="text-right font-normal">Detecta</th>
              <th className="text-right font-normal">Falsas alarmas</th>
              <th className="text-right font-normal">Error de posición</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {rows.map((r) => (
              <tr key={`${r.nodes}${r.mesh}`}>
                <td className="font-sans">
                  {r.nodes} {r.mesh ? 'en malla' : r.nodes > 1 ? 'en estrella' : ''}
                </td>
                <td>{r.links}</td>
                <td className="text-right">{pct(r.detection)}</td>
                <td className="text-right">{pct(r.falseAlarm)}</td>
                <td className="text-right">{r.error == null ? 'no hay posición' : `${r.error.toFixed(2).replace('.', ',')} m`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-2 text-[12px] leading-snug text-ink-dim">
        Lo que muestra: más ESP32 <b>cubren más sala</b> (un enlace solo «ve» lo que pasa cerca de su elipse), y{' '}
        <b>la posición mejora cuando los enlaces se cruzan</b>, es decir, en malla. En estrella todos comparten el router y la imagen no se afina. Los números
        son de este modelo 2D, más pobre en rebotes que una sala real; en una casa, un solo enlace suele cubrir más.
      </p>
    </div>
  );
}
