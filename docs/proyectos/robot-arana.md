# Robot araña: hexápodo con ESP32 sobre obstáculos

Una araña robótica de 6 patas camina por una pista con suelos y obstáculos, con física de
verdad: gravedad, contactos, rozamiento según el suelo y servos con su par y su velocidad
reales. Mira el suelo con un láser y **una IA aprendida en esa misma física** decide cómo pasar
cada obstáculo: con la marcha normal, con la de terreno difícil o rodeándolo. Todo eso corre
también como **firmware real del ESP32** (Arduino C++), que solo habla con el hardware por I2C y
GPIO.

- Paso 1: el mundo físico, el robot y la marcha.
- Paso 2: el sensor de suelo y la IA.
- Paso 3: el firmware del ESP32 en cosimulación con la física.
- **Plataforma (Generación 1):** el robot ahora es la primera plataforma de una arquitectura de
  robots autónomos. La percepción y la IA viven en un núcleo reutilizable que no sabe que tiene
  patas (`src/robotics/`). Auditoría, arquitectura y plan de las 12 fases en
  [docs/robotica/arquitectura.md](../robotica/arquitectura.md).

Se abre desde **Ejemplos → Robótica: robot araña (hexápodo) con ESP32 sobre obstáculos**, o con
el enlace `?ejemplo=arana`.

## El robot

| Parte | Qué es | Modelo |
|---|---|---|
| Patas | 6 patas de 3 articulaciones: cadera (3 cm), fémur (6 cm) y tibia (9 cm) | `LEG`, `MOUNTS` |
| Servos | 18 × MG90S: 2,2 kg·cm, 0,1 s/60°, 13,4 g | `SERVO` |
| Controlador | ESP32 DevKit + 2 × PCA9685 por I2C (PWM de 50 Hz) | ángulos renovados cada 20 ms |
| Ojos | 2 × HC-SR04 delante, girados ±10°: 2–400 cm, cono de 15° | 5 rayos por ojo |
| Sensor de suelo | VL53L0X (láser de tiempo de vuelo) delante, 20° hacia abajo | 1 rayo, σ = 1,5 mm + 1,5 % |
| Inclinación | MPU6050 (IMU) | orientación real + 0,3° de ruido |
| Energía | LiPo 2S 1000 mAh + regulador de 6 V | solo como masa (65 + 10 g) |
| Pies | bolas de goma de 8 mm | rozamiento del suelo |

Masa total ≈ 0,54 kg: chasis y electrónica 240 g, y cada pata ≈ 50 g (dos servos en ella).

## La física (src/robot/world.ts)

- **Motor:** Rapier 0.12 (Apache-2.0), cuerpos rígidos, paso fijo de 1/240 s y 12 iteraciones.
- **Robot:** 1 chasis + 6 soportes de cadera + 18 segmentos, unidos por articulaciones de
  revolución. Las patas no chocan entre sí, solo con el terreno.
- **Servo (`SpiderSim.step`):** cada 20 ms el PCA9685 recibe un ángulo nuevo (como el real). El
  punto de consigna avanza hacia él a 10,5 rad/s como máximo (la velocidad del MG90S). El motor
  de la articulación empuja con la rigidez del servo (8 N·m/rad), pero se le da un objetivo a como
  mucho τmáx/k del ángulo medido. Así **el par nunca pasa de 2,2 kg·cm**: si hace falta más, el
  servo se satura y no llega (en rojo en el panel).
  - Rapier 0.12 no permite limitar el par de un motor en JavaScript; por eso se limita el
    objetivo.
  - El amortiguamiento frena la diferencia con la velocidad de la consigna, no el movimiento.
    Antes frenaba también los movimientos pedidos, el robot se hundía 1,3 cm al andar y se
    saturaban 7 servos de media; ahora mantiene la altura y se satura ≈ 1.
- **Soportes de cadera:** las patas traseras reposan a ±146°, y su recorrido cruzaría ±180°,
  donde el ángulo de la junta da la vuelta. Cada cadera va sobre un soporte fijo girado a su
  ángulo de reposo, como en un chasis real, y el servo mide desde 0.
