/**
 * HAL del ESP32 simulada a nivel de API. Es lo que hay entre el programa del usuario (que se
 * ejecuta de verdad: MicroPython interpretado o C++ compilado) y el circuito.
 *
 * - Valida los pines con las restricciones reales del chip (solo entrada, flash, ADC…).
 * - Convierte tensiones del circuito en niveles lógicos y lecturas de ADC.
 * - Publica el estado de cada GPIO (salida, pulls, PWM) para el motor eléctrico.
 *
 * No depende del navegador: el mismo código corre en el Web Worker y en las pruebas.
 */

export type PinRuntime = { mode: 'input' | 'pullup' | 'pulldown' } | { mode: 'output'; level: 0 | 1 } | { mode: 'pwm'; duty: number; freq: number };

/** Puerto de bajo nivel que implementa el entorno (worker con memoria compartida o prueba). */
export interface IoPort {
  /** Tensión del GPIO respecto a GND de la placa (V); NaN si no se conoce. */
  voltage(gpio: number): number;
  setPin(gpio: number, state: PinRuntime): void;
  /** Espera bloqueante (µs). */
  sleep(us: number): void;
  now(): number; // µs desde el arranque
  serialOut(text: string): void;
  serialAvailable(): number;
  serialRead(): number;
  warn(text: string): void;
  /** UART 1 y 2 (la 0 es la consola). */
  uartConfig(port: number, baud: number, tx: number, rx: number): void;
  uartWrite(port: number, bytes: Uint8Array): void;
  uartAvailable(port: number): number;
  uartRead(port: number): number;
  /** Periféricos cableados a esta placa (I2C, DHT, ultrasonidos) y el ambiente. */
  peripherals(): PeripheralSnapshot;
  /** Contenido de una pantalla que ha cambiado. */
  display(id: string, frame: DisplayFrame): void;
  /** Anchos de pulso (µs) de un PCA9685 tras cada escritura (opcional: solo la simulación del robot). */
  pwm?(id: string, pulsesUs: (number | null)[]): void;
  /** Red: peticiones al hilo principal y paquetes recibidos (opcional: sin red en las pruebas). */
  netSend?(req: NetRequest): void;
  netRecv?(): NetPacket | null;
}

export interface UartSetup {
  baud: number;
  tx: number;
  rx: number;
}

/** Pines por defecto de cada UART del ESP32 (la UART1 usa la flash: hay que reasignarla). */
export const UART_DEFAULT: Record<number, { tx: number; rx: number }> = {
  0: { tx: 1, rx: 3 },
  1: { tx: 10, rx: 9 },
  2: { tx: 17, rx: 16 },
};

import { createNetClient, type NetClient } from './netClient';
import type { NetPacket, NetRequest } from './shared';
import { csiFrame, DEFAULT_PERSON, noiseSource } from '../net/csi';
import { frameErrorRate } from '../net/wifi';
import {
  Bh1750,
  sonarEchoUs,
  dhtReading,
  Mpu6050,
  Pca9685,
  Ssd1306,
  Vl53l0x,
  type DisplayFrame,
  type I2cDevice,
  type I2cDeviceInfo,
  type PeripheralSnapshot,
} from './peripherals';

export const VDD = 3.3;
export const VIH = 0.75 * VDD;
export const VIL = 0.25 * VDD;

/** GPIO del ESP32 con ADC (ADC1 y ADC2). */
export const ADC1_PINS = new Set([32, 33, 34, 35, 36, 37, 38, 39]);
export const ADC2_PINS = new Set([0, 2, 4, 12, 13, 14, 15, 25, 26, 27]);
export const INPUT_ONLY = new Set([34, 35, 36, 37, 38, 39]);
export const FLASH_PINS = new Set([6, 7, 8, 9, 10, 11]);
export const VALID_GPIO = new Set([
  0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 37, 38, 39, 6, 7, 8, 9, 10, 11,
]);

/**
 * Atenuación del ADC: rango útil aproximado (V) según la documentación de Espressif.
 * Índices como en MicroPython: ATTN_0DB, ATTN_2_5DB, ATTN_6DB, ATTN_11DB.
 */
export const ADC_ATTEN: { min: number; max: number; label: string }[] = [
  { min: 0.1, max: 0.95, label: '0 dB' },
  { min: 0.1, max: 1.25, label: '2,5 dB' },
  { min: 0.15, max: 1.75, label: '6 dB' },
  { min: 0.15, max: 3.1, label: '11 dB' },
];

