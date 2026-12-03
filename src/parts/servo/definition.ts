import { PITCH } from '../../core/geometry';
import type { ComponentDefinition, PinDefinition } from '../../core/types';

/** Conector hembra de 3 vías del cable del servo (marrón GND, rojo VCC, naranja SIG). */
const PINS: PinDefinition[] = (
  [
    ['gnd', 'GND', 'Masa (marrón)'],
    ['vcc', 'VCC', 'Alimentación 4,8–6 V (rojo)'],
    ['sig', 'SIG', 'Señal PWM 50 Hz (naranja)'],
  ] as const
).map(([id, label, name], k) => ({ id, label, name, local: { x: k * PITCH, z: 0 }, attachY: 3, mount: 'post' as const, role: 'passive' as const }));

/** Ancho de pulso del SG90 para 0° y 180° (µs). */
export const SERVO_PULSE = { min: 500, max: 2400 };

export const servoSg90: ComponentDefinition = {
  id: 'servo-sg90',
  name: 'Microservo SG90',
  shortName: 'Servo SG90',
  category: 'actuators',
  version: '1.0.0',
  description:
    'Servo de 180° controlado por el ancho de un pulso a 50 Hz (≈ 0,5 ms = 0°, 2,4 ms = 180°). Conecte su cable con puentes a GND, VCC (5 V) y a un GPIO con PWM.',
  designator: 'M',
  support: {
    visual: 'ready',
    electrical: 'ready',
    firmware: 'ready',
    notes: 'El ángulo sale del PWM real del firmware (frecuencia y ciclo de trabajo del GPIO unido a SIG). Sin dinámica: llega al ángulo al instante.',
  },
  footprint: () => ({ minX: -2, maxX: 2 * PITCH + 2, minZ: -40, maxZ: 3, height: 30 }),
  pins: () => PINS,
  params: [],
  electrical: { model: 'servo', documentation: 'Consumo en reposo ≈ 10 mA (500 Ω); entrada SIG de 100 kΩ. Avisa si VCC < 4 V.' },
  specs: [
    ['Par', '1,8 kg·cm a 4,8 V'],
    ['Velocidad', '0,1 s / 60°'],
    ['Pulso', '500–2400 µs a 50 Hz'],
  ],
};
