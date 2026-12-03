# IoT: termostato en red con dos ESP32 y MQTT

Proyecto de la Fase 7. Dos ESP32 comparten protoboard y masa, pero **no tienen ningún cable de
datos entre ellos**: solo se comunican por Wi-Fi a través del router del banco y su broker MQTT.

| Nodo | Placa | Función |
|---|---|---|
| Sensor | U1 + DHT22 | Publica temperatura y humedad cada 2 s |
| Actuador | U2 + LED naranja ("calefactor") | Termostato con histéresis; consigna y modo por MQTT |

Se abre con **Ejemplos → IoT: termostato en red…**. Ejecute U1 y U2. Mire después:
- la pestaña **Red MQTT**: estaciones, clientes, temas retenidos y registro con latencias;
- el **Ambiente del banco**, para subir o bajar la temperatura;
- el **router**, para alejarlo o añadir paredes.

## Arquitectura

```
 DHT22 ─ U1 (nodo-sensor) ──Wi-Fi──┐                          ┌──Wi-Fi── U2 (nodo-actuador) ─ LED
                                   ▼                          ▲
                         Router "LabESP32" ── broker MQTT 192.168.4.1:1883
                                   ▲
                       pestaña Red MQTT (publicar a mano)
```

### Temas

| Tema | Quién publica | Contenido | Retenido |
|---|---|---|---|
| `lab/sala/temperatura` | sensor | °C con una decimal | no |
| `lab/sala/humedad` | sensor | % HR | no |
| `lab/sala/sensor/estado` | sensor / broker | `online`; `offline` como LWT | sí |
| `lab/sala/consigna` | usted (panel) | °C deseados (por defecto 23) | sí |
| `lab/sala/modo` | usted (panel) | `auto`, `on` u `off` | no |
| `lab/sala/calefactor` | actuador | `on` / `off` al cambiar | sí |
| `lab/sala/actuador/estado` | actuador / broker | `online` / LWT `offline` | sí |

Retenido significa que el broker guarda el último valor y se lo entrega a quien se suscriba
después. Así un panel que se conecte tarde sabe enseguida si el calefactor está encendido.

## La red simulada

### Radio

El RSSI de cada placa se calcula con la distancia real entre la placa y el router en la mesa,
más la distancia y las paredes simuladas del router (`src/net/wifi.ts`):

- **Pérdida de trayecto:** espacio libre hasta 1 m (≈ 40 dB a 1 m y 2,4 GHz) y log-distancia de interiores (n = 3, +30 dB por década) a partir de ahí.
- **Paredes:** 6 dB por pared.
- **Saturación:** el receptor del ESP32 informa como mucho ≈ −20 dBm, como el real a pocos centímetros.
- **Sensibilidad:** por debajo de −90 dBm no hay asociación, y si una placa ya asociada cae por debajo, pierde la red.

| Situación (20 dBm) | RSSI | Efecto |
|---|---|---|
| En la mesa | −20 dBm | 3,1 ms por mensaje |
| 35 m y 3 paredes | ≈ −81 dBm | conectado; reintentos ocasionales |
| 70 m y 4 paredes | < −90 dBm | se pierde la red: LWT y reconexión |

### Transporte

- **Errores de trama:** la tasa de error de trama crece cerca de la sensibilidad.
- **Reintentos MAC:** cada trama se reintenta hasta 7 veces en la capa MAC 802.11.
- **Reintentos TCP:** si fallan todas, TCP retransmite tras 200 ms, el doble cada vez.
- **Resultado:** un mensaje MQTT no se pierde (TCP es fiable), pero llega más tarde. Los mensajes hacia una conexión llegan en orden.

### Broker MQTT 3.1.1

Implementado en `src/net/broker.ts`:
- temas con `+` y `#`;
- retenidos (un payload vacío los borra);
- QoS 0 y 1 con PUBACK;
- sesiones limpias o persistentes;
- LWT si la conexión cae sin DISCONNECT;
- usuario y contraseña opcionales;
- un client id repetido expulsa la conexión anterior.

