import type { ElectricalModel } from '../../sim/api';
import { inductorDcr } from './definition';

export const inductorElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const l = Number(params.inductance) || 1e-3;
    const m = ctx.internal('dcr');
    ctx.add({ kind: 'R', id: ctx.id('dcr'), a: ctx.pin('p1'), b: m, r: inductorDcr(l) });
    ctx.add({ kind: 'L', id: ctx.id('l'), a: m, b: ctx.pin('p2'), l });
  },
  report(_inst, params, ctx) {
    const l = Number(params.inductance) || 1e-3;
    const i = ctx.i('l');
    return { values: { i, v: ctx.pinVoltage('p1') - ctx.pinVoltage('p2'), energy: 0.5 * l * i * i } };
  },
};
