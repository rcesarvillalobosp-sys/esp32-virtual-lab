/**
 * Cosimulación del robot araña con su firmware real: el programa del ESP32 (Arduino C++ compilado
 * a WebAssembly) corre sobre la HAL del laboratorio y la física de Rapier avanza con el MISMO
 * reloj. Cada vez que el firmware espera (delay, delayMicroseconds, una lectura), la física avanza
 * exactamente ese tiempo. Así no hay deriva entre los dos y todo es reproducible.
 *
 * Cableado (como en el robot real):
 * - I2C en GPIO21 (SDA) y GPIO22 (SCL): PCA9685 0x40 (patas izquierdas), PCA9685 0x41 (patas
 *   derechas), MPU6050 0x68 y VL53L0X 0x29.
 * - Ojo izquierdo HC-SR04: TRIG GPIO5, ECHO GPIO18 (con divisor de 1 kΩ / 2 kΩ).
 * - Ojo derecho HC-SR04: TRIG GPIO17, ECHO GPIO19 (con divisor).
 *
 * Servos: el canal 3·pata + articulación de cada PCA9685 (patas 0–2 en 0x40, 3–5 en 0x41; cadera,
 * fémur y tibia). Un pulso de 1500 µs centra el servo; 500–2500 µs recorren 180°. Montaje: la
 * cadera y el fémur centrados en 0°, la tibia centrada en −90° (rodilla en ángulo recto). Sin
 * pulso, un servo analógico como el MG90S no hace fuerza: la pata queda suelta.
 */
import { runWasmSketch } from '../firmware/engines/wasmSketch';
import { createEsp32Hal, type IoPort } from '../firmware/esp32Hal';
import { EMPTY_SNAPSHOT, type PeripheralSnapshot, type RobotReadings } from '../firmware/peripherals';
import { DT, SpiderSim } from './world';

export const PINS = { sda: 21, scl: 22, trigL: 5, echoL: 18, trigR: 17, echoR: 19 } as const;
export const PCA_LEFT = 0x40;
export const PCA_RIGHT = 0x41;

/** Calibración de los servos: 1500 µs en el centro, 2000 µs por cada 180°; desfase de montaje por articulación. */
export const SERVO_CAL = { centerUs: 1500, usPerRad: 2000 / Math.PI, offset: [0, 0, -Math.PI / 2] } as const;

/** Ángulo de la articulación (rad) que da un pulso (µs), o NaN sin pulso (servo suelto). */
export function pulseToAngle(us: number | null, joint: number) {
  if (us == null || us < 400 || us > 2600) return NaN;
  return (us - SERVO_CAL.centerUs) / SERVO_CAL.usPerRad + SERVO_CAL.offset[joint];
}

export interface CosimOptions {
  /** Se llama tras cada paso de física (para dibujar o para medir). */
  onStep?: (sim: SpiderSim) => void;
  /** Se llama al avanzar el reloj, con los µs de simulación hechos: sirve para ir a tiempo real. */
  pace?: (simUs: number) => void;
  stdout?: (text: string) => void;
}

export class SpiderCosim {
  readonly sim: SpiderSim;
  /** Reloj común (µs): el del firmware y el de la física. */
  private t = 0;
  private physUs = 0;
  private cache: { at: number; snap: PeripheralSnapshot } | null = null;
  /** Último ancho de pulso de cada canal de cada PCA9685 (para enseñarlo). */
  readonly pulses: Record<string, (number | null)[]> = { 'pca-izq': Array(16).fill(null), 'pca-der': Array(16).fill(null) };
  /** Salida de la consola serie. */
  serial = '';
  stopped = false;

  constructor(
    start: { x: number; z: number; yaw?: number; seed?: number },
    private opts: CosimOptions = {},
  ) {
    this.sim = new SpiderSim(start);
    // Sin pulso todavía: todos los servos sueltos hasta que el firmware configure los PCA9685.
    this.sim.external = Array.from({ length: 6 }, () => [NaN, NaN, NaN]);
  }

  get seconds() {
    return this.t / 1e6;
  }

  /** Avanza el reloj común; la física da los pasos de 1/240 s que quepan. */
  private advance(us: number) {
    this.t += us;
    const step = DT * 1e6;
    while (this.physUs + step <= this.t) {
      this.sim.step();
      this.physUs += step;
      this.opts.onStep?.(this.sim);
    }
    this.opts.pace?.(this.t);
  }

  /** Lo que ven los periféricos ahora (se recalcula una vez por paso de física). */
  private snapshot(): PeripheralSnapshot {
    if (this.cache && this.cache.at === this.physUs) return this.cache.snap;
    const [l, r] = this.sim.eyeDistances();
    const bus = { sda: [PINS.sda], scl: [PINS.scl], powered: true };
    const robot: RobotReadings = this.sim.readings();
    const snap: PeripheralSnapshot = {
      ...EMPTY_SNAPSHOT,
      i2c: [
        { id: 'pca-izq', kind: 'pca9685', address: PCA_LEFT, ...bus },
        { id: 'pca-der', kind: 'pca9685', address: PCA_RIGHT, ...bus },
        { id: 'imu', kind: 'mpu6050', address: 0x68, ...bus },
        { id: 'laser', kind: 'vl53l0x', address: 0x29, ...bus },
      ],
      // Sin eco (más de 4 m o nada delante): una distancia fuera del rango del sensor.
      sonar: [
        { id: 'ojo-izq', trig: [PINS.trigL], echo: [PINS.echoL], powered: true, distanceCm: l ?? 999 },
        { id: 'ojo-der', trig: [PINS.trigR], echo: [PINS.echoR], powered: true, distanceCm: r ?? 999 },
      ],
      robot,
    };
    this.cache = { at: this.physUs, snap };
    return snap;
  }

  /** Pulsos de un PCA9685 → ángulos de los servos de sus tres patas. */
  private pwm(id: string, pulses: (number | null)[]) {
    this.pulses[id] = pulses;
    const first = id === 'pca-izq' ? 0 : 3;
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) this.sim.external![first + j][k] = pulseToAngle(pulses[3 * j + k], k);
  }

  port(): IoPort {
    return {
      voltage: () => NaN,
      setPin: () => {},
      // Cada llamada a la HAL cuesta 2 µs de CPU: el tiempo avanza aunque el programa no espere.
      sleep: (us) => this.advance(Math.max(0, us)),
      now: () => {
        this.advance(2);
        return this.t;
      },
      serialOut: (s) => {
        this.serial += s;
        if (this.serial.length > 20_000) this.serial = this.serial.slice(-10_000);
        this.opts.stdout?.(s);
      },
      serialAvailable: () => 0,
      serialRead: () => -1,
      warn: (s) => this.opts.stdout?.(`[aviso] ${s}\n`),
      uartConfig: () => {},
      uartWrite: () => {},
      uartAvailable: () => 0,
      uartRead: () => -1,
      peripherals: () => this.snapshot(),
      display: () => {},
      pwm: (id, p) => this.pwm(id, p),
    };
  }

  /** Ejecuta el firmware hasta `maxSeconds` de simulación (o hasta `stop()`). */
  run(wasm: Uint8Array, maxSeconds = Infinity) {
    const hal = createEsp32Hal(this.port());
    return runWasmSketch(wasm, hal, {
      stdout: (s) => this.port().serialOut(s),
      shouldStop: () => this.stopped || this.seconds >= maxSeconds,
    });
  }

  stop() {
    this.stopped = true;
  }
}
