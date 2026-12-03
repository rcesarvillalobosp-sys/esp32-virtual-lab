import { describe, expect, it } from 'vitest';
import { MqttBroker, topicMatches, validTopicFilter } from './broker';
import { deliveryDelayMs, frameErrorRate, pathLoss, rssiAt, seeded } from './wifi';

const b = (s: string) => new TextEncoder().encode(s);
const s = (u: Uint8Array) => new TextDecoder().decode(u);

describe('radio Wi-Fi', () => {
  it('pérdida en espacio libre a 1 m ≈ 40 dB y +30 dB por década en interiores', () => {
    expect(pathLoss(1)).toBeCloseTo(40.2, 1);
    expect(pathLoss(10) - pathLoss(1)).toBeCloseTo(30, 6);
    expect(pathLoss(0.5) - pathLoss(1)).toBeCloseTo(-6.02, 2); // espacio libre: −6 dB al reducir a la mitad
  });

  it('RSSI típico: −30,5 dBm a 3 m con 20 dBm; −58 dBm a 10 m con 2 paredes; saturación a −20 dBm', () => {
    expect(rssiAt(3, 20, 0)).toBeCloseTo(20 + 4 - 40.2 - 30 * Math.log10(3), 1);
    expect(rssiAt(0.1, 20, 0)).toBe(-20);
    expect(rssiAt(10, 20, 2)).toBeCloseTo(20 + 4 - 70.2 - 12, 1);
  });

  it('la PER sube cerca de la sensibilidad y el retardo con ella', () => {
    expect(frameErrorRate(-60)).toBeLessThan(1e-4);
    expect(frameErrorRate(-86)).toBeCloseTo(0.5, 6);
    const r = seeded(1);
    const good = Array.from({ length: 200 }, () => deliveryDelayMs(-50, r));
    const bad = Array.from({ length: 200 }, () => deliveryDelayMs(-88, r));
    const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    expect(avg(good)).toBeCloseTo(3.1, 1);
    expect(avg(bad)).toBeGreaterThan(avg(good) * 1.5);
  });
});

describe('broker MQTT', () => {
  it('comodines: + es un nivel, # el resto; $SYS no casa con comodines iniciales', () => {
    expect(topicMatches('casa/+/temp', 'casa/salon/temp')).toBe(true);
    expect(topicMatches('casa/+/temp', 'casa/salon/cocina/temp')).toBe(false);
    expect(topicMatches('casa/#', 'casa')).toBe(true);
    expect(topicMatches('casa/#', 'casa/a/b')).toBe(true);
    expect(topicMatches('#', '$SYS/uptime')).toBe(false);
    expect(validTopicFilter('a/#/b')).toBe(false);
    expect(validTopicFilter('a/b+')).toBe(false);
  });

  it('enruta por suscripción con el menor QoS y sin duplicados', () => {
    const br = new MqttBroker();
    br.connect('sensor');
    br.connect('panel');
    br.subscribe('panel', 'lab/#', 1);
    br.subscribe('panel', 'lab/temp', 0);
    const d = br.publish('sensor', 'lab/temp', b('22.5'), 1, false);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ to: 'panel', qos: 1, retain: false });
    expect(s(d[0].payload)).toBe('22.5');
    expect(br.publish('sensor', 'lab/temp', b('x'), 0, false)[0].qos).toBe(0);
  });

  it('retenidos: se entregan al suscribirse y un payload vacío los borra', () => {
    const br = new MqttBroker();
    br.connect('a');
    br.publish('a', 'lab/estado', b('on'), 1, true);
    br.connect('b');
    const sub = br.subscribe('b', 'lab/+', 1);
    expect(sub.deliveries.map((x) => [x.topic, s(x.payload), x.retain])).toEqual([['lab/estado', 'on', true]]);
    br.publish('a', 'lab/estado', new Uint8Array(0), 0, true);
    br.connect('c');
    expect(br.subscribe('c', 'lab/#', 0).deliveries).toHaveLength(0);
  });

  it('LWT: se publica si la conexión cae, no con DISCONNECT', () => {
    const br = new MqttBroker();
    br.connect('mon');
    br.subscribe('mon', 'lab/+/online', 0);
    br.connect('n1', { will: { topic: 'lab/n1/online', payload: b('0'), qos: 0, retain: true } });
    expect(br.disconnect('n1', false).map((d) => s(d.payload))).toEqual(['0']);
    br.connect('n2', { will: { topic: 'lab/n2/online', payload: b('0'), qos: 0, retain: true } });
    expect(br.disconnect('n2', true)).toEqual([]);
  });

  it('sesión persistente conserva las suscripciones; autenticación', () => {
    const br = new MqttBroker();
    br.connect('x', { clean: false });
    br.subscribe('x', 'a/b', 1);
    br.disconnect('x', true);
    br.connect('p');
    expect(br.publish('p', 'a/b', b('1'), 1, false)).toHaveLength(0); // x desconectado
    expect(br.connect('x', { clean: false }).sessionPresent).toBe(true);
    expect(br.publish('p', 'a/b', b('2'), 1, false)).toHaveLength(1);
    const auth = new MqttBroker({ user: 'lab', password: 'esp32' });
    expect(auth.connect('q').rc).toBe(5);
    expect(auth.connect('q', { user: 'lab', password: 'mal' }).rc).toBe(4);
    expect(auth.connect('q', { user: 'lab', password: 'esp32' }).rc).toBe(0);
  });
});
