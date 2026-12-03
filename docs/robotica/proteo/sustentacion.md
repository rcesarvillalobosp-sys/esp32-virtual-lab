# Proteo: cómo llegamos hasta aquí

Texto para la sustentación. Cada apartado dura entre 1 y 2 minutos hablado. Las cifras salen de las pruebas automáticas del proyecto y de los documentos de cada fase.

---

## 1. Punto de partida

El proyecto empezó como un laboratorio virtual de electrónica con ESP32 que corre en el navegador. Tiene:

- un banco en 3D;
- un simulador de circuitos propio;
- firmware real, MicroPython y Arduino compilado, ejecutándose dentro de la página;
- sensores, instrumentos y una red MQTT.

El siguiente paso natural era la robótica. Pero la queríamos con física de verdad: gravedad, fricción, motores con par limitado. No animaciones que solo parecen moverse.

## 2. El primer robot: la araña, y por qué la dejamos

El primer robot fue un hexápodo. Tenía:

- 18 servos de hobby con su par real limitado;
- marcha trípode;
- dos ultrasonidos como «ojos», un láser mirando al suelo y una IMU.

La IA estaba entrenada y elegía la marcha según el obstáculo. Además, el firmware en C++ para el ESP32 se ejecutaba en cosimulación con la física: el programa y el mundo físico compartían el mismo reloj. En un banco de obstáculos de 1 a 7 cm, la IA superó 13 de 13 y el firmware 12 de 13.

Después planteamos convertirla en una plataforma modular de 12 fases. Hicimos la auditoría y la locomoción avanzada. En la fase de suelos blandos apareció un problema de fondo. Los pies adaptativos se hundían en el terreno y el cuerpo se inclinaba entre 25 y 35°, hasta que el robot entraba en recuperación.

Estabilizar seis patas con servos pequeños en terreno blando resultó muy complicado. Decidimos que no era el mejor diseño y cambiamos de modelo. La araña no se borró: sigue funcionando en el laboratorio.

## 3. El nuevo robot: Proteo

Proteo es un robot transformable de ruedas y patas (al principio, un humanoide; en la Fase 8 perdió la cabeza). La idea es que un mismo robot pueda:

- andar como bípedo;
- equilibrarse sobre dos ruedas como un péndulo invertido;
- rodar sobre cuatro ruedas usando los brazos como patas delanteras;
- y, más adelante, ir a cuatro patas, saltar dentro de lo que la física permite, trepar y levantarse solo.

El objetivo final es explorar galerías de mina.

Desde el principio fijamos unas reglas, y las hemos cumplido en todas las fases:

- Nada de funciones solo visuales. Si algo aparece en pantalla, tiene detrás física y pruebas.
- Los motores tienen par, velocidad y temperatura limitados. Nada se mueve fuera de los topes de sus articulaciones.
- El robot no puede leer la «verdad» del simulador: solo sus sensores. La verdad se muestra aparte, rotulada, para comprobar.
- Cada fase tiene pruebas automáticas, y no se pasa a la siguiente si fallan.
- Nunca se maquilla un resultado. Si algo no funciona, se dice.

## 4. Fase 1: el diseño

La decisión de diseño más importante es la **zapata coaxial con la rueda**. En cada pie hay una suela que gira alrededor del eje de la rueda:

- **Hacia abajo**, es un pie plano de 16 cm y hace de tobillo.
- **Hacia arriba**, deja apoyar la rueda.

Un solo motor da el tobillo y el cambio de modo, sin piezas extra.

El resto del diseño:

- **Piernas de 5 grados de libertad.** Con solo 3 el robot no podría dar pasos laterales, ni girar andando, ni nivelar el pie.
- **Brazos de 4 grados de libertad.** El hombro gira sin límite gracias a un anillo rozante, que es lo que permite pasar los brazos al suelo.
- **Cuello de 2 grados de libertad.**
- **En total**, 24 actuadores y 15,46 kg.
- **Motores:** BLDC con reductora de baja relación, que aguantan golpes y permiten controlar el par.
- **ESP32-S3** como «cerebelo» de seguridad, independiente del ordenador de navegación.

