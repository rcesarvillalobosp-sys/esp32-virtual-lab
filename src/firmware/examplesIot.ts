/** Programas de ejemplo de la fase 7 (Wi-Fi y MQTT). */

/** Funciones comunes de conexión (se repiten en los dos nodos para que cada uno sea autónomo). */
const CONEXION = String.raw`
SSID = "LabESP32"
CLAVE = "esp32lab"
BROKER = "192.168.4.1"        # broker MQTT del router del banco (también "broker.lab")


def conectar_wifi(timeout_s=15):
    """Se asocia a la red y espera a tener IP. Devuelve el objeto WLAN."""
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)
    if not wlan.isconnected():
        print("Conectando a", SSID, "...")
        wlan.connect(SSID, CLAVE)
        t0 = time.ticks_ms()
        while not wlan.isconnected():
            st = wlan.status()
            if st in (network.STAT_WRONG_PASSWORD, network.STAT_NO_AP_FOUND):
                raise OSError("Wi-Fi: " + ("contraseña incorrecta" if st == network.STAT_WRONG_PASSWORD else "red no encontrada"))
            if time.ticks_diff(time.ticks_ms(), t0) > timeout_s * 1000:
                raise OSError("Wi-Fi: tiempo agotado")
            time.sleep_ms(200)
    print("IP", wlan.ifconfig()[0], "RSSI", wlan.status("rssi"), "dBm")
    return wlan


def reconectar(conectar_mqtt):
    """Repite Wi-Fi + MQTT cada 5 s hasta conseguirlo (un nodo IoT no debe rendirse)."""
    while True:
        try:
            conectar_wifi()
            return conectar_mqtt()
        except OSError as e:
            print("sin conexión (%s): reintento en 5 s" % e)
            time.sleep(5)
`;

export const IOT_SENSOR_PY = String.raw`# Nodo sensor IoT: publica temperatura y humedad del DHT22 por MQTT
#
#   DHT22 OUT -> GPIO4 (pull-up en el módulo)
#   Temas:
#     lab/sala/temperatura   °C con una decimal, cada 2 s
#     lab/sala/humedad       %HR
#     lab/sala/sensor/estado "online" (retenido); "offline" lo publica el broker si el nodo cae (LWT)
import network, time, dht
from machine import Pin
from umqtt.simple import MQTTClient
` + CONEXION + String.raw`
ID = "nodo-sensor"
T_TEMP = b"lab/sala/temperatura"
T_HUM = b"lab/sala/humedad"
T_ESTADO = b"lab/sala/sensor/estado"
PERIODO_MS = 2000

sensor = dht.DHT22(Pin(4))


def conectar_mqtt():
    """Conecta con último mensaje (LWT) y anuncia que está en línea."""
    c = MQTTClient(ID, BROKER, keepalive=30)
    c.set_last_will(T_ESTADO, b"offline", retain=True, qos=1)
    c.connect()
    c.publish(T_ESTADO, b"online", retain=True, qos=1)
    print("MQTT conectado como", ID)
    return c


def medir():
    """(temperatura, humedad) del DHT22, o None si no responde."""
    try:
        sensor.measure()
        return sensor.temperature(), sensor.humidity()
    except OSError:
        return None


mqtt = reconectar(conectar_mqtt)
enviados = 0
while True:
    m = medir()
    if m:
        t, h = m
        try:
            mqtt.publish(T_TEMP, ("%.1f" % t).encode())
            mqtt.publish(T_HUM, ("%.1f" % h).encode())
            enviados += 1
            print("publicado #%d: %.1f °C, %.1f %%" % (enviados, t, h))
        except OSError as e:
            print("MQTT caído (%s): reconectando" % e)
            mqtt = reconectar(conectar_mqtt)
    time.sleep_ms(PERIODO_MS)
`;

