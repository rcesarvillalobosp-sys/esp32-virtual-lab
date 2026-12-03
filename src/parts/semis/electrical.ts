import { addDiode, type BuildContext, type ElectricalModel, type InstanceReport, type ReportContext } from '../../sim/api';
import { saturationCurrent } from '../../sim/mna';
import { amps, volts, watts } from '../../sim/format';
import { D1N4007, MOS_IRLZ44N, Q2N2222 } from './definition';

type Issue = NonNullable<InstanceReport['issues']>[number];

export const diodeElectrical: ElectricalModel = {
  build(_i, _p, ctx) {
    addDiode(ctx, 'd', ctx.pin('A'), ctx.pin('K'), D1N4007);
  },
  report(inst, _p, ctx) {
    const i = ctx.i('d.d');
    const v = ctx.pinVoltage('A') - ctx.pinVoltage('K');
    const issues: Issue[] = [];
    if (i > D1N4007.ifMax)
      issues.push({ severity: 'error', code: 'diode-overcurrent', title: `${inst.label}: ${amps(i)} en directa`, detail: 'El 1N4007 admite 1 A de media.', terminals: [] });
    return { values: { i, v, p: Math.max(0, i * v), state: i > 1e-4 ? 'conduce' : 'bloquea' }, issues };
  },
};

export interface BjtSpec {
  is: number;
  isBC: number;
  betaF: number;
  betaR: number;
  rb: number;
  rc: number;
}

/**
 * Añade un transistor bipolar (Ebers-Moll de transporte) entre los nodos B, C, E. Amperímetros
 * de 0 V miden las corrientes de los diodos B-E (I_F) y B-C (I_R) y gobiernan las fuentes
 * βF·I_F y βR·I_R. En el PNP los diodos y las fuentes van al revés. `local` prefija los ids
 * (varios transistores en un mismo componente, p. ej. un darlington).
 */
export function addBjt(ctx: BuildContext, local: string, B: number, C: number, E: number, Q: BjtSpec, pnp = false) {
  const id = (s: string) => ctx.id(`${local}${s}`);
  const bi = ctx.internal(`${local}b`);
  const ci = ctx.internal(`${local}c`);
  const xbe = ctx.internal(`${local}xbe`);
  const xbc = ctx.internal(`${local}xbc`);
  ctx.add({ kind: 'R', id: id('rb'), a: B, b: bi, r: Q.rb });
  ctx.add({ kind: 'R', id: id('rc'), a: C, b: ci, r: Q.rc });
  if (!pnp) {
    ctx.add({ kind: 'V', id: id('ibe'), p: bi, n: xbe, v: 0 });
    ctx.add({ kind: 'D', id: id('dbe'), a: xbe, k: E, is: Q.is, n: 1 });
    ctx.add({ kind: 'V', id: id('ibc'), p: bi, n: xbc, v: 0 });
    ctx.add({ kind: 'D', id: id('dbc'), a: xbc, k: ci, is: Q.isBC, n: 1 });
    // La corriente "entregada" por un amperímetro es −I(diodo): de ahí las ganancias negativas.
    ctx.add({ kind: 'CCCS', id: id('f'), a: ci, b: E, ctrl: id('ibe'), gain: -Q.betaF });
    ctx.add({ kind: 'CCCS', id: id('r'), a: E, b: ci, ctrl: id('ibc'), gain: -Q.betaR });
  } else {
    ctx.add({ kind: 'D', id: id('dbe'), a: E, k: xbe, is: Q.is, n: 1 });
    ctx.add({ kind: 'V', id: id('ibe'), p: xbe, n: bi, v: 0 });
    ctx.add({ kind: 'D', id: id('dbc'), a: ci, k: xbc, is: Q.isBC, n: 1 });
    ctx.add({ kind: 'V', id: id('ibc'), p: xbc, n: bi, v: 0 });
    ctx.add({ kind: 'CCCS', id: id('f'), a: E, b: ci, ctrl: id('ibe'), gain: -Q.betaF });
    ctx.add({ kind: 'CCCS', id: id('r'), a: ci, b: E, ctrl: id('ibc'), gain: -Q.betaR });
  }
}

/** Corrientes y región de un transistor añadido con addBjt (magnitudes, también en el PNP). */
export function bjtState(ctx: ReportContext, local: string, Q: BjtSpec) {
  const iF = ctx.i(`${local}dbe`);
  const iR = ctx.i(`${local}dbc`);
  const ib = iF + iR;
  const ic = Q.betaF * iF - (1 + Q.betaR) * iR;
  return { iF, iR, ib, ic };
}

