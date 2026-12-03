/**
 * Robot araña hexápodo controlado por un ESP32: geometría, servos, cinemática inversa y marcha.
 *
 * Unidades SI (m, kg, s, rad). Marco del cuerpo: x hacia delante, y hacia arriba, z hacia la
 * derecha (las patas izquierdas tienen z < 0). Es la misma convención que three.js (y arriba), así
 * que lo que calcula este módulo se dibuja sin conversiones.
 *
 * Hardware que representa (un hexápodo de hobby típico):
 * - 18 servos MG90S (3 por pata: cadera, fémur y tibia), 13,4 g, 2,2 kg·cm a 6 V, 0,08–0,1 s/60°.
 * - 2 controladores PCA9685 por I2C (16 canales PWM cada uno, 50 Hz): el ESP32 les manda el ángulo
 *   de cada servo 50 veces por segundo.
 * - ESP32 DevKit, batería LiPo 2S (7,4 V) con regulador de 6 V para los servos.
 * - «Ojos»: dos HC-SR04 delante (2–400 cm, cono de 15°), girados ±10° hacia los lados.
 */

/* ───────────── Constantes físicas ───────────── */

export const G = 9.81;

/** Servo MG90S: par máximo (N·m), velocidad máxima (rad/s) y rigidez del lazo de posición. */
export const SERVO = {
  /** 2,2 kg·cm a 6 V = 0,216 N·m. */
  torque: 2.2 * G * 0.01,
  /** 0,1 s/60° a 4,8 V (más lento que a 6 V, para no ser optimistas) = 10,5 rad/s. */
  speed: Math.PI / 3 / 0.1,
  /**
   * Rigidez del lazo de posición (N·m/rad): con ≈ 5° de error ya da el par máximo, como un servo
   * analógico de hobby. Amortiguamiento (N·m·s/rad).
   */
  stiffness: 8,
  damping: 0.05,
  mass: 0.0134,
  /** Frecuencia a la que el PCA9685 renueva el pulso (Hz): el ángulo pedido cambia a saltos de 20 ms. */
  pwmHz: 50,
} as const;

/** Longitudes de cada pata (m): cadera (coxa), fémur y tibia. */
export const LEG = { coxa: 0.03, femur: 0.06, tibia: 0.09, footRadius: 0.008 } as const;

/** Masas (kg). Cada segmento lleva su servo; el cuerpo lleva el ESP32, los PCA9685 y la batería. */
export const MASS = {
  /** Chasis 120 g + ESP32 10 g + 2 PCA9685 18 g + LiPo 2S 1000 mAh 65 g + regulador 10 g + 2 HC-SR04 17 g. */
  body: 0.24,
  coxa: 0.006 + SERVO.mass,
  femur: 0.008 + SERVO.mass,
  tibia: 0.01,
} as const;

export const BODY = { length: 0.18, width: 0.11, height: 0.035 } as const;

export const LEG_NAMES = ['Delantera izq.', 'Media izq.', 'Trasera izq.', 'Delantera der.', 'Media der.', 'Trasera der.'] as const;

/** Anclaje de cada pata en el cuerpo (x, z) y su orientación de reposo (ángulo de guiñada, rad). */
export const MOUNTS = (
  [
    [0.075, -0.05],
    [0.0, -0.06],
    [-0.075, -0.05],
    [0.075, 0.05],
    [0.0, 0.06],
    [-0.075, 0.05],
  ] as const
).map(([x, z]) => ({ x, z, yaw: Math.atan2(-z, x) }));

/**
 * Dirección horizontal de una guiñada ψ. Es la convención de three.js: girar +x alrededor de +y
 * un ángulo ψ lo lleva a (cos ψ, 0, −sin ψ).
 */
export const dir = (yaw: number) => ({ x: Math.cos(yaw), z: -Math.sin(yaw) });

/** Ángulos de los tres servos de una pata (rad): cadera respecto a su reposo, fémur y tibia. */
export interface LegAngles {
  coxa: number;
  femur: number;
  tibia: number;
}

export type V3 = { x: number; y: number; z: number };

/* ───────────── Cinemática ───────────── */

/** Cinemática directa: posición del pie en el marco del cuerpo para unos ángulos. */
export function forwardLeg(leg: number, a: LegAngles): V3 {
  const m = MOUNTS[leg];
  const d = dir(m.yaw + a.coxa);
  const reach = LEG.coxa + LEG.femur * Math.cos(a.femur) + LEG.tibia * Math.cos(a.femur + a.tibia);
  const y = LEG.femur * Math.sin(a.femur) + LEG.tibia * Math.sin(a.femur + a.tibia);
  return { x: m.x + d.x * reach, y, z: m.z + d.z * reach };
}

