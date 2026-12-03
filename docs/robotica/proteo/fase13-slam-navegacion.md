# Proteo — Fase 13: SLAM y navegación

> **Cuerpo v2.** Esta fase se hizo con el cuerpo v1. Con el v2 (ruedas de 17 cm, brazos más fuertes) se repitieron sus pruebas y algunos números cambiaron: ver [v2-a-cuerpo-todo-terreno.md](v2-a-cuerpo-todo-terreno.md).

Hasta la Fase 12, Proteo sabía qué había a su alrededor y frenaba a tiempo, pero no iba a ningún sitio por sí mismo, y su odometría derivaba sin remedio. Ahora corrige la odometría con lo que ven las cámaras (SLAM) y va solo a un punto del mapa rodeando lo que encuentra.

---

## 1. SLAM: encajar cada nube con el mapa (`src/proteo/slam.ts`)

Antes de añadir una nube nueva al mapa, el robot comprueba si encaja con lo que ya tiene:

1. Toma los puntos de la nube que tocan algo alto (paredes, cajas), como mucho 160.
2. Prueba pequeños desplazamientos y giros de la pose, primero gruesos (±6 cm, ±1,2°) y luego finos (±1 cm, ±0,2°).
3. Cada prueba suma los puntos que caen sobre una celda de obstáculo del mapa. Los que caen al lado cuentan 0,4.
4. Si el mejor encaje supera en un 10 % al de no moverse, corrige la odometría: posición y rumbo, también en el historial de poses con el que se colocan las nubes que aún llegan con retraso.

No hace nada hasta que el mapa tiene al menos 40 celdas de obstáculo. Solo usa la nube nivelada (sin el propio cuerpo), el mapa y la odometría.

## 2. Navegación (`src/proteo/nav.ts`)

- **Plan.** A* sobre las celdas de 5 cm del mapa. Se prohíbe acercarse a un obstáculo o a un hueco a menos del radio que barre el robot al girar, más 5 cm. El suelo que no ha visto se puede cruzar, pero cuesta 1,5 veces más. Se replanifica cada medio segundo, porque el mapa crece al avanzar. Se sigue con el camino de antes mientras esté libre y el nuevo no sea al menos 30 cm más corto: con un obstáculo simétrico, si no, cambiaba de lado en cada plan.
- **Seguimiento.** Persecución pura: apunta a un punto del camino a 40 cm, a 0,3 m/s, con curvas de 70 cm de radio como mínimo.
- **Errores de rumbo grandes.** Gira despacio (0,12 m/s) en un arco de ese radio. Si el punto queda dentro del círculo del arco, el arco nunca lo alcanzaría: primero se aleja recto, hacia delante o hacia atrás, según lo que lo saque antes. Si no hay sitio delante, retrocede recto.
- **Llegar.** A menos de 10 cm. También a menos de 25 cm si el punto le queda muy de lado: acercarse más pediría una maniobra larga que lo deja casi donde está.
- **Seguridad.** El freno por cámaras sigue debajo y limita la velocidad que pide la navegación. Si el freno recorta la velocidad, el giro se recorta igual, para que la curva no se cierre.

### Por qué no gira en el sitio ni en curvas cerradas

| Maniobra | Qué pasa |
|---|---|
| Curva de 16 cm de radio | Vuelca siempre. La dirección de las manos gira mucho los brazos hacia un lado |
| Cambiar de golpe el sentido del giro | Vuelca de lado. Por eso el giro cambia como mucho 0,3 rad/s cada segundo |
| Marcha atrás girando | La dirección de las ruedas salta entre dos soluciones y descarga ruedas |
| Girar en el sitio | Máximo 0,35 rad/s, arrastrando las ruedas (Fase 11) |

## 3. Arreglos de paso (`wheels.ts`)

