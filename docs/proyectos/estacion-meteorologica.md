# Estación meteorológica con ventilación automática y alarma de humedad

Proyecto de la Fase 4: un ESP32 lee temperatura y humedad (DHT22) y luz (BH1750), las muestra en
una pantalla OLED, las registra en CSV por el puerto serie, enciende una ventilación con un relé
cuando hace calor y pita cuando la humedad es excesiva.

Se abre con **Ejemplos → Sensores: estación meteorológica**. Al pulsar **▶ Ejecutar** en la placa U1
corre el firmware MicroPython real; cambie el **Ambiente del banco** (inspector, sin nada
seleccionado, o seleccionando un sensor) y verá reaccionar la pantalla, el relé y el zumbador.

## Lista de materiales

| Ref. | Componente | Función |
|---|---|---|
| U1 | ESP32 DevKit V1 | Controlador; alimentado por USB (VIN ≈ 4,7 V) |
| DHT1 | Módulo DHT22 | Temperatura y humedad (un hilo, GPIO4) |
| U2 (lux1) | Módulo GY-302 (BH1750) | Iluminación (I2C 0x23) |
| DS1 (oled1) | OLED 0,96" SSD1306 | Pantalla de 128 × 64 (I2C 0x3C) |
| K1 | Módulo de relé de 5 V | Ventilación (GPIO26); sus contactos encienden D2 |
| BZ1 | Zumbador activo | Alarma (GPIO25) |
| R2, D2 | 150 Ω + LED rojo | "Ventilador": se enciende a través de COM–NO del relé |
| BB1 | Protoboard de 830 puntos | Montaje |

## Conexiones

| Desde | Hasta | Notas |
|---|---|---|
| 3V3 (a7) | riel + inferior | Alimenta sensores y OLED |
| GND (a8, j8) | rieles − inferior y superior | Masa común |
| VIN (j7) | riel + superior | 5 V del USB para la bobina del relé |
| DHT22 + / OUT / − | 3V3 / **GPIO4** (a11) / GND | Pull-up de 10 kΩ en el módulo |
| BH1750 VCC / GND | 3V3 / GND | ADDR al aire → 0x23 (pull-down de 10 kΩ en el módulo) |
| BH1750 SCL / SDA | **GPIO22** (a20) / **GPIO21** (a17) | Bus I2C; pull-ups de 4,7 kΩ en cada módulo |
| OLED SCL / SDA | puentes h35→h44 / h36→h45 | Mismo bus que el BH1750 |
| Relé IN / VCC / GND | **GPIO26** (j13) / VIN / GND | Activo en alto |
| Relé COM / NO | riel 3V3 / R2 → D2 → GND | Circuito conmutado, aislado del de control |
| Zumbador + / − | **GPIO25** (j14) / GND | ≈ 15 mA |

```
            3V3 ─┬──────────┬──────────┬────────────┐
                 │          │          │            │
              DHT22      BH1750      OLED        relé COM ──┐
              OUT│      SDA SCL    SDA SCL                  │ NO
   GPIO4 ────────┘       │   │      │   │                   R2 150 Ω
   GPIO21 ───────────────┴───┼──────┘   │                   │
   GPIO22 ───────────────────┴──────────┘                   D2 → GND
   GPIO26 ──────────── relé IN        VIN (5 V) ── relé VCC (bobina 70 Ω)
   GPIO25 ──────────── zumbador +
```

## Cálculos

- **Bobina del relé**: desde VIN (≈ 4,7 V con USB), I = V / 70 Ω ≈ 66 mA. El simulador da
  66,1 mA. No sale de un GPIO: el GPIO26 solo ataca la entrada del módulo (4,7 kΩ → ≈ 0,7 mA); el
  transistor del módulo conmuta la bobina. Con la bobina en 3V3 no cierra: el relé de 5 V necesita
  al menos el 75 % de su tensión (3,75 V) y el laboratorio lo avisa (`relay-low-coil`).
- **LED del "ventilador"**: (3,3 V − 1,9 V) / 150 Ω ≈ 9 mA, por debajo de 20 mA. Con un LED azul
  (Vf ≈ 3 V) y 220 Ω solo pasarían ≈ 1,4 mA: casi no se vería. Por eso el montaje usa uno rojo.
- **Bus I2C**: dos módulos con 4,7 kΩ cada uno ponen 2,35 kΩ en paralelo por línea: 1,4 mA cuando
  un dispositivo tira la línea a 0 V, dentro de los 3 mA que admite I2C en modo rápido.
- **Consumo en 3V3**: chip (≈ 40 mA, estimación fija) + OLED (≈ 10 mA) + DHT22 (1,5 mA) + BH1750
  (0,2 mA) + LED (9 mA) ≈ 60 mA, lejos del límite de 1 A del AMS1117.

## Firmware (MicroPython)

Código completo en `src/firmware/examplesSensors.ts` (`WEATHER_PY`); también aparece en
**Código → Ejemplos → Estación meteorológica**. Hay una versión Arduino sin pantalla
(`WEATHER_INO`), con las mismas funciones.

