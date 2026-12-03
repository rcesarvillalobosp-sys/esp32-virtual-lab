# Proteo v2: equilibrio en curva

Lo que se pidió: «si voy hacia adelante y derecha el robot se cae; un perro equilibra las patas y el peso para mantener siempre el equilibrio, en llano y en pendiente». Como referencia se mandó un vídeo de un robot todo terreno que trepa como una cabra. Del vídeo solo se pudo leer el título, no verlo.

Código:
- `src/proteo/wheels.ts`: `steerWheels`, `TOE_K`, `TOE_DEAD`, `TOE_V` y `STEER_TAU`.
- `src/proteo/nav.ts`: salir del círculo de giro hacia delante.

Pruebas: `src/proteo/v2-equilibrio-curvas.test.ts`.

---

## 1. Antes

Rodando sobre cuatro ruedas y girando mientras avanza. Para cada caso se midió:
- **Reparto mínimo:** la parte del peso que lleva el lado más descargado (0,5 = repartido igual).
- **Rueda sin carga:** el tiempo con alguna rueda a menos de 5 N.

| Caso | Reparto mínimo | Rueda sin carga |
|---|---|---|
| 1,2 m/s, giro −0,8 rad/s (adelante y a la derecha) | 0,01 | 27 % |
| 1,2 m/s, giro +0,8 rad/s | 0,01 | 28 % |
| 0,3 m/s, giro −0,8 rad/s | 0,11 | 29 % |
| 1,2 m/s, recto | 0,23 | 1 %; el rumbo oscila ±13° |
| Girando en el sitio | 0,38 | 0 % |
| Dando vueltas en una cuesta de 15° a 1,2 m/s | — | vuelca a los 8,5 s |

En llano no llegaba a volcar desde parado, pero iba siempre a punto.

## 2. Por qué

No era la fuerza centrífuga: a 0,3 m/s la aceleración lateral es de 0,24 m/s² y el problema era el mismo. Se encontraron dos causas.

**La dirección daba saltitos.**
- Cada 20 ms la dirección de cada rueda se recalcula con los encoders y la orientación estimada. Las dos se mueven con el propio giro de las juntas, así que se forma un lazo.
- Las cargas saltaban de 0 a 125 N cada décima de segundo, y el rumbo pegaba tirones de 11° en 0,1 s.
- Con la dirección apagada (solo derrape) iba suave, pero apenas giraba.

**Los brazos se cerraban metro a metro.**
- Incluso en recta, el par en el alabeo de los dos hombros crecía a la vez: 0,6, 4, 13 y 16 N·m, para un pico de 18 N·m. Las ruedas de las manos se iban hacia dentro.
- Crecía con la distancia, no con la velocidad: a 0,6, 0,9 y 1,2 m/s llegaba a 10–16 N·m en unos 5 m.
- El brazo cede un poco, la rueda empuja más de lado y el brazo cede más.
- Con el hombro cerca del pico, en una curva un brazo cedía del todo (de 0,3 a 1 rad) y el robot volcaba de morros y de lado. Eso pasaba en la cuesta.

## 3. Qué hace ahora

**Pata bajo el hombro.**
- Con los encoders calcula cuánto se han ido hacia dentro las dos ruedas de las manos porque el hombro cedió.
- Las devuelve con la dirección: 2 rad de convergencia por metro de desvío, aplicados por metro recorrido.
- Solo cuenta lo que se cierran las dos a la vez, más allá de 0,5 cm. En una curva las dos se van hacia el mismo lado, y eso no se corrige.
- Entra entre 0,3 y 0,6 m/s. Más despacio no hace falta y estorbaría a la navegación.
- Es lo que hace un perro: vuelve a poner la pata debajo.

**Dirección filtrada al girar avanzando.** La orden de cada junta de dirección pasa por un filtro de 0,3 s, solo cuando gira y avanza a la vez. En recto, por ejemplo contra un escalón, y girando en el sitio, corrige en el acto como antes.

## 4. Después

| Caso | Reparto mínimo | Rueda sin carga |
|---|---|---|
| 1,2 m/s, giro −0,8 rad/s | 0,29 | 1,4 % |
| 0,3 m/s, giro ∓0,8 rad/s | 0,20–0,21 | 2–3 % |
| 1,2 m/s, recto | 0,46 | 0 %; 0,6° de desvío en 13 m; hombro al 28 % del pico |
| Vueltas en una cuesta de 15° a 1,2 m/s | 0,21 | 15 %, sin volcar |
| Trote girando en la cuesta de 15° | — | sin tocar el suelo |

Todas las pruebas del proyecto pasan, también las de navegación, SLAM y escalones, que miden con trayectos lentos.

## 5. De paso: un bloqueo de la navegación

Al cambiar las trayectorias apareció un bloqueo que ya existía:
- Si el punto siguiente quedaba dentro del círculo de giro mínimo y por detrás, la navegación retrocedía recto.
- Si detrás había algo, el guardián frenaba, y se quedaba quieto para siempre.

Ahora, si detrás no hay sitio y delante sí, sale del círculo hacia delante.

## 6. Lo que se probó y no funcionó

- **Girar alrededor del eje trasero, como un coche.** Las ruedas de atrás casi no se orientarían, y su vía es estrecha (±7,5 cm). Empeoró: hasta el 92 % del tiempo con una rueda sin carga.
- **Calcular la dirección con la postura de referencia en vez de los encoders.** Quitaba los saltitos, pero no veía cómo cedían los brazos.
- **Sujetar el alabeo del hombro con un integral.** Se cargaba hasta el par de pico y llevaba los brazos al otro lado hasta 1 rad. Si el brazo ya cedió, más par no lo arregla.
- **Aprender la convergencia con un integral sobre lo recorrido.** No paraba la deriva: no es un error fijo, crece con lo que cede el brazo.
- **Corregir cada rueda por separado, o en los dos sentidos.** Movía las ruedas en los arcos lentos de la navegación, y el error máximo de la odometría pasaba de 17 a 31 cm.
- **Restar a la odometría lo que la rueda se mueve respecto al cuerpo.** Mejoraba la odometría (12 cm), pero también cambiaba el control de tracción. Con ruedas, en la colina de 20°, el torso tocaba el suelo. Se quitó.
- **Aflojar en la curva.** Bajar el giro y la velocidad al notar con las células de carga una rueda sin peso, o con los drivers el par del hombro. Con las causas arregladas, estorbaba: al recortar el giro, las ruedas se reorientaban de golpe. Despacio y cerrado, una rueda iba sin carga el 13 % del tiempo en vez del 1 %. Se quitó.
- **Inclinar el cuerpo hacia dentro de la curva.** No se llegó a probar: con lo anterior ya no hacía falta en llano.

## 7. Lo que queda

- En la cuesta de 15° a 1,2 m/s no vuelca, pero va justo: una rueda va sin carga el 15 % del tiempo y el alabeo del hombro llega a su par de pico en algún momento. Ahí sí ayudaría inclinar el cuerpo hacia el lado de arriba.
- Por debajo de 0,3 m/s no hay corrección. La deriva sigue existiendo, pero tarda mucho más en recorrer los metros que la cargan.
- Las ruedas de los pies no tienen corrección, porque no mostraron el problema.
