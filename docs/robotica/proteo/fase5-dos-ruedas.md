# Proteo — Fase 5: equilibrio sobre dos ruedas

Diseño en `fase1-diseno.md`. Código en `src/proteo/`. Vista: «Ejemplos» → «Proteo» → situación «En el suelo», postura «Dos ruedas». El selector «Controlador» cambia entre LQR y PID en vivo.

## Qué hay

| Archivo | Interfaz | Qué hace |
|---|---|---|
| `poses.ts` | `TWO_WHEELS` | Postura de pie con las zapatas giradas 180°: apoya solo en las ruedas de los pies |
| `sim.ts` | opción `holdUntil` | Soporte de arranque: sujeta el torso al mundo hasta ese instante. La IMU calibra el giróscopo con el robot quieto, como un robot real en su caballete |
| `twowheels.ts` | `pendulumModel(q)`, `linearModel(m)`, `lqr(m, Q, R, dt)` | Modelo del péndulo invertido con ruedas, sacado del modelo del robot (masas y formas), su linealización y la ganancia LQR (ecuación de Riccati discreta iterada) |
| `twowheels.ts` | `TwoWheelBalance`: `sense(s)`, `control(sim, s, dt)`, `mode`, `v`, `turn`, `info` | Equilibrio, avance y giro. Recibe un `Sensors` (tiempo, encoders, IMU, células de carga), igual que el de la Fase 4 |

## El modelo

Es un péndulo invertido sobre un eje con ruedas. Datos sacados del modelo del robot en la postura de dos ruedas:

| Dato | Valor |
|---|---|
| Masa del cuerpo (todo menos las dos ruedas de los pies) | 14,76 kg |
| Masa de las dos ruedas | 0,70 kg |
| Inercia de las ruedas con el rotor reflejado | 0,0051 kg·m² |
| Distancia del eje al centro de masa | 0,508 m |
| Inercia del cuerpo en cabeceo | 0,538 kg·m² |

Estado [x, v, θ, θ̇]: avance del eje, su velocidad, inclinación del centro de masa respecto a la vertical y su velocidad. Entrada: par total de las ruedas. El polo inestable sale de unos 4 rad/s: sin control, una inclinación se duplica en unos 0,17 s.

## Cómo se sostiene

1. **Estado a bordo.**
   - La orientación del torso sale del estimador de la Fase 4.
   - La inclinación θ sale de la cinemática con los encoders: la recta del eje de las ruedas al centro de masa del cuerpo.
   - El avance sale de las ruedas: ángulo de la junta más el cabeceo de la espinilla, por el radio.
   - Al acelerómetro se le quita la aceleración de avance (medida por las ruedas). Si no, al acelerar el estimador creería que el robot se inclina.
2. **LQR.** τ = −K·(estado − referencia), con pesos Q = diag(2, 4, 200, 4) y R = 1 a 240 Hz. K ≈ [−1,3, −3,2, −30,5, −5,2]. Un integrador pequeño de la posición quita el error fijo.
3. **PID en cascada.** El error de velocidad pide una inclinación (PI más un término de posición). Un PD de la inclinación da el par.
4. **Giro.** Un PI de la velocidad de guiñada (giróscopo) da par diferencial entre las dos ruedas.
5. **Referencias.**
   - La velocidad pedida sube y baja con aceleración limitada (1,5 m/s²).
   - Conduciendo, se sigue la velocidad; la posición de referencia acompaña al robot.
   - Al parar, la referencia sigue al robot mientras frena y se fija cuando su velocidad baja de 8 cm/s. Desde ahí sujeta su sitio: un empujón lo devuelve.
6. **Límites.** Par de rueda ±4 N·m por motor (8 N·m entre las dos), con la curva par–velocidad del driver. Las piernas y los brazos sujetan la postura con su lazo de posición.

## Resultados medidos (`src/proteo/fase5.test.ts`, 8 pruebas)

Todas las pruebas arrancan en el soporte (0,6 s), se sueltan con 1,7° de inclinación y usan la misma semilla de ruido. Se considera caído si toca el suelo algo que no sea una rueda o el torso pasa de 35°.

