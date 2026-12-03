/**
 * Sala vista desde arriba para el proyecto de presencia por Wi-Fi: router, placa, primera zona de
 * Fresnel del enlace y una persona que se puede arrastrar y poner quieta o caminando. La persona
 * altera el canal (CSI) que calcula src/net/csi.ts para las placas conectadas al router.
 */
import { useRef } from 'react';
import { DEFAULT_ENVIRONMENT } from '../core/types';
import { boardPos, channelFreqHz, DEFAULT_PERSON, ROOM, ROUTER_POS, type PersonMode } from '../net/csi';
import { useLab } from '../store/labStore';
import { Block } from './Measurements';
import { useRoomView } from './RoomView';

const MODES: [PersonMode, string, string][] = [
  ['none', 'Nadie', 'Sala vacía'],
  ['still', 'Quieta', 'De pie o sentada; respira (5 mm a 0,25 Hz)'],
  ['walking', 'Cruzando', 'Va y viene a 1 m/s cruzando la línea router–placa'],
  ['roaming', 'Recorre', 'Da vueltas por la sala a 1 m/s'],
];
const W = 300;
const S = W / ROOM.width; // píxeles por metro
const H = ROOM.depth * S;

export function RoomPanel() {
  const doc = useLab((s) => s.doc);
  const set = useLab((s) => s.setEnvironment);
  const svg = useRef<SVGSVGElement>(null);
  const openView = useRoomView((s) => s.setOpen);
  const router = doc.order.map((id) => doc.instances[id]).find((i) => i?.type === 'wifi-router');
  if (!router) return null;
  const board = doc.order.map((id) => doc.instances[id]).find((i) => i?.type === 'esp32-devkit-v1');
  const person = { ...DEFAULT_PERSON, ...(doc.environment ?? DEFAULT_ENVIRONMENT).person };
  const setPerson = (patch: Partial<typeof person>) => set({ person: { ...person, ...patch } });

  // Misma distancia que usa la red: separación en la mesa + distancia simulada del router.
  const distance = board
    ? Math.hypot(board.position.x - router.position.x, board.position.z - router.position.z) / 1000 + Number(router.params.distance ?? 0)
    : 3;
  const rx = boardPos(distance);
  const clipped = distance > rx.x - ROUTER_POS.x + 0.01;
  // Primera zona de Fresnel: elipse con focos en router y placa, semieje menor √(λ·d)/2.
  const lambda = 299_792_458 / channelFreqHz(Number(router.params.channel ?? 6));
  const d = rx.x - ROUTER_POS.x;
  const fresnel = Math.sqrt(lambda * d) / 2;

  const toRoom = (e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * ROOM.width;
    const y = ((e.clientY - r.top) / r.height) * ROOM.depth;
    return { x: Math.min(ROOM.width - 0.2, Math.max(0.2, x)), y: Math.min(ROOM.depth - 0.2, Math.max(0.2, y)) };
  };
  const drag = (e: React.PointerEvent) => {
    if (e.buttons !== 1) return;
    const p = toRoom(e);
    setPerson({ x: Math.round(p.x * 20) / 20, y: Math.round(p.y * 20) / 20 });
  };

  return (
    <Block title="Sala: persona y canal Wi-Fi">
      <div className="mb-2 flex gap-1" role="radiogroup" aria-label="Persona en la sala">
        {MODES.map(([m, label, title]) => (
          <button
            key={m}
            role="radio"
            aria-checked={person.mode === m}
            title={title}
            onClick={() => setPerson({ mode: m })}
            className={`flex-1 rounded border px-2 py-1 text-[12.5px] ${person.mode === m ? 'border-probe bg-probe-soft text-ink' : 'border-seam text-ink-dim hover:text-ink'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none select-none rounded border border-seam-strong bg-raised-2"
        onPointerDown={(e) => {
          (e.target as Element).setPointerCapture?.(e.pointerId);
          drag(e);
        }}
        onPointerMove={drag}
        role="img"
        aria-label="Planta de la sala: arrastre para colocar a la persona"
      >
        {/* Rejilla de 1 m */}
        {Array.from({ length: ROOM.width - 1 }, (_, i) => (
          <line key={`x${i}`} x1={(i + 1) * S} x2={(i + 1) * S} y1={0} y2={H} stroke="var(--color-panel-2)" />
        ))}
        {Array.from({ length: ROOM.depth - 1 }, (_, i) => (
          <line key={`y${i}`} y1={(i + 1) * S} y2={(i + 1) * S} x1={0} x2={W} stroke="var(--color-panel-2)" />
        ))}
        {/* Zona de Fresnel y línea de vista */}
        <ellipse cx={((ROUTER_POS.x + rx.x) / 2) * S} cy={ROUTER_POS.y * S} rx={(d / 2) * S} ry={Math.max(2, fresnel * S)} fill="var(--color-probe-soft)" stroke="var(--color-probe)" strokeDasharray="3 3" strokeWidth={0.8} />
        <line x1={ROUTER_POS.x * S} y1={ROUTER_POS.y * S} x2={rx.x * S} y2={rx.y * S} stroke="var(--color-probe)" strokeWidth={1.2} />
        {/* Router y placa */}
        <rect x={ROUTER_POS.x * S - 9} y={ROUTER_POS.y * S - 6} width={18} height={12} rx={2} fill="var(--color-ink)" />
        <text x={ROUTER_POS.x * S} y={ROUTER_POS.y * S + 20} textAnchor="middle" fontSize={10} fill="var(--color-ink-dim)">router</text>
        <rect x={rx.x * S - 5} y={rx.y * S - 9} width={10} height={18} rx={1.5} fill="var(--color-probe)" />
        <text x={rx.x * S} y={rx.y * S + 22} textAnchor="middle" fontSize={10} fill="var(--color-ink-dim)">
          {board ? board.label : 'ESP32'}
        </text>
        {/* Persona */}
        {person.mode === 'walking' && (
          <line x1={person.x * S} x2={person.x * S} y1={0.5 * S} y2={3.5 * S} stroke="var(--color-amber)" strokeWidth={1.5} strokeDasharray="5 4" />
        )}
        {person.mode === 'roaming' && (
          <ellipse cx={3.2 * S} cy={2 * S} rx={2.1 * S} ry={1.35 * S} fill="none" stroke="var(--color-amber)" strokeWidth={1.5} strokeDasharray="5 4" />
        )}
        {(person.mode === 'still' || person.mode === 'walking') && (
          <g style={{ cursor: 'grab' }}>
            <circle cx={person.x * S} cy={(person.mode === 'walking' ? 2 : person.y) * S} r={0.2 * S} fill="var(--color-amber-soft)" stroke="var(--color-amber)" strokeWidth={1.5} />
            <circle cx={person.x * S} cy={(person.mode === 'walking' ? 2 : person.y) * S} r={0.08 * S} fill="var(--color-amber)" />
          </g>
        )}
        <text x={W - 4} y={H - 5} textAnchor="end" fontSize={9.5} fill="var(--color-ink-faint)">
          {ROOM.width} × {ROOM.depth} m
        </text>
      </svg>
      <button className="mt-2 w-full rounded bg-probe px-2 py-1.5 text-[12.5px] font-semibold text-white hover:brightness-110" onClick={() => openView(true)}>
        Ver la sala: lo físico y lo matemático
      </button>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Arrastre para colocar a la persona{person.mode === 'walking' ? ' (camina a lo largo de la línea discontinua)' : ''}. Cuanto más cerca de la zona de Fresnel
        (sombreada), más cambia el canal. Enlace de {distance.toFixed(1).replace('.', ',')} m{clipped ? ' (en la planta se dibuja recortado a la sala)' : ''}.
        El CSI sale de un modelo de trazado de rayos 2D (camino directo, paredes, muebles y la persona), no de medidas reales.
      </p>
    </Block>
  );
}
