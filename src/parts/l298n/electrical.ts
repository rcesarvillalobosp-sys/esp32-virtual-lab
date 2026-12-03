import { addDiode, type ElectricalModel, type InstanceReport } from '../../sim/api';
import { amps, volts } from '../../sim/format';
import { L298 } from './definition';

type Issue = NonNullable<InstanceReport['issues']>[number];

const FW = { vf: 1.0, iRef: 1, n: 1.8, rs: 0.05 };

/**
 * L298N: regulador de 5 V (device on/off), y por cada salida un semipuente con modos alto, bajo y
 * apagado decidido por EN e IN (umbral VIH) en cada solución, también en el transitorio (PWM).
 */
export const l298nElectrical: ElectricalModel = {
  build(_i, params, ctx) {
    const vs = ctx.pin('vs');
    const gnd = ctx.pin('gnd');
    const v5 = ctx.pin('v5');
    const regOn = params.reg !== 'off';
    if (regOn) {
      const x = ctx.internal('reg');
      ctx.device({
        id: ctx.id('reg'),
        mode: 'on',
        modes: ['on', 'off'],
        elements: (m) =>
          m === 'on'
            ? [
                { kind: 'V', id: ctx.id('reg.v'), p: x, n: gnd, v: 5 },
                { kind: 'R', id: ctx.id('reg.r'), a: x, b: v5, r: 0.5 },
                { kind: 'CCCS', id: ctx.id('reg.in'), a: vs, b: gnd, ctrl: ctx.id('reg.v'), gain: 1 },
              ]
            : [],
        decide: (s) => (s.v(vs) - s.v(gnd) >= L298.regMinVs ? 'on' : 'off'),
      });
    }
    // consumo de la lógica (≈ 36 mA en VSS)
    ctx.add({ kind: 'R', id: ctx.id('vss'), a: v5, b: gnd, r: 140 });
    // puentes de habilitación: ENx unido a +5V
    if (params.jumperA === 'on') ctx.add({ kind: 'R', id: ctx.id('jA'), a: ctx.pin('ena'), b: v5, r: 1 });
    if (params.jumperB === 'on') ctx.add({ kind: 'R', id: ctx.id('jB'), a: ctx.pin('enb'), b: v5, r: 1 });
    // entradas: 100 kΩ a GND (no flotan en el modelo)
    for (const p of ['ena', 'enb', 'in1', 'in2', 'in3', 'in4']) ctx.add({ kind: 'R', id: ctx.id(`pd.${p}`), a: ctx.pin(p), b: gnd, r: 100_000 });

    const half = (k: number, en: string, inp: string) => {
      const out = ctx.pin(`out${k}`);
      const enN = ctx.pin(en);
      const inN = ctx.pin(inp);
      const hx = ctx.internal(`h${k}`);
      const lx = ctx.internal(`l${k}`);
      ctx.device({
        id: ctx.id(`hb${k}`),
        mode: 'off',
        modes: ['off', 'high', 'low'],
        elements: (m) =>
          m === 'high'
            ? [
                { kind: 'V', id: ctx.id(`hv${k}`), p: vs, n: hx, v: L298.highV },
                { kind: 'R', id: ctx.id(`hr${k}`), a: hx, b: out, r: L298.highR },
              ]
            : m === 'low'
              ? [
                  { kind: 'V', id: ctx.id(`lv${k}`), p: lx, n: gnd, v: L298.lowV },
                  { kind: 'R', id: ctx.id(`lr${k}`), a: out, b: lx, r: L298.lowR },
                ]
              : [],
        decide: (s) => {
          const g = s.v(gnd);
          const logic = s.v(v5) - g >= L298.vssMin;
          if (!logic || s.v(enN) - g < L298.vih) return 'off';
          return s.v(inN) - g >= L298.vih ? 'high' : 'low';
        },
      });
      // diodos de rueda libre de la placa
      addDiode(ctx, `dh${k}`, out, vs, FW);
      addDiode(ctx, `dl${k}`, gnd, out, FW);
    };
    half(1, 'ena', 'in1');
    half(2, 'ena', 'in2');
    half(3, 'enb', 'in3');
    half(4, 'enb', 'in4');
  },
  report(inst, params, ctx) {
    const g = ctx.pinVoltage('gnd');
    const vs = ctx.pinVoltage('vs') - g;
    const v5 = ctx.pinVoltage('v5') - g;
    const logic = v5 >= L298.vssMin;
    const values: InstanceReport['values'] = { vs, v5, logic };
    const issues: Issue[] = [];
    for (let k = 1; k <= 4; k++) {
      const mode = ctx.mode(`hb${k}`) ?? 'off';
      const i = mode === 'high' ? ctx.i(`hr${k}`) : mode === 'low' ? -ctx.i(`lr${k}`) : 0;
      values[`mode${k}`] = mode;
      values[`i${k}`] = i;
      if (Math.abs(i) > L298.iMax)
        issues.push({ severity: 'error', code: 'l298-overcurrent', title: `${inst.label}: OUT${k} con ${amps(Math.abs(i))}`, detail: 'El L298 admite 2 A por canal (3 A de pico).', terminals: [] });
    }
    const vA = ctx.pinVoltage('out1') - ctx.pinVoltage('out2');
    const vB = ctx.pinVoltage('out3') - ctx.pinVoltage('out4');
    values.vA = vA;
    values.vB = vB;
    if (vs > L298.vsMax) issues.push({ severity: 'error', code: 'l298-vs', title: `${inst.label}: VS = ${volts(vs)}`, detail: 'Supera los 46 V del L298.', terminals: [] });
    if (params.reg !== 'off' && vs > 12.5)
      issues.push({ severity: 'warning', code: 'l298-reg', title: `${inst.label}: regulador de 5 V con VS = ${volts(vs)}`, detail: 'Por encima de 12 V quite el puente del regulador y dé 5 V externos a la lógica.', terminals: [] });
    if (!logic && vs > 0.5)
      issues.push({
        severity: 'warning',
        code: 'l298-logic',
        title: `${inst.label}: lógica sin alimentar (+5V = ${volts(v5)})`,
        detail: params.reg !== 'off' ? 'El regulador de la placa necesita VS ≥ 7 V. Con menos, dé 5 V al borne +5V (y quite el puente).' : 'Sin el puente del regulador hay que dar 5 V al borne +5V.',
        terminals: [],
      });
    return { values, issues };
  },
};
