# Proteo v2, paso D: cuestas y laderas

Lo que se pidió fue «¿y si está en una montaña?». En este paso se prueba Proteo en dos terrenos:
- **Colina:** subida de 2 m, meseta de 1 m y bajada igual, de 10° a 30°.
- **Ladera:** cuesta de lado, cruzándola.

Se prueba con ruedas y trotando. Código: `src/proteo/trot.ts`, `src/proteo/transform.ts` (`sense`) y `hill`/`sideSlope` en `src/proteo/terrain.ts`. En la interfaz: **Situación: Colina de 15°** o **Ladera de 10°**.

---

## 1. Antes de este paso

| Terreno | Ruedas | Trote |
|---|---|---|
| Colina de 10° | Cruza | Cruza la subida; vuelca después de la bajada |
| Colina de 20° | Cruza | Se queda al pie, sin poder subir |
| Colina de 25° | Sube; vuelca al bajar | — |
| Colina de 30° | No sube | Vuelca |

El trote intentaba llevar el torso como en llano. En cuesta las patas no llegaban, y el pie que bajaba la pendiente se apoyaba en el aire.

## 2. Qué cambia en el trote

Como hace un perro:

- **Mide la pendiente.** Las dos patas de una diagonal apoyan a la vez. Su diferencia de altura, medida con los encoders y la orientación de la IMU, da la pendiente a lo largo de esa diagonal. Con las dos diagonales sale la pendiente adelante y de lado. No integra nada, así que no deriva.
- **Inclina el torso con la cuesta.** Así las patas trabajan en su recorrido de llano. Los pies siguen centrados en horizontal bajo el centro de masa, que es lo que lo sostiene.
- **Pisa donde estará el suelo.** Cada pie baja hasta 2 cm por debajo del suelo previsto por la pendiente, y para al notar el contacto. Al apoyar, el plan lo pone en el plano de la pendiente.
- **Más despacio cuanto más empinado.** La velocidad máxima se multiplica por 1 − 1,5 × pendiente, con un mínimo del 30 %. A 20° va a unos 0,14 m/s.
- **Mantiene el rumbo que tenía al pedir el cambio.** En una ladera, al recolocar las patas rodando, el cuerpo giraba 26°.

## 3. Un fallo de la IMU que apareció aquí

En llano, el trote creía estar en una cuesta de 3–4°. La causa era el filtro de la IMU, que solo se corrige con el acelerómetro cuando este marca cerca de 1 g. Trotando, cada paso es un golpe y casi nunca marcaba eso. La orientación se quedaba con el giróscopo solo y derivaba unos 0,3° por segundo.

Ahora, mientras trota, el filtro recibe la media del acelerómetro de unos 0,3 s, tomada en el marco del mundo. En un ciclo de trote el cuerpo apenas acelera de media, así que esa media es la gravedad. El error queda por debajo de 1,5° (2,2° a 20°), y en llano la pendiente estimada es 0,007.

Dos intentos anteriores fallaron, y se dejan apuntados:
- **Pendiente con los pies del plan.** Un cabeceo del torso hacía tocar antes a los pies de delante, y el plan lo tomaba por cuesta. Entonces inclinaba más el torso, y el error crecía hasta volcar.
- **Pendiente con la odometría de las patas en 3D.** La altura derivaba con el error de la IMU.

## 4. Resultados

Pruebas en `src/proteo/v2d-cuestas.test.ts`, en hormigón.

| Terreno | Ruedas | Trote |
|---|---|---|
| Colina de 10° | Cruza | **Cruza** |
| Colina de 15° | Cruza | **Cruza** (8,8 m en 30 s) |
| Colina de 20° | Cruza | **Cruza** (7,1 m en 40 s, más despacio) |
| Colina de 25° | Sube; vuelca al bajar | Se queda al pie, de pie y sin caer |
| Colina de 30° | No sube | — |
| Ladera de 10° | Pasa (baja 0,5 m en 4,5 m) | Pasa de pie (baja 1 m en 3,8 m) |
| Ladera de 15° | — | Resbala ladera abajo |
| Ladera de 20° | Vuelca nada más empezar | — |

## 5. Lo que no está resuelto

- **Más de 20° trotando.** A 25° trota en el sitio al pie de la rampa: las ruedas de apoyo giran algo, y al apoyar hay golpes fuertes (picos de más de 2.000 N durante un instante).
- **De lado.** Por la ladera se desliza hacia abajo. Se probó a corregir también la posición lateral con la odometría de las patas: empeoró en todos los casos, incluso en llano, y se quitó.
- **Ruedas bajando 25°:** vuelcan. No se ha cambiado nada en las ruedas en este paso.
- **Solo hormigón.** No se ha probado la cuesta en madera, chapa ni mojado.
- **No elige solo.** En cuesta es mejor trotar, o rodar si es suave, pero lo decide quien lo maneja.

**Siguiente paso, E:** sobre un solo pie.
