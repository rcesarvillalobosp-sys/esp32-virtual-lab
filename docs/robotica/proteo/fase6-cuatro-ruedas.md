# Proteo — Fase 6: cuatro ruedas, transformación y suspensión activa

Diseño en `fase1-diseno.md`. Código en `src/proteo/`. Vista: «Ejemplos» → «Proteo» → situación «En el suelo», postura «Dos ruedas» o «Cuatro ruedas». El botón «Transformar» pasa de un modo al otro. La casilla «Suspensión activa» enciende o apaga la suspensión.

## Qué hay

| Archivo | Interfaz | Qué hace |
|---|---|---|
| `poses.ts` | `fourWheelsSusp(ext)`, `FOUR_SUSP`, `armIK`, `transitionPose(ahead, armExt)` | Postura de cuatro ruedas con recorrido de suspensión: el cuerpo 3 cm más bajo y cada esquina ±3 cm con la cinemática inversa de su brazo o pierna. Postura de transición: torso a −75° con el centro de masa sobre el eje de los pies (o tantos cm por delante) |
| `sim.ts` | células de carga de las ruedas | Cada rueda mide la fuerza del suelo, con ruido, igual que las zapatas. La primera lectura de la IMU sale de la orientación de salida (antes suponía el robot recto) |
| `suspension.ts` | `Suspension`, `staticLoads`, `loadFeedforward` | Suspensión activa: nivel del cuerpo con la IMU, reparto de carga en diagonal con las células de carga y anticipación del par (Jᵀ·F) |
| `transform.ts` | `ProteoModes`: `toFour(t)`, `toTwo(t)`, `sense`, `control`, `info`, `v`, `turn` | Un único controlador a bordo para dos ruedas, cuatro ruedas y las etapas de la transformación. Un solo estimador de orientación para todos |
| `wheels.ts` | `WheelDrive` | La conducción de la Fase 3 ya no lee nada del simulador: la orientación sale de la IMU y el contacto de cada rueda, de su célula de carga |

## La transformación, con la física

No hay animación: cada junta va a su ángulo con su lazo de posición y su par limitado, y el robot se sostiene o se cae según la física.

**De dos a cuatro ruedas** (6,4 s):

1. **Plegar** (3 s). Equilibrándose sobre dos ruedas, las juntas van a la postura de transición: el torso se echa 75° hacia delante y las ruedas de los pies quedan bajo el centro de masa. Los brazos van 3 cm más cortos para no tocar el suelo antes de tiempo. El modelo del péndulo cambia con la postura, así que la K del LQR se recalcula cada 0,1 s.
2. **Bajar los brazos** (hasta 1 s). Bajan despacio y el equilibrio adelanta un poco el centro de masa. Cuando las células de carga de las manos pasan de 20 N, hay apoyo.
3. **Apoyar** (3 s). Se apaga el equilibrio y el robot cae unos milímetros sobre las manos. Los brazos se quedan donde tocaron. Sus ruedas, fijas en el suelo, hacen de ancla. Las piernas pasan atrás, a la postura de cuatro ruedas, y sus ruedas ruedan lo que pide el plan: cuánto cambia la distancia entre los dos ejes con la postura mandada. Una rueda frenada respecto a su eslabón todavía rodaría si el eslabón gira (rueda y antebrazo balancean juntos), así que cada junta de rueda descuenta el cabeceo de su eslabón en el mundo.
4. **Cuatro ruedas**: conducción de la Fase 3 y suspensión activa.

**De cuatro a dos ruedas** (6 s, parado):

1. **Recoger** (3 s). Lo mismo al revés: los brazos quedan fijos y las ruedas de los pies ruedan hacia delante. Al final, el centro de masa queda 3 cm por delante del eje de los pies, con los brazos aún cargando.
2. **Levantar** (3 s). Se enciende el equilibrio, que adelanta el eje bajo el centro de masa y levanta los brazos. Las juntas vuelven a la postura de dos ruedas.

