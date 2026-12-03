import type { ElectricalModel } from '../../sim/api';
import { amps } from '../../sim/format';
import { PSU_LIMITS } from './definition';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const psuSetpoints = (params: Record<string, unknown>) => ({
  v: clamp(Number(params.voltage) || 0, 0, PSU_LIMITS.vMax),
  i: clamp(Number(params.current) || 0, 0, PSU_LIMITS.iMax),
  on: params.output === 'on',
});

/**
 * Fuente CV/CC. En CV: fuente de tensión + 10 mΩ. En CC: fuente de corriente igual al límite.
 * El bucle de modos del solucionador elige el modo coherente con la carga.
 */
export const psuElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const sp = psuSetpoints(params);
    if (!sp.on) return;
    const pos = ctx.pin('pos');
    const neg = ctx.pin('neg');
    const x = ctx.internal('out');
    const src = ctx.id('src');
    ctx.device({
      id: ctx.id('reg'),
      mode: 'cv',
      modes: ['cv', 'cc'],
      elements: (m) =>
        m === 'cv'
          ? [
              { kind: 'V', id: src, p: x, n: neg, v: sp.v, source: true },
              { kind: 'R', id: ctx.id('rout'), a: x, b: pos, r: 0.01 },
            ]
          : [
              { kind: 'I', id: ctx.id('cc'), p: neg, n: pos, i: sp.i, source: true },
              { kind: 'R', id: ctx.id('bleed'), a: pos, b: neg, r: 1e6 },
            ],
      decide: (s, m) => {
        if (m === 'cv') return s.i(src) > sp.i + 1e-6 ? 'cc' : 'cv';
        return s.v(pos) - s.v(neg) > sp.v + 1e-6 ? 'cv' : 'cc';
      },
    });
  },
  report(inst, params, ctx) {
    const sp = psuSetpoints(params);
    const mode = sp.on ? (ctx.mode('reg') === 'cc' ? 'CC' : 'CV') : 'OFF';
    const v = ctx.pinVoltage('pos') - ctx.pinVoltage('neg');
    const i = !sp.on ? 0 : mode === 'CC' ? sp.i - ctx.i('bleed') : ctx.i('src');
    const issues =
      mode === 'CC'
        ? [
            {
              severity: 'warning' as const,
              code: 'psu-current-limit',
              title: `${inst.label} limitando corriente (CC)`,
              detail: `La carga pide más de ${amps(sp.i)} y la fuente baja la tensión para no superarlos. Si no lo esperaba, busque un cortocircuito.`,
              terminals: [],
            },
          ]
        : [];
    return { values: { mode, v, i, p: v * i, vset: sp.v, iset: sp.i }, issues };
  },
};
