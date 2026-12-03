import { PITCH } from '../../core/geometry';
import type { ComponentDefinition } from '../../core/types';
import { headerPins, moduleFootprint } from '../moduleHeader';

/** Módulo GY-302 con el sensor de luz ambiente BH1750 (I2C). */
export const bh1750Module: ComponentDefinition = {
  id: 'bh1750-module',
  name: 'Sensor de luz BH1750 (GY-302)',
  shortName: 'BH1750',
  category: 'env-sensors',
  version: '1.0.0',
  description:
    'Mide la iluminación en lux con salida digital por I2C. Dirección 0x23 con ADDR a GND o al aire, 0x5C con ADDR a VCC. Lee la luz del ambiente del banco.',
  designator: 'U',
  support: {
    visual: 'ready',
    electrical: 'ready',
    firmware: 'ready',
    notes: 'Comandos reales del BH1750 (encendido, modos H/H2/L continuos y únicos, reset) con sus tiempos de conversión. Sin ajuste de MTreg.',
  },
  footprint: () => moduleFootprint(2 * PITCH, 14, 19, 6),
  pins: () =>
    headerPins([
      { id: 'vcc', label: 'VCC', name: 'Alimentación 3–5 V', role: 'passive' },
      { id: 'gnd', label: 'GND', name: 'Masa', role: 'passive' },
      { id: 'scl', label: 'SCL', name: 'Reloj I2C', role: 'passive', notes: ['Pull-up de 4,7 kΩ a VCC en el módulo.'] },
      { id: 'sda', label: 'SDA', name: 'Datos I2C', role: 'passive', notes: ['Pull-up de 4,7 kΩ a VCC en el módulo.'] },
      { id: 'addr', label: 'ADDR', name: 'Selección de dirección', role: 'passive', notes: ['Bajo o al aire: 0x23. Alto: 0x5C.'] },
    ]),
  params: [],
  electrical: {
    model: 'bh1750',
    documentation: 'Consumo ≈ 0,2 mA; pull-ups de 4,7 kΩ en SDA y SCL; ADDR con 10 kΩ a GND. Responde en el bus si VCC ≥ 2,4 V.',
  },
  specs: [
    ['Rango', '1–65 535 lx'],
    ['Resolución', '1 lx (H), 0,5 lx (H2), 4 lx (L)'],
    ['Conversión', '120 ms (H/H2), 16 ms (L)'],
    ['Bus', 'I2C hasta 400 kHz'],
  ],
};
