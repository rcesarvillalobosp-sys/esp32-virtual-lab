/**
 * Red del laboratorio en el hilo principal: radio Wi-Fi, DHCP y un broker MQTT por router.
 *
 * - Asociación: SSID del router encendido con mejor RSSI; contraseña WPA2; por debajo de la
 *   sensibilidad no hay red. La asociación + DHCP tarda ≈ 1,2–2 s, como en el ESP32.
 * - RSSI de cada placa según la distancia real en la mesa (mm → m) más la distancia y las paredes
 *   simuladas del router (src/net/wifi.ts). Se recalcula al mover piezas: si cae por debajo de la
 *   sensibilidad o el router se apaga, la placa pierde la red y el broker publica sus LWT.
 * - Cada paquete sufre el retardo de su enlace (reintentos MAC y TCP según la PER); los mensajes
 *   hacia una misma conexión llegan en orden, como en TCP.
 */
import type { CircuitDoc } from '../core/types';
import type { NetPacket, NetRequest, SharedViews } from '../firmware/shared';
import { netPush } from '../firmware/shared';
import { BROKER_HOSTS, ROUTER_IP } from '../parts/wifi-router/definition';
import { useLab } from '../store/labStore';
import { MqttBroker, type Delivery } from './broker';
import type { NetLogEntry, Station } from './state';
import { deliveryDelayMs, rssiAt, seeded, WIFI } from './wifi';

interface BoardLink {
  views: SharedViews;
  station: Station;
  /** Conexiones MQTT: handle → (router, clientId). */
  conns: Map<number, { router: string; clientId: string; lastAt: number }>;
}

const boards = new Map<string, BoardLink>();
const brokers = new Map<string, MqttBroker>();
const rng = seeded(0x5eed);
let logSeq = 0;
let pendingLog: NetLogEntry[] = [];
let logTimer = 0;

const doc = () => useLab.getState().doc;
const label = (id: string) => doc().instances[id]?.label ?? id;
const enc = new TextEncoder();
const dec = new TextDecoder();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const printable = (b: Uint8Array) => {
  const t = dec.decode(b);
  return /^[\x20-\x7e -￿\n\r\t]*$/.test(t) ? t : `0x${hex(b)}`;
};

function log(e: Omit<NetLogEntry, 'id' | 'at'>) {
  pendingLog.push({ ...e, id: ++logSeq, at: Date.now() });
  if (!logTimer)
    logTimer = window.setTimeout(() => {
      logTimer = 0;
      const st = useLab.getState();
      const all = [...st.net.log, ...pendingLog].slice(-400);
      pendingLog = [];
      st.setNet({ log: all });
      publishState();
    }, 60);
}

function publishState() {
  const st = useLab.getState();
  const all: { clientId: string; connected: boolean; subs: string[]; rx: number; tx: number; will?: string; board?: string }[] = [];
  for (const [rid, b] of brokers)
    for (const c of b.clients()) {
      const owner = [...boards.entries()].find(([, l]) => [...l.conns.values()].some((x) => x.router === rid && x.clientId === c.clientId));
      all.push({ ...c, board: owner ? label(owner[0]) : undefined });
    }
  const retained = [...brokers.values()].flatMap((b) => b.retainedTopics().map((r) => ({ topic: r.topic, payload: printable(r.payload) })));
  const stations = Object.fromEntries([...boards].map(([id, l]) => [id, { ...l.station }]));
  st.setNet({ clients: all, retained, stations });
}

function pulse(router: string) {
  const st = useLab.getState();
  st.setNet({ activity: { ...st.net.activity, [router]: 1 } });
  window.setTimeout(() => {
    const s = useLab.getState();
    s.setNet({ activity: { ...s.net.activity, [router]: 0 } });
  }, 120);
}

/* ───────────── Radio ───────────── */

interface RouterInfo {
  id: string;
  ssid: string;
  password: string;
  channel: number;
  txPower: number;
  distance: number;
  walls: number;
  x: number;
  z: number;
  user: string;
  mqttPassword: string;
}

function routers(d: CircuitDoc = doc()): RouterInfo[] {
  return d.order
    .map((id) => d.instances[id])
    .filter((i) => i?.type === 'wifi-router' && i.params.power !== 'off')
    .map((i) => ({
      id: i.id,
      ssid: String(i.params.ssid ?? 'LabESP32'),
      password: String(i.params.password ?? 'esp32lab'),
      channel: Number(i.params.channel ?? 6),
      txPower: Number(i.params.txPower ?? 20),
      distance: Number(i.params.distance ?? 0),
      walls: Number(i.params.walls ?? 0),
      x: i.position.x,
      z: i.position.z,
      user: String(i.params.mqttUser ?? ''),
      mqttPassword: String(i.params.mqttPassword ?? ''),
    }));
}

