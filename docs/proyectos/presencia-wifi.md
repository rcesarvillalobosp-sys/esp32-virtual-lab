# IoT: presencia por Wi-Fi (CSI) con un ESP32

Un ESP32 detecta si hay **alguien en la sala, quieto o caminando**, solo con la señal Wi-Fi
del router. No usa cámaras ni sensores PIR: mide el **CSI** (*Channel State Information*), es
decir, cómo llega cada una de las 52 subportadoras de la señal. El cuerpo cambia los caminos
por los que viaja la señal entre el router y la placa, y eso se nota en el CSI.

Es la versión simulada del proyecto
[esp32-wifi-presence](https://github.com/rcesarvillalobosp-sys/esp32-wifi-presence), que funciona
con placas reales. Las dos versiones usan **el mismo algoritmo, `csi_presence`**:

| Lenguaje | Algoritmo | Dónde se ejecuta |
|---|---|---|
| Arduino C++ (por defecto) | La biblioteca en C **sin cambios** (`firmware/arduino/csi_presence.c`), compilada como C99 y enlazada con el sketch | Laboratorio local (compila con Clang) y versión publicada (sketch precompilado) |
| MicroPython | El mismo algoritmo traducido línea a línea | En cualquier sitio; se puede editar también en la versión publicada |

Las pruebas (`src/firmware/presence.test.ts`) ejecutan las dos versiones sobre la misma escena.
Las dos calibran exactamente el mismo umbral, lo que indica que la traducción es fiel.

Se abre con **Ejemplos → IoT: presencia por Wi-Fi (CSI)**.

## Cómo usarlo

1. Pulse **Compilar y ejecutar** en la pestaña Código y abra el **Monitor serie**.
2. La placa se conecta a `LabESP32` y **calibra durante 20 s con la sala vacía**. En el panel
   **Sala: persona y canal Wi-Fi** (inspector, sin nada seleccionado) la persona debe estar en
   **Nadie**.
3. Cuando la línea JSON muestre `"estado":"vacio"`, pruebe:
   - **Caminando**: la persona va y viene a 1 m/s cruzando la línea router–placa. En un segundo
     o dos aparece `movimiento` y el LED de GPIO2 parpadea.
   - **Quieta**: arrástrela cerca de la zona de Fresnel (la elipse sombreada). Pasa a
     `presencia` y el LED queda encendido.
   - **Nadie**: tras la retención (5 s) y la media de 3 s, vuelve a `vacio`.
4. Para recalibrar, escriba `calibrar` en el monitor serie, con la persona en **Nadie**.

Una línea por segundo, con el mismo formato que el firmware real:

```json
{"t":47542,"estado":"movimiento","mov":4.15e-05,"umbral_mov":3.76e-06,"pres":0.0013,"umbral_pres":0.0150,"rssi":-34,"cal":1.00}
```

## La sala: lo físico y lo matemático

El botón **Ver la sala: lo físico y lo matemático** (panel *Sala*, o el enlace
`?ejemplo=presencia&vista=sala`) abre una vista grande. Está calculada con el mismo modelo que
lee el ESP32 simulado.

**Lo físico (izquierda)** es la planta de la sala, con el router, los ESP32, los muebles y la
persona. Se elige qué hace la persona: nadie, quieta, cruzando o recorriendo la sala. Hay dos capas:
- **Lo que cambia la persona:** |E − E₀| respecto a |E₀| en dB, es decir, la diferencia entre el
  campo del router con la persona y sin ella. Se ven la sombra detrás del cuerpo y las ondas que
  dispersa: es la «deformación» del espacio que perciben los enlaces.
- **Campo del router:** |E| en dB. Las franjas son interferencias entre el camino directo y los
  rebotes, separadas media longitud de onda (≈ 6 cm a 2,437 GHz).

Las líneas son los enlaces: gris en calma, ámbar si se alteran y rojo cuando superan el umbral.

**Lo matemático (derecha)**, para el enlace elegido:
1. **Suma de caminos** H(f) = Σ aᵢ·e^(−j2πfLᵢ/c), con la tabla de caminos (longitud, amplitud
   relativa y fase) y el **diagrama de fasores**. Cuando la persona se desplaza media λ, su
   fasor da una vuelta y la suma oscila.
2. **CSI por subportadora:** perfil actual frente al de la sala vacía. El área entre los dos es
   la desviación d que usa el detector.
3. **Cascada de 10 s** (subportadora × tiempo). Caminando aparecen bandas que se desplazan;
   quieta, la imagen se fija con otro color.
4. **Puntuación z de cada enlace,** con el umbral z = 5, y la varianza de la turbulencia (movimiento).
5. **Tomografía de radio (RTI):** con dos o más ESP32, cada enlace alterado vota por los puntos
   de su elipse (modelo de Wilson y Patwari). Se compara la posición estimada con la real.

### ¿Más ESP32, más precisión?

Sí, en dos sentidos, y la vista lo mide con el botón **Medir precisión por número de ESP32**
(`evaluateConfig` en `src/net/rti.ts`, comprobado en `rti.test.ts`). En la prueba, la persona
recorre la sala 40 s y después la sala queda vacía 20 s:

| ESP32 | Enlaces | Detecta | Falsas alarmas | Error de posición |
|---|---|---|---|---|
| 1 | 1 | 15 % | 0 % | no hay posición |
| 2 en estrella | 2 | 60 % | 0 % | 1,38 m |
| 2 en malla | 3 | 79 % | 0 % | 1,12 m |
| 3 en estrella | 3 | 94 % | 0 % | 1,55 m |
| 3 en malla | 6 | 99 % | 0 % | 0,93 m |
| 4 en estrella | 4 | 94 % | 0 % | 1,60 m |
| 4 en malla | 10 | 100 % | 0 % | 0,86 m |

- **Cobertura:** un enlace solo «ve» bien lo que pasa cerca de su elipse; más ESP32 cubren más
  sala.
- **Posición:** con un enlace no la hay. Mejora cuando los enlaces **se cruzan** (malla: los
  ESP32 también se miden entre sí). En estrella todos comparten el router y la imagen no se
  afina.
- **Límite:** son cifras de este modelo 2D, con pocos rebotes. En una sala real, con muchos
  más caminos, un solo enlace suele cubrir bastante más.

## En 3D: altura y tipo de cuerpo (aproximado)

En la vista de la sala, **Volumen 3D** (o el enlace `?ejemplo=presencia&vista=3d`) amplía el
modelo a 6 × 4 × 2,6 m (`src/net/csi3d.ts`):

- **Reflexiones:** 6 de primer orden (4 paredes, suelo y techo) y 3 muebles a su altura.
- **Cuerpos** hechos de puntos dispersores repartidos por su volumen:
  - adulto de 1,75 m, con tronco, piernas, brazos que oscilan y cabeza;
  - niño de 1,15 m;
  - perro mediano de 0,6 m: tronco horizontal, cabeza y cuatro patas.
- **4, 6 u 8 ESP32** en malla, alternando alturas de 0,3 m y 1,9 m para que haya enlaces que se
  crucen también en vertical.

**Lo que se dibuja:**
- el cuerpo real (en ámbar, como referencia);
- la **mancha** de la tomografía por vóxeles de 20 cm, en la que cada vóxel toma la alteración
  media de los enlaces cuyo elipsoide lo contiene;
- una columna con la posición y la altura estimadas.

**Cómo sale la altura.** Un cuerpo alto altera por igual los enlaces que pasan bajos
(< 0,8 m) y los altos (> 1,3 m) cerca de él. Uno bajo altera sobre todo los bajos. El cociente
r = Ā_altos / Ā_bajos, con la mediana de 3 s, se convierte en altura con una curva calibrada con
recorridos simulados. En una casa habría que calibrarla con ejemplos reales. Con la altura se
clasifica: adulto (r ≥ 0,65), niño o perro (r < 0,40).

**Resultados del modelo** (30 s de recorrido, `evaluate3`, comprobado en `csi3d.test.ts`):

| ESP32 | Cuerpo | Error en planta | Error de altura | Clase exacta | Adulto / pequeño |
|---|---|---|---|---|---|
| 4 | adulto | 1,54 m | 0,03 m | 100 % | 100 % |
| 4 | niño | 1,43 m | 0,40 m | 2 % | 7 % |
| 4 | perro | 1,19 m | 0,13 m | 98 % | 98 % |
| 6 | adulto | 1,44 m | 0,03 m | 100 % | 100 % |
| 6 | niño | 1,23 m | 0,43 m | 33 % | 33 % |
| 6 | perro | 1,19 m | 0,07 m | 98 % | 98 % |
| 8 | adulto | 1,11 m | 0,05 m | 98 % | 98 % |
| 8 | niño | 0,92 m | 0,35 m | 38 % | 95 % |
| 8 | perro | 0,94 m | 0,22 m | 72 % | 98 % |

### Dos cámaras: lo que pasa y lo que dicen los datos

La vista 3D tiene **dos cámaras sincronizadas**: al girar una, gira la otra.

- **Cámara 1, «lo que pasa»:** el cuerpo real, simulado. Los enlaces son solo la red, en gris.
  Un anillo discontinuo marca dónde lo ubican los datos, para comparar a simple vista. El
  escenario «Entra y se queda quieto» tiene tres fases visibles: 1/3 entra y da una vuelta de 8 s,
  2/3 va al sitio, 3/3 quieto y respirando. Respiración en reposo: adulto 15/min, niño 22/min,
  perro mediano 30/min; el pecho se mueve unos milímetros y hay un leve vaivén de 1 cm.
- **Cámara 2, «lo que dicen los datos»:** todo sale de la misma estimación, así que lo que se ve
  y lo que dice la etiqueta no pueden contradecirse:
  - **la nube en el suelo**: dónde puede estar el cuerpo, como textura (más opaca, más probable);
  - **el anillo**: radio = dispersión de la nube, es decir, lo que de verdad se sabe de la posición;
  - **la columna** («silueta de datos»): 4 franjas de altura (0–0,5, 0,5–1, 1–1,5 y 1,5–2 m). El
    grosor y el color de cada una son la alteración de la CSI de los enlaces que pasan cerca a esa
    altura, medida al caminar. Un adulto la llena entera; un niño, sobre todo abajo;
  - **los enlaces**: rojos los de CSI alterada (en movimiento) y morados los de RSSI atenuado
    (quieto con sombra);
  - **la figura**: en el centro de la nube, moviéndose con suavidad y mirando hacia donde se mueve
    la estimación, no el cuerpo real.

  Un selector permite ver «Datos y figura», «Solo datos» o «Solo figura». Antes había cubos de
  vóxeles flotando: estaban en otro sitio que la figura, porque salían de otro cálculo, y por eso
  se quitaron.

  La figura:
  - no aparece mientras aún no hay altura («midiendo la altura»: hace falta verlo caminar 3 s);
  - es **neutra, con «?» y la altura 0,6–1,2 m**, cuando solo se sabe que es «pequeño (niño o
    perro)», porque dentro de lo pequeño el cociente r no da una altura fiable;
  - es la de adulto, niño o perro cuando hay pruebas: la altura para el adulto y la respiración
    para niño o perro.

  Camina o está quieta según la detección de movimiento, y la etiqueta lo resume, por ejemplo:
  «perro ≈ 0,80 m · quieto · respira 30/min · posición por la sombra».
- **Debajo, «Del dato a la respuesta»:** una tabla con una fila por pregunta (¿hay alguien?, ¿se
  mueve?, ¿dónde?, ¿qué altura?, ¿niño o perro?). Cada fila tiene el número que miden los ESP32
  en ese momento, la regla que se le aplica, la respuesta, lo que pasa de verdad y si coinciden
  (✓; ≈ si el cuerpo real está dentro del anillo de incertidumbre; ✗ si no). Al lado, los enlaces
  que pasan cerca del cuerpo con su z de CSI y la atenuación de su RSSI: los datos en bruto de los
  que sale todo.

Configuraciones:
- quién: adulto, niño o perro;
- qué hace: camina, o entra y se queda quieto;
- dónde: centro, junto al ESP32 1 o en un rincón;
- 4, 6 u 8 ESP32.

**Cómo se estima:**
- **¿Se mueve?** Cada enlace mide la varianza de su turbulencia en 1 s (umbral: media + 4σ en
  vacío). Si la mitad o más de los enlaces alterados la superan, se mueve. Caminando, la superan
  ≈ 100 % de los enlaces; quieto, la respiración solo la supera en el 10–30 %.
- **Posición: un filtro de Bayes en rejilla** (la «nube», `Estimator3` en `src/net/csi3d.ts`).
  Cada medio segundo, la nube anterior se desenfoca (el cuerpo pudo moverse) y se multiplica por
  la verosimilitud del dato nuevo:
  - en movimiento, la planta de la tomografía de CSI por vóxeles;
  - quieto, el mapa de sombra del RSSI (abajo);
  - quieto sin sombra clara, nada: la nube se queda como estaba.

  La posición es la media de la nube y el anillo, su dispersión. Se calibró para no prometer más
  de lo que sabe. Con 8 ESP32, el cuerpo real cae dentro del anillo el 68 % del tiempo caminando
  y el 67 % quieto, lo esperable para 1σ en 2D. Una nube más estrecha (β = 12) parecía más
  precisa, pero solo acertaba el 17–31 %, y eso era lo que se veía como «no tiene relación».
  - Se probaron también otras verosimilitudes: un filtro adaptado a la geometría de los enlaces
    con la CSI, la varianza de la turbulencia o la del RSSI (VRTI). Ninguna mejoró a la
    tomografía: en este modelo, un cuerpo que camina altera por multitrayecto la CSI de casi todos
    los enlaces.
  - El error caminando, ≈ 1 m, está en lo que publica la literatura de RTI (0,5–1 m). Bajarlo
    exigiría medir ángulo de llegada o tiempo de vuelo, y un ESP32 tiene una sola antena.
- **Posición quieto: la sombra del RSSI.** Un cuerpo quieto cambia la CSI de casi todos los
  enlaces, también de los lejanos, por el multitrayecto. La mancha de vóxeles deja de estar en su
  sitio y por eso ya no se dibuja. Lo que sí apunta a él es la **atenuación del RSSI**: solo baja
  de verdad en los enlaces cuyo trayecto directo corta. Es la tomografía por sombra de Wilson y
  Patwari (2010), la que usa la literatura de RTI para personas quietas; la de varianza (VRTI)
  solo ve a quien se mueve.
  - Cada enlace compara su RSSI medio de 2 s con el de la sala vacía. El modelo da al RSSI 1 dB de
    ruido y pasos de 1 dB, como el ESP32.
  - Un enlace cuenta si baja más de 4 veces su ruido en vacío.
  - Para cada punto de la planta se suma la atenuación de los enlaces que pasan cerca (franja de
    0,6 m), dividida por cuántos pasan (`shadowMap` en `src/net/csi3d.ts`). Ese mapa entra en la
    nube.
  - Si su máximo no llega a 0,8 dB, la sombra no es clara y la nube se queda como estaba al
    pararse, como un seguidor.
  - La CSI no sirve para esto: el ESP32 la entrega con la ganancia automática aplicada y no
    conserva la potencia. El RSSI viene en el mismo paquete.
  - Se probó también localizar por la respiración, como en «Breathfinding» de Patwari: en este
    modelo los enlaces con más respiración no son los más cercanos, así que se descartó.
- **Altura:** cociente r de enlaces altos y bajos, acumulado solo con movimiento claro (mediana de
  15 s, mínimo 3 s) y congelado al pararse. Con r ≥ 0,65 es un adulto; si no, «pequeño».
- **Niño o perro, por la respiración:** solo con el cuerpo quieto y tras ≈ 12 s.
  - Para cada enlace se toma la desviación del perfil paquete a paquete (sin media móvil) y se
    le quita la tendencia lenta (el vaivén).
  - Su espectro entre 0,15 y 0,8 Hz se calcula con una ventana de Hann.
  - Se suman los 6 enlaces en los que más destaca un pico; el pico debe ser al menos 3 veces la
    media.
  - Con ≥ 26/min es un perro; por debajo, un niño (`breathingRate` y `breathToSmall` en
    `src/net/csi3d.ts`).
  - Caminando, el paso tapa la respiración, así que la respuesta correcta es «pequeño».

Resultados con 8 ESP32, quieto, medidos desde 18 s después de pararse, con 3 semillas de ruido
(11, 3 y 23) y los 3 sitios (comprobados en `csi3d.test.ts`):

| Cuerpo | Movimiento / quieto | Clase exacta quieto | Error de posición quieto | Caminando |
|---|---|---|---|---|
| adulto | 100 % | 100 % | 0,36–0,92 m (media 0,68) | «adulto» 98–100 % |
| niño | 100 % | 100 % | 0,40–0,91 m (media 0,65) | «pequeño» 94–100 % |
| perro | 100 % | 98–100 % | 0,33–0,96 m (media 0,65) | «pequeño» 100 % |

Evolución del error de posición quieto en los 27 casos:
- solo la última posición medida caminando: media ≈ 0,96 m, peor caso 2,3 m;
- con la sombra del RSSI: media 0,69 m, peor caso 1,1 m;
- con la nube calibrada: media 0,66 m, peor caso 0,96 m.

Caminando, el error medio es 0,98 m.

**Lo que hay que saber:**
- **La respiración es una pista, no una prueba.** En el modelo, el niño respira a 22/min y el
  perro a 30/min. En la realidad los rangos se solapan: perro en reposo 15–30/min, niño de 6–8
  años 18–25/min. Un perro tranquilo podría pasar por niño.
- **Junto a un ESP32, la sombra se desvía.** Un cuerpo pegado a un nodo atenúa todos sus
  enlaces, y el que más se atenúa arrastra el máximo hacia su recta. La nube lo compensa en parte
  con lo medido al caminar.
- **El anillo es de 1σ:** una de cada tres veces el cuerpo real está fuera, y eso es lo honesto.
- **El RSSI real es más ruidoso** que en el modelo: la persona, las puertas o un móvil cambian la
  sala vacía de referencia. Habría que recalibrarla de vez en cuando, con la sala vacía.
- Proyectos reales como ESPectre (ESP32, CSI) detectan **movimiento**. Su autor avisa de que,
  si alguien se queda muy quieto, acaba marcando «sin movimiento». La presencia de alguien quieto
  sigue siendo el problema difícil.

**Conclusiones honestas:**
- Al **adulto** se lo reconoce casi siempre, con la altura a ±5 cm, y se lo distingue bien de un
  perro (98 %).
- El **niño** queda entre los dos y se confunde con ambos (clase exacta 2–38 %); con 8 ESP32 se
  lo separa del adulto, con menos no.
- La **posición** mejora al añadir ESP32, pero en 3D es peor que en la planta 2D (≈ 1 m),
  porque los enlaces se reparten también en altura.
- **No hay silueta:** con 20 MHz de ancho de banda (resolución en distancia c/2B ≈ 7,5 m) y
  una antena por placa, lo que se obtiene es una mancha y una altura aproximada.
- Las siluetas publicadas con Wi-Fi o radio, como RF-Capture (MIT, 2015) o Person-in-WiFi
  (CMU, 2019), usan matrices de antenas, mucho más ancho de banda o modelos entrenados con
  cámara.

## Qué mide el algoritmo

Resumen; la explicación completa está en
[TEORIA.md](https://github.com/rcesarvillalobosp-sys/esp32-wifi-presence/blob/main/docs/TEORIA.md)
del proyecto real.

- **Movimiento:** la *turbulencia* de cada paquete es σ/μ de las amplitudes entre subportadoras,
  así no le afecta la ganancia automática. Pasa por un filtro de Hampel y se calcula su
  **varianza en 1 s**. Si alguien se mueve, el perfil del canal ondula y esa varianza se dispara.
- **Presencia estática:** el **perfil** (amplitudes divididas por su media, con media móvil de
  3 s) se compara con el de la sala vacía. Una persona quieta desplaza el perfil y lo mantiene
  desplazado.
- **Calibración:** con la sala vacía, umbral = media + k·σ de cada puntuación (k = 4 y 5), con
  valores mínimos.
- **Decisión:** histéresis (2 evaluaciones para activar y 5 para desactivar) y 5 s de retención.

## El modelo del canal (lo que sustituye al aire)

En el laboratorio no hay ondas de radio: el CSI lo calcula `src/net/csi.ts`, un **modelo de
trazado de rayos 2D** en una sala de 6 × 4 m:

```
H(f_k) = Σ_i a_i · e^(−j·2π·f_k·L_i / c)      52 subportadoras de 312,5 kHz en el canal del router
```

| Camino | Amplitud | Qué representa |
|---|---|---|
| Directo router → placa | 1/L | Línea de vista. Si la persona entra en la 1.ª zona de Fresnel, se atenúa hasta un 55 % |
| 4 paredes (método de las imágenes) | 0,4/L, fase π | Reflexiones de primer orden |
| 3 muebles fijos | ∝ σ/(d₁·d₂) | Dispersores estáticos: dan al perfil su forma de sala |
| La persona | ∝ σ/(d₁·d₂) | Cilindro de 0,4 m. Caminando se desplaza; quieta, respira (5 mm a 0,25 Hz) y oscila 1,5 cm |

Encima del canal se añaden la AGC (±4 % por paquete), el ruido térmico según el RSSI real del
enlace (distancia en la mesa + distancia simulada del router + paredes), la pérdida de paquetes
según la tasa de error de trama y la cuantización a int8 del ESP32. El búfer tiene el formato del
L-LTF del ESP32: pares (imag, real) en el orden 0…31, −32…−1.

**Límites del modelo** (por eso es una simulación y no una medida):
- es 2D, con reflexiones de primer orden y sin difracción salvo la atenuación de Fresnel;
- hay una sola persona y no hay mascotas, ventiladores ni otras redes;
- la geometría de la sala es fija.

Sirve para entender el algoritmo y sus ajustes. **La precisión real hay que medirla con
hardware**, y para eso está el proyecto real con su [instalador
web](https://rcesarvillalobosp-sys.github.io/esp32-wifi-presence/).

## API de CSI del laboratorio

El ESP32 real captura el CSI en C con `esp_wifi_set_csi_rx_cb()` y un ping continuo al router.
El laboratorio lo ofrece como una extensión de las API de siempre:

| Arduino | MicroPython | Qué hace |
|---|---|---|
| `WiFi.enableCSI(50)` | `wlan.csi_enable(50)` | Ping al router a 50 paquetes/s |
| `WiFi.readCSI(buf, 128, &rssi, &t)` → bytes | `wlan.csi_read()` → `(buf, rssi, t_ms)` o `None` | Espera al siguiente paquete y copia su CSI; 0 / `None` sin conexión |

## Archivos

| Archivo | Contenido |
|---|---|
| `src/net/csi.ts` | Modelo del canal (y sus pruebas en `csi.test.ts`) |
| `src/firmware/examplesPresence.ts` | Sketch Arduino y versión MicroPython |
| `firmware/arduino/csi_presence.{h,c}` | Biblioteca del proyecto real, sin cambios |
| `src/ui/RoomPanel.tsx` | Planta de la sala: persona, router, placa y zona de Fresnel |
| `src/ui/RoomView.tsx` | Vista grande: campo, perturbación, fasores, CSI, cascada, puntuaciones, tomografía y experimento |
| `src/net/csi3d.ts`, `src/ui/RoomView3D.tsx` | Canal 3D, cuerpos, tomografía por vóxeles, altura y clase; vista 3D (pruebas en `csi3d.test.ts`) |
| `src/net/rti.ts` | Varios enlaces, medidor por enlace, tomografía y experimento de precisión (pruebas en `rti.test.ts`) |
| `src/firmware/presence.test.ts` | Prueba de extremo a extremo de las dos versiones |