- **Suelos** (rozamiento goma–superficie, en seco; el pie toma el del suelo):

| Suelo | μ |
|---|---|
| Parqué de madera | 0,5 |
| Baldosa pulida | 0,3 |
| Alfombra | 0,9 |
| Grava | 0,6 |

- **Obstáculos:** una caja de 6,5 cm, un cable de 1,6 cm, piedras de 1,2–3 cm sobre la alfombra,
  un escalón de 3 cm, un bordillo de 4,5 cm, una rampa de 10°, grava de 1–2 cm y paredes de 15 cm.

## La marcha (src/robot/spider.ts)

- **Cinemática inversa (`inverseLeg`):** la cadera apunta al pie, y fémur y tibia resuelven el
  triángulo con la rodilla arriba. Se comprueba con la cinemática directa (`forwardLeg`).
- **Trípode (`footTarget`):** tres patas apoyadas (delantera y trasera de un lado, media del
  otro) mientras las otras tres van por el aire; se alternan cada medio ciclo (0,8 s).
  - Apoyadas, los pies se desplazan hacia atrás respecto al cuerpo a la velocidad pedida: es lo
    que empuja al robot, por rozamiento.
  - El giro suma a cada pie la velocidad de rotar el cuerpo sobre su centro (ω × r).
  - En el aire, el pie sigue un **trapecio**: sube, avanza arriba y baja. Con un arco senoidal
    avanzaba mientras bajaba y chocaba con el canto de los escalones.

Resultados con la física (comprobados en `src/robot/spider.test.ts`):

| Prueba | Resultado |
|---|---|
| De pie | chasis a 7,9 cm (pedido 8,3), error de los servos < 1° |
| Andar recto a 8 cm/s durante 5 s | 39–47 cm (lo pedido: 40) |
| Girar a 0,6 rad/s durante 4 s | 2,4 rad (lo pedido: 2,4) |

| Obstáculo | Pie a 1,5 cm | Normal (pie a 3,5 cm) | Terreno difícil (cuerpo 9,5 cm, pie 5,5 cm) |
|---|---|---|---|
| Cable de 1,6 cm | se atasca | lo cruza | lo cruza |
| Escalón de 3 cm | se atasca | sube | sube |
| Bordillo de 4,5 cm | se atasca | se atasca | **sube** |
| Escalón de 6 cm | se atasca | se atasca | se atasca |

En terreno difícil los MG90S van más cerca de su límite (más servos saturados en el panel). Un
hexápodo más alto pediría servos más fuertes, como los MG996R (11 kg·cm), que pesan cuatro veces
más.

## El sensor de suelo (src/robot/perception.ts)

Los ojos están a ≈ 9 cm del suelo y miran al frente: ven paredes y obstáculos altos, no el cable
ni un escalón bajo. Para eso, un VL53L0X mira 20° hacia abajo.

**La altura de delante se calcula solo con datos de a bordo** (`senseAhead`), no mirando la
simulación por dentro:
- la distancia del láser, con su ruido;
- la inclinación del MPU6050, con su ruido;
- los ángulos que el ESP32 ha mandado a los servos. Un MG90S no informa de su ángulo; con ellos y
  la cinemática directa sabe dónde están los pies apoyados.

La altura es la del punto del láser sobre el plano de los pies apoyados.

| Real | Estimada |
|---|---|
| Llano | 0,4 ± 0,2 cm |
| 1,6 cm | 2,2 cm |
| 3 cm | 3,5 cm |
| 4,5 cm | 5,6 cm |
| 7 cm | 7,4 cm |

Mide de más (0,5–1 cm) porque el rayo coge el canto. La IA aprende con estas medidas, no con la
altura real, así que aprende a convivir con ese error.

**Percepción activa (`Approach`).** Lo que enseñó la física al probar:
- Con el láser a 30° y el cuerpo bajo, el rayo choca con la cara del obstáculo antes de ver su
  tope: no veía más de ≈ 3 cm. A 20° llega a ≈ 4,7 cm con la marcha normal.
