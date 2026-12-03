# Control de velocidad de un motor DC por PWM con MOSFET

Proyecto de la Fase 6. Un GPIO del ESP32 no puede alimentar un motor: da 20–40 mA a 3,3 V y un
motor pequeño pide 0,15 A girando y 2 A al arrancar. El ESP32 genera un PWM de 20 kHz que abre y
cierra un MOSFET de nivel lógico. El motor se alimenta de una fuente de 6 V y un diodo de rueda
libre recoge la corriente de la bobina en cada corte. Un potenciómetro fija la velocidad.

Se abre con **Ejemplos → Potencia: motor DC por PWM…** y se ejecuta con **▶ Ejecutar** en U1.
Gire el potenciómetro (arrastrando su eje o desde el inspector) y mire la velocidad en el panel
del motor y la forma de onda en el osciloscopio.

## Lista de materiales

| Ref. | Componente | Función |
|---|---|---|
| U1 | ESP32 DevKit V1 | PWM (GPIO25) y lectura de la consigna (GPIO34) |
| Q1 | MOSFET IRLZ44N | Interruptor del lado bajo |
| R1 | 220 Ω | Limita el pico de carga de la puerta |
| R2 | 10 kΩ | Mantiene la puerta a GND mientras el ESP32 arranca (motor parado) |
| D1 | 1N4007 | Rueda libre: camino para la corriente del motor cuando Q1 corta |
| RV1 | Potenciómetro de 10 kΩ | Consigna de velocidad |
| M1 | Motor DC tipo 130 | Carga, con hélice |
| FA1 | Fuente de laboratorio, 6 V / 2 A | Alimentación del motor |
| OSC1 | Osciloscopio | CH1 puerta, CH2 drenador |

## Conexiones

| Desde | Hasta | Notas |
|---|---|---|
| GPIO25 (j14) | R1 → puerta de Q1 (columna 36) | PWM de 20 kHz |
| Puerta | R2 → GND | pull-down |
| Fuente de Q1 (38) | GND (riel − superior) | |
| Drenador de Q1 (37) | terminal − del motor y ánodo de D1 | |
| +6 V (riel + superior) | terminal + del motor y cátodo de D1 | |
| FA1 − | riel − superior | **GND común** con el ESP32 |
| RV1 | 3V3 / cursor → GPIO34 / GND | consigna |

## Modelos y cálculos

### Motor electromecánico

| Parámetro | Valor | Origen |
|---|---|---|
| Ra, La | 3 Ω, 1 mH | corriente de bloqueo 2 A a 6 V |
| k | 4,8 mV·s/rad = 4,8 mN·m/A | ≈ 11 000 rpm en vacío a 6 V |
| b | 0,625 µN·m·s/rad (+ carga) | 0,15 A en vacío |
| J | 0,1 g·cm² | constante de tiempo mecánica ≈ 13 ms |

- **Ecuaciones**: v = Ra·i + La·di/dt + k·ω y k·i = J·dω/dt + b·ω.
- **En el simulador**: la parte mecánica es un circuito análogo. ω es la tensión de un nodo, J un condensador, b una conductancia y k·i una fuente de corriente controlada por la corriente del inducido. La fcem k·ω es una fuente de tensión controlada.
- **Régimen permanente** (continua): i = V / (Ra + k²/b) y ω = k·i / b. Con 6 V y la hélice
  pequeña, ≈ 5 000 rpm. Bloqueado: i = 6 V / 3 Ω = 2 A.
- **Con PWM**: la tensión media en bornes es ≈ D·V, y la velocidad media crece casi
  proporcionalmente con D (prueba: con D = 0,5 la velocidad es la mitad que con D = 1).

### MOSFET

- **Modelo cuadrático (nivel 1)**: Vth = 1,8 V y kp = 14,2 A/V². Rds(on) ≈ 1 / (kp·(Vgs − Vth)), es decir 22 mΩ con 5 V y ≈ 47 mΩ con 3,3 V.
- **Disipación**: a 0,17 A son ≈ 1,4 mW. No necesita disipador.
- **Avalancha**: el modelo incluye la avalancha a ≈ 60 V (V(BR)DSS ≥ 55 V).

