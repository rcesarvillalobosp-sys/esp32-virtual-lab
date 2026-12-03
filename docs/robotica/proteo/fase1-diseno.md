# Proteo — robot humanoide híbrido transformable

> **Cuerpo v2.** Esta fase se hizo con el cuerpo v1. Con el v2 (ruedas de 17 cm, brazos más fuertes) se repitieron sus pruebas y algunos números cambiaron: ver [v2-a-cuerpo-todo-terreno.md](v2-a-cuerpo-todo-terreno.md).

## Fase 1: auditoría del simulador y diseño mecánico

> **Actualización (Fase 8):** Proteo ya no tiene cabeza ni cuello. Las cámaras van empotradas en el frente del torso, y la tapa de arriba lleva un parachoques de espuma. Ahora tiene 22 juntas y pesa 14,91 kg (15,01 kg desde la Fase 9, con la cintura nueva y la aleta: [fase9-levantarse.md](fase9-levantarse.md)). Este documento describe el diseño original; los cambios y los reajustes están en [fase8-saltos.md](fase8-saltos.md).

Proteo es un humanoide compacto (≈ 0,95 m de pie, ≈ 15,5 kg) con dos piernas, dos brazos y una rueda motriz al final de cada extremidad. Según la postura, anda sobre dos pies, rueda sobre dos ruedas haciendo equilibrio o rueda sobre las cuatro con los brazos como patas delanteras.

Sustituye al hexápodo como línea principal. El hexápodo **no se borra**: sigue en el laboratorio con sus pruebas, su IA y su firmware. Además, deja dos cosas reutilizables:
- el núcleo `src/robotics/core`, que es independiente del robot;
- las lecciones de física aprendidas con él (apartado 1.3).

---

## 1. Auditoría del simulador existente

### 1.1 Qué hay y qué sirve para Proteo

| Pieza | Estado | Para Proteo |
|---|---|---|
| Motor físico: Rapier 0.12 (`@dimforge/rapier3d-compat`), WASM | Funciona: contactos, rozamiento, juntas, rayos | **Se reutiliza** |
| Articulaciones: `RevoluteImpulseJoint` con motor de posición de Rapier (hexápodo) | El par se limita recortando el error de posición; el amortiguamiento no se limita | **No sirve tal cual.** Proteo necesita par exacto, curva par–velocidad y lectura del par. Ver 1.2 |
| Juntas multicuerpo (Featherstone) de Rapier | En la versión JS 0.12 **no tienen motores** | Descartadas |
| Motores: modelo de servo MG90S | Fijo para un servo de hobby | Se crea un modelo de actuador BLDC con reductora (apartado 4) |
| Sensores (`world.ts`): HC-SR04 con 5 rayos, VL53L0X, MPU6050 con ruido, microinterruptores | Funcionan; rayos con `castRay` y grupos de colisión | **Se reutiliza la técnica**: Fase 10 (LiDAR 360°, ToF, cámaras de profundidad) |
| Firmware y cosimulación (`cosim.ts`, `cosimWorker.ts`, periféricos a nivel de registro) | Funciona con el hexápodo | Se mantiene. En Proteo, el ESP32-S3 hace de **cerebelo de seguridad** (apartado 9) |
| Renderizado (react-three-fiber, sombras, cámara orbital que sigue al robot) | Todo sale de las poses de Rapier | **Se reutiliza el patrón** |
| Núcleo `src/robotics/core` (contratos, percepción, decisión, estabilidad) | Probado y sin dependencias del robot | Se amplía para Proteo en las fases 10–14 |
| IA del hexápodo (regresión logística entrenada) | Sirve para el hexápodo | No se traslada. Proteo entrenará la suya (Fase 14) |
| Terreno: suelos con μ, generador con semilla, modelo de suelo blando | Generador reproducible; el suelo blando tiene un fallo abierto con los pies adaptativos del hexápodo | Se reutilizará en la Fase 3 y en la Fase 12 |

### 1.2 Decisión sobre el actuador simulado

El motor de las juntas de Rapier es un resorte implícito (rigidez y amortiguamiento) **sin límite de fuerza** en la API JS. Por eso cada actuador de Proteo calcula su propio par, como el driver de un motor real en «modo impedancia»:

τ = kp·(q* − q) + kd·(q̇* − q̇) + τff