El robot se niega a transformarse si está calibrando la IMU, se mueve o no está equilibrado. Lo dice en el panel.

## La suspensión activa

Cada esquina se alarga o se acorta hasta 3 cm en vertical respecto al cuerpo: los brazos con el hombro y el codo, las piernas con la cadera y la rodilla. Tres lazos lentos deciden cuánto:

- **Nivel.** Con la vertical estimada (IMU), cada esquina sabe cuánto está más alta o más baja de lo que estaría con el cuerpo nivelado. La baja se alarga y la alta se acorta.
- **Carga en diagonal.** Con cuatro apoyos, en suelo alabeado una diagonal carga y la otra se queda en el aire. Las células de carga lo miden: se acorta la diagonal cargada y se alarga la otra.
- **Altura.** La media de las cuatro extensiones vuelve a cero.

Los ángulos salen de la cinemática inversa. Cada junta recibe además el par que necesita para sostener su parte del peso (Jᵀ·F). El reparto del peso se calcula con el modelo: el centro de masa entre los dos ejes, por la regla de la palanca. Sin ese par, los lazos de posición ceden bajo el peso: el codo se dobla, el morro baja y carga más el brazo.

## Resultados medidos (`src/proteo/fase6.test.ts`, 11 pruebas)

**Transformación**, ida y vuelta en una sola simulación de 26 s: a cuatro ruedas a los 3 s, conduce, para y vuelve a dos ruedas a los 15 s.

| Prueba | Resultado |
|---|---|
| Etapas | dos → plegar (3,0 s) → apoyar (6,4 s) → cuatro (9,4 s) → recoger (15,0 s) → levantar (18,0 s) → dos (21,0 s) |
| Toca el suelo algo que no sea una rueda | Nunca |
| Par más alto respecto al pico de su motor | 88 % (codo derecho, al acabar de apoyarse) |
| En cuatro ruedas, parado | Brazos 90 N, pies 61 N; torso a −75° ± 4° |
| Durante «apoyar» | Cabeceo entre −87° y −77° |
| Conducción en cuatro ruedas tras transformarse | 0,60 m en 2 s a 0,3 m/s, y para |
| Vuelta a dos ruedas | Recto (< 5°) y en equilibrio |
| Pedir la transformación calibrando o en marcha | La rechaza y dice por qué |

**Suspensión**, el robot ya en cuatro ruedas, 6 s:

| Prueba | Pasiva | Activa |
|---|---|---|
| Pendiente lateral de 8°: alabeo del cuerpo | 8,1° | 0,5° |
| Rueda de la mano izquierda sobre un bloque de 3 cm: cargas (manos / pies) | 53 / 35 / 1 / 65 N | 46 / 47 / 35 / 27 N |
| Mismo bloque: alabeo del cuerpo | 3,7° | 0,1° |
| Suelo llano | — | Las esquinas se mueven menos de 5 mm |

En la pendiente, los brazos llegan al final de su recorrido (±3 cm) y las piernas ponen el resto. Con más pendiente ya no nivela del todo.

**Reglas**: los controladores de esta fase no leen la verdad del simulador (la prueba busca en su código), y la simulación es determinista.

## El vaivén al apoyarse

No es perfecto, y la prueba lo mide. En la primera mitad de «apoyar», la carga va y viene entre brazos y piernas, con un periodo de unos 0,6 s. El torso cabecea entre −87° y −77°. Al tocar el suelo, las manos se descargan un momento antes de recibir el peso: durante 0,25 s seguidos una pareja de ruedas baja de 10 N (sin cabeza, y con la inclinación al apoyarse subida de 0,1 a 0,18, son 0,20 s). La prueba exige que no pase de 0,3 s.

