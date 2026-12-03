# Proteo — Fase 11: modelo del mundo

En la Fase 10, Proteo solo sabía lo que veía en la última captura. Ahora acumula lo que ve en un mapa y sabe dónde está dentro de él. Recuerda lo que ya no ve, como el suelo que queda bajo sus piernas o una caja que dejó atrás, y el freno usa ese mapa.

---

## 1. Odometría (`src/proteo/worldmap.ts`)

Para saber dónde está, el robot combina dos medidas:

- **Cuánto avanza:** la velocidad que estiman las ruedas (Fase 3).
- **Hacia dónde:** el rumbo de la IMU. En cuatro ruedas es el de la tapa del torso; de pie, el del pecho.

Guarda el último segundo de poses, con la orientación de cada momento. Así coloca cada nube donde se capturó y no donde está el robot cuando llega, 50 ms después.

La odometría deriva por dos causas:
- el rumbo, por el sesgo vertical del giróscopo (no hay brújula);
- el avance, cuando las ruedas patinan.

La Fase 13 (SLAM) la corregirá con lo que ven las cámaras.

## 2. El mapa

- **Rejilla de celdas de 5 cm,** en el marco de la odometría.
- **Tres tipos de celda.** Con la nube nivelada y sin el propio cuerpo, cada celda vista puede quedar como:
  - **suelo libre**;
  - **obstáculo**, si hay algo más de 3 cm por encima del suelo de las ruedas;
  - **hueco**, si el suelo baja más de 4 cm.
- **Manda lo último que se vio.** Así se actualiza lo que cambia a la vista.
- **Una excepción:** un obstáculo solo se borra si después se ve suelo limpio en esa celda, con 3 puntos o más y ninguno alto. Una nube con pocos puntos no borra una pared.

El freno de la Fase 10 ahora lee el pasillo en el mapa, desde la pose de cada momento. Como la distancia va de celda en celda, añade media celda (2,5 cm) al margen. Se puede apagar la memoria y volver a frenar solo con la última nube.

## 3. Resultados (`src/proteo/fase11.test.ts`, 6 pruebas)

| Prueba | Resultado |
|---|---|
| Odometría: 1,2 m recto, giro en el sitio, 0,9 m más (2,1 m en total) | Error final de 4,3 cm (2,0 % del recorrido) y 0,3° de rumbo. Con la primera corrección del giro llegó a 7,0 cm; tras el arreglo de la Fase 13 en cómo se quita el rumbo de la orientación, 4,3 cm |
| Mapa: ir hasta una pared y volver marcha atrás hasta una caja | 139 de 139 celdas de obstáculo dentro de 5 cm de la pared o de la caja. La cara de la pared (±40 cm) y la de la caja, cubiertas al 100 % |
| Memoria: tras avanzar 0,6 m, mira detrás | Con memoria, el pasillo de detrás está libre. Sin memoria, lo corta la franja ciega bajo las piernas, a 45 cm |
| Reglas | `worldmap.ts` y `perception.ts` no leen la verdad del simulador. Es determinista |

**En la web.** En las situaciones con cámaras, el mapa se dibuja en el suelo:

| Color | Celda |
|---|---|
| Verde agua | Suelo visto |
| Ámbar | Obstáculo |
| Rojo | Hueco |

El mapa se dibuja desde donde empezó el robot, así que si la odometría deriva, se nota. La casilla «Memoria (mapa)» compara el freno con y sin memoria.

Las pruebas de la Fase 10 siguen midiendo el freno sin memoria, para que sus números comparen lo mismo.

## 4. Lo que no está

- **Giro en el sitio, corregido pero lento.** Al principio se pedían unos 90° y salían unos 28°. Ahora un lazo con el giróscopo corrige el giro de las ruedas hasta que el robot gira lo pedido: con 0,25 rad/s gira 25° de los 29° pedidos. Pero en el sitio no pasa de 0,35 rad/s: las ruedas de los pies están cerca una de otra y la cadera solo las orienta unos 20°, así que girar más rápido descargaba una rueda. Lo que se pide de más se recorta (pedidos 92°, gira 30° en 2 s). Andando, gira 55° de 57°. Prueba «giro en el sitio» en `fase11.test.ts`.
- **El mapa es plano.** Guarda alturas respecto al suelo de las ruedas en el momento de ver. En una rampa o en un escalón que el robot suba, las alturas de antes y de después no encajan. Hará falta la elevación de la odometría.
- **Nada se olvida por tiempo.** Algo que se mueve fuera de la vista sigue en el mapa donde se vio.
- **La deriva se acumula.** Tras muchos metros, lo visto al principio queda desplazado. Lo corregirá el SLAM (Fase 13).
- **Memoria sin límite:** el mapa crece con todo lo que ve. En la web se dibujan como mucho 40.000 celdas, unos 100 m².
- **Solo en cuatro ruedas.** La odometría y el mapa solo funcionan con el freno, en cuatro ruedas.

Todo el proyecto: 266 pruebas pasan (1 omitida).

La siguiente fase es la 12: reconocer el terreno ([fase12-terreno.md](fase12-terreno.md)).