/** Lectura cruda del ADC para una tensión: lineal dentro del rango, saturada fuera. */
export function adcRaw(volts: number, bits: number, atten = 3): number {
  const a = ADC_ATTEN[atten] ?? ADC_ATTEN[3];
  const full = Math.pow(2, bits) - 1;
  if (!Number.isFinite(volts)) return 0;
  const x = (volts - a.min) / (a.max - a.min);
  return Math.round(Math.min(1, Math.max(0, x)) * full);
}

/** Tensión calibrada que devuelven analogReadMilliVolts / ADC.read_uv (saturada al rango). */
export function adcCalibratedVolts(volts: number, atten = 3): number {
  const a = ADC_ATTEN[atten] ?? ADC_ATTEN[3];
  if (!Number.isFinite(volts)) return 0;
  return Math.min(a.max, Math.max(volts < a.min ? 0 : volts, 0));
}

export interface Esp32Hal {
  pinMode(gpio: number, mode: number): string;
  digitalWrite(gpio: number, level: number): void;
  digitalRead(gpio: number): number;
  adcCheck(gpio: number): string;
  analogRead(gpio: number, bits: number, atten?: number): number;
  analogMilliVolts(gpio: number, atten?: number): number;
  pwm(gpio: number, freq: number, fraction: number): string;
  pwmDetach(gpio: number): void;
  sleepUs(us: number): void;
  micros(): number;
  serialWrite(text: string): void;
  serialAvailable(): number;
  serialRead(): number;
  uartInit(port: number, baud: number, tx?: number, rx?: number): string;
  uartWrite(port: number, bytes: Uint8Array): string;
  uartAvailable(port: number): number;
  uartRead(port: number): number;
  i2cInit(bus: number, sda?: number, scl?: number, freq?: number): string;
  i2cScan(bus: number): number[];
  i2cWrite(bus: number, addr: number, bytes: Uint8Array): boolean;
  i2cRead(bus: number, addr: number, n: number): Uint8Array | null;
  dhtRead(gpio: number, kind: 'dht22' | 'dht11'): { temperature: number; humidity: number } | string;
  /** Duración (µs) del siguiente pulso a level; −2 si no empieza, −1 si no termina antes del límite. */
  pulseIn(gpio: number, level: number, timeoutUs: number): number;
  pins(): ReadonlyMap<number, PinRuntime>;
  /** Wi-Fi y MQTT (ver netClient.ts). */
  net: NetClient;
  /** Redes visibles (SSID, RSSI, canal, abierta). */
  wifiScan(): { ssid: string; rssi: number; channel: number; open: boolean }[];
  /** Activa la captura de CSI: el ESP32 hace ping al router a este ritmo (paquetes/s). */
  csiEnable(rateHz: number): void;
  /**
   * Espera al siguiente paquete del router y devuelve su CSI (modelo de src/net/csi.ts) en el
   * formato del ESP32; null si la placa no está conectada a un router.
   */
  csiRead(): { buf: Int8Array; rssi: number; tMs: number } | null;
}

/** Modos de pin con los valores de Arduino-ESP32 (INPUT=1, OUTPUT=3, PULLUP=4, PULLDOWN=8). */
export const ARDUINO_MODE = { INPUT: 0x01, OUTPUT: 0x03, PULLUP: 0x04, INPUT_PULLUP: 0x05, PULLDOWN: 0x08, INPUT_PULLDOWN: 0x09, OPEN_DRAIN: 0x10 };

