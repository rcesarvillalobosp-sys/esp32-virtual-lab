# ESP32 Virtual Lab

**Pruébelo sin instalar nada: [esp32-virtual-lab.rcesarvillalobosp.workers.dev](https://esp32-virtual-lab.rcesarvillalobosp.workers.dev)** (Chrome, Edge o
Firefox de escritorio).

Laboratorio virtual 3D de electrónica, ESP32 e IoT. Sobre una mesa de trabajo con alfombrilla
antiestática se montan circuitos reales: protoboard, ESP32, resistencias, LED, cables, fuente de
alimentación y multímetro. Las conexiones son eléctricas dentro del modelo y las tensiones y
corrientes salen de un solucionador nodal propio, no de reglas inventadas.

**Robot Proteo:** robot transformable de ruedas y patas con física real (bípedo, dos, tres y cuatro
ruedas, gateo, trote a 0,84 m/s, cuestas de 20°, se levanta solo). Directo:
[?ejemplo=proteo](https://esp32-virtual-lab.rcesarvillalobosp.workers.dev/?ejemplo=proteo). Resumen de
todo el proyecto con capturas: **[ESP32-Virtual-Lab-y-Proteo-avances.pdf](docs/ESP32-Virtual-Lab-y-Proteo-avances.pdf)**;
historia completa en [docs/robotica/proteo/sustentacion.md](docs/robotica/proteo/sustentacion.md).

Estado: **Fases 1 a 7 completas**: laboratorio 3D, simulación eléctrica en continua y en el
tiempo, ejecución real de firmware (MicroPython y Arduino C++) acoplada al circuito, sensores y
actuadores con I2C, interrupciones y temporizadores, osciloscopio, analizador lógico,
semiconductores de potencia y motores, red Wi-Fi/MQTT simulada y conexión con hardware real por
Web Serial.

**Proyecto de telecomunicaciones incluido:** telemetría por UART entre dos ESP32 con CRC-8 y ARQ
(*Ejemplos → Telecomunicaciones*). Documentación: [docs/proyectos/telemetria-uart.md](docs/proyectos/telemetria-uart.md).

**Proyecto de sensores incluido:** estación meteorológica con DHT22, BH1750, OLED por I2C, relé de
ventilación con histéresis y alarma acústica (*Ejemplos → Sensores*). Documentación:
[docs/proyectos/estacion-meteorologica.md](docs/proyectos/estacion-meteorologica.md).

**Proyecto de señales incluido:** DAC por PWM con filtro RC, consigna generada por interrupción de
temporizador, osciloscopio y analizador lógico (*Ejemplos → Señales*). Documentación:
[docs/proyectos/dac-pwm.md](docs/proyectos/dac-pwm.md).

**Proyecto de potencia incluido:** control de velocidad de un motor DC por PWM con MOSFET y diodo de
rueda libre (*Ejemplos → Potencia*). Documentación:
[docs/proyectos/motor-pwm.md](docs/proyectos/motor-pwm.md).

**Proyecto paso a paso incluido:** 28BYJ-48 con ULN2003, pasos perdidos en lazo abierto
(*Ejemplos → Potencia: motor paso a paso*). Documentación:
[docs/proyectos/paso-a-paso.md](docs/proyectos/paso-a-paso.md).

**Proyecto IoT incluido:** termostato en red con dos ESP32 que solo se comunican por Wi-Fi/MQTT
(*Ejemplos → IoT*). Documentación: [docs/proyectos/iot-mqtt.md](docs/proyectos/iot-mqtt.md).
Hardware real por USB: [docs/HARDWARE.md](docs/HARDWARE.md).

**Proyecto de presencia por Wi-Fi incluido:** un ESP32 detecta a una persona quieta o caminando
por el CSI del canal con el router. Usa el algoritmo `csi_presence` del proyecto real
[esp32-wifi-presence](https://github.com/rcesarvillalobosp-sys/esp32-wifi-presence) sobre un
modelo físico del canal, con la persona colocada en la planta de la sala (*Ejemplos → IoT:
presencia por Wi-Fi*). Documentación: [docs/proyectos/presencia-wifi.md](docs/proyectos/presencia-wifi.md).

## Puesta en marcha

Requisitos: Node.js 20 o superior.

```powershell
npm install
```

```powershell
npm run dev
```

Abra http://localhost:5173. Otros comandos:

| Comando | Qué hace |
|---|---|
| `npm test` | Pruebas del núcleo, del motor eléctrico, del firmware (MicroPython y Arduino) y de los periféricos |
| `npm run build` | Comprobación de tipos y compilación de producción en `dist/` |
| `npm run typecheck` | Solo comprobación de tipos |

### Versión publicada

La versión pública está en Cloudflare (Workers con recursos estáticos, plan gratuito):

```powershell
npm run build
```

```powershell
npx wrangler deploy
```

- `public/_headers` aplica COOP/COEP, sin los que no hay `SharedArrayBuffer` para el firmware.
- Cloudflare no ejecuta el servicio de compilación de Arduino (Node + Clang). Por eso
  `npm run build` precompila los sketches de ejemplo en `dist/prebuilt/`, indexados por el SHA-256
  del código.
- Allí los ejemplos de Arduino sin cambios se ejecutan precompilados y MicroPython funciona
  entero. Para compilar sketches modificados hay que usar `npm run dev` en el ordenador.

## Qué funciona hoy

- **Mesa 3D** con alfombrilla ESD impresa (regla en mm, rejilla de 10/50 mm), iluminación de banco,
  sombras y materiales PBR. Cámara orbital, desplazamiento, zoom hacia el cursor y vistas
  perspectiva / superior / frontal, más "encuadrar selección".
- **Componentes a escala real** (mm) con modelos reconocibles: ESP32 DevKit V1 de 30 pines (módulo
  WROOM-32 con antena, USB, pulsadores, regulador, serigrafía de pines), protoboard de 830 puntos,
  resistencia de 1/4 W con bandas de color calculadas según su valor y LED de 5 mm con lado plano
  del cátodo.
- **Conexiones eléctricas reales en el modelo**: las patas que caen en un hueco quedan unidas a su
  tira; la protoboard tiene tiras a-e / f-j por columna, canal central y rieles continuos; los dos
  GND del ESP32 están unidos internamente; los cables unen terminales.
- **Indicador de continuidad**: al pasar el cursor por un pin o hueco se iluminan en verde todos los
  terminales de su nodo, también a través de cables.
- **Pinout interactivo del ESP32**: funciones (ADC, DAC, TOUCH, UART, I2C, SPI, PWM), límites
  (3,6 V, 20/40 mA), pines de solo entrada y pines de arranque con su restricción concreta.
- **Verificación topológica** (sin inventar tensiones): cortocircuito alimentación-GND, dos fuentes
  unidas, LED sin resistencia, LED invertido, componente puenteado, GPIO de solo entrada manejando
  un LED, GPIO fijado a GND/3V3, pines de arranque (GPIO2, GPIO12, GPIO15) forzados, huecos con dos
  terminales y patas al aire.
- **Edición**: colocar desde el catálogo, arrastrar con ajuste a la rejilla de 2,54 mm (la
  protoboard arrastra lo que lleva insertado), girar 90°, eliminar, deshacer/rehacer, editar
  parámetros (valor de resistencia con notación 4k7, tolerancia, separación de patas, color del LED,
  color del cable).
- **Guardado**: automático en el navegador, descarga/apertura de proyectos `.json` validados y
  versionados, y exportación de la netlist en texto.

### Simulación eléctrica (Fase 2)

- **Solucionador propio** por análisis nodal modificado (MNA) en continua, con Newton-Raphson y
  limitación de unión para diodos/LED, aumento gradual de fuentes si no converge y bucle de modos
  para dispositivos con estados (fuente CV/CC, regulador). Determinista y probado contra
  resultados analíticos. Cada componente define su modelo en `src/parts/<id>/electrical.ts`.
- **Fuente de laboratorio** 0–30 V / 0–3 A con salida flotante, modos CV y CC, displays de 7
  segmentos con los valores medidos y botón de salida que se pulsa en la escena 3D.
- **Multímetro** de 6000 cuentas: V⎓ con 10 MΩ de entrada (carga el circuito como uno real),
  mA y 10 A con derivaciones siempre unidas a COM (medir tensión con la punta en `mA` funde el
  fusible, que queda fundido hasta reemplazarlo), óhmetro radiométrico con autorrango, continuidad y
  prueba de diodos. Las puntas son cables que salen de sus jacks; el selector gira con un clic.
- **ESP32 eléctrico**: USB 5 V → diodo → VIN → regulador AMS1117 (regulación, caída y límite de
  1 A) → 3V3; consumo del chip estimado en 40 mA; LED de encendido y LED azul de GPIO2 reales;
  pull-up/pull-down de los pines de arranque tras un reset y diodos de protección en los GPIO.
  Sin firmware, el estado de cada GPIO se fija a mano en el inspector (claramente indicado).
- **LED** con modelo de Shockley por color: brillan según su corriente e iluminan la protoboard.
- **Medidas en la interfaz**: tensión de cada nodo (tabla de conexiones, ficha del pin y lectura de
  7 segmentos), corriente y potencia de cada componente.
- **Comprobaciones eléctricas**: LED quemado o por encima de 20 mA, tensión inversa, resistencia que
  supera su potencia, GPIO por encima de 20/40 mA o fuera de −0,3–3,6 V, diodos de protección
  conduciendo, regulador en límite o sin margen, consumo USB > 500 mA, fuente limitando
  corriente, fusible fundido y óhmetro sobre un circuito alimentado.

### Firmware (Fase 3)

- **MicroPython**: intérprete oficial en WebAssembly; `machine` (Pin, ADC, PWM, UART) y `time`
  simulados y conectados al circuito.
- **Arduino C++**: compilado de verdad con Clang/LLD (WebAssembly) en el servidor de desarrollo,
  con errores en la línea del sketch; API Arduino-ESP32 (GPIO, ADC, LEDC/PWM, Serial/Serial2, String).
- **Editor Monaco** con resaltado, autocompletado y ayuda de cada función; ▶ Ejecutar, ■ Detener,
  ↻ Reiniciar; historial de ejecuciones; **monitor serie** con velocidad, hora y envío.
- **Varias placas a la vez** y **enlaces UART por cable** con retardo real de baudios, modelo de bit
  8N1 (baudios distintos → errores de trama), GND común y **ruido de canal (BER)** por cable.
- **Potenciómetro** que se gira arrastrando su eje, para el ADC.
- Referencia completa: [docs/FIRMWARE.md](docs/FIRMWARE.md).

### Sensores y actuadores (Fase 4)

- **Ambiente del banco**: temperatura, humedad, iluminación y presión ajustables (inspector sin
  selección o en cada sensor). Es lo único que "inventa" el usuario: todo lo demás sale del circuito.
- **Sensores**: LDR (ley potencial del CdS, entra en el MNA como resistencia), TMP36 / LM35 (fuente
  de 10 mV/°C con su tensión mínima de alimentación), DHT22 / DHT11 (un hilo, con su resolución y
  OSError 110 sin respuesta), BH1750 (I2C con sus comandos y 120 ms de conversión) y HC-SR04 (eco
  con la velocidad del sonido según la temperatura; aviso de ECHO a 5 V directo a un GPIO).
- **Actuadores**: OLED SSD1306 (el firmware le envía los comandos reales y la GDDRAM; se ve en la
  escena y en el inspector), relé de 5 V con bobina de 70 Ω y contactos NO/COM/NC que conmutan otro
  circuito, servo SG90 (el ángulo sale del ancho de pulso del PWM real) y zumbador activo con sonido.
- **I2C en el firmware**: `machine.I2C` / `SoftI2C` y `Wire`; solo responden los módulos
  alimentados, con GND común y SDA/SCL cableados a esos GPIO. Además `dht`, `ssd1306`,
  `time_pulse_us`, `DHT`, `ESP32Servo` y `pulseIn`.

### Señales en el tiempo (Fase 5)

- **Análisis transitorio** propio: Euler implícito con modelos compañeros para condensadores y
  bobinas, resistencias y fuentes que cambian con el tiempo (PWM real del firmware, generador).
  Probado contra carga RC, RL, resonancia LC y rizado de un PWM filtrado.
- **Componentes**: condensador cerámico (código de 3 cifras), electrolítico (ESR, polaridad y
  tensión nominal con avisos) y bobina (con resistencia del devanado).
- **Generador de funciones** (seno, cuadrada, triangular; 0,1 Hz – 100 kHz; 50 Ω).
- **Osciloscopio de 2 canales**: cada captura simula el circuito en el tiempo en un Web Worker;
  disparo por nivel y flanco, acoplamiento DC/AC, detección de picos, medidas (Vpp, media,
  frecuencia, ciclo) y pantalla en la escena 3D.
- **Analizador lógico de 8 canales**: flancos reales del firmware con su instante (µs), PWM,
  tramas UART decodificadas bit a bit, disparo y medidas exactas.
- **Interrupciones y temporizadores**: `machine.Timer` y `Pin.irq` (MicroPython);
  `attachInterrupt` y temporizadores hardware de arduino-esp32 3.x (`timerBegin`, `timerAlarm`…).

### Potencia y motores (Fase 6)

- **Semiconductores**: diodo 1N4007, transistor NPN PN2222A (Ebers-Moll de transporte: corte,
  zona activa y saturación salen del modelo) y MOSFET IRLZ44N de nivel lógico (modelo cuadrático,
  diodo de cuerpo y avalancha a ≈ 60 V), con avisos de corriente, potencia y Vgs.
- **Motor DC electromecánico**: inducido (R, L), fcem k·ω, inercia y fricción como circuito
  análogo dentro del mismo MNA; carga en el eje seleccionable; hélice que gira en la escena.
- Nuevos elementos del solucionador: fuente de tensión controlada por tensión y MOSFET de 3
  terminales con sus derivadas para Newton.
- **Motor paso a paso 28BYJ-48 con ULN2003** (darlingtons de Ebers-Moll, diodos de rueda libre,
  bobinas de 50 Ω): el rotor sigue la secuencia real de los GPIO con su instante y pierde pasos
  si va demasiado rápido.
- **L298N** (puente en H doble con caídas de saturación, regulador de 5 V y lógica con umbral),
  **PN2907A** (PNP), **PC817** (optoacoplador) y **reguladores L7805 / LD1117V33**.

### Red y hardware real (Fase 7)

- **Router Wi-Fi** en el banco con DHCP y un **broker MQTT 3.1.1** (192.168.4.1:1883):
  comodines, retenidos, QoS 0/1, sesiones, LWT y autenticación opcional.
- **Radio**: RSSI según la distancia real en la mesa (espacio libre / log-distancia) más una
  distancia y paredes simuladas; reintentos MAC y TCP según la calidad del enlace; pérdida de la
  red por debajo de −90 dBm. Red cerrada, sin Internet.
- **Firmware**: `network.WLAN` y `umqtt.simple` en MicroPython; `WiFi.h` y `PubSubClient` en
  Arduino, con sus códigos de estado.
- **Pestaña Red MQTT**: estaciones, clientes, retenidos, registro con latencias y publicación
  manual.
- **Hardware real por Web Serial**:
  - monitor serie de una placa conectada por USB;
  - firmware puente para mover y leer sus GPIO;
  - modo espejo, que replica en la placa real las salidas de una placa del laboratorio.

  Sin probar todavía con una placa física.

### Lo que todavía no está (y se muestra como pendiente)

- Emulación del chip a nivel de instrucciones (QEMU).
- En la versión publicada no se compilan sketches de Arduino modificados (ver «Versión publicada»).
- SPI en el firmware y circuitos integrados analógicos (555, amplificadores operacionales):
  siguen pendientes (avisan al usarse o aparecen como pendientes en el catálogo).
- BME280, MPU6050, motores DC/paso a paso, LCD 16×2 y el resto de sensores de la lista: siguen
  en el catálogo como pendientes.
- El catálogo lista ~94 componentes más con la fase en la que llegan; no se pueden colocar.

## Controles

| Acción | Cómo |
|---|---|
| Orbitar / desplazar / zoom | Arrastrar con botón izquierdo / derecho sobre la mesa; rueda |
| Colocar pieza | Clic en el catálogo y clic en la mesa (Mayús + clic coloca varias) |
| Mover | Arrastrar la pieza |
| Cable | `W`, clic en el terminal de origen y en el de destino |
| Puntas del multímetro | Botones del inspector del multímetro, o `W` desde sus jacks |
| Selector del multímetro | Clic en el dial (Mayús + clic retrocede) |
| Salida de la fuente | Clic en su botón "Salida" o en el inspector |
| Estado de un GPIO | Seleccione el pin (en la escena o en el pinout) y elija Entrada, Pull-up, Pull-down, Alto o Bajo |
| Girar / eliminar | `R` / `Supr` |
| Deshacer / rehacer | `Ctrl+Z` / `Ctrl+Y` |
| Vistas | `1` perspectiva, `2` superior, `3` frontal, `F` encuadrar |
| Cancelar | `Esc` o clic derecho |

## Estructura

```
src/
  core/     Núcleo puro (sin React ni Three.js): tipos, rejilla, registro de
            componentes, netlist, verificación, persistencia, código de colores.
  sim/      Motor eléctrico: solucionador MNA (mna.ts), API de modelos (api.ts),
            orquestación (simulate.ts) y contrato del motor de firmware (Fase 3).
  parts/    Un plugin por componente: definition.ts (datos) + Model.tsx (3D)
            + electrical.ts (modelo eléctrico, si participa en la simulación).
  store/    Estado (Zustand): documento, historial, autoguardado.
  scene/    Escena R3F: mesa, cámara, piezas, cables, interacción.
  ui/       Paneles, barra de herramientas, atajos.
docs/
  ARQUITECTURA.md   Diseño, capas e interfaces entre motores.
  INVESTIGACION.md  Wokwi, QEMU, ngspice y licencias de cada dependencia.
```

Añadir un componente = crear `src/parts/<id>/definition.ts`, `Model.tsx` y, si conduce corriente,
`electrical.ts`; registrarlos en `src/parts/definitions.ts`, `models.ts` y `electrical.ts`.
El núcleo y el solucionador no cambian.

## Próximas fases

1. Otras placas (ESP32-S3/C3, Arduino UNO, Raspberry Pi Pico) con su propia HAL y modelo 3D.
2. MQTT sobre TLS, modo punto de acceso del ESP32, HTTP y puente opcional a un broker externo.
3. Pendientes del catálogo: driver A4988, convertidor DC-DC LM2596, ventilador, bomba, solenoide
   y el resto de sensores (se muestran como pendientes).
