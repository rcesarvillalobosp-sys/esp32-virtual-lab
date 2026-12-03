import type { ElectricalModel } from '../../sim/api';

/** Entradas de 1 MΩ. La traza se obtiene con el análisis transitorio (src/instruments/scope.ts). */
export const scopeElectrical: ElectricalModel = {
  build(_inst, _params, ctx) {
    const gnd = ctx.pin('gnd');
    ctx.add({ kind: 'R', id: ctx.id('in1'), a: ctx.pin('ch1'), b: gnd, r: 1e6 });
    ctx.add({ kind: 'R', id: ctx.id('in2'), a: ctx.pin('ch2'), b: gnd, r: 1e6 });
  },
  report(_inst, _params, ctx) {
    return {
      values: {
        v1: ctx.pinVoltage('ch1') - ctx.pinVoltage('gnd'),
        v2: ctx.pinVoltage('ch2') - ctx.pinVoltage('gnd'),
      },
    };
  },
};
