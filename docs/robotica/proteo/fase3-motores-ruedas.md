# Proteo — Fase 3: motores, ruedas, energía y terreno

Diseño en `fase1-diseno.md`, mecánica en `fase2-mecanica.md`. Código en `src/proteo/`. Vista: «Ejemplos» → «Proteo» → situación «Pista de pruebas».

## Qué hay

| Archivo | Interfaz | Qué hace |
|---|---|---|
| `power.ts` | `electric(cls)`, `thermalFactor(temp)`, `Battery`, `BASE_POWER` | Modelo eléctrico y térmico de cada motor (P = τ·ω + I²·R, I = τ/(kt·N); térmico de primer orden con la Rth que lleva el par continuo a 100 °C). Batería 6S 8 Ah NMC con curva de tensión en vacío, resistencia interna de 0,05 Ω y corte a 3,0 V/celda. Consumo fijo de 26,6 W (ordenador, ESP32, drivers) |
| `actuators.ts` | `driverStep(st, a, q, ω, dt, el, speedScale)`, `torqueLimit(..., speedScale, thermal)` | El driver de la Fase 2 ahora: velocidad en vacío proporcional a la tensión de la batería, recorte del par pico hacia el continuo entre 90 y 100 °C, límite de par por orden (`tauMax`), potencia y temperatura |
| `terrain.ts` | `SURFACES`, `testTrack()` | Superficies con su μ (hormigón 0,8, madera 0,55, metal 0,45, mojado 0,3, hielo 0,1). Pista con tres carriles: hielo + mojado, rampa de 10° y μ partido (un lado en hielo) |
| `sim.ts` | `ProteoSim({terrain, soc})`, `state().battery`, `state().truth.wheels` | Terreno con su μ, batería en cada paso (con corte del BMS: sin tensión, motores libres), verdad de cada rueda (superficie, velocidad del buje y de la llanta, deslizamiento) separada de lo medido |
| `wheels.ts` | `WheelDrive`: `drive(v, giro)`, `brake()`, `release()`, `update(sim, s, dt)` | Conducción en cuatro ruedas con solo datos de a bordo: dirección, estimación del movimiento, detección de deslizamiento, control de tracción, antivuelco y freno |

## Cómo conduce

- **Dirección con las juntas.** En cuatro ruedas, la rotación humeral (brazos) y el alabeo de cadera (piernas) quedan casi verticales: orientan las ruedas. Cada 20 ms se resuelve con la cinemática (Newton) el ángulo que deja cada rueda mirando hacia la velocidad que le toca a su punto. Derrapar (ruedas rectas, velocidades distintas a cada lado) giraba 4° en 3 s porque la vía trasera es estrecha.
- **Movimiento estimado sin la verdad.** Avance v y giro ω por mínimos cuadrados con la velocidad de cada rueda y su posición y rumbo (cinemática + encoders). Con 3 o más ruedas apoyadas se descarta la peor. Las estimaciones tienen límites físicos de cambio (8 m/s², 20 rad/s²).
- **Deslizamiento.** Una rueda desliza si su velocidad se aparta de la esperada (con v y ω estimados) más de 0,05 + 0,1·|v| m/s.
- **Control de tracción.** A la rueda que desliza se le baja el par máximo al 60 % del que da en ese momento (70 % antes de quitar la cabeza) (nunca por debajo del 10 % del pico). Se recupera en 0,5 s.
- **Antivuelco.** La aceleración, la frenada y la aceleración lateral se limitan con el centro de masa (modelo + encoders) y las ruedas apoyadas: a ≤ 0,4·g·d/h. Con menos de 3 ruedas apoyadas, 0,3 m/s².
- **Freno.** Decelera con el límite antivuelco y, parado, cada rueda sujeta su posición con el motor.

## Resultados medidos (`src/proteo/fase3.test.ts`, 12 pruebas)

| Prueba | Resultado |
|---|---|
| Motor G con su par continuo, 50 min | El bobinado tiende a 100 °C y no lo pasa. Parado, la potencia es I²·R |
| Motor a 100 °C | El driver solo deja el par continuo |
| Batería a 200 W hasta el corte | Entrega 140–180 Wh (nominal ≈ 178 Wh) y corta por tensión baja |
| Reposo en cuatro ruedas | Consumo fijo + < 40 W. Ningún motor sube más de 2 °C. Autonomía en reposo ≈ 4 h |
| Recto a 1 m/s, 3 s | Velocidad real 0,93–1,05 m/s. La estimada difiere < 0,05 m/s. Guiñada < 3° |
| Curva a 0,5 m/s y 0,5 rad/s, 3 s | Gira 84° de 86° pedidos. ω estimado ±0,05. Derrapando gira < 35° y gasta más del doble (4 veces en la medida) |
| Giro sobre sí mismo a 1 rad/s, 3 s | Gira > 35° (≈ 45° sin cabeza, tras los arreglos de las fases 11 y 13; con cabeza eran ≈ 88°: las ruedas de los brazos cargan menos) sin moverse más de 30 cm |
| Rampa de 10° | Sube. Frenado en la rampa no se mueve ni 1 cm en 2 s. Con las ruedas libres vuelve a caer |
| Freno desde 1,2 m/s | Para en < 1 s (≈ 0,7 s). Las 4 ruedas apoyadas en todo momento (las traseras ≥ 9 N). Inclinación < 5° |
| Hielo con la rampa antivuelco | Deslizamiento máximo < 0,7 m/s (medido 0,61) y avanza más de 2 m |
| Hielo con una orden brusca (rampa apagada) | Sin control de tracción, el deslizamiento llega a 0,94 m/s. Con él, 0,52 m/s y un 14 % menos de energía |
| Determinismo | Dos ejecuciones dan exactamente lo mismo |

## Hallazgos de esta fase

1. **Un frenazo lo volcaba.** A 1,2 m/s, frenar de golpe ponía al robot de morros (visto en la vista 3D). Con el antivuelco al 60 % del límite, las ruedas traseras aún bajaban a 1–9 N; al 40 % se quedan apoyadas.
2. **La rampa antivuelco casi siempre evita el patinazo.** Con la aceleración limitada (≈ 2,5 m/s²), el control de tracción apenas tiene trabajo, incluso en hielo. Solo actúa con órdenes bruscas, y por eso su prueba apaga la rampa.

## Limitaciones conocidas

- **Fricción de Coulomb.** Rapier no tiene curva μ–deslizamiento: patinar no da menos agarre que rodar. El control de tracción reduce el deslizamiento y la energía, pero no puede ganar tracción.
- **Sin IMU todavía.** Si las cuatro ruedas deslizan igual (hielo uniforme), la estimación con solo las ruedas no lo ve: necesita un acelerómetro. En hielo con la rampa, el deslizamiento real llega a 0,61 m/s sin que se detecte. La IMU llega en la Fase 4.
- **Orientación del torso de la simulación** (como en la Fase 2) para el centro de masa a bordo.
- **Giro sobre sí mismo lento.** (Fase 11: un lazo con el giróscopo hace que siga lo pedido hasta 0,35 rad/s y recorta lo que pase de ahí. Con el lazo, derrapando gira el 58 % de lo que gira con dirección.) El alabeo de cadera solo orienta las ruedas de los pies unos grados. En el sitio gira a ≈ 0,5 rad/s cuando se pide 1 rad/s, con ≈ 400 W.
- **Sin control de equilibrio.** La conducción en cuatro ruedas es estáticamente estable. Las dos ruedas (péndulo invertido) son la Fase 5.
