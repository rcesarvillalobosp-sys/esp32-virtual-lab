import { addDiode, ledSpec, type ElectricalModel, type InstanceReport } from '../../sim/api';
import { amps, volts } from '../../sim/format';
import { addBjt, bjtState } from '../semis/electrical';
import { ULN, ULN_BJT } from './definition';

type Issue = NonNullable<InstanceReport['issues']>[number];

export const stepperElectrical: ElectricalModel = {
  build(_i, _p, ctx) {
    const vcc = ctx.pin('vcc');
    const gnd = ctx.pin('gnd');
    for (let k = 1; k <= 4; k++) {
      const inp = ctx.pin(`in${k}`);
      const out = ctx.internal(`out${k}`);
      const b1 = ctx.internal(`b1_${k}`);
      const b2 = ctx.internal(`b2_${k}`);
      ctx.add({ kind: 'R', id: ctx.id(`rin${k}`), a: inp, b: b1, r: ULN.rIn });
      ctx.add({ kind: 'R', id: ctx.id(`rbe1_${k}`), a: b1, b: gnd, r: ULN.rBE1 });
      ctx.add({ kind: 'R', id: ctx.id(`rbe2_${k}`), a: b2, b: gnd, r: ULN.rBE2 });
      addBjt(ctx, `q1_${k}`, b1, out, b2, ULN_BJT);
      addBjt(ctx, `q2_${k}`, b2, out, gnd, ULN_BJT);
      // Bobina (+ común → OUT) y su diodo de rueda libre (OUT → +).
      const m = ctx.internal(`coil${k}`);
      ctx.add({ kind: 'R', id: ctx.id(`coilR${k}`), a: vcc, b: m, r: ULN.coilR });
      ctx.add({ kind: 'L', id: ctx.id(`coilL${k}`), a: m, b: out, l: ULN.coilL });
      addDiode(ctx, `fw${k}`, out, vcc, { vf: 0.9, iRef: 0.1, n: 1.6, rs: 0.5 });
      // LED indicador de la placa: + → 1 kΩ → LED → OUT
      const l = ctx.internal(`led${k}`);
      ctx.add({ kind: 'R', id: ctx.id(`ledR${k}`), a: vcc, b: l, r: ULN.ledR });
      addDiode(ctx, `led${k}`, l, out, ledSpec(2.0));
    }
  },
  report(inst, _p, ctx) {
    const vcc = ctx.pinVoltage('vcc') - ctx.pinVoltage('gnd');
    const values: InstanceReport['values'] = { vcc };
    let total = 0;
    for (let k = 1; k <= 4; k++) {
      const i = ctx.i(`coilL${k}`);
      values[`coil${k}`] = i;
      values[`on${k}`] = i > 0.02;
      values[`led${k}`] = Math.min(1.5, Math.max(0, ctx.i(`led${k}.d`) / 0.002));
      values[`ib${k}`] = bjtState(ctx, `q1_${k}`, ULN_BJT).ib;
      total += Math.max(0, i);
    }
    values.iTotal = total;
    values.powered = vcc >= 4;
    const issues: Issue[] = [];
    if (vcc > 0.5 && vcc < 4)
      issues.push({ severity: 'warning', code: 'stepper-undervoltage', title: `${inst.label}: ${volts(vcc)} en +`, detail: 'El 28BYJ-48 es de 5 V: con menos pierde par y pasos. Aliméntelo desde VIN o una fuente de 5 V.', terminals: [] });
    if (total > 0.45)
      issues.push({ severity: 'warning', code: 'stepper-current', title: `${inst.label}: ${amps(total)} en las bobinas`, detail: 'Más de 450 mA: un puerto USB no lo aguanta junto con el ESP32. Use una fuente externa con GND común.', terminals: [] });
    return { values, issues };
  },
};
