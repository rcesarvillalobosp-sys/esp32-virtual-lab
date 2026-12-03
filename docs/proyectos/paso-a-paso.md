# Motor paso a paso 28BYJ-48 con driver ULN2003

Proyecto de la Fase 6. Un motor paso a paso gira un ángulo exacto por cada cambio de la
secuencia de sus bobinas, sin sensor de posición: es un sistema en **lazo abierto**. El programa
cuenta los pasos y supone que el motor los ha dado. Este proyecto mueve el eje ±90° y después
intenta girar demasiado rápido para ver cómo se pierden pasos y el programa se desajusta.

Se abre con **Ejemplos → Potencia: motor paso a paso…** y se ejecuta con **▶ Ejecutar** en U1.
El inspector del motor muestra el ángulo real del eje, los medios pasos y los **pasos
perdidos**; el analizador lógico, la secuencia de IN1–IN4.

## Lista de materiales

| Ref. | Componente | Función |
|---|---|---|
| U1 | ESP32 DevKit V1 | Genera la secuencia (GPIO19, 18, 5, 17) |
| M1 | 28BYJ-48 + placa ULN2003 | Motor unipolar de 5 V con reductora 1:63,68 |
| AL1 | Analizador lógico | D0–D3 en IN1–IN4 |

## Conexiones

| ULN2003 | ESP32 / alimentación |
|---|---|
| IN1, IN2, IN3, IN4 | GPIO19 (a16), GPIO18 (a15), GPIO5 (a14), GPIO17 (a13) |
| + | VIN (5 V del USB) por el riel + superior |
| − | GND (riel − superior), común con el ESP32 |

## Cómo funciona

### Driver ULN2003

Cada entrada gobierna un **darlington** (dos transistores NPN en cascada). En el laboratorio se
modela con dos transistores de Ebers-Moll y las resistencias internas del chip: 2,7 kΩ en serie
con la entrada, y 7,2 kΩ y 3 kΩ entre bases y emisor.
- **Excitación:** con 3,3 V en la entrada la base recibe ≈ 0,7 mA, de sobra para saturar los ≈ 80 mA de la bobina.
- **Bobina:** cada una (50 Ω, 25 mH) va del + común a su salida.
- **Rueda libre:** un diodo de la salida al + recoge la corriente de la bobina al cortar.
- **LED:** el LED de la placa se enciende con su canal.
- **Corriente:** con VIN ≈ 4,6 V y Vce(sat) ≈ 0,9 V, (4,6 − 0,9) / 50 ≈ **74 mA** por bobina (más el LED). Con dos bobinas a la vez, ≈ 160 mA, que lo mide el inspector.

### Secuencia de medio paso

| Medio paso | A | B | C | D | Campo |
|---|---|---|---|---|---|
| 0 | 1 | 0 | 0 | 0 | 0° |
| 1 | 1 | 1 | 0 | 0 | 45° |
| 2 | 0 | 1 | 0 | 0 | 90° |
| … | | | | | +45° cada vez |
| 7 | 1 | 0 | 0 | 1 | 315° |

- **Campo:** las cuatro bobinas están a 0°, 90°, 180° y 270° eléctricos; el rotor se alinea con la suma de las que están activas.
- **Vuelta del eje:** 64 medios pasos por vuelta del rotor × reductora 63,684 = **4076 medios pasos**.

### Seguimiento del rotor y pasos perdidos

La posición no se inventa: sale de los **cambios reales de los GPIO** que registra el worker de
la placa, con su instante en µs (`src/parts/stepper/track.ts` y `runtime.ts`).
- **Seguimiento:** el rotor sigue al campo si está a ±90° eléctricos de él y si desde el último paso ha pasado el tiempo mínimo de ≈ 1,2 ms (≈ 830 medios pasos/s, unos 12 rpm del eje a 5 V).
- **Pérdida de sincronismo:** si el campo se adelanta, el rotor se queda vibrando y se cuentan pasos perdidos.
- **Escrituras seguidas:** los cambios a menos de 100 µs se agrupan. Así, escribir dos pines seguidos (paso completo de dos fases) cuenta como un solo cambio, como lo ve la bobina, que tarda milisegundos en responder.
- **Alimentación:** el motor solo se mueve si el driver tiene alimentación (≥ 4 V) y GND común con la placa.

## Firmware (MicroPython)

Código: `src/firmware/examplesPower.ts` (`STEPPER_PY`), también en **Código → Ejemplos → Paso a
paso 28BYJ-48 (ULN2003)**.

| Función / constante | Qué hace |
|---|---|
| `PINES`, `MEDIO_PASO` | Pines de IN1–IN4 y la tabla de 8 medios pasos |
| `T_PASO_US = 2000` | 500 medios pasos/s ≈ 7,4 rpm del eje |
| `aplicar(i)` | Escribe el patrón del medio paso i en las bobinas |
| `mover(n, t_us)` | Da n medios pasos (con signo) esperando t_us entre ellos; actualiza `posicion` |
| `grados(g)` | Medios pasos para g grados: g · 4076 / 360 |
| `soltar()` | Apaga las bobinas (deja de consumir y de calentar; el eje queda libre) |
| Bucle | +90°, −90°, +45° demasiado rápido (0,3 ms por medio paso) y pausa de 2 s |

En el giro rápido el programa sigue contando (`posicion` dice 45°), pero el motor pierde pasos:
el inspector muestra un ángulo menor y el contador de pasos perdidos sube. Así se desajusta un
sistema en lazo abierto. Hay que acelerar con rampas, o añadir un final de carrera para volver a
una referencia.

> El intérprete del laboratorio es más lento que un ESP32 real: cada medio paso dura algo más de
> lo pedido, lo mide el analizador lógico. Con un ESP32 real el giro rápido pierde todavía más pasos.

## Otras piezas de la fase

- **L298N** (puente en H doble): ejemplo `L298_PY`.
  - **Sentido:** lo eligen IN1/IN2, con el motor en OUT1/OUT2.
  - **Velocidad:** la fija un PWM en ENA.
  - **Avisos:** la lógica necesita VS ≥ 7 V con el regulador de la placa; las caídas de saturación son de ≈ 1,8–3 V.
- **PN2907A** (PNP): conmuta el lado alto.
- **PC817** (optoacoplador): CTR del 100 %, aislamiento entre dos masas.
- **L7805 / LD1117V33** (reguladores lineales): cada uno con su patillaje. Avisan de caída insuficiente, límite de corriente y potencia a disipar ((Vin − Vout)·I).

## Pruebas automáticas (`src/parts/phase6b.test.ts`)

- **Campo y giro:** ángulos del campo; una vuelta = 4076 medios pasos y la secuencia inversa vuelve a 0°.
- **Velocidad:** a 300 µs por medio paso se pierde el sincronismo.
- **Firmware:** paso completo de dos fases escrito pin a pin, sin pasos perdidos.
- **ULN2003:** ≈ 80 mA por bobina y LED de canal.
- **L298N:** sentido, frenado con IN1 = IN2, salidas abiertas con ENA bajo y aviso de lógica sin alimentar con VS = 6 V.
- **PC817:** CTR del 100 % en activa y saturación con carga grande.
- **L7805:** 5 V, potencia (9 − 5)·I y modo de caída con 6 V.
- **Montaje del proyecto:** patas insertadas y entradas en los GPIO correctos.
