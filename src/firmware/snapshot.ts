/**
 * "Foto" de los periféricos digitales que ve una placa: qué módulos I2C, DHT y de ultrasonidos
 * están cableados a sus GPIO, si tienen alimentación y GND común, y las condiciones del ambiente.
 * La calcula el hilo principal a partir de la netlist y la simulación; el worker la lee de la
 * memoria compartida. Función pura (testeable sin navegador).
 */
import { getDefinition } from '../core/registry';
import type { Netlist } from '../core/netlist';
import { DEFAULT_ENVIRONMENT, type CircuitDoc } from '../core/types';
import { gpioOf } from '../parts/esp32-devkit-v1/electrical';
import type { SimResult } from '../sim/simulate';
import type { DhtInfo, I2cDeviceInfo, PeripheralSnapshot, SonarInfo } from './peripherals';

export interface SnapshotResult {
  snapshot: PeripheralSnapshot;
  /** Avisos de cableado (p. ej. ECHO de 5 V directo a un GPIO). */
  warnings: string[];
}

export function buildSnapshot(doc: CircuitDoc, nl: Netlist, sim: SimResult, board: string): SnapshotResult {
  const boardDef = getDefinition(doc.instances[board]?.type ?? '');
  const warnings: string[] = [];
  const env = { ...DEFAULT_ENVIRONMENT, ...doc.environment };
  const snapshot: PeripheralSnapshot = { env, i2c: [], dht: [], sonar: [] };
  if (!boardDef) return { snapshot, warnings };

  // GPIO de la placa por nodo, y nodos de sus pines de GND.
  const gpiosByNet = new Map<string, number[]>();
  const groundNets = new Set<string>();
  for (const p of boardDef.pins(doc.instances[board].params)) {
    const net = nl.netOf.get(`${board}/${p.id}`);
    if (!net) continue;
    if (p.role === 'ground') groundNets.add(net);
    const g = p.role === 'gpio' || p.role === 'gpio-input' ? gpioOf(p.name) : null;
    if (g !== null) gpiosByNet.set(net, [...(gpiosByNet.get(net) ?? []), g]);
  }
  const netOf = (inst: string, pin: string) => nl.netOf.get(`${inst}/${pin}`);
  const gpiosOn = (inst: string, pin: string) => {
    const n = netOf(inst, pin);
    return n ? (gpiosByNet.get(n) ?? []) : [];
  };
  /** GPIO alcanzables a través de una resistencia en serie (divisor de nivel). */
  const gpiosViaResistor = (net: string) => {
    const out: number[] = [];
    for (const id of doc.order) {
      if (doc.instances[id]?.type !== 'resistor') continue;
      const a = netOf(id, 'p1');
      const b = netOf(id, 'p2');
      const other = a === net ? b : b === net ? a : undefined;
      if (other) out.push(...(gpiosByNet.get(other) ?? []));
    }
    return out;
  };

  for (const id of doc.order) {
    const inst = doc.instances[id];
    if (!inst || id === board) continue;
    const vals = sim.instances.get(id)?.values;
    const grounded = groundNets.has(netOf(id, 'gnd') ?? '');
    const powered = Boolean(vals?.powered) && grounded;
    switch (inst.type) {
      case 'bh1750-module':
      case 'oled-ssd1306': {
        const sda = gpiosOn(id, 'sda');
        const scl = gpiosOn(id, 'scl');
        if (!sda.length && !scl.length) break;
        const dev: I2cDeviceInfo = {
          id,
          kind: inst.type === 'oled-ssd1306' ? 'ssd1306' : 'bh1750',
          address: Number(vals?.address ?? (inst.type === 'oled-ssd1306' ? 0x3c : 0x23)),
          sda,
          scl,
          powered,
        };
        snapshot.i2c.push(dev);
        break;
      }
      case 'dht-module': {
        const gpios = gpiosOn(id, 'out');
        if (!gpios.length) break;
        const d: DhtInfo = { id, kind: inst.params.kind === 'dht11' ? 'dht11' : 'dht22', gpios, powered };
        snapshot.dht.push(d);
        break;
      }
      case 'hc-sr04': {
        const trig = gpiosOn(id, 'trig');
        const direct = gpiosOn(id, 'echo');
        const echoNet = netOf(id, 'echo');
        const echo = direct.length ? direct : echoNet ? gpiosViaResistor(echoNet) : [];
        if (!trig.length && !echo.length) break;
        if (powered && direct.length) warnings.push(`${inst.label}: ECHO va directo a GPIO${direct[0]} y da pulsos de 5 V (el ESP32 admite 3,6 V). Use un divisor de 1 kΩ / 2 kΩ.`);
        const s: SonarInfo = { id, trig, echo, powered, distanceCm: Number(inst.params.distance ?? 50) };
        snapshot.sonar.push(s);
        break;
      }
    }
  }
  return { snapshot, warnings };
}
