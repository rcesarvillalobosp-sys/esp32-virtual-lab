import type { Netlist } from '../core/netlist';
import type { CircuitDoc } from '../core/types';
import { pinIdForGpio } from '../parts/esp32-devkit-v1/electrical';

/**
 * Enlaces serie entre placas: una UART cuyo pin TX comparte nodo eléctrico con el pin RX de
 * otra UART (de otra placa o de la misma, en lazo). Se deducen de la netlist real, así que
 * dependen del cableado: TX y RX cruzados, protoboard, puentes…
 */
export interface UartEndpoint {
  board: string;
  port: number;
  baud: number;
  tx: number;
  rx: number;
}

export interface ResolvedLink {
  key: string;
  from: UartEndpoint;
  to: UartEndpoint;
  /** Las dos placas comparten GND (sin referencia común no hay niveles lógicos válidos). */
  commonGround: boolean;
  /** Tasa de error de bit del canal: la mayor de los cables del nodo TX. */
  ber: number;
}

const ESP32_GND = 'R14';

export function linkKey(from: UartEndpoint, to: UartEndpoint) {
  return `${from.board}:${from.port}->${to.board}:${to.port}`;
}

export function resolveLinks(doc: CircuitDoc, nl: Netlist, endpoints: UartEndpoint[]): ResolvedLink[] {
  const netOfGpio = (board: string, gpio: number) => {
    const pin = pinIdForGpio(gpio);
    return pin ? nl.netOf.get(`${board}/${pin}`) : undefined;
  };
  const links: ResolvedLink[] = [];
  for (const from of endpoints) {
    const txNet = netOfGpio(from.board, from.tx);
    if (!txNet) continue;
    const ber = Math.max(
      0,
      ...doc.wireOrder
        .map((id) => doc.wires[id])
        .filter((w) => w && nl.netOf.get(`${w.a.instance}/${w.a.pin}`) === txNet)
        .map((w) => w.ber ?? 0),
    );
    for (const to of endpoints) {
      if (to.board === from.board && to.port === from.port && to.tx === from.tx && to.rx === from.rx && from.tx !== from.rx) {
        // misma UART: solo hay enlace si su TX está cableado a su propio RX (lazo)
      }
      if (netOfGpio(to.board, to.rx) !== txNet) continue;
      links.push({
        key: linkKey(from, to),
        from,
        to,
        commonGround: nl.netOf.get(`${from.board}/${ESP32_GND}`) === nl.netOf.get(`${to.board}/${ESP32_GND}`),
        ber,
      });
    }
  }
  return links;
}
