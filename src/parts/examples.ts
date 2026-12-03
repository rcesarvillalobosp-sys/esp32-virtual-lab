import { addInstance, addWire } from '../core/circuit';
import { PITCH, snapVec } from '../core/geometry';
import { emptyDoc } from '../core/persistence';
import type { CircuitDoc } from '../core/types';
import { colX, railPinAt, rowZ } from './breadboard/definition';
import { PRESENCE_INO, PRESENCE_PY } from '../firmware/examplesPresence';
import { BLINK_INO, IOT_ACTUATOR_PY, IOT_SENSOR_INO, IOT_SENSOR_PY, MOTOR_INO, MOTOR_PY, STEPPER_PY, PWM_DAC_INO, PWM_DAC_PY, TELEMETRY_RX_PY, TELEMETRY_TX_PY, WEATHER_INO, WEATHER_PY } from '../firmware/examples';

/**
 * Montaje de ejemplo: ESP32 en la protoboard y un LED en GPIO2 con su resistencia limitadora.
 * Recorrido: GPIO2 → tira 10 → cable → tira 28 → R1 → tira 32 → LED (A) → LED (K) → tira 33
 * → cable → riel − inferior → cable → tira 8 → GND.
 *
 * Con `withMeter`, GPIO2 se fija a mano en ALTO (no hay firmware hasta la fase 3) y un
 * multímetro mide la tensión directa del LED.
 */
export function createStarterDoc(withMeter = false): CircuitDoc {
  let doc = emptyDoc(withMeter ? 'Primer montaje: LED en GPIO2 medido' : 'Primer montaje: LED en GPIO2');
  const bbPos = { x: 0, z: 0 };
  const at = (col: number, rowY: number) => ({ x: bbPos.x + colX(col), z: bbPos.z + rowZ(rowY) });

  let r = addInstance(doc, 'breadboard-830', bbPos, 0, {}, 'bb1');
  doc = r.doc;
  // ESP32 centrado en la columna 14: pines en las columnas 7…21, filas b e i.
  r = addInstance(doc, 'esp32-devkit-v1', { x: bbPos.x + (14 - 32) * PITCH, z: bbPos.z }, 0, {}, 'u1');
  doc = r.doc;
  r = addInstance(doc, 'resistor', at(28, 1), 0, { resistance: 220, tolerance: '5', leadSpacing: 4 }, 'r1');
  doc = r.doc;
  r = addInstance(doc, 'led-5mm', at(32, 4), 0, { color: 'red' }, 'd1');
  doc = r.doc;

  const bb = (pin: string) => ({ instance: 'bb1', pin });
  doc = addWire(doc, bb('a10'), bb('a28'), 'orange', 'w1').doc;
  doc = addWire(doc, bb('d33'), bb(railPinAt('bn', 33)!), 'black', 'w2').doc;
  doc = addWire(doc, bb('a8'), bb(railPinAt('bn', 9)!), 'black', 'w3').doc;

  if (withMeter) {
    doc = {
      ...doc,
      instances: { ...doc.instances, u1: { ...doc.instances.u1, params: { ...doc.instances.u1.params, io2: 'high' } } },
    };
    doc = addInstance(doc, 'multimeter', snapVec({ x: 66 * PITCH, z: -14 * PITCH }), 0, { mode: 'vdc' }, 'mm1').doc;
    doc = addWire(doc, { instance: 'mm1', pin: 'VO' }, bb('c32'), 'red', 'w4').doc;
    doc = addWire(doc, { instance: 'mm1', pin: 'COM' }, bb(railPinAt('bn', 36)!), 'black', 'w5').doc;
  }
  return doc;
}

/**
 * Proyecto de telecomunicaciones: telemetría por UART entre dos ESP32 con CRC-8 y ARQ.
 * U1 (transmisor, columnas 7–21) lee el potenciómetro RV1 por GPIO34 y envía tramas por
 * UART2 (TX GPIO17). U2 (receptor, columnas 41–55) las valida, responde ACK/NAK por su TX
 * (GPIO17 → GPIO16 de U1) y reproduce el valor en el LED D1 con PWM en GPIO4.
 * Ver docs/proyectos/telemetria-uart.md.
 */
