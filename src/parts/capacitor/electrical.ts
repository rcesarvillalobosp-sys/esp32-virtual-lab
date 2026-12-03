import type { ElectricalModel, InstanceReport } from '../../sim/api';
import { volts } from '../../sim/format';
import { electrolyticEsr } from './definition';

type Issue = NonNullable<InstanceReport['issues']>[number];

/** Condensador cerámico (p1, p2) o electrolítico (pos, neg, con ESR). */
export const capacitorElectrical: ElectricalModel = {
  build(inst, params, ctx) {
    const c = Number(params.capacitance) || 100e-9;
    const polar = inst.type === 'capacitor-electrolytic';
    const a = ctx.pin(polar ? 'pos' : 'p1');
    const b = ctx.pin(polar ? 'neg' : 'p2');
    if (polar) {
      const m = ctx.internal('esr');
      ctx.add({ kind: 'R', id: ctx.id('esr'), a, b: m, r: electrolyticEsr(c) });
      ctx.add({ kind: 'C', id: ctx.id('c'), a: m, b, c });
    } else {
      ctx.add({ kind: 'C', id: ctx.id('c'), a, b, c });
    }
  },
  report(inst, params, ctx) {
    const polar = inst.type === 'capacitor-electrolytic';
    const c = Number(params.capacitance) || 100e-9;
    const v = ctx.pinVoltage(polar ? 'pos' : 'p1') - ctx.pinVoltage(polar ? 'neg' : 'p2');
    const issues: Issue[] = [];
    if (polar) {
      const rating = Number(params.rating) || 16;
      if (v < -1)
        issues.push({
          severity: 'error',
          code: 'cap-reverse',
          title: `${inst.label}: electrolítico con ${volts(-v)} en inversa`,
          detail: 'El terminal − (franja) está a más tensión que el +. El óxido se disuelve, el condensador se calienta y puede reventar. Gírelo.',
          terminals: [],
        });
      if (v > rating)
        issues.push({
          severity: 'error',
          code: 'cap-overvoltage',
          title: `${inst.label}: ${volts(v)} supera su tensión nominal de ${rating} V`,
          detail: 'Use uno de mayor tensión (regla práctica: al menos 1,5 veces la tensión de trabajo).',
          terminals: [],
        });
      else if (v > 0.8 * rating)
        issues.push({ severity: 'warning', code: 'cap-margin', title: `${inst.label}: trabaja al ${Math.round((v / rating) * 100)} % de su tensión nominal`, detail: 'Con poco margen se acorta su vida útil.', terminals: [] });
    }
    return { values: { v, c, energy: 0.5 * c * v * v }, issues };
  },
};
