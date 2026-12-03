import { describe, expect, it } from 'vitest';
import { MqttBroker } from '../net/broker';
import { createEsp32Hal, type IoPort } from './esp32Hal';
import { runMicroPython } from './engines/micropython';
import { runWasmSketch } from './engines/wasmSketch';
import { compileArduino } from '../../firmware/build/arduinoBuild';
import { EMPTY_SNAPSHOT } from './peripherals';
import type { NetPacket, NetRequest } from './shared';

const unhex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/**
 * Red de prueba: hace de router ("LabESP32" / "esp32lab") y de broker, y responde al instante
 * por la misma interfaz que usa el hilo principal (paquetes NetPacket).
 */
function fakeNet(broker: MqttBroker) {
  const inbox: NetPacket[] = [];
  const conns = new Map<number, string>();
  const handle = (req: NetRequest) => {
    switch (req.op) {
      case 'wifi-connect':
        inbox.push(
          req.ssid !== 'LabESP32'
            ? { t: 'wifi', ok: false, reason: 'no-ap' }
            : req.password !== 'esp32lab'
              ? { t: 'wifi', ok: false, reason: 'wrong-password' }
              : { t: 'wifi', ok: true, ip: '192.168.4.100', ssid: 'LabESP32', rssi: -48, channel: 6 },
        );
        break;
      case 'mqtt-connect': {
        if (req.host !== '192.168.4.1') {
          inbox.push({ t: 'mqtt-closed', h: req.h, reason: 'unreachable' });
          break;
        }
        const r = broker.connect(req.clientId, { clean: req.clean, will: req.will && { ...req.will, payload: unhex(req.will.payload) } });
        if (r.rc === 0) conns.set(req.h, req.clientId);
        inbox.push({ t: 'connack', h: req.h, rc: r.rc });
        break;
      }
      case 'mqtt-sub': {
        const r = broker.subscribe(conns.get(req.h)!, req.topic, req.qos);
        inbox.push({ t: 'suback', h: req.h, topic: req.topic, qos: r.granted });
        for (const d of r.deliveries) inbox.push({ t: 'msg', h: req.h, topic: d.topic, payload: hex(d.payload), qos: d.qos, retain: d.retain });
        break;
      }
      case 'mqtt-pub': {
        const ds = broker.publish(conns.get(req.h)!, req.topic, unhex(req.payload), req.qos, req.retain);
        for (const d of ds) for (const [h, id] of conns) if (id === d.to) inbox.push({ t: 'msg', h, topic: d.topic, payload: hex(d.payload), qos: d.qos, retain: d.retain });
        if (req.qos === 1) inbox.push({ t: 'puback', h: req.h });
        break;
      }
      case 'mqtt-disconnect':
        broker.disconnect(conns.get(req.h)!, true);
        break;
      default:
        break;
    }
  };
  return { inbox, handle };
}

function makePort(broker: MqttBroker, out: string[]) {
  let t = 0;
  const net = fakeNet(broker);
  const port: IoPort = {
    voltage: () => NaN,
    setPin: () => {},
    sleep: (us) => {
      t += us;
      if (t > 60e6) throw new Error('__fin__');
    },
    now: () => t,
    serialOut: (s) => out.push(s),
    serialAvailable: () => 0,
    serialRead: () => -1,
    warn: () => {},
    uartConfig: () => {},
    uartWrite: () => {},
    uartAvailable: () => 0,
    uartRead: () => -1,
    peripherals: () => ({ ...EMPTY_SNAPSHOT, aps: [{ ssid: 'LabESP32', rssi: -48, channel: 6, open: false }] }),
    display: () => {},
    netSend: net.handle,
    netRecv: () => net.inbox.shift() ?? null,
  };
  return port;
}

async function run(code: string, broker = new MqttBroker()) {
  let t = 0;
  const out: string[] = [];
  const net = fakeNet(broker);
  const port: IoPort = {
    voltage: () => NaN,
    setPin: () => {},
    sleep: (us) => {
      t += us;
      if (t > 60e6) throw new Error('__fin__');
    },
    now: () => t,
    serialOut: (s) => out.push(s),
    serialAvailable: () => 0,
    serialRead: () => -1,
    warn: () => {},
    uartConfig: () => {},
    uartWrite: () => {},
    uartAvailable: () => 0,
    uartRead: () => -1,
    peripherals: () => ({ ...EMPTY_SNAPSHOT, aps: [{ ssid: 'LabESP32', rssi: -48, channel: 6, open: false }] }),
    display: () => {},
    netSend: net.handle,
    netRecv: () => net.inbox.shift() ?? null,
  };
  const r = await runMicroPython(code, createEsp32Hal(port), { stdout: (s) => out.push(s) });
  return { text: out.join(''), result: r, broker };
}

