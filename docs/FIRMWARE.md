# Firmware en el laboratorio (Fases 3 a 7)

## Cómo se ejecuta el código

| Lenguaje | Qué ocurre | Qué es real | Qué se simula |
|---|---|---|---|
| **MicroPython** | El intérprete oficial de MicroPython (WebAssembly, `@micropython/micropython-webassembly-pyscript`, MIT) ejecuta el programa en un Web Worker. | Intérprete, programa, excepciones y trazas. | Los módulos `machine` y `time` (`src/firmware/engines/micropythonLib.ts`). |
| **Arduino C++** | El sketch se compila con **Clang/LLD** (YoWASP, WebAssembly, Apache-2.0) en el servidor de desarrollo, se enlaza con la HAL Arduino del laboratorio y se ejecuta en un Web Worker. | Preprocesado `.ino`, compilador, errores, código máquina WebAssembly. | La API Arduino-ESP32 (`firmware/arduino/Arduino.h`/`.cpp`). |
| Emulación del chip (QEMU) | Pendiente: adaptador `FirmwareAdapter` (`src/sim/interfaces.ts`). | — | — |
| Hardware real | Fase 7 (Web Serial). | — | — |

Ninguna de las dos vías interpreta el código con reglas inventadas: el programa se ejecuta de
verdad y solo la frontera con el hardware está simulada, conectada al circuito.

```
 Programa del usuario ──▶ Motor (MicroPython / sketch WASM)
                              │ llamadas a la HAL
                              ▼
                     esp32Hal.ts  (validación de pines, ADC, umbrales lógicos, UART)
                       │ estado de GPIO            ▲ tensiones (memoria compartida)
                       ▼                           │
                 runtime.ts (hilo principal) ──▶ motor eléctrico MNA ──▶ escena 3D, medidas
                       │ bytes UART con retardo de baudios y canal (BER)
                       ▼
                 otras placas (enlaces deducidos del cableado)
```

- Cada placa corre en su propio **Web Worker**. `delay`/`sleep` usan `Atomics.wait` sobre
  memoria compartida, por eso el servidor envía las cabeceras COOP/COEP.
- El estado de los GPIO se aplica al circuito una vez por fotograma; el motor eléctrico recalcula
  y escribe en memoria compartida la tensión de cada GPIO, que leen `analogRead` y `digitalRead`.
- **PWM**: el circuito se resuelve con el pin en ALTO y en BAJO y se pondera por el ciclo de
  trabajo (exacto en continua sin condensadores). Hasta 3 pines PWM se combinan exactamente.
- **Detener** equivale a mantener la placa en reset: los GPIO vuelven a su estado de reset.
  Si 3V3 cae por debajo de 2,6 V, la placa se detiene por *brown-out*.

## Compilación de Arduino

`POST /api/firmware/arduino` `{ source }` → `{ ok, wasm (base64), diagnostics, log, ms }`
(`firmware/build/vitePlugin.ts`). Pasos (`firmware/build/arduinoBuild.ts`):

1. `preprocessSketch` genera prototipos de las funciones (como el IDE de Arduino) y añade
   `#include "Arduino.h"`, conservando las líneas con `#line` para que los errores apunten al sketch.
2. La HAL se compila una vez y se reutiliza.
3. `clang++ --target=wasm32-wasip1 -O2 -fno-exceptions -fno-rtti`; enlace con `-mexec-model=reactor`.
4. Los diagnósticos `sketch.ino:línea:col: error: …` se muestran en el editor.

## API MicroPython simulada

### `machine.Pin`
| Miembro | Descripción |
|---|---|
| `Pin(id, mode=-1, pull=-1, value=None)` | `mode`: `Pin.IN`, `Pin.OUT`, `Pin.OPEN_DRAIN`. `pull`: `Pin.PULL_UP`, `Pin.PULL_DOWN`. Error si el pin es de solo entrada (34–39) y se pide salida, o si es de la flash (6–11). |
| `value([x])` | Lee el nivel (VIH 2,48 V / VIL 0,83 V sobre la tensión simulada) o escribe 0/1. |
| `on()`, `off()`, `toggle()`, `__call__` | Atajos. |
| `irq()` | No simulado todavía (fase 4): lanza `NotImplementedError`. |

