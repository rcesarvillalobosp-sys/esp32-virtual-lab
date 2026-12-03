# Proyecto: telemetría por UART con control de errores (CRC-8 + ARQ)

Dos ESP32 forman un enlace de datos serie. La **estación transmisora (U1)** mide una magnitud
analógica (un potenciómetro) y la envía en tramas protegidas con CRC-8. La **estación receptora
(U2)** valida cada trama, confirma con ACK o rechaza con NAK, y reproduce el valor como brillo de
un LED. Si una confirmación no llega, el transmisor **retransmite** (ARQ *stop-and-wait*).

Es un ejercicio de **capa de enlace de datos**: entramado, detección de errores, confirmación,
retransmisión, números de secuencia y medida de la calidad del enlace sobre un canal con ruido.

Cargar en el laboratorio: **Ejemplos → Telecomunicaciones: telemetría UART con CRC y ARQ**.
Luego, en la pestaña **Código**, ejecute U2 y después U1 (botón ▶ o desde el inspector de cada placa).

---

## 1. Objetivos

1. Montar un enlace UART entre dos microcontroladores (TX y RX cruzados, GND común).
2. Definir una trama con delimitador, cabecera, datos y código de detección de errores.
3. Implementar un receptor por máquina de estados capaz de resincronizarse.
4. Implementar ARQ de parada y espera con temporizador, reintentos y números de secuencia.
5. Medir la tasa de error de trama (FER), las retransmisiones y el caudal útil al variar la tasa
   de error de bit (BER) del canal.

## 2. Fundamentos

### 2.1 UART 8N1

Línea en reposo en ALTO. Cada byte se transmite como **1 bit de arranque (0) + 8 bits de datos
(el menos significativo primero) + 1 bit de parada (1)**: 10 bits por byte. A 9600 baudios un bit
dura 104,2 µs y un byte 1,042 ms. El receptor detecta el flanco de bajada del arranque y muestrea
en el centro de cada bit **con su propio reloj**: si los baudios no coinciden (más de ~4 %), los
bits se leen desplazados y aparecen bytes erróneos y **errores de trama** (bit de parada a 0).

El laboratorio simula exactamente eso: genera la forma de onda NRZ y la muestrea a la velocidad del
receptor (`src/firmware/uartLine.ts`).

### 2.2 Canal con ruido (BER)

La **tasa de error de bit** es la probabilidad de que un bit llegue invertido. Para una trama de
`n` bits, la probabilidad de que llegue con algún error es

```
FER = 1 − (1 − BER)^n
```

Una trama de datos de este protocolo tiene 7 bytes = 70 bits en la línea:

| BER | FER teórica (70 bits) |
|---|---|
| 10⁻⁴ | 0,7 % |
| 10⁻³ | 6,8 % |
| 3·10⁻³ | 19 % |
| 10⁻² | 50 % |

En el laboratorio la BER se ajusta en el **cable de TX** (seleccionar el cable → *Canal (ruido)*).
La secuencia de errores es pseudoaleatoria y **reproducible** (mismo enlace, mismos errores).

### 2.3 CRC-8

Se usa CRC-8/SMBUS: polinomio `x⁸ + x² + x + 1` (0x07), valor inicial 0, sin reflexión. Detecta
todos los errores de 1 y 2 bits, todos los de número impar de bits y todas las ráfagas de hasta 8
bits. Valor de verificación: `crc8("123456789") = 0xF4` (comprobado en las pruebas automáticas).

### 2.4 ARQ de parada y espera

El transmisor envía una trama y **espera** su ACK durante `ESPERA_ACK_MS`. Si recibe NAK o vence
el tiempo, la reenvía, hasta `MAX_REINTENTOS` veces. El número de secuencia permite al receptor
detectar **duplicados**: si se pierde un ACK, el transmisor reenvía una trama que el receptor ya
tenía; el receptor la vuelve a confirmar pero no la aplica dos veces.

Eficiencia ideal (sin errores): `T_trama / (T_trama + T_ack + procesamiento)`. Con errores, el
número medio de envíos por trama entregada es `1 / (1 − p)`, siendo `p` la probabilidad de que la
trama o su ACK se pierdan.

## 3. Materiales

