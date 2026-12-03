/**
 * Modelos eléctricos de los módulos digitales (sensores y actuadores con tira de pines).
 * Representan lo que ve el circuito: consumo, resistencias de pull-up del módulo y salidas.
 * El comportamiento digital (I2C, DHT, ultrasonidos) lo emula el firmware con estos datos.
 */
import type { ElectricalModel, InstanceReport } from '../sim/api';
import { volts } from '../sim/format';
import { DHT_SPECS } from './dht/definition';

type Issue = NonNullable<InstanceReport['issues']>[number];

const supply = (ctx: { pinVoltage(p: string): number }, vcc = 'vcc', gnd = 'gnd') => ctx.pinVoltage(vcc) - ctx.pinVoltage(gnd);

const lowSupply = (label: string, part: string, v: number, min: number): Issue => ({
  severity: 'warning',
  code: 'module-undervoltage',
  title: `${label}: ${part} con ${volts(v)} en VCC`,
  detail: `Necesita al menos ${min.toString().replace('.', ',')} V; con menos no responde.`,
  terminals: [],
});

export const dhtElectrical: ElectricalModel = {
  build(_i, _p, ctx) {
    const vcc = ctx.pin('vcc');
    const gnd = ctx.pin('gnd');
    ctx.add({ kind: 'R', id: ctx.id('load'), a: vcc, b: gnd, r: 2200 });
    ctx.add({ kind: 'R', id: ctx.id('pull'), a: vcc, b: ctx.pin('out'), r: 10_000 });
  },
  report(inst, params, ctx) {
    const kind = params.kind === 'dht11' ? 'dht11' : 'dht22';
    const v = supply(ctx);
    const powered = v >= DHT_SPECS[kind].vMin - 0.05;
    return {
      values: { powered, kind, temperature: ctx.env.temperature, humidity: ctx.env.humidity },
      issues: !powered && v > 0.5 ? [lowSupply(inst.label, kind.toUpperCase(), v, DHT_SPECS[kind].vMin)] : [],
    };
  },
};

/** BH1750 (GY-302): 0,2 mA, pull-ups de 4,7 kΩ en SDA/SCL, ADDR con pull-down de 10 kΩ. */
export const bh1750Electrical: ElectricalModel = {
  build(_i, _p, ctx) {
    const vcc = ctx.pin('vcc');
    const gnd = ctx.pin('gnd');
    ctx.add({ kind: 'R', id: ctx.id('load'), a: vcc, b: gnd, r: 16_500 });
    ctx.add({ kind: 'R', id: ctx.id('psda'), a: vcc, b: ctx.pin('sda'), r: 4700 });
    ctx.add({ kind: 'R', id: ctx.id('pscl'), a: vcc, b: ctx.pin('scl'), r: 4700 });
    ctx.add({ kind: 'R', id: ctx.id('paddr'), a: ctx.pin('addr'), b: gnd, r: 10_000 });
  },
  report(inst, _p, ctx) {
    const v = supply(ctx);
    const addrHigh = ctx.pinVoltage('addr') - ctx.pinVoltage('gnd') > 0.7 * v;
    const powered = v >= 2.4;
    return {
      values: { powered, address: addrHigh ? 0x5c : 0x23, lux: ctx.env.lux },
      issues: !powered && v > 0.5 ? [lowSupply(inst.label, 'BH1750', v, 2.4)] : [],
    };
  },
};

/** OLED SSD1306 0,96": ≈ 10 mA con la pantalla activa, pull-ups de 4,7 kΩ, regulador 3,3–5 V. */
export const oledElectrical: ElectricalModel = {
  build(_i, _p, ctx) {
    const vcc = ctx.pin('vcc');
    ctx.add({ kind: 'R', id: ctx.id('load'), a: vcc, b: ctx.pin('gnd'), r: 330 });
    ctx.add({ kind: 'R', id: ctx.id('psda'), a: vcc, b: ctx.pin('sda'), r: 4700 });
    ctx.add({ kind: 'R', id: ctx.id('pscl'), a: vcc, b: ctx.pin('scl'), r: 4700 });
  },
  report(inst, params, ctx) {
    const v = supply(ctx);
    const powered = v >= 3.0;
    return {
      values: { powered, address: Number(params.address ?? 0x3c) },
      issues: !powered && v > 0.5 ? [lowSupply(inst.label, 'OLED SSD1306', v, 3)] : [],
    };
  },
};

/**
 * HC-SR04: 15 mA a 5 V; ECHO en reposo a nivel bajo (excursión de 0 a VCC en cada eco).
 * Con 5 V, ECHO entrega pulsos de 5 V: si va directo a un GPIO del ESP32, el gestor de firmware avisa.
 */
