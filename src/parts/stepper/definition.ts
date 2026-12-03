import { PITCH } from '../../core/geometry';
import type { ComponentDefinition } from '../../core/types';
import { headerPins, moduleFootprint } from '../moduleHeader';

export const ULN_W = 35;
export const ULN_D = 32;
/** El motor queda detrás de la placa (−Z), unido por su cable. */
export const STEPPER_MOTOR_Z = -ULN_D - 20;

/** ULN2003: darlington de dos transistores por canal con las resistencias internas del chip. */
export const ULN = { rIn: 2700, rBE1: 7200, rBE2: 3000, coilR: 50, coilL: 0.025, ledR: 1000 };
export const ULN_BJT = { is: 1e-14, isBC: 2e-14, betaF: 60, betaR: 2, rb: 1, rc: 0.5 };

export const stepperUln2003: ComponentDefinition = {
  id: 'stepper-28byj48',
  name: 'Motor paso a paso 28BYJ-48 con driver ULN2003',
  shortName: 'Paso a paso 28BYJ-48',
  category: 'actuators',
  version: '1.0.0',
  description:
    'Motor unipolar de 5 V con reductora (≈ 4076 medios pasos por vuelta) y su placa ULN2003. IN1–IN4 activan las bobinas A–D; el firmware genera la secuencia de pasos.',
  designator: 'M',
  support: {
    visual: 'ready',
    electrical: 'ready',
    firmware: 'ready',
    notes:
      'Cada canal es un darlington (Ebers-Moll) con diodo de rueda libre; bobinas de 50 Ω. El giro sigue la secuencia real de los GPIO con su instante: pierde pasos por encima de ≈ 830 medios pasos/s.',
  },
  footprint: () => ({ ...moduleFootprint(2.5 * PITCH, ULN_W, ULN_D + 40, 20) }),
  pins: () =>
    headerPins([
      { id: 'in1', label: 'IN1', name: 'Entrada 1 (bobina A)', role: 'passive' },
      { id: 'in2', label: 'IN2', name: 'Entrada 2 (bobina B)', role: 'passive' },
      { id: 'in3', label: 'IN3', name: 'Entrada 3 (bobina C)', role: 'passive' },
      { id: 'in4', label: 'IN4', name: 'Entrada 4 (bobina D)', role: 'passive' },
      { id: 'gnd', label: '−', name: 'GND', role: 'passive' },
      { id: 'vcc', label: '+', name: 'Alimentación del motor (5 V)', role: 'passive', notes: ['Común de las bobinas y de los diodos de rueda libre.'] },
    ]),
  params: [],
  electrical: {
    model: 'stepper-uln2003',
    documentation:
      'Por canal: IN → 2,7 kΩ → darlington (7,2 kΩ y 3 kΩ base-emisor) → OUT; bobina de 50 Ω y 25 mH de + a OUT; diodo de OUT a +; LED con 1 kΩ. Las 4 bobinas comparten el + (común).',
  },
  specs: [
    ['Tensión', '5 V'],
    ['Corriente por bobina', '≈ 80–100 mA'],
    ['Medios pasos por vuelta', '4076 (64 × 63,68)'],
    ['Par', '≈ 34 mN·m'],
  ],
};
