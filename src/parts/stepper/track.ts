/**
 * Seguimiento del rotor de un motor paso a paso unipolar (28BYJ-48) a partir de qué bobinas
 * están energizadas y cuándo. Función pura: la usa el gestor de firmware con los eventos de GPIO
 * marcados con su instante (µs), así no se pierden pasos aunque lleguen en lotes.
 *
 * Modelo: cada bobina (A, B, C, D = IN1…IN4) crea un campo en un ángulo eléctrico de 0°, 90°,
 * 180° y 270°. El rotor se alinea con la suma de los campos activos: una bobina → múltiplos de
 * 90°, dos contiguas → 45° intermedios (medio paso). El rotor sigue al campo si está a ±90°
 * eléctricos de él y ha pasado el tiempo mínimo; si no, se cuenta un paso perdido.
 */

/** Medios pasos por vuelta del eje de salida: 64 por vuelta del rotor × reductora 63,684:1. */
export const HALF_STEPS_PER_REV = 64 * 63.68395;
/** Tiempo mínimo entre medios pasos que sigue el motor a 5 V (≈ 830 medios pasos/s ≈ 12 rpm). */
export const MIN_HALF_STEP_US = 1200;

export interface StepperState {
  /** Medios pasos acumulados (con signo). */
  halfSteps: number;
  missed: number;
  /** Posición eléctrica del rotor (grados, 0–360) o null si aún no se ha excitado. */
  field: number | null;
  lastStepT: number;
  coils: [boolean, boolean, boolean, boolean];
  /** Último instante procesado (µs) y velocidad estimada (rpm del eje). */
  t: number;
  rpm: number;
}

export const newStepper = (): StepperState => ({ halfSteps: 0, missed: 0, field: null, lastStepT: -Infinity, coils: [false, false, false, false], t: 0, rpm: 0 });

/** Ángulo del campo para un patrón de bobinas, o null si se anula. */
export function fieldAngle(coils: readonly boolean[]): number | null {
  let x = 0;
  let y = 0;
  coils.forEach((on, k) => {
    if (!on) return;
    x += Math.cos((k * Math.PI) / 2);
    y += Math.sin((k * Math.PI) / 2);
  });
  if (Math.hypot(x, y) < 1e-9) return null;
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Aplica el nuevo estado de las bobinas en el instante t (µs). `field` es la posición eléctrica
 * del rotor: solo sigue a un campo que esté a ±90° (dentro de su zona de atracción) y si ha
 * pasado el tiempo mínimo por medio paso; si el campo se adelanta más, el rotor pierde el
 * sincronismo y se queda vibrando en su sitio, como el motor real.
 */
export function applyCoils(s: StepperState, coils: [boolean, boolean, boolean, boolean], t: number) {
  s.coils = coils;
  const f = fieldAngle(coils);
  if (f === null) return; // sin campo: el rotor queda libre (en el modelo, quieto)
  if (s.field === null) {
    s.field = f; // primera excitación: el rotor se alinea
    return;
  }
  let d = f - s.field;
  d = ((d + 540) % 360) - 180;
  const steps = Math.round(d / 45);
  if (!steps) return;
  if (Math.abs(d) > 90 + 1e-6 || t - s.lastStepT < MIN_HALF_STEP_US * Math.abs(steps)) {
    s.missed += 1;
    return;
  }
  const dtSteps = t - s.lastStepT;
  s.halfSteps += steps;
  s.rpm = Number.isFinite(dtSteps) ? ((steps / HALF_STEPS_PER_REV) * 60e6) / dtSteps : 0;
  s.lastStepT = t;
  s.field = f;
}

/** Ángulo del eje de salida (grados, sin envolver). */
export const shaftAngle = (s: StepperState) => (s.halfSteps * 360) / HALF_STEPS_PER_REV;