### `machine.ADC`
| Miembro | Descripción |
|---|---|
| `ADC(pin, atten=None)` | Solo pines con ADC (ADC1: 32–39; ADC2: 0, 2, 4, 12–15, 25–27). Atenuación por defecto 0 dB. |
| `atten(a)` | `ATTN_0DB` (0,1–0,95 V), `ATTN_2_5DB` (0,1–1,25 V), `ATTN_6DB` (0,15–1,75 V), `ATTN_11DB` (0,15–3,1 V). |
| `width(w)` | 9 a 12 bits. |
| `read()`, `read_u16()`, `read_uv()` | Lectura cruda, escalada a 16 bits y calibrada en µV. Lineal dentro del rango, saturada fuera. |

### `machine.PWM`
`PWM(pin, freq=5000, duty=None, duty_u16=None, duty_ns=None)`; `freq([f])`, `duty([0–1023])`,
`duty_u16([0–65535])`, `duty_ns([ns])`, `deinit()`.

### `machine.UART`
| Miembro | Descripción |
|---|---|
| `UART(id, baudrate=115200, tx=None, rx=None, timeout=0)` | `UART(0)` es la consola. `UART(2)` usa TX 17 / RX 16; `UART(1)` necesita `tx` y `rx`. Solo 8N1. |
| `write(buf)` | Envía bytes por el TX; llegan a la UART cuyo RX comparte nodo, tras 10 bits/byte a la velocidad configurada. |
| `any()`, `read([n])`, `readinto(buf)`, `readline()` | Recepción. `timeout` en ms para `read`/`readline`. |

### Otros
`machine.freq()`, `unique_id()`, `reset()` (reinicia el programa), `idle()`, `lightsleep(ms)`.
`I2C`, `SPI`, `Timer`, `RTC`, `WDT`: pendientes (lanzan `NotImplementedError` indicando la fase).

### `time`
`sleep(s)`, `sleep_ms(ms)`, `sleep_us(us)`, `ticks_ms()`, `ticks_us()`, `ticks_cpu()`,
`ticks_add(t, d)`, `ticks_diff(a, b)` (con desbordamiento de 30 bits), `time()`, `time_ns()`,
`localtime([s])`.

## API Arduino-ESP32 simulada

| Función | Descripción |
|---|---|
| `pinMode(pin, mode)` | `INPUT`, `OUTPUT`, `INPUT_PULLUP`, `INPUT_PULLDOWN`, `OUTPUT_OPEN_DRAIN`. |
| `digitalWrite(pin, val)` / `digitalRead(pin)` | Requiere `pinMode(pin, OUTPUT)` para escribir (si no, aviso y sin efecto, como en el chip). |
| `analogRead(pin)`, `analogReadResolution(bits)`, `analogReadMilliVolts(pin)` | ADC con atenuación de 11 dB. |
| `analogWrite(pin, v)`, `analogWriteResolution`, `analogWriteFrequency` | PWM (por defecto 8 bits, 1 kHz). |
| `ledcAttach(pin, freq, bits)`, `ledcWrite(pin, duty)`, `ledcDetach(pin)` | LEDC, API 3.x. |
| `ledcSetup(ch, freq, bits)`, `ledcAttachPin(pin, ch)`, `ledcWrite(ch, duty)` | LEDC, API 2.x. |
| `delay`, `delayMicroseconds`, `millis`, `micros`, `yield` | Tiempo. |
| `map`, `constrain`, `min`, `max`, `random`, `randomSeed`, `bitRead`… | Utilidades. |
| `Serial`, `Serial1`, `Serial2` | `begin(baud, config, rx, tx)`, `print`, `println`, `printf`, `write`, `available`, `read`, `peek`, `readString`, `readStringUntil`. `Serial2.begin(9600)` usa RX 16 / TX 17. |
| `String` | Subconjunto: concatenación, comparación, `length`, `toInt`, `toFloat`, `indexOf`, `substring`, `trim`, mayúsculas/minúsculas. |
| `printf` de C | Sale por la consola (WASI). |

