import type { ComponentType } from 'react';
import type { Instance, Params } from '../core/types';
import type { InstanceReport } from '../sim/api';

export interface PartModelProps {
  instance: Instance;
  params: Params;
  /** Resultado de la simulación eléctrica para esta instancia (lecturas, brillo de LED…). */
  sim?: InstanceReport;
}

export type PartModel = ComponentType<PartModelProps>;
