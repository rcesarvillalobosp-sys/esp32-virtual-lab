# Proteo — Fase 8: saltos y aterrizajes

Desde cuatro ruedas, Proteo salta en el sitio. Si cae de un borde, aterriza sin que nadie se lo pida. Antes de saltar, el robot cambió: **ya no tiene cabeza**.

---

## 1. Rediseño: sin cabeza

Proteo no necesita parecer un humanoide. Necesita ser funcional, equilibrado y resistir golpes. La cabeza no ayudaba a nada de eso:
- en una caída es lo primero que golpea;
- su peso, arriba del todo, sube el centro de masa;
- el cuello añadía dos juntas que no aportaban nada a la locomoción.

**Qué cambió**

- **Fuera la cabeza y el cuello** (2 juntas). Ahora tiene 22 juntas: 18 articulaciones y 4 ruedas. Masa total: 14,91 kg (15,01 kg desde la Fase 9).
- **Cámaras empotradas** en el frente del torso, detrás de una ventana. En la Fase 10 serán un anillo de 360°.
- **Parachoques de espuma EVA** (0,1 kg) en la tapa superior del torso. En cuatro ruedas, esa tapa apunta hacia delante.
- **El LiDAR** va directamente sobre el torso.

Las fases 1 a 7 se volvieron a probar con el modelo nuevo. Cambiar la masa y su reparto movió algunos resultados, y varios controladores se reajustaron:

| Fase | Qué pasó sin cabeza | Ajuste | Resultado |
|---|---|---|---|
| 3 | Gira sobre sí mismo menos: 41° en 3 s (antes 88°). Sin control de tracción, 54°. Con menos peso arriba, las ruedas de los brazos cargan menos | Prueba a > 35°. El control de tracción corta al 60 % (antes 70 %) | Deslizamiento del 70 % recortado de nuevo |
| 4 | Con el control, el empujón lateral aguantaba menos que sin él: agacharse de lado empeoraba | El robot se agacha solo por riesgo delante o detrás. Inclinación máxima contra una fuerza: 5 cm (antes 6) | Empujón lateral: 5,5 N·s con control y sin él. Fuerza sostenida: 15 N delante y detrás (5 N sin control) |
| 5 | Masa total distinta | — | Mismo equilibrio sobre dos ruedas |
| 6 | Al apoyarse, una pareja de ruedas quedaba descargada 0,5 s | Inclinación al apoyarse: 0,18 (antes 0,1; 0,2 desde la Fase 9) | 0,20 s descargada como máximo; cabeceo −86,4° … −77,7° |
| 7 | En el escalón, durante 0,1 s había menos de 3 ruedas apoyadas | Margen del centro de masa en el gateo: 4 cm (antes 3,5) | Siempre 3 o más ruedas; margen real en llano 2,1 cm |

No todo mejoró. El giro sobre sí mismo empeoró, y se dice.

---

## 2. El salto

El salto es una **tabla de fases**. Cada fase define cinco cosas en función del tiempo que lleva:
- a qué altura va el cuerpo;
- con qué rigidez y amortiguación;
- cuánto par de anticipación aplica;
- si las ruedas van fijas;
- cuándo pasa a la siguiente.

La postura de cada altura sale de una tabla precalculada: cinemática inversa cada 5 mm, desde 10 cm agachado hasta 3 cm estirado, con los pies en su sitio de cuatro ruedas. Pedir una altura es interpolar en esa tabla. Las velocidades de las juntas también salen de la tabla.

| Fase | Altura del cuerpo | Cuándo termina |
|---|---|---|
| Quieto | la de cuatro ruedas | al pedir un salto |
| Agacharse | baja 8 cm en 1 s, suave | 0,3 s después |
| Impulso | sube con 14 m/s² constantes hasta estirarse del todo; par de anticipación × (1 + a/g) | cuando las cuatro ruedas cargan < 5 N (despegue) |
| Vuelo | la de cuatro ruedas, sin anticipación, ruedas libres | cuando una rueda carga > 30 N (toque) |
| Aterrizar | baja 3 cm y vuelve; rigidez del 30 % al 100 % y amortiguación del 200 % al 100 % en 0,6 s | 1,5 s después |

El despegue y el aterrizaje los deciden las células de carga de las ruedas, no un reloj.

