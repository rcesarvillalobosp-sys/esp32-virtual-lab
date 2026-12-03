/**
 * Periféricos digitales vistos desde el firmware. El hilo principal calcula qué módulos están
 * cableados a cada placa (y si tienen alimentación y GND común) y publica una "foto" en la
 * memoria compartida; el worker la usa para responder a I2C, DHT y pulsos de ultrasonidos.
 *
 * Los dispositivos I2C se emulan a nivel de registro/comando: el firmware habla con ellos con
 * bytes reales (el controlador SSD1306 envía su secuencia de inicialización y su GDDRAM).
 */
import type { Environment } from '../core/types';

export interface I2cDeviceInfo {
  id: string;
  kind: 'bh1750' | 'ssd1306' | 'pca9685' | 'mpu6050' | 'vl53l0x';
  address: number;
  /** GPIO de la placa unidos a SDA / SCL del módulo. */
  sda: number[];
  scl: number[];
  powered: boolean;
}

export interface DhtInfo {
  id: string;
  kind: 'dht22' | 'dht11';
  gpios: number[];
  powered: boolean;
}

export interface SonarInfo {
  id: string;
  trig: number[];
  echo: number[];
  powered: boolean;
  distanceCm: number;
}

export interface PeripheralSnapshot {
  env: Environment;
  /** Redes Wi-Fi visibles desde la placa (las calcula el hilo principal). */
  aps?: { ssid: string; rssi: number; channel: number; open: boolean }[];
  /** Enlace con el router al que está asociada la placa (para el CSI); ausente sin conexión. */
  csi?: { distance: number; rssi: number; channel: number };
  i2c: I2cDeviceInfo[];
  dht: DhtInfo[];
  sonar: SonarInfo[];
  /** Medidas de los sensores del robot araña (solo en la simulación del robot). */
  robot?: RobotReadings;
}

export const EMPTY_SNAPSHOT: PeripheralSnapshot = {
  env: { temperature: 22, humidity: 45, lux: 300, pressure: 1013.25 },
  i2c: [],
  dht: [],
  sonar: [],
};

/* ───────────────────────────── I2C ───────────────────────────── */

export interface I2cDevice {
  /** Escritura del maestro; devuelve false si el dispositivo no reconoce (NACK). */
  write(bytes: Uint8Array, now: number): boolean;
  read(n: number, now: number): Uint8Array;
}

/**
 * BH1750 (sensor de luz, I2C 0x23 / 0x5C). Comandos: 0x00 apagar, 0x01 encender, 0x07 reset,
 * 0x10/0x11/0x13 medida continua (alta, alta 2, baja resolución), 0x20/0x21/0x23 medida única.
 * La medida tarda 120 ms (16 ms en baja resolución); antes se lee el valor anterior.
 * Cuenta = lux × 1,2 (× 2,4 en modo alta resolución 2).
 */
export class Bh1750 implements I2cDevice {
  private on = false;
  private mode = 0;
  private readyAt = 0;
  private value = 0;
  private pending = 0;
  constructor(private lux: () => number) {}
  write(bytes: Uint8Array, now: number) {
    for (const c of bytes) {
      if (c === 0x00) this.on = false;
      else if (c === 0x01) this.on = true;
      else if (c === 0x07) this.value = 0;
      else if ([0x10, 0x11, 0x13, 0x20, 0x21, 0x23].includes(c)) {
        this.on = true;
        this.mode = c;
        this.readyAt = now + ((c & 0x03) === 3 ? 16_000 : 120_000);
        this.pending = this.measure();
      }
    }
    return true;
  }
  private measure() {
    const lux = Math.min(65535 / 1.2, Math.max(0, this.lux()));
    if ((this.mode & 0x03) === 1) return Math.min(65535, Math.round(lux * 2.4));
    if ((this.mode & 0x03) === 3) return Math.min(65535, Math.round((lux * 1.2) / 4) * 4);
    return Math.min(65535, Math.round(lux * 1.2));
  }
  read(n: number, now: number) {
    if (this.on && this.mode && now >= this.readyAt) {
      this.value = this.pending;
      if (this.mode & 0x10) {
        // continuo: prepara la siguiente medida
        this.pending = this.measure();
        this.readyAt = now + ((this.mode & 0x03) === 3 ? 16_000 : 120_000);
      } else this.mode = 0; // medida única: vuelve a reposo
    }
    const out = new Uint8Array(n);
    out[0] = this.value >> 8;
    if (n > 1) out[1] = this.value & 0xff;
    return out;
  }
}