export function createTelemetryDoc(): CircuitDoc {
  let doc = emptyDoc('Telemetría UART con CRC y ARQ (2 × ESP32)');
  const bb = (pin: string) => ({ instance: 'bb1', pin });
  const at = (col: number, rowY: number) => ({ x: colX(col), z: rowZ(rowY) });
  const rail = (r: 'bp' | 'bn', col: number) => bb(railPinAt(r, col)!);

  doc = addInstance(doc, 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;
  doc = addInstance(doc, 'esp32-devkit-v1', { x: (14 - 32) * PITCH, z: 0 }, 0, {}, 'u1').doc;
  doc = addInstance(doc, 'esp32-devkit-v1', { x: (48 - 32) * PITCH, z: 0 }, 0, {}, 'u2').doc;
  doc = addInstance(doc, 'potentiometer', at(26, 2), 0, { resistance: 10000, position: 50 }, 'rv1').doc;
  doc = addInstance(doc, 'resistor', at(33, 2), 0, { resistance: 330, tolerance: '5', leadSpacing: 4 }, 'r1').doc;
  doc = addInstance(doc, 'led-5mm', at(37, 4), 0, { color: 'green' }, 'd1').doc;

  const wires: [ReturnType<typeof bb>, ReturnType<typeof bb>, Parameters<typeof addWire>[3], string][] = [
    [bb('a13'), bb('a46'), 'yellow', 'w-tx'], // U1 TX2 (GPIO17) → U2 RX2 (GPIO16)
    [bb('a47'), bb('a12'), 'green', 'w-rx'], // U2 TX2 (GPIO17) → U1 RX2 (GPIO16)
    [bb('a8'), rail('bn', 9), 'black', 'w-gnd1'], // GND de U1 al riel −
    [bb('a42'), rail('bn', 45), 'black', 'w-gnd2'], // GND de U2 al riel − (referencia común)
    [bb('a7'), rail('bp', 9), 'red', 'w-3v3'], // 3V3 de U1 al riel +
    [rail('bp', 27), bb('a26'), 'red', 'w-pot1'], // extremo 1 del potenciómetro a 3V3
    [bb('a30'), rail('bn', 31), 'black', 'w-pot3'], // extremo 3 a GND
    [bb('a28'), bb('j18'), 'orange', 'w-adc'], // cursor → GPIO34 de U1 (ADC1_CH6)
    [bb('a45'), bb('a33'), 'blue', 'w-pwm'], // GPIO4 de U2 → R1
    [bb('d38'), rail('bn', 39), 'black', 'w-led'], // cátodo de D1 a GND
  ];
  for (const [a, b, color, id] of wires) doc = addWire(doc, a, b, color, id).doc;

  return {
    ...doc,
    firmware: {
      u1: { language: 'micropython', micropython: TELEMETRY_TX_PY, arduino: BLINK_INO },
      u2: { language: 'micropython', micropython: TELEMETRY_RX_PY, arduino: BLINK_INO },
    },
  };
}

/**
 * Proyecto de sensores y actuadores: estación meteorológica con ventilación automática.
 *
 * ESP32 en las columnas 7–21. Los módulos se insertan con sus pines en la fila j y la placa
 * vuela sobre los rieles superiores; sus cables salen de las filas g/h de su columna.
 *   - Rieles inferiores: bp = 3V3 (a7), bn = GND (a8). Rieles superiores: tp = VIN (j7), tn = GND (j8).
 *   - DHT22 (col. 27–29): +, OUT → GPIO4 (a11), −.
 *   - BH1750 (col. 33–37) y OLED (col. 42–45) comparten el bus I2C: SDA → GPIO21 (a17),
 *     SCL → GPIO22 (a20). BH1750 en 0x23 (ADDR al aire), OLED en 0x3C.
 *   - Relé (col. 52–54): IN → GPIO26 (j13), VCC → VIN (5 V), GND. Sus contactos COM (3V3) y NO
 *     encienden R2 + D2, el "ventilador".
 *   - Zumbador (col. 46–49, mitad inferior): + → GPIO25 (j14), − → GND.
 * Ver docs/proyectos/estacion-meteorologica.md.
 */
export function createWeatherDoc(): CircuitDoc {
  let doc = emptyDoc('Estación meteorológica: DHT22, BH1750, OLED, relé y zumbador');
  const bb = (pin: string) => ({ instance: 'bb1', pin });
  const at = (col: number, rowY: number) => ({ x: colX(col), z: rowZ(rowY) });
  const rail = (r: 'bp' | 'bn' | 'tp' | 'tn', col: number) => bb(railPinAt(r, col)!);
  const ROW_J = 11;

  doc = addInstance(doc, 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;
  doc = addInstance(doc, 'esp32-devkit-v1', { x: (14 - 32) * PITCH, z: 0 }, 0, {}, 'u1').doc;
  doc = addInstance(doc, 'dht-module', at(27, ROW_J), 0, { kind: 'dht22' }, 'dht1').doc;
  doc = addInstance(doc, 'bh1750-module', at(33, ROW_J), 0, {}, 'lux1').doc;
  doc = addInstance(doc, 'oled-ssd1306', at(42, ROW_J), 0, { address: '60' }, 'oled1').doc;
  doc = addInstance(doc, 'relay-module', at(52, ROW_J), 0, { trigger: 'high' }, 'k1').doc;
  doc = addInstance(doc, 'buzzer-active', at(46, 2), 0, {}, 'bz1').doc;
  doc = addInstance(doc, 'resistor', at(56, 1), 0, { resistance: 150, tolerance: '5', leadSpacing: 4 }, 'r2').doc;
  doc = addInstance(doc, 'led-5mm', at(60, 3), 0, { color: 'red' }, 'd2').doc;

  const k1 = (pin: string) => ({ instance: 'k1', pin });
  const wires: [ReturnType<typeof bb>, ReturnType<typeof bb>, Parameters<typeof addWire>[3], string][] = [
    [bb('a7'), rail('bp', 9), 'red', 'w-3v3'], // 3V3 → riel + inferior
    [bb('a8'), rail('bn', 10), 'black', 'w-gnd'], // GND → riel − inferior
    [bb('j7'), rail('tp', 7), 'red', 'w-vin'], // VIN (5 V del USB) → riel + superior
    [bb('j8'), rail('tn', 9), 'black', 'w-gnd2'], // GND → riel − superior
    [bb('g27'), rail('bp', 27), 'red', 'w-dht-v'],
    [bb('g28'), bb('a11'), 'yellow', 'w-dht-d'], // OUT → GPIO4
    [bb('g29'), rail('bn', 29), 'black', 'w-dht-g'],
    [bb('g33'), rail('bp', 33), 'red', 'w-lux-v'],
    [bb('g34'), rail('bn', 34), 'black', 'w-lux-g'],
    [bb('g35'), bb('a20'), 'blue', 'w-scl'], // SCL → GPIO22
    [bb('g36'), bb('a17'), 'green', 'w-sda'], // SDA → GPIO21
    [bb('g42'), rail('bn', 40), 'black', 'w-oled-g'],
    [bb('g43'), rail('bp', 41), 'red', 'w-oled-v'],
    [bb('h35'), bb('h44'), 'blue', 'w-scl2'], // bus I2C hasta la OLED
    [bb('h36'), bb('h45'), 'green', 'w-sda2'],
    [bb('g52'), bb('j13'), 'orange', 'w-relay-in'], // IN → GPIO26
    [bb('g53'), rail('tp', 57), 'red', 'w-relay-v'], // bobina a 5 V
    [bb('g54'), rail('tn', 58), 'black', 'w-relay-g'],
    [k1('com'), rail('bp', 51), 'red', 'w-com'], // COM a 3V3
    [k1('no'), bb('a56'), 'white', 'w-no'], // NO → R2 → D2
    [bb('c61'), rail('bn', 61), 'black', 'w-led-k'], // cátodo de D2
    [bb('a46'), bb('j14'), 'purple', 'w-bz'], // + del zumbador → GPIO25
    [bb('a49'), rail('bn', 49), 'black', 'w-bz-g'],
  ];
  for (const [a, b, color, id] of wires) doc = addWire(doc, a, b, color, id).doc;

  return {
    ...doc,
    firmware: { u1: { language: 'micropython', micropython: WEATHER_PY, arduino: WEATHER_INO } },
  };
}

/**
 * Proyecto de señales: DAC por PWM con filtro RC, interrupciones de temporizador e instrumentos.
 *
 * ESP32 en las columnas 7–21 (GPIO25 = j14, GPIO34 = j18, GPIO2 = a10, TX2/GPIO17 = a13).
 *   - GPIO25 → R1 10 kΩ (g27–g31) → nodo VOUT (columna 31) → C1 1 µF (h31–h33) → GND.
 *   - VOUT → GPIO34 (ADC). GND de la placa a los dos rieles −.
 *   - Osciloscopio: CH1 en el PWM (f27), CH2 en VOUT (f31).
 *   - Analizador lógico: D0 PWM, D1 GPIO2 (marca de la interrupción), D2 TX2 (telemetría).
 * Ver docs/proyectos/dac-pwm.md.
 */
export function createPwmDacDoc(): CircuitDoc {
  let doc = emptyDoc('DAC por PWM con filtro RC, temporizador e instrumentos');
  const bb = (pin: string) => ({ instance: 'bb1', pin });
  const at = (col: number, rowY: number) => ({ x: colX(col), z: rowZ(rowY) });
  const rail = (r: 'bp' | 'bn' | 'tp' | 'tn', col: number) => bb(railPinAt(r, col)!);

  doc = addInstance(doc, 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;
  doc = addInstance(doc, 'esp32-devkit-v1', { x: (14 - 32) * PITCH, z: 0 }, 0, {}, 'u1').doc;
  doc = addInstance(doc, 'resistor', at(27, 8), 0, { resistance: 10000, tolerance: '5', leadSpacing: 4 }, 'r1').doc;
  doc = addInstance(doc, 'capacitor-ceramic', at(31, 9), 0, { capacitance: String(1e-6) }, 'c1').doc;
  doc = addInstance(doc, 'oscilloscope', snapVec({ x: 40, z: -160 }), 0, { timebase: String(100e-6), vdiv1: '1', vdiv2: '0.01', cpl2: 'ac', pos1: 0, pos2: -2, trigLevel: 1.65 }, 'osc1').doc;
  doc = addInstance(doc, 'logic-analyzer', snapVec({ x: -45, z: 80 }), 2, { span: String(20e-3), trigger: 'none' }, 'la1').doc;

  const osc = (pin: string) => ({ instance: 'osc1', pin });
  const la = (pin: string) => ({ instance: 'la1', pin });
  const wires: [ReturnType<typeof bb>, ReturnType<typeof bb>, Parameters<typeof addWire>[3], string][] = [
    [bb('j14'), bb('j27'), 'orange', 'w-pwm'], // GPIO25 → R1
    [bb('i31'), bb('j18'), 'green', 'w-adc'], // VOUT → GPIO34
    [bb('j33'), rail('tn', 33), 'black', 'w-c-gnd'], // C1 a GND
    [bb('j8'), rail('tn', 9), 'black', 'w-gnd-t'], // GND de la placa al riel − superior
    [bb('a8'), rail('bn', 9), 'black', 'w-gnd-b'], // y al inferior
    [osc('ch1'), bb('f27'), 'yellow', 'w-ch1'],
    [osc('ch2'), bb('f31'), 'blue', 'w-ch2'],
    [osc('gnd'), rail('tn', 39), 'black', 'w-osc-gnd'],
    [la('d0'), bb('i27'), 'white', 'w-la0'], // PWM
    [la('d1'), bb('a10'), 'purple', 'w-la1'], // GPIO2: marca de la interrupción
    [la('d2'), bb('a13'), 'yellow', 'w-la2'], // TX2: telemetría
    [la('gnd'), rail('bn', 15), 'black', 'w-la-gnd'],
  ];
  for (const [a, b, color, id] of wires) doc = addWire(doc, a, b, color, id).doc;
  return { ...doc, firmware: { u1: { language: 'micropython', micropython: PWM_DAC_PY, arduino: PWM_DAC_INO } } };
}

/**
 * Proyecto de potencia: control de velocidad de un motor DC por PWM con un MOSFET de nivel lógico.
 *
 *   - GPIO25 (j14) → R1 220 Ω (g27–g31) → puerta del IRLZ44N (columna 36). R2 10 kΩ de la puerta a GND.
 *   - Motor entre +6 V (riel + superior, fuente FA1) y el drenador (columna 37); fuente (38) a GND.
 *   - D1 1N4007 del drenador (ánodo) a +6 V (cátodo): rueda libre.
 *   - RV1 entre 3V3 y GND, cursor a GPIO34 (j18): consigna.
 *   - Osciloscopio: CH1 puerta, CH2 drenador.
 * Ver docs/proyectos/motor-pwm.md.
 */
export function createMotorDoc(): CircuitDoc {
  let doc = emptyDoc('Motor DC por PWM con MOSFET y diodo de rueda libre');
  const bb = (pin: string) => ({ instance: 'bb1', pin });
  const at = (col: number, rowY: number) => ({ x: colX(col), z: rowZ(rowY) });
  const rail = (r: 'bp' | 'bn' | 'tp' | 'tn', col: number) => bb(railPinAt(r, col)!);

  doc = addInstance(doc, 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;
  doc = addInstance(doc, 'esp32-devkit-v1', { x: (14 - 32) * PITCH, z: 0 }, 0, {}, 'u1').doc;
  doc = addInstance(doc, 'resistor', at(27, 8), 0, { resistance: 220, tolerance: '5', leadSpacing: 4 }, 'r1').doc;
  doc = addInstance(doc, 'mosfet-irlz44n', at(36, 9), 0, {}, 'q1').doc;
  doc = addInstance(doc, 'resistor', at(36, 11), 0, { resistance: 10000, tolerance: '5', leadSpacing: 4 }, 'r2').doc;
  doc = addInstance(doc, 'diode-1n4007', at(37, 7), 0, {}, 'd1').doc;
  doc = addInstance(doc, 'potentiometer', at(44, 1), 0, { resistance: 10000, position: 60 }, 'rv1').doc;
  doc = addInstance(doc, 'dc-motor', snapVec({ x: 70, z: -80 }), 0, { load: 'fan' }, 'm1').doc;
  doc = addInstance(doc, 'bench-psu', snapVec({ x: 200, z: -150 }), 0, { voltage: 6, current: 2, output: 'on' }, 'fa1').doc;
  doc = addInstance(doc, 'oscilloscope', snapVec({ x: -140, z: -190 }), 0, { timebase: String(20e-6), vdiv1: '2', vdiv2: '2', pos1: 1, pos2: -3, trigLevel: 1.65 }, 'osc1').doc;

  const ext = (instance: string, pin: string) => ({ instance, pin });
  const wires: [ReturnType<typeof bb>, ReturnType<typeof bb>, Parameters<typeof addWire>[3], string][] = [
    [bb('a7'), rail('bp', 9), 'red', 'w-3v3'],
    [bb('a8'), rail('bn', 10), 'black', 'w-gnd-b'],
    [bb('j8'), rail('tn', 9), 'black', 'w-gnd-t'],
    [bb('j14'), bb('j27'), 'orange', 'w-pwm'], // GPIO25 → R1
    [bb('i31'), bb('f36'), 'orange', 'w-gate'], // R1 → puerta
    [bb('g40'), rail('tn', 39), 'black', 'w-r2'], // R2 a GND
    [bb('j38'), rail('tn', 45), 'black', 'w-src'], // fuente del MOSFET a GND
    [bb('g41'), rail('tp', 41), 'red', 'w-d1'], // cátodo de D1 a +6 V
    [ext('fa1', 'pos'), rail('tp', 51), 'red', 'w-psu+'],
    [ext('fa1', 'neg'), rail('tn', 51), 'black', 'w-psu-'],
    [ext('m1', 'p'), rail('tp', 57), 'red', 'w-m+'],
    [ext('m1', 'n'), bb('g37'), 'blue', 'w-m-'], // motor al drenador
    [bb('a44'), rail('bp', 45), 'red', 'w-pot1'],
    [bb('a48'), rail('bn', 49), 'black', 'w-pot3'],
    [bb('a46'), bb('j18'), 'green', 'w-pot-w'], // cursor → GPIO34
    [ext('osc1', 'ch1'), bb('i36'), 'yellow', 'w-ch1'],
    [ext('osc1', 'ch2'), bb('i37'), 'blue', 'w-ch2'],
    [ext('osc1', 'gnd'), rail('tn', 61), 'black', 'w-osc-gnd'],
  ];
  for (const [a, b, color, id] of wires) doc = addWire(doc, a, b, color, id).doc;
  return { ...doc, firmware: { u1: { language: 'micropython', micropython: MOTOR_PY, arduino: MOTOR_INO } } };
}

/**
 * Proyecto de motor paso a paso: 28BYJ-48 con ULN2003 y el analizador lógico en las entradas.
 *   - ULN2003 con su tira de pines en la fila j, columnas 30–35 (IN1–IN4, −, +); la placa y el
 *     motor quedan detrás de la protoboard.
 *   - IN1..IN4 → GPIO19 (a16), GPIO18 (a15), GPIO5 (a14), GPIO17 (a13).
 *   - + → VIN (riel + superior desde j7), − → GND (riel − superior desde j8).
 *   - Analizador lógico D0–D3 en IN1–IN4.
 * Ver docs/proyectos/paso-a-paso.md.
 */
export function createStepperDoc(): CircuitDoc {
  let doc = emptyDoc('Motor paso a paso 28BYJ-48 con ULN2003');
  const bb = (pin: string) => ({ instance: 'bb1', pin });
  const at = (col: number, rowY: number) => ({ x: colX(col), z: rowZ(rowY) });
  const rail = (r: 'bp' | 'bn' | 'tp' | 'tn', col: number) => bb(railPinAt(r, col)!);
  doc = addInstance(doc, 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;
  doc = addInstance(doc, 'esp32-devkit-v1', { x: (14 - 32) * PITCH, z: 0 }, 0, {}, 'u1').doc;
  doc = addInstance(doc, 'stepper-28byj48', at(30, 11), 0, {}, 'm1').doc;
  doc = addInstance(doc, 'logic-analyzer', snapVec({ x: 40, z: 80 }), 2, { span: String(50e-3), trigger: 'none' }, 'la1').doc;
  const la = (pin: string) => ({ instance: 'la1', pin });
  const wires: [ReturnType<typeof bb>, ReturnType<typeof bb>, Parameters<typeof addWire>[3], string][] = [
    [bb('g30'), bb('a16'), 'blue', 'w-in1'],
    [bb('g31'), bb('a15'), 'purple', 'w-in2'],
    [bb('g32'), bb('a14'), 'yellow', 'w-in3'],
    [bb('g33'), bb('a13'), 'orange', 'w-in4'],
    [bb('g34'), rail('tn', 33), 'black', 'w-gnd'],
    [bb('g35'), rail('tp', 39), 'red', 'w-vcc'],
    [bb('j7'), rail('tp', 7), 'red', 'w-vin'],
    [bb('j8'), rail('tn', 9), 'black', 'w-gnd-esp'],
    [la('d0'), bb('h30'), 'white', 'w-la0'],
    [la('d1'), bb('h31'), 'white', 'w-la1'],
    [la('d2'), bb('h32'), 'white', 'w-la2'],
    [la('d3'), bb('h33'), 'white', 'w-la3'],
    [la('gnd'), bb('a8'), 'black', 'w-la-gnd'],
  ];
  for (const [a, b, color, id] of wires) doc = addWire(doc, a, b, color, id).doc;
  return { ...doc, firmware: { u1: { language: 'micropython', micropython: STEPPER_PY, arduino: BLINK_INO } } };
}

/**
 * Proyecto IoT: dos ESP32 que solo se comunican por Wi-Fi/MQTT a través del router del banco.
 *   - U1 (columnas 7–21), nodo sensor: DHT22 en la fila j, columnas 27–29 (OUT → GPIO4 = a11).
 *   - U2 (columnas 41–55), nodo actuador: "calefactor" = LED D1 con R1 220 Ω en GPIO4 (a45).
 *   - GND de las dos placas en el riel − inferior; 3V3 de U1 en el riel + (solo para el DHT22).
 *   - Router Wi-Fi detrás de la protoboard; su broker está en 192.168.4.1:1883.
 * Ver docs/proyectos/iot-mqtt.md.
 */
export function createIotDoc(): CircuitDoc {
  let doc = emptyDoc('IoT: termostato en red con dos ESP32 y MQTT');
  const bb = (pin: string) => ({ instance: 'bb1', pin });
  const at = (col: number, rowY: number) => ({ x: colX(col), z: rowZ(rowY) });
  const rail = (r: 'bp' | 'bn' | 'tp' | 'tn', col: number) => bb(railPinAt(r, col)!);
  doc = addInstance(doc, 'breadboard-830', { x: 0, z: 0 }, 0, {}, 'bb1').doc;
  doc = addInstance(doc, 'esp32-devkit-v1', { x: (14 - 32) * PITCH, z: 0 }, 0, {}, 'u1').doc;
  doc = addInstance(doc, 'esp32-devkit-v1', { x: (48 - 32) * PITCH, z: 0 }, 0, {}, 'u2').doc;
  doc = addInstance(doc, 'dht-module', at(27, 11), 0, { kind: 'dht22' }, 'dht1').doc;
  doc = addInstance(doc, 'resistor', at(57, 1), 0, { resistance: 220, tolerance: '5', leadSpacing: 4 }, 'r1').doc;
  doc = addInstance(doc, 'led-5mm', at(61, 3), 0, { color: 'orange' }, 'd1').doc;
  doc = addInstance(doc, 'wifi-router', snapVec({ x: 0, z: -170 }), 0, {}, 'ap1').doc;
  const wires: [ReturnType<typeof bb>, ReturnType<typeof bb>, Parameters<typeof addWire>[3], string][] = [
    [bb('a7'), rail('bp', 9), 'red', 'w-3v3'],
    [bb('a8'), rail('bn', 10), 'black', 'w-gnd1'],
    [bb('a42'), rail('bn', 43), 'black', 'w-gnd2'],
    [bb('g27'), rail('bp', 27), 'red', 'w-dht-v'],
    [bb('g28'), bb('a11'), 'yellow', 'w-dht-d'],
    [bb('g29'), rail('bn', 29), 'black', 'w-dht-g'],
    [bb('a45'), bb('a57'), 'orange', 'w-led'],
    [bb('c62'), rail('bn', 61), 'black', 'w-led-k'],
  ];
  for (const [a, b, color, id] of wires) doc = addWire(doc, a, b, color, id).doc;
  return {
    ...doc,
    firmware: {
      u1: { language: 'micropython', micropython: IOT_SENSOR_PY, arduino: IOT_SENSOR_INO },
      u2: { language: 'micropython', micropython: IOT_ACTUATOR_PY, arduino: BLINK_INO },
    },
  };
}

/**
 * Proyecto de presencia por Wi-Fi: un ESP32 mide el canal (CSI) con el router y detecta si hay
 * alguien en la sala, con el algoritmo csi_presence del proyecto esp32-wifi-presence.
 *   - U1 como en el primer montaje: LED D1 con R1 220 Ω en GPIO2 (encendido = presencia).
 *   - Router detrás de la protoboard, a 3,8 m simulados: enlace de ≈ 4 m en la sala.
 *   - La persona se coloca en el panel «Sala» (empieza fuera para que la calibración sea limpia).
 * Ver docs/proyectos/presencia-wifi.md.
 */
export function createPresenceDoc(): CircuitDoc {
  let doc = createStarterDoc(false);
  doc = { ...doc, name: 'Presencia por Wi-Fi: CSI del router con un ESP32' };
  doc = addInstance(doc, 'wifi-router', snapVec({ x: 0, z: -170 }), 0, { distance: 3.8 }, 'ap1').doc;
  return {
    ...doc,
    environment: { temperature: 22, humidity: 45, lux: 300, pressure: 1013.25, person: { mode: 'none', x: 3, y: 2.3 } },
    firmware: { u1: { language: 'arduino', micropython: PRESENCE_PY, arduino: PRESENCE_INO } },
  };
}