/**
 * Cinemática inversa de una pata de 3 grados de libertad: ángulos para poner el pie en `p`
 * (marco del cuerpo). La cadera apunta al pie; fémur y tibia resuelven el triángulo (rodilla
 * arriba). Si el pie queda fuera de alcance, se estira hacia él. Devuelve también si llega.
 */
export function inverseLeg(leg: number, p: V3): LegAngles & { reachable: boolean } {
  const m = MOUNTS[leg];
  const dx = p.x - m.x,
    dz = p.z - m.z;
  const yaw = Math.atan2(-dz, dx);
  const coxa = wrap(yaw - m.yaw);
  const r = Math.hypot(dx, dz) - LEG.coxa;
  const h = p.y;
  let D = Math.hypot(r, h);
  const max = LEG.femur + LEG.tibia - 1e-4,
    min = Math.abs(LEG.femur - LEG.tibia) + 1e-4;
  const reachable = D <= max && D >= min;
  D = Math.min(max, Math.max(min, D));
  const a1 = Math.atan2(h, r);
  const a2 = Math.acos(clamp((LEG.femur ** 2 + D ** 2 - LEG.tibia ** 2) / (2 * LEG.femur * D), -1, 1));
  const knee = Math.acos(clamp((LEG.femur ** 2 + LEG.tibia ** 2 - D ** 2) / (2 * LEG.femur * LEG.tibia), -1, 1));
  return { coxa, femur: a1 + a2, tibia: -(Math.PI - knee), reachable };
}

/** Recorrido de cada servo (rad), como el tope mecánico del MG90S montado en la pata. */
export const LIMITS = {
  coxa: [-1.3, 1.3],
  femur: [-1.45, 1.45],
  tibia: [-2.8, 0],
} as const;

/* ───────────── Marcha ───────────── */

/** Grupos de la marcha en trípode: tres patas en el aire mientras las otras tres sostienen. */
export const TRIPOD = [0, 4, 2] as const;

/**
 * Patrones de marcha (orden en que despegan las patas). Cada pata pasa una fracción `duty` del
 * ciclo apoyada y el resto en el aire; `swingStart[pata]` es el instante del ciclo en que despega.
 * Patas: 0 delantera izq., 1 media izq., 2 trasera izq., 3 delantera der., 4 media der., 5 trasera der.
 *
 * - Trípode (duty 1/2): tres patas en el aire a la vez. La más rápida y la menos estable.
 * - Ondulada (ripple, duty 2/3): dos en el aire; cada lado despega de atrás adelante y los lados
 *   van desfasados medio ciclo.
 * - Onda (wave, duty 5/6): una sola en el aire, de atrás adelante y lado a lado. La más estable y
 *   la más lenta.
 *
 * Con más patas apoyadas, cada pie pasa más tiempo empujando: para no salirse del alcance, el
 * ciclo se alarga (`periodScale`) y la velocidad recomendada baja (`cruise`).
 */
export const PATTERNS = {
  tripode: { label: 'Trípode', duty: 0.5, periodScale: 1, cruise: 0.08, swingStart: [0.5, 0, 0.5, 0, 0.5, 0] },
  ondulada: { label: 'Ondulada (ripple)', duty: 2 / 3, periodScale: 1.25, cruise: 0.06, swingStart: [1 / 6, 5 / 6, 1 / 2, 2 / 3, 1 / 3, 0] },
  onda: { label: 'Onda (wave)', duty: 5 / 6, periodScale: 1.875, cruise: 0.04, swingStart: [5 / 6, 4 / 6, 3 / 6, 2 / 6, 1 / 6, 0] },
} as const;
export type PatternId = keyof typeof PATTERNS;

export interface GaitParams {
  /** Altura del cuerpo sobre los pies (m). */
  height: number;
  /** Separación horizontal del pie respecto a su anclaje (m). */
  spread: number;
  /** Altura a la que se levanta el pie en el aire (m). */
  lift: number;
  /** Duración de un ciclo del trípode (s); los otros patrones la alargan con `periodScale`. */
  period: number;
  /** Patrón de marcha (por defecto, trípode). */
  pattern?: PatternId;
}

/** Patrón de una marcha. */
export const patternOf = (g: GaitParams) => PATTERNS[g.pattern ?? 'tripode'];
/** Duración real del ciclo con su patrón (s). */
export const gaitPeriod = (g: GaitParams) => g.period * patternOf(g).periodScale;
/** Fase de una pata (0…1): por debajo de `duty` está apoyada. */
export function legPhase(leg: number, phase: number, g: GaitParams) {
  const pt = patternOf(g);
  return (phase + ((pt.duty - pt.swingStart[leg] + 1) % 1)) % 1;
}
/** Si la pata está en su fase de apoyo según el patrón (lo que el robot espera, no lo que pasa). */
export const inStance = (leg: number, phase: number, g: GaitParams) => legPhase(leg, phase, g) < patternOf(g).duty;

