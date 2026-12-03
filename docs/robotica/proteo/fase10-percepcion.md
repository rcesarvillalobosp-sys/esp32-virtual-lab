# Proteo — Fase 10: percepción 360°

Proteo ve todo lo que tiene alrededor con diez cámaras de profundidad montadas en el torso. Con lo que ven, frena antes de un borde o de un obstáculo, en los dos sentidos de marcha. Así se resuelve lo que en la Fase 8 no funcionó: frenar antes de un borde solo con las células de carga.

---

## 1. Por qué diez cámaras, y dónde

Sin cabeza, el torso cambia de orientación según el modo:

| Modo | Hacia dónde mira la tapa del torso |
|---|---|
| De pie y sobre dos ruedas | Hacia arriba |
| Sobre cuatro ruedas | Hacia delante |

Un sensor que solo mirara «al frente» quedaría apuntando al suelo o al cielo según el modo. Por eso:

- **Una cámara en cada cara del torso.** Como las caras de un cubo, entre las seis cubren la esfera entera, en cualquier postura.
- **Cuatro más en las esquinas traseras del pecho**, en diagonal. Con solo seis, los brazos tapaban parte del horizonte a las cámaras de los lados: veía el 72 % en cuatro ruedas y el 79 % de pie. Las dos esquinas altas van en el borde del parachoques. En el primer intento quedaban dentro de él y no medían nada.

**Ficha de cada cámara.** Es una RGB-D de tiempo de vuelo de gran angular. Los valores son de la clase, no de un modelo comercial.

| | |
|---|---|
| Campo de visión | 100° × 100° |
| Frecuencia | 10 Hz |
| Latencia | 50 ms |
| Alcance | de 0,1 a 5 m |
| Ruido | σ = 3 mm + 0,5 % de la distancia |
| Pérdidas | por encima de 80° de incidencia no hay medida; además se pierde un 2 % de píxeles al azar |
| Resolución simulada | 24 × 24 rayos por cámara (una real da unos 320 × 240) |

## 2. Cómo se simula

Cada rayo se lanza con Rapier desde donde está montada la cámara (`sim.ts`, opción `cameras`), con la pose real del torso. Por eso hay oclusión de verdad:
- el terreno tapa lo que hay detrás;
- el propio robot se tapa a sí mismo: brazos, piernas, parachoques, aleta.

El robot recibe la nube de puntos en el marco del torso, igual que la daría el driver de una cámara real. Qué tocó cada rayo es verdad del simulador. Va aparte (`depthTruth`) y solo lo usan las pruebas.

## 3. Qué hace a bordo (`src/proteo/perception.ts`)

1. **Quita su propio cuerpo.** Con los encoders y el modelo calcula dónde está cada eslabón. Los puntos que caen dentro de un eslabón, con 2 cm de margen, son del propio cuerpo.
2. **Nivela la nube con la IMU** y quita el rumbo: el eje x apunta hacia donde va el robot.
3. **Vigila el pasillo.** Mira el pasillo por el que va a pasar, delante o detrás según el sentido de marcha. Lo divide en franjas de 5 cm a lo largo, del ancho del robot más 4 cm por cada lado. Una franja corta el paso si cumple una de estas condiciones:
   - tiene un **obstáculo**: algo más de 3 cm más alto que el suelo de las ruedas (lo que no suben);
   - tiene un **hueco**: el suelo baja más de 4 cm;
   - está a menos de 50 cm y **no ve el suelo** en dos franjas seguidas. Una franja vacía suelta suele ser un hueco del muestreo.
4. **Limita la velocidad** para poder parar antes del primer corte, con 6 cm de margen. Cuenta con una deceleración de 1,2 m/s², la latencia y lo recorrido desde la captura.
5. **Si la nube tiene más de 0,4 s, se para:** una cámara colgada no deja avanzar a ciegas.

La huella del robot incluye todo el cuerpo. En cuatro ruedas, la tapa del torso va por delante de las ruedas.

## 4. Resultados (`src/proteo/fase10.test.ts`, 10 pruebas)

**Lo que ve**

| Prueba | Resultado |
|---|---|
| Horizonte en una sala de 3 × 3 m (franja de ±0,3 m a la altura del torso) | 100 % en cuatro ruedas, dos ruedas y de pie |
| Puntos sobre el propio cuerpo | 2–4 % |
| Filtro del propio cuerpo | Marca el 100 % de los puntos del cuerpo. Marca por error hasta un 1 % del entorno: el suelo justo bajo ruedas y zapatas, dentro del margen de 2 cm |
| Caja detrás de una pared | 0 puntos (sin la pared, 6) |
| Pared plana a 1 m | Error medio 0,2 mm; σ 6,7 mm |

**Frenado**

| Prueba | Con freno por cámaras | Sin él |
|---|---|---|
| Hacia el borde de una plataforma de 60 cm a 0,3 m/s | Para con la punta del cuerpo a 3,1 cm del borde (la rueda, a 10,4 cm) | Cae y queda volcado; entonces empieza a levantarse (Fase 9) |
| Hacia una pared a 0,3 m/s | Para a 9,7 cm, sin tocarla | Choca |
| Marcha atrás hacia una caja | Para a 8,0 cm | — |

En la web también para en el borde y ante la pared a 1,2 m/s, la velocidad del teclado.

*Cifras actualizadas en la Fase 12. El color de las cámaras ahora tiene ruido, así que cambia la secuencia aleatoria y cambian un poco las cifras: la caja sin la pared daba 11 puntos, el borde 3,2 cm y la caja marcha atrás 8,3 cm.*

Coste: unos 5.800 rayos por captura, 58.000 por segundo. Medido con las primeras seis cámaras: en Node, 4 s simulados tardaban 1,3 s.

## 5. Lo que no funcionó o no está

- **Seis cámaras no bastaban:** los brazos tapan. Se añadieron las cuatro de las esquinas.
- **Detrás, en cuatro ruedas, hay una franja de suelo que no ve,** a unos 35–45 cm, por debajo de las piernas. El freno la acepta porque es una sola franja. Un hueco de más de 5 cm justo ahí se vería al acercarse, porque ocuparía varias franjas.
- **El borde se detecta por «no veo suelo»,** no por ver el suelo de abajo. A 0,6 m de caída, el suelo de abajo queda tapado por el propio borde. Es la regla prudente: lo que no se ve no se pisa.
- **Solo frena en cuatro ruedas.** Sobre dos ruedas y andando a cuatro patas, las cámaras ven, pero aún no frenan.
- **No esquiva:** para. Rodear obstáculos necesita el modelo del mundo y la navegación (fases 11 y 13).
- **Superficies:** no se modelan los reflejos (hielo, agua) ni las superficies negras que absorben la luz infrarroja. Para la cámara, todos los materiales reflejan igual.
- **Resolución:** la simulación lanza muchos menos rayos que una cámara real. Lejos, el suelo queda con huecos.

## 6. Pruebas

- Cobertura del horizonte en las tres posturas.
- Filtro del propio cuerpo contra la verdad.
- Oclusión: lo que está detrás de una pared no da puntos.
- Ruido sobre una pared plana.
- Freno ante el borde, ante la pared y marcha atrás, con y sin él.
- Sin nube reciente, no se mueve.
- Reglas: `perception.ts` y `transform.ts` no leen la verdad del simulador. Determinismo.

Todo el proyecto: 261 pruebas pasan (1 omitida).

La siguiente fase es la 11: el modelo del mundo, un mapa local que se va acumulando con la nube y la odometría ([fase11-modelo-del-mundo.md](fase11-modelo-del-mundo.md)).