## 5. Fase 2: modelo 3D, articulaciones y física

El robot se describe como datos: eslabones, masas, ejes y recorridos. De ahí salen la física, el dibujo y los cálculos que hace el propio robot. Usamos el motor de física Rapier a 480 pasos por segundo.

Su motor de articulaciones no limita el par. Por eso cada actuador tiene su propio driver, que calcula el par y lo aplica. Ese driver tiene:

- curva par–velocidad;
- encoder de 14 bits;
- inercia reflejada del rotor.

Resultados:

- el centro de masa del modelo coincide con el de la física a menos de 1 mm;
- ninguna articulación pasa de su par pico;
- de pie, las fuerzas de contacto suman el peso.

Encontramos dos problemas del motor físico y los corregimos:

1. **La fuerza de contacto salía a 1/8 del peso.** Había que multiplicarla por el número de iteraciones del solver.
2. **Los topes fallaban en recorridos de más de media vuelta.** Les pusimos un tope mecánico propio.

## 6. Fase 3: motores, ruedas, energía y terreno

Añadimos:

- calentamiento de los motores: desde 90 °C el driver recorta el par;
- una batería 6S de 8 Ah con su curva de tensión y su corte por tensión baja;
- una pista con hormigón, hielo, suelo mojado y una rampa de 10°.

Aquí aprendimos mucho de los fallos:

- **El robot casi no giraba.** Girando a derrape, como un tanque, giraba solo 4° en 3 s. Usamos las articulaciones del brazo y de la cadera para orientar las ruedas. Ahora gira 84° de los 86° pedidos con cuatro veces menos energía.
- **Saltaban falsas alarmas de deslizamiento en las curvas.** Cambiamos el estimador de movimiento por uno de mínimos cuadrados.
- **Un frenazo a 1,2 m/s lo ponía de morros.** Añadimos un antivuelco que limita la aceleración según dónde está el centro de masa. Ahora para en unos 0,7 s con las cuatro ruedas en el suelo.
- **Una prueba falló y no la maquillamos.** Con el antivuelco, las ruedas casi no patinaban y el control de tracción no tenía nada que hacer. La separamos en dos pruebas honestas:
  - con la rampa normal, el deslizamiento queda acotado;
  - con una orden brusca, el control de tracción baja el deslizamiento de 0,94 a 0,52 m/s y ahorra un 14 % de energía.

## 7. Fase 4: equilibrio de pie

Primero le dimos al robot sensores realistas:

- una IMU con ruido y con el sesgo de fábrica de un sensor barato;
- básculas en las zapatas.

Con eso estima su propia inclinación, con menos de 1° de error. Al arrancar, calibra el giróscopo estando quieto, como hace cualquier robot real.

El control se basa en el **capture point**: el punto del suelo donde tendría que apoyarse el robot para quedarse parado. El control funciona así:

- los tobillos llevan ese punto al centro del pie;
- las caderas mantienen el torso recto;
- si una fuerza le empuja de forma sostenida, se inclina contra ella;
- si detecta que va a caer, lo avisa y se agacha.

La primera versión falló de dos formas:

1. **Vibraba a alta frecuencia.** La velocidad del encoder sin filtrar metía ruido en el control.
2. **Oscilaba despacio.** El estimador se fiaba demasiado del acelerómetro y se equivocaba en 1–2 cm con el centro de masa.

Lo corregimos. También probamos una estrategia de cadera, doblar el torso para recuperarse. No mejoró nada, así que la quitamos.

Resultados medidos, con control frente a sin control:

| Prueba | Con control | Sin control |
|---|---|---|
| Fuerza que crece y se mantiene | 15 N | 5 N (el triple) |
| Golpe seco | 3,5–4 N·s, inclinándose menos de 3° | parecido, pero se balancea más del doble |

- **Rampa de 10°:** se sostiene sin que nadie le diga la pendiente.
- **Cambios de postura:** se agacha y levanta los brazos sin caerse.
- **Golpe de 8 N·s:** detecta el riesgo 0,8 s antes de caer.

La conclusión honesta: el golpe seco máximo lo pone el largo del pie, haya control o no. Para aguantar más hay que dar un paso, y eso llega con la locomoción.