### Parámetros

| Constante | Valor | Uso |
|---|---|---|
| `T_ON` / `T_OFF` | 28,0 / 26,0 °C | Umbrales de la ventilación (histéresis de 2 °C) |
| `HUM_ALARMA` | 80 % | Umbral de la alarma acústica |
| `PERIODO_MS` | 2000 ms | Periodo de muestreo (mínimo del DHT22) |
| `BH1750_ADDR` | 0x23 | Dirección con ADDR a GND o al aire |
| `BH1750_CONT_H` | 0x10 | Modo continuo de alta resolución |

### Funciones

| Función | Qué hace | Devuelve |
|---|---|---|
| `iniciar_bh1750()` | Envía 0x01 (encender) y 0x10 (medir en continuo, 1 lx, 120 ms). | `True` si el sensor contestó con ACK |
| `leer_lux()` | Lee 2 bytes y calcula `(MSB·256 + LSB) / 1,2`. | lux, o `None` si no está en el bus |
| `leer_dht()` | `measure()` del DHT22 y lectura de temperatura y humedad. | `(°C, %HR)` o `(None, None)` |
| `controlar_ventilacion(temp, encendida)` | Control todo/nada con histéresis: enciende a ≥ `T_ON`, apaga a ≤ `T_OFF`, mantiene entre medias; sin medida, apaga por seguridad. | nuevo estado del relé |
| `pitar(veces=3, ms=80)` | Tres pitidos cortos con el zumbador activo. | — |
| `dibujar(oled, temp, hum, lux, vent, alarma)` | Cabecera invertida, tres medidas y una barra de estado con la ventilación y la alarma; `show()` la envía por I2C. | — |

### Bucle principal

1. Lee el DHT22 y el BH1750.
2. Decide la ventilación y escribe GPIO26.
3. Calcula la alarma (`hum > HUM_ALARMA`).
4. Imprime una fila CSV y redibuja la OLED.
5. Si hay alarma, pita; espera `PERIODO_MS`.

### Salida serie

```
# Dispositivos I2C: ['0x23', '0x3c']
t_ms,temp_c,hum_pct,lux,ventilador,alarma
17,22.0,45.0,300,0,0
2035,22.0,45.0,300,0,0
```

Copie el monitor serie en una hoja de cálculo para graficar la evolución. Una medida que falla
deja su columna vacía en lugar de inventar un valor.

## Experimentos

1. **Calor**: suba la temperatura a 30 °C. En la siguiente lectura `ventilador` pasa a 1, el relé
   cierra COM–NO (lo muestra su panel), su LED verde se enciende y D2 luce. Bájela a 27 °C: sigue
   encendido (histéresis); a 26 °C se apaga.
2. **Humedad**: súbala por encima de 80 %. La pantalla muestra `HR!` y el zumbador pita tres veces
   por ciclo (se puede silenciar desde su panel).
3. **Luz**: mueva la iluminación entre "noche" y "sol". El BH1750 satura en 65535 cuentas
   (54 612 lx en modo H): por encima, la lectura se queda en ese valor, como en el real.
4. **Sin GND común**: borre el cable de GND del DHT22. `measure()` falla con OSError 110 y la
   temperatura queda vacía en el CSV; la ventilación se apaga por seguridad.
5. **Dirección I2C**: cablee ADDR del BH1750 a 3V3. Pasa a 0x5C, `scan()` lo lista así y
   `leer_lux()` devuelve `None` porque el programa sigue preguntando en 0x23.
6. **Bobina a 3,3 V**: mueva el cable VCC del relé al riel de 3V3. Con el GPIO26 en alto no cierra y
   la verificación avisa: hace falta VIN.

## Qué se simula y qué no

- Las tensiones, corrientes, el relé y el zumbador salen del solucionador MNA con el nivel real del
  GPIO que impone el firmware.
- El DHT22 se emula a nivel de API (no los 40 bits del protocolo), con su resolución y sus fallos.
- El BH1750 y el SSD1306 se emulan a nivel de comando: el firmware les envía los bytes reales. La
  imagen de la OLED se reconstruye desde la GDDRAM.
- No hay dinámica térmica: el ambiente es el valor que fija el usuario, y la ventilación no lo
  enfría (eso requeriría el modelo físico de la Fase 6).

## Pruebas automáticas

- `src/parts/sensors.test.ts`: inserción de todas las patas, alimentación de los módulos, la foto de
  periféricos (GPIO de SDA/SCL/OUT y direcciones), conmutación del relé, aviso de bobina a 3,3 V,
  zumbador y pérdida de GND común.
- `src/firmware/weather.test.ts`: ejecuta `WEATHER_PY` en MicroPython con los periféricos
  emulados. A 22 °C / 45 % comprueba el CSV y que el relé queda apagado; a 30,2 °C / 85 % comprueba
  que el relé se activa y que hay pitidos. También comprueba que la OLED recibió la inicialización.
