import type { ElectricalModel, InstanceReport } from '../../sim/api';
import { amps, volts } from '../../sim/format';
import { MOTOR, MOTOR_LOADS, type MotorLoad } from './definition';

type Issue = NonNullable<InstanceReport['issues']>[number];

export const rpmOf = (omega: number) => (omega * 60) / (2 * Math.PI);
const loadOf = (params: Record<string, unknown>) => MOTOR_LOADS[(params.load as MotorLoad) ?? 'fan'] ?? MOTOR_LOADS.fan;

/**
 * Motor DC: + → Ra → La → fcem (VCVS = k·ω) → amperímetro 0 V → −.
 * Mecánica (nodo ω referido a 0): J como condensador, fricción como conductancia y el par k·i
 * como fuente de corriente controlada por el amperímetro. Régimen permanente sin carga:
 * ω = k·i / b e i·(Ra + k²/b) = V.
 */
export const dcMotorElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const m = MOTOR;
    const p = ctx.pin('p');
    const n = ctx.pin('n');
    const a = ctx.internal('a');
    const l = ctx.internal('l');
    const e = ctx.internal('e');
    const w = ctx.internal('w');
    ctx.add({ kind: 'R', id: ctx.id('ra'), a: p, b: a, r: m.ra });
    ctx.add({ kind: 'L', id: ctx.id('la'), a, b: l, l: m.la });
    ctx.add({ kind: 'VCVS', id: ctx.id('emf'), p: l, n: e, cp: w, cn: 0, gain: m.k });
    ctx.add({ kind: 'V', id: ctx.id('ia'), p: e, n, v: 0 });
    // mecánica: Σ par = J·dω/dt + b·ω
    ctx.add({ kind: 'CCCS', id: ctx.id('tau'), a: w, b: 0, ctrl: ctx.id('ia'), gain: m.k });
    ctx.add({ kind: 'C', id: ctx.id('j'), a: w, b: 0, c: m.j });
    ctx.add({ kind: 'R', id: ctx.id('b'), a: w, b: 0, r: 1 / (m.b + loadOf(params).b) });
  },
  report(inst, params, ctx) {
    const m = MOTOR;
    const i = -ctx.i('ia'); // corriente de + a − por dentro del motor
    const v = ctx.pinVoltage('p') - ctx.pinVoltage('n');
    // ω = tensión del nodo mecánico respecto a la referencia: se obtiene de la fcem.
    const omega = (v - i * m.ra) / m.k;
    const stalled = params.load === 'stall';
    const issues: Issue[] = [];
    if (Math.abs(v) > m.vMax * 1.2)
      issues.push({ severity: 'warning', code: 'motor-overvoltage', title: `${inst.label}: ${volts(v)} en bornes`, detail: 'Es un motor de 3–6 V: más tensión acorta mucho la vida de las escobillas.', terminals: [] });
    if (Math.abs(i) > 1.5)
      issues.push({ severity: 'warning', code: 'motor-stall', title: `${inst.label}: ${amps(Math.abs(i))}${stalled ? ' con el eje bloqueado' : ''}`, detail: 'Corriente de arranque o bloqueo: el bobinado se calienta en segundos. El driver debe soportar esta corriente.', terminals: [] });
    return {
      values: {
        i,
        v,
        omega: stalled ? 0 : omega,
        rpm: stalled ? 0 : rpmOf(omega),
        torque: m.k * i,
        pIn: v * i,
        pMech: stalled ? 0 : m.k * i * omega,
        state: Math.abs(omega) < 1 ? 'parado' : omega > 0 ? 'gira (horario)' : 'gira (antihorario)',
      },
      issues,
    };
  },
};