## 8. Fase 5: equilibrio sobre dos ruedas

Con las zapatas giradas hacia arriba, Proteo apoya solo en las ruedas de los pies. Es un péndulo invertido: sin control se cae en menos de 3 s.

Sacamos el modelo del péndulo de los datos del propio robot: 14,8 kg de cuerpo con su centro de masa a 51 cm del eje. Con ese modelo probamos dos controladores, leyendo los mismos sensores:

- **LQR:** una realimentación de estado óptima. Las ganancias salen de resolver la ecuación de Riccati con el modelo.
- **PID en cascada:** el error de velocidad pide una inclinación, y la inclinación pide par a las ruedas. Las ganancias se ajustan a mano.

Resultados medidos:

| Prueba | LQR | PID |
|---|---|---|
| Error de velocidad a 1 m/s | 0,04 m/s | 0,24 m/s |
| Tiempo para parar desde 1 m/s | 1,9 s | 3,5 s, con vaivén |
| Energía estando quieto | 0,9 W | 2,6 W |
| Empujón máximo (delante / detrás) | 20 / 20 N·s | 20 / 20 N·s |

El LQR gana en precisión, frenada y consumo; en empujones quedan igual. Sobre ruedas aguanta golpes cinco veces mayores que de pie, porque las ruedas pueden ir a buscar el centro de masa y el pie no.

Aquí también hubo fallos que contar:

1. **El robot derivaba más de un metro sin que nadie lo moviera.** El giróscopo se calibraba mientras ya se equilibraba. Le pusimos un soporte de arranque: 0,6 s quieto mientras calibra, como un robot real en su caballete.
2. **Pasaba de largo la velocidad pedida.** El acelerómetro confundía la aceleración con inclinación. Le restamos la aceleración que miden las ruedas.
3. **Al frenar volvía marcha atrás medio metro.** Fijaba el punto de parada demasiado pronto. Ahora lo fija cuando el robot casi se ha parado.

## 9. Fase 6: de dos a cuatro ruedas, con la física

Proteo pasa de equilibrarse sobre dos ruedas a rodar sobre cuatro, usando los brazos como patas delanteras, y vuelve. No es una animación: cada articulación va a su ángulo con su par limitado, y el robot se sostiene o se cae según la física.

Cómo lo hace:

1. **Se pliega equilibrándose.** El torso se echa 75° hacia delante. Como el péndulo cambia de forma, las ganancias del LQR se recalculan diez veces por segundo.
2. **Baja los brazos** hasta que sus ruedas notan el suelo. Para eso pusimos básculas en las cuatro ruedas.
3. **Se apoya.** Apaga el equilibrio y cae unos milímetros sobre las manos. Las manos hacen de ancla y las piernas pasan atrás mientras sus ruedas ruedan lo justo.

Para volver, hace lo mismo al revés y enciende el equilibrio con el peso aún un poco sobre las manos.

En cuatro ruedas añadimos una **suspensión activa**. Cada esquina puede subir o bajar 3 cm moviendo su brazo o su pierna. Con la IMU nivela el cuerpo; con las básculas reparte el peso.

| Prueba | Sin suspensión | Con suspensión |
|---|---|---|
| Pendiente lateral de 8° | Cuerpo inclinado 8,1° | 0,5° |
| Una rueda sobre un bloque de 3 cm | Una rueda en el aire (1 N) | Las cuatro cargan, de 27 a 47 N |

Otros resultados:

- Ida y vuelta en unos 12 s.
- Nada más que las ruedas toca el suelo, y ningún motor pasa del 88 % de su par pico.
- Tras transformarse, conduce y frena en cuatro ruedas.

Esta fase fue la más difícil. La transformación costó más de una docena de intentos que fallaron: el robot volcaba hacia atrás, de morros o rebotaba. Cada fallo nos enseñó algo:

- un freno no sujeta si la rueda no tiene peso encima;
- para inclinarse, un robot sobre ruedas tiene que mover las ruedas hacia atrás;
- la ayuda de par de los motores debe seguir al reparto de peso real, no al previsto.

