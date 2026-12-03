/** Estado de la red del laboratorio que muestra la interfaz (lo actualiza src/net/hub.ts). */

export interface Station {
  board: string;
  router: string | null;
  connected: boolean;
  status: 'idle' | 'connecting' | 'connected' | 'wrong-password' | 'no-ap' | 'lost';
  ssid?: string;
  ip?: string;
  rssi?: number;
}

export interface NetLogEntry {
  id: number;
  at: number;
  kind: 'wifi' | 'connect' | 'disconnect' | 'subscribe' | 'publish' | 'deliver' | 'error';
  board?: string;
  clientId?: string;
  topic?: string;
  payload?: string;
  qos?: number;
  retain?: boolean;
  delayMs?: number;
  text: string;
}

export interface NetState {
  stations: Record<string, Station>;
  /** Actividad reciente de cada router (0–1, para el LED). */
  activity: Record<string, number>;
  log: NetLogEntry[];
  clients: { clientId: string; connected: boolean; subs: string[]; rx: number; tx: number; will?: string; board?: string }[];
  retained: { topic: string; payload: string }[];
}

export const EMPTY_NET: NetState = { stations: {}, activity: {}, log: [], clients: [], retained: [] };