/** RSSI (dBm) de una placa respecto a un router: distancia en la mesa + simulada, y paredes. */
export function boardRssi(board: string, r: RouterInfo, d: CircuitDoc = doc()) {
  const b = d.instances[board];
  if (!b) return -120;
  const meters = Math.hypot(b.position.x - r.x, b.position.z - r.z) / 1000 + r.distance;
  return Math.round(rssiAt(meters, r.txPower, r.walls) * 10) / 10;
}

/** Enlace de la placa con su router (para el modelo de CSI): distancia total, RSSI y canal. */
export function csiLinkFor(board: string) {
  const l = boards.get(board);
  if (!l?.station.connected || !l.station.router) return undefined;
  const r = routers().find((x) => x.id === l.station.router);
  const b = doc().instances[board];
  if (!r || !b) return undefined;
  const distance = Math.hypot(b.position.x - r.x, b.position.z - r.z) / 1000 + r.distance;
  return { distance: Math.round(distance * 100) / 100, rssi: boardRssi(board, r), channel: r.channel };
}

/** Redes visibles para una placa (para scan() y WiFi.scanNetworks()). */
export function apsFor(board: string) {
  return routers()
    .map((r) => ({ ssid: r.ssid, rssi: boardRssi(board, r), channel: r.channel, open: !r.password }))
    .filter((a) => a.rssi >= WIFI.sensitivityDbm - 5)
    .sort((a, b) => b.rssi - a.rssi);
}

const send = (board: string, p: NetPacket) => {
  const l = boards.get(board);
  if (l) netPush(l.views, p);
};

function brokerFor(r: RouterInfo) {
  let b = brokers.get(r.id);
  if (!b) brokers.set(r.id, (b = new MqttBroker()));
  b.setAuth(r.user ? { user: r.user, password: r.mqttPassword } : undefined);
  return b;
}

/** Retardo del enlace de una placa (ms), según su RSSI actual. */
const linkDelay = (board: string) => deliveryDelayMs(boards.get(board)?.station.rssi ?? -60, rng);

/* ───────────── Ciclo de vida de las placas ───────────── */

export function netAttach(board: string, views: SharedViews) {
  boards.set(board, { views, station: { board, router: null, connected: false, status: 'idle' }, conns: new Map() });
  publishState();
}

/** La placa se detiene o se reinicia: sus conexiones caen sin DISCONNECT (se publican sus LWT). */
export function netDetach(board: string) {
  const l = boards.get(board);
  if (!l) return;
  dropConnections(board, 'la placa se detuvo');
  boards.delete(board);
  publishState();
}

function dropConnections(board: string, reason: string) {
  const l = boards.get(board);
  if (!l) return;
  for (const [h, c] of l.conns) {
    const b = brokers.get(c.router);
    if (b?.isConnected(c.clientId)) {
      log({ kind: 'disconnect', board: label(board), clientId: c.clientId, text: `${c.clientId} se desconecta sin DISCONNECT (${reason})` });
      route(c.router, '', b.disconnect(c.clientId, false));
    }
    send(board, { t: 'mqtt-closed', h, reason });
  }
  l.conns.clear();
}

/** Revisa los enlaces (al mover piezas, apagar el router…). */
export function netRecheck() {
  const rs = routers();
  for (const [board, l] of boards) {
    const st = l.station;
    if (!st.connected || !st.router) continue;
    const r = rs.find((x) => x.id === st.router);
    const rssi = r ? boardRssi(board, r) : -120;
    if (!r || rssi < WIFI.sensitivityDbm - 2) {
      st.connected = false;
      st.status = 'lost';
      st.rssi = undefined;
      log({ kind: 'wifi', board: label(board), text: `${label(board)} pierde la red ${st.ssid}${r ? ` (RSSI ${rssi} dBm)` : ' (router apagado o retirado)'}` });
      dropConnections(board, 'sin Wi-Fi');
      send(board, { t: 'wifi-lost', reason: r ? 'weak' : 'ap-gone' });
    } else if (Math.abs((st.rssi ?? 0) - rssi) >= 0.5) {
      st.rssi = rssi;
      send(board, { t: 'rssi', rssi });
    }
  }
  publishState();
}