export const IOT_ACTUATOR_PY = String.raw`# Nodo actuador IoT: termostato que gobierna un calefactor (LED en GPIO4) por MQTT
#
#   Suscrito a:
#     lab/sala/temperatura   medida del nodo sensor
#     lab/sala/consigna      °C deseados (retenido; por defecto 23)
#     lab/sala/modo          "auto", "on" u "off"
#   Publica:
#     lab/sala/calefactor    "on"/"off" (retenido) cuando cambia
#     lab/sala/actuador/estado  "online" / LWT "offline"
import network, time
from machine import Pin
from umqtt.simple import MQTTClient
` + CONEXION + String.raw`
ID = "nodo-actuador"
HISTERESIS = 0.5     # °C a cada lado de la consigna
TIMEOUT_MEDIDA_MS = 10000

calefactor = Pin(4, Pin.OUT, value=0)
estado = {"temp": None, "consigna": 23.0, "modo": "auto", "salida": None, "ultima_ms": 0}


def al_llegar(tema, msg):
    """Callback de umqtt: actualiza el estado con cada mensaje."""
    texto = msg.decode()
    if tema == b"lab/sala/temperatura":
        estado["temp"] = float(texto)
        estado["ultima_ms"] = time.ticks_ms()
    elif tema == b"lab/sala/consigna":
        estado["consigna"] = float(texto)
        print("consigna:", estado["consigna"], "°C")
    elif tema == b"lab/sala/modo" and texto in ("auto", "on", "off"):
        estado["modo"] = texto
        print("modo:", texto)


def decidir():
    """Termostato con histéresis; sin medidas recientes, apaga por seguridad."""
    if estado["modo"] != "auto":
        return estado["modo"] == "on"
    t = estado["temp"]
    if t is None or time.ticks_diff(time.ticks_ms(), estado["ultima_ms"]) > TIMEOUT_MEDIDA_MS:
        return False
    if t < estado["consigna"] - HISTERESIS:
        return True
    if t > estado["consigna"] + HISTERESIS:
        return False
    return bool(estado["salida"])


def conectar_mqtt():
    c = MQTTClient(ID, BROKER, keepalive=30)
    c.set_callback(al_llegar)
    c.set_last_will(b"lab/sala/actuador/estado", b"offline", retain=True)
    c.connect()
    c.publish(b"lab/sala/actuador/estado", b"online", retain=True)
    for tema in (b"lab/sala/temperatura", b"lab/sala/consigna", b"lab/sala/modo"):
        c.subscribe(tema, qos=1)
    print("MQTT conectado como", ID)
    return c


mqtt = reconectar(conectar_mqtt)
while True:
    try:
        mqtt.check_msg()
    except OSError:
        print("MQTT caído: reconectando")
        mqtt = reconectar(conectar_mqtt)
        continue
    salida = decidir()
    if salida != estado["salida"]:
        estado["salida"] = salida
        calefactor.value(1 if salida else 0)
        mqtt.publish(b"lab/sala/calefactor", b"on" if salida else b"off", retain=True)
        print("calefactor", "ENCENDIDO" if salida else "apagado", "(T = %s °C, consigna %.1f)" % (estado["temp"], estado["consigna"]))
    time.sleep_ms(50)
`;

export const IOT_SENSOR_INO = `// Nodo sensor IoT (Arduino): DHT22 en GPIO4 → MQTT con WiFi.h y PubSubClient
#include <WiFi.h>
#include <PubSubClient.h>
#include <DHT.h>

const char* SSID = "LabESP32";
const char* CLAVE = "esp32lab";
const char* BROKER = "192.168.4.1";

WiFiClient red;
PubSubClient mqtt(red);
DHT dht(4, DHT22);

// Asociación a la red con espera
void conectarWifi() {
  WiFi.begin(SSID, CLAVE);
  while (WiFi.status() != WL_CONNECTED) delay(200);
  Serial.print("IP ");
  Serial.println(WiFi.localIP());
}

// Conexión al broker con LWT retenido
void conectarMqtt() {
  while (!mqtt.connect("nodo-sensor", "lab/sala/sensor/estado", 1, true, "offline")) {
    Serial.printf("MQTT falló (estado %d), reintento\\n", mqtt.state());
    delay(2000);
  }
  mqtt.publish("lab/sala/sensor/estado", "online", true);
}

void setup() {
  Serial.begin(115200);
  dht.begin();
  conectarWifi();
  mqtt.setServer(BROKER, 1883);
  conectarMqtt();
}

void loop() {
  if (!mqtt.connected()) conectarMqtt();
  mqtt.loop();
  float t = dht.readTemperature(), h = dht.readHumidity();
  if (!isnan(t)) {
    char buf[16];
    snprintf(buf, sizeof buf, "%.1f", t);
    mqtt.publish("lab/sala/temperatura", buf);
    snprintf(buf, sizeof buf, "%.1f", h);
    mqtt.publish("lab/sala/humedad", buf);
    Serial.printf("publicado %.1f °C %.1f %%\\n", t, h);
  }
  delay(2000);
}
`;
