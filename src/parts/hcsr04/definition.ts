import { PITCH } from '../../core/geometry';
import type { ComponentDefinition } from '../../core/types';
import { headerPins } from '../moduleHeader';

/** Sensor de distancia por ultrasonidos HC-SR04 (40 kHz, 2–400 cm). */
export const hcsr04: ComponentDefinition = {
  id: 'hc-sr04',
  name: 'Sensor de distancia por ultrasonidos HC-SR04',
  shortName: 'HC-SR04',
  category: 'motion-sensors',
  version: '1.0.0',
  description:
    'Un pulso de 10 µs en TRIG lanza 8 ciclos a 40 kHz; ECHO queda en alto el tiempo de ida y vuelta del sonido. El tiempo depende de la distancia y de la temperatura del aire.',
  designator: 'U',
  support: {
    visual: 'ready',
    electrical: 'ready',
    firmware: 'ready',
    notes:
      'El eco se simula con time_pulse_us / pulseIn tras un disparo en TRIG. Necesita 5 V. ECHO da 5 V: póngale un divisor (1 kΩ en serie, 2 kΩ a GND); se sigue a través de una resistencia en serie.',
  },
  footprint: () => ({ minX: 1.5 * PITCH - 22.5, maxX: 1.5 * PITCH + 22.5, minZ: -4, maxZ: 12, height: 22 }),
  pins: () =>
    headerPins([
      { id: 'vcc', label: 'Vcc', name: 'Alimentación 5 V', role: 'passive' },
      { id: 'trig', label: 'Trig', name: 'Disparo (entrada)', role: 'passive' },
      { id: 'echo', label: 'Echo', name: 'Eco (salida, nivel de VCC)', role: 'passive' },
      { id: 'gnd', label: 'Gnd', name: 'Masa', role: 'passive' },
    ]),
  params: [
    { key: 'distance', label: 'Distancia al obstáculo', kind: 'number', unit: 'cm', min: 2, max: 450, step: 1, default: 50, help: 'Fuera de 2–400 cm no hay eco válido.', hidden: true },
  ],
  electrical: {
    model: 'hcsr04',
    documentation: 'Consumo ≈ 15 mA (330 Ω); ECHO a nivel bajo en reposo; TRIG de alta impedancia. Responde si VCC ≥ 4,5 V.',
  },
  specs: [
    ['Rango', '2–400 cm'],
    ['Ángulo', '15°'],
    ['Velocidad del sonido', '331,3 + 0,606·T m/s'],
  ],
};
