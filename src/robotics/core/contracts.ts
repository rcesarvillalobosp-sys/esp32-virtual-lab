/**
 * Contratos del núcleo de inteligencia robótica: lo único que el núcleo sabe de un robot.
 *
 * El núcleo (percepción, mapas, navegación, decisiones, misiones) trabaja con estos tipos y nunca
 * importa nada de una plataforma concreta (hexápodo, híbrido con ruedas u orugas…) ni del motor
 * físico. Cada plataforma implementa `RobotPlatform`.
 *
 * Marco del cuerpo (todas las plataformas): x hacia delante, y hacia arriba, z hacia la derecha.
 * Unidades SI: m, s, rad, kg.
 */

export type Vec3 = { x: number; y: number; z: number };
export type Quat = { x: number; y: number; z: number; w: number };

/* ───────────── Sensores ───────────── */

export type SensorKind = 'ultrasonic' | 'tof' | 'imu' | 'lidar2d' | 'lidar3d' | 'camera-rgb' | 'camera-depth' | 'contact' | 'encoder' | 'gas';

/**
 * Para qué usa el núcleo un sensor. Así la percepción encuentra «el sensor de suelo» o «los sensores
 * de obstáculos» sin saber en qué robot van.
 */
export type SensorRole = 'obstacle-left' | 'obstacle-right' | 'obstacle-front' | 'ground-ahead' | 'attitude' | 'contact' | 'mapping' | 'environment';

/** Un sensor declarado por la plataforma, con sus parámetros físicos. */
export interface SensorSpec {
  id: string;
  kind: SensorKind;
  role: SensorRole;
  /** Modelo comercial (HC-SR04, VL53L0X, MPU6050…). */
  model: string;
  /** Montaje en el marco del cuerpo: posición (m) y dirección de medida (unitaria), si la tiene. */
  mount: { position: Vec3; direction?: Vec3 };
  /** Campo de visión total (rad), si es un sensor de distancia. */
  fov?: number;
  /** Alcance (m). */
  range?: { min: number; max: number };
  /** Resolución de la medida (en sus unidades: m, rad…). */
  resolution?: number;
  /** Frecuencia de medida (Hz). */
  rateHz: number;
  /** Ruido (desviación típica) y de qué depende, en texto: es documentación, no código. */
  noise: string;
  /** Zonas ciegas o limitaciones conocidas. */
  blindSpots?: string;
}

/** Una lectura de un sensor. Sin la verdad del simulador: solo lo que el sensor entrega. */
export type SensorReading =
  | { kind: 'range'; sensor: string; t: number; distance: number | null }
  | { kind: 'attitude'; sensor: string; t: number; orientation: Quat }
  | { kind: 'imu-raw'; sensor: string; t: number; accel: Vec3; gyro: Vec3 }
  | { kind: 'contact'; sensor: string; t: number; touching: boolean }
  | { kind: 'scalar'; sensor: string; t: number; value: number; unit: string };

/** Todas las lecturas de un instante. Es la ÚNICA entrada de la percepción del núcleo. */
export interface SensorFrame {
  t: number;
  readings: SensorReading[];
}

/* ───────────── Locomoción ───────────── */

/**
 * Un modo de locomoción declarado por la plataforma (hexápodo: «normal», «terreno difícil»;
 * híbrido G2: «ruedas», «patas», «orugas»…), con lo que se sabe de él.
 */
export interface LocomotionMode {
  id: string;
  label: string;
  /** Altura del cuerpo sobre el apoyo (m): importa para mirar por encima de un obstáculo. */
  bodyHeight: number;
  /** Velocidad de crucero recomendada (m/s). */
  cruiseSpeed: number;
  /**
   * Probabilidad de superar un obstáculo según la altura PERCIBIDA (m), aprendida de pruebas en
   * la física. null si aún no hay modelo para este modo.
   */
  success: ((perceivedHeight: number) => number) | null;
  /** Esfuerzo medio (0–1: fracción de actuadores saturados) medido en las pruebas. */
  effort: number;
}