/** Número de bytes de parámetros de cada comando del SSD1306. */
const SSD1306_ARGS: Record<number, number> = {
  0x20: 1,
  0x21: 2,
  0x22: 2,
  0x81: 1,
  0x8d: 1,
  0xa8: 1,
  0xd3: 1,
  0xd5: 1,
  0xd9: 1,
  0xda: 1,
  0xdb: 1,
  0x26: 6,
  0x27: 6,
  0x29: 5,
  0x2a: 5,
  0xa3: 2,
};

export interface DisplayFrame {
  width: number;
  height: number;
  /** GDDRAM: páginas de 8 filas, un byte por columna (bit 0 = fila superior). */
  ram: Uint8Array;
  on: boolean;
  inverse: boolean;
  contrast: number;
  chargePump: boolean;
  flipX: boolean;
  flipY: boolean;
}

/**
 * Controlador de pantalla OLED SSD1306 (I2C 0x3C/0x3D). Interpreta el byte de control
 * (0x00 comandos, 0x40 datos, bit Co) y los comandos de direccionamiento horizontal, vertical y
 * de página. Sin la bomba de carga activada (0x8D 0x14) la pantalla no se ilumina, como la real.
 */
export class Ssd1306 implements I2cDevice {
  readonly frame: DisplayFrame;
  private addrMode = 2;
  private col = 0;
  private page = 0;
  private colStart = 0;
  private colEnd = 127;
  private pageStart = 0;
  private pageEnd = 7;
  private cmd: number[] = [];
  dirty = true;
  constructor(width = 128, height = 64) {
    this.frame = {
      width,
      height,
      ram: new Uint8Array((width * height) / 8),
      on: false,
      inverse: false,
      contrast: 0x7f,
      chargePump: false,
      flipX: false,
      flipY: false,
    };
    this.pageEnd = height / 8 - 1;
    this.colEnd = width - 1;
  }
  write(bytes: Uint8Array) {
    let i = 0;
    while (i < bytes.length) {
      const control = bytes[i++];
      const isData = (control & 0x40) !== 0;
      const continuation = (control & 0x80) !== 0;
      if (continuation) {
        // un solo byte tras este control
        if (i < bytes.length) isData ? this.data(bytes[i++]) : this.command(bytes[i++]);
        continue;
      }
      while (i < bytes.length) isData ? this.data(bytes[i++]) : this.command(bytes[i++]);
    }
    return true;
  }
  read(n: number) {
    // Lectura de estado: bit 6 = pantalla apagada.
    const out = new Uint8Array(n);
    out[0] = this.frame.on ? 0x00 : 0x40;
    return out;
  }
  private command(b: number) {
    this.cmd.push(b);
    const op = this.cmd[0];
    const need = SSD1306_ARGS[op] ?? 0;
    if (this.cmd.length <= need) return;
    const a = this.cmd.slice(1);
    this.cmd = [];
    const f = this.frame;
    switch (true) {
      case op === 0xae:
        f.on = false;
        break;
      case op === 0xaf:
        f.on = true;
        break;
      case op === 0xa6:
        f.inverse = false;
        break;
      case op === 0xa7:
        f.inverse = true;
        break;
      case op === 0x81:
        f.contrast = a[0];
        break;
      case op === 0x8d:
        f.chargePump = (a[0] & 0x04) !== 0;
        break;
      case op === 0xa0:
        f.flipX = false;
        break;
      case op === 0xa1:
        f.flipX = true;
        break;
      case op === 0xc0:
        f.flipY = false;
        break;
      case op === 0xc8:
        f.flipY = true;
        break;
      case op === 0x20:
        this.addrMode = a[0] & 0x03;
        break;
      case op === 0x21:
        this.colStart = a[0] & 0x7f;
        this.colEnd = a[1] & 0x7f;
        this.col = this.colStart;
        break;
      case op === 0x22:
        this.pageStart = a[0] & 0x07;
        this.pageEnd = a[1] & 0x07;
        this.page = this.pageStart;
        break;
      case op >= 0xb0 && op <= 0xb7:
        this.page = op & 0x07;
        break;
      case op <= 0x0f:
        this.col = (this.col & 0xf0) | op;
        break;
      case op >= 0x10 && op <= 0x1f:
        this.col = (this.col & 0x0f) | ((op & 0x0f) << 4);
        break;
      default:
        break; // multiplexado, temporización, desplazamiento: sin efecto visible aquí
    }
    this.dirty = true;
  }
  private data(b: number) {
    const f = this.frame;
    const pages = f.height / 8;
    if (this.page < pages && this.col < f.width) f.ram[this.page * f.width + this.col] = b;
    this.dirty = true;
    if (this.addrMode === 0) {
      if (++this.col > this.colEnd) {
        this.col = this.colStart;
        if (++this.page > this.pageEnd) this.page = this.pageStart;
      }
    } else if (this.addrMode === 1) {
      if (++this.page > this.pageEnd) {
        this.page = this.pageStart;
        if (++this.col > this.colEnd) this.col = this.colStart;
      }
    } else if (this.col < 127) this.col++;
  }
}