- Para ver más, al detectar algo de ≥ 3 cm **levanta el cuerpo y va despacio** (3 cm/s) para
  mirarlo por encima.
- El canto se marca la primera vez que el láser ve más de 1,5 cm. Desde ahí lo lleva por
  odometría (lo mandado × tiempo), porque con el cuerpo alto el rayo cae encima del obstáculo.
- Decide cuando el canto está a 19 cm del centro del cuerpo, antes de que lo toquen los pies.

## La IA (src/robot/ai.ts, trials.ts, train.test.ts)

**Qué es:** un modelo aprendido de la experiencia del robot en la física, no reglas escritas a
mano. Para cada marcha aprende P(pasa | altura vista) con una regresión logística (ajuste de
Newton-Raphson). Aprende también el esfuerzo medio de los servos con esa marcha.

**De dónde aprende** (`npm run train:spider`, ≈ 5 min):
- 120 pruebas en la física: 60 alturas de 0,5 a 7,5 cm, con cada marcha.
- En cada una se acerca como lo hará de verdad (anda, mira, decide a 19 cm) y luego prueba la
  marcha. Se guarda lo que vio (la entrada) y si llegó arriba (la etiqueta).
- Un 80 % de las pruebas ajusta el modelo; el 20 % restante, que no ha visto, mide los aciertos.

Un error que se corrigió por el camino: al principio lo visto se contaba hasta el final de la
prueba. En las fallidas el robot, atascado contra el canto, lo veía de cerca y más alto: la
entrada estaba contaminada por el resultado. Ahora solo cuenta lo visto antes de decidir.

**Lo que aprendió:**

| Marcha | 50 % de pasar a (altura vista) | ≈ altura real | Aciertos en pruebas reservadas | Servos saturados |
|---|---|---|---|---|
| Normal | 3,9 cm | ≈ 3,4 cm | 92 % | 22 % |
| Terreno difícil | 5,0 cm | ≈ 4,6 cm | 92 % | 25 % |

**Cómo decide (`decide`):** cada opción tiene una utilidad, y elige la mayor.
- Cada marcha: P(pasa) − 0,5 × servos saturados de media con ella.
- Rodear: 0,4, porque siempre funciona pero cuesta camino.

Nadie le dice «a partir de 4 cm usa terreno difícil»: los umbrales salen de las pruebas.

**El controlador (`SpiderAI`, 20 Hz):**
- paredes con los ojos;
- vigila el suelo con el láser;
- mira levantando el cuerpo;
- decide con el modelo;
- cruza manteniendo la marcha hasta haber avanzado lo bastante;
- o rodea: retrocede y gira 90°.

## Comparación: IA frente a reglas (src/robot/bench.ts)

13 alturas de 1 a 7 cm en obstáculos que no ha visto (otras semillas), 14 s cada una. Se mide:
- si hace lo mejor posible («bien»): cruzar si alguna marcha puede (hasta 4,6 cm); si no,
  rodear sin empujar el canto más de 1 s;
- los segundos empujando el canto (tocándolo sin estar encima y casi sin avanzar, por los
  contactos de la física);
- los servos saturados de media.

| Controlador | Bien | Empuja | Saturación |
|---|---|---|---|
| **IA (aprendida, TypeScript)** | **13/13** | **0 s** | **17 %** |
| **Firmware del ESP32 (C++)** | **12/13** | **0,6 s** | **17 %** |
| Reglas, terreno difícil | 12/13 | 1,7 s | 22 % |
| Reglas, marcha normal | 8/13 | 4,2 s | 17 % |

- **Reglas con la marcha normal:** rodean los obstáculos de 3,5–4,5 cm, que se podían cruzar, y
  se atascan en algunos de 5–6 cm.
- **Reglas con terreno difícil:** cruzan todo lo cruzable, pero empujan contra algunos altos y
  cansan más los servos siempre.
- **La IA:** usa la marcha normal hasta 3 cm, la de terreno difícil hasta 4,5 cm, y rodea de
  5 cm en adelante sin tocarlos.
