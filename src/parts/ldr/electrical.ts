import type { ElectricalModel } from '../../sim/api';

/** Resistencia de la LDR para una iluminación (lux): ley potencial del CdS. */
export function ldrResistance(lux: number, r10: number, gamma: number) {
  if (lux < 0.01) return 1e6;
  return Math.min(1e6, Math.max(100, r10 * Math.pow(lux / 10, -gamma)));
}

export const ldrElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const r = ldrResistance(ctx.env.lux, Number(params.r10) || 15000, Number(params.gamma) || 0.7);
    ctx.add({ kind: 'R', id: ctx.id('r'), a: ctx.pin('p1'), b: ctx.pin('p2'), r });
  },
  report(_inst, params, ctx) {
    return {
      values: {
        r: ldrResistance(ctx.env.lux, Number(params.r10) || 15000, Number(params.gamma) || 0.7),
        lux: ctx.env.lux,
        v: ctx.pinVoltage('p1') - ctx.pinVoltage('p2'),
      },
    };
  },
};
