/**
 * Pestaña "Hardware real": monitor serie de una placa conectada por USB (Web Serial), control de
 * sus GPIO con el firmware puente y modo espejo (las salidas del firmware de una placa del
 * laboratorio se replican en la placa real).
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BRIDGE_PY, mirrorCommand } from '../hw/bridge';
import { hw, serialSupported } from '../hw/webSerial';
import { useLab } from '../store/labStore';

const BAUDS = [9600, 57600, 115200, 230400, 460800, 921600];

export function HardwareTab() {
  const st = useSyncExternalStore(hw.subscribe, hw.get);
  const doc = useLab((s) => s.doc);
  const [baud, setBaud] = useState(115200);
  const [input, setInput] = useState('');
  const [gpio, setGpio] = useState(2);
  const [mirror, setMirror] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const boards = doc.order.filter((id) => doc.instances[id]?.type === 'esp32-devkit-v1');

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [st.lines]);

  // Espejo: cada cambio de GPIO del firmware de la placa elegida se envía a la placa real.
  useEffect(() => {
    if (!mirror || !st.bridge) return;
    let prev = useLab.getState().fwPins[mirror] ?? {};
    return useLab.subscribe((s) => {
      const cur = s.fwPins[mirror] ?? {};
      if (cur === prev) return;
      for (const [g, p] of Object.entries(cur)) if (prev[Number(g)] !== p) void hw.send(mirrorCommand(Number(g), p), false);
      prev = cur;
    });
  }, [mirror, st.bridge]);

  if (!serialSupported())
    return (
      <div className="px-4 py-3 text-[13px] leading-snug text-ink-dim">
        <p>
          Este navegador no tiene <strong>Web Serial</strong>. Abra el laboratorio en Chrome o Edge de escritorio (con https o
          localhost) para conectar un ESP32 real por USB.
        </p>
        <p className="mt-2 text-ink-faint">Con él podrá: ver su monitor serie, mover y leer sus GPIO con el firmware puente y replicar en él las salidas de una placa del laboratorio.</p>
      </div>
    );

  const reply = st.lastReply;
  return (
    <div className="grid h-full grid-cols-[1.4fr_1fr]">
      <div className="flex min-h-0 flex-col border-r border-seam">
        <div className="flex items-center gap-2 border-b border-seam px-3 py-1.5 text-[12px]">
          {st.connected ? (
            <button className="key key--stop h-7" onClick={() => void hw.disconnect()}>
              Desconectar
            </button>
          ) : (
            <button className="key key--go h-7" onClick={() => void hw.connect(baud)} title="El navegador le pedirá elegir el puerto USB">
              Conectar placa USB…
            </button>
          )}
          <select className="field h-7 px-1 text-[12px]" value={baud} disabled={st.connected} onChange={(e) => setBaud(Number(e.target.value))} aria-label="Velocidad">
            {BAUDS.map((b) => (
              <option key={b} value={b}>
                {b} baudios
              </option>
            ))}
          </select>
          <span className="text-ink-faint">{st.connected ? st.info : 'sin conectar'}</span>
          {st.connected && (
            <span className="ml-auto flex gap-1">
              <button className="key h-6 text-[11.5px]" onClick={() => void hw.write('\x03')} title="Interrumpe el programa (MicroPython)">
                Ctrl-C
              </button>
              <button className="key h-6 text-[11.5px]" onClick={() => void hw.write('\x04')} title="Reinicio blando (MicroPython)">
                Ctrl-D
              </button>
              <button className="key h-6 text-[11.5px]" onClick={() => hw.clear()}>
                Limpiar
              </button>
            </span>
          )}
        </div>
        {st.error && <p className="px-3 py-1 text-[12px] text-fault">{st.error}</p>}
        <div ref={logRef} className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-1 font-mono text-[12px]">
          {st.lines.map((l) => (
            <div key={l.id} className={l.dir === 'out' ? 'text-probe' : l.dir === 'sys' ? 'text-ink-faint' : ''}>
              {l.dir === 'out' ? '› ' : ''}
              {l.text}
            </div>
          ))}
        </div>
        <form
          className="flex gap-1.5 border-t border-seam px-3 py-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void hw.write(input + '\r\n');
            setInput('');
          }}
        >
          <input className="field h-7 flex-1 px-2 font-mono text-[12px]" value={input} onChange={(e) => setInput(e.target.value)} disabled={!st.connected} aria-label="Enviar a la placa" placeholder="Texto para la placa (se envía con CR LF)" />
          <button className="key h-7" disabled={!st.connected}>
            Enviar
          </button>
        </form>
      </div>
      <div className="scroll-thin space-y-3 overflow-y-auto px-3 py-2 text-[12.5px]">
        <section>
          <h3 className="label mb-1">Firmware puente</h3>
          {st.bridge ? (
            <p className="text-cont">
              Puente v{st.bridge.version} en {st.bridge.platform}
            </p>
          ) : (
            <p className="text-ink-dim">
              Grabe en la placa real el firmware puente (MicroPython, como main.py) y pulse Identificar.
            </p>
          )}
          <div className="mt-1 flex gap-1.5">
            <button className="key h-7" disabled={!st.connected} onClick={() => void hw.send({ op: 'hello' })}>
              Identificar
            </button>
            <button
              className="key h-7"
              onClick={() => {
                void navigator.clipboard?.writeText(BRIDGE_PY).then(() => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? 'Copiado' : 'Copiar firmware puente'}
            </button>
          </div>
        </section>
        <section>
          <h3 className="label mb-1">GPIO de la placa real</h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="flex items-center gap-1">
              GPIO
              <input type="number" min={0} max={39} className="field h-7 w-14 px-1 font-mono text-[12px]" value={gpio} onChange={(e) => setGpio(Number(e.target.value))} />
            </label>
            <button className="key h-7" disabled={!st.bridge} onClick={() => void hw.send({ op: 'write', gpio, value: 1 })}>
              Alto
            </button>
            <button className="key h-7" disabled={!st.bridge} onClick={() => void hw.send({ op: 'write', gpio, value: 0 })}>
              Bajo
            </button>
            <button className="key h-7" disabled={!st.bridge} onClick={() => void hw.send({ op: 'read', gpio })}>
              Leer
            </button>
            <button className="key h-7" disabled={!st.bridge} onClick={() => void hw.send({ op: 'adc', gpio })}>
              ADC
            </button>
          </div>
          {reply && (
            <p className="mt-1 font-mono text-[12px]">
              {reply.kind === 'read' && `GPIO${reply.gpio} = ${reply.value ? 'ALTO' : 'BAJO'}`}
              {reply.kind === 'adc' && `GPIO${reply.gpio} = ${reply.mv} mV`}
              {reply.kind === 'error' && <span className="text-fault">{reply.text}</span>}
              {reply.kind === 'ok' && <span className="text-ink-dim">hecho ({reply.op} {reply.args.join(' ')})</span>}
            </p>
          )}
        </section>
        <section>
          <h3 className="label mb-1">Espejo del laboratorio</h3>
          <select className="field h-7 w-full px-1 text-[12px]" value={mirror} disabled={!st.bridge} onChange={(e) => setMirror(e.target.value)} aria-label="Placa del laboratorio a replicar">
            <option value="">Desactivado</option>
            {boards.map((b) => (
              <option key={b} value={b}>
                Replicar las salidas de {doc.instances[b].label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11.5px] leading-snug text-ink-faint">
            Cada salida o PWM que el firmware ponga en la placa del laboratorio se envía a la placa real (los mismos GPIO). Compruebe
            antes que en el montaje real esos pines no estén unidos a algo que no deba recibir 3,3 V.
          </p>
        </section>
      </div>
    </div>
  );
}
