import type { ElectricalModel } from '../../sim/api';
import { watts } from '../../sim/format';

/** Potencia nominal de una resistencia de 1/4 W (W). */
export const RESISTOR_RATING = 0.25;

/**
 * Resistencia lineal ideal: I = V / R. Comprueba la potencia disipada P = V·I frente a la
 * nominal; por encima del 60 % se calienta de forma apreciable y por encima del 100 % se daña.
 */
export const resistorElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    ctx.add({ kind: 'R', id: ctx.id('r'), a: ctx.pin('p1'), b: ctx.pin('p2'), r: Math.max(1e-3, Number(params.resistance)) });
  },
  report(inst, _params, ctx) {
    const v = ctx.pinVoltage('p1') - ctx.pinVoltage('p2');
    const i = ctx.i('r');
    const p = Math.abs(v * i);
    const ratio = p / RESISTOR_RATING;
    const issues = [];
    if (ratio > 1) {
      issues.push({
        severity: 'error' as const,
        code: 'resistor-overpower',
        title: `${inst.label} disipa ${watts(p)}: se quema`,
        detail: `Supera su potencia nominal de 0,25 W (${Math.round(ratio * 100)} %). Use una resistencia mayor o de más potencia.`,
        terminals: [],
      });
    } else if (ratio > 0.6) {
      issues.push({
        severity: 'warning' as const,
        code: 'resistor-hot',
        title: `${inst.label} se calienta (${watts(p)})`,
        detail: `Trabaja al ${Math.round(ratio * 100)} % de su potencia nominal. Lo recomendable es no pasar del 50–60 %.`,
        terminals: [],
      });
    }
    return { values: { v, i, p, load: ratio }, issues };
  },
};
