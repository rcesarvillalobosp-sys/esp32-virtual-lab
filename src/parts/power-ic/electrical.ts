import { addDiode, type ElectricalModel, type InstanceReport } from '../../sim/api';
import { amps, volts, watts } from '../../sim/format';
import { addBjt, bjtState } from '../semis/electrical';
import { PC817, REG_P_NO_SINK, regulatorOf } from './definition';

type Issue = NonNullable<InstanceReport['issues']>[number];

const PT = { is: 1e-14, isBC: 2e-14, betaF: PC817.betaF, betaR: 2, rb: 1, rc: 5 };

export const optocouplerElectrical: ElectricalModel = {
  build(_i, _p, ctx) {
    const x = ctx.internal('led');
    ctx.add({ kind: 'V', id: ctx.id('iled'), p: ctx.pin('A'), n: x, v: 0 });
    addDiode(ctx, 'led', x, ctx.pin('K'), { vf: PC817.ledVf, iRef: 0.02, n: 1.8, rs: 2 });
    // Fotocorriente de colector a base: (CTR/β)·I_F (el amperímetro "entrega" −I_F).
    const b = ctx.internal('pb');
    const C = ctx.pin('C');
    ctx.add({ kind: 'CCCS', id: ctx.id('photo'), a: C, b, ctrl: ctx.id('iled'), gain: -PC817.ctr / PC817.betaF });
    addBjt(ctx, 'pt', b, C, ctx.pin('E'), PT);
  },
  report(inst, _p, ctx) {
    const iF = -ctx.i('iled');
    const { ic } = bjtState(ctx, 'pt', PT);
    const icTot = ic + Math.max(0, iF) * (PC817.ctr / PC817.betaF);
    const vce = ctx.pinVoltage('C') - ctx.pinVoltage('E');
    const issues: Issue[] = [];
    if (iF > PC817.ifMax) issues.push({ severity: 'error', code: 'opto-led', title: `${inst.label}: ${amps(iF)} en el LED`, detail: 'Máximo 50 mA. Con 3,3 V use ≥ 220 Ω en serie (≈ 9 mA).', terminals: [] });
    if (icTot > PC817.icMax) issues.push({ severity: 'warning', code: 'opto-ic', title: `${inst.label}: ${amps(icTot)} en el fototransistor`, detail: 'Máximo 50 mA: úselo para gobernar la entrada de otro circuito, no una carga.', terminals: [] });
    return { values: { iF, ic: icTot, vce, ctr: iF > 1e-6 ? icTot / iF : 0, state: iF < 1e-4 ? 'LED apagado' : vce < 0.4 ? 'saturado' : 'conduce' }, issues };
  },
};

/** Regulador lineal con modos regulando / en caída / apagado (como el AMS1117 del ESP32). */
export const regulatorElectrical: ElectricalModel = {
  build(_i, params, ctx) {
    const R = regulatorOf(params);
    const vin = ctx.pin('in');
    const gnd = ctx.pin('gnd');
    const vout = ctx.pin('out');
    const x = ctx.internal('x');
    const src = ctx.id('src');
    const drop = ctx.id('drop');
    const iq = { kind: 'I' as const, id: ctx.id('iq'), p: vin, n: gnd, i: R.iq };
    const rOut = { kind: 'R' as const, id: ctx.id('rout'), a: x, b: vout, r: 0.02 };
    ctx.device({
      id: ctx.id('reg'),
      mode: 'reg',
      modes: ['reg', 'dropout', 'limit', 'off'],
      elements: (m) =>
        m === 'reg'
          ? [{ kind: 'V', id: src, p: x, n: gnd, v: R.vout }, rOut, { kind: 'CCCS', id: ctx.id('in'), a: vin, b: gnd, ctrl: src, gain: 1 }, iq]
          : m === 'dropout'
            ? [{ kind: 'V', id: drop, p: vin, n: x, v: R.dropout }, rOut, iq]
            : m === 'limit'
              ? [{ kind: 'I', id: ctx.id('lim'), p: vin, n: vout, i: R.iMax * 1.2 }, iq]
              : [],
      decide: (s, m) => {
        const Vin = s.v(vin) - s.v(gnd);
        if (m === 'off') return Vin > R.dropout + 0.5 ? 'reg' : 'off';
        if (m === 'reg') {
          if (s.i(src) > R.iMax * 1.2) return 'limit';
          if (Vin < 1) return 'off';
          if (Vin - R.vout < R.dropout - 1e-4) return 'dropout';
          return 'reg';
        }
        if (m === 'dropout') {
          const io = -s.i(drop);
          if (io > R.iMax * 1.2) return 'limit';
          if (Vin < 1) return 'off';
          if (Vin - R.dropout > R.vout) return 'reg';
          if (io < -1e-3) return 'off';
          return 'dropout';
        }
        if (Vin < 1) return 'off';
        const Vout = s.v(vout) - s.v(gnd);
        if (Vout > Math.min(R.vout, Vin - R.dropout) + 1e-4) return Vin - R.dropout > R.vout ? 'reg' : 'dropout';
        return 'limit';
      },
    });
    // diodo de protección salida → entrada (descarga de la salida si la entrada cae)
    addDiode(ctx, 'prot', vout, vin, { vf: 0.8, iRef: 0.1, n: 1.5, rs: 0.1 });
  },
  report(inst, params, ctx) {
    const R = regulatorOf(params);
    const g = ctx.pinVoltage('gnd');
    const vin = ctx.pinVoltage('in') - g;
    const vout = ctx.pinVoltage('out') - g;
    const mode = ctx.mode('reg') ?? 'off';
    const iout = mode === 'reg' ? ctx.i('src') : mode === 'dropout' ? -ctx.i('drop') : mode === 'limit' ? R.iMax * 1.2 : 0;
    const p = Math.max(0, (vin - vout) * iout);
    const issues: Issue[] = [];
    if (mode === 'limit') issues.push({ severity: 'error', code: 'reg-limit', title: `${inst.label}: en límite de corriente`, detail: `La carga pide más de ${amps(R.iMax)}: la salida cae (cortocircuito o demasiada carga).`, terminals: [] });
    if (mode === 'dropout' && vin > 1)
      issues.push({ severity: 'warning', code: 'reg-dropout', title: `${inst.label}: sin margen (${volts(vin)} en la entrada)`, detail: `Necesita al menos ${volts(R.vout + R.dropout)} para dar ${volts(R.vout)}.`, terminals: [] });
    if (vin > R.vinMax) issues.push({ severity: 'error', code: 'reg-vin', title: `${inst.label}: ${volts(vin)} en la entrada`, detail: `Máximo ${R.vinMax} V.`, terminals: [] });
    if (p > REG_P_NO_SINK)
      issues.push({ severity: 'warning', code: 'reg-heat', title: `${inst.label}: disipa ${watts(p)}`, detail: `(${volts(vin)} − ${volts(vout)}) × ${amps(iout)}: sin disipador se calienta por encima de 100 °C. Ponga disipador o baje la tensión de entrada (o use un convertidor conmutado).`, terminals: [] });
    return { values: { vin, vout, iout, p, mode, eff: vin > 0 && iout > 0 ? vout / vin : 0 }, issues };
  },
};