Y hay un resultado que no ocultamos. Al apoyarse, el peso va y viene entre brazos y piernas durante el primer segundo y medio. Una pareja de ruedas llega a descargarse 0,20 s. La prueba lo mide y pone el límite.

## 10. Fase 7: a cuatro patas, con pasos

Desde cuatro ruedas, Proteo puede andar. Las ruedas hacen de pies: las que apoyan quedan fijas y la del paso gira libre. Es un gateo estático, una pata cada vez:

1. el cuerpo se desplaza hasta que el centro de masa queda dentro del triángulo de las otras tres patas, con margen;
2. la pata sube 7 cm, avanza 8 cm y baja;
3. sigue bajando hasta que su báscula nota el suelo.

Ese tercer punto es lo que le permite subir un escalón cuya altura no conoce. Medimos que sobre ruedas no sube un escalón de 4 cm (la rueda mide 5,5 cm de radio). A cuatro patas, sí.

| Prueba | Resultado |
|---|---|
| Cabeceo del cuerpo andando | entre −77° y −73° (pedido: −75°) |
| Margen real del centro de masa dentro del apoyo | al menos 1,7 cm; siempre tres ruedas o más apoyadas |
| Escalón de 4 cm | Lo suben las cuatro ruedas, sin tocar con nada más |
| De ruedas a patas y vuelta | Funciona; luego conduce de nuevo |

Lo que más costó:

- **Sin la IMU, el cuerpo se iba levantando de morros**, de −75° a −56°. Ahora la IMU corrige la altura de cada pie que carga.
- **Al volver a ruedas, volcaba.** Las piernas se juntaban antes de levantar un brazo y el triángulo de apoyo quedaba demasiado estrecho. Ahora solo dan un paso las piernas, y al final.

Lo que no ocultamos:

- Anda despacio, a 1 cm/s.
- No gira andando.
- Con un escalón de 4,5 cm, la espinilla roza el borde.

## 11. Fase 8: sin cabeza, y saltos

Antes de saltar quitamos la cabeza. En una caída es lo primero que golpea, sube el centro de masa y no ayuda a moverse. Las cámaras van ahora empotradas en el torso, y la tapa superior lleva un parachoques de espuma. Repetimos las fases 1 a 7 con el robot nuevo y reajustamos lo que hizo falta. No todo mejoró: gira sobre sí mismo menos (41° en 3 s, antes 88°), y lo decimos.

El salto es una tabla de fases: agacharse, impulso, vuelo y aterrizaje. Las cuatro extremidades siguen la misma altura del cuerpo, y así este sube sin girar. Las células de carga deciden cuándo despega y cuándo toca el suelo.

| Prueba | Resultado |
|---|---|
| Salto en el sitio | 0,24 s de vuelo; el centro de masa sube 8,3 cm; cabeceo entre −79° y −73° |
| Caída desde 60 cm | La detecta (cargas y acelerómetro) y aterriza sin rebote ni golpes de cuerpo |
| La misma caída sin el controlador | Tampoco golpea, pero cabecea más (10,9° frente a 3,9°) y rebota |

Lo que no ocultamos:

- La mecánica aguanta casi sola, y el aterrizaje mejora poco.
- Solo salta en vertical.
- Probamos frenar antes de un borde y no funcionó: cuando las ruedas delanteras se descargan, el robot ya está cayendo. Hace falta un sensor que mire hacia delante (Fase 10).

## 12. Fase 9: levantarse solo

Si cae, Proteo se levanta solo y vuelve a cuatro ruedas. Con la IMU mira cómo ha quedado (boca abajo, boca arriba, de costado o del revés) y ejecuta una rutina de posturas para ese caso. Al terminar vuelve a mirar, hasta quedar en cuatro ruedas o agotar 5 intentos.

Antes hubo que hacer que los eslabones chocaran entre sí. Al hacerlo apareció un fallo de diseño: en cuatro ruedas, los muslos se metían dentro del torso. Lo resolvimos con una cintura estrecha y la batería de canto dentro de ella.