- **El firmware:** lo mismo, salvo en 4,5 cm, que está justo en el límite (en el entrenamiento
  la marcha de terreno difícil lo pasó unas veces y otras no). Vio 4,9 cm, eligió terreno
  difícil y no subió.

Las cifras son las de la pista actual (con la caja de 6,5 cm). Al añadir la caja cambiaron las de
las reglas: al girar para evitar el bloque, sus ojos ven ahora también la caja. La simulación es
determinista: la misma prueba da siempre lo mismo.

Dos medidas se corrigieron al hacer la comparación:
- «Cruzar» al principio contaba pasar al lado del bloque; ahora exige estar encima.
- «Empujar» contaba girar en el sitio cerca del bloque; ahora exige tocarlo.

Un fallo encontrado con estas pruebas: con un obstáculo justo delante, los dos ojos miden casi lo
mismo y el lado del giro cambiaba en cada ciclo. El robot temblaba sin girar, con la IA y con las
reglas. Ahora el lado elegido se mantiene hasta que el camino está despejado (`TurnMemory`).

## Lo que queda claro y lo que no

- La IA es pequeña (dos regresiones logísticas y una utilidad), pero aprendida de datos de la
  física, medida en pruebas que no ha visto y comparada con las reglas.
- Es tan buena como su simulador. En una araña real habría que repetir las pruebas con ella: el
  rozamiento, los servos y el ruido real cambian las curvas.
- Solo decide la marcha y si rodea; el camino a seguir aún lo marcan los ojos con reglas.

## El control: todos los modos

El ESP32 decide 20 veces por segundo:
- **Parado:** de pie.
- **Manual:** flechas o WASD (o los botones en pantalla).
- **Explorar (reglas):** con los dos ojos. A menos de 25 cm, para y gira; entre 25 y 50 cm,
  avanza despacio abriéndose; si no, adelante. Con la marcha que se elija.
- **IA (aprendida):** lo de arriba; la marcha la elige ella. Si elige la marcha normal, sigue
  andando con los ojos atentos; solo mantiene la marcha (y deja de mirar con los ojos) al cruzar
  con la de terreno difícil.
- **Firmware ESP32:** el programa del ESP32 controla el robot (ver abajo).

## Lo que se ve

- **La pista** con sus suelos, rotulados con su μ, y los obstáculos.
- **El robot**, dibujado con las poses de la física:
  - chasis con el ESP32 (verde), los dos PCA9685 (azules) y la batería;
  - servos negros en cada articulación y patas de aluminio;
  - pies verdes cuando tocan el suelo;
  - los dos ojos, con la línea de lo que mide cada uno (roja a menos de 25 cm);
  - el láser de suelo, en morado.
- **El panel:**
  - qué decide el ESP32 y por qué;
  - los ojos y el sensor de suelo (distancia y altura delante);
  - el cuerpo y los 18 servos;
  - la IA: lo que está haciendo, la última decisión con sus probabilidades y utilidades, las
    curvas aprendidas con las 120 pruebas y la comparación con las reglas.

## El firmware del ESP32 (src/firmware/examplesRobot.ts, src/robot/cosim.ts)

El controlador es un programa de Arduino para el ESP32 (`SPIDER_INO`) que se compila con Clang a
WebAssembly y corre sobre la HAL del laboratorio, como cualquier otro firmware. **No ve la
simulación por dentro**: solo habla con el hardware por I2C y GPIO.

**Cableado:**

| Qué | Dónde |
|---|---|
| I2C | GPIO21 (SDA), GPIO22 (SCL), 400 kHz |
| PCA9685 izquierdo / derecho | 0x40 / 0x41: canal 3·pata + articulación |
| MPU6050 | 0x68 |
| VL53L0X | 0x29 |
| Ojo izquierdo HC-SR04 | TRIG GPIO5, ECHO GPIO18 (con divisor 1 kΩ / 2 kΩ) |
| Ojo derecho HC-SR04 | TRIG GPIO17, ECHO GPIO19 (con divisor) |