## Periféricos digitales (Fase 4)

### Cómo llega un módulo al firmware

En cada cambio del circuito el hilo principal calcula, para cada placa en ejecución, una "foto" de
sus periféricos (`src/firmware/snapshot.ts`, función `buildSnapshot`) y la escribe en el buzón de la
memoria compartida:

| Campo | Contenido |
|---|---|
| `env` | Temperatura, humedad, luz y presión del ambiente del banco. |
| `i2c[]` | Módulos I2C (`bh1750`, `ssd1306`) con su dirección y los GPIO de la placa unidos a su SDA y SCL. |
| `dht[]` | Sensores DHT con los GPIO unidos a su OUT. |
| `sonar[]` | HC-SR04 con los GPIO de TRIG y ECHO (ECHO también a través de una resistencia en serie, para admitir un divisor de nivel) y la distancia al obstáculo. |

Un módulo cuenta como **alimentado** solo si su modelo eléctrico lo dice (tensión en VCC por encima
de su mínimo) **y** su GND está en el mismo nodo que un GND de la placa. Si no, no contesta: el bus
I2C no le ve (`scan()` no lo lista y `writeto` da `OSError 19`) y el DHT agota el tiempo
(`OSError 110`). El worker responde a partir de esa foto con dispositivos emulados a nivel de comando
(`src/firmware/peripherals.ts`).

### MicroPython

| API | Descripción |
|---|---|
| `I2C(id, scl, sda, freq)` | Bus maestro. Por defecto I2C(0) usa SCL 18 / SDA 19 e I2C(1) SCL 25 / SDA 26, como el firmware oficial. Métodos: `scan`, `writeto`, `readfrom`, `readfrom_into`, `writeto_mem`, `readfrom_mem`. |
| `SoftI2C(scl, sda, freq)` | Misma API en cualquier par de GPIO. |
| `dht.DHT22(pin)`, `dht.DHT11(pin)` | `measure()` (≈ 5 ms), `temperature()`, `humidity()`. DHT22 con 0,1 de resolución; DHT11 con enteros y su rango limitado (0–50 °C, 20–90 %). |
| `ssd1306.SSD1306_I2C(w, h, i2c, addr)` | Controlador OLED con la secuencia de inicialización real (bomba de carga 0x8D 0x14, A1, C8…). Hereda de `framebuf.FrameBuffer`: `fill`, `pixel`, `text`, `hline`, `vline`, `rect`, `fill_rect`, `line`, `blit`, `scroll`; `show()` envía la GDDRAM. También `poweroff`, `poweron`, `contrast`, `invert`, `rotate`. |
| `machine.time_pulse_us(pin, nivel, timeout_us)` | Duración del siguiente pulso; −2 si no empieza, −1 si no termina. Con el HC-SR04, tras un disparo de ≥ 10 µs en TRIG devuelve el eco `2·d / v_sonido`. |

### Arduino

| API | Descripción |
|---|---|
| `Wire`, `Wire1` (`<Wire.h>`) | `begin(sda = 21, scl = 22, freq)`, `beginTransmission`, `write`, `endTransmission` (0 = ACK, 2 = sin respuesta), `requestFrom`, `available`, `read`. |
| `DHT dht(pin, DHT22)` (`<DHT.h>`) | API de Adafruit: `begin`, `readTemperature`, `readHumidity`; `NAN` si no responde; respeta los 2 s entre lecturas. |
| `Servo` (`<ESP32Servo.h>` o `<Servo.h>`) | `attach(pin, minUs = 544, maxUs = 2400)`, `write(grados)`, `writeMicroseconds`, `read`, `detach`. PWM de 50 Hz con 16 bits. |
| `pulseIn(pin, estado, timeout)` | Duración del pulso en µs; 0 si se agota el tiempo. |

### Dispositivos emulados

