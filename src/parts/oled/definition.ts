import { PITCH } from '../../core/geometry';
import type { ComponentDefinition } from '../../core/types';
import { headerPins, moduleFootprint } from '../moduleHeader';

export const OLED_W = 27.3;
export const OLED_D = 27.8;
/** Zona activa de la pantalla de 0,96" (128 × 64 píxeles). */
export const OLED_ACTIVE = { w: 21.7, h: 10.9 };

/** Pantalla OLED de 0,96" con controlador SSD1306 (I2C, 128 × 64). */
export const oledModule: ComponentDefinition = {
  id: 'oled-ssd1306',
  name: 'Pantalla OLED 0,96" SSD1306 (I2C)',
  shortName: 'OLED SSD1306',
  category: 'actuators',
  version: '1.0.0',
  description:
    'Pantalla monocroma de 128 × 64 píxeles. El firmware la controla con los comandos reales del SSD1306 (bomba de carga, direccionamiento, GDDRAM) por I2C.',
  designator: 'DS',
  support: {
    visual: 'ready',
    electrical: 'ready',
    firmware: 'ready',
    notes: 'Emulación del controlador a nivel de comando. Sin desplazamiento por hardware (scroll) ni modo de 128 × 32.',
  },
  footprint: () => moduleFootprint(1.5 * PITCH, OLED_W, OLED_D, 6),
  pins: () =>
    headerPins([
      { id: 'gnd', label: 'GND', name: 'Masa', role: 'passive' },
      { id: 'vcc', label: 'VCC', name: 'Alimentación 3,3–5 V', role: 'passive' },
      { id: 'scl', label: 'SCL', name: 'Reloj I2C', role: 'passive', notes: ['Pull-up de 4,7 kΩ en el módulo.'] },
      { id: 'sda', label: 'SDA', name: 'Datos I2C', role: 'passive', notes: ['Pull-up de 4,7 kΩ en el módulo.'] },
    ]),
  params: [
    {
      key: 'address',
      label: 'Dirección I2C',
      kind: 'select',
      default: '60',
      options: [
        { value: '60', label: '0x3C (puente de fábrica)' },
        { value: '61', label: '0x3D (resistencia movida)' },
      ],
    },
  ],
  electrical: {
    model: 'ssd1306',
    documentation: 'Consumo ≈ 10–20 mA con la pantalla activa (modelado como 330 Ω); regulador propio; pull-ups de 4,7 kΩ. Responde si VCC ≥ 3 V.',
  },
  specs: [
    ['Resolución', '128 × 64'],
    ['Controlador', 'SSD1306'],
    ['Bus', 'I2C, 400 kHz'],
  ],
};
