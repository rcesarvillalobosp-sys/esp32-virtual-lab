# DAC por PWM con filtro RC, temporizador e instrumentos

Proyecto de la Fase 5. El ESP32 no tiene un DAC rápido en GPIO25 cuando se usa como PWM, pero un
PWM seguido de un filtro paso bajo RC entrega una tensión analógica igual a su valor medio. Una
interrupción de temporizador a 100 Hz recorre una senoidal de consigna, el ADC mide la salida y la
telemetría sale por UART2. El osciloscopio muestra el PWM y el rizado del filtro; el analizador
lógico muestra el PWM, la marca de la interrupción y las tramas UART decodificadas.

Se abre con **Ejemplos → Señales: DAC por PWM…** y se ejecuta con **▶ Ejecutar** en U1.

## Lista de materiales

| Ref. | Componente | Función |
|---|---|---|
| U1 | ESP32 DevKit V1 | PWM (GPIO25), ADC (GPIO34), marca (GPIO2), telemetría (TX2 = GPIO17) |
| R1 | Resistencia de 10 kΩ | Filtro RC |
| C1 | Condensador cerámico de 1 µF | Filtro RC |
| OSC1 | Osciloscopio de 2 canales | CH1 = PWM, CH2 = salida (AC, 10 mV/div) |
| AL1 | Analizador lógico | D0 = PWM, D1 = GPIO2, D2 = TX2 |

## Conexiones

| Desde | Hasta | Notas |
|---|---|---|
| GPIO25 (j14) | R1 (columna 27) | salida PWM |
| R1 (columna 31) | C1 y GPIO34 (j18) | nodo VOUT |
| C1 (columna 33) | riel − superior | GND |
| GND (a8, j8) | rieles − | masa común |
| CH1 / CH2 / GND del osciloscopio | f27 / f31 / riel − | sondas |
| D0 / D1 / D2 / GND del analizador | i27 / a10 / a13 / riel − | sondas |

## Teoría y cálculos

Un PWM de periodo T y ciclo D vale VCC durante D·T y 0 el resto: su **valor medio es D·VCC** y el
resto son armónicos en f, 2f, 3f… El RC deja pasar la continua y atenúa lo demás.

- **Frecuencia de corte**: fc = 1 / (2π·R·C) = 1 / (2π · 10 kΩ · 1 µF) ≈ **15,9 Hz**.
- **Rizado** (τ = RC ≫ T): ΔV ≈ VCC·D·(1−D)·T / (R·C) = 3,3 · D(1−D) / (5000 · 0,01). Máximo
  con D = 0,5: **16,5 mV pico a pico**. Con D = 0,84: 9,1 mV. El osciloscopio mide exactamente eso
  (prueba automática: 14–18 mV con D = 0,5).
- **Respuesta**: la senoidal de consigna es de 0,25 Hz, 64 veces por debajo de fc: el filtro la
  deja pasar con un desfase de 0,9° (despreciable).
- **Carga de la sonda**: el canal del osciloscopio (1 MΩ) frente a los 10 kΩ de R1 baja la salida
  un 1 % (≈ 23 mV a 2,3 V). El resto de la diferencia entre la consigna y la medida en el CSV es el
  error de calibración del ADC del ESP32, que el laboratorio modela.

## Firmware (MicroPython)

Código: `src/firmware/examplesSignals.ts` (`PWM_DAC_PY`), también en **Código → Ejemplos → DAC
por PWM con filtro RC**. Versión Arduino equivalente: `PWM_DAC_INO` (temporizador hardware de la
API 3.x y `ledcWrite`).

### Parámetros

| Constante | Valor | Uso |
|---|---|---|
| `F_PWM` | 5000 Hz | Frecuencia del PWM (≫ fc) |
| `F_MUESTREO` | 100 Hz | Interrupción del temporizador |
| `F_SENO` | 0,25 Hz | Senoidal generada |
| `V_MED`, `V_AMP` | 1,65 V, 1,2 V | Senoidal entre 0,45 y 2,85 V |

### Funciones

| Función | Qué hace |
|---|---|
| `tension_a_duty(v)` | Convierte una tensión deseada en ciclo de 16 bits: D = v / VCC, recortado a 0–1. |
| `on_timer(t)` | Interrupción: conmuta GPIO2 (marca visible en el analizador), avanza la fase 2π·F_SENO/F_MUESTREO, calcula la consigna y fija el ciclo del PWM. |
| `medir_salida()` | Lee VOUT con el ADC calibrado (`read_uv`, atenuación de 11 dB). |
| Bucle principal | Cada 200 ms imprime `t_ms,consigna_V,vout_V,error_mV,duty_pct` y lo envía por UART2. |

## Qué se ve en los instrumentos

- **Osciloscopio** (100 µs/div): CH1, el PWM de 5 kHz entre 0 y 3,3 V con el ciclo que fija la
  interrupción en ese momento; CH2 en AC a 10 mV/div, el rizado triangular del RC. Cada captura
  es un **análisis transitorio** del circuito completo con el PWM real (frecuencia y ciclo que
  programó el firmware) y se repite sola cuando el firmware cambia el ciclo.
- **Analizador lógico**:
  - D0 dice "PWM 5,00 kHz · D %".
  - D1 conmuta a 100 Hz, así que mide 50 Hz y ≈ 50 %. Es la frecuencia real de la interrupción.
  - D2 muestra las tramas UART 8N1 a 115 200 baudios, con cada byte rotulado. Con el disparo en D2, la ventana se centra en la última trama.

## Experimentos

1. **Constante de tiempo**: cambie C1 a 100 nF. El rizado crece 10 veces (≈ 90–165 mV) y la
   salida sigue la consigna más rápido. Con 10 µF (electrolítico) el rizado casi desaparece.
2. **Frecuencia del PWM**: cambie `F_PWM` a 500 Hz. El rizado crece 10 veces y lo ve el
   osciloscopio. El CSV no cambia, porque el firmware lee el valor medio en continua.
3. **Muestreo**: baje `F_MUESTREO` a 10 Hz y mire D1 (5 Hz) y la escalera de la salida.
4. **Generador**: sustituya el ESP32 por el generador de funciones (cuadrada de 5 kHz) y compare.

## Qué se simula y qué no

- El osciloscopio integra en el tiempo el circuito completo: Euler implícito con paso fijo
  (≤ 1/50 del periodo más rápido), partiendo del punto de operación en continua.
- El firmware lee el circuito **en continua** (valor medio del PWM): ve la salida ya filtrada y no
  la dinámica del RC de 10 ms. Para esta aplicación es correcto porque la consigna es 64 veces más
  lenta que fc. Un lazo de control rápido, con constante de tiempo comparable a τ, no se vería con
  fidelidad.
- Las interrupciones son "soft": se atienden en las esperas del programa y cuando lee el reloj.
  Un bucle activo sin esperas las retrasa. En el chip real también se retrasan, pero menos.

## Pruebas automáticas

- `src/sim/transient.test.ts`: carga RC, corriente RL, frecuencia LC, media y rizado de un PWM filtrado.
- `src/instruments/scope.test.ts` y `pwmDac.test.ts`: disparo, medidas, atenuación del RC a 10·fc,
  PWM del firmware visto por el osciloscopio, rizado y asignación de canales del analizador.
- `src/firmware/interrupts.test.ts`: `Timer` y `Pin.irq` (MicroPython), `attachInterrupt` y
  `timerAlarm` (Arduino), y el firmware de este proyecto (≈ 100 actualizaciones por segundo,
  telemetría UART).
- `src/firmware/trace.test.ts`: reconstrucción de niveles, PWM y tramas UART bit a bit.
