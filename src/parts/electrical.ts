import type { ModelRegistry } from '../sim/simulate';
import { psuElectrical } from './bench-psu/electrical';
import { esp32Electrical } from './esp32-devkit-v1/electrical';
import { ledElectrical } from './led/electrical';
import { dmmElectrical } from './multimeter/electrical';
import { potElectrical } from './potentiometer/electrical';
import { resistorElectrical } from './resistor/electrical';
import { ldrElectrical } from './ldr/electrical';
import { tempAnalogElectrical } from './temp-analog/electrical';
import { capacitorElectrical } from './capacitor/electrical';
import { inductorElectrical } from './inductor/electrical';
import { funcGenElectrical } from './func-gen/electrical';
import { scopeElectrical } from './oscilloscope/electrical';
import { logicAnalyzerElectrical } from './logic-analyzer/electrical';
import { bjtElectrical, diodeElectrical, mosfetElectrical, pnpElectrical } from './semis/electrical';
import { dcMotorElectrical } from './dc-motor/electrical';
import { stepperElectrical } from './stepper/electrical';
import { l298nElectrical } from './l298n/electrical';
import { optocouplerElectrical, regulatorElectrical } from './power-ic/electrical';
import { bh1750Electrical, buzzerElectrical, dhtElectrical, oledElectrical, relayElectrical, servoElectrical, sonarElectrical } from './moduleElectrical';

/**
 * Modelos eléctricos instalados, por el identificador `electrical.model` de cada definición.
 * La protoboard no necesita modelo: sus tiras ya son nodos de la netlist.
 */
export const ELECTRICAL_MODELS: ModelRegistry = {
  resistor: resistorElectrical,
  led: ledElectrical,
  'mcu-esp32': esp32Electrical,
  'bench-psu': psuElectrical,
  multimeter: dmmElectrical,
  potentiometer: potElectrical,
  ldr: ldrElectrical,
  'temp-analog': tempAnalogElectrical,
  dht: dhtElectrical,
  bh1750: bh1750Electrical,
  ssd1306: oledElectrical,
  hcsr04: sonarElectrical,
  relay: relayElectrical,
  servo: servoElectrical,
  buzzer: buzzerElectrical,
  capacitor: capacitorElectrical,
  inductor: inductorElectrical,
  'func-gen': funcGenElectrical,
  oscilloscope: scopeElectrical,
  'logic-analyzer': logicAnalyzerElectrical,
  diode: diodeElectrical,
  bjt: bjtElectrical,
  'bjt-pnp': pnpElectrical,
  mosfet: mosfetElectrical,
  'dc-motor': dcMotorElectrical,
  'stepper-uln2003': stepperElectrical,
  l298n: l298nElectrical,
  optocoupler: optocouplerElectrical,
  regulator: regulatorElectrical,
};