- **El lazo del giróscopo apretaba las curvas lentas.** Su corrección llegaba a 1 rad/s. En un arco lento, el giro real llegaba a ser el triple del pedido, y la curva se cerraba hasta volcar. Ahora, avanzando, la corrección no pasa de la mitad del giro pedido. En el sitio sigue pudiendo corregir 0,5 rad/s, porque ahí las ruedas arrastran.
- **Quitar el rumbo de la orientación.** Se hacía con el eje x del torso, que en cuatro ruedas está casi vertical. Ahora usa el rumbo bien calculado, el mismo de la odometría. Esto cambió algunos números de fases anteriores:

| Fase | Antes | Ahora |
|---|---|---|
| 3: giro sobre sí mismo | 41° | 45° |
| 11: error de odometría | 7,0 cm | 4,3 cm |
| 12: franjas | 3,6 cm del borde | 2,0 cm |

## 4. Resultados (`src/proteo/fase13.test.ts`, 6 pruebas)

Todo en una sala de 6 × 6 m con paredes de 50 cm, una caja de chapa a 1,4 m delante del robot y otra en una esquina.

| Prueba | Resultado |
|---|---|
| Plan: rodear un muro de 2 m | Rodea por un extremo dejando el radio del robot. Sin hueco para su radio, no hay camino; con un radio menor, sí |
| Ir a un punto detrás de la caja (2,4 m), que no ve al empezar | Llega en 18,7 s, a 10 cm del punto de verdad. Error de odometría máximo 7,1 cm, con 12 correcciones del SLAM. No cae ni toca nada |

**Dos vueltas a un círculo de 1,2 m de radio (16 puntos, unos 15 m)**

| | Con SLAM | Sin SLAM |
|---|---|---|
| Puntos alcanzados | 16 de 16, en 78 s | 16 de 16, en 85 s |
| Error de odometría máximo | 11,8 cm | 25,4 cm |
| Error de odometría al final | 1,0 cm | 13,3 cm |

**Reglas.** `nav.ts` y `slam.ts` no leen la verdad del simulador. Todo es determinista.

**En la web.** Situación nueva: «Sala de 6 × 6 m con dos cajas: ir a un punto».

- Botones «Detrás de la caja», «Dos vueltas» y «Parar».
- Un clic en el suelo le da un destino. Las teclas toman el mando.
- El camino que planifica se dibuja en violeta.
- El panel muestra el estado de la navegación, la distancia y el error de rumbo, cuántas correcciones lleva el SLAM y el último encaje.
- La casilla «SLAM» lo apaga para comparar.

## 5. Lo que no funciona bien

- **La ventaja del SLAM depende de la ruta.** En línea recta (ida y vuelta, 30 m en 120 s) la odometría ya acierta: 2 cm con SLAM y sin él. La deriva sale de los giros, que hacen derrapar las ruedas. En las dos vueltas, el SLAM divide el error máximo por 2,1. Es una mejora clara, pero no enorme. Con un cambio pequeño en el control de las ruedas, la misma prueba dio un 1,5 en vez de un 2,1: el resultado es sensible.
- **Rutas con muchos giros cerrados.** Con 6 puntos repartidos cerca de las paredes, el robot pasa la mayor parte del tiempo maniobrando:
  - en 160 s alcanzó 2 de 6 puntos, y una vez volcó al maniobrar;
  - en una sala de 6 m, con 70 cm de radio mínimo, dar media vuelta pide varias maniobras.
- **Sin SLAM, obstáculos fantasma.** Cuando la odometría deriva 40 cm, lo que vio antes queda mal puesto en el mapa: una pared aparece donde no hay nada. El freno se para ante ella y el camino no la cruza. En una prueba, el robot quedó parado 45 s delante de un obstáculo que no existía.
- **El SLAM solo corrige con obstáculos ya vistos.** En un espacio abierto, sin paredes ni cajas en el mapa, no corrige nada. Tampoco cierra bucles: no reconoce un sitio por el que pasó hace mucho si la deriva ya es mayor que su búsqueda (±7 cm, ±1,4°).
- **El mapa no olvida lo que se mueve,** como en la Fase 11.
- **Solo en cuatro ruedas.**

Todo el proyecto: 280 pruebas pasan (1 omitida).

La siguiente fase es la 14: IA ([fase14-ia.md](fase14-ia.md)).