**Por qué las cuatro extremidades siguen la misma altura.** El primer intento mandaba a cada junta directamente a la postura estirada, con el triple de par de anticipación. El robot giró de morros: las piernas (33 N·m) empujan mucho más que los brazos (12 N·m). Con la misma trayectoria de altura para las cuatro esquinas, el cuerpo sube sin girar.

**Caída libre.** El robot entra en «aterrizar» aunque no lo hayan pedido si se cumplen dos cosas durante 40 ms:
- las cuatro ruedas cargan menos de 5 N;
- el acelerómetro marca menos de 0,3 g.

Con solo las cargas, confundía el soporte de arranque con una caída: colgado, las ruedas tampoco cargan. El acelerómetro las distingue: colgado mide 1 g, cayendo mide casi 0.

---

## 3. Resultados

Todo se mide con la física. Los controladores solo leen sensores.

**Salto en el sitio**

| Medida | Resultado |
|---|---|
| Vuelo (células de carga) | 0,237 s |
| Subida del centro de masa | 8,3 cm |
| Cabeceo del cuerpo | −78,9° … −72,6° (en reposo, −75°) |
| Par máximo | 100 % del pico, recortado por la curva del motor |
| Contactos del cuerpo | ninguno: solo las ruedas tocan el suelo |
| Al final | sobre cuatro ruedas, las cuatro cargadas, a menos de 5 cm del punto de partida |

**Cuánto salta según el impulso**

| Aceleración | Agachado | Subida | Vuelo |
|---|---|---|---|
| 4 m/s² | 6 cm | 3,7 cm | 0,13 s |
| 14 m/s² (elegido) | 8 cm | 8,3 cm | 0,24 s |
| 18 m/s² | 9 cm | 10,5 cm | 0,28 s; cabeceo hasta −81,7° |
| 25 m/s² | — | 11,9 cm | el motor ya no da más; cabeceo hasta −84,7° |

**Caídas**

| Caída | Con aterrizaje: cabeceo | Sin aterrizaje: cabeceo | Rebote sin aterrizaje |
|---|---|---|---|
| 20 cm | −75,5° … −74,6° | −76° … −74,7° | — |
| 60 cm | −78° … −74,1° | −82,5° … −71,6° | 0,04 s |

Desde 60 cm, el pico de fuerza en el suelo es de 3107 N con aterrizaje y de 3202 N sin él.

---

## 4. Lo que no ocultamos

- **La mecánica aguanta sola.** Cayendo desde 60 cm sin el controlador, Proteo tampoco toca el suelo con el cuerpo. El aterrizaje solo mejora el cabeceo (3,9° de recorrido frente a 10,9°) y quita el rebote. Ayuda, pero poco.
- **Solo salta en vertical.** No hay salto hacia delante ni de lado.
- **No ve los bordes.** Probamos frenar al notar que las ruedas delanteras se descargaban, y no funcionó: cuando pasa eso, el robot ya está cayendo. El centro de masa queda detrás de los brazos y solo lo sostienen las piernas. Detectar un borde a tiempo pide un sensor que mire hacia delante (Fase 10), y por eso el código se quitó. Lo que sí funciona es aterrizar cuando ya cae.
- **El par llega al pico.** Durante el impulso, los motores van al 100 %. El simulador recorta el par con la curva par–velocidad, así que no hay fuerzas ilimitadas, pero el salto no tiene reserva.

---

## 5. Pruebas (`src/proteo/fase8.test.ts`)

- La tabla de posturas va de 10 cm agachado a 3 cm estirado, y a la altura 0 coincide con la de cuatro ruedas.
- Salto en el sitio:
  - vuela más de 0,2 s;
  - el centro de masa sube más de 6 cm;
  - cabeceo entre −82° y −70°;
  - sin contacto del cuerpo, par ≤ pico;
  - vuelve a cuatro ruedas con las cuatro cargadas.
- Rechaza el salto mientras calibra la IMU y mientras está en marcha.
- Caída desde 60 cm:
  - detecta la caída;
  - aterriza sin rebote;
  - el cabeceo recorre menos que sin control;
  - sin contacto del cuerpo, con control y sin él.
- Arrancar colgado del soporte no se confunde con caer.
- `jump.ts` y `transform.ts` no leen la verdad del simulador. La simulación es determinista.

**En la web.** El botón «Saltar» está en cuatro ruedas. En la situación «Soltado a 40 cm del suelo», Proteo cae al terminar de calibrar y aterriza solo.

La siguiente fase es la 9: levantarse solo después de una caída ([fase9-levantarse.md](fase9-levantarse.md)).