| Caso | De vuelta en cuatro ruedas |
|---|---|
| Boca abajo | 8,3 s |
| Boca arriba | 17,6 s |
| De costado | 9,4 y 11,4 s |
| Volcado por un golpe lateral | unos 22 s |

Lo que no ocultamos:

- Desde boca arriba no consiguió rodar de lado: la espalda es ancha y plana. Pusimos una aleta dorsal y tampoco sirvió. Ahora se sienta primero y cae ladeado.
- Es lento y solo se ha probado en llano.
- El cambio de torso movió la fuerza sostenida de la Fase 4: solo una inclinación de 5 cm aguanta 15 N en los dos sentidos. Está en el límite.

## 13. Fase 10: percepción 360°

Diez cámaras de profundidad en el torso: una en cada cara, como un cubo, y cuatro en las esquinas traseras para lo que tapan los brazos. Ven el 100 % del horizonte de pie, en dos ruedas y en cuatro. Los rayos se lanzan en la física, así que lo que está detrás de una pared, o detrás de un brazo, no se ve.

A bordo, el robot quita de la nube su propio cuerpo con los encoders, la nivela con la IMU y vigila el pasillo por el que va a pasar. Si hay un obstáculo, un hueco o suelo que no ve, frena a tiempo.

| Prueba | Con freno | Sin freno |
|---|---|---|
| Borde de una plataforma de 60 cm | Para a 3,1 cm del borde | Cae |
| Pared delante | Para a 9,7 cm | Choca |
| Caja detrás, marcha atrás | Para a 8,0 cm | — |

Lo que no ocultamos: solo frena en cuatro ruedas, para pero no esquiva, y no modela reflejos ni superficies negras. Con seis cámaras no bastaba: los brazos tapaban casi un tercio del horizonte.

## 14. Fase 11: modelo del mundo

Proteo ya no olvida lo que deja de ver. Con la odometría (las ruedas para el avance, la IMU para el rumbo) sabe dónde está. Lo que ven las cámaras se va acumulando en un mapa de celdas de 5 cm: suelo libre, obstáculo o hueco. El freno lee ese mapa: recuerda el suelo que queda bajo sus piernas y lo que ya dejó atrás.

| Prueba | Resultado |
|---|---|
| Odometría en 2,1 m con un giro | 4,3 cm de error (2,0 %) y 0,3° de rumbo |
| Mapa tras ir a una pared y volver a una caja | 139 de 139 obstáculos bien puestos; las caras de la pared y de la caja, cubiertas al 100 % |
| Franja ciega detrás | Sin memoria corta el paso; con memoria, no |

Lo que no ocultamos: el mapa es plano (no sirve en rampas), no olvida lo que se mueve fuera de la vista y la deriva se acumula hasta el SLAM de la Fase 13. Al girar en el sitio en cuatro ruedas giraba mucho menos de lo pedido. Un lazo con el giróscopo lo corrige, pero en el sitio no pasa de 0,35 rad/s sin descargar una rueda.

## 15. Fase 12: reconocer el terreno

El freno contaba siempre con frenar a 1,2 m/s². En hielo no se puede: a 1,2 m/s hacia un borde, el robot caía. Además, al arrancar las cuatro ruedas patinaban a la vez y nadie lo notaba: la odometría se equivocaba en 45 cm.

Ahora Proteo reconoce el material del suelo por el color de las cámaras, con exposición automática, luz y ruido simulados. Cada material tiene un modelo de color calibrado. Cada celda del mapa acumula votos, y si duda entre dos materiales, se queda con el agarre del peor. Con eso, las ruedas no aceleran más de lo que agarra el suelo, y el freno planifica con el peor agarre del camino.

| Prueba | Resultado |
|---|---|
| Franjas de cinco materiales | 100 % de celdas reconocidas; ninguna supone más agarre del que hay |
| Borde sobre hielo a 1,2 m/s | Para a 2,9 cm, con 1,2 cm de error de odometría (antes, 45 cm) |
| Borde sobre hormigón | Igual que sin reconocer: 2,2 cm |

Lo que no ocultamos: en la simulación cada material tiene un color fijo, así que es más fácil que en la realidad, donde una baldosa seca y una mojada se ven casi iguales. Medir el agarre con las propias ruedas queda pendiente.

