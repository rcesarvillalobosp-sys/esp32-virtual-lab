import type { ElectricalModel } from '../../sim/api';
import { FG_LIMITS, waveValue, type Waveform } from './definition';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const fgSettings = (params: Record<string, unknown>) => ({
  wave: (['sine', 'square', 'triangle'].includes(String(params.wave)) ? params.wave : 'sine') as Waveform,
  freq: clamp(Number(params.freq) || 1000, FG_LIMITS.fMin, FG_LIMITS.fMax),
  vpp: clamp(Number(params.vpp) || 0, 0, FG_LIMITS.vppMax),
  offset: clamp(Number(params.offset) || 0, -FG_LIMITS.offsetMax, FG_LIMITS.offsetMax),
  on: params.output === 'on',
});

export const funcGenElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const s = fgSettings(params);
    if (!s.on) return;
    const x = ctx.internal('src');
    ctx.add({
      kind: 'V',
      id: ctx.id('src'),
      p: x,
      n: ctx.pin('com'),
      v: s.offset, // valor medio: es lo que ve el análisis en continua
      source: true,
      wave: (t) => waveValue(s.wave, s.freq, s.vpp, s.offset, t),
    });
    ctx.add({ kind: 'R', id: ctx.id('r50'), a: x, b: ctx.pin('out'), r: 50 });
  },
  report(_inst, params, ctx) {
    const s = fgSettings(params);
    return { values: { on: s.on, freq: s.freq, vpp: s.vpp, offset: s.offset, vMean: ctx.pinVoltage('out') - ctx.pinVoltage('com') } };
  },
};