La red es **cerrada**: cualquier otro host (`test.mosquitto.org`…) da error de conexión. El
laboratorio no sale a Internet.

## Firmware (MicroPython)

Código: `src/firmware/examplesIot.ts` (`IOT_SENSOR_PY`, `IOT_ACTUATOR_PY`). Versión Arduino del
sensor con WiFi.h y PubSubClient: `IOT_SENSOR_INO`.

### Funciones comunes

| Función | Qué hace |
|---|---|
| `conectar_wifi(timeout_s)` | `WLAN.active(True)` y `connect`, y espera a tener IP. Distingue contraseña incorrecta, red no encontrada y tiempo agotado. |
| `reconectar(conectar_mqtt)` | Reintenta Wi-Fi + MQTT cada 5 s hasta conseguirlo: un nodo IoT no se rinde. |

### Nodo sensor

| Función | Qué hace |
|---|---|
| `conectar_mqtt()` | Conecta con LWT `offline` (retenido, QoS 1) y publica `online`. |
| `medir()` | Lee el DHT22 (o `None` si no responde). |
| Bucle | Publica temperatura y humedad cada 2 s; si la publicación falla, reconecta. |

### Nodo actuador

| Función | Qué hace |
|---|---|
| `al_llegar(tema, msg)` | Callback de umqtt: actualiza temperatura, consigna o modo. |
| `decidir()` | En `auto` aplica histéresis: enciende por debajo de consigna − 0,5 °C y apaga por encima de consigna + 0,5 °C. Sin medidas de los últimos 10 s, apaga por seguridad. `on`/`off` fuerzan la salida. |
| `conectar_mqtt()` | Conecta con LWT, se suscribe con QoS 1 a temperatura, consigna y modo. |
| Bucle | `check_msg()` cada 50 ms; al cambiar la salida, la escribe en GPIO4 y publica `lab/sala/calefactor` (retenido). |

## Experimentos

1. **Termostato**: con 22 °C y consigna 23 °C el calefactor se enciende. Suba el ambiente a
   25 °C: en la siguiente medida (≤ 2 s) se apaga.
2. **Consigna remota**: en *Red MQTT → Publicar*, envíe `lab/sala/consigna` = `20` con
   *retenido*. El actuador la aplica al momento y la recordará si se reinicia.
3. **Modo manual**: publique `lab/sala/modo` = `on`.
4. **LWT**: detenga U1. El broker publica `lab/sala/sensor/estado` = `offline` (retenido). A los
   10 s sin medidas, el actuador apaga el calefactor.
5. **Cobertura**: en el router, ponga 35 m y 3 paredes: la señal baja a ≈ −81 dBm y el enlace
   sigue. Con 70 m y 4 paredes la placa pierde la red. El broker publica su LWT y el firmware
   reintenta cada 5 s hasta que vuelva a acercar el router.
6. **Contraseña**: cambie la contraseña del router y reinicie una placa: `STAT_WRONG_PASSWORD`.

## Qué se simula y qué no

- **Se simula:**
  - el comportamiento visible de la red: asociación, DHCP, RSSI por distancia, retardos y pérdida de red;
  - la semántica completa de MQTT 3.1.1 con QoS 0/1.
- **No se simula:**
  - los paquetes TCP/IP ni las tramas 802.11 bit a bit;
  - el keepalive (PINGREQ) ni QoS 2;
  - TLS (`ssl=True` avisa de que no está simulado) y el modo punto de acceso del ESP32;
  - la salida a Internet.
- **Reconexión:** durante la reconexión, el actuador mantiene la última salida hasta volver al bucle.

## Pruebas automáticas

- `src/net/net.test.ts`: pérdida de trayecto, RSSI, PER y retardo. En el broker, comodines, enrutado con QoS, retenidos, LWT, sesiones persistentes y autenticación.
- `src/firmware/network.test.ts`:
  - MicroPython real con `network` y `umqtt.simple`: escaneo, asociación, LWT, retenidos, QoS 1, contraseña incorrecta y host externo;
  - un sketch Arduino compilado con WiFi.h y PubSubClient: IP, RSSI, callback, retenidos y error −2 con un host externo.
