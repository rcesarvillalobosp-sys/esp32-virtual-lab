/**
 * Adaptación de cada pata al terreno con los microinterruptores de los pies (control
 * independiente de cada pata, a 50 Hz, como lo haría el ESP32).
 *
 * - En el aire, al bajar: si el interruptor se cierra antes de tiempo (una piedra, un escalón de
 *   subida), la pata se queda a esa altura: «aterriza» ahí.
 * - Al empezar el apoyo sin tocar nada (un hueco, un escalón de bajada): sigue bajando a 30 cm/s
 *   hasta encontrar suelo o llegar a 4 cm por debajo de lo normal.
 * - Si llega al límite sin tocar suelo, es una **pérdida de apoyo** (un hueco más hondo de lo que
 *   alcanza la pata).
 * - Las alturas de los pies son relativas entre sí: su media se va restando (0,5 s). Si todos
 *   bajan (al bajar un escalón), la media vuelve a cero y el cuerpo queda a su altura normal
 *   sobre el suelo nuevo; si solo baja uno, ese pie se estira y el cuerpo sigue nivelado. Sin
 *   esto, un error pequeño y repetido (tocar una décima antes) se acumulaba ciclo a ciclo.
 *
 * Solo usa lo que el robot tiene: los interruptores, la fase de la marcha y sus propias órdenes.
 */
import type { V3 } from './spider';

/** Cuánto puede bajar una pata buscando suelo (m) y cuánto subir al aterrizar antes (m). */
export const REACH_DOWN = 0.04;
export const REACH_UP = 0.05;
/** Velocidad a la que baja buscando suelo (m/s). */
const SEARCH_SPEED = 0.3;
/** Tiempo de filtrado del cuerpo (s). */
const BODY_TAU = 0.5;

export class LegAdaptation {
  /** Altura del suelo bajo cada pie respecto a lo normal (m): + más alto, − más bajo. */
  readonly offset = [0, 0, 0, 0, 0, 0];
  /** Si cada pie ya ha encontrado suelo en este apoyo. */
  readonly landed = [true, true, true, true, true, true];
  /** Segundos que cada pata lleva apoyando en el límite sin tocar suelo. */
  readonly lossTime = [0, 0, 0, 0, 0, 0];
  /** Cuánto ha seguido el cuerpo al terreno en total (m, + = ha subido): la media que se ha ido restando. */
  bodyShift = 0;
  private wasStance = [true, true, true, true, true, true];
  /** Si el pie se ha separado del suelo en este vuelo (el interruptor se abrió). */
  private airborne = [false, false, false, false, false, false];

  /**
   * Corrige el objetivo de un pie. `target` es el de la marcha (con el arco de vuelo), `nominalY`
   * la altura normal del pie apoyado, `stance` si la pata está en su fase de apoyo, `descending`
   * si en el vuelo ya está bajando, y `contact` el interruptor del pie.
   */
  apply(leg: number, target: V3, nominalY: number, stance: boolean, descending: boolean, contact: boolean, dt: number): V3 {
    if (!stance && this.wasStance[leg]) {
      this.landed[leg] = false; // empieza el vuelo
      this.airborne[leg] = false;
    }
    this.wasStance[leg] = stance;
    const lift = target.y - nominalY; // lo que sube el arco de vuelo ahora
    if (!stance) {
      if (!contact) this.airborne[leg] = true;
      // Solo aterriza si de verdad despegó: al arrancar desde parado, un pie «en vuelo» con el
      // arco a cero sigue tocando el suelo y no es un aterrizaje.
      if (!this.landed[leg] && this.airborne[leg] && descending && contact) {
        // Toca antes de acabar de bajar: el suelo está aquí.
        this.landed[leg] = true;
        this.offset[leg] = Math.min(REACH_UP, this.offset[leg] + lift);
      }
      this.lossTime[leg] = 0;
    } else if (!this.landed[leg]) {
      if (contact) this.landed[leg] = true;
      else {
        this.offset[leg] = Math.max(-REACH_DOWN, this.offset[leg] - SEARCH_SPEED * dt);
        if (this.offset[leg] <= -REACH_DOWN + 1e-6) this.lossTime[leg] += dt;
      }
    } else this.lossTime[leg] = 0;
    const y = this.landed[leg] ? nominalY + this.offset[leg] : target.y + this.offset[leg];
    return { x: target.x, y, z: target.z };
  }

  /** Tras corregir las seis patas: se resta poco a poco la parte común (el cuerpo sigue al terreno). */
  updateBody(dt: number) {
    // Solo las patas que han encontrado suelo: las que buscan (un hueco) no se tocan, para que
    // puedan llegar a su límite y declarar la pérdida de apoyo.
    const ground = this.offset.filter((_, i) => this.landed[i]);
    if (!ground.length) return;
    const mean = ground.reduce((a, b) => a + b, 0) / ground.length;
    const k = (dt / BODY_TAU) * mean;
    for (let i = 0; i < 6; i++) if (this.landed[i]) this.offset[i] = Math.max(-REACH_DOWN, Math.min(REACH_UP, this.offset[i] - k));
    this.bodyShift += k;
  }

  /**
   * Patas que han perdido el apoyo: más de 0,06 s en el límite sin tocar suelo. Con 30 cm/s, la
   * pata llega al límite en 0,13 s: cabe en el apoyo de 0,4 s del trípode.
   */
  supportLost() {
    return this.lossTime.map((t) => t > 0.06);
  }
}
