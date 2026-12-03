/**
 * Interfaz de la red del laboratorio: pestaña "Red MQTT" (estaciones, clientes, retenidos,
 * registro de mensajes y publicación manual) y panel del router en el inspector.
 */
import { useMemo, useState } from 'react';
import type { Instance } from '../core/types';
import { boardRssi, panelPublish } from '../net/hub';
import { topicMatches } from '../net/broker';
import { frameErrorRate, linkQuality, WIFI } from '../net/wifi';
import { useLab } from '../store/labStore';
import { Block, NumberKnob } from './Measurements';

const KIND_TONE: Record<string, string> = {
  wifi: 'text-probe',
  connect: 'text-cont',
  disconnect: 'text-amber',
  subscribe: 'text-ink-dim',
  publish: 'text-ink',
  deliver: 'text-ink-dim',
  error: 'text-fault',
};
const KIND_LABEL: Record<string, string> = { wifi: 'Wi-Fi', connect: 'CONNECT', disconnect: 'DISCONNECT', subscribe: 'SUBSCRIBE', publish: 'PUBLISH', deliver: 'entrega', error: 'error' };

const time = (t: number) => new Date(t).toLocaleTimeString('es', { hour12: false }) + `,${String(t % 1000).padStart(3, '0')}`;

/** Barras de señal según el RSSI. */
export function SignalBars({ rssi }: { rssi?: number }) {
  const q = rssi === undefined ? 0 : linkQuality(rssi);
  const bars = q > 75 ? 4 : q > 50 ? 3 : q > 25 ? 2 : q > 5 ? 1 : 0;
  return (
    <span className="inline-flex items-end gap-[2px]" aria-label={rssi === undefined ? 'sin señal' : `${rssi} dBm`}>
      {[1, 2, 3, 4].map((k) => (
        <span key={k} className={`w-[3px] rounded-[1px] ${k <= bars ? 'bg-cont' : 'bg-seam'}`} style={{ height: 3 + k * 2.5 }} />
      ))}
    </span>
  );
}

