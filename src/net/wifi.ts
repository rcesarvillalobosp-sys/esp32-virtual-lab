/**
 * Modelo de radio Wi-Fi de 2,4 GHz (puro, determinista).
 *
 * RSSI = P_tx + G_tx + G_rx − PL(d) − paredes. La pérdida de trayecto es la de espacio libre
 * hasta 1 m (FSPL = 20·log10(d) + 20·log10(f) − 147,55) y a partir de ahí el modelo log-distancia
 * de interiores con exponente n = 3. Las paredes restan una atenuación fija cada una.
 *
 * De la calidad del enlace salen la tasa de error de trama (PER), los reintentos de la capa MAC
 * 802.11 (hasta 7) y, si se agotan, las retransmisiones de TCP: el mensaje MQTT llega, pero tarde.
 * Por debajo de la sensibilidad del receptor no hay asociación; por encima de −20 dBm el
 * receptor se satura (el valor informado no sube más).
 */

export const WIFI = {
  freqHz: 2.437e9, // canal 6
  antennaGainDbi: 2,
  pathLossExponent: 3,
  wallLossDb: 6, // tabique de ladrillo / pladur doble
  /** El receptor del ESP32 se satura: a pocos centímetros del router informa ≈ −20 dBm, no más. */
  maxRssiDbm: -20,
  sensitivityDbm: -90, // por debajo, el ESP32 no se asocia (≈ −97 dBm a 1 Mbit/s; margen para datos)
  noiseFloorDbm: -95,
  macRetries: 7,
  slotMs: 0.6, // tiempo de una transmisión + ACK de una trama corta (aprox.)
  tcpRtoMs: 200,
  baseLatencyMs: 2.5, // pila TCP/IP + broker en la red local
};

/** Pérdida de trayecto (dB) a d metros. */
export function pathLoss(dMeters: number) {
  const d = Math.max(0.05, dMeters);
  const fspl1m = 20 * Math.log10(WIFI.freqHz) - 147.55; // ≈ 40,2 dB a 1 m
  if (d <= 1) return 20 * Math.log10(d) + fspl1m;
  return fspl1m + 10 * WIFI.pathLossExponent * Math.log10(d);
}

/** RSSI recibido (dBm). */
export function rssiAt(dMeters: number, txPowerDbm: number, walls: number) {
  return Math.min(WIFI.maxRssiDbm, txPowerDbm + 2 * WIFI.antennaGainDbi - pathLoss(dMeters) - walls * WIFI.wallLossDb);
}

/** Tasa de error de trama según el RSSI (curva logística en torno a −86 dBm). */
export const frameErrorRate = (rssi: number) => 1 / (1 + Math.exp((rssi + 86) / 2.5));

/** Calidad (0–100 %) como la muestran los sistemas operativos: 2·(RSSI + 100), recortada. */
export const linkQuality = (rssi: number) => Math.max(0, Math.min(100, 2 * (rssi + 100)));

/**
 * Retardo de entrega de un mensaje (ms): latencia base + reintentos MAC con la PER del enlace; si
 * fallan los 7 reintentos, TCP retransmite tras su RTO (que se duplica cada vez).
 */
export function deliveryDelayMs(rssi: number, rand: () => number) {
  const per = frameErrorRate(rssi);
  let t = WIFI.baseLatencyMs;
  let rto = WIFI.tcpRtoMs;
  for (let tcp = 0; tcp < 6; tcp++) {
    for (let k = 0; k <= WIFI.macRetries; k++) {
      t += WIFI.slotMs;
      if (rand() >= per) return t;
    }
    t += rto;
    rto *= 2;
  }
  return t;
}

/** Generador pseudoaleatorio reproducible (mulberry32). */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