/* ───────────────────── DHT y ultrasonidos (nivel de API) ───────────────────── */

/** Valores que entrega un DHT con su resolución real (DHT22: 0,1; DHT11: 1 y rango limitado). */
export function dhtReading(kind: 'dht22' | 'dht11', env: Environment) {
  if (kind === 'dht11') {
    return {
      temperature: Math.round(Math.min(50, Math.max(0, env.temperature))),
      humidity: Math.round(Math.min(90, Math.max(20, env.humidity))),
    };
  }
  return {
    temperature: Math.round(Math.min(80, Math.max(-40, env.temperature)) * 10) / 10,
    humidity: Math.round(Math.min(100, Math.max(0, env.humidity)) * 10) / 10,
  };
}

/** Velocidad del sonido en el aire (m/s) según la temperatura. */
export const soundSpeed = (tempC: number) => 331.3 + 0.606 * tempC;

/** Ancho del pulso de eco del HC-SR04 (µs) o null si no hay eco (fuera de 2–400 cm). */
export function sonarEchoUs(distanceCm: number, tempC: number): number | null {
  if (distanceCm < 2 || distanceCm > 400) return null;
  return ((2 * distanceCm) / 100 / soundSpeed(tempC)) * 1e6;
}

/* ───────────────────── Robot: PCA9685, MPU6050 y VL53L0X ───────────────────── */

/** Lo que miden los sensores del robot araña (lo publica la simulación física). */
export interface RobotReadings {
  /** Distancia del VL53L0X (mm) o null fuera de rango. */
  tofMm: number | null;
  /** Aceleración específica en los ejes del MPU6050 (g): X adelante, Y izquierda, Z arriba. */
  accel: [number, number, number];
  /** Velocidad angular en los ejes del MPU6050 (°/s). */
  gyro: [number, number, number];
  tempC: number;
}