| Ref. | Componente | Función |
|---|---|---|
| U1 | ESP32 DevKit V1 | Estación transmisora |
| U2 | ESP32 DevKit V1 | Estación receptora |
| RV1 | Potenciómetro 10 kΩ | Señal analógica que se transmite |
| R1 | Resistencia 330 Ω | Limita la corriente del LED |
| D1 | LED verde 5 mm | Muestra el valor recibido (PWM) |
| BB1 | Protoboard 830 | Montaje |

## 4. Conexiones

| Desde | Hasta | Señal | Cable |
|---|---|---|---|
| U1 GPIO17 (TX2), tira 13 | U2 GPIO16 (RX2), tira 46 | Datos U1 → U2 | amarillo |
| U2 GPIO17 (TX2), tira 47 | U1 GPIO16 (RX2), tira 12 | ACK/NAK U2 → U1 | verde |
| U1 GND, tira 8 | riel − | Masa | negro |
| U2 GND, tira 42 | riel − | **GND común** (imprescindible) | negro |
| U1 3V3, tira 7 | riel + | 3,3 V para el potenciómetro | rojo |
| riel + | RV1 pata 1 | | rojo |
| RV1 pata 3 | riel − | | negro |
| RV1 cursor (W) | U1 GPIO34 (ADC1_CH6) | Señal analógica | naranja |
| U2 GPIO4, tira 45 | R1 → D1 (ánodo) | PWM | azul |
| D1 cátodo | riel − | | negro |

Ambas placas se alimentan por su cable USB. Sin la unión de las GND no hay referencia común:
el laboratorio marca el enlace como **Sin GND común** y no entrega los datos.

## 5. Formato de trama

```
 ┌──────┬──────┬──────┬──────┬───────────────┬──────┐
 │ STX  │ TIPO │ SEQ  │ LEN  │ DATOS (LEN B) │ CRC8 │
 │ 0x02 │      │0–255 │ 0–16 │               │      │
 └──────┴──────┴──────┴──────┴───────────────┴──────┘
          └──────────── CRC-8 calculado sobre esto ──┘
```

| TIPO | Valor | Datos |
|---|---|---|
| DATO | 0x10 | 2 bytes: lectura del ADC (0–4095), byte alto primero |
| ACK | 0x06 | ninguno (SEQ = secuencia confirmada) |
| NAK | 0x15 | ninguno (SEQ = secuencia rechazada) |

Trama de datos: 7 bytes (7,3 ms a 9600 bd). ACK/NAK: 5 bytes (5,2 ms).

## 6. Programas

Ambos están en MicroPython y se ejecutan con el **intérprete oficial de MicroPython**; `machine` y
`time` están simulados a nivel de API y conectados al circuito. Fuente:
`src/firmware/examples.ts` (`TELEMETRY_TX_PY`, `TELEMETRY_RX_PY`, `LINK_COMMON`).

### 6.1 Capa de enlace (común)

| Función / clase | Descripción |
|---|---|
| `crc8(datos) → int` | CRC-8/SMBUS de una secuencia de bytes. |
| `armar_trama(tipo, seq, datos=b"") → bytes` | Construye `STX + TIPO + SEQ + LEN + DATOS + CRC8`. |
| `class Receptor` | Reconstruye tramas byte a byte con una máquina de dos estados (esperando STX / acumulando). |
| `Receptor.alimentar(b)` | Devuelve `None` (incompleta), `(tipo, seq, datos)` (válida), `("CRC", seq, None)` (CRC erróneo) o `("LEN", None, None)` (longitud imposible: se descarta y se resincroniza buscando el siguiente STX). |
| `Receptor.reiniciar()` | Vuelve al estado de búsqueda de STX. |

### 6.2 Transmisor (U1)

| Elemento | Descripción |
|---|---|
| `BAUDIOS = 9600` | Velocidad del enlace (debe coincidir con la del receptor). |
| `ESPERA_ACK_MS = 250` | Tiempo de espera del ACK. |
| `MAX_REINTENTOS = 3` | Reenvíos antes de dar la trama por perdida (4 envíos en total). |
| `PERIODO_MS = 300` | Intervalo entre muestras. |
| `esperar_respuesta(seq, espera_ms) → "ACK" / "NAK" / None` | Lee la UART con el `Receptor` hasta recibir una confirmación con la secuencia esperada o agotar el tiempo. Ignora confirmaciones de otras secuencias. |
| `enviar_con_arq(seq, datos) → (entregada, intentos)` | Envía la trama de datos y la repite ante NAK o falta de respuesta. Enciende el LED azul de la placa (GPIO2) mientras espera. |
| `informe()` | Cada 10 tramas imprime: tramas, entregadas, perdidas, envíos, NAK, sin respuesta, **FER** = 1 − entregadas/envíos y **caudal útil** = entregadas × 16 bit / tiempo. |
| Bucle principal | Lee el ADC (`ADC.ATTN_11DB`, 12 bits), envía `[valor >> 8, valor & 0xFF]`, incrementa la secuencia módulo 256. |