## 16. Fase 13: SLAM y navegación

Hasta ahora el robot frenaba a tiempo, pero no iba a ningún sitio por sí mismo, y su odometría derivaba sin remedio. Ahora hace dos cosas nuevas:

- **SLAM.** Antes de añadir cada nube al mapa, la encaja con las paredes y cajas que ya tiene. Si encaja mejor un poco movida, corrige la odometría.
- **Navegación.** Planifica con A* sobre su mapa, apartándose de lo que vio lo que barre al girar, y sigue el camino con curvas de 70 cm de radio como mínimo. El freno por cámaras sigue debajo.

| Prueba | Resultado |
|---|---|
| Ir a un punto detrás de una caja que no ve al empezar | Llega en 19 s, a 10 cm, sin tocar nada |
| Dos vueltas a un círculo en una sala, 16 puntos | Con SLAM, error de odometría máximo de 11,8 cm; sin SLAM, 25,4 cm |

Lo que no ocultamos:

- En cuatro ruedas no puede girar cerrado: con 16 cm de radio vuelca, y en el sitio gira muy despacio. Por eso, en una sala pequeña con puntos junto a las paredes, maniobra mucho. En una prueba así volcó una vez y alcanzó 2 de 6 puntos.
- La ventaja del SLAM depende de la ruta: en línea recta la odometría ya acierta sola.
- Sin SLAM, la deriva coloca mal lo que vio antes y aparecen obstáculos fantasma.

## 17. Fase 14: una IA que elige el modo

Proteo puede cruzar un escalón de dos maneras. En ruedas es rápido, pero solo sube unos 2 cm, y solo si el suelo agarra. A cuatro patas sube hasta 4–5 cm, pero tarda un minuto y gasta mucha más energía. Ahora lo elige él.

1. Mide con sus cámaras la altura del escalón y el agarre del suelo.
2. Un modelo aprendido de 70 ensayos con la física predice, para cada modo, si cruzará, cuánto tardará y cuánta energía gastará.
3. Elige el modo con menor coste esperado: tiempo, energía y riesgo, con pesos según la prioridad.

| Prueba (30 terrenos que no vio al entrenar) | IA | Siempre ruedas | Siempre a cuatro patas |
|---|---|---|---|
| Cruza | 23 | 11 | 24 |
| Falla (golpe o atasco) | 2 | 19 | 6 |
| Tiempo total | 1.469 s | 299 s | 2.159 s |

Lo que no ocultamos:

- Es prudente de más: con escalones de 1,5 cm gatea donde las ruedas habrían cruzado.
- Dos veces eligió gatear donde la espinilla tocó el borde.
- El modelo es pequeño (dos rasgos, 70 ensayos) y solo compara dos modos.

## 18. Proteo v2: cuerpo todo terreno

Al ver la Fase 14 en marcha, el objetivo cambió. Proteo tiene que andar a cuatro patas por defecto, rodar donde el suelo cambia poco, escalar, saltar y aguantar en una montaña. Los brazos eran débiles: el codo pasaba de su par continuo solo con sostener el cuerpo.

No se empezó de cero. Se mejoró el mismo prototipo:
- motores más fuertes en codos y hombros;
- ruedas de 17 cm con neumático (antes 11 cm);
- motor de rueda de 9 N·m;
- tobillo más largo.

Después se repitieron todas las pruebas de las fases 1–14.

| | v1 | v2 |
|---|---|---|
| Escalón en ruedas (hormigón) | 2,5 cm | 4 cm |
| Escalones a cuatro patas con golpe (de 65) | 11 | 0 |
| IA: terrenos cruzados de 30 | 23 (2 golpes) | 30 (ninguno) |
| Masa | 15,0 kg | 17,6 kg |

Lo que empeoró, también medido: en hielo las ruedas suben menos (0,5 cm), el gateo va más justo de margen (0,8 cm) y el SLAM ya no divide por dos el error máximo de la odometría. El neumático todavía no se deforma en la simulación. Detalle en [v2-a-cuerpo-todo-terreno.md](v2-a-cuerpo-todo-terreno.md).

