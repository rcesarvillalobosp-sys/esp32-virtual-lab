import type { ElectricalModel } from '../../sim/api';
import { volts } from '../../sim/format';
import { TEMP_MODELS, type TempModel } from './definition';

const modelOf = (params: Record<string, unknown>) => TEMP_MODELS[(params.model as TempModel) ?? 'TMP36'] ?? TEMP_MODELS.TMP36;

/** Tensión de salida ideal para una temperatura, recortada al rango del sensor. */
export function tempOutput(model: TempModel, tC: number) {
  const m = TEMP_MODELS[model];
  const t = Math.min(m.tMax, Math.max(m.tMin, tC));
  return Math.max(0, m.offset + m.slope * t);
}

export const tempAnalogElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const m = modelOf(params);
    const vs = ctx.pin('vs');
    const gnd = ctx.pin('gnd');
    const out = ctx.pin('out');
    const x = ctx.internal('src');
    const vout = tempOutput((params.model as TempModel) ?? 'TMP36', ctx.env.temperature);
    ctx.add({ kind: 'R', id: ctx.id('iq'), a: vs, b: gnd, r: 66_000 });
    ctx.device({
      id: ctx.id('state'),
      mode: 'on',
      modes: ['on', 'off'],
      elements: (mode) =>
        mode === 'on'
          ? [
              { kind: 'V', id: ctx.id('vout'), p: x, n: gnd, v: vout },
              { kind: 'R', id: ctx.id('rout'), a: x, b: out, r: 100 },
            ]
          : [{ kind: 'R', id: ctx.id('roff'), a: out, b: gnd, r: 1e6 }],
      decide: (s) => (s.v(vs) - s.v(gnd) >= m.vMin ? 'on' : 'off'),
    });
  },
  report(inst, params, ctx) {
    const m = modelOf(params);
    const supply = ctx.pinVoltage('vs') - ctx.pinVoltage('gnd');
    const on = ctx.mode('state') === 'on';
    const issues = [];
    if (!on && supply > 0.5)
      issues.push({
        severity: 'warning' as const,
        code: 'temp-undervoltage',
        title: `${inst.label}: alimentación insuficiente (${volts(supply)})`,
        detail: `El ${String(params.model ?? 'TMP36')} necesita al menos ${m.vMin.toString().replace('.', ',')} V; con menos su salida no es válida.`,
        terminals: [],
      });
    if (supply > m.vMax)
      issues.push({ severity: 'error' as const, code: 'temp-overvoltage', title: `${inst.label}: ${volts(supply)} supera el máximo`, detail: `Máximo ${m.vMax} V.`, terminals: [] });
    return {
      values: { powered: on, vout: ctx.pinVoltage('out') - ctx.pinVoltage('gnd'), temperature: ctx.env.temperature },
      issues,
    };
  },
};