/* ───────────── Peticiones del firmware ───────────── */

export function netHandle(board: string, req: NetRequest) {
  const l = boards.get(board);
  if (!l) return;
  switch (req.op) {
    case 'wifi-connect': {
      const cands = routers().filter((r) => r.ssid === req.ssid);
      const best = cands.map((r) => ({ r, rssi: boardRssi(board, r) })).sort((a, b) => b.rssi - a.rssi)[0];
      l.station = { board, router: null, connected: false, status: 'connecting', ssid: req.ssid };
      publishState();
      if (!best || best.rssi < WIFI.sensitivityDbm) {
        // El ESP32 escanea todos los canales antes de rendirse (≈ 3 s).
        window.setTimeout(() => {
          l.station.status = 'no-ap';
          log({ kind: 'wifi', board: label(board), text: `${label(board)}: no encuentra la red "${req.ssid}"${best ? ` (RSSI ${best.rssi} dBm, demasiado débil)` : ''}` });
          send(board, { t: 'wifi', ok: false, reason: best ? 'weak' : 'no-ap' });
          publishState();
        }, 3000);
        return;
      }
      if (best.r.password && best.r.password !== req.password) {
        window.setTimeout(() => {
          l.station.status = 'wrong-password';
          log({ kind: 'wifi', board: label(board), text: `${label(board)}: contraseña incorrecta para "${req.ssid}" (falla el saludo WPA2 de 4 pasos)` });
          send(board, { t: 'wifi', ok: false, reason: 'wrong-password' });
          publishState();
        }, 1500);
        return;
      }
      window.setTimeout(() => {
        const idx = [...boards.keys()].indexOf(board);
        const ip = `192.168.4.${100 + idx}`;
        l.station = { board, router: best.r.id, connected: true, status: 'connected', ssid: req.ssid, ip, rssi: best.rssi };
        log({ kind: 'wifi', board: label(board), text: `${label(board)} conectado a "${req.ssid}": IP ${ip}, RSSI ${best.rssi} dBm` });
        send(board, { t: 'wifi', ok: true, ip, ssid: req.ssid, rssi: best.rssi, channel: best.r.channel });
        publishState();
      }, 1200 + Math.round(linkDelay(board)) * 10);
      return;
    }
    case 'wifi-disconnect':
      dropConnections(board, 'Wi-Fi desactivado');
      l.station = { board, router: null, connected: false, status: 'idle' };
      publishState();
      return;
    case 'mqtt-connect': {
      const st = l.station;
      const r = routers().find((x) => x.id === st.router);
      const known = BROKER_HOSTS.includes(req.host.toLowerCase());
      if (!st.connected || !r || !known || req.port !== 1883) {
        const why = !known ? `el host "${req.host}" no existe en la red del laboratorio (no hay salida a Internet; use ${ROUTER_IP})` : req.port !== 1883 ? `nada escucha en el puerto ${req.port}` : 'sin Wi-Fi';
        log({ kind: 'error', board: label(board), clientId: req.clientId, text: `CONNECT de ${req.clientId} fallido: ${why}` });
        window.setTimeout(() => send(board, { t: 'mqtt-closed', h: req.h, reason: 'unreachable' }), 1000);
        return;
      }
      const b = brokerFor(r);
      // Si el mismo client id ya estaba conectado desde otra placa, el broker la expulsa.
      for (const [ob, ol] of boards)
        for (const [oh, oc] of ol.conns)
          if (oc.router === r.id && oc.clientId === req.clientId) {
            ol.conns.delete(oh);
            send(ob, { t: 'mqtt-closed', h: oh, reason: 'kicked' });
            log({ kind: 'disconnect', board: label(ob), clientId: req.clientId, text: `${req.clientId} expulsado: otra conexión usa el mismo client id` });
          }
      const res = b.connect(req.clientId, {
        clean: req.clean,
        user: req.user,
        password: req.password,
        will: req.will && { ...req.will, payload: unhex(req.will.payload) },
      });
      if (res.rc === 0) l.conns.set(req.h, { router: r.id, clientId: req.clientId, lastAt: 0 });
      const rtt = linkDelay(board) * 2;
      log({ kind: 'connect', board: label(board), clientId: req.clientId, delayMs: rtt, text: res.rc === 0 ? `${req.clientId} conectado al broker${req.will ? ` (LWT en ${req.will.topic})` : ''}` : `CONNECT de ${req.clientId} rechazado (código ${res.rc})` });
      pulse(r.id);
      window.setTimeout(() => send(board, { t: 'connack', h: req.h, rc: res.rc, sessionPresent: res.sessionPresent }), rtt);
      publishState();
      return;
    }
    case 'mqtt-sub': {
      const c = l.conns.get(req.h);
      const b = c && brokers.get(c.router);
      if (!c || !b) return;
      const r = b.subscribe(c.clientId, req.topic, req.qos);
      const rtt = linkDelay(board) * 2;
      log({ kind: 'subscribe', board: label(board), clientId: c.clientId, topic: req.topic, qos: req.qos, text: r.granted === 0x80 ? `filtro no válido: ${req.topic}` : `${c.clientId} se suscribe a ${req.topic} (QoS ${r.granted})` });
      window.setTimeout(() => {
        send(board, { t: 'suback', h: req.h, topic: req.topic, qos: r.granted });
        deliver(c.router, r.deliveries, 0);
      }, rtt);
      publishState();
      return;
    }
    case 'mqtt-unsub': {
      const c = l.conns.get(req.h);
      if (c) brokers.get(c.router)?.unsubscribe(c.clientId, req.topic);
      publishState();
      return;
    }
    case 'mqtt-pub': {
      const c = l.conns.get(req.h);
      const b = c && brokers.get(c.router);
      if (!c || !b) return;
      const up = linkDelay(board);
      const payload = unhex(req.payload);
      log({ kind: 'publish', board: label(board), clientId: c.clientId, topic: req.topic, payload: printable(payload), qos: req.qos, retain: req.retain, delayMs: up, text: `${c.clientId} → ${req.topic}` });
      pulse(c.router);
      window.setTimeout(() => {
        route(c.router, c.clientId, b.publish(c.clientId, req.topic, payload, req.qos, req.retain));
        if (req.qos === 1) window.setTimeout(() => send(board, { t: 'puback', h: req.h }), linkDelay(board));
        publishState();
      }, up);
      return;
    }
    case 'mqtt-disconnect': {
      const c = l.conns.get(req.h);
      if (!c) return;
      l.conns.delete(req.h);
      brokers.get(c.router)?.disconnect(c.clientId, true);
      log({ kind: 'disconnect', board: label(board), clientId: c.clientId, text: `${c.clientId} envía DISCONNECT` });
      publishState();
      return;
    }
  }
}

