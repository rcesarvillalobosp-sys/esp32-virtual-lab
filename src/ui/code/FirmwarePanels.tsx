import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { FirmwareLanguage } from '../../core/types';
import { defaultFirmware, FIRMWARE_EXAMPLES } from '../../firmware/examples';
import { resolveLinks } from '../../firmware/links';
import { firmwareSupported, runBoard, sendSerial, stopBoard } from '../../firmware/runtime';
import { useLab, useNetlist, type BoardStatus } from '../../store/labStore';

const CodeEditor = lazy(() => import('./CodeEditor'));

const STATUS: Record<BoardStatus, { text: string; cls: string }> = {
  idle: { text: 'Sin ejecutar', cls: 'text-ink-faint' },
  building: { text: 'Compilando…', cls: 'text-amber' },
  running: { text: 'En ejecución', cls: 'text-cont' },
  finished: { text: 'Programa terminado', cls: 'text-ink-dim' },
  error: { text: 'Error', cls: 'text-fault' },
  stopped: { text: 'Detenido (en reset)', cls: 'text-ink-dim' },
};

const ENGINE: Record<FirmwareLanguage, string> = {
  micropython:
    'Intérprete MicroPython oficial (WebAssembly). El programa se ejecuta de verdad; machine y time están simulados a nivel de API y conectados al circuito.',
  arduino:
    'Compilado de verdad con Clang/LLD a WebAssembly en el servidor y ejecutado en un hilo aparte. La API Arduino-ESP32 está simulada a nivel de HAL y conectada al circuito.',
};

/** Placas ESP32 del banco y la seleccionada en los paneles de firmware. */
function useBoards() {
  const doc = useLab((s) => s.doc);
  const codeBoard = useLab((s) => s.codeBoard);
  const setCodeBoard = useLab((s) => s.setCodeBoard);
  const list = doc.order.filter((id) => doc.instances[id]?.type === 'esp32-devkit-v1');
  const current = codeBoard && list.includes(codeBoard) ? codeBoard : list[0] ?? null;
  return { list, current, setCodeBoard, label: (id: string) => doc.instances[id]?.label ?? id };
}

function BoardSelect() {
  const { list, current, setCodeBoard, label } = useBoards();
  const boards = useLab((s) => s.boards);
  return (
    <select className="field h-7 w-auto min-w-28" value={current ?? ''} onChange={(e) => setCodeBoard(e.target.value)} aria-label="Placa">
      {list.map((id) => (
        <option key={id} value={id}>
          {label(id)}
          {boards[id]?.status === 'running' ? '  ▶' : ''}
        </option>
      ))}
    </select>
  );
}

