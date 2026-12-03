# Proteo v2: correr a cuatro patas

Lo que se pidió: que la arquitectura del robot permita moverse articulado y deprisa, correr a cuatro y a tres patas, y decidir según el entorno si frena las ruedas para trotar o las suelta para rodar. Este es el primer paso: correr a cuatro patas.

Código:
- `src/proteo/trot.ts`: `TROT_PARAMS` (`halfFast`, `vSlow`, `vFast`, `vMax`, `dec`, `lag`), medio ciclo variable y frenado al tropezar.
- `src/proteo/transform.ts`: el cambio a trote se acepta hasta 0,8 m/s.

Pruebas: `src/proteo/v2e-correr.test.ts`. Además se ajustaron `v2c-cambio-en-marcha.test.ts` y `v2d-cuestas.test.ts`.

---

## 1. Qué cambia

**Paso más rápido cuanto más corre.** Como un perro, al correr no alarga solo la zancada, también acorta el tiempo de cada apoyo:
- Hasta 0,4 m/s, cada medio ciclo dura 0,3 s, como antes.
- A 0,8 m/s dura 0,2 s.
- Entre medias va en proporción. El valor se fija al empezar cada medio ciclo, para que un paso no cambie de duración a mitad.

**Frena más fuerte de lo que acelera.** Sube a 0,3 m/s² y baja a 0,8 m/s².

**Si tropieza, el plan no sigue corriendo sin él.** La orden de velocidad no puede pasar más de 0,15 m/s de lo que miden las patas (odometría de las patas apoyadas). Los dos primeros medios ciclos no se aplica, porque la odometría aún no vale. Es lo que le deja llegar corriendo a una cuesta: al dar con la rampa el cuerpo se frena, la orden baja con él y no se vuelca hacia delante.

## 2. Medido

| Caso | Antes | Ahora |
|---|---|---|
| Velocidad en llano, pidiendo 0,8 m/s | 0,3 m/s como mucho | 0,84 m/s, con un 0,5 % de muestras al par límite |
| Girando a −0,4 rad/s corriendo | — | gira sin tocar el suelo con el cuerpo |
| Frenar desde 0,8 m/s | — | parado en menos de 2 s |
| Llegar corriendo a una colina de 15° | volcaba al dar con la rampa | la cruza (x = 8,1 m a los 18 s; acaba en 7,9) |
| Colina de 20° | ~40 s en cruzarla | 24 s |
| De trote a ruedas en marcha | hasta 0,35 m/s | a 0,79 m/s, sin frenar |
| De ruedas a trote en marcha | hasta 0,35 m/s | se acepta a 0,8 m/s, pero baja a 0,26 m/s y a los 3 s vuelve a 0,78 |

La velocidad real va un 17 % por encima de la pedida. Eso ya pasaba antes a 0,3 m/s; viene de la odometría de las patas, que mide algo menos de lo que avanza.

## 3. Lo que se probó y no funcionó

- **Sin frenar al tropezar.** En la colina de 15° a 0,8 m/s volcaba en cuanto los pies daban con la rampa: el plan seguía pidiendo 0,8 m/s con el cuerpo ya frenado.
- **Margen de 0,25 m/s en vez de 0,15.** Se quedaba parado al pie de la rampa.
- **Cambio de postura de ruedas a trote más deprisa (0,4 y 0,5 m/s).** El torso tocaba el suelo. Se deja en 0,3 m/s; por eso el bache al pasar de ruedas a trote.
- **Aplicar el frenado al tropezar más tarde, o filtrar más la odometría de las patas.** No quitaban el bache, y el filtro empeoraba las cuestas. Se quitaron.
- **Ensanchar el apoyo trasero al correr.** No se hizo: en 9 m a 0,8 m/s se desvía 1 cm de lado.

## 4. Lo que queda

- A 0,8 m/s las caderas y rodillas van cerca de su par de pico (33 N·m). Pidiendo más, llega a 0,88 m/s y no pasa de ahí. Para correr más hace falta otra marcha (galope o saltos) o actuadores más fuertes.
- El bache al pasar de ruedas a trote corriendo: el cambio de postura todavía se hace a 0,3 m/s.
- Marcha atrás sigue deslizándose de lado, como en el paso B.

Siguiente paso del plan: correr y rodar a tres patas, y después que el robot elija solo entre rodar, trotar, gatear o ir a tres patas según el terreno.