### Diodo de rueda libre

Cuando Q1 corta, la bobina del motor mantiene su corriente (v = L·di/dt). Con D1, esa corriente
pasa por el diodo y el drenador queda en 6 V + Vf ≈ **6,8 V**, lo que mide el osciloscopio. Sin
D1, la tensión sube hasta que algo conduce. En el modelo es la avalancha del MOSFET a ≈ 60 V, y
en el real, cada pico se disipa en el MOSFET y puede destruirlo.

### Puerta

- **Ciclo**: GPIO25 da 0/3,3 V. R1 (220 Ω) no cambia el ciclo, porque la capacidad de puerta no se modela.
- **Pull-down**: R2 (10 kΩ) evita que la puerta quede flotando durante el arranque del ESP32.

## Firmware (MicroPython)

Código: `src/firmware/examplesPower.ts` (`MOTOR_PY`), también en **Código → Ejemplos → Motor DC
por PWM (MOSFET)**. Versión Arduino: `MOTOR_INO`.

| Función / constante | Qué hace |
|---|---|
| `F_PWM = 20000` | PWM de 20 kHz: inaudible y mucho más rápido que La/Ra ≈ 0,33 ms |
| `ZONA_MUERTA = 0.08` | Por debajo del 8 % el motor se apaga (no arrancaría y se calentaría parado) |
| `leer_consigna()` | Lee el potenciómetro (0–1) con la zona muerta |
| `rampa(actual, objetivo, paso)` | Arranque y frenado suaves: como mucho un 2 % de ciclo cada 20 ms |
| Bucle | Cada 20 ms actualiza el ciclo; cada 0,5 s imprime `t_ms,consigna_pct,duty_pct` |

## Experimentos

1. **Velocidad frente a ciclo**: gire el potenciómetro y compare rpm con el ciclo del CSV.
2. **Carga**: cambie "Carga en el eje" a carga pesada y luego a eje bloqueado. Sube la corriente y
   el panel avisa del bloqueo (2 A con 6 V).
3. **Quite D1**: el drenador muestra picos de ≈ 60 V en cada corte (osciloscopio a 10 V/div).
4. **Inversión**: cambie los cables del motor. Gira en sentido contrario y D1 sigue haciendo de
   rueda libre, porque está entre el drenador y +6 V, no unido al motor. Para invertir el giro desde
   el firmware hace falta un puente en H (L298N), pendiente en la siguiente parte de la fase.
5. **Transistor bipolar**: sustituya Q1 por un PN2222A con 1 kΩ en la base. Con 0,17 A
   satura (Ib ≈ 2,6 mA), pero en el arranque (2 A) supera su Ic máxima.

## Qué se simula y qué no

- Régimen permanente y medias en continua. La conmutación, la corriente de la bobina y la rueda
  libre se calculan con el análisis transitorio, partiendo del estado medio del PWM. Por eso la
  velocidad del motor ya es la de régimen y no hay que esperar los 13 ms de su constante mecánica.
- Sin rozamiento seco (el motor arranca con cualquier tensión), sin capacidades del MOSFET ni
  tiempo de recuperación del diodo.
- La hélice de la escena gira a 1/200 de la velocidad real (11 000 rpm no se pueden ver a 60 fps).

## Pruebas automáticas

- `src/parts/phase6.test.ts`: motor en vacío y bloqueado contra las fórmulas, inversión de giro,
  derivadas del modelo del MOSFET y su uso como interruptor, NPN saturado y en zona activa
  (β = 150) y Vf del 1N4007 a 1 A.
- `src/instruments/motor.test.ts`: montaje completo, velocidad media proporcional al ciclo, formas
  de onda de puerta y drenador con rueda libre, y pico inductivo recortado sin el diodo.