**Servos:** 1500 µs en el centro, 2000 µs por cada 180°. La cadera y el fémur van montados
centrados en 0° y la tibia en −90°. Sin pulso, un MG90S (analógico) no hace fuerza: hasta que el
firmware configura los PCA9685, el robot es un peso muerto.

**Los dispositivos I2C se emulan a nivel de registro** (src/firmware/peripherals.ts), como el
BH1750 y el SSD1306 que ya tenía el laboratorio:
- **PCA9685:** MODE1 (SLEEP, AI), PRE_SCALE (solo dormido; f = 25 MHz / 4096 / (PRE_SCALE + 1)),
  LEDn_ON/OFF y ALL_LED. El firmware pone PRE_SCALE = 121 (50 Hz) y manda los 9 servos de cada
  placa en una sola transacción con autoincremento.
- **MPU6050:** WHO_AM_I = 0x68, PWR_MGMT_1 (dormido al arrancar), escalas de 0x1B y 0x1C y los 14
  bytes de 0x3B. Aceleración con la del chasis (filtrada 20 ms, como su DLPF) más la gravedad;
  ruido de 0,004 g y 0,05 °/s.
- **VL53L0X:** un subconjunto documentado de sus registros. MODEL_ID 0xC0 = 0xEE, SYSRANGE_START,
  RESULT_INTERRUPT_STATUS, distancia en 0x1E/0x1F (8190 fuera de rango), 33 ms por medida. No se
  emulan la calibración de fábrica ni el ajuste de la biblioteca de ST.
- **HC-SR04:** el que ya había: disparo por TRIG y `pulseIn` en ECHO.

**Qué hace el firmware**, que es lo mismo que la IA de TypeScript, traducido a C++:
- lee el MPU6050 en cada vuelta;
- lanza y lee el VL53L0X sin bloquear;
- dispara un ojo cada 50 ms;
- calcula la altura de delante;
- mira y decide con los 6 números del modelo (copiados de `aiModel.json` al generar el código);
- marcha en trípode con cinemática inversa, mandando los pulsos a 50 Hz;
- imprime una línea JSON por la consola serie cada medio segundo.

**Cosimulación (`SpiderCosim`):** el firmware y la física van con **el mismo reloj**. Cada vez que
el programa espera (`delay`, una lectura), Rapier avanza exactamente ese tiempo, y cada llamada a
la HAL cuenta 2 µs de CPU. No hay deriva y es reproducible. En el navegador corre en un worker
(src/robot/cosimWorker.ts) que va a tiempo real y manda el estado ~30 veces por segundo.

**Lo que enseñó la cosimulación** (y se corrigió):
- **Aliasing del giroscopio:** el chasis vibra a decenas de Hz. Leyendo el MPU6050 a 100 Hz, la
  vertical integrada derivaba ≈ 5° en 5 s y el robot veía obstáculos donde no había. Ahora lo lee
  en cada vuelta (≈ 500 Hz), con `micros()`, y sigue a la real con ≈ 0,5° de error.
- **Escribir en C++ no es escribir en TypeScript:** `{cos(x), …}` en un inicializador no compila
  (estrechamiento de double a float); hacen falta conversiones explícitas.

**Comprobado en `src/robot/firmware.test.ts`** (compila con el mismo Clang y ejecuta en
cosimulación):
- identifica el MPU6050 (0x68) y el VL53L0X (0xEE);
- los PCA9685 dan pulsos de servo en los 18 canales;
- se pone de pie y anda;
- cruza un obstáculo de 2,5 cm y rodea uno de 6,5 cm.

**En la vista:** Control → «Firmware ESP32». El panel enseña:
- lo que imprime por la consola serie;
- los pulsos de cada canal de los PCA9685;
- la etapa y la última decisión;
- el código y el cableado.

En la versión publicada, el firmware va precompilado; con `npm run dev` se compila al momento.

## Siguiente paso

- **Placa real:** este mismo programa en un ESP32 de verdad. Hace falta montar el robot y
  calibrar el centro de cada servo; luego repetir las pruebas con la araña real y reentrenar
  con ellas.
- **Editar el firmware en el laboratorio:** ahora se ve el código; poder cambiarlo y volver a
  ejecutarlo en la pista.