function bjtModel(Q: typeof Q2N2222, pnp: boolean, part: string): ElectricalModel {
  return {
    build(_i, _p, ctx) {
      addBjt(ctx, '', ctx.pin('B'), ctx.pin('C'), ctx.pin('E'), Q, pnp);
    },
    report(inst, _p, ctx) {
      const { iF, iR, ib, ic } = bjtState(ctx, '', Q);
      const s = pnp ? -1 : 1;
      const vce = s * (ctx.pinVoltage('C') - ctx.pinVoltage('E'));
      const vbe = s * (ctx.pinVoltage('B') - ctx.pinVoltage('E'));
      const p = Math.max(0, ic * vce + ib * vbe);
      const region = ib < 1e-7 ? 'corte' : iR > 0.01 * iF || vce < 0.3 ? 'saturación' : 'activa';
      const issues: Issue[] = [];
      if (ic > Q.icMax) issues.push({ severity: 'error', code: 'bjt-overcurrent', title: `${inst.label}: Ic = ${amps(ic)}`, detail: `Supera los ${Q.icMax * 1000} mA del ${part}. Use un MOSFET o un transistor de potencia.`, terminals: [] });
      if (p > Q.pMax) issues.push({ severity: 'error', code: 'bjt-power', title: `${inst.label}: disipa ${watts(p)}`, detail: 'Más de 0,5 W: el encapsulado TO-92 se sobrecalienta. Asegúrese de que trabaja en saturación (más corriente de base) o reduzca la carga.', terminals: [] });
      else if (region === 'activa' && ic > 0.05)
        issues.push({ severity: 'warning', code: 'bjt-active', title: `${inst.label} en zona activa con ${amps(ic)}`, detail: `Como interruptor debería estar saturado: con Ib = ${amps(ib)} la ganancia necesaria es ${Math.round(ic / Math.max(ib, 1e-12))}. Reduzca la resistencia de base.`, terminals: [] });
      if (vce > Q.vceoMax) issues.push({ severity: 'error', code: 'bjt-vce', title: `${inst.label}: |Vce| = ${volts(vce)}`, detail: `Supera los ${Q.vceoMax} V de Vceo.`, terminals: [] });
      return { values: { ib, ic, vce, vbe, p, region, beta: ib > 1e-9 ? ic / ib : 0, polarity: pnp ? 'PNP' : 'NPN' }, issues };
    },
  };
}

export const bjtElectrical = bjtModel(Q2N2222, false, 'PN2222A');
/** PN2907A: complementario del PN2222A (mismos parámetros salvo la polaridad). */
export const pnpElectrical = bjtModel(Q2N2222, true, 'PN2907A');

export const mosfetElectrical: ElectricalModel = {
  build(_i, _p, ctx) {
    const M = MOS_IRLZ44N;
    const D = ctx.pin('D');
    const S = ctx.pin('S');
    ctx.add({ kind: 'FET', id: ctx.id('ch'), d: D, g: ctx.pin('G'), s: S, kp: M.kp, vth: M.vth, lambda: M.lambda });
    // Diodo de cuerpo: de la fuente al drenador.
    const j = ctx.internal('body');
    ctx.add({ kind: 'R', id: ctx.id('body.rs'), a: S, b: j, r: 0.02 });
    ctx.add({ kind: 'D', id: ctx.id('body.d'), a: j, k: D, is: saturationCurrent(0.85, 1, 1.5), n: 1.5 });
    // Avalancha drenador-fuente: conduce por encima de ≈ 60 V (V(BR)DSS ≥ 55 V). Recorta los picos
    // inductivos como el componente real, que los disipa en forma de calor (energía de avalancha).
    const av = ctx.internal('aval');
    ctx.add({ kind: 'D', id: ctx.id('aval.d'), a: D, k: av, is: saturationCurrent(0.7, 0.1, 1), n: 1 });
    ctx.add({ kind: 'V', id: ctx.id('aval.v'), p: av, n: S, v: MOS_IRLZ44N.vAval });
  },
  report(inst, _p, ctx) {
    const M = MOS_IRLZ44N;
    const id = ctx.i('ch') - ctx.i('body.d') + ctx.i('aval.d');
    const vgs = ctx.pinVoltage('G') - ctx.pinVoltage('S');
    const vds = ctx.pinVoltage('D') - ctx.pinVoltage('S');
    const p = Math.abs(ctx.i('ch') * vds) + Math.abs(ctx.i('body.d') * vds);
    const state = vgs < M.vth ? 'cortado' : vds < vgs - M.vth ? 'conduce (óhmica)' : 'saturación';
    const issues: Issue[] = [];
    if (Math.abs(vgs) > M.vgsMax) issues.push({ severity: 'error', code: 'mos-vgs', title: `${inst.label}: Vgs = ${volts(vgs)}`, detail: 'Supera ±16 V: el óxido de puerta se perfora.', terminals: [] });
    if (vds > M.vdsMax) issues.push({ severity: 'error', code: 'mos-vds', title: `${inst.label}: Vds = ${volts(vds)}`, detail: 'Supera los 55 V. Con cargas inductivas ponga un diodo de rueda libre.', terminals: [] });
    if (p > M.pNoSink) issues.push({ severity: 'warning', code: 'mos-power', title: `${inst.label}: disipa ${watts(p)}`, detail: 'Más de ≈ 2 W necesita disipador (TO-220 al aire: 62 °C/W).', terminals: [] });
    if (vgs > M.vth && vgs < M.vth + 1 && id > 0.1)
      issues.push({ severity: 'warning', code: 'mos-gate-low', title: `${inst.label}: Vgs = ${volts(vgs)}, poco por encima de Vth`, detail: 'El MOSFET no está del todo conducido y se calienta. Use un MOSFET de nivel lógico o más tensión de puerta.', terminals: [] });
    return { values: { id, vgs, vds, p, state, rds: id > 1e-6 ? vds / id : Infinity }, issues };
  },
};
