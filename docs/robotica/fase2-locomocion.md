# Fase 2 — Locomoción avanzada del hexápodo

Parte de la [arquitectura de la plataforma](arquitectura.md).

Todo se mide en la física (Rapier) y se comprueba en `src/robot/locomotion.test.ts`. Con los
ajustes por defecto (trípode, sin pies adaptativos ni supervisor) el robot se comporta
**exactamente igual** que antes de esta fase: la comparación de la IA da las mismas cifras.

## Qué hay

| Pieza | Archivo | Nivel |
|---|---|---|
| Patrones de marcha (trípode, ondulada, onda), marcha atrás, lateral y giro sobre sí mismo | `src/robot/spider.ts` | 2 (plataforma) |
| Microinterruptores en los pies (6 sensores de contacto declarados) | `world.ts` (`footSwitches`), `platform.ts` | 1 |
| Pies adaptativos: cada pata busca el suelo | `src/robot/legs.ts` | 2 |
| Evitación de choques entre patas vecinas | `world.ts` (`avoidLimbCollisions`) | 2 |
| Margen de estabilidad estática | `src/robotics/core/locomotion/stability.ts` | **núcleo** (sirve para ruedas) |
| Supervisor: reflejo de acantilado y de borde, recuperación, deslizamiento en giro, patrón automático | `src/robotics/platforms/hexapod/supervisor.ts` | 2 |

### Patrones de marcha

| Patrón | Apoyadas | Ciclo | Velocidad recomendada | Medido en 5 s: adelante · atrás · lateral · giro |
|---|---|---|---|---|
| Trípode | 3 (duty 1/2) | 0,8 s | 8 cm/s | 45 cm · −45 cm · 33 cm · 171° |
| Ondulada (ripple) | 4 (duty 2/3) | 1,0 s | 6 cm/s | 35 cm · −35 cm · 25 cm · 168° |
| Onda (wave) | 5 (duty 5/6) | 1,5 s | 4 cm/s | 25 cm · −24 cm · 17 cm · 177° |

- Cada pata pasa una fracción `duty` del ciclo apoyada y despega en su instante `swingStart`.
- Con más patas apoyadas, cada pie empuja más tiempo: el ciclo se alarga para que el paso quepa
  en el alcance, y la velocidad se limita.
- La marcha atrás y la lateral salen de la misma marcha: el pie recorre el sentido contrario.
  Convención: `vy > 0` es hacia la derecha (+z).
- **En llano**, el margen de estabilidad de los tres patrones es parecido (7–8,5 cm), porque el
  trípode ya rodea bien el centro de masas. La ventaja de la onda es tener más pies apoyados:
  se nota en pendientes y en terreno irregular.

### Pies adaptativos (`LegAdaptation`)

- **Bajando en el aire:** si el interruptor se cierra antes de tiempo, la pata «aterriza» ahí
  (una piedra o un escalón de subida). Solo cuenta si de verdad despegó: al arrancar desde parado,
  un pie «en vuelo» con el arco a cero sigue tocando el suelo.
- **Al empezar el apoyo sin contacto** (un hueco o un escalón de bajada): baja a 30 cm/s hasta
  encontrar suelo o llegar a 4 cm. Si llega al límite sin tocar durante 0,06 s, es una **pérdida
  de apoyo**.
- **Alturas relativas:** se resta poco a poco la media de las patas que tocan suelo. Así el
  cuerpo sigue al terreno.

Errores encontrados al medir, y corregidos:
1. **El interruptor «tocaba» antes de tiempo** porque contaban los contactos que Rapier predice
   a distancia. Ahora solo cuentan los que el solver está resolviendo. El error acumulaba 3,5 cm
   de suelo falso y el cuerpo bajaba 2,5 cm.
2. **Al arrancar a andar**, las patas «en vuelo» con el arco a cero creían aterrizar 3,4 cm más
   arriba.
3. **El recentrado tiraba de las patas que buscaban suelo** y no las dejaba llegar al límite.

### Supervisor (`LocomotionSupervisor`)

Va entre el controlador (núcleo, reglas o teclado) y la marcha, a 20 Hz y con datos de a bordo.

- **Reflejo de acantilado** (primera capa): el láser de suelo ve delante un desnivel de más de
  3,5 cm hacia abajo, más de lo que baja una pata, y no deja avanzar en ese sentido durante 3 s.
