# Proteo — Fase 12: reconocer el terreno

Hasta la Fase 11, Proteo sabía dónde había suelo, pero no de qué era. El freno contaba siempre con una frenada de 1,2 m/s², que en hielo no existe. Ahora reconoce el material del suelo por el color que ven las cámaras, lo guarda en el mapa y adapta la aceleración y la frenada al agarre de lo que pisa y de lo que va a pisar.

---

## 1. El problema, medido

Hacia el borde de una plataforma de 60 cm a 1,2 m/s (la velocidad del teclado), con el freno de las fases 10 y 11:

| Suelo | Resultado |
|---|---|
| Hormigón | Para a 3,2 cm del borde |
| Baldosa mojada | Para a 6 mm |
| Hielo | Cae por el borde |

En hielo pasaban dos cosas:

- **Al arrancar, las cuatro ruedas patinan a la vez.** El detector de deslizamiento compara cada rueda con el movimiento estimado. Pero ese movimiento sale de las mismas ruedas, así que si todas patinan igual no lo ve. La odometría creía haber avanzado 1,43 m cuando eran 1,0 m.
- **Al frenar, las ruedas se bloquean y el robot sigue deslizando.**

## 2. El color de la cámara (`sim.ts`)

En la Fase 10 cada punto traía el color exacto del material. Ahora se simula lo que da una cámara de verdad:

| Efecto | Valor |
|---|---|
| Exposición automática | Cambia ±20 % en cada cámara y en cada captura |
| Luz desde arriba | Lo horizontal sale más claro que lo vertical (60 % de luz ambiente) |
| Ruido | σ = 2,5 % en cada canal |

## 3. Qué hace a bordo (`src/proteo/ground.ts`)

1. **Rasgos del color.** El brillo cambia con la exposición, así que se mira sobre todo el tono: qué parte del color es rojo y qué parte es azul. El brillo también cuenta, con menos peso.
2. **Un modelo por material, calibrado.** El robot estuvo 2 s parado sobre cada material, unos 28.000 colores de suelo por material. De ahí sale la media y la dispersión de cada rasgo. Un color a más de 4σ de todos es «desconocido».
3. **Votos en el mapa.** Cada punto de suelo vota en su celda de 5 cm, con la probabilidad de cada material. Las celdas acumulan los votos de todas las capturas.
4. **Agarre prudente.** Cada material tiene un rango de fricción de catálogo y se usa su extremo bajo:

| Material | μ supuesto |
|---|---|
| Hormigón | 0,7 |
| Madera | 0,45 |
| Chapa | 0,4 |
| Baldosa mojada | 0,25 |
| Hielo | 0,08 |

   Si dos materiales se confunden en una celda (cada uno con un 20 % de los votos o más), la celda se queda con el agarre del peor. Si hay muchos colores desconocidos, también se supone el peor: 0,08.

5. **Aceleración de las ruedas.** No pasa del 70 % de lo que agarra el suelo que pisan. Así no patinan al arrancar ni se bloquean al frenar, y la odometría no se engaña.
6. **Frenada que planifica el freno.** Es el 70 % de lo que agarra el peor suelo del pasillo, hasta donde tendría que parar, con un máximo de 1,2 m/s². Para que una celda suelta mal vista no cambie la frenada, no cuentan las dos celdas peores.

**Una regla nueva del freno.** Con el pasillo libre, antes iba a la velocidad pedida. Ahora tiene que poder parar antes del primer tramo de suelo que no ha visto, esté a la distancia que esté. Con 1,2 m/s² y 1,5 m de vista son 1,8 m/s, así que en hormigón no cambia nada. En hielo sí: en la prueba no pasó de 0,73 m/s.

## 4. Resultados (`src/proteo/fase12.test.ts`, 7 pruebas)

**Reconocimiento**