**Paso B, trote.** Las patas van por parejas en diagonal, con las ruedas de apoyo bloqueadas. En llano avanza a 0,3 m/s, unas 13 veces más rápido que el gateo, y gira. Se inclina 7° como mucho y vuelve a cuatro ruedas sin golpes. Marcha atrás todavía se desliza de lado. Detalle en [v2-b-trote.md](v2-b-trote.md).

**Paso C, cambio en marcha.** Pasa de rodar a trotar y de trotar a rodar sin frenar, hasta 0,35 m/s, en menos de 1 s. El cambio de postura se hace rodando sobre las cuatro ruedas, que es estable; el trote arranca ya a la velocidad que lleva. Detalle en [v2-c-cambio-en-marcha.md](v2-c-cambio-en-marcha.md).

**Paso D, cuestas.** Trotando cruza colinas de hasta 20° (antes solo 10°, y volcaba al bajar), y una ladera de 10°. Mide la pendiente con las dos diagonales apoyadas, inclina el torso con ella y va más despacio cuanto más empinado. Por el camino apareció y se arregló una deriva de la IMU al trotar (0,3°/s). Más de 20° o laderas de 15° todavía no. Detalle en [v2-d-cuestas.md](v2-d-cuestas.md).

**Equilibrio en curva.** Rodando a 1,2 m/s mientras giraba, un lado llegaba a quedarse con el 1 % del peso, y en una cuesta volcaba. Había dos causas, y ninguna era la fuerza centrífuga:
- La dirección daba saltitos. Ahora va filtrada.
- Las ruedas de las manos se cerraban hacia dentro metro a metro hasta llevar el hombro a su par de pico. Ahora el robot devuelve cada rueda bajo su hombro con la dirección.

Ahora, girando a 1,2 m/s, el lado más descargado lleva el 29 % del peso como poco. Va recto sin desviarse y da vueltas en una cuesta de 15° sin volcar, aunque ahí todavía va justo. Detalle en [v2-equilibrio-curvas.md](v2-equilibrio-curvas.md).

**Correr a cuatro patas.** El trote pasa de 0,3 a 0,84 m/s. Como un perro, cuanto más corre más corto es cada apoyo (de 0,3 a 0,2 s por medio ciclo). Si tropieza, la orden de velocidad no se separa de lo que miden las patas, y así llega corriendo a una colina de 15° y la cruza. La de 20° la cruza en 24 s en vez de 40. Pasa de trote a ruedas a 0,79 m/s sin frenar. De ruedas a trote todavía baja a 0,26 m/s, porque el cambio de postura solo es seguro a 0,3 m/s. A 0,8 m/s caderas y rodillas van cerca de su par de pico. Detalle en [v2-correr.md](v2-correr.md).

**Tres ruedas.** Levanta una mano o un pie y sigue rodando sobre las otras tres, también en marcha. Con una mano arriba, el centro de masa quedaba 10 cm fuera del triángulo. Como un perro de tres patas, antes recoloca con un paso cada rueda que lo necesita, con las otras tres apoyadas. Con una mano arriba va a 0,8 m/s girando; con un pie, a 1 m/s. Con un pie arriba las manos se iban abriendo hasta que un brazo cedía; ahora la dirección corrige cada una. Andar a tres patas se intentó y no funciona todavía: con solo dos apoyos durante el paso, el robot cae. Detalle en [v2-tres-ruedas.md](v2-tres-ruedas.md).

## 19. Cómo trabajamos

- Cada fase tiene sus pruebas automáticas. Hoy el proyecto tiene 319: pasan 317 y 2 están omitidas (una es la generación de los ensayos de la IA, que tarda minutos).
- Cada resultado se compara con una línea base: con control y sin control, girando con dirección y a derrape.
- Lo que mide el robot y lo que sabe el simulador están separados en el código. El controlador ni siquiera recibe la verdad.
- Las simulaciones son deterministas: el ruido usa una semilla, así que cualquiera puede repetir las pruebas y obtener lo mismo.
- Cada fase se documenta con sus resultados y sus limitaciones, y se publica en la web.