export const DEFAULT_GAIT: GaitParams = { height: 0.075, spread: 0.1, lift: 0.035, period: 0.8 };

/**
 * Modos de marcha (comprobado en `spider.test.ts`):
 * - «Normal» (pie a 3,5 cm) pasa el cable de 1,6 cm y sube un escalón de 3 cm; con el pie a
 *   1,5 cm se atasca en los dos.
 * - «Terreno difícil» sube el cuerpo a 9,5 cm y el pie a 5,5 cm: pasa además un bordillo de
 *   4,5 cm, donde la marcha normal se queda delante. Ninguno sube 6 cm. El precio: con el cuerpo
 *   alto los MG90S van más cerca del límite de su par.
 */
export const GAITS = {
  normal: { label: 'Normal', params: DEFAULT_GAIT },
  terreno: { label: 'Terreno difícil', params: { height: 0.095, spread: 0.09, lift: 0.055, period: 0.8 } as GaitParams },
} as const;
export type GaitMode = keyof typeof GAITS;

/**
 * Orden de movimiento: velocidad hacia delante (m/s; negativa = marcha atrás), lateral (m/s;
 * positiva = hacia la derecha, +z) y de giro (rad/s, positivo a la izquierda).
 */
export interface Command {
  vx: number;
  vy?: number;
  turn: number;
}

/** Posición neutra del pie (marco del cuerpo) con el cuerpo a la altura de la marcha. */
export function neutralFoot(leg: number, g: GaitParams): V3 {
  const m = MOUNTS[leg];
  const d = dir(m.yaw);
  return { x: m.x + d.x * g.spread, y: -g.height, z: m.z + d.z * g.spread };
}

/**
 * Posición del pie en el instante `phase` (0…1 del ciclo) con la orden `cmd`, para cualquier
 * patrón (trípode, ondulada, onda):
 * - apoyo (fracción `duty`): el pie se desplaza respecto al cuerpo al revés que la velocidad
 *   pedida, y es lo que empuja al robot (por rozamiento con el suelo);
 * - vuelo (el resto): vuelve por el aire con un arco de altura `lift`.
 * Marcha atrás (vx < 0) y lateral (vy) salen de lo mismo: el pie recorre el sentido contrario.
 * El giro se suma como la velocidad de cada pie al rotar el cuerpo alrededor de su centro.
 * Con el trípode, las cuentas son exactamente las de antes (duty 1/2, desfases 0 y 1/2).
 */
export function footTarget(leg: number, phase: number, cmd: Command, g: GaitParams): V3 {
  const n = neutralFoot(leg, g);
  const pt = patternOf(g);
  const duty = pt.duty;
  const ph = legPhase(leg, phase, g);
  // Velocidad del cuerpo en este pie: v + ω × r, con ω = (0, turn, 0) y r = (x, 0, z):
  // ω × r = (turn·z, 0, −turn·x). El pie apoyado está quieto en el suelo, así que respecto al
  // cuerpo recorre lo contrario. turn > 0 = giro a la izquierda (alrededor de +y).
  const vx = cmd.vx + cmd.turn * n.z;
  const vz = (cmd.vy ?? 0) - cmd.turn * n.x;
  const stance = gaitPeriod(g) * duty;
  const sx = vx * stance,
    sz = vz * stance; // recorrido del pie en una fase de apoyo
  if (ph < duty) {
    // apoyo: de +s/2 a −s/2
    const u = ph / duty;
    return { x: n.x + sx * (0.5 - u), y: n.y, z: n.z + sz * (0.5 - u) };
  }
  // vuelo: de −s/2 a +s/2. Perfil en trapecio: sube en el primer 25 %, avanza arriba y baja en el
  // último 25 %. Con un arco senoidal el pie avanza mientras baja y choca con el canto de un
  // escalón; así lo pasa por encima.
  const u = (ph - duty) / (1 - duty);
  const moving = Math.hypot(sx, sz) > 1e-4 ? 1 : 0;
  const up = smooth(Math.min(1, u / 0.25, (1 - u) / 0.25));
  const fwd = smooth(clamp((u - 0.2) / 0.6, 0, 1)) - 0.5;
  return { x: n.x + sx * fwd, y: n.y + moving * g.lift * up, z: n.z + sz * fwd };
}

/* ───────────── Utilidades ───────────── */

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Curva suave de 0 a 1 (sin saltos de velocidad al empezar y al acabar). */
export const smooth = (u: number) => {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
};