export function createEsp32Hal(port: IoPort): Esp32Hal {
  const pins = new Map<number, PinRuntime>();
  const uarts = new Map<number, UartSetup>();
  const buses = new Map<number, { sda: number; scl: number }>();
  const devices = new Map<string, I2cDevice>();
  const lastFall = new Map<number, number>();
  const net = createNetClient(
    port.netSend && port.netRecv
      ? { netSend: (r) => port.netSend!(r), netRecv: () => port.netRecv!(), sleep: (us) => port.sleep(us), now: () => port.now() }
      : null,
  );

  /** Dispositivos I2C que responden en un bus: alimentados y con SDA/SCL cableados a sus pines. */
  const reachable = (bus: number) => {
    const b = buses.get(bus);
    if (!b) return [];
    const snap = port.peripherals();
    return snap.i2c.filter((d) => d.powered && d.sda.includes(b.sda) && d.scl.includes(b.scl));
  };
  const deviceFor = (id: string, kind: I2cDeviceInfo['kind']) => {
    let d = devices.get(id);
    if (!d) {
      const robot = () => port.peripherals().robot;
      if (kind === 'bh1750') d = new Bh1750(() => port.peripherals().env.lux);
      else if (kind === 'pca9685') d = new Pca9685((pulses) => port.pwm?.(id, pulses));
      else if (kind === 'mpu6050') d = new Mpu6050(robot);
      else if (kind === 'vl53l0x') d = new Vl53l0x(robot);
      else d = new Ssd1306();
      devices.set(id, d);
    }
    return d;
  };
  const publishDisplays = () => {
    for (const [id, d] of devices) {
      if (d instanceof Ssd1306 && d.dirty) {
        d.dirty = false;
        port.display(id, d.frame);
      }
    }
  };
  const lastRead = new Map<number, number>();
  const warned = new Set<string>();
  const warnOnce = (key: string, text: string) => {
    if (warned.has(key)) return;
    warned.add(key);
    port.warn(text);
  };
  const set = (gpio: number, s: PinRuntime) => {
    pins.set(gpio, s);
    port.setPin(gpio, s);
  };

  const checkGpio = (gpio: number): string => {
    if (!Number.isInteger(gpio) || !VALID_GPIO.has(gpio)) return `GPIO${gpio} no existe en el ESP32.`;
    if (FLASH_PINS.has(gpio)) return `GPIO${gpio} está unido a la memoria flash interna: usarlo cuelga el ESP32.`;
    return '';
  };

  const warnUart = (gpio: number) => {
    if (gpio === 1 || gpio === 3) warnOnce(`uart${gpio}`, `GPIO${gpio} es ${gpio === 1 ? 'TX0' : 'RX0'}: usarlo como GPIO interfiere con el monitor serie.`);
  };

  // CSI: un paquete por respuesta al ping; se pierden según la PER del enlace.
  let csiPeriodUs = 20_000;
  let csiNextUs = 0;
  const csiRng = noiseSource(0xc51 ^ Math.floor(port.now()));

  return {
    net,
    csiEnable(rateHz) {
      csiPeriodUs = Math.round(1e6 / Math.min(200, Math.max(1, rateHz)));
      csiNextUs = port.now();
    },
    csiRead() {
      for (;;) {
        const now = port.now();
        if (csiNextUs > now) port.sleep(csiNextUs - now);
        csiNextUs = Math.max(csiNextUs, now) + csiPeriodUs;
        const link = port.peripherals().csi;
        if (!link || net.wifiStatus() !== 'connected') return null;
        if (csiRng.uni() < frameErrorRate(link.rssi)) continue; // respuesta perdida
        const person = port.peripherals().env.person ?? DEFAULT_PERSON;
        const t = port.now();
        const buf = csiFrame(link, person, t / 1e6, csiRng);
        return { buf, rssi: Math.round(link.rssi + csiRng.gauss()), tMs: Math.floor(t / 1000) };
      }
    },
    wifiScan() {
      // Un barrido real recorre los 13 canales (≈ 120 ms por canal en modo activo).
      port.sleep(1_500_000);
      return port.peripherals().aps ?? [];
    },
    pinMode(gpio, mode) {
      const err = checkGpio(gpio);
      if (err) return err;
      const output = (mode & 0x02) !== 0;
      if (output && INPUT_ONLY.has(gpio)) return `GPIO${gpio} es solo entrada: no puede configurarse como salida.`;
      if ((mode & ARDUINO_MODE.PULLUP) === ARDUINO_MODE.PULLUP && INPUT_ONLY.has(gpio))
        warnOnce(`pull${gpio}`, `GPIO${gpio} no tiene resistencias pull-up/pull-down internas; se ignora.`);
      warnUart(gpio);
      if (output) set(gpio, { mode: 'output', level: 0 });
      else if (mode & 0x04 && !INPUT_ONLY.has(gpio)) set(gpio, { mode: 'pullup' });
      else if (mode & 0x08 && !INPUT_ONLY.has(gpio)) set(gpio, { mode: 'pulldown' });
      else set(gpio, { mode: 'input' });
      return '';
    },
    digitalWrite(gpio, level) {
      if (checkGpio(gpio)) return warnOnce(`bad${gpio}`, checkGpio(gpio));
      const cur = pins.get(gpio);
      if (cur?.mode !== 'output') {
        if (INPUT_ONLY.has(gpio)) return warnOnce(`ro${gpio}`, `GPIO${gpio} es solo entrada: digitalWrite no tiene efecto.`);
        // Como en el ESP32: escribir sin pinMode(OUTPUT) no activa la salida.
        warnOnce(`nomode${gpio}`, `digitalWrite(${gpio}) sin configurar el pin como salida: no tiene efecto. Use pinMode(${gpio}, OUTPUT).`);
        return;
      }
      if (cur.level === 1 && !level) lastFall.set(gpio, port.now());
      if (cur.level !== (level ? 1 : 0)) set(gpio, { mode: 'output', level: level ? 1 : 0 });
    },
    digitalRead(gpio) {
      if (checkGpio(gpio)) {
        warnOnce(`bad${gpio}`, checkGpio(gpio));
        return 0;
      }
      const v = port.voltage(gpio);
      const cur = pins.get(gpio);
      // El buffer de entrada lee el pad: en una salida sin circuito conocido, su propio nivel.
      if (!Number.isFinite(v) && cur?.mode === 'output') return cur.level;
      const prev = lastRead.get(gpio) ?? 0;
      let r = prev;
      if (v >= VIH) r = 1;
      else if (v <= VIL) r = 0;
      else if (Number.isFinite(v))
        warnOnce(`undef${gpio}`, `GPIO${gpio}: ${v.toFixed(2)} V está entre VIL (0,83 V) y VIH (2,48 V): el nivel lógico no está definido.`);
      lastRead.set(gpio, r);
      return r;
    },
    adcCheck(gpio) {
      const err = checkGpio(gpio);
      if (err) return err;
      if (!ADC1_PINS.has(gpio) && !ADC2_PINS.has(gpio)) return `GPIO${gpio} no tiene ADC. Use GPIO32–39 (ADC1) o 0, 2, 4, 12–15, 25–27 (ADC2).`;
      return '';
    },
    analogRead(gpio, bits, atten = 3) {
      const err = this.adcCheck(gpio);
      if (err) {
        warnOnce(`adc${gpio}`, err);
        return 0;
      }
      return adcRaw(port.voltage(gpio), bits, atten);
    },
    analogMilliVolts(gpio, atten = 3) {
      const err = this.adcCheck(gpio);
      if (err) {
        warnOnce(`adc${gpio}`, err);
        return 0;
      }
      return Math.round(adcCalibratedVolts(port.voltage(gpio), atten) * 1000);
    },
    pwm(gpio, freq, fraction) {
      const err = checkGpio(gpio);
      if (err) return err;
      if (INPUT_ONLY.has(gpio)) return `GPIO${gpio} es solo entrada: no puede generar PWM.`;
      if (!(freq > 0) || freq > 40e6) return `Frecuencia PWM no válida: ${freq} Hz.`;
      warnUart(gpio);
      const duty = Math.min(1, Math.max(0, fraction));
      const cur = pins.get(gpio);
      if (cur?.mode !== 'pwm' || Math.abs(cur.duty - duty) > 1e-6 || cur.freq !== freq) set(gpio, { mode: 'pwm', duty, freq });
      return '';
    },
    pwmDetach(gpio) {
      if (pins.get(gpio)?.mode === 'pwm') set(gpio, { mode: 'output', level: 0 });
    },
    sleepUs: (us) => port.sleep(Math.max(0, us)),
    micros: () => port.now(),
    serialWrite: (text) => port.serialOut(text),
    serialAvailable: () => port.serialAvailable(),
    serialRead: () => port.serialRead(),

    uartInit(id, baud, tx, rx) {
      if (!(baud >= 300 && baud <= 5_000_000)) return `Velocidad no válida para UART${id}: ${baud} baudios.`;
      if (id === 0) {
        port.uartConfig(0, baud, 1, 3);
        return '';
      }
      if (id !== 1 && id !== 2) return `El ESP32 tiene UART0, UART1 y UART2; no UART${id}.`;
      const txPin = tx ?? UART_DEFAULT[id].tx;
      const rxPin = rx ?? UART_DEFAULT[id].rx;
      for (const [role, g] of [
        ['TX', txPin],
        ['RX', rxPin],
      ] as const) {
        const err = checkGpio(g);
        if (err)
          return id === 1 && tx === undefined
            ? 'UART1 usa por defecto GPIO9/10, unidos a la flash: indique tx y rx (p. ej. tx=4, rx=5).'
            : `${role} de UART${id}: ${err}`;
      }
      if (INPUT_ONLY.has(txPin)) return `TX de UART${id}: GPIO${txPin} es solo entrada.`;
      uarts.set(id, { baud, tx: txPin, rx: rxPin });
      // Línea en reposo: TX en ALTO; RX con pull-up interno.
      set(txPin, { mode: 'output', level: 1 });
      if (!INPUT_ONLY.has(rxPin)) set(rxPin, { mode: 'pullup' });
      port.uartConfig(id, baud, txPin, rxPin);
      return '';
    },
    uartWrite(id, bytes) {
      if (id === 0) {
        port.serialOut(new TextDecoder().decode(bytes));
        return '';
      }
      if (!uarts.has(id)) return `UART${id} no está inicializada.`;
      port.uartWrite(id, bytes);
      return '';
    },
    uartAvailable: (id) => (id === 0 ? port.serialAvailable() : port.uartAvailable(id)),
    uartRead: (id) => (id === 0 ? port.serialRead() : port.uartRead(id)),

    i2cInit(bus, sda = 21, scl = 22, freq = 400_000) {
      if (bus !== 0 && bus !== 1) return `El ESP32 tiene los buses I2C 0 y 1; no ${bus}.`;
      for (const [role, g] of [
        ['SDA', sda],
        ['SCL', scl],
      ] as const) {
        const err = checkGpio(g);
        if (err) return `${role}: ${err}`;
        if (INPUT_ONLY.has(g)) return `${role} en GPIO${g}: es solo entrada; I2C necesita pines bidireccionales.`;
      }
      if (!(freq > 0 && freq <= 1_000_000)) return `Frecuencia I2C no válida: ${freq} Hz.`;
      buses.set(bus, { sda, scl });
      // Líneas en colector abierto con pull-up interno (los módulos suelen añadir el suyo).
      set(sda, { mode: 'pullup' });
      set(scl, { mode: 'pullup' });
      return '';
    },
    i2cScan(bus) {
      return [...new Set(reachable(bus).map((d) => d.address))].sort((a, b) => a - b);
    },
    i2cWrite(bus, addr, bytes) {
      const d = reachable(bus).find((x) => x.address === addr);
      if (!d) return false;
      const ok = deviceFor(d.id, d.kind).write(bytes, port.now());
      publishDisplays();
      return ok;
    },
    i2cRead(bus, addr, n) {
      const d = reachable(bus).find((x) => x.address === addr);
      if (!d) return null;
      return deviceFor(d.id, d.kind).read(n, port.now());
    },
    dhtRead(gpio, kind) {
      const snap = port.peripherals();
      const s = snap.dht.find((x) => x.gpios.includes(gpio));
      if (!s) return `No hay ningún sensor DHT en GPIO${gpio} (ETIMEDOUT).`;
      if (!s.powered) return `El ${s.kind.toUpperCase()} en GPIO${gpio} no tiene alimentación (ETIMEDOUT).`;
      if (s.kind !== kind)
        warnOnce(
          `dhtkind${gpio}`,
          `En GPIO${gpio} hay un ${s.kind.toUpperCase()} pero el programa lo lee como ${kind.toUpperCase()}: los datos no tendrán sentido.`,
        );
      // La transacción del DHT dura ~5 ms.
      port.sleep(5000);
      return dhtReading(s.kind, snap.env);
    },
    pulseIn(gpio, level, timeoutUs) {
      const snap = port.peripherals();
      const sonar = snap.sonar.find((s) => s.echo.includes(gpio));
      if (!sonar || !sonar.powered || level !== 1) {
        port.sleep(timeoutUs);
        return -2;
      }
      const trigFell = sonar.trig.map((t) => lastFall.get(t) ?? -Infinity).reduce((a, b) => Math.max(a, b), -Infinity);
      // El módulo responde a un disparo reciente (pulso en TRIG de al menos 10 µs).
      if (port.now() - trigFell > 60_000) {
        port.sleep(timeoutUs);
        return -2;
      }
      const echo = sonarEchoUs(sonar.distanceCm, snap.env.temperature);
      port.sleep(450); // ráfaga de 8 ciclos a 40 kHz antes de subir ECHO
      if (echo === null) {
        port.sleep(Math.min(timeoutUs, 38_000));
        return -1;
      }
      if (echo > timeoutUs) {
        port.sleep(timeoutUs);
        return -1;
      }
      port.sleep(echo);
      return Math.round(echo);
    },
    pins: () => pins,
  };
}
