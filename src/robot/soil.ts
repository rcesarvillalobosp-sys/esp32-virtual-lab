/**
 * Modelo aproximado de suelos blandos (arena, tierra suelta, barro, agua) para el hexápodo.
 *
 * Rapier solo simula cuerpos rígidos: no deforma materiales granulares. Este módulo añade, en
 * cada paso de física, la reacción del suelo sobre cada pie que se ha hundido bajo la superficie
 * VISUAL del material. Debajo hay un fondo duro (el colisionador de Rapier), a `maxDepth` de la
 * superficie.
 *
 * - **Presión y hundimiento** (estilo Bekker, simplificado): p = k · zⁿ. Con un pie esférico de
 *   radio r, el área de contacto a la profundidad z es A(z) = π(2rz − z²) (hasta z = r) y la
 *   fuerza es F = p·A. El pie se hunde hasta que esa fuerza sostiene su carga.
 * - **Descarga plástica**: el suelo no devuelve lo que se ha hundido. Al levantar el pie, la
 *   presión cae con una rigidez 10 veces mayor que la de carga (Bekker: se queda el hueco). Si
 *   no, el suelo empujaría el pie hacia arriba como un muelle y lo frenaría al despegar.
 * - **Amortiguamiento** vertical, para que el pie no rebote.
 * - **Tracción**: el suelo frena el deslizamiento del pie como un rozamiento de Coulomb, con μ del
 *   material, sin poder invertir la velocidad del pie en un paso.
 * - **Arrastre** (bulldozing): un pie hundido que avanza empuja material. Es una fuerza
 *   proporcional a la profundidad y a la velocidad: el barro frena mucho más que la arena.
 *
 * Los parámetros no salen de ensayos con este robot: están elegidos para que el pie de 8 mm, con
 * ≈ 1,8 N de carga (trípode), se hunda lo que se hundiría en cada material (arena ≈ 1 cm,
 * barro ≈ 2–3 cm). Comprobado en `terrain.test.ts`.
 */

export interface SoilModel {
  /** Rigidez del suelo k (Pa/mⁿ) y exponente n de la ley p = k·zⁿ. */
  k: number;
  n: number;
  /** Profundidad hasta el fondo duro (m). */
  maxDepth: number;
  /** Arrastre al avanzar hundido (N·s/m por metro de profundidad). */
  drag: number;
  /** Amortiguamiento vertical (N·s/m). */
  damping: number;
}

/** Masa efectiva con la que se limita el impulso tangencial de un paso (kg): la de la tibia y el pie, para no invertir su velocidad. */
const M_EFF = 0.012;
/**
 * Masa efectiva vertical para integrar el muelle del suelo de forma semi-implícita (kg): la parte
 * del robot que carga cada pie apoyado. El muelle es rígido y la tibia ligera: integrado de forma
 * explícita con pasos de 1/240 s, el pie rebotaba.
 */
const M_VERT = 0.06;

/** Área de contacto de un pie esférico de radio r hundido una profundidad z (m²). */
export function footArea(z: number, r: number) {
  if (z <= 0) return 0;
  return z >= r ? Math.PI * r * r : Math.PI * (2 * r * z - z * z);
}

/**
 * Impulso del suelo sobre un pie en un paso `dt`: vertical (hacia arriba) y horizontal (contra el
 * movimiento). `depth`: cuánto está el fondo del pie bajo la superficie; `v`: velocidad del pie.
 */
export function soilImpulse(depth: number, deepest: number, v: { x: number; y: number; z: number }, soil: SoilModel, mu: number, r: number, dt: number) {
  if (depth <= 0) return { x: 0, y: 0, z: 0, force: 0 };
  const z = Math.min(depth, soil.maxDepth + r);
  const zMax = Math.min(Math.max(deepest, depth), soil.maxDepth + r);
  // Rigidez local dF/dz (para el factor implícito) y fuerza: muelle del suelo + amortiguamiento.
  const area = footArea(z, r);
  const dA = z >= r ? 0 : Math.PI * (2 * r - 2 * z);
  let kEff = soil.k * (soil.n * Math.pow(z, soil.n - 1) * area + Math.pow(z, soil.n) * dA);
  // Carga (en lo más hondo alcanzado) o descarga plástica (más arriba: el hueco ya está hecho).
  let pressure = soil.k * Math.pow(z, soil.n);
  if (z < zMax - 1e-6) {
    const kU = 10 * soil.k * Math.pow(zMax, soil.n - 1);
    pressure = Math.max(0, soil.k * Math.pow(zMax, soil.n) - kU * (zMax - z));
    kEff = kU * area;
  }
  const implicit = 1 + (dt * soil.damping) / M_VERT + (dt * dt * kEff) / M_VERT;
  const fn = Math.max(0, (pressure * area + soil.damping * -v.y) / implicit);
  const vt = Math.hypot(v.x, v.z);
  let jx = 0, jz = 0;
  if (vt > 1e-6) {
    // Coulomb + arrastre, sin pasarse: como mucho, el impulso que pararía el pie en este paso.
    const ft = mu * fn + soil.drag * z * vt;
    const j = Math.min(ft * dt, M_EFF * vt);
    jx = (-v.x / vt) * j;
    jz = (-v.z / vt) * j;
  }
  return { x: jx, y: fn * dt, z: jz, force: fn };
}
