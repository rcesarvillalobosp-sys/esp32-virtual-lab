import { useEffect, useState } from 'react';
import { WIRE_COLORS } from '../core/types';
import { VIEW_LABELS, focusSelection, setView, type ViewName } from '../scene/camera';
import { WIRE_HEX, WIRE_NAME_ES } from '../scene/Wires';
import { useLab } from '../store/labStore';
import { exportNetlist, openProjectFile, saveProjectFile } from './fileio';
import { Icon } from './glyphs';
import { stopAll } from '../firmware/runtime';

function ProjectName() {
  const name = useLab((s) => s.doc.name);
  const rename = useLab((s) => s.rename);
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  return (
    <input
      aria-label="Nombre del proyecto"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => (draft.trim() ? rename(draft) : setDraft(name))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(name);
          (e.target as HTMLInputElement).blur();
        }
      }}
      className="w-44 truncate rounded-[3px] min-[1380px]:w-56 border border-transparent bg-transparent px-1.5 py-0.5 font-cond text-[15px] font-semibold text-ink hover:border-seam focus:border-probe focus:outline-none"
    />
  );
}

function SaveState() {
  const at = useLab((s) => s.lastSavedAt);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15000);
    return () => clearInterval(t);
  }, []);
  const cls = 'hidden whitespace-nowrap text-[12px] text-ink-faint min-[1380px]:inline';
  if (!at) return <span className={cls}>Sin guardar</span>;
  const secs = Math.round((Date.now() - at) / 1000);
  const when = secs < 20 ? 'ahora' : secs < 3600 ? `hace ${Math.round(secs / 60) || 1} min` : 'hace más de 1 h';
  return (
    <span className={cls} title="Se guarda automáticamente en este navegador">
      Guardado {when}
    </span>
  );
}

/** Texto de botón que se oculta en pantallas estrechas (queda el icono y el título). */
function Wide({ children, at = 1560 }: { children: string; at?: 1380 | 1560 | 1800 }) {
  const cls = at === 1380 ? 'min-[1380px]:inline' : at === 1560 ? 'min-[1560px]:inline' : 'min-[1800px]:inline';
  return <span className={`hidden ${cls}`}>{children}</span>;
}

/** Miniatura de la orientación de cámara: caja vista en perspectiva, desde arriba o de frente. */
function ViewGlyph({ view }: { view: ViewName }) {
  const common = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, 'aria-hidden': true } as const;
  if (view === 'top')
    return (
      <svg {...common}>
        <rect x="3" y="3" width="10" height="10" rx="1" />
        <path d="M6 6h.01M10 6h.01M6 10h.01M10 10h.01" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  if (view === 'front')
    return (
      <svg {...common}>
        <rect x="2.5" y="6" width="11" height="5" rx="1" />
        <path d="M2.5 13.5h11" />
      </svg>
    );
  return (
    <svg {...common}>
      <path d="M2.5 9.5L8 6.5l5.5 3L8 12.5z" />
      <path d="M2.5 9.5v2L8 14.5l5.5-3v-2" />
    </svg>
  );
}

function Divider() {
  return <span className="mx-1.5 h-5 w-px bg-seam" aria-hidden />;
}

