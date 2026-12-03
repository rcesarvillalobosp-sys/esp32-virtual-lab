# Proteo — Fase 7: modo articulado, a cuatro patas y con pasos

> **Cuerpo v2.** Esta fase se hizo con el cuerpo v1. Con el v2 (ruedas de 17 cm, brazos más fuertes) se repitieron sus pruebas y algunos números cambiaron: ver [v2-a-cuerpo-todo-terreno.md](v2-a-cuerpo-todo-terreno.md).

Diseño en `fase1-diseno.md`. Código en `src/proteo/`. Vista: «Ejemplos» → «Proteo» → situación «En el suelo» o «Escalón de 4 cm», postura «Cuatro ruedas». El botón «Andar a cuatro patas» pasa al gateo; «Volver a rodar», a cuatro ruedas. Con ↑ avanza y con ↓ retrocede.

## Qué hay

| Archivo | Interfaz | Qué hace |
|---|---|---|
| `limbik.ts` | `limbIK(rueda, objetivo, orientación, semilla)`, `wheelPose` | Cinemática inversa numérica de cada extremidad: cuatro juntas para tres coordenadas. La que sobra mantiene horizontal el eje de la rueda. Unos 0,5 ms por extremidad |
| `crawl.ts` | `Crawl`: `control`, `setStance`, `leave`, `dir`, `info`; `FOUR_OFFSETS`, `WALK_OFFSETS`, `CRAWL_PARAMS` | Gateo estáticamente estable, a bordo. Lee encoders, la orientación estimada y las células de carga de las ruedas |
| `transform.ts` | `ProteoModes`: etapa `andar`, `toWalk(t)`, `toWheels()`, `crawl`, `loads` | El mismo controlador de la Fase 6, con la etapa nueva. Usa un solo estimador de orientación |

## Cómo anda

Las cuatro ruedas hacen de pies. Las que apoyan quedan fijas en el suelo y la del paso gira libre. Para fijarlas, cada junta de rueda descuenta el giro de su eslabón alrededor del eje: es lo mismo que en la Fase 6, pero ahora el giro se saca en 3D, separando giro y torsión.

Se mueve una pata cada vez: pie izquierdo, mano izquierda, pie derecho y mano derecha. Cada paso tiene cinco fases:

1. **Desplazar** (0,8 s). El cuerpo se mueve hasta que el centro de masa queda dentro del triángulo de las otras tres patas, con 3,5 cm de margen. Se mueve lo mínimo: va al punto del triángulo encogido más cercano a donde estaría el centro de masa sin moverse. Mientras tanto, la pata que se va a levantar se descarga poco a poco.
2. **Paso** (1 s). La pata sube 7 cm, avanza 8 cm y baja.
3. **Buscar**. Si la pata aún no nota el suelo, sigue bajando a 5 cm/s, hasta 4 cm por debajo de lo previsto. Toca cuando su célula de carga pasa de 15 N.
4. **Cargar** (0,3 s). La pata recupera su parte del peso.
5. **Quieto**. Empieza el paso siguiente.

El plan guarda dónde está cada pie y el cuerpo. Las juntas salen de la cinemática inversa, 60 veces por segundo. Además, cada junta recibe el par que necesita para sostener su parte del peso (Jᵀ·F). Ese reparto sale del plan: la mínima norma que cumple fuerzas y momentos. Los pares se calculan con lo medido (encoders y orientación estimada), como en la Fase 6.

Tres detalles hicieron falta para que funcionara:

- **Nivel con la IMU.** Si el torso no está a −75°, el plan tiene mal la altura de algún pie: el suelo no es el previsto, o un pie bajó buscándolo. Cada pie que carga pasa poco a poco a la altura a la que está de verdad respecto al cuerpo. Un pie de apoyo sin carga no se sube, porque eso lo alejaría más del suelo; baja despacio hasta tocar. Ningún pie se aleja más de 5 cm de su altura de referencia.
- **El centro de masa se mueve con las extremidades.** Al desplazar el cuerpo 8 cm, brazos y piernas cambian de forma y el centro de masa se mueve respecto al torso. El desplazamiento se calcula con las juntas que tendrá al final, en tres iteraciones.
- **Postura de gateo.** El cuerpo va 3 cm más bajo que en cuatro ruedas y las piernas, más abiertas: a ±15 cm en vez de ±7,5. Así los brazos llegan más lejos y el triángulo de apoyo de cada brazo tiene margen.

### El escalón

Al bajar, el pie no supone la altura del suelo: baja hasta que nota apoyo. Así sube un escalón que no conoce, siempre que la pata se levante más que el escalón.

Si un pie toca más alto que de donde salió, puede haber caído en el borde. Entonces se levanta 1,5 cm y pisa 4 cm más adentro, si llega.

### Las zapatas

En cuatro ruedas, las zapatas van guardadas en el tope de su junta (+200°). Con la pierna inclinada, ahí no llegan a apuntar al cielo: la suela, de 16 cm, queda a unos 5 cm del suelo y rozaba el escalón.

Para andar, cada zapata gira a la otra mitad de su recorrido (≈ −118°) y apunta arriba. Al cruzar pasa por abajo, así que solo gira con su pierna en el aire. Ese paso se levanta 3 cm más.

### Entrar y salir

Para entrar, `toWalk` solo se acepta parado en cuatro ruedas y con la IMU calibrada. Los pies van a la postura de gateo con cuatro pasos en el sitio.

