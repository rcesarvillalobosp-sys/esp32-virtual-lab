/**
 * Broker MQTT 3.1.1 del laboratorio (puro). Implementa la semántica que ven los clientes:
 *  - temas jerárquicos con comodines `+` (un nivel) y `#` (resto, solo al final);
 *  - mensajes retenidos (un payload vacío con retain borra el retenido);
 *  - QoS 0 y 1 (PUBACK; la entrega usa el menor QoS entre publicación y suscripción);
 *  - sesiones limpias o persistentes (las suscripciones se conservan sin clean session);
 *  - último mensaje (LWT) si el cliente se desconecta sin DISCONNECT;
 *  - autenticación opcional por usuario y contraseña (código 5 si no coincide);
 *  - un client id ya conectado expulsa a la conexión anterior (como Mosquitto).
 * El transporte (latencia, pérdidas) lo añade la red Wi-Fi, no el broker.
 */

export interface Will {
  topic: string;
  payload: Uint8Array;
  qos: 0 | 1;
  retain: boolean;
}

export interface Delivery {
  to: string;
  topic: string;
  payload: Uint8Array;
  qos: 0 | 1;
  retain: boolean;
}

interface Session {
  clientId: string;
  connected: boolean;
  clean: boolean;
  will?: Will;
  subs: Map<string, 0 | 1>;
  /** Mensajes recibidos y enviados (estadística para la interfaz). */
  rx: number;
  tx: number;
}

/** CONNACK: 0 aceptada, 2 id no válido, 4 usuario/contraseña, 5 no autorizado. */
export type ConnackCode = 0 | 2 | 4 | 5;

export function validTopicName(t: string) {
  return t.length > 0 && t.length <= 65535 && !t.includes('+') && !t.includes('#') && !t.includes('\u0000');
}

export function validTopicFilter(f: string) {
  if (!f.length || f.includes('\u0000')) return false;
  const levels = f.split('/');
  return levels.every((l, i) => (l.includes('#') ? l === '#' && i === levels.length - 1 : !l.includes('+') || l === '+'));
}

/** ¿El tema coincide con el filtro? Los temas que empiezan por `$` no casan con comodines iniciales. */
export function topicMatches(filter: string, topic: string) {
  if (topic.startsWith('$') && (filter.startsWith('+') || filter.startsWith('#'))) return false;
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

export class MqttBroker {
  private sessions = new Map<string, Session>();
  private retained = new Map<string, { payload: Uint8Array; qos: 0 | 1 }>();
  constructor(private auth?: { user: string; password: string }) {}

  setAuth(auth?: { user: string; password: string }) {
    this.auth = auth && auth.user ? auth : undefined;
  }

  /**
   * CONNECT. Devuelve el código y si había sesión, más las entregas provocadas (el LWT de una
   * conexión anterior con el mismo id que queda expulsada no se publica: se cierra limpiamente).
   */
  connect(clientId: string, opts: { clean?: boolean; will?: Will; user?: string; password?: string } = {}): { rc: ConnackCode; sessionPresent: boolean; kicked: boolean } {
    if (!clientId || clientId.length > 23 || /[^\w-]/.test(clientId)) return { rc: 2, sessionPresent: false, kicked: false };
    if (this.auth && (opts.user !== this.auth.user || opts.password !== this.auth.password))
      return { rc: opts.user ? 4 : 5, sessionPresent: false, kicked: false };
    const prev = this.sessions.get(clientId);
    const kicked = !!prev?.connected;
    const clean = opts.clean ?? true;
    const keep = prev && !clean;
    const s: Session = keep ? { ...prev!, connected: true, clean, will: opts.will } : { clientId, connected: true, clean, will: opts.will, subs: new Map(), rx: 0, tx: 0 };
    this.sessions.set(clientId, s);
    return { rc: 0, sessionPresent: !!keep, kicked };
  }

  /** DISCONNECT (graceful = true) o caída de la conexión (publica el LWT). */
  disconnect(clientId: string, graceful: boolean): Delivery[] {
    const s = this.sessions.get(clientId);
    if (!s || !s.connected) return [];
    s.connected = false;
    const will = s.will;
    s.will = undefined;
    if (s.clean) this.sessions.delete(clientId);
    return !graceful && will ? this.publish('', will.topic, will.payload, will.qos, will.retain) : [];
  }

  /** SUBSCRIBE: QoS concedido (0x80 si el filtro no es válido) y los retenidos que casan. */
  subscribe(clientId: string, filter: string, qos: 0 | 1): { granted: 0 | 1 | 0x80; deliveries: Delivery[] } {
    const s = this.sessions.get(clientId);
    if (!s?.connected || !validTopicFilter(filter)) return { granted: 0x80, deliveries: [] };
    s.subs.set(filter, qos);
    const deliveries: Delivery[] = [];
    for (const [topic, r] of this.retained)
      if (topicMatches(filter, topic)) deliveries.push({ to: clientId, topic, payload: r.payload, qos: Math.min(qos, r.qos) as 0 | 1, retain: true });
    s.tx += deliveries.length;
    return { granted: qos, deliveries };
  }

  unsubscribe(clientId: string, filter: string) {
    this.sessions.get(clientId)?.subs.delete(filter);
  }

  /**
   * PUBLISH desde `from` ('' = el propio broker, p. ej. un LWT o la interfaz). Cada suscriptor
   * conectado recibe una copia por suscripción coincidente con mayor QoS (sin duplicados).
   */
  publish(from: string, topic: string, payload: Uint8Array, qos: 0 | 1, retain: boolean): Delivery[] {
    if (!validTopicName(topic)) return [];
    const src = this.sessions.get(from);
    if (src) src.rx++;
    if (retain) {
      if (payload.length === 0) this.retained.delete(topic);
      else this.retained.set(topic, { payload, qos });
    }
    const out: Delivery[] = [];
    for (const s of this.sessions.values()) {
      if (!s.connected) continue;
      let best = -1;
      for (const [f, q] of s.subs) if (topicMatches(f, topic)) best = Math.max(best, q);
      if (best < 0) continue;
      s.tx++;
      // A los suscriptores ya conectados se les entrega con retain = 0 (MQTT 3.1.1 §3.3.1.3).
      out.push({ to: s.clientId, topic, payload, qos: Math.min(best, qos) as 0 | 1, retain: false });
    }
    return out;
  }

  /** Estado para la interfaz. */
  clients() {
    return [...this.sessions.values()].map((s) => ({ clientId: s.clientId, connected: s.connected, subs: [...s.subs.keys()], rx: s.rx, tx: s.tx, will: s.will?.topic }));
  }

  retainedTopics() {
    return [...this.retained.entries()].map(([topic, r]) => ({ topic, payload: r.payload }));
  }

  isConnected(clientId: string) {
    return !!this.sessions.get(clientId)?.connected;
  }

  reset() {
    this.sessions.clear();
    this.retained.clear();
  }
}
