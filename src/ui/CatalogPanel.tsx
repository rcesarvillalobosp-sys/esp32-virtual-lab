import { useMemo, useState } from 'react';
import { listDefinitions } from '../core/registry';
import type { CategoryId, ComponentDefinition } from '../core/types';
import { CATEGORY_LABELS, CATEGORY_ORDER, PLANNED_PARTS, type PlannedPart } from '../parts/roadmap';
import { useLab } from '../store/labStore';
import { PartSymbol } from './glyphs';

const SUBTITLE: Record<string, string> = {
  'esp32-devkit-v1': '30 pines · lógica 3,3 V',
  'breadboard-830': '63 columnas · 4 rieles',
  resistor: '1/4 W · código de colores',
  'led-5mm': '20 mA · 6 colores',
  potentiometer: '10 kΩ · gírelo arrastrando',
  'bench-psu': '0–30 V · 0–3 A · CV/CC',
  multimeter: 'V · A · Ω · continuidad',
  ldr: 'CdS · 10–20 kΩ a 10 lx',
  'temp-analog': '10 mV/°C · salida analógica',
  'dht-module': 'T y HR · un hilo',
  'bh1750-module': 'lux · I2C 0x23/0x5C',
  'hc-sr04': '2–400 cm · 5 V',
  'oled-ssd1306': '128×64 · I2C 0x3C',
  'relay-module': 'bobina 5 V · NO/COM/NC',
  'servo-sg90': '0–180° · PWM 50 Hz',
  'buzzer-active': '2,3 kHz · 3–5 V',
  'capacitor-ceramic': '10 pF – 1 µF · sin polaridad',
  'capacitor-electrolytic': '1–1000 µF · polarizado',
  inductor: '10 µH – 100 mH',
  'func-gen': 'seno · cuadrada · triangular',
  oscilloscope: '2 canales · transitorio real',
  'logic-analyzer': '8 canales · decodifica UART',
  'diode-1n4007': '1 A · 1000 V · rueda libre',
  'npn-2n2222': '600 mA · 40 V · Ebers-Moll',
  'pnp-2n2907': 'complementario · lado alto',
  'mosfet-irlz44n': 'nivel lógico · 22 mΩ',
  'dc-motor': '3–6 V · electromecánico',
  'stepper-28byj48': 'ULN2003 · 4076 medios pasos',
  'l298n-module': '2 × puente en H · 2 A',
  'optocoupler-pc817': 'aislamiento 5 kV · CTR 100 %',
  'linear-regulator': '7805 / LD1117 · 5 o 3,3 V',
  'wifi-router': '2,4 GHz · broker MQTT local',
};

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

function InstalledItem({ def }: { def: ComponentDefinition }) {
  const placing = useLab((s) => s.placement?.type === def.id);
  const startPlacement = useLab((s) => s.startPlacement);
  const cancelPlacement = useLab((s) => s.cancelPlacement);
  return (
    <button
      onClick={() => (placing ? cancelPlacement() : startPlacement(def.id))}
      aria-pressed={placing}
      title={placing ? 'Clic en la mesa para colocar. Esc cancela.' : `Tomar ${def.shortName} y colocarlo en la mesa`}
      className={`group relative flex w-full items-center gap-3 rounded-[4px] py-1.5 pl-2.5 pr-2 text-left transition-colors ${
        placing ? 'bg-probe-soft text-probe' : 'text-ink hover:bg-raised'
      }`}
    >
      <span
        className={`absolute inset-y-1.5 left-0 w-[2px] rounded-full ${placing ? 'bg-probe' : 'bg-transparent group-hover:bg-seam'}`}
      />
      <span className={`shrink-0 ${placing ? 'text-probe' : 'text-ink-dim group-hover:text-ink'}`}>
        <PartSymbol type={def.id} category={def.category} />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-cond text-[14px] font-semibold leading-tight">{def.shortName}</span>
        <span className="block truncate text-[12px] text-ink-faint">{SUBTITLE[def.id] ?? def.description}</span>
      </span>
    </button>
  );
}

function PlannedList({ parts }: { parts: PlannedPart[] }) {
  return (
    <ul className="mt-0.5 space-y-px pl-2.5">
      {parts.map((p) => (
        <li
          key={p.name}
          className="flex items-baseline justify-between gap-2 py-[3px] pr-2 text-[12.5px] text-ink-faint"
          title={`Pendiente: llega en la fase ${p.phase}. Todavía no se puede colocar.`}
        >
          <span className="truncate">{p.name}</span>
          <span className="shrink-0 font-mono text-[10.5px] text-ink-faint">F{p.phase}</span>
        </li>
      ))}
    </ul>
  );
}

export function CatalogPanel() {
  const [query, setQuery] = useState('');
  const installed = useMemo(() => listDefinitions(), []);
  const q = norm(query.trim());

  const groups = useMemo(() => {
    return CATEGORY_ORDER.map((cat: CategoryId) => {
      const ready = installed.filter(
        (d) => d.category === cat && (!q || norm(`${d.name} ${d.shortName} ${d.description}`).includes(q)),
      );
      const planned = PLANNED_PARTS.filter((p) => p.category === cat && (!q || norm(p.name).includes(q)));
      return { cat, ready, planned };
    }).filter((g) => g.ready.length || g.planned.length);
  }, [installed, q]);

  const readyCount = installed.length;

  return (
    <aside className="enamel flex h-full min-h-0 flex-col" aria-label="Catálogo de componentes">
      <div className="px-3 pb-2 pt-3">
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="font-cond text-[15px] font-semibold text-ink">Componentes</h2>
          <span className="text-[12px] text-ink-faint">
            {readyCount} listos, {PLANNED_PARTS.length} pendientes
          </span>
        </div>
        <input
          className="field"
          placeholder="Buscar: led, dht22, relé…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Buscar componentes"
        />
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-1.5 pb-4">
        {groups.length === 0 && (
          <p className="px-2 py-6 text-[13px] text-ink-faint">
            Ningún componente coincide con "{query}". Pruebe con el nombre del módulo o su función.
          </p>
        )}
        {groups.map(({ cat, ready, planned }) => (
          <section key={cat} className="mt-2.5">
            <h3 className="mb-1 px-1.5">
              <span className="drawer-label">
                {CATEGORY_LABELS[cat]}
                <span className="font-mono text-[10.5px] font-normal text-ink-faint">
                  {ready.length}/{ready.length + planned.length}
                </span>
              </span>
            </h3>
            <div className="space-y-0.5">
              {ready.map((d) => (
                <InstalledItem key={d.id} def={d} />
              ))}
            </div>
            {planned.length > 0 &&
              (ready.length === 0 && !q ? (
                <details className="group/d">
                  <summary className="cursor-pointer list-none px-2.5 py-1 text-[12.5px] text-ink-faint hover:text-ink-dim">
                    <span className="mr-1 inline-block transition-transform group-open/d:rotate-90">›</span>
                    {planned.length} pendientes
                  </summary>
                  <PlannedList parts={planned} />
                </details>
              ) : (
                <PlannedList parts={planned} />
              ))}
          </section>
        ))}
      </div>
      <p className="border-t border-seam px-3 py-2 text-[11.5px] leading-snug text-ink-faint">
        Los pendientes muestran la fase del plan en la que se implementan (F2–F7).
      </p>
    </aside>
  );
}