El vaivén se calma a medida que los ejes se separan. Empieza con solo 10 cm entre ruedas de manos y de pies: ahí, un cambio pequeño de postura mueve mucho el reparto. Se probó a frenarlo:

| Cambio | Resultado |
|---|---|
| Apoyarse más despacio (5 u 8 s) | El mismo vaivén |
| Otras ganancias en las ruedas (kp 10–40) | El mismo |
| Amortiguación ×3 en cadera o rodilla | Igual o peor |
| Amortiguación ×6 en codo y hombro | Los brazos dejan de apoyar |
| Amortiguación ×3 en codo y hombro | Algo menor. Es la que queda |

## Lo que falló por el camino

La transformación costó más de una docena de intentos. Estos son los que explican el diseño final.

1. **Brazos frenados y ruedas de los pies libres: volcaba hacia atrás.** Al principio, los brazos casi no tenían peso, así que su freno no sujetaba nada y el robot se iba hacia atrás.
2. **Ruedas de los pies rodando según el plan, sin anticipación de par: volcaba de morros.** Las juntas cedían bajo el peso.
3. **Anticipación con la carga medida: el robot saltaba.** El par se sumaba al del lazo de posición, que ya sostenía el peso. Ahora entra en 0,5 s y usa el reparto calculado, no el medido: con el medido se formaba otro lazo y rebotaba.
4. **Realimentar el cabeceo con las ruedas de los pies: inestable** con los dos signos.
5. **Los brazos tocaban el suelo a mitad del plegado.** Ahora van 3 cm más cortos y bajan al final.
6. **Inclinarse hacia los brazos con el equilibrio encendido: el robot retrocedía.** Para inclinarse, el equilibrio mueve las ruedas hacia atrás. Con los brazos en el suelo, la inclinación no llegaba y las ruedas seguían retrocediendo, hasta 0,35 m/s. Al apagar el equilibrio, el cuerpo seguía hacia atrás por encima de las ruedas.
7. **Ruedas de los pies fijas y de los brazos libres: volcaba hacia atrás.** Para llevar las piernas atrás, la cadera gira el torso con el morro hacia arriba y los brazos se levantan.
8. **Los brazos seguían bajando después de tocar: empujaban el cuerpo hacia atrás.** Ahora se quedan en el ángulo medido al tocar.
9. **Anticipación con la postura mandada en vez de la medida: volcaba de morros** (−175°). La anticipación debe seguir al reparto real.

Lo que funcionó:

- inclinar el centro de masa unos milímetros hacia delante **antes** de tocar, para caer sobre las manos;
- usar las manos de ancla y hacer rodar las ruedas de los pies;
- calcular la anticipación de par con lo medido.

### La IMU, revisada

Al usar la IMU en la conducción de cuatro ruedas apareció un fallo del simulador. La primera lectura, antes del primer paso, suponía el robot recto, y el estimador arrancaba con la inclinación equivocada.

Con la lectura corregida, la prueba de tracción de la Fase 3 también calibra el giróscopo con el robot quieto 0,6 s antes de conducir. Antes calibraba mientras aceleraba.

Las cifras de la Fase 5 cambiaron un poco. Están en su documento.

## Limitaciones conocidas

- **El vaivén al apoyarse** (arriba): acotado, pero visible.
- **Solo parado.** La transformación se hace con el robot quieto, en suelo llano y firme. No se ha probado en pendiente ni sobre hielo.
- **De pie (zapatas) a ruedas.** Pasar de bípedo sobre las zapatas a ruedas, girando las zapatas, todavía no está hecho. Se elige al empezar.
- **Recorrido de la suspensión.** ±3 cm por esquina: nivela hasta unos 8° de pendiente lateral. Más allá, nivela una parte.
- **Suspensión lenta.** Corrige pendientes y bultos en 1–2 s, no golpes. No es un amortiguador.
- **Perturbaciones de ensayo.** Los terrenos de las pruebas son del banco de ensayo, no órdenes al robot.
