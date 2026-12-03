import type { CategoryId } from '../core/types';

/**
 * Componentes del catálogo que todavía no están implementados. Se muestran en el catálogo
 * como pendientes, con la fase en la que llegan, y no se pueden colocar.
 */
export interface PlannedPart {
  name: string;
  category: CategoryId;
  phase: number;
}

const p = (category: CategoryId, phase: number, names: string[]): PlannedPart[] =>
  names.map((name) => ({ name, category, phase }));

export const PLANNED_PARTS: PlannedPart[] = [
  ...p('microcontrollers', 7, [
    'ESP32-WROOM-32 (módulo)',
    'ESP32-S3 DevKitC',
    'ESP32-C3 DevKitM',
    'ESP32-C6 DevKitC',
    'ESP8266 NodeMCU',
    'Arduino UNO',
    'Arduino Mega 2560',
    'Raspberry Pi Pico',
    'STM32 Blue Pill',
  ]),
  ...p('prototyping', 2, ['Protoboard de 400 puntos', 'Fuente para protoboard (MB102)']),
  ...p('passives', 2, ['Fusible']),
  ...p('semiconductors', 2, ['Diodo Zener', 'Puente rectificador', ]),
  ...p('semiconductors', 4, []),
  ...p('semiconductors', 5, ['Temporizador 555', 'Amplificador operacional LM358', 'Comparador LM393']),
  ...p('semiconductors', 6, ['Convertidor DC-DC (LM2596)']),
  ...p('actuators', 4, [
    'LED RGB',
    'Tira WS2812B',
    
    
    'Pantalla LCD 16×2 (I2C)',
    'Display de 7 segmentos',
    'Matriz LED MAX7219',
  ]),
  ...p('actuators', 6, ['Driver A4988', 'Ventilador', 'Bomba de agua', 'Electroválvula', 'Solenoide', 'Altavoz']),
  ...p('env-sensors', 4, [
    'BME280',
    'BMP280',
    'DS18B20',
    'Humedad de suelo',
    'Sensor UV (GUVA-S12SD)',
    'Sensor de lluvia',
    'MQ-2',
    'MQ-135',
    'CO₂ (MH-Z19)',
    'Nivel de agua',
  ]),
  ...p('motion-sensors', 4, [
    'PIR HC-SR501',
    'MPU6050',
    'MPU9250',
    'Encoder rotatorio KY-040',
    'Final de carrera',
    'Sensor infrarrojo',
    'Sensor de proximidad inductivo',
    'Sensor de velocidad (LM393)',
    'Sensor de vibración SW-420',
    'Sensor de inclinación',
    'GPS NEO-6M',
  ]),
  ...p('force-sensors', 4, [
    'Potenciómetro lineal',
    'Celda de carga',
    'Amplificador HX711',
    'Sensor de fuerza (FSR)',
    'Sensor de presión',
  ]),
  ...p('force-sensors', 6, ['Sensor de torque', 'Dinamómetro', 'Encoder incremental']),
  ...p('communications', 5, ['RS485 (MAX485)', 'CAN Bus (MCP2515)', 'Modbus RTU']),
  ...p('communications', 7, [
    'Bluetooth HC-05',
    'LoRa SX1278',
    'NRF24L01',
    'GSM SIM800L',
    'Ethernet W5500',
    'Modbus TCP',
  ]),
];

export const CATEGORY_LABELS: Record<CategoryId, string> = {
  microcontrollers: 'Microcontroladores',
  prototyping: 'Prototipado',
  passives: 'Pasivos',
  semiconductors: 'Semiconductores e integrados',
  actuators: 'Actuadores y visualización',
  'env-sensors': 'Sensores ambientales',
  'motion-sensors': 'Movimiento y posición',
  'force-sensors': 'Fuerza y medición mecánica',
  communications: 'Comunicaciones',
  instruments: 'Instrumentos',
};

export const CATEGORY_ORDER: CategoryId[] = [
  'microcontrollers',
  'prototyping',
  'passives',
  'actuators',
  'semiconductors',
  'env-sensors',
  'motion-sensors',
  'force-sensors',
  'communications',
  'instruments',
];