Después ese par se recorta a la curva par–velocidad del motor y se aplica como un par igual y opuesto sobre los dos cuerpos de la junta. Así:
- el par es exactamente el que puede dar el motor;
- el par aplicado se puede leer y llevar a la corriente y la energía.

**Problema:** un lazo PD explícito sobre eslabones ligeros es inestable con pasos de 1/240 s.

**Solución, que además es física real:** la **inercia reflejada del rotor** (armadura), I_rotor·N², donde N es la relación de la reductora. Se suma a la inercia del eslabón en el eje de la junta. Un motor real con reductora la tiene, y es la razón por la que su lazo PD es estable.

**Paso de física:** 1/480 s. Se elige con las pruebas de estabilidad de la Fase 2.

### 1.3 Lecciones del hexápodo que se aplican aquí

- Rapier informa de contactos «previstos» antes de tocar. Para los sensores de contacto solo se cuentan los contactos del solver (`numSolverContacts`).
- Un sensor de contacto binario no basta en suelo blando: los pies adaptativos derivaban. En Proteo, los sensores de contacto miden **fuerza**, con un umbral de 5 N.
- Cada escenario de prueba debe arrancar a la altura correcta del suelo.
- La percepción nunca lee etiquetas del motor. La verdad del simulador se muestra aparte, rotulada como tal.

---

## 2. Diseño mecánico

Marco del cuerpo: x hacia delante, y hacia arriba, z hacia la derecha (el mismo que el núcleo). La «pose cero» es el robot de pie y recto, con los brazos colgando. Todas las juntas valen 0 en esa pose.

```
            ┌──────┐  cabeza (cámaras RGB-D y panorámica)
            └──┬───┘  cuello: guiñada + cabeceo
   ●═══╗ ┌─────┴─────┐ ╔═══●   hombro: cabeceo CONTINUO (anillo rozante) + alabeo
       ║ │   TORSO   │ ║       brazo: rotación humeral + codo
       ║ │ LiDAR 360°│ ║
       ║ │ batería ▼ │ ║
      (◎)└──┬─────┬──┘(◎)      rueda en la mano
            ║     ║            cadera: guiñada + alabeo + cabeceo
            ║     ║            rodilla
           (◎)   (◎)           rueda + ZAPATA coaxial (tobillo)
           ▔▔▔   ▔▔▔
```

### 2.1 Torso

Caja de 0,16 × 0,26 × 0,24 m (fondo × alto × ancho) y 6,6 kg en total:
- 5,4 kg de estructura, electrónica y motores de cadera y hombro;
- 1,2 kg de batería 6S de 8 Ah (178 Wh), puesta en la parte baja.

Con la batería abajo, el centro de masa del torso queda ≈ 3 cm por debajo de su centro geométrico.

### 2.2 Piernas: 5 grados de libertad más la rueda

Evalué 3 y 4 grados de libertad:
- **Con 3** (cadera, rodilla y rueda, como los robots de equilibrio sobre ruedas): no puede dar pasos laterales, ni girar andando, ni nivelar el pie.
- **Con 4** (sin guiñada de cadera): solo podría girar sobre ruedas, no andando.

Por eso elegí **5**. El quinto es la **zapata**, una pieza poco habitual:

| Junta | Eje | Recorrido | Motor |
|---|---|---|---|
| Guiñada de cadera | y | ±45° | M (18 N·m) |
| Alabeo de cadera | x | 40° hacia fuera, 20° hacia dentro | M |
| Cabeceo de cadera | z | −120° … +150° (posturas casi invertidas) | G (33 N·m) |
| Rodilla | z | −150° … +2° | G |
| **Zapata (tobillo)** | z, coaxial con la rueda | ±180° | M |
| Rueda | z | continua | R (4 N·m) |

Cómo funciona la zapata:
- Es una suela de 16 × 8 cm que gira alrededor del eje de la rueda.
- **Abajo (0°):** la suela queda 2,4 cm por debajo de la rueda. El pie es plano, con un apoyo de 16 cm, y la zapata hace de tobillo: equilibrio estático y caminar.
- **Girada 180° (guardada arriba):** apoya la rueda.
- **A ±90°:** es un patín delante o detrás de la rueda. Sirve de freno y de apoyo en rampas.

Un solo motor da tobillo y cambio de modo sin piezas extra. Es la solución que más simplifica la transformación.

Eslabones de la pierna:

| Eslabón | Longitud | Masa |
|---|---|---|
| Soporte de guiñada | — | 0,35 kg |
| Soporte de alabeo | — | 0,45 kg |
| Muslo | 0,20 m | 0,80 kg |
| Espinilla | 0,20 m | 0,40 kg |
| Zapata | — | 0,18 kg |
| Rueda | Ø 11 cm | 0,35 kg |

Por pierna: 2,53 kg.

### 2.3 Brazos: 4 grados de libertad más la rueda

| Junta | Eje | Recorrido | Motor |
|---|---|---|---|
| Cabeceo de hombro | z | **continuo** (anillo rozante) | M |
| Alabeo de hombro | x | 100° hacia fuera, 15° hacia dentro | M |
| Rotación humeral | eje del brazo (y) | ±100° | P (12 N·m) |
| Codo | z | 0° … 150° | P |
| Rueda | z | continua | R |

Por qué es así:
- **Hombro continuo:** el brazo puede dar vueltas completas, para empujar el cuerpo en una autorrecuperación desde cualquier lado. Por eso lleva anillo rozante: es la única junta del brazo que lo necesita.
- **Cuatro ruedas:** con el torso echado hacia delante, el cabeceo de hombro y el codo (los dos en z) dejan el eje de la rueda transversal, como debe estar.

Eslabones del brazo:

| Eslabón | Longitud | Masa |
|---|---|---|
| Soporte de hombro | — | 0,20 kg |
| Brazo (en dos tramos) | 0,09 + 0,10 m | 0,30 + 0,30 kg |
| Antebrazo | 0,18 m | 0,35 kg |
| Rueda | — | 0,35 kg |

Por brazo: 1,50 kg.

### 2.4 Cabeza

- Guiñada de cuello: ±170°. Cabeceo: −60° … +45°.
- Motores servo de bus serie de 2 N·m.
- Cabeza de 0,70 kg con las cámaras.
- Sirve para la atención activa (Fase 10).

### 2.5 Ruedas

Las cuatro son iguales:
- Ø 110 mm × 30 mm, motor en el buje, encoder de 14 bits.
- Freno = par del motor en cortocircuito más el lazo de velocidad a cero.
- Neumático de goma, μ ≈ 0,8 sobre hormigón.

Con 4 N·m, la fuerza máxima en el suelo es 73 N por rueda. Con dos ruedas son 145 N ≈ 0,95 g: basta para el péndulo invertido. Velocidad máxima: 50 rad/s × 0,055 m = 2,75 m/s.

### 2.6 Recuento

| | Juntas | Ruedas |
|---|---|---|
| Piernas | 2 × 5 = 10 | 2 |
| Brazos | 2 × 4 = 8 | 2 |
| Cuello | 2 | — |
| **Total** | **20** | **4** |

En total, **24 actuadores**, 27 cuerpos rígidos y ≈ 15,5 kg.

---

## 3. Distribución de motores (modelo de actuador)

Son actuadores BLDC con reductora planetaria de baja relación, de la clase «cuasi transmisión directa» que usan los robots con patas actuales. Los valores son de esa clase de motores, no de un modelo comercial concreto.

| Clase | Dónde | Par pico | Par continuo | Vel. en vacío | Armadura (salida) |
|---|---|---|---|---|---|
| G (grande) | cabeceo de cadera, rodilla | 33 N·m | 12 N·m | 21 rad/s | 0,025 kg·m² |
| M (mediano) | guiñada y alabeo de cadera, zapata, hombros | 18 N·m | 7 N·m | 25 rad/s | 0,012 kg·m² |
| P (pequeño) | rotación humeral, codo | 12 N·m | 4,5 N·m | 30 rad/s | 0,008 kg·m² |
| S (servo) | cuello | 2 N·m | 1 N·m | 6 rad/s | 0,002 kg·m² |
| R (rueda) | ruedas | 4 N·m | 1,5 N·m | 50 rad/s | 0,002 kg·m² |

Modelo de cada actuador:
- **Curva par–velocidad de un motor de corriente continua:** cuando el motor tracciona, el par disponible cae linealmente con la velocidad, hasta 0 en vacío. Al frenar (regenerando) dispone del par pico.
- **Encoder de salida de 14 bits.**
- **Corriente** a partir del par (kt·N). La temperatura y la energía se modelan en la Fase 3.

