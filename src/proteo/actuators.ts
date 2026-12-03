/**
 * Driver de cada actuador de Proteo, como el de un motor BLDC real en «modo impedancia»:
 *
 *   τ = kp·(q* − q) + kd·(q̇* − q̇) + τff
 *
 * con q y q̇ del encoder de salida. Después el par se recorta a lo que da el motor:
 * - **Traccionando** (par y velocidad del mismo signo): el par disponible cae en línea recta con
 *   la velocidad, de `peak` parado a 0 en vacío (curva de un motor de continua con tensión fija).
 * - **Frenando** (signos opuestos, el motor regenera): hasta `peak`.
 *
 * El par recortado es el que se aplica a la física y el que se lee: no hay un «par ideal» aparte.
 */
import { ENCODER_RES, type ActuatorSpec, type JointSpec } from './model';
import { AMBIENT, thermalFactor, type MotorElectric } from './power';

/** Orden a un actuador. Posición, velocidad y par juntos, como en el modo de impedancia de los drivers. */
export interface ActuatorCommand {
  q: number;
  dq: number;
  tau: number;
  kp: number;
  kd: number;
  /** Límite de par configurado en el driver (N·m), por debajo del de la curva. Lo usa el control de tracción. */
  tauMax?: number;
}

/** Sin orden: el motor no hace par (la junta queda libre, solo con su rozamiento). */
export const FREE: ActuatorCommand = { q: 0, dq: 0, tau: 0, kp: 0, kd: 0 };

/**
 * Par máximo que puede dar el motor a la velocidad `omega` en el sentido de `tau`.
 * `speedScale`: tensión de la batería / nominal (la velocidad en vacío es proporcional a la
 * tensión). `thermal`: fracción del par por encima del continuo que deja la protección térmica.
 */
export function torqueLimit(a: ActuatorSpec, omega: number, tau: number, speedScale = 1, thermal = 1) {
  const peak = a.continuous + (a.peak - a.continuous) * thermal;
  if (tau * omega <= 0) return peak; // frenando o parado
  return peak * Math.max(0, 1 - Math.abs(omega) / (a.speed * speedScale));
}

/** Recorta un par a la curva del motor. */
export function clampTorque(a: ActuatorSpec, omega: number, tau: number, speedScale = 1, thermal = 1) {
  const lim = torqueLimit(a, omega, tau, speedScale, thermal);
  return Math.max(-lim, Math.min(lim, tau));
}

/** Estado de un actuador tal como lo ve el driver (encoder) y lo que hace. */
export interface ActuatorState {
  spec: JointSpec;
  /** Posición del encoder (rad, cuantizada a 14 bits; acumula vueltas en las juntas continuas). */
  q: number;
  /** Velocidad estimada del encoder (rad/s, derivada filtrada). */
  dq: number;
  /** Par aplicado (N·m) y si está recortado por la curva del motor. */
  tau: number;
  saturated: boolean;
  /** Corriente de fase equivalente (A): τ / (kt·N). */
  current: number;
  /** Potencia que pide al bus (W; negativa si regenera) y temperatura del bobinado (°C). */
  power: number;
  temp: number;
  command: ActuatorCommand;
}

/** Estado inicial de un actuador. */
export function newActuator(spec: JointSpec, q: number): ActuatorState {
  return { spec, q, dq: 0, tau: 0, saturated: false, current: 0, power: 0, temp: AMBIENT, command: { ...FREE } };
}

/** Cuantiza al paso del encoder. */
export const quantize = (q: number) => Math.round(q / ENCODER_RES) * ENCODER_RES;

/**
 * Lazo del driver para un paso de `dt`. `q` es el ángulo verdadero de la junta y `omega` su
 * velocidad verdadera (la curva par–velocidad depende de la velocidad real del rotor); el lazo usa
 * la lectura del encoder.
 */
export function driverStep(st: ActuatorState, a: ActuatorSpec, q: number, omega: number, dt: number, el?: MotorElectric, speedScale = 1) {
  const prev = st.q;
  st.q = quantize(q);
  // Derivada del encoder con un filtro de primer orden de ≈ 2 ms.
  const raw = (st.q - prev) / dt;
  const k = Math.min(1, dt / 0.002);
  st.dq += k * (raw - st.dq);
  const c = st.command;
  // Junta continua con anillo rozante (hombro): el driver va por el camino corto («modo módulo»).
  // Si no, tras dar una vuelta para levantarse, una orden absoluta lo haría desandarla entera (Fase 9).
  const e = c.q - st.q;
  const err = st.spec.slipRing ? Math.atan2(Math.sin(e), Math.cos(e)) : e;
  const want = c.kp * err + c.kd * (c.dq - st.dq) + c.tau;
  let tau = clampTorque(a, omega, want, speedScale, thermalFactor(st.temp));
  if (c.tauMax != null) tau = Math.max(-c.tauMax, Math.min(c.tauMax, tau));
  st.tau = tau;
  st.saturated = Math.abs(st.tau - want) > 1e-6;
  st.current = st.tau / (a.kt * a.ratio);
  if (el) {
    const loss = st.current * st.current * el.R;
    st.power = st.tau * omega + loss;
    st.temp += (dt * (loss - (st.temp - AMBIENT) / el.Rth)) / el.Cth;
  }
  return st.tau;
}
