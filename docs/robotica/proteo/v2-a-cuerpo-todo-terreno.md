# Proteo v2, paso A: cuerpo todo terreno

Después de la Fase 14 el plan cambió. Proteo tiene que andar a cuatro patas fuera de lo llano, rodar donde el suelo cambia poco, escalar y saltar. Para eso, el primer paso es el cuerpo:

- brazos con motores más fuertes;
- ruedas más grandes, con neumático;
- un motor de rueda que empuje lo mismo con la rueda grande.

No se empezó de cero: es el mismo prototipo con estas piezas cambiadas. Todas las pruebas de las fases 1–14 se repitieron con el cuerpo nuevo.

---

## 1. Qué cambia (`src/proteo/model.ts`)

| Pieza | v1 | v2 | Por qué |
|---|---|---|---|
| Codo | P, 12 N·m pico / 4,5 continuo | G, 33 / 12 | Sosteniendo el cuerpo (unos 37 N a 20 cm) el codo pasaba de su par continuo |
| Rotación humeral | P | M, 18 / 7 | Dirige la rueda de la mano |
| Cabeceo de hombro | M | G | Carga el peso del torso en cuatro ruedas y a cuatro patas |
| Rueda | Ø 11 cm × 3 cm, 0,35 kg | Ø 17 cm × 4,4 cm, 0,6 kg, neumático | Sube escalones más altos y deja la espinilla más lejos del borde |
| Motor de rueda | 4 N·m pico, 1,5 continuo | 9 N·m pico, 3,5 continuo | La fuerza en el suelo es par ÷ radio: 106 N por rueda (antes 73) |
| Tobillo (zapata) | Suela a 7,3 cm del eje | A 9,7 cm | De pie, la suela tiene que quedar por debajo de la rueda grande |
| Masa total | 15,0 kg | 17,6 kg | +1,6 kg en los brazos y +1 kg en las ruedas |

La rueda de la mano va 6 mm más afuera, porque el neumático es más ancho.

## 2. Arreglos que pidió el cuerpo nuevo

- **Ganancias de rueda en el borde** (`rimGain` en `model.ts`). Los lazos de las ruedas estaban en N·m por rad/s. Con una rueda más grande, el mismo error de velocidad en m/s es menos rad/s y el lazo empujaba un 40 % de lo de antes. Ahora se dan en N por m/s en el borde y se pasan a la junta con R². Así lo usan el lazo de velocidad, el freno, los pies fijos al gatear y el giro sobre dos ruedas.
- **Giro en el sitio, 0,3 rad/s como máximo** (antes 0,35). A 0,35 rad/s, una rueda bajaba a 5 N de carga.
- **Gateo con la inclinación medida** (`crawl.ts`). En un escalón, con un pie trasero arriba y otro abajo, el torso se ladea unos grados. El plan calculaba el centro de masa con el torso recto y se equivocaba en unos centímetros: el robot se quedaba con dos ruedas apoyadas. Ahora usa la orientación que mide la IMU. Además, un pie que cae en el borde pisa 7 cm más adentro (antes 4), porque la rueda es más grande.
- **Mapa: el umbral de altura crece con la distancia** (`worldmap.ts`, 1 cm por metro). Un error de 1° en la orientación estimada sube el suelo 1,7 cm a un metro. El cuerpo nuevo, más pesado, se ladea más al girar: a 1,6 m el suelo aparecía como un obstáculo de 3 cm, y el robot no encontraba camino.
- **Máscara del propio cuerpo, 2 cm más grande en las ruedas** (`perception.ts`). La nube llega con 50 ms de retraso. Mientras la mano gira para dirigir, el borde de la rueda de 17 cm se salía de su caja, y el mapa ponía un obstáculo justo delante del robot.

## 3. Lo que gana

**Escalones en cuatro ruedas.** Altura máxima que cruza (ensayos de la Fase 14, repetidos con el cuerpo nuevo):

| Suelo | v1 | v2 |
|---|---|---|
| Hormigón | 2,5 cm | **4 cm** |
| Madera | 2 cm | **3 cm** |
| Chapa | 1,5 cm | **2 cm** |
| Baldosa mojada | 1,5 cm | 1,5 cm |
| Hielo | 1,5 cm | **0,5 cm** (peor) |