/** Una capacidad física con su valor y de dónde sale (prueba, modelo, hoja de datos…). */
export interface Capability<T = number> {
  value: T | null;
  /** De dónde sale el valor: nunca un número sin fuente. null = desconocido. */
  source: string;
}

/**
 * Lo que la plataforma declara que puede hacer. La navegación y las decisiones lo consultan para
 * elegir rutas y modos sin saber qué robot es.
 */
export interface RobotCapabilities {
  platform: string;
  /** Obstáculo más alto que puede superar con algún modo (m). */
  maxObstacleHeight: Capability;
  /** Pendiente máxima (rad). */
  maxSlope: Capability;
  /** Ancho mínimo de paso (m). */
  minPassageWidth: Capability;
  /** Radio de giro (m): 0 si gira sobre sí mismo. */
  turnRadius: Capability;
  /** Velocidad máxima hacia delante (m/s). */
  maxSpeed: Capability;
  /** Si puede desplazarse de lado. */
  lateral: Capability<boolean>;
  /** Carga útil (kg). */
  payload: Capability;
  /** Si puede recuperarse de un vuelco. */
  selfRighting: Capability<boolean>;
  /** Consumo medio andando (W). */
  power: Capability;
  /** Distancia del centro del cuerpo a lo más adelantado que pisa (m): cuánto antes hay que decidir. */
  frontReach: Capability;
  modes: LocomotionMode[];
}

/** Lo que pide el núcleo a la locomoción: velocidad del cuerpo, modo y postura. */
export interface LocomotionCommand {
  /** Velocidad hacia delante y lateral (m/s) y de giro (rad/s, positiva a la izquierda). */
  vx: number;
  vy: number;
  turn: number;
  /** Id del modo (de `RobotCapabilities.modes`). */
  mode: string;
}

/**
 * Lo que la plataforma sabe de sí misma (no la verdad del simulador): modo activo y dónde cree
 * que está apoyada, calculado con sus propias órdenes y su cinemática.
 */
export interface LocomotionStatus {
  mode: string;
  /** Puntos de apoyo estimados (marco del cuerpo) y radio del elemento que apoya (pie, rueda…). */
  support: { points: Vec3[]; contactRadius: number };
  /** Diagnósticos de la locomoción (servo fuera de rango, orden imposible…). */
  faults: Diagnostic[];
}

export interface LocomotionController {
  capabilities(): RobotCapabilities;
  command(cmd: LocomotionCommand): void;
  status(): LocomotionStatus;
}

/* ───────────── Plataforma ───────────── */

/** Un robot completo visto por el núcleo: sus sensores declarados, sus lecturas y su locomoción. */
export interface RobotPlatform {
  id: string;
  sensors: SensorSpec[];
  /** Las lecturas de ahora. */
  read(): SensorFrame;
  locomotion: LocomotionController;
}

/* ───────────── Diagnóstico, objetivos, trayectorias y mapas ───────────── */

export interface Diagnostic {
  level: 'info' | 'aviso' | 'fallo';
  subsystem: string;
  message: string;
}

/** Un objetivo en el marco del mapa (m) con su motivo. */
export interface Goal {
  position: Vec3;
  reason: 'exploración' | 'misión' | 'retorno' | 'peligro';
}

/** Trayectoria: puntos del mapa con el modo de locomoción previsto en cada tramo. */
export interface Trajectory {
  points: { position: Vec3; mode: string }[];
  cost: number;
}

/** Una capa de mapa en cuadrícula (elevación, ocupación, transitabilidad…). */
export interface MapLayer {
  name: string;
  /** Tamaño de celda (m), origen y dimensiones en celdas. */
  resolution: number;
  origin: Vec3;
  width: number;
  height: number;
  /** Valores por celda; NaN = desconocido. */
  data: Float32Array;
  /** Incertidumbre por celda, si la hay. */
  uncertainty?: Float32Array;
}