| Prueba | LQR | PID |
|---|---|---|
| Sin control | Se cae en menos de 3 s | Igual |
| En su sitio 10 s | Inclinación < 3°; se aleja como mucho 21 cm del punto de suelta | Inclinación < 3°; se aleja 31 cm |
| Par medio de cada rueda, quieto | 0,08 N·m | 0,17 N·m |
| Potencia de los motores, quieto | 0,9 W | 2,6 W |
| Error medio de velocidad a 1 m/s | 0,04 m/s | 0,24 m/s |
| Tiempo hasta parar desde 1 m/s (\|v\| < 0,15 m/s y se queda) | 1,9 s | 3,5 s, con un vaivén de ±0,18 m/s |
| Empujón seco en el torso, hacia delante | 20 N·s | 20 N·s |
| Empujón seco, hacia atrás | 20 N·s | 20 N·s |
| Giro sobre sí mismo, 1 rad/s durante 3 s | Entre 2,4 y 3,4 rad, sin alejarse 40 cm | — |
| Ningún motor pasa de su par pico | Sí | Sí |
| Determinismo | Igual en dos ejecuciones | — |

Los empujones se probaron en 5, 10, 15, 18, 20, 25 y 30 N·s. Ninguno de los dos aguanta 25 N·s.

Sobre dos ruedas aguanta unas cinco veces más que de pie (4 N·s, Fase 4): las ruedas pueden ir a buscar el centro de masa, el pie no.

## LQR frente a PID

- **El LQR gana en casi todo.** Sigue mejor la velocidad, frena antes y sin vaivén, se aleja menos de su sitio y gasta tres veces menos energía quieto. Usa a la vez las cuatro variables del estado con pesos calculados del modelo.
- **En empujones quedan igual:** 20 N·s hacia los dos lados.
- **El PID se ajustó a mano.** Con las primeras ganancias (kv 0,12, ki 0,06) se caía con 20 N·s hacia delante. Se bajaron a kv 0,08 y ki 0,04.
- **El vaivén del PID al parar** viene del integrador de velocidad. Lo que acumula al conducir lo deshace despacio después.

## Nota de la Fase 6

Al revisar la IMU en la Fase 6 apareció un fallo del simulador: su primera lectura, antes del primer paso, suponía el robot recto. Con la lectura corregida, las cifras de esta tabla cambiaron un poco: el LQR sigue mejor la velocidad (0,04 frente a 0,08 m/s), el PID algo peor (0,24 frente a 0,19) y el PID aguanta ya 20 N·s hacia atrás (antes 18). La tabla tiene las cifras nuevas. El umbral de deriva del PID en la prueba es de 40 cm (mide 31); el del LQR sigue en 30 cm.

## Lo que falló por el camino

1. **Derivaba hasta 1,4 m sin moverse.** El giróscopo se calibraba mientras el robot ya se equilibraba, así que el sesgo quedaba mal. Se añadió el soporte de arranque: 0,6 s quieto, sin lazo, y el origen del avance se fija al soltarlo.
2. **Pasaba de largo la velocidad pedida** (1,5 m/s para 1). Al conducir perseguía una posición que se quedaba atrás, y el acelerómetro confundía aceleración con inclinación. Se arregló siguiendo solo la velocidad mientras conduce y quitando la aceleración de avance al acelerómetro.
3. **Al frenar volvía marcha atrás medio metro.** La posición se fijaba cuando la orden llegaba a cero, pero el robot aún rodaba. Ahora se fija cuando el robot casi se ha parado.
4. **Se pasaba en los giros.** La integral del PI de guiñada era demasiado alta (1,5). Se bajó a 0,6.

## Limitaciones conocidas

- **Transformación.** En esta fase se arrancaba ya en dos ruedas. El paso de dos a cuatro ruedas y vuelta llegó en la Fase 6 (`fase6-cuatro-ruedas.md`); de bípedo sobre las zapatas a ruedas sigue pendiente.
- **Suelo llano.** No se ha probado en rampa ni en hielo sobre dos ruedas.
- **Guiñada sin observar.** Sin magnetómetro ni visión, el rumbo deriva despacio.
- **La IMU no está calibrada de fábrica.** Por eso el robot necesita su soporte al arrancar. Un robot real también lo necesita, o un arranque desde de pie.
- **Perturbaciones de ensayo.** El empujón y la fuerza los aplica el banco de pruebas al cuerpo del torso. No son órdenes al robot.