/* ───────────── Entrega ───────────── */

/** Entrega con el retardo del enlace de cada receptor, en orden por conexión. */
function deliver(router: string, ds: Delivery[], extraMs: number) {
  for (const d of ds) {
    for (const [board, l] of boards)
      for (const [h, c] of l.conns) {
        if (c.router !== router || c.clientId !== d.to) continue;
        const now = performance.now();
        const at = Math.max(now + extraMs + linkDelay(board), c.lastAt + 0.1);
        c.lastAt = at;
        window.setTimeout(() => send(board, { t: 'msg', h, topic: d.topic, payload: hex(d.payload), qos: d.qos, retain: d.retain }), at - now);
        log({ kind: 'deliver', board: label(board), clientId: d.to, topic: d.topic, payload: printable(d.payload), qos: d.qos, retain: d.retain, delayMs: Math.round((at - now) * 10) / 10, text: `→ ${d.to}` });
      }
  }
}

function route(router: string, _from: string, ds: Delivery[]) {
  if (ds.length) pulse(router);
  deliver(router, ds, 0);
}

/* ───────────── Interfaz ───────────── */

/** Publica desde el panel de red (cliente "panel" del propio broker). */
export function panelPublish(topic: string, payload: string, retain: boolean, qos: 0 | 1 = 0) {
  const r = routers()[0];
  if (!r) return 'No hay ningún router encendido en el banco.';
  const b = brokerFor(r);
  log({ kind: 'publish', clientId: 'panel', topic, payload, qos, retain, text: `panel → ${topic}` });
  route(r.id, '', b.publish('', topic, enc.encode(payload), qos, retain));
  publishState();
  return '';
}

/** Vacía los brokers (al cargar otro proyecto). */
export function netReset() {
  for (const b of brokers.values()) b.reset();
  brokers.clear();
  useLab.getState().setNet({ log: [], clients: [], retained: [] });
}

useLab.subscribe((s, prev) => {
  if (s.doc === prev.doc) return;
  if (s.doc.createdAt !== prev.doc.createdAt) netReset(); // otro proyecto
  netRecheck();
});