## 20. Limitaciones y siguiente paso

- **Golpes fuertes:** si vuelca, se levanta solo (Fase 9), pero tarda de 8 a 24 s. De pie sobre las zapatas aún no da pasos de recuperación.
- **Inclinación lateral:** los pies no tienen articulación para inclinarse de lado. De lado aguanta solo por la anchura de su base.
- **Fricción del simulador:** es la clásica de Coulomb. Patinar agarra igual que rodar, así que el control de tracción reduce el deslizamiento pero no puede ganar agarre.
- **Hardware:** todo está en simulación; no se ha probado en un robot físico.

- **Ruedas:** de dos a cuatro ruedas y vuelta ya es con la física. Pasar de bípedo sobre las zapatas a ruedas todavía no. Las transformaciones se han probado paradas y en suelo llano.
- **Al apoyarse en cuatro ruedas:** el peso oscila entre brazos y piernas durante el primer segundo y medio. Está medido y acotado, no resuelto.

- **A cuatro patas:** el gateo es lento (1–2 cm/s), pero cruza escalones de hasta 6 cm sin golpes. El trote corre a 0,84 m/s y gira, y cruza cuestas de hasta 20°; marcha atrás se desliza de lado.

- **Saltos:** solo en vertical, desde cuatro ruedas y parado. No detecta los bordes antes de llegar.

Antes de la mina va el plan todo terreno, por pasos:

1. ~~Cuerpo más fuerte y ruedas grandes~~ (hecho).
2. ~~Trote a cuatro patas~~ (hecho).
3. ~~Cambio de modo sin pararse~~ (hecho, entre ruedas y trote).
4. ~~Montaña~~ (hecho hasta 20° de cuesta y 10° de ladera).
5. ~~Correr a cuatro patas~~ (hecho, 0,84 m/s).
6. Tres patas: ~~rodar sobre tres ruedas con una pata levantada~~ (hecho). Andar, trotar o saltar sobre tres, pendiente: hace falta una marcha dinámica.
7. Que el robot decida solo cómo poner el cuerpo (rodar, trotar, gatear o tres patas) según lo que ve y lo que nota, y cambie en marcha, aprendido con ensayos físicos.
8. Saltos para escapar.

Sobre un solo pie queda para después, solo si hace falta.

La mina pasa a ser la última fase.

## 21. Cierre

El cambio de la araña a Proteo no fue abandonar el trabajo, sino aprender de él. Lo que aprendimos con la araña nos sirvió de base para Proteo:

- la física real;
- el firmware en cosimulación;
- separar los sensores de la verdad;
- probarlo todo.

Proteo avanza fase por fase. Cada cosa que hace está medida y cada cosa que no hace está escrita.

---

## Preguntas probables

**¿Por qué cambiaron de la araña a un humanoide?**
En suelo blando, los seis pies adaptativos se hundían y el cuerpo se inclinaba hasta 35°. Proteo combina ruedas para lo rápido y llano con piernas y brazos para lo difícil, y un solo motor por pie hace de tobillo y de cambio de modo.

**¿Cómo saben que el robot no «hace trampa» con datos del simulador?**
El controlador recibe un objeto con solo cuatro cosas: tiempo, encoders, IMU y células de carga. Las pruebas lo construyen así a propósito. La verdad del simulador solo se usa para medir y se muestra en un panel aparte.

**¿Por qué el control no aguanta más golpes que el robot rígido?**
Porque ese límite es físico. Si el capture point sale del pie, ningún par en el tobillo puede pararlo. Lo comprobamos con las cuentas (unos 4 N·s) y con las pruebas. Donde el control sí gana es en fuerzas sostenidas, pendientes, cambios de postura y estabilidad.

**¿Qué pasa si fallan las pruebas?**
Se investiga la causa y se corrige, o se cambia la prueba si medía otra cosa. En ese caso se explica en el documento de la fase, como pasó con el control de tracción.

**¿Es repetible?**
Sí. La física es determinista y el ruido de los sensores usa una semilla: dos ejecuciones iguales dan exactamente el mismo resultado, y hay una prueba que lo comprueba.