export const sonarElectrical: ElectricalModel = {
  build(_i, _p, ctx) {
    const gnd = ctx.pin('gnd');
    ctx.add({ kind: 'R', id: ctx.id('load'), a: ctx.pin('vcc'), b: gnd, r: 330 });
    ctx.add({ kind: 'R', id: ctx.id('echo'), a: ctx.pin('echo'), b: gnd, r: 100 });
    ctx.add({ kind: 'R', id: ctx.id('trig'), a: ctx.pin('trig'), b: gnd, r: 100_000 });
  },
  report(inst, params, ctx) {
    const v = supply(ctx);
    const powered = v >= 4.5;
    const issues: Issue[] = [];
    if (!powered && v > 0.5) issues.push(lowSupply(inst.label, 'HC-SR04', v, 4.5));
    return { values: { powered, distanceCm: Number(params.distance ?? 50) }, issues };
  },
};

/**
 * Módulo de relé de 5 V con transistor: bobina de 70 Ω (≈ 71 mA a 5 V). Conmuta si la entrada
 * activa supera 1,2 V y la bobina recibe al menos el 75 % de su tensión nominal (3,75 V).
 * Contactos: 50 mΩ cerrados.
 */
export const relayElectrical: ElectricalModel = {
  build(_i, params, ctx) {
    const vcc = ctx.pin('vcc');
    const gnd = ctx.pin('gnd');
    const inp = ctx.pin('in');
    const activeLow = params.trigger === 'low';
    ctx.add({ kind: 'R', id: ctx.id('rin'), a: activeLow ? vcc : inp, b: activeLow ? inp : gnd, r: 4700 });
    const com = ctx.pin('com');
    ctx.device({
      id: ctx.id('coil'),
      mode: 'off',
      modes: ['off', 'on'],
      elements: (m) =>
        m === 'on'
          ? [
              { kind: 'R', id: ctx.id('coilR'), a: vcc, b: gnd, r: 70 },
              { kind: 'R', id: ctx.id('no'), a: com, b: ctx.pin('no'), r: 0.05 },
            ]
          : [{ kind: 'R', id: ctx.id('nc'), a: com, b: ctx.pin('nc'), r: 0.05 }],
      decide: (s, m) => {
        const vin = s.v(inp) - s.v(gnd);
        const vs = s.v(vcc) - s.v(gnd);
        const drive = activeLow ? vs - vin > 1.2 : vin > (m === 'on' ? 1.0 : 1.2);
        return drive && vs >= (m === 'on' ? 0.5 : 3.75) ? 'on' : 'off';
      },
    });
  },
  report(inst, params, ctx) {
    const on = ctx.mode('coil') === 'on';
    const vs = supply(ctx);
    const vin = ctx.pinVoltage('in') - ctx.pinVoltage('gnd');
    const activeLow = params.trigger === 'low';
    const wants = activeLow ? vs - vin > 1.2 : vin > 1.2;
    const issues: Issue[] = [];
    if (wants && !on)
      issues.push({
        severity: 'warning',
        code: 'relay-low-coil',
        title: `${inst.label}: la bobina no tiene tensión suficiente (${volts(vs)})`,
        detail: 'El relé de 5 V necesita al menos 3,75 V en VCC para cerrar. Aliméntelo desde VIN (5 V), no desde 3V3.',
        terminals: [],
      });
    return { values: { on, powered: vs >= 3, coilCurrent: on ? vs / 70 : 0 }, issues };
  },
};

/** Servo SG90: ≈ 10 mA en reposo; la señal es de alta impedancia. Necesita 4,8–6 V para par nominal. */
export const servoElectrical: ElectricalModel = {
  build(_i, _p, ctx) {
    const gnd = ctx.pin('gnd');
    ctx.add({ kind: 'R', id: ctx.id('load'), a: ctx.pin('vcc'), b: gnd, r: 500 });
    ctx.add({ kind: 'R', id: ctx.id('sig'), a: ctx.pin('sig'), b: gnd, r: 100_000 });
  },
  report(inst, _p, ctx) {
    const v = supply(ctx);
    const issues: Issue[] = [];
    if (v > 0.5 && v < 4.0)
      issues.push({
        severity: 'warning',
        code: 'servo-undervoltage',
        title: `${inst.label}: servo alimentado con ${volts(v)}`,
        detail: 'El SG90 necesita 4,8–6 V. Con menos pierde par o se reinicia; aliméntelo desde VIN (5 V).',
        terminals: [],
      });
    return { values: { powered: v >= 3.0, supply: v }, issues };
  },
};

/** Zumbador activo (oscilador interno, ≈ 2,3 kHz): ≈ 220 Ω equivalentes, suena por encima de 2 V. */
export const buzzerElectrical: ElectricalModel = {
  build(_i, _p, ctx) {
    ctx.add({ kind: 'R', id: ctx.id('r'), a: ctx.pin('pos'), b: ctx.pin('neg'), r: 220 });
  },
  report(_inst, _p, ctx) {
    const v = ctx.pinVoltage('pos') - ctx.pinVoltage('neg');
    return { values: { sounding: v >= 2, level: Math.max(0, Math.min(1, (v - 1) / 2.3)), current: ctx.i('r'), v } };
  },
};