| Prueba | Resultado |
|---|---|
| Calibración | El modelo de a bordo coincide con el que sale de la calibración, dentro de 0,2σ |
| Cruzar franjas de 50 cm de los cinco materiales a 0,3 m/s | 100 % de celdas bien reconocidas en cada material (de 311 a 1.588 celdas). Ninguna celda supone más agarre del que hay |

**Frenado a 1,2 m/s hacia un borde de 60 cm**

| Prueba | Reconociendo el suelo | Sin reconocerlo (con la regla nueva) |
|---|---|---|
| Todo hielo | Para a 2,9 cm. Error de odometría 1,2 cm | La punta queda 1 cm pasado el borde, sin caer. Error de odometría 45 cm, sin que el detector de deslizamiento lo vea |
| Franjas: hormigón, madera, chapa, mojado y hielo hasta el borde | Para a 2,0 cm (3,6 cm antes del arreglo de la Fase 13 en `wheels.ts`). Error 1,3 cm | Para a 2,5 cm. Error 1 cm |
| Todo hormigón | Para a 2,2 cm, igual que sin reconocer | 2,2 cm |

**Reglas.** `ground.ts` no lee la verdad del simulador ni la tabla de materiales del simulador. Es determinista.

**En la web.** Hay una situación nueva: «Franjas de cinco materiales hasta un borde». El suelo que ve se pinta en el mapa con el color del material que reconoce. El panel del freno muestra:

- el material bajo el robot;
- el agarre que supone delante;
- la frenada que planifica y la aceleración máxima de las ruedas.

La casilla «Reconocer el suelo» lo apaga para comparar.

## 5. Arreglos de paso

- **Obstáculos fantasma al arrancar.** El acelerómetro mide gravedad más aceleración. Al arrancar a 2,5 m/s², el filtro de orientación creía que el robot cabeceaba casi 3°, y las cámaras veían el suelo como un obstáculo. A 1 m/s, el mapa se llenaba de obstáculos y el robot se paraba a medio camino. Ahora, en cuatro ruedas, se descuenta la aceleración que miden las ruedas, como ya se hacía sobre dos ruedas: el error baja a 0,5°.
- **Giro en el sitio.** Un lazo con el giróscopo hace que gire lo pedido hasta 0,35 rad/s; ver [la Fase 11](fase11-modelo-del-mundo.md).

## 6. Lo que no está

- **Con las franjas, la regla nueva ya bastaba.** Sin reconocer el suelo, el robot venía frenando antes de llegar al hielo. La diferencia clara está en el hielo uniforme.
- **El catálogo es cerrado.** Solo conoce cinco materiales. Uno nuevo sale «desconocido» si su color está lejos de todos, y se trata como hielo. Si se parece a uno conocido, se confunde con él.
- **El color no es el agarre.** La baldosa seca y la mojada, o el hielo y el agua, pueden verse casi iguales. Aquí cada material tiene un color fijo, así que la simulación es más fácil que la realidad. El siguiente paso es medir el agarre con las ruedas: cuánta fuerza transmiten antes de patinar. Aún no está.
- **La fricción de cada material es la del catálogo.** En el simulador coincide con la real; en un robot real habría que ajustarla.
- **Ni pendiente ni rugosidad.** El mapa sigue siendo plano: no sabe si una rampa se puede subir con el agarre que hay.
- **Solo en cuatro ruedas, con la memoria activada.**
- **Coste.** Clasificar el color de unos 5.800 puntos diez veces por segundo cuesta. En Node, 4 s simulados con cámaras, mapa y reconocimiento tardan unos 2,7 s; sin el reconocimiento, 1,8 s. Para que no fuera más, el pasillo solo se recalcula con una nube nueva o cuando el robot cambia de celda o de rumbo, no en cada paso de control.

Todo el proyecto: 274 pruebas pasaban (1 omitida) al cerrar esta fase.

La siguiente fase es la 13: SLAM y navegación ([fase13-slam-navegacion.md](fase13-slam-navegacion.md)).
