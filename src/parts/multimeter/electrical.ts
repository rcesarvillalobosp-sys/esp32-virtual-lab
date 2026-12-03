import type { ElectricalModel, InstanceReport } from '../../sim/api';
import { amps, meterDigits } from '../../sim/format';
import type { DmmMode } from './definition';

export const DMM_MODEL = {
  rin: 10e6,
  shuntMA: 1.1,
  shuntA: 0.011,
  fuseMA: 0.4,
  fuseA: 10,
  ohmVoc: 1.0,
  ohmRanges: [1e3, 1e4, 1e5, 1e6, 1e7],
  contRef: 1e3,
  contBeep: 50,
  diodeVoc: 3.0,
  diodeRef: 2.2e3,
};

export const dmmMode = (params: Record<string, unknown>): DmmMode => (String(params.mode ?? 'vdc') as DmmMode);

/**
 * Multímetro. Los jacks de corriente tienen su derivación SIEMPRE unida a COM, como en la
 * mayoría de multímetros: medir tensión con la punta roja en "mA" provoca un cortocircuito y
 * funde el fusible. El óhmetro es radiométrico: aplica 1 V a través de una resistencia de
 * referencia y calcula Rx = Rref·V / (Voc − V), con autorrango.
 */
export const dmmElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const com = ctx.pin('COM');
    const vo = ctx.pin('VO');
    if (params.fuseMA !== 'blown') ctx.add({ kind: 'R', id: ctx.id('shuntMA'), a: ctx.pin('mA'), b: com, r: DMM_MODEL.shuntMA });
    if (params.fuseA !== 'blown') ctx.add({ kind: 'R', id: ctx.id('shuntA'), a: ctx.pin('A'), b: com, r: DMM_MODEL.shuntA });

    const mode = dmmMode(params);
    if (mode === 'vdc') {
      ctx.add({ kind: 'R', id: ctx.id('rin'), a: vo, b: com, r: DMM_MODEL.rin });
    } else if (mode === 'ohm' || mode === 'cont' || mode === 'diode') {
      const x = ctx.internal('test');
      const voc = mode === 'diode' ? DMM_MODEL.diodeVoc : DMM_MODEL.ohmVoc;
      const testV = { kind: 'V' as const, id: ctx.id('test'), p: x, n: com, v: voc };
      if (mode === 'ohm') {
        const ranges = DMM_MODEL.ohmRanges;
        ctx.device({
          id: ctx.id('range'),
          mode: '0',
          modes: ranges.map((_, k) => String(k)),
          elements: (m) => [testV, { kind: 'R', id: ctx.id('rref'), a: x, b: vo, r: ranges[Number(m)] }],
          decide: (s, m) => {
            const k = Number(m);
            const ratio = (s.v(vo) - s.v(com)) / voc;
            if (ratio > 0.92 && k < ranges.length - 1) return String(k + 1);
            if (ratio < 0.06 && k > 0) return String(k - 1);
            return m;
          },
        });
      } else {
        ctx.add(testV);
        ctx.add({ kind: 'R', id: ctx.id('rref'), a: x, b: vo, r: mode === 'diode' ? DMM_MODEL.diodeRef : DMM_MODEL.contRef });
      }
    }
  },

  report(inst, params, ctx): InstanceReport {
    const mode = dmmMode(params);
    const vAcross = ctx.pinVoltage('VO') - ctx.pinVoltage('COM');
    const iMA = params.fuseMA !== 'blown' ? ctx.i('shuntMA') : 0;
    const iA = params.fuseA !== 'blown' ? ctx.i('shuntA') : 0;
    const events: InstanceReport['events'] = [];
    const issues: NonNullable<InstanceReport['issues']> = [];

    if (params.fuseMA !== 'blown' && Math.abs(iMA) > DMM_MODEL.fuseMA * 1.1) {
      events.push({
        param: 'fuseMA',
        value: 'blown',
        message: `${inst.label}: el fusible de 400 mA se fundió (pasaron ${amps(Math.abs(iMA))} por el jack mA).`,
      });
    }
    if (params.fuseA !== 'blown' && Math.abs(iA) > DMM_MODEL.fuseA * 1.1) {
      events.push({
        param: 'fuseA',
        value: 'blown',
        message: `${inst.label}: el fusible de 10 A se fundió (pasaron ${amps(Math.abs(iA))} por el jack 10A).`,
      });
    }
    for (const [p, name] of [
      ['fuseMA', '400 mA'],
      ['fuseA', '10 A'],
    ] as const) {
      if (params[p] === 'blown') {
        issues.push({
          severity: 'error',
          code: 'dmm-fuse-blown',
          title: `${inst.label}: fusible de ${name} fundido`,
          detail: 'Ese jack no mide corriente hasta que reemplace el fusible (inspector del multímetro). Suele pasar al medir tensión con la punta en un jack de corriente.',
          terminals: [],
        });
      }
    }

    let display = '';
    let unit = '';
    let value = NaN;
    let beep = false;
    switch (mode) {
      case 'off':
        break;
      case 'vdc': {
        value = vAcross;
        const d = meterDigits(value, 'V', 1000);
        display = d.text;
        unit = d.unit;
        break;
      }
      case 'ma': {
        value = iMA;
        const d = meterDigits(value, 'A', 0.6);
        display = params.fuseMA === 'blown' ? 'FUSE' : d.text;
        unit = d.unit;
        break;
      }
      case 'a': {
        value = iA;
        const d = meterDigits(value, 'A', 10);
        display = params.fuseA === 'blown' ? 'FUSE' : d.text;
        unit = d.unit;
        break;
      }
      case 'ohm':
      case 'cont': {
        const rref = mode === 'cont' ? DMM_MODEL.contRef : DMM_MODEL.ohmRanges[Number(ctx.mode('range') ?? 0)];
        const voc = DMM_MODEL.ohmVoc;
        if (vAcross >= voc * 0.995) {
          display = 'OL';
          unit = mode === 'cont' ? 'Ω' : 'MΩ';
          value = Infinity;
        } else {
          value = (rref * vAcross) / (voc - vAcross);
          const d = meterDigits(value, 'Ω', mode === 'cont' ? 600 : 60e6);
          display = d.text;
          unit = d.unit;
        }
        beep = mode === 'cont' && value >= -1 && value < DMM_MODEL.contBeep;
        if (ctx.islandHasSource('VO')) {
          issues.push({
            severity: 'warning',
            code: 'dmm-ohm-powered',
            title: `${inst.label}: midiendo resistencia con el circuito alimentado`,
            detail: 'El óhmetro inyecta su propia corriente; con fuentes activas la lectura no es la resistencia real. Desconecte la alimentación antes de medir.',
            terminals: [],
          });
        }
        break;
      }
      case 'diode': {
        value = vAcross;
        if (vAcross > 2.9) {
          display = 'OL';
          unit = 'V';
        } else {
          const d = meterDigits(value, 'V', 3);
          display = d.text;
          unit = d.unit;
        }
        break;
      }
    }
    return { values: { mode, display, unit, value, beep, iMA, iA, vAcross }, issues, events };
  },
};
