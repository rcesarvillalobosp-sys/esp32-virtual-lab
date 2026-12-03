import { addDiode, type ElectricalModel, type InstanceReport } from '../../sim/api';
import { amps, volts, watts } from '../../sim/format';
import type { Device, Element } from '../../sim/mna';
import { esp32DevkitV1 } from './definition';

/**
 * Modelo eléctrico del ESP32 DevKit V1 (aproximación documentada).
 *
 * Alimentación: USB 5 V (cable de 0,12 Ω) → diodo Schottky → VIN → regulador AMS1117-3.3 → 3V3.
 * Regulador con tres modos: regulación (3,3 V), caída (VIN − 1,1 V) y límite de corriente (1 A).
 * Consumo del chip sin Wi-Fi: ≈ 40 mA, que cae por debajo de ~2,6 V (brown-out).
 * LED rojo de encendido (3V3 → 1 kΩ → LED) y LED azul en GPIO2 (GPIO2 → 1 kΩ → LED → GND).
 * EN con pull-up de 10 kΩ. Cada GPIO conectado tiene diodos de protección a 3V3 y a GND.
 *
 * Los GPIO no ejecutan firmware todavía (fase 3). Su estado es el de reset del chip (con los
 * pull-up/pull-down internos de los pines de arranque) o el que se fije a mano en el inspector.
 * Etapa de salida: ≈ 30 Ω a 3V3 en ALTO y ≈ 25 Ω a GND en BAJO (capacidad de corriente por
 * defecto, ~20 mA); pull-up/pull-down internos de 45 kΩ.
 */

export type IoMode = 'input' | 'pullup' | 'pulldown' | 'high' | 'low';
export const IO_MODES: { value: IoMode; label: string }[] = [
  { value: 'input', label: 'Entrada' },
  { value: 'pullup', label: 'Pull-up' },
  { value: 'pulldown', label: 'Pull-down' },
  { value: 'high', label: 'Salida ALTO' },
  { value: 'low', label: 'Salida BAJO' },
];

/** Estado de los pines tras un reset: pull de los pines de arranque y UART0 TX en reposo (ALTO). */
export const RESET_IO: Record<number, IoMode> = { 1: 'high', 3: 'pullup', 2: 'pulldown', 5: 'pullup', 12: 'pulldown', 15: 'pullup' };

export const ESP32_ELEC = {
  usbV: 5.0,
  usbR: 0.12,
  regV: 3.3,
  dropout: 1.1,
  regILimit: 1.0,
  regIq: 0.005,
  chipI: 0.04,
  rOutHigh: 30,
  rOutLow: 25,
  rPull: 45e3,
  rEnPull: 10e3,
  rLed: 1e3,
  clampRs: 20,
};

export const ioKey = (gpio: number) => `io${gpio}`;
export const gpioOf = (pinName?: string) => {
  const m = /^GPIO(\d+)$/.exec(pinName ?? '');
  return m ? Number(m[1]) : null;
};

export function ioMode(params: Record<string, unknown>, gpio: number, inputOnly = false): IoMode {
  if (inputOnly) return 'input';
  const v = params[ioKey(gpio)];
  return IO_MODES.some((m) => m.value === v) ? (v as IoMode) : (RESET_IO[gpio] ?? 'input');
}

const GPIO_PINS = esp32DevkitV1.pins({}).filter((p) => p.role === 'gpio' || p.role === 'gpio-input');

/** Id del pin de la placa para un número de GPIO (p. ej. 17 → "R9"). */
export const pinIdForGpio = (() => {
  const map = new Map<number, string>();
  for (const p of GPIO_PINS) {
    const g = gpioOf(p.name);
    if (g !== null) map.set(g, p.id);
  }
  return (gpio: number) => map.get(gpio);
})();

/** Estado de un GPIO impuesto por el firmware (mismo formato que la HAL). */
export type FirmwarePin =
  | { mode: 'input' | 'pullup' | 'pulldown' }
  | { mode: 'output'; level: 0 | 1 }
  | { mode: 'pwm'; duty: number; freq: number };

/**
 * Traduce los estados de los GPIO del firmware a parámetros del modelo eléctrico. Los pines
 * PWM se fijan en ALTO o BAJO según `pwmLevel` (el simulador combina ambos estados).
 */
/** Parámetro interno con la frecuencia y el ciclo de un GPIO en PWM ("freq,duty"). */
export const pwmKey = (gpio: number) => `pwm${gpio}`;