/**
 * PCA9685: 16 salidas PWM de 12 bits por I2C (dirección 0x40 + A0…A5). Registros:
 * - MODE1 (0x00): reset 0x11; bit 4 SLEEP (el oscilador parado: sin salidas); bit 5 AI
 *   (autoincremento del puntero de registro).
 * - PRE_SCALE (0xFE): solo se puede escribir dormido; f = 25 MHz / (4096 · (PRE_SCALE + 1)).
 * - LEDn_ON_L/H, LEDn_OFF_L/H (0x06 + 4n): cuenta de encendido y apagado dentro del periodo
 *   (bit 4 de ON_H: siempre encendido; de OFF_H: siempre apagado). ALL_LED (0xFA…0xFD).
 * Cada escritura empieza por el puntero de registro; sin AI, todos los bytes van al mismo.
 */
export class Pca9685 implements I2cDevice {
  readonly regs = new Uint8Array(256);
  private ptr = 0;
  constructor(private onChange: (pulsesUs: (number | null)[]) => void) {
    this.regs[0x00] = 0x11;
    this.regs[0xfe] = 0x1e;
  }
  write(bytes: Uint8Array) {
    if (!bytes.length) return true;
    this.ptr = bytes[0];
    for (let i = 1; i < bytes.length; i++) {
      const r = this.ptr;
      const v = bytes[i];
      if (r === 0xfe) {
        if (this.regs[0x00] & 0x10) this.regs[0xfe] = Math.max(3, v); // mínimo 3 según la hoja de datos
      } else if (r >= 0xfa && r <= 0xfd) {
        this.regs[r] = v;
        for (let ch = 0; ch < 16; ch++) this.regs[0x06 + 4 * ch + (r - 0xfa)] = v;
      } else this.regs[r] = r === 0x00 ? v & 0x7f : v; // RESTART se borra al escribirlo
      if (this.regs[0x00] & 0x20) this.ptr = (this.ptr + 1) & 0xff;
    }
    this.onChange(this.pulses());
    return true;
  }
  read(n: number) {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = this.regs[this.ptr];
      if (this.regs[0x00] & 0x20) this.ptr = (this.ptr + 1) & 0xff;
    }
    return out;
  }
  /** Frecuencia del PWM (Hz) con el preescalador actual. */
  frequency() {
    return 25e6 / (4096 * (this.regs[0xfe] + 1));
  }
  /** Ancho de pulso de cada canal (µs), o null si no hay pulso (dormido, siempre apagado o encendido). */
  pulses(): (number | null)[] {
    if (this.regs[0x00] & 0x10) return Array(16).fill(null);
    const period = 1e6 / this.frequency();
    return Array.from({ length: 16 }, (_, ch) => {
      const b = 0x06 + 4 * ch;
      const onH = this.regs[b + 1];
      const offH = this.regs[b + 3];
      if (offH & 0x10 || onH & 0x10) return null;
      const on = this.regs[b] | ((onH & 0x0f) << 8);
      const off = this.regs[b + 2] | ((offH & 0x0f) << 8);
      const counts = (off - on + 4096) % 4096;
      return counts ? (counts / 4096) * period : null;
    });
  }
}

/**
 * MPU6050 (IMU de 6 ejes, I2C 0x68). Registros que se emulan:
 * - WHO_AM_I (0x75) = 0x68; PWR_MGMT_1 (0x6B): reset 0x40 (dormido, datos a 0), 0x00 despierto.
 * - GYRO_CONFIG (0x1B) y ACCEL_CONFIG (0x1C): fondo de escala en los bits 4:3 (±250…2000 °/s,
 *   ±2…16 g).
 * - Datos (0x3B…0x48): aceleración X, Y, Z, temperatura y giro X, Y, Z, 16 bits con signo,
 *   byte alto primero. Temperatura = cuenta / 340 + 36,53 °C. El puntero avanza solo al leer.
 */