**Viabilidad del salto (estimación):**
- Agachado con la rodilla a 90°, la rodilla empuja con F ≈ τ / (L·sen 45°) = 33 / 0,141 ≈ 233 N por pierna.
- Con dos piernas son 467 N contra un peso de 152 N: una aceleración neta de ≈ 20 m/s² a lo largo de unos 10 cm.
- Eso da ≈ 2 m/s al despegar y ≈ 0,2 m de subida teórica. Con la caída de par a velocidad alta, se esperan **10–15 cm**.
- Se validará con la física en la Fase 8. No se permitirán saltos por encima de lo que dé la simulación.

## 4. Modelo de ruedas y contacto

- **Fase 2:** rueda = cilindro rígido con μ de goma.
- **Fase 3:**
  - deslizamiento longitudinal, comparando la velocidad del encoder con la velocidad del buje respecto al suelo (estimada a bordo);
  - control de tracción;
  - freno;
  - consumo.
- Los contactos de rueda y de zapata se miden con la **fuerza normal** de los contactos del solver.

---

## 5. Percepción 360°

Es el diseño de la Fase 10. Las coberturas son geométricas: los rayos chocan con todo, también con los brazos y las piernas del propio robot (oclusiones).

| Zona | Sensores | Alcance | Campo |
|---|---|---|---|
| Cabeza | RGB-D frontal; cámara panorámica (4 × 100°) | 0,2–6 m | 87° × 58°; 360° |
| Torso arriba | LiDAR 360° de 16 canales | 0,1–30 m | 360° × 30° |
| Delante | ToF de 8×8 zonas, a la altura del pecho | 0,02–4 m | 45° |
| Detrás | RGB-D y ToF | 0,2–6 m | 87°; 45° |
| Laterales | cámaras gran angular y ToF | 0,02–4 m | 120° |
| Debajo | 4 ToF mirando al suelo (huecos y altura), cámara de corto alcance | 0,02–1,2 m | 25° |
| Extremidades | encoders, par estimado, fuerza en zapatas y ruedas, IMU secundaria en cada zapata | — | — |
| Torso | IMU principal (6 ejes, 1 kHz) | — | — |

Cada celda del mapa de cobertura tendrá estado (visible, parcial, oculta, desconocida, desactualizada) y marca de tiempo. **Lo no observado no es espacio libre.**

---

## 6. Arquitectura de equilibrio (Fases 4–5)

Controlador jerárquico. Lo de más arriba tiene prioridad cuando hay riesgo de caída.

1. **Estimador de estado:**
   - centro de masa a partir del modelo, los encoders y la IMU (no de la verdad del motor);
   - velocidad del centro de masa;
   - contactos por fuerza;
   - polígono de apoyo.
2. **Equilibrio:**
   - De pie, ZMP/capture point con estrategia de tobillo (zapata) y de cadera. Los brazos compensan el momento angular.
   - Sobre dos ruedas, péndulo invertido con carro, linealizado; LQR para cabeceo y avance, PID para la guiñada. Se compararán LQR y PID en las pruebas.
3. **Control de cuerpo entero** (simplificado al principio):
   - fuerzas de contacto deseadas → pares articulares con Jᵀ·F más compensación de gravedad;
   - prioridad: equilibrio > postura > tarea.
4. **Riesgo de vuelco:**
   - margen del capture point respecto al polígono de apoyo;
   - inclinación;
   - saturación de par.
   - Al superar el umbral se pasa a una postura segura (agacharse, o cuatro apoyos).

MPC y dinámica centroidal se evaluarán en la Fase 8 (saltos), donde hacen más falta.

## 7. Arquitectura de locomoción

Una máquina de modos con transiciones validadas por la física:

```
           BÍPEDO (A) ⇄ BÍPEDO SOBRE RUEDAS (B)
              ⇅  ↘          ⇅
   CUADRÚPEDO ARTICULADO (D) ⇄ CUATRO RUEDAS (C)
              ↓
     SALTO (E) · ESCALADA (F) · AUTORRECUPERACIÓN (G) desde cualquier modo
```

Cada transición es una secuencia de posturas intermedias con su propio criterio de estabilidad. No hay saltos de estado.

## 8. Arquitectura de percepción y World Model (Fases 10–13)

```
sensores ─► marcos de sensor (con pose del montaje según los encoders)
          ─► nube de puntos global (con la pose estimada del robot)
          ─► mapa de ocupación 3D + elevación + cobertura con tiempo y confianza
          ─► seguimiento de objetos (estáticos / móviles / desplazados)
          ─► clasificación de terreno → mapa de costes por modo de locomoción
          ─► SLAM (odometría de ruedas + IMU + LiDAR) → planificador → exploración por fronteras
```

