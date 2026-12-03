import type { ElectricalModel } from '../../sim/api';
import { LA_CHANNELS } from './definition';

export const logicAnalyzerElectrical: ElectricalModel = {
  build(_inst, _params, ctx) {
    const gnd = ctx.pin('gnd');
    for (let k = 0; k < LA_CHANNELS; k++) ctx.add({ kind: 'R', id: ctx.id(`in${k}`), a: ctx.pin(`d${k}`), b: gnd, r: 1e6 });
  },
  report(_inst, _params, ctx) {
    const values: Record<string, number> = {};
    for (let k = 0; k < LA_CHANNELS; k++) values[`v${k}`] = ctx.pinVoltage(`d${k}`) - ctx.pinVoltage('gnd');
    return { values };
  },
};