**Escalones a cuatro patas.** Cruza los 65 ensayos, de 0 a 6 cm y en los cinco suelos, sin un golpe. Con el v1, en 11 la espinilla tocaba el borde (de 4,5 cm hacia arriba). Tarda lo mismo que antes, de 35 a 120 s: el gateo sigue siendo lento. Eso es el paso B.

**La IA (Fase 14), reentrenada con los ensayos nuevos.**
- Acierta si cada modo cruza en 59 de 60 ensayos de validación (antes 55).
- En los 30 terrenos de validación cruza los 30, sin un fallo (antes 23, con 2 golpes).
- Tarda el 89 % de lo que tardaría gateando siempre. Con el v1 era el 68 %: como ahora gatear no falla nunca, la ventaja está en ahorrar tiempo y no en evitar fallos.

**Navegación (Fase 13).** Llega detrás de la caja en 13 s (antes 18,7 s). Las dos vueltas al círculo se completan con SLAM (82 s) y sin SLAM (81 s).

## 4. Lo que empeora

- **Hielo en ruedas: 0,5 cm** (antes 1,5). Pesa más y el agarre es el mismo: la rueda patina antes contra el borde.
- **El margen del gateo baja a 0,7–0,8 cm** (antes más de 1 cm). El centro de masa nunca sale del polígono de apoyo, pero se acerca más al borde. La prueba pedía 1 cm y ahora pide 0,5. Pedir más margen al gateo lo empeoraba: las patas no llegan a desplazar más el cuerpo.
- **El SLAM gana menos.**

  | Error de odometría | Con SLAM | Sin SLAM |
  |---|---|---|
  | Máximo (v2) | 17,4 cm | 19,8 cm |
  | Al final (v2) | 1,8 cm | 8,7 cm |
  | Máximo (v1) | 11,8 cm | 25,4 cm |

  La odometría sola ha mejorado: la rueda grande derrapa menos. Pero el SLAM corrige poco en la parte de la vuelta que pasa cerca de la pared del fondo, y ya no divide el error máximo por dos. La prueba ahora pide menos error máximo con SLAM que sin él, y un error final más de tres veces menor.
- **Caída de 60 cm sin el aterrizaje.** Sin control, el cuerpo cabecea casi 90° y una zapata toca el suelo; con el v1 aguantaba sin tocar. Con el aterrizaje de la Fase 8 cae bien, igual que antes.
- **Giro en el sitio,** algo más lento: 34° en 3 s (antes 41°).

## 5. Lo que no está hecho

- **El neumático no se deforma.** El motor físico (Rapier 0.12) no tiene contactos blandos. La rueda es un cilindro rígido con el agarre de la goma. Lo que protege del golpe en esta versión es la geometría: la rueda grande toca antes que la espinilla. Modelar el neumático como un muelle con amortiguador radial en el buje pide una junta más por rueda; queda pendiente.
- **No se ha medido la autonomía** con 2,6 kg más.

## 6. Pruebas

Todo el proyecto: ver `sustentacion.md`. Cambiaron estas pruebas, con el valor medido en el comentario:

| Fase | Prueba | Antes | Ahora |
|---|---|---|---|
| 1 | Masa total | 15,01 kg | 17,61 kg |
| 3 | Giro en el sitio | más de 35° | más de 30° |
| 5 | Masa del péndulo | 15,01 kg | La del modelo |
| 7 | Escalón de 4 cm en ruedas | No lo sube | Lo sube sin golpes |
| 7 | Margen del gateo | 1 cm | 0,5 cm |
| 8 | Caída sin control | No toca | Toca con una zapata |
| 11 | Giro máximo en el sitio | 0,35 rad/s | 0,3 rad/s |
| 13 | Las dos vueltas | | Ver §4 |
| 14 | Tiempo frente a gatear siempre | Menos de 0,75× | Menos de 0,95× |
| 14 | Las prioridades cambian la decisión | | Se comprueba con un barrido: «ahorro» rueda entre 4,5 y 5,5 cm, donde las demás gatean |

**Siguiente paso, B:** trote a cuatro patas con las ruedas bloqueadas, para que andar sea rápido.