## 9. Diagrama de software

```
src/proteo/                (específico de Proteo)
  model.ts       modelo mecánico: eslabones, juntas, masas, límites, actuadores; cinemática; centro de masa
  actuators.ts   motor BLDC: impedancia, curva par–velocidad, encoder, corriente
  sim.ts         mundo de Rapier: construye el robot desde model.ts, aplica pares, contactos, estado
  *.test.ts      pruebas de cada fase
src/robotics/core/         (independiente del robot, ya existe)
  contracts.ts · perception/ · decision/ · locomotion/stability.ts
src/robotics/platforms/proteo/   (adaptador al núcleo: sensores, capacidades, modos; Fase 10)
src/ui/ProteoView.tsx      vista 3D y paneles (solo lee el estado; manda órdenes por la interfaz del controlador)
```

Electrónica propuesta (se modelará en las fases 10–14):
- **Computadora principal:** clase Jetson. Hace el control de cuerpo entero a 500 Hz y la percepción. Habla con los drivers por **4 buses CAN-FD**, uno por extremidad con 6 motores, a 5 Mbit/s.
- **ESP32-S3, el cerebelo de seguridad:**
  - IMU a 1 kHz;
  - ToF del suelo;
  - medida de batería;
  - perro guardián y parada de emergencia;
  - postura segura si la computadora deja de responder;
  - radio (ESP-NOW, BLE y LoRa por módulo).

  Un solo bus CAN 2.0 del ESP32 a 1 Mbit/s no daría para 24 motores a 500 Hz (≈ 24 000 tramas/s frente a ≈ 7 700), así que el ESP32 no hace el control de las juntas. Su firmware se podrá cosimular igual que con el hexápodo.

Reglas de separación:
- La interfaz no toca el estado físico: manda órdenes al controlador.
- La IA solo recibe `SensorFrame`.
- `sim.ts` expone la verdad aparte (`truth`), solo para pruebas y para el panel «Verdad del simulador».

## 10. Plan de desarrollo

| Fase | Contenido | Criterio para pasar |
|---|---|---|
| 1 | Auditoría y diseño (este documento) | — |
| 2 | Modelo 3D, articulaciones, actuadores básicos | Masa y centro de masa del modelo = Rapier. Sigue posturas en banco dentro de límites de par y recorrido. Hombro continuo. Postura de cuatro apoyos estable en el suelo. Determinista |
| 3 | Motores, ruedas y física | Curva par–velocidad, deslizamiento, freno, energía; rodar con cuatro ruedas en llano |
| 4 | Equilibrio bípedo | De pie con zapatas; aguanta empujones medidos |
| 5 | Dos ruedas | Péndulo invertido: avanza, gira, frena y aguanta empujones |
| 6 | Cuatro ruedas | Transformación B ⇄ C con la física; suspensión activa en terreno irregular |
| 7 | Locomoción articulada | Cuadrúpedo y bípedo andando; escalones |
| 8 | Saltos | Solo los que la física permite; aterrizaje absorbido |
| 9 | Autorrecuperación | Desde delante, detrás, de lado e invertido, con fuerzas reales |
| 10 | Sensores 360° | Cobertura medida y oclusiones propias |
| 11 | World Model | Memoria con tiempo y confianza; mapas consistentes al transformarse |
| 12 | Terrenos | Clasificación sin etiquetas del motor; mapa de costes por modo |
| 13 | SLAM y navegación | Galerías, fronteras, replanificación |
| 14 | IA | Selección de modo con riesgo, energía y tiempo |
| 15 | Mina | Integración con gases (experimental) |

## 11. Limitaciones conocidas desde el diseño

- **Sin autocolisiones** entre extremidades en la Fase 2: los cuerpos del robot solo chocan con el terreno. Se añadirán en la Fase 9, donde importan.
- **Armadura aproximada:** la inercia del rotor se suma a la del eslabón hijo en el eje de la junta. En un motor real es relativa al eslabón padre. En MuJoCo se hace igual.
- **Juntas de Rapier con impulsos:** cadenas largas con un torso pesado pueden ceder unos milímetros. Se mide en las pruebas de la Fase 2.
- **Masas e inercias** de diseño (cajas y cilindros con masa uniforme), no de un CAD.