/** Onda PWM del LEDC: ALTO durante duty·T al principio de cada periodo. */
export function pwmWave(spec: unknown): { freq: number; duty: number; high(t: number): boolean } | undefined {
  if (typeof spec !== 'string') return undefined;
  const [f, d] = spec.split(',').map(Number);
  if (!(f > 0) || !(d >= 0 && d <= 1)) return undefined;
  return { freq: f, duty: d, high: (t) => (t * f) % 1 < d };
}

export function firmwareParams(
  params: Record<string, string | number | boolean>,
  pins: Record<number, FirmwarePin>,
  pwmLevel: (gpio: number) => 0 | 1,
) {
  const out = { ...params };
  for (const [g, s] of Object.entries(pins)) {
    const gpio = Number(g);
    out[ioKey(gpio)] =
      s.mode === 'output' ? (s.level ? 'high' : 'low') : s.mode === 'pwm' ? (pwmLevel(gpio) ? 'high' : 'low') : s.mode;
    // Para el análisis transitorio: frecuencia y ciclo de trabajo reales.
    if (s.mode === 'pwm') out[pwmKey(gpio)] = `${s.freq},${s.duty}`;
  }
  return out;
}

export const esp32Electrical: ElectricalModel = {
  build(_inst, params, ctx) {
    const E = ESP32_ELEC;
    const gnd = ctx.pin('R14');
    const vin = ctx.pin('L15');
    const v3 = ctx.pin('R15');

    if (params.usb !== 'off') {
      const vbus = ctx.internal('vbus');
      const vbusR = ctx.internal('vbusR');
      ctx.add({ kind: 'V', id: ctx.id('usb'), p: vbus, n: gnd, v: E.usbV, source: true });
      ctx.add({ kind: 'R', id: ctx.id('usbR'), a: vbus, b: vbusR, r: E.usbR });
      addDiode(ctx, 'dusb', vbusR, vin, { vf: 0.35, iRef: 0.1, n: 1.05, rs: 0.05 });
    }

    // Regulador AMS1117-3.3
    const rx = ctx.internal('reg');
    const regSrc = ctx.id('regsrc');
    const dropSrc = ctx.id('dropsrc');
    const rOut: Element = { kind: 'R', id: ctx.id('regR'), a: rx, b: v3, r: 0.05 };
    const iq: Element = { kind: 'I', id: ctx.id('iq'), p: vin, n: gnd, i: E.regIq };
    const reg: Device = {
      id: ctx.id('reg'),
      mode: 'reg',
      modes: ['reg', 'dropout', 'limit', 'off'],
      elements: (m) => {
        switch (m) {
          case 'reg':
            return [
              { kind: 'V', id: regSrc, p: rx, n: gnd, v: E.regV },
              rOut,
              { kind: 'CCCS', id: ctx.id('regin'), a: vin, b: gnd, ctrl: regSrc, gain: 1 },
              iq,
            ];
          case 'dropout':
            return [{ kind: 'V', id: dropSrc, p: vin, n: rx, v: E.dropout }, rOut, iq];
          case 'limit':
            return [{ kind: 'I', id: ctx.id('ilim'), p: vin, n: v3, i: E.regILimit }, iq];
          default:
            return [];
        }
      },
      decide: (s, m) => {
        const Vin = s.v(vin) - s.v(gnd);
        const Vout = s.v(v3) - s.v(gnd);
        if (m === 'off') return Vin >= 1.8 ? 'reg' : 'off';
        // La sobrecorriente se comprueba primero: en un corto, VIN se hunde en el modo
        // equivocado y parecería que falta alimentación.
        if (m === 'reg') {
          if (s.i(regSrc) > E.regILimit) return 'limit';
          if (Vin < 1.5) return 'off';
          if (Vin - E.regV < E.dropout - 1e-4) return 'dropout';
          return 'reg';
        }
        if (m === 'dropout') {
          const iout = -s.i(dropSrc);
          if (iout > E.regILimit) return 'limit';
          if (Vin < 1.5) return 'off';
          if (Vin - E.dropout > E.regV) return 'reg';
          if (iout < -1e-3) return 'off';
          return 'dropout';
        }
        // limit
        if (Vin < 1.5) return 'off';
        const target = Math.min(E.regV, Vin - E.dropout);
        if (Vout > target + 1e-4) return Vin - E.dropout > E.regV ? 'reg' : 'dropout';
        return 'limit';
      },
    };
    ctx.device(reg);

    // Consumo del chip (≈ 40 mA), que se reduce por debajo de 2,6 V.
    ctx.add({
      kind: 'NL',
      id: ctx.id('chip'),
      a: v3,
      b: gnd,
      f: (v) => {
        const k = (v - 1.8) / 0.8;
        if (k <= 0) return { i: 0, g: 0 };
        if (k >= 1) return { i: E.chipI, g: 0 };
        return { i: E.chipI * k, g: E.chipI / 0.8 };
      },
    });

    // LED de encendido (rojo) y LED de GPIO2 (azul).
    const pl = ctx.internal('pwrled');
    ctx.add({ kind: 'R', id: ctx.id('pwrR'), a: v3, b: pl, r: E.rLed });
    addDiode(ctx, 'pwrled', pl, gnd, { vf: 1.9, iRef: 0.02, n: 2, rs: 10 });
    const bl = ctx.internal('io2led');
    ctx.add({ kind: 'R', id: ctx.id('io2R'), a: ctx.pin('R12'), b: bl, r: E.rLed });
    addDiode(ctx, 'io2led', bl, gnd, { vf: 2.9, iRef: 0.02, n: 3, rs: 15 });

    ctx.add({ kind: 'R', id: ctx.id('enPull'), a: v3, b: ctx.pin('L1'), r: E.rEnPull });

    // GPIO: etapa de salida / pulls y diodos de protección.
    for (const p of GPIO_PINS) {
      const gpio = gpioOf(p.name);
      if (gpio === null) continue;
      const node = ctx.pin(p.id);
      const mode = ioMode(params, gpio, p.role === 'gpio-input');
      const io = `io${gpio}`;
      const pwm = ctx.transient && (mode === 'high' || mode === 'low') ? pwmWave(params[pwmKey(gpio)]) : undefined;
      if (pwm) {
        // Transitorio: la etapa de salida conmuta en el tiempo (resistencias de valor medio en continua).
        // Punto de partida (continua): el equivalente medio de la salida conmutada, Vth = D·3V3 con
        // Rth = D·Rh + (1−D)·Rl, hecho con dos resistencias Rth/D (a 3V3) y Rth/(1−D) (a GND).
        const OFF = 1e9;
        const D = Math.min(1 - 1e-9, Math.max(1e-9, pwm.duty));
        const rth = D * E.rOutHigh + (1 - D) * E.rOutLow;
        ctx.add({ kind: 'R', id: ctx.id(`${io}.drv`), a: v3, b: node, r: rth / D, rt: (t) => (pwm.high(t) ? E.rOutHigh : OFF) });
        ctx.add({ kind: 'R', id: ctx.id(`${io}.drvL`), a: node, b: gnd, r: rth / (1 - D), rt: (t) => (pwm.high(t) ? OFF : E.rOutLow) });
      } else {
        if (mode === 'high') ctx.add({ kind: 'R', id: ctx.id(`${io}.drv`), a: v3, b: node, r: E.rOutHigh });
        if (mode === 'low') ctx.add({ kind: 'R', id: ctx.id(`${io}.drv`), a: node, b: gnd, r: E.rOutLow });
      }
      if (mode === 'pullup') ctx.add({ kind: 'R', id: ctx.id(`${io}.drv`), a: v3, b: node, r: E.rPull });
      if (mode === 'pulldown') ctx.add({ kind: 'R', id: ctx.id(`${io}.drv`), a: node, b: gnd, r: E.rPull });
      if (ctx.connected(p.id)) {
        addDiode(ctx, `${io}.cpos`, node, v3, { vf: 0.7, iRef: 0.01, n: 1, rs: E.clampRs });
        addDiode(ctx, `${io}.cneg`, gnd, node, { vf: 0.7, iRef: 0.01, n: 1, rs: E.clampRs });
      }
    }
  },

  report(inst, params, ctx): InstanceReport {
    const E = ESP32_ELEC;
    const vgnd = ctx.pinVoltage('R14');
    const vin = ctx.pinVoltage('L15') - vgnd;
    const v3 = ctx.pinVoltage('R15') - vgnd;
    const mode = ctx.mode('reg') ?? 'off';
    const iReg = mode === 'reg' ? ctx.i('regsrc') : mode === 'dropout' ? -ctx.i('dropsrc') : mode === 'limit' ? E.regILimit : 0;
    const iUsb = ctx.has('usb') ? ctx.i('usb') : 0;
    const pReg = Math.max(0, (vin - v3) * iReg);
    const issues: NonNullable<InstanceReport['issues']> = [];
    const values: InstanceReport['values'] = {
      vin,
      v3,
      regMode: mode,
      iReg,
      iUsb,
      pReg,
      pwrLed: Math.min(1.5, Math.max(0, ctx.i('pwrled.d') / 0.002)),
      io2Led: Math.min(1.5, Math.max(0, ctx.i('io2led.d') / 0.0015)),
      powered: v3 > 2.6,
    };

    if (mode === 'limit') {
      issues.push({
        severity: 'error',
        code: 'reg-current-limit',
        title: `${inst.label}: 3V3 en límite de corriente (${amps(E.regILimit)})`,
        detail: 'El regulador no puede mantener 3,3 V: hay un cortocircuito o demasiada carga en 3V3. El AMS1117 se calienta y entra en protección térmica.',
        terminals: [],
      });
    } else if (mode === 'dropout' && vin > 1.5) {
      issues.push({
        severity: 'warning',
        code: 'reg-dropout',
        title: `${inst.label}: tensión insuficiente en VIN (${volts(vin)})`,
        detail: 'El AMS1117 necesita ≈ 4,4 V en VIN para entregar 3,3 V. Por debajo, 3V3 cae y el ESP32 puede reiniciarse.',
        terminals: [],
      });
    }
    if (iUsb > 0.5) {
      issues.push({
        severity: 'warning',
        code: 'usb-overcurrent',
        title: `${inst.label}: consumo USB de ${amps(iUsb)}`,
        detail: 'Un puerto USB 2.0 entrega 500 mA. El puerto puede cortar la alimentación.',
        terminals: [],
      });
    }
    if (vin > 15) {
      issues.push({ severity: 'error', code: 'vin-overvoltage', title: `${inst.label}: ${volts(vin)} en VIN`, detail: 'El AMS1117 admite como máximo 15 V en la entrada.', terminals: [] });
    } else if (pReg > 0.8) {
      issues.push({
        severity: 'warning',
        code: 'reg-hot',
        title: `${inst.label}: el regulador disipa ${watts(pReg)}`,
        detail: 'Un SOT-223 sin disipador soporta ≈ 0,8–1 W. Baje la tensión de VIN o reduzca la carga en 3V3.',
        terminals: [],
      });
    }

    for (const p of GPIO_PINS) {
      const gpio = gpioOf(p.name);
      if (gpio === null) continue;
      const v = ctx.pinVoltage(p.id) - vgnd;
      const io = `io${gpio}`;
      const mode = ioMode(params, gpio, p.role === 'gpio-input');
      // Corriente que SALE del pin hacia el circuito externo.
      let iOut = 0;
      if (ctx.has(`${io}.drv`)) iOut += mode === 'high' || mode === 'pullup' ? ctx.i(`${io}.drv`) : -ctx.i(`${io}.drv`);
      const iClamp = (ctx.has(`${io}.cpos.d`) ? ctx.i(`${io}.cpos.d`) : 0) - (ctx.has(`${io}.cneg.d`) ? ctx.i(`${io}.cneg.d`) : 0);
      iOut -= iClamp;
      if (gpio === 2) iOut -= ctx.i('io2R');
      values[`${io}.v`] = v;
      values[`${io}.i`] = iOut;
      const ref = { instance: inst.id, pin: p.id };
      if (v > 3.6 || v < -0.3) {
        issues.push({
          severity: 'error',
          code: 'gpio-overvoltage',
          title: `${p.name}: ${volts(v)} fuera de rango`,
          detail: 'Los GPIO del ESP32 admiten de −0,3 V a 3,6 V. Con más tensión conducen los diodos de protección y el pin puede dañarse. Use un divisor o un conversor de nivel.',
          terminals: [ref],
        });
      }
      const driving = mode === 'high' || mode === 'low';
      if (driving && Math.abs(iOut) > 0.04) {
        issues.push({
          severity: 'error',
          code: 'gpio-overcurrent',
          title: `${p.name}: ${amps(Math.abs(iOut))} supera 40 mA`,
          detail: 'Es la corriente máxima absoluta de un GPIO. Añada una resistencia en serie o use un transistor.',
          terminals: [ref],
        });
      } else if (driving && Math.abs(iOut) > 0.02) {
        issues.push({
          severity: 'warning',
          code: 'gpio-high-current',
          title: `${p.name}: ${amps(Math.abs(iOut))} (recomendado ≤ 20 mA)`,
          detail: 'El pin aguanta, pero la tensión de salida cae y el chip se calienta. Aumente la resistencia en serie.',
          terminals: [ref],
        });
      }
      if (Math.abs(iClamp) > 1e-3) {
        issues.push({
          severity: 'warning',
          code: 'gpio-clamp',
          title: `${p.name}: conducen los diodos de protección (${amps(Math.abs(iClamp))})`,
          detail: 'La tensión del pin está fuera de 0–3,3 V. Si la placa está sin alimentar, se alimenta a través del pin, lo que puede dañarla.',
          terminals: [ref],
        });
      }
    }
    return { values, issues };
  },
};