### 6.3 Receptor (U2)

| Elemento | Descripción |
|---|---|
| `responder(tipo, seq)` | Envía un ACK o NAK sin datos. |
| `procesar(r)` | CRC erróneo → NAK. Longitud imposible → se descarta. Dato válido → ACK; si la secuencia es la última recibida es un **duplicado** (se perdió el ACK) y no se aplica; si es nueva, se aplica `PWM.duty_u16(valor × 65535 / 4095)` al LED. |
| Bucle principal | Consume los bytes disponibles con `uart.any()`/`uart.read()`; si no hay datos espera 2 ms. Cada 10 tramas válidas imprime estadísticas. |

## 7. Ejecución y lectura de resultados

1. **Código** → placa U2 → ▶ Ejecutar. Luego U1 → ▶ Ejecutar.
2. **Monitor serie**: elija la placa. U1 muestra `TX #n valor=… ACK (1 intento)` y los informes;
   U2 muestra `RX #n valor=… -> LED …%`.
3. **Enlaces UART**: los dos sentidos del enlace con baudios, bytes, bits erróneos y errores de trama.
4. Gire el potenciómetro (arrastrando su eje en la escena o con el inspector): el valor viaja por el
   enlace y el brillo de D1 cambia. El multímetro puede medir la tensión media del PWM en GPIO4.

## 8. Experimentos propuestos

| # | Cambio | Qué observar |
|---|---|---|
| 1 | Canal ideal | FER ≈ 0 %, 1 intento por trama. Caudal útil ≈ 16 bit / (T_trama + T_ack + 300 ms). |
| 2 | BER 10⁻³ en el cable amarillo | Algunos NAK y retransmisiones; casi ninguna trama perdida. |
| 3 | BER 10⁻² | FER ≈ 25–50 %, varias retransmisiones, tramas perdidas tras 4 intentos, resincronizaciones por longitud imposible. |
| 4 | BER en el cable verde (ACK) | Tramas **duplicadas** en el receptor: el dato llegó pero su ACK no. |
| 5 | `BAUDIOS = 19200` solo en U1 | Enlaces UART: «Baudios distintos», errores de trama, CRC erróneos: no se entrega nada. |
| 6 | Quitar el cable negro de U2 | Enlaces UART: «Sin GND común»; el transmisor no recibe ACK. |
| 7 | `MAX_REINTENTOS = 0` | Sin retransmisión: cada error es una trama perdida. Compare FER y entregadas con el ARQ. |
| 8 | Monitor serie a 9600 baudios | Como el programa usa 115200 en la consola, el texto se ve corrupto (igual que en un monitor real). |

Valores medidos en el laboratorio (9600 bd, 300 ms entre muestras):
- Canal ideal: 20 tramas entregadas, 0 perdidas, FER 0 %.
- BER 10⁻²: FER 25,9 %, 2 NAK, 5 sin respuesta, 1 trama perdida tras 4 intentos.

## 9. Limitaciones de la simulación (honestas)

- La ejecución es **a nivel de API** (HAL): el intérprete y el programa son reales, pero los
  periféricos del ESP32 están simulados; no es una emulación del chip (QEMU, pendiente).
- Los tiempos son reales del navegador: con mucha carga puede haber retardos de decenas de ms. Por
  eso `ESPERA_ACK_MS` deja margen sobre el tiempo de ida y vuelta teórico (~15 ms).
- El modelo de canal invierte bits de forma independiente (canal binario simétrico); no modela
  ráfagas ni atenuación analógica de la línea.
- El enlace eléctrico se valida por conectividad y GND común; la forma de onda analógica de TX no
  se integra en el tiempo (el solucionador es de continua).