export class Mpu6050 implements I2cDevice {
  private regs = new Uint8Array(128);
  private ptr = 0;
  constructor(private readings: () => RobotReadings | undefined) {
    this.regs[0x6b] = 0x40;
    this.regs[0x75] = 0x68;
  }
  write(bytes: Uint8Array) {
    if (!bytes.length) return true;
    this.ptr = bytes[0] & 0x7f;
    for (let i = 1; i < bytes.length; i++) {
      if (this.ptr !== 0x75) this.regs[this.ptr] = bytes[i];
      this.ptr = (this.ptr + 1) & 0x7f;
    }
    return true;
  }
  /** Copia la medida actual a los registros de datos (el MPU los renueva a su frecuencia de muestreo). */
  private sample() {
    const r = this.readings();
    const asleep = (this.regs[0x6b] & 0x40) !== 0;
    const aLsb = 16384 / 2 ** ((this.regs[0x1c] >> 3) & 3);
    const gLsb = 131 / 2 ** ((this.regs[0x1b] >> 3) & 3);
    const put = (reg: number, value: number) => {
      const x = asleep || !r ? 0 : Math.max(-32768, Math.min(32767, Math.round(value)));
      this.regs[reg] = (x >> 8) & 0xff;
      this.regs[reg + 1] = x & 0xff;
    };
    for (let k = 0; k < 3; k++) put(0x3b + 2 * k, (r?.accel[k] ?? 0) * aLsb);
    put(0x41, ((r?.tempC ?? 25) - 36.53) * 340);
    for (let k = 0; k < 3; k++) put(0x43 + 2 * k, (r?.gyro[k] ?? 0) * gLsb);
  }
  read(n: number) {
    if (this.ptr >= 0x3b && this.ptr <= 0x48) this.sample();
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = this.regs[this.ptr];
      this.ptr = (this.ptr + 1) & 0x7f;
    }
    return out;
  }
}

/**
 * VL53L0X (telémetro láser de tiempo de vuelo, I2C 0x29). Se emula un subconjunto documentado de
 * sus registros, el de una medida simple:
 * - IDENTIFICATION_MODEL_ID (0xC0) = 0xEE.
 * - SYSRANGE_START (0x00): 0x01 lanza una medida; tarda 33 ms (presupuesto de tiempo por defecto).
 * - RESULT_INTERRUPT_STATUS (0x13): bits 2:0 ≠ 0 cuando hay medida lista.
 * - Distancia en mm en RESULT_RANGE_STATUS + 10 (0x1E alto, 0x1F bajo); 8190 fuera de rango.
 * - SYSTEM_INTERRUPT_CLEAR (0x0B): escribir 0x01 borra el aviso.
 * No se emulan la calibración de fábrica ni los registros de ajuste de la biblioteca de ST: aquí
 * basta con medir.
 */
export class Vl53l0x implements I2cDevice {
  private regs = new Uint8Array(256);
  private ptr = 0;
  private readyAt = Infinity;
  constructor(private readings: () => RobotReadings | undefined) {
    this.regs[0xc0] = 0xee;
    this.regs[0xc1] = 0xaa;
    this.regs[0xc2] = 0x10;
  }
  write(bytes: Uint8Array, now: number) {
    if (!bytes.length) return true;
    this.ptr = bytes[0];
    for (let i = 1; i < bytes.length; i++) {
      const r = this.ptr;
      const v = bytes[i];
      if (r === 0x00 && v & 0x01) {
        this.readyAt = now + 33_000;
        this.regs[0x13] = 0;
      } else if (r === 0x0b && v & 0x01) this.regs[0x13] = 0;
      else if (r < 0xc0) this.regs[r] = v;
      this.ptr = (this.ptr + 1) & 0xff;
    }
    return true;
  }
  read(n: number, now: number) {
    if (now >= this.readyAt) {
      this.readyAt = Infinity;
      const mm = this.readings()?.tofMm;
      const d = mm == null ? 8190 : Math.max(0, Math.min(8190, Math.round(mm)));
      this.regs[0x1e] = d >> 8;
      this.regs[0x1f] = d & 0xff;
      this.regs[0x14] = mm == null ? 0x0e << 3 : 0x0b << 3; // estado: 11 = válida, 14 = fuera de rango
      this.regs[0x13] = 0x04;
    }
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = this.regs[this.ptr];
      this.ptr = (this.ptr + 1) & 0xff;
    }
    return out;
  }
}
