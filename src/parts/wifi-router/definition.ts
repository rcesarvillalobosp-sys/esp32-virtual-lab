import type { ComponentDefinition } from '../../core/types';

/**
 * Punto de acceso Wi-Fi del banco con un broker MQTT en la red local (como un router con un
 * Mosquitto en una Raspberry Pi). No tiene cables: las placas se asocian por radio y la distancia
 * en la escena cuenta para el RSSI. Marco local: frente hacia +Z.
 */
export const ROUTER_DIM = { w: 150, h: 32, d: 100 };
export const ROUTER_IP = '192.168.4.1';
/** Nombres de host que resuelven al broker del laboratorio. */
export const BROKER_HOSTS = [ROUTER_IP, 'broker.lab', 'mqtt.lab', 'router.lab'];

export const wifiRouter: ComponentDefinition = {
  id: 'wifi-router',
  name: 'Router Wi-Fi con broker MQTT',
  shortName: 'Router Wi-Fi',
  category: 'communications',
  version: '1.0.0',
  description:
    'Red Wi-Fi de 2,4 GHz (DHCP 192.168.4.x) con un broker MQTT en 192.168.4.1:1883 (también "broker.lab"). La señal que recibe cada placa depende de la distancia en la mesa, más una distancia y paredes simuladas.',
  designator: 'AP',
  support: {
    visual: 'ready',
    electrical: 'ready',
    firmware: 'ready',
    notes: 'Red cerrada del laboratorio: no hay salida a Internet. Radio: espacio libre hasta 1 m y log-distancia (n = 3) más allá; reintentos MAC y TCP según el RSSI.',
  },
  footprint: () => ({ minX: -ROUTER_DIM.w / 2, maxX: ROUTER_DIM.w / 2, minZ: -ROUTER_DIM.d / 2, maxZ: ROUTER_DIM.d / 2, height: ROUTER_DIM.h + 90 }),
  pins: () => [],
  params: [
    { key: 'power', label: 'Encendido', kind: 'select', default: 'on', options: [{ value: 'on', label: 'Encendido' }, { value: 'off', label: 'Apagado' }], hidden: true },
    { key: 'ssid', label: 'SSID', kind: 'select', default: 'LabESP32', options: [{ value: 'LabESP32', label: 'LabESP32' }, { value: 'Taller', label: 'Taller' }, { value: 'IoT-Aula', label: 'IoT-Aula' }] },
    { key: 'password', label: 'Contraseña (WPA2)', kind: 'select', default: 'esp32lab', options: [{ value: 'esp32lab', label: 'esp32lab' }, { value: '12345678', label: '12345678' }, { value: '', label: '(red abierta)' }] },
    { key: 'channel', label: 'Canal', kind: 'number', min: 1, max: 13, step: 1, default: 6 },
    { key: 'txPower', label: 'Potencia de emisión', kind: 'number', unit: 'dBm', min: 0, max: 20, step: 1, default: 20, hidden: true },
    { key: 'distance', label: 'Distancia simulada adicional', kind: 'number', unit: 'm', min: 0, max: 80, step: 0.5, default: 0, hidden: true },
    { key: 'walls', label: 'Paredes intermedias', kind: 'number', min: 0, max: 6, step: 1, default: 0, hidden: true },
    { key: 'mqttUser', label: 'Usuario MQTT', kind: 'select', default: '', options: [{ value: '', label: '(anónimo)' }, { value: 'lab', label: 'lab' }] },
    { key: 'mqttPassword', label: 'Contraseña MQTT', kind: 'select', default: '', options: [{ value: '', label: '(ninguna)' }, { value: 'esp32', label: 'esp32' }] },
  ],
  electrical: { model: 'none', documentation: 'Sin conexión eléctrica con el circuito (alimentación propia).' },
  specs: [
    ['Wi-Fi', '802.11 b/g/n, 2,4 GHz, WPA2'],
    ['Red', '192.168.4.0/24, router en .1'],
    ['Broker', 'MQTT 3.1.1, puerto 1883, QoS 0/1, retenidos, LWT'],
  ],
};
