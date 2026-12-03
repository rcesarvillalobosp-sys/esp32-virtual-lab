# Proteo — Fase 2: modelo 3D, articulaciones y actuadores

> **Actualización (Fase 8):** Proteo ya no tiene cabeza ni cuello. Las cámaras van empotradas en el frente del torso, y la tapa de arriba lleva un parachoques de espuma. Ahora tiene 22 juntas y pesa 14,91 kg (15,01 kg desde la Fase 9, con la cintura nueva y la aleta: [fase9-levantarse.md](fase9-levantarse.md)). Este documento describe el diseño original; los cambios y los reajustes están en [fase8-saltos.md](fase8-saltos.md).

Diseño en `fase1-diseno.md`. Código en `src/proteo/`. Vista en `src/ui/ProteoView.tsx` (menú «Ejemplos» → «Proteo»).

## Qué hay

| Archivo | Interfaz | Qué hace |
|---|---|---|
| `model.ts` | `LINKS`, `JOINTS`, `ACTUATORS`, `forwardKinematics(base, q)`, `centerOfMass(poses)`, `lowestPoint(q, att)`, `clampJoint` | Modelo mecánico como datos: 21 eslabones, 24 juntas (20 articulaciones y 4 ruedas), masas, recorridos y clase de motor. Sin motor físico |
| `actuators.ts` | `ActuatorCommand {q, dq, tau, kp, kd}`, `driverStep`, `torqueLimit`, `clampTorque` | Driver en modo impedancia, curva par–velocidad, encoder de 14 bits con velocidad derivada y filtrada, corriente |
| `sim.ts` | `new ProteoSim({q, attitude, rig})`, `command(id, cmd)`, `holdPose(q)`, `step()`, `state()` | Mundo de Rapier a 1/480 s. Pares aplicados por el driver. Armadura. Topes. Fuerzas de contacto. Banco con grúa. Verdad separada en `truth` |
| `poses.ts` | `STAND`, `CROUCH`, `fourWheels(pitch)`, `legIK` | Posturas calculadas con la cinemática |

## Resultados medidos (`src/proteo/proteo.test.ts`, 12 pruebas)

| Prueba | Resultado |
|---|---|
| Masa: modelo frente a Rapier | 15,46 kg en los dos |
| Centro de masa: modelo (encoders) frente a Rapier | Diferencia < 1 mm (0,04 mm en la vista) |
| Seguir 11 ángulos a la vez en el banco | Todos a < 2,5° en 2 s. Ningún paso supera el par pico |
| Topes | La rodilla empujada con 30 N·m contra su tope no pasa de +2° (+1° de margen). La zapata pedida a 99 rad se queda en su tope de 200° |
| Hombro continuo | Más de 2 vueltas en 3 s. El encoder cuenta las vueltas (error ≤ media resolución) |
| Rueda en el aire con 10 N·m pedidos | Satura en la curva y se queda por debajo de 50 rad/s. Cerca del vacío da < 20 % del par |
| De pie en el suelo, 3 s | Apoya solo en las zapatas. Las fuerzas suman el peso ±10 %. Inclinación < 1° |
| Agachado (rodillas a −69°), 3 s | Rodillas con 8–9 N·m, por debajo de su par continuo (12 N·m) |
| Cuatro ruedas, 3 s | Apoya en las 4 ruedas (≈ 45 N cada brazo, ≈ 30 N cada pierna). Ni gira ni se desplaza. Todos los motores por debajo de su par continuo |
| Determinismo | Dos ejecuciones dan exactamente el mismo resultado |

Velocidad: 2 s de simulación tardan ≈ 1,5 s en Node. En el navegador va al 100 % del tiempo real, y la vista lo indica si baja.

## Dos hallazgos de esta fase

1. **Fuerza de contacto en Rapier 0.12.** El impulso que da `contactImpulse` es el del último subpaso. La fuerza es impulso × `numSolverIterations` / paso. Sin ese factor, de pie se medía 1/8 del peso (19 N en vez de 152 N). Ahora suma el peso, y está comprobado en las pruebas.
2. **Topes de más de media vuelta.** Rapier mide el ángulo de la junta en (−π, π]. Con un recorrido de ±200° el tope frenaba la zapata en 160°. Las juntas de más de media vuelta llevan un tope mecánico propio (muelle de 500 N·m/rad con amortiguador). Las demás usan los topes de Rapier.

## Limitaciones conocidas

- **Sin control de equilibrio.** En el suelo, el robot solo se sostiene en posturas estáticamente estables. Las transiciones entre posturas con equilibrio son las fases 4–6.
- **Orientación del torso de la simulación.** El centro de masa «a bordo» usa los encoders y el modelo, pero la orientación del torso sale todavía de la simulación. La IMU con ruido llega en la Fase 4.
- **Sin autocolisiones** entre extremidades (Fase 9).
- **Armadura aproximada:** se suma a la inercia del eslabón hijo en el eje de la junta, no relativa al padre.
- **Suelo:** solo llano de hormigón (μ 0,8). El terreno variado y el modelo de rueda con deslizamiento son de la Fase 3.
- **Motores:** sin temperatura ni energía todavía (Fase 3).