| Dispositivo | Qué se reproduce | Qué no |
|---|---|---|
| BH1750 | Comandos 0x00/0x01/0x07, modos continuos y únicos H, H2 y L, tiempos de conversión (120 / 16 ms), cuenta = lux·1,2 (·2,4 en H2), saturación a 65535. | Ajuste de MTreg. |
| SSD1306 | Byte de control (Co, D/C), direccionamiento horizontal, vertical y de página, ventanas 0x21/0x22, encendido, inversión, contraste, espejos, bomba de carga. | Scroll por hardware, modo 128 × 32. |
| DHT22 / DHT11 | Resolución, rango y fallo por falta de alimentación o de cableado. | Los 40 bits del protocolo (se simula a nivel de API) y el error de ±0,5 °C. |
| HC-SR04 | Eco según distancia y temperatura, sin eco fuera de 2–400 cm o sin 5 V. | Ángulo de 15° y reflexiones múltiples. |
| Servo SG90 | Ángulo = 180° · (t − 500 µs) / 1900 µs a partir del PWM real del GPIO de SIG (`servoAngle`). | Dinámica (llega al ángulo al instante) y par. |
| Relé y zumbador | Son modelos eléctricos: los mueve el nivel del GPIO a través del circuito. | Rebotes y tiempo de conmutación del relé. |

## Interrupciones y temporizadores (Fase 5)

### MicroPython

| API | Descripción |
|---|---|
| `Timer(id).init(mode, period, freq, callback)` | `Timer.PERIODIC` o `Timer.ONE_SHOT`; `period` en ms (o `freq` en Hz). El callback recibe el Timer. Periodo mínimo 100 µs. `deinit()`, `value()`. |
| `Pin.irq(handler, trigger)` | `Pin.IRQ_RISING`, `Pin.IRQ_FALLING` o ambas (`\|`). El manejador recibe el Pin; `handler=None` la quita. |

Como las IRQ *soft* del puerto ESP32, los callbacks no interrumpen una instrucción de Python: el
planificador (`_sim_sched`) trocea cada espera (`time.sleep*`) hasta el siguiente vencimiento
y muestrea cada 0,5 ms los pines con IRQ; también atiende al leer `time.ticks_ms/us`. Si un
temporizador pierde vencimientos (callback más lento que su periodo), no se acumulan.

### Arduino

| API | Descripción |
|---|---|
| `attachInterrupt(digitalPinToInterrupt(p), isr, RISING\|FALLING\|CHANGE)` | También `attachInterruptArg` y `detachInterrupt`. |
| `timerBegin(freq)`, `timerAttachInterrupt(t, isr)`, `timerAlarm(t, cuentas, autorrecarga, n)` | API de arduino-esp32 3.x. Además `timerStart/Stop/Restart/End`, `timerWrite`, `timerRead`, `timerReadMicros/Millis/Seconds`. |
| `noInterrupts()`, `interrupts()`, `portENTER_CRITICAL(&mux)` | Sección crítica. `IRAM_ATTR` se acepta (no tiene efecto). |

Se atienden en `delay`, `delayMicroseconds`, `yield`, `millis` y `micros`, con el mismo
troceado de esperas que en MicroPython.

### Registro para el analizador lógico

Cada cambio de GPIO se registra en el worker con su instante (µs del reloj de la placa) y cada
byte de UART con su hora de escritura; el hilo principal conserva los últimos 10 s
(`src/firmware/trace.ts`). Las tramas se reconstruyen bit a bit (8N1) a la velocidad configurada,
seguidas como en la FIFO de transmisión. La consola (`print`, `Serial`) es la UART0, TX = GPIO1.

## Wi-Fi y MQTT (Fase 7)

La red la pone el **router del banco** (Comunicaciones → Router Wi-Fi). Las placas se asocian por
radio y su RSSI depende de la distancia (ver `docs/proyectos/iot-mqtt.md`). El broker está en
`192.168.4.1:1883` (también `broker.lab`); no hay salida a Internet.

### MicroPython

| API | Descripción |
|---|---|
| `network.WLAN(network.STA_IF)` | Ver la lista de métodos y códigos de estado debajo de la tabla. |
| `umqtt.simple.MQTTClient(id, server, port=1883, user, password, keepalive)` | Ver la lista de métodos y errores debajo de la tabla. |