export function Toolbar() {
  const tool = useLab((s) => s.tool);
  const setTool = useLab((s) => s.setTool);
  const wireColor = useLab((s) => s.wireColor);
  const setWireColor = useLab((s) => s.setWireColor);
  const canUndo = useLab((s) => s.past.length > 0);
  const canRedo = useLab((s) => s.future.length > 0);
  const undo = useLab((s) => s.undo);
  const redo = useLab((s) => s.redo);
  const hasInstance = useLab((s) => s.selection?.kind === 'instance' || !!s.placement);
  const canDelete = useLab((s) => s.selection?.kind === 'instance' || s.selection?.kind === 'wire');
  const rotate = useLab((s) => s.rotateSelection);
  const del = useLab((s) => s.deleteSelection);
  const newProject = useLab((s) => s.newProject);
  const loadExample = useLab((s) => s.loadExample);
  const selectedWire = useLab((s) => (s.selection?.kind === 'wire' ? s.doc.wires[s.selection.id] : undefined));
  const showColors = tool === 'wire' || !!selectedWire;
  const activeColor = selectedWire?.color ?? wireColor;

  return (
    <header className="enamel flex h-11 shrink-0 items-center gap-1 whitespace-nowrap border-b border-seam px-2.5 [&>*]:shrink-0">
      <div className="flex items-center gap-2 pr-1" title="ESP32 Virtual Lab">
        <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
          <rect x="9" y="6" width="14" height="20" rx="1.5" fill="none" stroke="#08788a" strokeWidth="2" />
          <path d="M5 10h4M5 16h4M5 22h4M23 10h4M23 16h4M23 22h4" stroke="#127d43" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <span className="hidden font-cond text-[13px] font-semibold tracking-wide text-ink-dim min-[1800px]:inline">
          ESP32 Virtual Lab
        </span>
      </div>
      <Divider />
      <ProjectName />
      <SaveState />

      <div className="mx-auto flex items-center gap-1">
        <div role="group" aria-label="Herramienta" className="flex gap-1">
          <button className="key" aria-pressed={tool === 'select'} onClick={() => setTool('select')} title="Seleccionar y mover (V)">
            <Icon.Select /> Seleccionar
          </button>
          <button className="key" aria-pressed={tool === 'wire'} onClick={() => setTool('wire')} title="Tender cables entre terminales (W)">
            <Icon.Wire /> Cable
          </button>
        </div>
        {showColors && (
          <div role="radiogroup" aria-label="Color del cable" className="ml-1.5 flex items-center gap-[5px]">
            {WIRE_COLORS.map((c) => (
              <button
                key={c}
                role="radio"
                aria-checked={activeColor === c}
                title={`Cable ${WIRE_NAME_ES[c]}`}
                onClick={() => setWireColor(c)}
                className="h-[18px] w-[18px] rounded-full transition-transform hover:scale-110"
                style={{
                  background: WIRE_HEX[c],
                  boxShadow:
                    activeColor === c
                      ? '0 0 0 2px #e7eae5, 0 0 0 3.5px #08788a'
                      : 'inset 0 0 0 1px rgba(0,0,0,0.18)',
                }}
              />
            ))}
          </div>
        )}
        <Divider />
        <button className="key key--icon" onClick={undo} disabled={!canUndo} title="Deshacer (Ctrl+Z)" aria-label="Deshacer">
          <Icon.Undo />
        </button>
        <button className="key key--icon" onClick={redo} disabled={!canRedo} title="Rehacer (Ctrl+Y)" aria-label="Rehacer">
          <Icon.Redo />
        </button>
        <button className="key key--icon" onClick={rotate} disabled={!hasInstance} title="Girar 90° (R)" aria-label="Girar 90°">
          <Icon.Rotate />
        </button>
        <button className="key key--icon" onClick={del} disabled={!canDelete} title="Eliminar (Supr)" aria-label="Eliminar">
          <Icon.Trash />
        </button>
        <Divider />
        <div role="group" aria-label="Vista" className="flex gap-1">
          {(Object.keys(VIEW_LABELS) as ViewName[]).map((v, i) => (
            <button key={v} className="key" onClick={() => setView(v)} title={`Vista ${VIEW_LABELS[v].toLowerCase()} (${i + 1})`}>
              <ViewGlyph view={v} />
              <Wide at={1380}>{VIEW_LABELS[v]}</Wide>
            </button>
          ))}
          <button className="key key--icon" onClick={focusSelection} title="Encuadrar la selección (F)" aria-label="Encuadrar">
            <Icon.Focus />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <button
          className="key"
          onClick={() => {
            if (confirm('¿Empezar un proyecto vacío? Puede recuperar el actual con Deshacer.')) newProject();
          }}
          title="Proyecto vacío"
          aria-label="Nuevo proyecto"
        >
          <Icon.New /> <Wide>Nuevo</Wide>
        </button>
        <label className="key relative cursor-pointer" title="Cargar un proyecto de ejemplo">
          <Icon.Example /> <Wide>Ejemplos</Wide>
          <select
            aria-label="Cargar un proyecto de ejemplo"
            className="absolute inset-0 cursor-pointer opacity-0"
            value=""
            onChange={(e) => {
              const v = e.target.value as 'led' | 'telemetry';
              if ((v as string) === 'proteo') {
                e.target.value = '';
                void import('../robot/viewStore').then(({ useProteoView }) => useProteoView.getState().setOpen(true));
                return;
              }
              if ((v as string) === 'arana') {
                e.target.value = '';
                void import('../robot/viewStore').then(({ useSpiderView }) => useSpiderView.getState().setOpen(true));
                return;
              }
              if (v) {
                stopAll();
                loadExample(v);
              }
            }}
          >
            <option value="">Ejemplos…</option>
            <option value="led">LED en GPIO2 medido con el multímetro</option>
            <option value="telemetry">Telecomunicaciones: telemetría UART con CRC y ARQ (2 × ESP32)</option>
              <option value="weather">Sensores: estación meteorológica con ventilación y alarma</option>
              <option value="signals">Señales: DAC por PWM, filtro RC, osciloscopio y analizador lógico</option>
              <option value="motor">Potencia: motor DC por PWM con MOSFET y diodo de rueda libre</option>
              <option value="stepper">Potencia: motor paso a paso 28BYJ-48 con ULN2003</option>
              <option value="iot">IoT: termostato en red con dos ESP32 y MQTT</option>
              <option value="presencia">IoT: presencia por Wi-Fi (CSI) con un ESP32</option>
              <option value="proteo">Robótica: Proteo, robot transformable de ruedas y patas (en desarrollo)</option>
              <option value="arana">Robótica: robot araña (hexápodo) con ESP32 sobre obstáculos</option>
          </select>
        </label>
        <button className="key" onClick={openProjectFile} title="Abrir un proyecto .json" aria-label="Abrir proyecto">
          <Icon.Open /> <Wide>Abrir</Wide>
        </button>
        <button className="key" onClick={saveProjectFile} title="Descargar el proyecto (Ctrl+S)" aria-label="Guardar proyecto">
          <Icon.Save /> <Wide>Guardar</Wide>
        </button>
        <button className="key" onClick={exportNetlist} title="Exportar la lista de conexiones (.txt)" aria-label="Exportar netlist">
          <Icon.Netlist /> <Wide>Netlist</Wide>
        </button>
      </div>
    </header>
  );
}
