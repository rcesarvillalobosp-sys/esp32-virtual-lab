/**
 * Cliente de red del ESP32 simulado (lado del firmware, en el worker). Lleva el estado de la
 * estación Wi-Fi y de los clientes MQTT, envía peticiones al hilo principal (que hace de radio,
 * DHCP y broker) y procesa los paquetes que llegan por el anillo de red.
 *
 * Las operaciones que en el chip esperan respuesta (CONNECT, SUBSCRIBE, PUBLISH con QoS 1)
 * bloquean con el reloj simulado de la placa hasta recibirla o agotar el tiempo, como umqtt y
 * PubSubClient. La asociación Wi-Fi no bloquea (wlan.connect / WiFi.begin vuelven enseguida).
 */
import type { NetPacket, NetRequest } from './shared';

export type WifiStatus = 'idle' | 'connecting' | 'connected' | 'wrong-password' | 'no-ap' | 'lost';

export interface NetPort {
  netSend(req: NetRequest): void;
  netRecv(): NetPacket | null;
  sleep(us: number): void;
  now(): number;
}

export interface MqttMessage {
  topic: string;
  payload: Uint8Array;
  retain: boolean;
  qos: number;
}

interface MqttConn {
  connected: boolean;
  pending: Map<string, number | true>;
  inbox: MqttMessage[];
  closed?: string;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

/** Códigos de error de red (negativos, como los de PubSubClient / errno de lwIP). */
export const NET_ERR = { noWifi: -1, unreachable: -2, timeout: -3, closed: -4 };
export const TIMEOUT_US = 5_000_000;

export function createNetClient(port: NetPort | null) {
  let status: WifiStatus = 'idle';
  let ip = '0.0.0.0';
  let ssid = '';
  let rssi = 0;
  let channel = 0;
  let nextH = 1;
  const conns = new Map<number, MqttConn>();

  /** Procesa todos los paquetes recibidos. */
  const pump = () => {
    if (!port) return;
    for (let p = port.netRecv(); p; p = port.netRecv()) {
      switch (p.t) {
        case 'wifi':
          if (p.ok) {
            status = 'connected';
            ip = p.ip;
            ssid = p.ssid;
            rssi = p.rssi;
            channel = p.channel;
          } else status = p.reason === 'wrong-password' ? 'wrong-password' : 'no-ap';
          break;
        case 'wifi-lost':
          status = 'lost';
          ip = '0.0.0.0';
          for (const c of conns.values()) {
            c.connected = false;
            c.closed = 'wifi';
          }
          break;
        case 'rssi':
          rssi = p.rssi;
          break;
        case 'connack': {
          const c = conns.get(p.h);
          if (c) {
            c.pending.set('connack', p.rc);
            c.connected = p.rc === 0;
          }
          break;
        }
        case 'suback':
          conns.get(p.h)?.pending.set(`suback:${p.topic}`, p.qos);
          break;
        case 'puback':
          conns.get(p.h)?.pending.set('puback', true);
          break;
        case 'msg':
          conns.get(p.h)?.inbox.push({ topic: p.topic, payload: unhex(p.payload), retain: p.retain, qos: p.qos });
          break;
        case 'mqtt-closed': {
          const c = conns.get(p.h);
          if (c) {
            c.connected = false;
            c.closed = p.reason;
          }
          break;
        }
      }
    }
  };

  /** Espera (con el reloj de la placa) a que aparezca `key` en las respuestas de la conexión h. */
  const await_ = (h: number, key: string): number | true | undefined => {
    const c = conns.get(h);
    if (!port || !c) return undefined;
    const t0 = port.now();
    for (;;) {
      pump();
      if (c.pending.has(key)) {
        const v = c.pending.get(key);
        c.pending.delete(key);
        return v;
      }
      if (c.closed || port.now() - t0 > TIMEOUT_US) return undefined;
      port.sleep(1000);
    }
  };

  return {
    pump,
    wifiConnect(s: string, password: string) {
      if (!port) return;
      status = 'connecting';
      port.netSend({ op: 'wifi-connect', ssid: s, password });
    },
    wifiDisconnect() {
      pump();
      if (status === 'connected') port?.netSend({ op: 'wifi-disconnect' });
      status = 'idle';
      ip = '0.0.0.0';
    },
    wifiStatus(): WifiStatus {
      pump();
      return status;
    },
    wifiInfo() {
      pump();
      return { ip, ssid, rssi, channel };
    },
    /** Abre una conexión MQTT. Devuelve [handle, rc]: rc 0 = aceptada, 1–5 CONNACK, < 0 red. */
    mqttConnect(opts: { clientId: string; host: string; port: number; clean: boolean; user?: string; password?: string; will?: { topic: string; payload: Uint8Array; qos: 0 | 1; retain: boolean } }): [number, number] {
      pump();
      if (!port || status !== 'connected') return [0, NET_ERR.noWifi];
      const h = nextH++;
      conns.set(h, { connected: false, pending: new Map(), inbox: [] });
      port.netSend({
        op: 'mqtt-connect',
        h,
        clientId: opts.clientId,
        host: opts.host,
        port: opts.port,
        clean: opts.clean,
        user: opts.user,
        password: opts.password,
        will: opts.will && { ...opts.will, payload: hex(opts.will.payload) },
      });
      const rc = await_(h, 'connack');
      if (rc === undefined) return [h, conns.get(h)?.closed === 'unreachable' ? NET_ERR.unreachable : NET_ERR.timeout];
      return [h, rc as number];
    },
    mqttSubscribe(h: number, topic: string, qos: 0 | 1): number {
      const c = conns.get(h);
      if (!port || !c?.connected) return NET_ERR.closed;
      port.netSend({ op: 'mqtt-sub', h, topic, qos });
      const g = await_(h, `suback:${topic}`);
      return g === undefined ? NET_ERR.timeout : (g as number);
    },
    mqttUnsubscribe(h: number, topic: string) {
      if (conns.get(h)?.connected) port?.netSend({ op: 'mqtt-unsub', h, topic });
    },
    mqttPublish(h: number, topic: string, payload: Uint8Array, qos: 0 | 1, retain: boolean): number {
      pump();
      const c = conns.get(h);
      if (!port || !c?.connected) return NET_ERR.closed;
      port.netSend({ op: 'mqtt-pub', h, topic, payload: hex(payload), qos, retain });
      if (qos === 1) return await_(h, 'puback') === undefined ? NET_ERR.timeout : 0;
      return 0;
    },
    /** Siguiente mensaje recibido o null (no bloquea). */
    mqttCheck(h: number): MqttMessage | null {
      pump();
      return conns.get(h)?.inbox.shift() ?? null;
    },
    /** Espera un mensaje (bloquea); null si la conexión se cierra. */
    mqttWait(h: number): MqttMessage | null {
      const c = conns.get(h);
      if (!port || !c) return null;
      for (;;) {
        pump();
        const m = c.inbox.shift();
        if (m) return m;
        if (!c.connected) return null;
        port.sleep(1000);
      }
    },
    mqttConnected(h: number) {
      pump();
      return !!conns.get(h)?.connected;
    },
    mqttClosedReason(h: number) {
      return conns.get(h)?.closed;
    },
    mqttDisconnect(h: number) {
      const c = conns.get(h);
      if (c?.connected) port?.netSend({ op: 'mqtt-disconnect', h });
      if (c) c.connected = false;
    },
  };
}

export type NetClient = ReturnType<typeof createNetClient>;
export { hex as toHex, unhex as fromHex };
