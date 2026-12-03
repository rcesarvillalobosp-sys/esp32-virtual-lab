import type { ErcIssue } from '../core/erc';
import type { Environment, Instance, Params } from '../core/types';
import type { Device, Element, SolutionView } from './mna';
import { saturationCurrent } from './mna';

/**
 * Contrato que implementa cada componente para participar en la simulación eléctrica.
 * Vive en `src/parts/<id>/electrical.ts`, junto a la definición y el modelo 3D del componente.
 */
export interface BuildContext {
  /** Condiciones ambientales del banco (temperatura, luz…). */
  env: Environment;
  /**
   * true en el análisis transitorio: los modelos pueden añadir elementos que cambian con el
   * tiempo (`rt`, `wave`). En continua se usan sus valores medios.
   */
  transient: boolean;
  /** Nodo del nodo eléctrico (net) al que está unido un pin de esta instancia. */
  pin(pinId: string): number;
  /** Nodo interno del componente (no visible fuera de él). */
  internal(name: string): number;
  /** ¿El pin comparte nodo con algún otro componente? */
  connected(pinId: string): boolean;
  add(el: Element): void;
  device(d: Device): void;
  /** Prefija un identificador con el de la instancia. */
  id(local: string): string;
}

export type SimValue = number | string | boolean;

export interface InstanceReport {
  values: Record<string, SimValue>;
  issues?: Omit<ErcIssue, 'id' | 'instances'>[];
  /** Cambios de estado que provoca la simulación (p. ej. un fusible que se funde). */
  events?: { param: string; value: string; message: string }[];
}

export interface ReportContext extends SolutionView {
  env: Environment;
  pinVoltage(pinId: string): number;
  mode(deviceLocalId: string): string | undefined;
  /** ¿Hay alguna fuente activa (de otro componente) en el circuito al que pertenece el pin? */
  islandHasSource(pinId: string): boolean;
}

export interface ElectricalModel {
  build(inst: Instance, params: Params, ctx: BuildContext): void;
  report?(inst: Instance, params: Params, ctx: ReportContext): InstanceReport;
}

/* ───────────────────────────── Piezas reutilizables ───────────────────────────── */

export interface DiodeSpec {
  /** Tensión directa a la corriente de referencia (V). */
  vf: number;
  iRef: number;
  n: number;
  rs: number;
}

/**
 * Diodo con resistencia serie: R_s del ánodo a un nodo interno y unión de Shockley hasta el
 * cátodo. Devuelve el id de la unión para leer su corriente.
 */
export function addDiode(ctx: BuildContext, local: string, a: number, k: number, spec: DiodeSpec) {
  const j = ctx.internal(`${local}.j`);
  const vj = spec.vf - spec.iRef * spec.rs;
  ctx.add({ kind: 'R', id: ctx.id(`${local}.rs`), a, b: j, r: spec.rs });
  const id = ctx.id(`${local}.d`);
  ctx.add({ kind: 'D', id, a: j, k, is: saturationCurrent(vj, spec.iRef, spec.n), n: spec.n });
  return id;
}

/** Parámetros de diodos LED por tecnología (ajustados a la Vf típica a 20 mA). */
export function ledSpec(vf: number): DiodeSpec {
  const ingan = vf >= 2.6; // azul, verde puro y blanco
  return { vf, iRef: 0.02, n: ingan ? 3.0 : 2.0, rs: ingan ? 12 : 8 };
}