## Referencia de funciones

### src/robot/spider.ts
- `SERVO`, `LEG`, `MASS`, `BODY`, `MOUNTS`, `LIMITS`: datos del hardware.
- `dir(yaw)`: dirección horizontal de una guiñada (convención de three.js).
- `forwardLeg(leg, angles)`: posición del pie para unos ángulos.
- `inverseLeg(leg, p)`: ángulos para poner el pie en `p`, y si llega.
- `neutralFoot(leg, gait)`: posición de reposo del pie.
- `footTarget(leg, phase, cmd, gait)`: dónde va el pie en cada instante de la marcha en trípode.
- `GAITS`, `DEFAULT_GAIT`: modos de marcha.
- `smooth`, `clamp`, `wrap`: utilidades.

### src/robot/world.ts
- `initPhysics()`: carga Rapier (WebAssembly), una vez.
- `buildTerrain()`: piezas de la pista (las mismas para la física y el dibujo).
- `SURFACES`: suelos con su μ y su color.
- `SpiderSim`: el mundo.
  - `step()`: un paso de 1/240 s (PCA9685 a 50 Hz, servos y física).
  - `run(s)`: avanza `s` segundos.
  - `state()`: poses, servos, ojos, láser, IMU, fase de la marcha, pies apoyados, lo que hay
    debajo e inclinación.
  - `addPiece(piece)`: añade una pieza de terreno; `touches(collider)`: si el robot la toca.
  - `cmd`: orden de marcha; `gait`: parámetros de la marcha; `dispose()`: libera el mundo.

### src/robot/perception.ts
- `senseAhead(state)`: altura del terreno delante con datos de a bordo.
- `TerrainMemory`: máximo de lo visto en una ventana (mediana de 3 contra el ruido).
- `Approach`: andar, mirar y decidir; `LOOK_AT`, `EDGE_AT`, `DECIDE_AT`, `LOOK_SPEED`.

### src/robot/ai.ts
- `fitLogistic(x, y)`: regresión logística (Newton-Raphson, con una pequeña regularización).
- `train(trials)`: ajusta el modelo por marcha y mide aciertos en las pruebas reservadas.
- `pSuccess(fit, altura)`: probabilidad de pasar.
- `decide(model, altura)`: elige marcha o rodear por utilidad.
- `aiModel.json`: el modelo entrenado, con sus pruebas y la comparación.

### src/robot/trials.ts y bench.ts
- `runTrial(altura, marcha, semilla)`: una prueba de entrenamiento.
- `runPolicy(controlador, altura, semilla, modelo)`: una prueba de comparación (cruzó, rodeó o
  atascado; segundos empujando; saturación).
- `trialBlock(altura)`: el bloque de prueba.

### src/robot/cosim.ts y cosimWorker.ts
- `SpiderCosim(start, opts)`: el robot con su firmware en cosimulación.
  - `run(wasm, maxSeconds)`: ejecuta el firmware.
  - `pulses`: pulsos de los PCA9685; `serial`: la consola.
- `PINS`, `PCA_LEFT`, `PCA_RIGHT`, `SERVO_CAL`, `pulseToAngle(us, articulación)`: cableado y
  calibración.
- cosimWorker.ts: la cosimulación en un worker, a tiempo real (mensajes `start` y `pause`).

### src/firmware/examplesRobot.ts y peripherals.ts
- `SPIDER_INO`: el firmware (Arduino C++).
- `Pca9685`, `Mpu6050`, `Vl53l0x`: los dispositivos I2C a nivel de registro; `RobotReadings`: lo
  que miden.

### src/robot/bench.ts (además)
- `runFirmware(wasm, altura, semilla)`: la prueba de comparación con el firmware.

### src/robot/controller.ts
- `explore(state, mem)`: decisión de «Explorar» con los ojos, con el motivo en texto.
- `SpiderAI`: el controlador con IA (`step(state)` → orden, marcha, etapa y última decisión).

### src/ui/SpiderView.tsx
- La vista (carga diferida: Rapier pesa ≈ 2 MB y solo se descarga al abrirla).