- **Reflejo de borde** (segunda capa): si una pata del lado hacia el que avanza pierde el apoyo,
  retrocede 1,2 s con la onda.
  - Un pie puede engañar al interruptor apoyándose en la **cara vertical** de un borde. Se vio
    en la física, y por eso la primera capa es el láser.
- **Recuperación de estabilidad:** se dispara si la inclinación del IMU supera 20°, o si el
  margen es negativo durante 0,3 s con al menos 3 pies tocando.
  - Al recuperarse: para, baja el cuerpo 1,5 cm, abre las patas 1,5 cm y usa la onda hasta
    llevar 1 s estable (menos de 8° y margen de más de 2 cm).
  - Si viene de perder el apoyo, se aleja despacio.
- **Deslizamiento en giros:** aviso si el giro medido por el IMU es menos del 40 % del pedido
  durante más de 1 s. El deslizamiento hacia delante necesita medir la velocidad sobre el suelo:
  llega en la Fase 7 (odometría visual o con LiDAR).
- **Patrón automático:**

  | Patrón | Cuándo |
  |---|---|
  | Onda | pendiente > 10°, margen < 3 cm, pérdida de apoyo reciente o rugosidad > 1,2 cm |
  | Ondulada | pendiente > 5°, margen < 5 cm o rugosidad > 0,6 cm |
  | Trípode | en otro caso |

  Pasa a uno más estable en el acto y a uno más rápido tras 2 s. Rugosidad = σ de la altura
  que ve el láser en los últimos 2 s.

Las reglas y umbrales están escritos a mano; la Fase 9 los aprenderá con datos.

## Comparación todoterreno

Pidiendo «adelante» a 8 cm/s. **Base:** trípode sin adaptación ni supervisor (lo de antes).
**Completa:** patrón automático, pies adaptativos y supervisor.

| Escenario | Base | Completa |
|---|---|---|
| Llano (6 s) | 47 cm, máx. 1°, media 0,3° | **igual**: no cuesta nada en llano |
| Acantilado de 7 cm | **se cae** | **se para antes del borde** (máx. 5°) |
| Rampa de 10° arriba | máx. 10°, media 5,4° | **máx. 7°, media 3,6°** |
| Piedras de la alfombra | máx. 5° | **máx. 3°** |
| Escalón de 3 cm hacia la grava | 46 cm, media 4,1° | 36 cm, media 4,7°: **no mejora** |
| Escalón de 3 cm, solo la onda: sin y con adaptación | media 4,6° | **media 1,2°** |

## Limitaciones conocidas

- **Sin sensores de par:** los MG90S no informan de su par ni de su ángulo, así que la saturación
  de servos no se puede detectar a bordo. El panel la enseña como verdad del simulador. Una
  medida de corriente del bus de los servos (INA219) va en la Fase 10.
- **Interruptores ideales:** sin rebote ni retardo.
- **Margen estático:** el centro de masas se toma en el centro del cuerpo. Ni el margen ni el
  modelo tienen en cuenta la dinámica: un trípode andando rápido no es estático.
- **Trepado:** «terreno difícil» más los pies adaptativos. No hay una marcha de trepar con apoyo
  del cuerpo.
- **Firmware:** el del ESP32 sigue con la marcha en trípode. Llevarle los nuevos patrones y los
  pies adaptativos es trabajo de la Fase 10 (enlace núcleo ↔ firmware).
- **Vuelcos:** el robot **no se levanta** solo (capacidad `selfRighting: false`). Es una de las
  razones de la generación 2.

## En la vista

- **Controles:**
  - «Patrón»: automático, trípode, ondulada u onda;
  - «Pies adaptativos y reflejos»: activado por defecto;
  - Q y E en manual para ir de lado.
- **Nuevo punto de partida:** «Sobre una plataforma de 7 cm (acantilado)».
- **Panel «Locomoción»:**
  - patrón y por qué;
  - estado del supervisor;
  - margen de estabilidad;
  - inclinación del IMU;
  - rugosidad;
  - giro medido frente al pedido;
  - por pata: fase, interruptor, suelo bajo el pie o «SIN APOYO»;
  - diagnósticos.