Para salir, `toWheels` acaba el ciclo sin avanzar. Después solo dan un paso las piernas: van a su sitio de cuatro ruedas, más juntas, y en el aire guardan su zapata. Los brazos ya están donde van. Al terminar, el robot vuelve a la etapa «cuatro», con la suspensión y la conducción de la Fase 6.

## Resultados medidos (`src/proteo/fase7.test.ts`, 11 pruebas)

**En llano.** Una sola simulación de 56 s: pasa a andar al 1 s, avanza desde los 10 s, pide volver a ruedas a los 40 s y conduce 2 s.

| Prueba | Resultado |
|---|---|
| Etapas | cuatro → andar (1,0 s) → cuatro (48,7 s): 8,7 s después de pedirlo |
| Avance andando | unos 8 cm por ciclo de cuatro pasos, de unos 8 s: 1 cm/s |
| Cabeceo del torso andando | entre −77,4° y −73,2° |
| Alabeo andando | menos de 2,6° |
| Margen real del centro de masa en el polígono de las ruedas que tocan | al menos 1,7 cm; nunca menos de tres ruedas apoyadas |
| Toca el suelo algo que no sea una rueda | Nunca |
| Par más alto respecto al pico de su motor | 79 % |
| Tras volver a cuatro ruedas | Conduce de nuevo a 0,3 m/s |
| Pedirlo calibrando la IMU | Lo rechaza |

**Escalón de 4 cm** (la rueda mide 5,5 cm de radio):

| Prueba | Resultado |
|---|---|
| En cuatro ruedas, empujando 10 s a 0,3 m/s | No lo sube: las cuatro ruedas siguen abajo |
| A cuatro patas, 82 s | Lo sube con las cuatro ruedas, sin tocar con nada más. Margen mínimo 1,7 cm, par máximo 70 % (con cabeza; sin cabeza el margen pedido sube a 4 cm, ver fase8-saltos.md) |

Con las ruedas, Proteo sube 2 cm, pero no 3 cm (lo medimos a 0,3 y 0,6 m/s).

**Cinemática inversa.** Pone cada rueda en su sitio de cuatro ruedas y de gateo con menos de 3 mm de error. No llega a 0: mantener el eje horizontal se lleva hasta unos 2 mm. Andando, el error es de 1–2,5 mm.

**Reglas.** `crawl.ts`, `limbik.ts` y `transform.ts` no leen la verdad del simulador (la prueba busca en su código), y la simulación es determinista.

## Lo que falló por el camino

1. **Los destinos de los pies medidos desde el cuerpo desplazado: el robot retrocedía.** El cuerpo se aparta para equilibrarse, y los pies iban a su sitio respecto a ese cuerpo apartado. Ahora se miden desde un cuerpo «nominal» que avanza un paso por ciclo.
2. **Sin nivel con la IMU, el torso se levantaba de morros: de −75° a −56° en 40 s.** Cada pie que bajaba buscando el suelo dejaba en el plan una altura que no era la real. Con el lazo de nivel, el cabeceo queda en ±2,5°.
3. **El margen previsto era la mitad del pedido** (1,5 cm de los 3,5 cm) al levantar un brazo. El desplazamiento se calculaba con el centro de masa de antes, pero al moverse el cuerpo, las extremidades cambian de forma. Ahora se calcula con las juntas del final.
4. **El nivel subía un pie que no tocaba el suelo**, sin fin, hasta que el brazo no llegaba (la cinemática inversa fallaba por 10 cm). Ahora solo nivelan los pies que cargan, y con tope.
5. **Los brazos no llegaban** cuando el cuerpo se apartaba 8 cm y el pie iba 8 cm por delante. Bajar el cuerpo 3 cm les da más alcance.
6. **La zapata rozaba el escalón** (arriba).
7. **La espinilla rozaba el borde de un escalón de 4,5 cm.** La rodilla va por delante de la rueda, y la espinilla queda cruzada sobre el borde. Con 4 cm no toca. Por eso la prueba usa 4 cm.
8. **Una rueda caía justo en el borde** (con el centro 8 mm dentro) y su motor llegaba al par pico. Es la regla de pisar más adentro.
9. **Al volver a ruedas, el robot volcaba.** Al principio se movían las cuatro patas: con las piernas ya juntas, el triángulo de apoyo al levantar un brazo era demasiado estrecho. Además, la zapata guardada con la pierna aún doblada tocaba el suelo. Ahora solo pisan las piernas, y al final.
10. **La zapata llegaba al par pico al girar** (a 800°/s). Gira a 500°/s.

## Limitaciones conocidas

- **Lento.** Unos 1 cm/s. Es un gateo estático: una pata cada vez, con el cuerpo parado sobre tres apoyos. Un trote (dos patas a la vez, equilibrio dinámico) iría más rápido, y no está hecho.
- **Recto.** Avanza y retrocede, pero no gira andando: para girar, vuelve a ruedas. Hacia atrás se ha probado en una simulación de 40 s (−0,27 m, sin tocar con nada más que las ruedas), pero no hay prueba automática.
- **Escalones de hasta 4 cm.** Con más, la espinilla roza el borde. La pata sube 7 cm.
- **Bajar escalones** no se ha probado. La búsqueda del suelo baja como mucho 4 cm por debajo de lo previsto.
- **Margen real menor que el pedido.** Se piden 3,5 cm y se miden 1,7 cm. La diferencia viene de lo que cede cada junta y de lo que se mueve el cuerpo.
- **Solo en hormigón y en llano**, más el escalón. No se ha probado en pendiente ni en suelo blando.
- **Los terrenos de las pruebas** son del banco de ensayo, no órdenes al robot.
