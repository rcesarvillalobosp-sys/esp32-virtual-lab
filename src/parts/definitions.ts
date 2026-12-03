import { getDefinition, registerDefinition } from '../core/registry';
import type { ComponentDefinition } from '../core/types';
import { benchPsu } from './bench-psu/definition';
import { breadboard830 } from './breadboard/definition';
import { esp32DevkitV1 } from './esp32-devkit-v1/definition';
import { led5mm } from './led/definition';
import { multimeter } from './multimeter/definition';
import { potentiometer } from './potentiometer/definition';
import { resistor } from './resistor/definition';
import { bh1750Module } from './bh1750/definition';
import { buzzer } from './buzzer/definition';
import { dhtModule } from './dht/definition';
import { hcsr04 } from './hcsr04/definition';
import { ldr } from './ldr/definition';
import { oledModule } from './oled/definition';
import { relayModule } from './relay/definition';
import { servoSg90 } from './servo/definition';
import { tempAnalog } from './temp-analog/definition';
import { ceramicCapacitor, electrolyticCapacitor } from './capacitor/definition';
import { inductor } from './inductor/definition';
import { funcGen } from './func-gen/definition';
import { oscilloscope } from './oscilloscope/definition';
import { logicAnalyzer } from './logic-analyzer/definition';
import { diode1n4007, mosfetIrlz44n, npn2n2222, pnp2n2907 } from './semis/definition';
import { dcMotor } from './dc-motor/definition';
import { stepperUln2003 } from './stepper/definition';
import { l298nModule } from './l298n/definition';
import { linearRegulator, pc817 } from './power-ic/definition';
import { wifiRouter } from './wifi-router/definition';

/**
 * Definiciones (datos puros) de los componentes instalados. Para añadir un componente:
 * crear `src/parts/<id>/definition.ts` + `Model.tsx` (+ `electrical.ts` si participa en la
 * simulación), y listarlo aquí, en `models.ts` y en `electrical.ts`.
 */
export const INSTALLED_DEFINITIONS: ComponentDefinition[] = [
  esp32DevkitV1,
  breadboard830,
  resistor,
  led5mm,
  potentiometer,
  benchPsu,
  multimeter,
  ldr,
  tempAnalog,
  dhtModule,
  bh1750Module,
  hcsr04,
  oledModule,
  relayModule,
  servoSg90,
  buzzer,
  ceramicCapacitor,
  electrolyticCapacitor,
  inductor,
  funcGen,
  oscilloscope,
  logicAnalyzer,
  diode1n4007,
  npn2n2222,
  pnp2n2907,
  mosfetIrlz44n,
  dcMotor,
  stepperUln2003,
  l298nModule,
  pc817,
  linearRegulator,
  wifiRouter,
];

export function registerInstalledParts() {
  for (const def of INSTALLED_DEFINITIONS) {
    if (!getDefinition(def.id)) registerDefinition(def);
  }
}