**`network.WLAN`:**
- **Métodos:** `active(True)`, `connect(ssid, clave)` (no bloquea), `isconnected()`, `status("rssi")`, `ifconfig()`, `scan()`, `config("mac")`.
- **`status()`** devuelve `STAT_IDLE`, `STAT_CONNECTING`, `STAT_GOT_IP`, `STAT_WRONG_PASSWORD`, `STAT_NO_AP_FOUND` o `STAT_BEACON_TIMEOUT`.
- **`AP_IF`** avisa de que no está simulado.

**`umqtt.simple.MQTTClient`:**
- **Métodos:** `connect(clean_session)`, `publish(tema, msg, retain, qos)`, `subscribe(tema, qos)`, `unsubscribe`, `set_callback(f)` (f recibe tema y mensaje), `set_last_will(…)`, `check_msg()`, `wait_msg()`, `ping()`, `disconnect()`.
- **Errores de `connect`:** `MQTTException` con el código del CONNACK; `OSError` si no hay red o el host no existe.
- **No simulado:** QoS 2 y TLS.

### Arduino

| API | Descripción |
|---|---|
| `WiFi` (`<WiFi.h>`) | `begin(ssid, clave)`, `status()` (`WL_CONNECTED`, `WL_NO_SSID_AVAIL`, `WL_CONNECT_FAILED`, `WL_CONNECTION_LOST`, `WL_DISCONNECTED`), `localIP()` (IPAddress imprimible), `RSSI()`, `SSID()`, `disconnect()`, `scanNetworks()`, `SSID(i)`, `RSSI(i)`. |
| `PubSubClient` (`<PubSubClient.h>`) | Ver la lista debajo de la tabla. |

**`PubSubClient`:**
- **Configuración:** `setServer(host, 1883)` y `setCallback(f)`, donde f recibe `char*` tema, `byte*` datos y su longitud.
- **Conexión:** `connect(id)`, también con usuario y contraseña o con LWT.
- **Mensajes:** `publish`, `subscribe(tema, qos)` (QoS ≤ 1) y `loop()`.
- **Estado:** `connected()` y `state()`, con los códigos de la biblioteca (−4 a 5).
- **Búfer:** 256 bytes; los paquetes mayores se descartan, como en la biblioteca real.

### CSI (presencia por Wi-Fi)

Es una extensión del laboratorio para leer el **CSI** del enlace con el router. El ESP32 real
lo hace en C con `esp_wifi_set_csi_rx_cb()` y un ping al router. El canal sale del modelo de
`src/net/csi.ts`, y la persona se coloca en el panel **Sala**.

| Arduino | MicroPython | Qué hace |
|---|---|---|
| `WiFi.enableCSI(rateHz)` | `wlan.csi_enable(rate)` | Hace ping al router a ese ritmo (1–200 paquetes/s) |
| `WiFi.readCSI(buf, cap, &rssi, &t_ms)` | `wlan.csi_read()` | Espera al siguiente paquete. Devuelve 128 bytes: pares (imag, real) con signo de las subportadoras 0…31, −32…−1. Sin conexión: 0 / `None`. Se pierden paquetes según la PER del enlace. |

En Arduino también está la biblioteca `csi_presence` (`#include "csi_presence.h"`): es la del
proyecto real, compilada como C99 y enlazada con cada sketch. Ver
[proyectos/presencia-wifi.md](proyectos/presencia-wifi.md).

## Errores de hardware que se detectan al ejecutar

- Salida en un pin de solo entrada, uso de pines de la flash, ADC en un pin sin ADC.
- `digitalWrite` sin `pinMode(OUTPUT)`.
- Uso de TX0/RX0 como GPIO (interfiere con la consola).
- Lectura con tensión entre VIL y VIH (nivel indefinido).
- Arranque sin alimentación y *brown-out* durante la ejecución.
- Módulos sin alimentación, sin GND común o con ECHO del HC-SR04 a 5 V directo a un GPIO (aviso en la consola).
- Todo lo que detecta el motor eléctrico (sobrecorriente de GPIO, LED, etc.) con los niveles reales
  que impone el firmware.
