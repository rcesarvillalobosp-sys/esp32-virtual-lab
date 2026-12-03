# Proteo — Fase 4: equilibrio de pie

Diseño en `fase1-diseno.md` (apartado 6). Código en `src/proteo/`. Vista: «Ejemplos» → «Proteo» → situación «En el suelo», posturas «De pie», «Agachado» o «Brazos arriba».

## Qué hay

| Archivo | Interfaz | Qué hace |
|---|---|---|
| `sim.ts` | `state().imu`, `state().loads`, `sensors()`, `push(link, J)`, `setExternalForce(link, F)`, opciones `seed` y `ground` | IMU del torso muestreada en cada paso (480 Hz): giróscopo y acelerómetro con sesgo fijo y ruido blanco (clase MEMS de consumo: 0,003 rad/s y 0,03 m/s² por muestra; sesgos de hasta 0,6 °/s y 0,05 m/s²). Células de carga de las zapatas con 1 N de ruido. Ruido con semilla (determinista). Empujón (impulso) y fuerza sostenida sobre un eslabón para los ensayos |
| `estimator.ts` | `AttitudeEstimator`: `update(imu, dt)`, `q`, `bias`, `omega` | Filtro complementario de Mahony: integra el giróscopo y corrige con la gravedad que mide el acelerómetro (solo si mide ≈ g). Al arrancar calibra el sesgo del giróscopo con el robot quieto (0,5 s) |
| `balance.ts` | `BalanceController`: `sense(s)`, `control(sim, s, dt)`, `setPosture(q, secs)`, `info` | Equilibrio de pie. Recibe un `Sensors` (tiempo, encoders, IMU, células de carga): no puede leer la verdad del simulador |

## Cómo se sostiene

1. **Estado a bordo.** Orientación del torso con el estimador. Centro de masa con el modelo y los encoders, relativo al centro de las suelas apoyadas. Su velocidad, con la cinemática y las velocidades de los encoders y del giróscopo (filtradas: el encoder de 14 bits derivado a 480 Hz salta de 0,18 en 0,18 rad/s).
2. **Capture point** ξ = c + ċ/ω₀ (ω₀ = √(g/h)). Ley: p* = ξ + k·(ξ − ξref), con una integral pequeña que quita el error fijo.
3. **Tobillos (zapatas) por par.** Cada zapata apoyada da τ = −F·(p* − tobillo), con F de su célula de carga. p* se recorta a la suela, con 1,2 cm de margen.
4. **Torso recto con las caderas**: par = Kp·θ + Kd·θ̇ con la IMU. Además, las dos caderas se mantienen iguales entre sí.
5. **Fuerza sostenida.** En equilibrio el centro de presiones está bajo el centro de masa. Si se queda desplazado (filtrado, τ = 0,3 s), es que algo empuja. El centro de masa pedido se mueve al otro lado, hasta 5 cm (6 cm con cabeza): el robot se inclina contra la fuerza.
6. **Riesgo de caída.** Se declara cuando el capture point sale más de 3 cm de la suela, o el torso pasa de 34° de cabeceo o de 20° de alabeo. Entonces lo avisa y, si el riesgo es hacia delante o hacia detrás, se agacha (baja el centro de masa). De lado no: sin cabeza, agacharse de lado aguantaba menos que no hacerlo (4,5 frente a 5,5 N·s).

El resto de juntas siguen la postura pedida con su lazo de posición. Las posturas cambian con una interpolación de los objetivos, y el equilibrio corrige mientras tanto.

## Resultados medidos (`src/proteo/fase4.test.ts`, 10 pruebas)

«Sin control» es el robot con cada junta sujeta en su ángulo (lazo de posición, como en la Fase 2). Se considera caído si el torso pasa de 30° o toca el suelo algo que no sea una zapata.

| Prueba | Con control | Sin control |
|---|---|---|
| Estimador, 8 s de pie | Error de inclinación < 1° (en la vista, ≈ 0,3°) | El giróscopo quieto no lee 0 (sesgo): integrado sin más, derivaría |
| De pie 10 s | Centro de masa a < 1,5 cm del centro de los pies. Torso < 2°. Todos los motores bajo su par continuo | — |
| Empujón seco en el torso, hacia delante | 3,5 N·s | 3,5 N·s |
| Empujón seco, hacia atrás | 4 N·s | 3,5 N·s |
| Empujón de 3,5 N·s: inclinación máxima | < 3° (los pies siguen planos) | Más del doble (la zapata se levanta y el robot se balancea ≈ 9°) |
| Fuerza en el torso que crece en 1 s y se mantiene 2 s | 15 N hacia delante y hacia atrás | 5 N |
| Al quitar esa fuerza (12 N) | Vuelve a ponerse sobre los pies (< 1,5 cm) | — |
| Empujón lateral | 6 N·s (5,5 sin cabeza) | 6 N·s (5,5 sin cabeza) |
| Rampa de 10°, subiendo y bajando | Se sostiene sin saber la pendiente (los tobillos van por par, no por ángulo). Centro de masa < 2 cm, torso < 3° | — |
| Agacharse en 1,5 s, brazos al frente, volver | Centro de masa estimado < 3 cm del centro del pie durante todo el cambio. Ningún motor pasa de su par pico | — |
| Empujón de 8 N·s | Riesgo detectado a 0,03 s del golpe, 0,8 s antes de que el torso pase de 20°. Se agacha | — |
| Determinismo | Igual en dos ejecuciones | — |

## Lo que no funcionó (y se quitó)

**Estrategia de cadera.** Se probó convertir en giro del torso el centro de presiones que no cabe en la suela, de dos formas: inclinando el torso pedido y dando par directo de cadera. Con este torso, ninguna aumentó el empujón máximo, y con ganancias altas tiraba al robot. No está en el código.

## Hallazgos de esta fase

1. **El límite de los empujones secos es el del pie.** Un empujón lo absorbe el pie si el capture point no sale de la suela: v ≤ (8 cm − margen)·ω₀ ≈ 0,28 m/s, unos 4 N·s para 15,5 kg. Un robot rígido tiene casi el mismo límite. El control gana en otras cosas: no se balancea, vuelve al centro y aguanta fuerzas sostenidas, pendientes y cambios de postura. Para empujones mayores hace falta dar un paso (Fase 7).
2. **Un estimador demasiado confiado en el acelerómetro desestabiliza.** Con kp = 1,5 los vaivenes del cuerpo inclinaban la gravedad estimada más de 1°. Eso basta para que el centro de masa estimado se aleje 1–2 cm del real y el robot oscile lento. Se bajó a kp = 0,5 y se calibra el sesgo del giróscopo al arrancar.
3. **Las velocidades de los encoders hay que filtrarlas.** Sin filtro, el ruido de cuantización hacía vibrar caderas y tobillos a alta frecuencia.

## Limitaciones conocidas

- **Sin paso de recuperación** (Fase 7). Un empujón que saca el capture point del pie lo tira; el robot solo lo detecta y se agacha.
- **Sin alabeo de tobillo.** Con los dos pies planos, de lado el robot es rígido y aguanta por su base (23 cm). El control solo mantiene el torso nivelado.
- **Guiñada sin observar.** Sin magnetómetro ni visión deriva despacio (no afecta al equilibrio).
- **Sin modelo de contacto del pie flexible.** Rapier da la suela rígida; un pie real con goma se comporta algo distinto en el borde.
- **La perturbación de ensayo** (empujón, fuerza) la aplica el banco de pruebas al cuerpo del torso. No es una orden al robot: la interfaz no cambia su estado de otra forma.
