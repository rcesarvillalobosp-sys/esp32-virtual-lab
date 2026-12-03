import { PITCH } from '../../core/geometry';
import type { ComponentDefinition } from '../../core/types';
import { headerPins, moduleFootprint } from '../moduleHeader';

/** Módulo DHT22 / DHT11 de 3 pines (+, OUT, −) con resistencia de pull-up de 10 kΩ. */
export const DHT_SPECS = {
  dht22: { vMin: 3.3, label: 'DHT22 (AM2302): −40–80 °C ±0,5 °C, 0–100 % ±2 %, resolución 0,1' },
  dht11: { vMin: 3.0, label: 'DHT11: 0–50 °C ±2 °C, 20–90 % ±5 %, resolución 1' },
} as const;

export const dhtModule: ComponentDefinition = {
  id: 'dht-module',
  name: 'Sensor de temperatura y humedad DHT22 / DHT11',
  shortName: 'DHT22 / DHT11',
  category: 'env-sensors',
  version: '1.0.0',
  description:
    'Módulo con sensor capacitivo de humedad y termistor; protocolo de un hilo propio. Mide la temperatura y la humedad del ambiente del banco.',
  designator: 'DHT',
  support: {
    visual: 'ready',
    electrical: 'ready',
    firmware: 'ready',
    notes: 'El protocolo de un hilo se simula a nivel de API (dht.DHT22 / DHT de Adafruit): la placa debe estar alimentada y su OUT cableado al GPIO leído.',
  },
  footprint: () => moduleFootprint(PITCH, 15.5, 25, 14),
  pins: () =>
    headerPins([
      { id: 'vcc', label: '+', name: 'VCC (3,3–5 V)', role: 'passive' },
      { id: 'out', label: 'OUT', name: 'Datos (un hilo)', role: 'passive', notes: ['Tiene pull-up de 10 kΩ a VCC en el módulo.'] },
      { id: 'gnd', label: '−', name: 'GND', role: 'passive' },
    ]),
  params: [
    {
      key: 'kind',
      label: 'Sensor',
      kind: 'select',
      default: 'dht22',
      options: [
        { value: 'dht22', label: DHT_SPECS.dht22.label },
        { value: 'dht11', label: DHT_SPECS.dht11.label },
      ],
    },
  ],
  electrical: { model: 'dht', documentation: 'Consumo ≈ 1,5 mA (2,2 kΩ entre VCC y GND); pull-up de 10 kΩ de OUT a VCC. Alimentado si VCC ≥ 3,3 V (DHT22) o 3,0 V (DHT11).' },
  specs: [
    ['Alimentación', '3,3–6 V'],
    ['Periodo mínimo de lectura', '2 s (DHT22), 1 s (DHT11)'],
    ['Interfaz', 'un hilo, 40 bits por lectura'],
  ],
};
