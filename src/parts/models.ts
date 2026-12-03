import { PsuModel } from './bench-psu/Model';
import { BreadboardModel } from './breadboard/Model';
import { Esp32Model } from './esp32-devkit-v1/Model';
import { LedModel } from './led/Model';
import { MultimeterModel } from './multimeter/Model';
import { PotModel } from './potentiometer/Model';
import { ResistorModel } from './resistor/Model';
import { Bh1750Model } from './bh1750/Model';
import { BuzzerModel } from './buzzer/Model';
import { DhtModel } from './dht/Model';
import { SonarModel } from './hcsr04/Model';
import { LdrModel } from './ldr/Model';
import { OledModel } from './oled/Model';
import { RelayModel } from './relay/Model';
import { ServoModel } from './servo/Model';
import { TempModel } from './temp-analog/Model';
import { CeramicModel, ElectrolyticModel } from './capacitor/Model';
import { InductorModel } from './inductor/Model';
import { FuncGenModel } from './func-gen/Model';
import { ScopeModel } from './oscilloscope/Model';
import { LogicAnalyzerModel } from './logic-analyzer/Model';
import { DiodeModel, To220Model, To92Model } from './semis/Model';
import { MotorModel } from './dc-motor/Model';
import { StepperModel } from './stepper/Model';
import { L298Model } from './l298n/Model';
import { Pc817Model } from './power-ic/Model';
import { RouterModel } from './wifi-router/Model';
import type { PartModel } from './types';

/** Modelo 3D de cada componente instalado (clave = id de la definición). */
export const PART_MODELS: Record<string, PartModel> = {
  'esp32-devkit-v1': Esp32Model,
  'breadboard-830': BreadboardModel,
  resistor: ResistorModel,
  'led-5mm': LedModel,
  'bench-psu': PsuModel,
  multimeter: MultimeterModel,
  potentiometer: PotModel,
  ldr: LdrModel,
  'temp-analog': TempModel,
  'dht-module': DhtModel,
  'bh1750-module': Bh1750Model,
  'hc-sr04': SonarModel,
  'oled-ssd1306': OledModel,
  'relay-module': RelayModel,
  'servo-sg90': ServoModel,
  'buzzer-active': BuzzerModel,
  'capacitor-ceramic': CeramicModel,
  'capacitor-electrolytic': ElectrolyticModel,
  inductor: InductorModel,
  'func-gen': FuncGenModel,
  oscilloscope: ScopeModel,
  'logic-analyzer': LogicAnalyzerModel,
  'diode-1n4007': DiodeModel,
  'npn-2n2222': To92Model,
  'pnp-2n2907': To92Model,
  'mosfet-irlz44n': To220Model,
  'dc-motor': MotorModel,
  'stepper-28byj48': StepperModel,
  'l298n-module': L298Model,
  'optocoupler-pc817': Pc817Model,
  'linear-regulator': To220Model,
  'wifi-router': RouterModel,
};
