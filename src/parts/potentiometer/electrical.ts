import type { ElectricalModel } from '../../sim/api';

/** Fracción de giro (0–1) a partir del parámetro en %. */
export const potFraction = (params: Record<string, unknown>) => Math.min(1, Math.max(0, Number(params.position ?? 50) / 100));

/** Potenciómetro lineal: dos tramos de la pista resistiva unidos en el cursor. */
export const potElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const r = Math.max(1, Number(params.resistance) || 10000);
    const g = potFraction(params);
    ctx.add({ kind: 'R', id: ctx.id('r1w'), a: ctx.pin('1'), b: ctx.pin('W'), r: Math.max(0.5, r * g) });
    ctx.add({ kind: 'R', id: ctx.id('rw3'), a: ctx.pin('W'), b: ctx.pin('3'), r: Math.max(0.5, r * (1 - g)) });
  },
  report(_inst, params, ctx) {
    return {
      values: {
        position: potFraction(params),
        vW: ctx.pinVoltage('W'),
        v13: ctx.pinVoltage('1') - ctx.pinVoltage('3'),
        i: ctx.i('r1w'),
      },
    };
  },
};