describe('Wi-Fi y MQTT desde MicroPython', () => {
  it('se asocia, conecta al broker, se suscribe y recibe sus propios mensajes', async () => {
    const { text, result } = await run(`import network, time
from umqtt.simple import MQTTClient
wlan = network.WLAN(network.STA_IF)
wlan.active(True)
print([n[0] for n in wlan.scan()])
wlan.connect("LabESP32", "esp32lab")
while not wlan.isconnected():
    time.sleep_ms(100)
print("ip", wlan.ifconfig()[0], "rssi", wlan.status("rssi"))
got = []
c = MQTTClient("nodo1", "192.168.4.1")
c.set_callback(lambda t, m: got.append((t, m)))
c.set_last_will("lab/nodo1/online", "0", retain=True)
c.connect()
c.subscribe(b"lab/#", qos=1)
c.publish(b"lab/temp", b"22.5", qos=1)
c.publish("lab/estado", "ok", retain=True)
c.check_msg(); c.check_msg()
print(got)
c.disconnect()`);
    expect(result.outcome, result.message).not.toBe('error');
    expect(text).toContain("[b'LabESP32']");
    expect(text).toContain('ip 192.168.4.100 rssi -48');
    expect(text).toContain("[(b'lab/temp', b'22.5'), (b'lab/estado', b'ok')]");
  });

  it('contraseña incorrecta: STAT_WRONG_PASSWORD; host desconocido: OSError', async () => {
    const { text } = await run(`import network, time
from umqtt.simple import MQTTClient
w = network.WLAN(network.STA_IF)
w.active(True)
w.connect("LabESP32", "mala")
time.sleep(1)
print("estado", w.status() == network.STAT_WRONG_PASSWORD)
w.connect("LabESP32", "esp32lab")
time.sleep(1)
try:
    MQTTClient("x", "test.mosquitto.org").connect()
except OSError as e:
    print("oserror", e.args[0])`);
    expect(text).toContain('estado True');
    expect(text).toContain('oserror -202');
  });

  it('Arduino: WiFi.h + PubSubClient (conexión, suscripción, publicación y callback)', async () => {
    const build = await compileArduino(`
#include <WiFi.h>
#include <PubSubClient.h>
WiFiClient net;
PubSubClient mqtt(net);
int recibidos = 0;
void alLlegar(char* topic, byte* payload, unsigned int len) {
  recibidos++;
  Serial.printf("msg %s = %.*s\\n", topic, (int)len, (const char*)payload);
}
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabESP32", "esp32lab");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.print("ip ");
  Serial.println(WiFi.localIP());
  Serial.printf("rssi %d\\n", WiFi.RSSI());
  mqtt.setServer("192.168.4.1", 1883);
  mqtt.setCallback(alLlegar);
  if (!mqtt.connect("ardu1", "lab/ardu1/online", 0, true, "0")) Serial.printf("fallo %d\\n", mqtt.state());
  mqtt.subscribe("lab/+");
  mqtt.publish("lab/hola", "mundo");
  mqtt.publish("lab/retenido", "si", true);
  for (int i = 0; i < 5; i++) { mqtt.loop(); delay(10); }
  Serial.printf("recibidos %d estado %d\\n", recibidos, mqtt.state());
  PubSubClient otro(net);
  otro.setServer("test.mosquitto.org", 1883);
  Serial.printf("externo %d %d\\n", otro.connect("x"), otro.state());
}
void loop() { delay(1000); }
`);
    expect(build.ok, build.log).toBe(true);
    const out: string[] = [];
    try {
      runWasmSketch(build.wasm!, createEsp32Hal(makePort(new MqttBroker(), out)), { stdout: (s) => out.push(s), maxLoops: 1 });
    } catch {
      /* fin del presupuesto */
    }
    const text = out.join('');
    expect(text).toContain('ip 192.168.4.100');
    expect(text).toContain('rssi -48');
    expect(text).toContain('msg lab/hola = mundo');
    expect(text).toContain('msg lab/retenido = si');
    expect(text).toContain('recibidos 2 estado 0');
    expect(text).toContain('externo 0 -2');
  });
});
