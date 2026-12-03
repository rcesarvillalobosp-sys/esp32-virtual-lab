import { addDiode, ledSpec, type ElectricalModel } from '../../sim/api';
import { amps, volts } from '../../sim/format';
import { LED_COLORS } from './definition';

export const LED_NOMINAL = 0.02;
export const LED_MAX = 0.03;
export const LED_REVERSE_MAX = 5;

/**
 * LED: resistencia serie + unión de Shockley con Is y n ajustados a la Vf típica de cada color a
 * 20 mA (n = 2 para AlGaInP: rojo, naranja, amarillo; n = 3 para InGaN: verde, azul, blanco).
 * El brillo se considera proporcional a la corriente.
 */
export const ledElectrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const c = LED_COLORS[String(params.color)] ?? LED_COLORS.red;
    addDiode(ctx, 'led', ctx.pin('A'), ctx.pin('K'), ledSpec(c.vf));
  },
  report(inst, _params, ctx) {
    const i = ctx.i('led.d');
    const v = ctx.pinVoltage('A') - ctx.pinVoltage('K');
    const brightness = i > 2e-5 ? Math.min(1.6, i / LED_NOMINAL) : 0;
    const issues = [];
    if (i > LED_MAX) {
      issues.push({
        severity: 'error' as const,
        code: 'led-overcurrent',
        title: `${inst.label} se quema: ${amps(i)}`,
        detail: `Supera la corriente máxima de 30 mA. Aumente la resistencia en serie: R ≥ (Vfuente − Vf) / 0,02 A.`,
        terminals: [],
      });
    } else if (i > LED_NOMINAL * 1.03) {
      issues.push({
        severity: 'warning' as const,
        code: 'led-high-current',
        title: `${inst.label} por encima de 20 mA (${amps(i)})`,
        detail: 'Funciona, pero reduce su vida útil. Lo habitual es 5–15 mA.',
        terminals: [],
      });
    }
    if (v < -LED_REVERSE_MAX) {
      issues.push({
        severity: 'error' as const,
        code: 'led-reverse-breakdown',
        title: `${inst.label} con ${volts(-v)} en inversa`,
        detail: 'La tensión inversa máxima de un LED es 5 V: la unión puede perforarse.',
        terminals: [],
      });
    }
    return {
      values: { i, v, brightness, state: i > LED_MAX ? 'quemándose' : brightness > 0.005 ? 'encendido' : 'apagado' },
      issues,
    };
  },
};