export function NetTab() {
  const net = useLab((s) => s.net);
  const doc = useLab((s) => s.doc);
  const [filter, setFilter] = useState('#');
  const [topic, setTopic] = useState('lab/panel');
  const [payload, setPayload] = useState('hola');
  const [retain, setRetain] = useState(false);
  const [msg, setMsg] = useState('');
  const hasRouter = doc.order.some((id) => doc.instances[id]?.type === 'wifi-router');
  const log = useMemo(
    () =>
      net.log
        .filter((e) => !e.topic || !filter.trim() || filter.trim() === '#' || topicMatches(filter.trim(), e.topic))
        .slice(-200)
        .reverse(),
    [net.log, filter],
  );
  const stations = Object.values(net.stations);
  if (!hasRouter)
    return <p className="px-4 py-3 text-[13px] text-ink-dim">No hay red: coloque un <strong>Router Wi-Fi</strong> (Comunicaciones) en el banco. Las placas se conectan a él por radio y su broker MQTT está en 192.168.4.1:1883.</p>;
  return (
    <div className="grid h-full grid-cols-[minmax(240px,1fr)_2fr] gap-0">
      <div className="scroll-thin space-y-3 overflow-y-auto border-r border-seam px-3 py-2 text-[12.5px]">
        <section>
          <h3 className="label mb-1">Estaciones</h3>
          {stations.length === 0 && <p className="text-ink-faint">Ninguna placa en ejecución.</p>}
          {stations.map((s) => (
            <div key={s.board} className="flex items-center justify-between gap-2 py-0.5">
              <span className="font-cond font-semibold">{doc.instances[s.board]?.label ?? s.board}</span>
              <span className="flex items-center gap-2 font-mono text-[11.5px]">
                {s.connected ? (
                  <>
                    {s.ip} <SignalBars rssi={s.rssi} /> {s.rssi} dBm
                  </>
                ) : (
                  <span className={s.status === 'idle' ? 'text-ink-faint' : 'text-amber'}>
                    {{ idle: 'sin Wi-Fi', connecting: 'conectando…', connected: '', 'wrong-password': 'contraseña incorrecta', 'no-ap': 'red no encontrada', lost: 'red perdida' }[s.status]}
                  </span>
                )}
              </span>
            </div>
          ))}
        </section>
        <section>
          <h3 className="label mb-1">Clientes MQTT</h3>
          {net.clients.length === 0 && <p className="text-ink-faint">Ningún cliente conectado al broker.</p>}
          {net.clients.map((c) => (
            <div key={c.clientId} className="py-0.5">
              <div className="flex justify-between">
                <span className={`font-mono ${c.connected ? '' : 'text-ink-faint'}`}>{c.clientId}</span>
                <span className="font-mono text-[11px] text-ink-faint">
                  ↑{c.rx} ↓{c.tx}
                </span>
              </div>
              {c.subs.length > 0 && <div className="truncate font-mono text-[11px] text-ink-dim">suscrito: {c.subs.join(', ')}</div>}
              {c.will && <div className="font-mono text-[11px] text-ink-faint">LWT: {c.will}</div>}
            </div>
          ))}
        </section>
        <section>
          <h3 className="label mb-1">Retenidos</h3>
          {net.retained.length === 0 && <p className="text-ink-faint">Ninguno.</p>}
          {net.retained.map((r) => (
            <div key={r.topic} className="flex justify-between gap-2 font-mono text-[11.5px]">
              <span className="truncate">{r.topic}</span>
              <span className="truncate text-ink-dim">{r.payload}</span>
            </div>
          ))}
        </section>
        <section>
          <h3 className="label mb-1">Publicar desde el panel</h3>
          <input className="field mb-1 h-7 w-full px-2 font-mono text-[12px]" value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Tema" />
          <input className="field mb-1 h-7 w-full px-2 font-mono text-[12px]" value={payload} onChange={(e) => setPayload(e.target.value)} aria-label="Mensaje" />
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-ink-dim">
              <input type="checkbox" checked={retain} onChange={(e) => setRetain(e.target.checked)} /> retenido
            </label>
            <button className="key h-7" onClick={() => setMsg(panelPublish(topic.trim(), payload, retain))} disabled={!topic.trim()}>
              Publicar
            </button>
          </div>
          {msg && <p className="mt-1 text-fault">{msg}</p>}
        </section>
      </div>
      <div className="flex min-h-0 flex-col">
        <div className="flex items-center gap-2 border-b border-seam px-3 py-1.5 text-[12px]">
          <span className="text-ink-dim">Filtro de tema</span>
          <input className="field h-6 w-48 px-1.5 font-mono text-[12px]" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtro de tema MQTT" />
          <span className="text-ink-faint">admite + y #</span>
          <button className="key ml-auto h-6 text-[12px]" onClick={() => useLab.getState().setNet({ log: [] })}>
            Limpiar
          </button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto font-mono text-[11.5px]">
          <table className="w-full">
            <tbody>
              {log.map((e) => (
                <tr key={e.id} className="border-b border-seam/50 align-baseline">
                  <td className="whitespace-nowrap px-2 py-0.5 text-ink-faint">{time(e.at)}</td>
                  <td className={`whitespace-nowrap px-1 ${KIND_TONE[e.kind]}`}>{KIND_LABEL[e.kind]}</td>
                  <td className="px-1">
                    {e.topic ? (
                      <>
                        <span className="text-probe">{e.topic}</span> {e.payload !== undefined && <span>{e.payload.length > 120 ? `${e.payload.slice(0, 120)}…` : e.payload}</span>}
                        {e.retain && <span className="text-ink-faint"> [retenido]</span>}
                        {e.qos ? <span className="text-ink-faint"> QoS1</span> : null}
                        <span className="text-ink-faint"> {e.kind === 'deliver' ? `→ ${e.clientId}` : e.clientId ? `de ${e.clientId}` : ''}</span>
                      </>
                    ) : (
                      e.text
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 text-right text-ink-faint">{e.delayMs !== undefined ? `${e.delayMs.toFixed(1).replace('.', ',')} ms` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {log.length === 0 && <p className="px-3 py-2 text-ink-faint">Sin tráfico todavía. Ejecute el firmware de una placa que use network/umqtt o WiFi/PubSubClient.</p>}
        </div>
      </div>
    </div>
  );
}

export function RouterPanel({ inst }: { inst: Instance }) {
  const update = useLab((s) => s.updateParams);
  const doc = useLab((s) => s.doc);
  const net = useLab((s) => s.net);
  const p = inst.params;
  const on = p.power !== 'off';
  const boards = doc.order.filter((id) => doc.instances[id]?.type === 'esp32-devkit-v1');
  const info = {
    id: inst.id,
    ssid: String(p.ssid ?? 'LabESP32'),
    password: String(p.password ?? ''),
    channel: Number(p.channel ?? 6),
    txPower: Number(p.txPower ?? 20),
    distance: Number(p.distance ?? 0),
    walls: Number(p.walls ?? 0),
    x: inst.position.x,
    z: inst.position.z,
    user: '',
    mqttPassword: '',
  };
  return (
    <Block
      title="Punto de acceso"
      aside={
        <button className={`key h-6 text-[12px] ${on ? 'key--stop' : 'key--go'}`} onClick={() => update(inst.id, { power: on ? 'off' : 'on' })}>
          {on ? 'Apagar' : 'Encender'}
        </button>
      }
    >
      <div className="space-y-0.5 text-[12.5px]">
        <div className="flex justify-between">
          <span className="text-ink-dim">Red</span>
          <span className="font-mono text-[12px]">
            {info.ssid} · canal {info.channel} · {info.password ? 'WPA2' : 'abierta'}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-ink-dim">Broker MQTT</span>
          <span className="font-mono text-[12px]">192.168.4.1:1883</span>
        </div>
      </div>
      <div className="mt-3 space-y-3">
        <NumberKnob label="Potencia de emisión" unit="dBm" value={info.txPower} min={0} max={20} step={1} onCommit={(n) => update(inst.id, { txPower: n })} />
        <NumberKnob label="Distancia simulada adicional" unit="m" value={info.distance} min={0} max={80} step={0.5} onCommit={(n) => update(inst.id, { distance: n })} />
        <NumberKnob label="Paredes intermedias" unit="" value={info.walls} min={0} max={6} step={1} onCommit={(n) => update(inst.id, { walls: n })} />
      </div>
      <table className="mt-3 w-full text-[12px]">
        <thead>
          <tr className="text-left text-ink-faint">
            <th className="font-normal">Placa</th>
            <th className="font-normal">RSSI</th>
            <th className="font-normal">PER</th>
            <th className="font-normal">Estado</th>
          </tr>
        </thead>
        <tbody>
          {boards.map((b) => {
            const rssi = boardRssi(b, info, doc);
            const st = net.stations[b];
            return (
              <tr key={b} className="align-baseline">
                <td className="font-cond font-semibold">{doc.instances[b].label}</td>
                <td className="font-mono">
                  <SignalBars rssi={on ? rssi : undefined} /> {on ? `${rssi.toFixed(0)} dBm` : '—'}
                </td>
                <td className="font-mono">{on ? `${(frameErrorRate(rssi) * 100).toFixed(rssi < -80 ? 1 : 3).replace('.', ',')} %` : '—'}</td>
                <td className={st?.connected && st.router === inst.id ? 'text-cont' : 'text-ink-faint'}>
                  {st?.connected && st.router === inst.id ? 'asociada' : !on ? 'apagado' : rssi < WIFI.sensitivityDbm ? 'fuera de alcance' : 'sin asociar'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        RSSI = {info.txPower} dBm + 4 dBi − pérdida de trayecto (espacio libre hasta 1 m, log-distancia n = 3 después) − {WIFI.wallLossDb} dB por pared. Por debajo de {WIFI.sensitivityDbm} dBm la placa no se asocia;
        cerca de ese límite los reintentos MAC y TCP retrasan los mensajes. Red cerrada: sin salida a Internet.
      </p>
    </Block>
  );
}