export function CodeTab() {
  const { current, label } = useBoards();
  const firmware = useLab((s) => (current ? s.doc.firmware?.[current] : undefined)) ?? defaultFirmware();
  const board = useLab((s) => (current ? s.boards[current] : undefined));
  const runs = useLab((s) => s.runs);
  const setSource = useLab((s) => s.setFirmwareSource);
  const setLanguage = useLab((s) => s.setFirmwareLanguage);
  const lang = firmware.language;
  const status = board?.status ?? 'idle';
  const busy = status === 'running' || status === 'building';

  if (!current) {
    return <p className="px-4 py-4 text-[13px] text-ink-faint">Coloque un ESP32 en el banco para escribir y ejecutar su firmware.</p>;
  }
  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-1.5 border-b border-seam px-2 py-1.5">
          <BoardSelect />
          <div role="radiogroup" aria-label="Lenguaje" className="flex gap-1">
            {(['micropython', 'arduino'] as const).map((l) => (
              <button key={l} role="radio" aria-checked={lang === l} aria-pressed={lang === l} className="key h-7" onClick={() => setLanguage(current, l)} disabled={busy}>
                {l === 'micropython' ? 'MicroPython' : 'Arduino C++'}
              </button>
            ))}
          </div>
          <select
            className="field h-7 w-auto"
            value=""
            aria-label="Cargar un programa de ejemplo"
            onChange={(e) => {
              const ex = FIRMWARE_EXAMPLES.find((x) => x.id === e.target.value);
              if (ex && confirm(`¿Sustituir el programa de ${label(current)} por "${ex.title}"?`)) setSource(current, ex.language, ex.code);
            }}
          >
            <option value="">Ejemplos…</option>
            {FIRMWARE_EXAMPLES.filter((x) => x.language === lang).map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
          <span className="mx-1 h-5 w-px bg-seam" />
          {status === 'running' ? (
            <button className="key key--stop h-7" onClick={() => stopBoard(current)}>
              ■ Detener
            </button>
          ) : (
            <button className="key key--go h-7" onClick={() => void runBoard(current)} disabled={status === 'building'} title="Ejecutar en la placa (reinicia)">
              ▶ {lang === 'arduino' ? 'Compilar y ejecutar' : 'Ejecutar'}
            </button>
          )}
          <button className="key h-7" onClick={() => void runBoard(current)} disabled={status === 'building'} title="Pulsar EN: reiniciar y volver a ejecutar">
            ↻ Reiniciar
          </button>
          <span className={`ml-1 text-[12.5px] ${STATUS[status].cls}`}>
            {label(current)}: {STATUS[status].text}
          </span>
        </div>
        {board?.message && (status === 'error' || status === 'building') && (
          <div className={`border-b border-seam px-3 py-1 font-mono text-[12px] ${status === 'error' ? 'bg-fault-soft text-[#7d1f18]' : 'bg-amber-soft text-[#5f3c06]'}`}>
            {board.message}
          </div>
        )}
        <div className="min-h-0 flex-1">
          <Suspense fallback={<p className="px-4 py-3 text-[13px] text-ink-faint">Cargando el editor…</p>}>
            <CodeEditor
              value={firmware[lang]}
              language={lang === 'micropython' ? 'python' : 'cpp'}
              diagnostics={board?.diagnostics ?? []}
              errorLine={status === 'error' ? board?.line : undefined}
              onChange={(v) => setSource(current, lang, v)}
            />
          </Suspense>
        </div>
      </div>
      <aside className="scroll-thin hidden w-64 shrink-0 overflow-y-auto border-l border-seam px-3 py-2 min-[1300px]:block">
        <h4 className="label mb-1">Motor</h4>
        <p className="text-[12px] leading-snug text-ink-dim">{ENGINE[lang]}</p>
        {!firmwareSupported() && <p className="mt-1 text-[12px] text-fault">Este navegador no tiene memoria compartida: no se puede ejecutar firmware.</p>}
        <h4 className="label mb-1 mt-3">Ejecuciones</h4>
        {runs.length === 0 ? (
          <p className="text-[12px] text-ink-faint">Todavía no se ha ejecutado nada.</p>
        ) : (
          <ul className="space-y-1">
            {runs.slice(0, 12).map((r) => (
              <li key={r.id} className="text-[12px] leading-snug">
                <span className="font-cond font-semibold">{r.boardLabel}</span>{' '}
                <span className="text-ink-faint">{new Date(r.startedAt).toLocaleTimeString('es')}</span>{' '}
                <span className={r.outcome === 'error' || r.outcome === 'build-error' || r.outcome === 'brownout' ? 'text-fault' : r.outcome ? 'text-ink-dim' : 'text-cont'}>
                  {r.outcome ? { finished: 'terminó', error: 'error', stopped: 'detenido', 'build-error': 'no compiló', brownout: 'brown-out' }[r.outcome] : 'en curso'}
                </span>
                {r.endedAt && <span className="text-ink-faint"> · {((r.endedAt - r.startedAt) / 1000).toFixed(1)} s</span>}
                {r.detail && <span className="block truncate text-ink-faint" title={r.detail}>{r.detail}</span>}
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}

const BAUDS = [9600, 19200, 38400, 57600, 115200, 230400];

export function SerialTab() {
  const { current, label } = useBoards();
  const lines = useLab((s) => (current ? s.consoles[current] : undefined)) ?? [];
  const status = useLab((s) => (current ? s.boards[current]?.status : undefined));
  const baud = useLab((s) => s.monitorBaud);
  const setBaud = useLab((s) => s.setMonitorBaud);
  const clear = useLab((s) => s.clearConsole);
  const [input, setInput] = useState('');
  const [ending, setEnding] = useState<'' | '\n' | '\r\n'>('\n');
  const [stamp, setStamp] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Al abrir el monitor o cambiar de placa, ir al final.
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [current]);
  useEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [lines]);
  if (!current) return <p className="px-4 py-4 text-[13px] text-ink-faint">No hay ninguna placa en el banco.</p>;
  const send = () => {
    if (!input && !ending) return;
    sendSerial(current, input + ending);
    setInput('');
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-seam px-2 py-1.5">
        <BoardSelect />
        <select className="field h-7 w-auto" value={baud} onChange={(e) => setBaud(Number(e.target.value))} aria-label="Velocidad del monitor">
          {BAUDS.map((b) => (
            <option key={b} value={b}>
              {b} baudios
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-[12.5px] text-ink-dim">
          <input type="checkbox" checked={stamp} onChange={(e) => setStamp(e.target.checked)} /> Hora
        </label>
        <button className="key h-7" onClick={() => clear(current)}>
          Limpiar
        </button>
        <span className="ml-auto text-[12px] text-ink-faint">
          UART0 de {label(current)}. Si la velocidad no coincide con la del programa, se verán caracteres erróneos.
        </span>
      </div>
      <div ref={box} className="readout scroll-thin m-2 min-h-0 flex-1 overflow-y-auto rounded-[4px] px-3 py-2 font-mono text-[12.5px] leading-[1.45]">
        {lines.length === 0 && <span className="text-[#55706a]">Sin datos. Ejecute el programa desde la pestaña Código.</span>}
        {lines.map((l, i) => (
          <div
            key={i}
            className={l.kind === 'err' ? 'text-[#ff8a72]' : l.kind === 'sys' ? 'text-[#6ee6f4]' : l.kind === 'in' ? 'text-[#ffc24d]' : 'text-[#c9f5df]'}
            style={{ whiteSpace: 'pre-wrap' }}
          >
            {stamp && <span className="mr-2 text-[#55706a]">{new Date(l.t).toLocaleTimeString('es')}</span>}
            {l.kind === 'in' ? '> ' : ''}
            {l.text.replace(/\n$/, '')}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1.5 px-2 pb-2">
        <input
          className="field font-mono"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder={status === 'running' ? 'Texto para enviar a la placa' : 'La placa no está en ejecución'}
          disabled={status !== 'running'}
          aria-label="Enviar por el puerto serie"
        />
        <select className="field h-7 w-auto" value={ending} onChange={(e) => setEnding(e.target.value as typeof ending)} aria-label="Fin de línea">
          <option value="">Sin fin de línea</option>
          <option value={'\n'}>LF</option>
          <option value={'\r\n'}>CR+LF</option>
        </select>
        <button className="key h-7" onClick={send} disabled={status !== 'running'}>
          Enviar
        </button>
      </div>
    </div>
  );
}

/** Enlaces serie detectados en el cableado y su tráfico. */
export function LinksTab() {
  const doc = useLab((s) => s.doc);
  const boards = useLab((s) => s.boards);
  const stats = useLab((s) => s.links);
  const select = useLab((s) => s.select);
  const nl = useNetlist();
  const label = (id: string) => doc.instances[id]?.label ?? id;
  const links = useMemo(() => {
    const endpoints = Object.entries(boards)
      .filter(([id, b]) => b.status === 'running' && doc.instances[id])
      .flatMap(([id, b]) => Object.entries(b.uarts).filter(([p]) => p !== '0').map(([p, u]) => ({ board: id, port: Number(p), ...u })));
    return resolveLinks(doc, nl, endpoints);
  }, [boards, doc, nl]);
  return (
    <div className="px-1">
      <p className="border-b border-seam/60 px-3 py-2 text-[12px] leading-snug text-ink-faint">
        Enlaces UART deducidos del cableado: hay enlace cuando el TX de una placa comparte nodo con el RX de otra. Cada byte
        viaja como forma de onda 8N1 con el retardo de los baudios; el receptor la muestrea a su velocidad. El ruido del canal
        (BER) se ajusta seleccionando el cable de TX.
      </p>
      {links.length === 0 ? (
        <p className="px-3 py-4 text-[13px] text-ink-faint">
          No hay enlaces activos. Ejecute en dos placas programas que inicialicen UART1 o UART2 y una el TX de cada una con el RX
          de la otra (y sus GND).
        </p>
      ) : (
        <table className="w-full border-collapse text-[13px]">
          <thead className="bg-panel-2">
            <tr className="text-left">
              {['Enlace', 'Baudios TX / RX', 'Estado', 'Bytes enviados', 'Recibidos', 'Bits erróneos', 'Errores de trama', 'BER del canal'].map((h) => (
                <th key={h} className="label px-3 py-1.5 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {links.map((l) => {
              const s = stats[l.key];
              const mismatch = Math.abs(l.from.baud - l.to.baud) / l.from.baud > 0.03;
              const state = !l.commonGround ? ['Sin GND común', 'text-fault'] : mismatch ? ['Baudios distintos', 'text-amber'] : ['Correcto', 'text-cont'];
              return (
                <tr key={l.key} className="border-t border-seam/60">
                  <td className="px-3 py-1.5">
                    <button className="font-cond font-semibold hover:text-probe" onClick={() => select({ kind: 'instance', id: l.from.board })}>
                      {label(l.from.board)}
                    </button>
                    <span className="text-ink-dim"> UART{l.from.port} TX{l.from.tx} → </span>
                    <button className="font-cond font-semibold hover:text-probe" onClick={() => select({ kind: 'instance', id: l.to.board })}>
                      {label(l.to.board)}
                    </button>
                    <span className="text-ink-dim"> UART{l.to.port} RX{l.to.rx}</span>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[12px]">
                    {l.from.baud} / {l.to.baud}
                  </td>
                  <td className={`px-3 py-1.5 ${state[1]}`}>{state[0]}</td>
                  <td className="px-3 py-1.5 font-mono text-[12px]">{s?.bytesSent ?? 0}</td>
                  <td className="px-3 py-1.5 font-mono text-[12px]">{s?.bytesReceived ?? 0}</td>
                  <td className="px-3 py-1.5 font-mono text-[12px]">{s?.bitErrors ?? 0}</td>
                  <td className="px-3 py-1.5 font-mono text-[12px]">{s?.framingErrors ?? 0}</td>
                  <td className="px-3 py-1.5 font-mono text-[12px]">{l.ber ? l.ber.toExponential(1) : '0'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
