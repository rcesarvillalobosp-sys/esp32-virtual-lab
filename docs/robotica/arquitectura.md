# Plataforma de robots autónomos todoterreno — Generación 1 (hexápodo)

Primera entrega:
1. auditoría del robot araña actual;
2. arquitectura propuesta, con su diagrama de módulos;
3. interfaces que hay que crear;
4. qué se conserva y qué cambia;
5. dependencias;
6. plan de desarrollo por fases.

La **Fase 1** está implementada en `src/robotics/` (ver el apartado 9).

---

## 1. Auditoría técnica

### 1.1 Arquitectura actual

| Archivo | Líneas | Qué hace |
|---|---|---|
| `src/robot/spider.ts` | 209 | Hardware (servos, patas, masas), cinemática directa e inversa, marcha en trípode, dos modos de marcha |
| `src/robot/world.ts` | 583 | Mundo de Rapier: pista fija, robot (19 cuerpos + 6 soportes), servos con par limitado, sensores (ojos, láser, IMU) y estado (`SpiderState`) |
| `src/robot/perception.ts` | 148 | Altura del terreno delante (`senseAhead`), memoria (`TerrainMemory`) y acercamiento activo (`Approach`) |
| `src/robot/controller.ts` | 173 | Reglas «Explorar» y el controlador con IA (`SpiderAI`) |
| `src/robot/ai.ts` + `aiModel.json` | 131 | Regresión logística por marcha, utilidad y decisión |
| `src/robot/trials.ts`, `bench.ts`, `train.test.ts` | 284 | Pruebas de entrenamiento, comparación y árbitro (`Judge`) |
| `src/robot/cosim.ts`, `cosimWorker.ts` | 220 | Cosimulación del firmware real con la física |
| `src/firmware/examplesRobot.ts` | 379 | Firmware Arduino C++ (`SPIDER_INO`) |
| `src/firmware/peripherals.ts` (parte) | ≈ 200 | PCA9685, MPU6050 y VL53L0X a nivel de registro |
| `src/ui/SpiderView.tsx` | 993 | Vista 3D y paneles |

### 1.2 Lo que funciona (comprobado con pruebas)

- **Física:** servos con par y velocidad reales, rozamiento por suelo, contactos y vuelcos (`spider.test.ts`).
- **Locomoción:**
  - cinemática inversa exacta (error < 1 µm);
  - marcha en trípode con vuelo en trapecio: anda a la velocidad pedida y gira;
  - dos marchas: normal (hasta ≈ 3,4 cm) y terreno difícil (≈ 4,6 cm).
- **Percepción con datos de a bordo:**
  - altura delante con el láser, el IMU y los ángulos mandados;
  - percepción activa y odometría del canto.
- **IA aprendida:** 120 pruebas, 92 % de aciertos en las reservadas. En obstáculos nuevos hace lo mejor posible en 13/13 (`ai.test.ts`).
- **Firmware real del ESP32 en cosimulación:** I2C a nivel de registro y PWM a 50 Hz. Hace lo mejor posible en 12/13 (`firmware.test.ts`).
- **La simulación es determinista:** la misma semilla da siempre el mismo resultado.

### 1.3 Problemas técnicos

| # | Problema | Dónde | Consecuencia |
|---|---|---|---|
| P1 | El vuelco se detecta con la orientación **real** del motor (`state.flipped`), no con el IMU | `controller.ts` | Información privilegiada en la toma de decisiones |
| P2 | `SpiderState` mezcla la verdad del simulador (poses, contactos, pieza de debajo) con las lecturas de los sensores | `world.ts` | Es fácil que un módulo use la verdad sin darse cuenta |
| P3 | La percepción calcula el plano de apoyo con la cinemática de **las patas** | `perception.ts` | No sirve para ruedas u orugas |
| P4 | La IA decide entre `GaitMode` del hexápodo | `ai.ts`, `controller.ts` | La decisión «cómo paso este obstáculo» no es reutilizable |
| P5 | El panel no distingue lo **medido** de la **verdad** del simulador (pies apoyados, pieza de debajo, inclinación) | `SpiderView.tsx` | Puede confundirse con lo que sabe el robot |
| P6 | La lógica de control está **dos veces**: TypeScript y C++ (firmware). Solo la comparación comprueba que coinciden | `controller.ts` / `SPIDER_INO` | Riesgo de que diverjan |
| P7 | La pista es fija y está escrita a mano. `surfaceAt(x)` deduce el suelo solo por la coordenada x | `world.ts` | No hay terrenos nuevos para evaluar |
| P8 | En los modos IA y reglas, la física corre en el hilo principal | `SpiderView.tsx` | Va lenta si se añaden sensores pesados (LiDAR) |
| P9 | `SpiderView.tsx` tiene 993 líneas, con la vista, el bucle y los paneles juntos | interfaz | Difícil de ampliar con más paneles |
| P10 | Al cruzar con terreno difícil se ignoran los ojos durante 10 s | `controller.ts`, firmware | Posible choque con una pared mientras cruza |

### 1.4 Limitaciones físicas (del modelo y del hardware)

- **Rapier:** cuerpos rígidos. No hay suelo granular, hundimiento ni deformación; hará falta un modelo propio aproximado (Fase 3).
- **El par se limita fijando el objetivo del motor** (Rapier 0.12 no permite limitar la fuerza). Es una aproximación: el amortiguamiento puede sumar algo de par.
- **Los MG90S** van al límite con el cuerpo alto. Ninguna marcha sube 6 cm.
- **Sensores:** 2 ultrasonidos (cono de 5 rayos), 1 láser de un rayo y un IMU de 6 ejes. No hay sensores de contacto en los pies, ni encoders, ni LiDAR. Con eso no se puede hacer SLAM.
- **Sin energía ni comunicación:** la batería solo cuenta como masa.
- **El ESP32** (520 KB de RAM) no puede guardar un mapa 3D ni planificar en él. El hardware real necesitará un «cerebro alto» o un ESP32-S3 con PSRAM.

### 1.5 Funcionalidad duplicada

- **Marcha, cinemática inversa, percepción y decisión:** en TypeScript y en C++. Es intencionado: el C++ es el firmware.
  - Con la nueva arquitectura, el firmware queda en los niveles 1–2 (control embebido y locomoción).
  - Los niveles 3–4 (navegación y misiones) van en el núcleo reutilizable y le mandarán órdenes de locomoción por un enlace (Fase 10).
- **Dos «árbitros» con la misma lógica:** `runTrial` (entrenamiento) y `Judge` (comparación).

### 1.6 Lo que hay que ampliar y lo que hay que crear

- **Ampliar:**
  - marchas (onda, ondulada, lateral, inversa, trepar);
  - sensores (contacto en los pies, más ToF, LiDAR);
  - terreno (procedural);
  - IA (más allá de elegir la marcha);
  - comparación.
- **Crear:**
  - contratos del núcleo;
  - plataforma y controlador de locomoción intercambiable;
  - fusión de sensores;
  - mapas (elevación, ocupación, transitabilidad);
  - SLAM y planificación;
  - exploración;
  - misiones;
  - energía y comunicaciones;
  - sensores ambientales.

---

## 2. Arquitectura propuesta

Dos grandes bloques, unidos por **contratos de datos**. El núcleo nunca importa nada del hexápodo.

```
            ┌───────────────────── NÚCLEO DE INTELIGENCIA (src/robotics/core) ─────────────────────┐
 Nivel 4    │  Misiones · exploración por fronteras · peligros · retorno a la base                │
 Nivel 3    │  Fusión de sensores · SLAM/localización · mapas (elevación, ocupación,               │
            │  transitabilidad) · clasificación de terreno · planificación global/local ·          │
            │  negociación de obstáculos (IA) · aprendizaje                                        │
            └──────────────▲───────────────────────────┬───────────────────────────────────────────┘
                           │ SensorFrame,              │ LocomotionCommand (velocidad, modo, postura)
                           │ LocomotionStatus,         │ Goal / Trajectory
                           │ RobotCapabilities         ▼
            ┌──────────────┴───────────── PLATAFORMA (src/robotics/platforms/*) ────────────────────┐
 Nivel 2    │  HexapodLocomotion (G1): marchas, cinemática, apoyos, equilibrio                       │
            │  HybridLocomotion (G2, futuro): ruedas/orugas + patas, cambio de modo, autorrescate    │
 Nivel 1    │  Sensores declarados (SensorSpec) · actuadores · firmware ESP32 (I2C, PWM)             │
            └──────────────▲───────────────────────────┬───────────────────────────────────────────┘
                           │ lecturas de sensores      │ ángulos de servo / pulsos PWM
            ┌──────────────┴───────────────────────────▼───────────────────────────────────────────┐
            │  MUNDO SIMULADO: Rapier + terreno + modelos de sensores (ruido, alcance, oclusión)    │
            │  Verdad del simulador (SimTruth): SOLO para entrenar, evaluar y dibujar la cámara 1    │
            └───────────────────────────────────────────────────────────────────────────────────────┘
```

Reglas de dependencia:
- `core` no importa nada de `platforms`, ni de `src/robot`, ni de Rapier.
- `platforms/hexapod` implementa los contratos del núcleo usando `src/robot`, que es el modelo físico existente.
- **La percepción recibe solo un `SensorFrame`.** `SimTruth` existe aparte y solo lo usan `bench`, `trials` y la vista, con su rótulo «verdad del simulador».
- **El firmware ESP32 se conserva.** En el modo «Firmware ESP32», el controlador es el programa C++, no el TypeScript.

## 3. Interfaces (contratos de datos)

Están en `src/robotics/core/contracts.ts`, documentadas:

| Contrato | Para qué |
|---|---|
| `SensorSpec` | Sensor declarado: tipo, montaje (posición y orientación en el cuerpo), campo de visión, alcance, resolución, frecuencia, ruido y zonas ciegas |
| `SensorFrame` | Lecturas con su instante y el sensor del que salen; nunca la verdad del simulador |
| `RobotCapabilities` | Lo que la plataforma declara que puede hacer: obstáculo y pendiente máximos, ancho mínimo, radio de giro, velocidades, desplazamiento lateral, carga, recuperación, consumo y modos de locomoción con su modelo de éxito |
| `LocomotionMode` | Un modo (por ejemplo «normal» o «terreno difícil»; en G2, «ruedas») con su altura de cuerpo, velocidad, esfuerzo y P(pasa \| altura) aprendida |
| `LocomotionCommand` | Lo que pide el núcleo: velocidad del cuerpo (vx, vy, giro), modo y postura |
| `LocomotionStatus` | Lo que devuelve la plataforma: modo activo, puntos de apoyo estimados en el marco del cuerpo, saturación, margen de estabilidad y fallos |
| `RobotPlatform` | Une sensores, locomoción y capacidades |
| `Diagnostic` | Avisos con nivel, subsistema y mensaje |
| `Goal`, `Trajectory`, `MapLayer` | Objetivos, trayectorias y capas de mapa (se usan desde la Fase 6) |

**Clave para G2:** la percepción ya no calcula el plano de apoyo con las patas. Lo pide a
`LocomotionStatus.support`: en el hexápodo son los pies apoyados y en un robot con orugas serán sus
puntos de contacto. Igualmente, la IA no elige `GaitMode`: elige entre los `LocomotionMode`
declarados en `RobotCapabilities`.

## 4. Qué se conserva

Todo lo que funciona:
- la física y los servos;
- la cinemática y las dos marchas;
- el firmware real y su cosimulación;
- el modelo entrenado y la comparación;
- la vista 3D y los paneles actuales;
- todas las pruebas.

El código de `src/robot/` sigue siendo el modelo físico del hexápodo. La Fase 1 le pone encima
la capa de plataforma y el núcleo, sin reescribirlo.

## 5. Cambios necesarios (Fase 1)

1. Contratos del núcleo (`src/robotics/core/contracts.ts`).
2. Separar la verdad de las lecturas: `hexapod/sensors.ts` construye el `SensorFrame` a partir del
   simulador, solo con modelos de sensor. `SimTruth` va aparte.
3. `HexapodLocomotion`, que implementa `LocomotionController`, y `HexapodPlatform`, que declara
   sensores y capacidades. Las capacidades salen del modelo entrenado y de las pruebas, no de
   números puestos a mano.
4. Percepción del núcleo (`core/perception/terrainAhead.ts`): la altura delante con `SensorFrame` +
   `LocomotionStatus.support`.
5. IA del núcleo (`core/decision/obstacle.ts`): negocia obstáculos con los `LocomotionMode`
   declarados. Detecta el vuelco con el IMU (corrige P1).
6. `SpiderAI` pasa a usar el núcleo a través de la plataforma, con el mismo comportamiento: la
   comparación debe dar **los mismos números**.
7. Interfaz:
   - separar «lo que mide el robot» de «verdad del simulador» (corrige P5);
   - panel de «Plataforma activa» con sus capacidades y diagnósticos.

## 6. Dependencias

- **Existentes:**
  - Rapier 0.12 (física);
  - three.js y React Three Fiber (3D);
  - Clang a WebAssembly (firmware);
  - Vitest (pruebas).
- **Nuevas en la Fase 1:** ninguna.
- **Más adelante (a valorar en su fase, con justificación):** ninguna librería de SLAM externa al
  principio. Cuadrícula de ocupación, ICP 2D, EKF y A*/D* Lite se implementan aquí, y así se
  pueden probar a fondo.

## 7. Plan de desarrollo

Cada fase acaba con pruebas automáticas y documentación antes de pasar a la siguiente.

| Fase | Contenido | Criterio de aceptación |
|---|---|---|
| **1 ✔** | Auditoría, contratos, plataforma hexápodo, percepción e IA del núcleo, separar verdad y lecturas | Mismas cifras de comparación que antes; el núcleo no importa nada del hexápodo (prueba) |
| **2 ✔** | Marchas onda, ondulada, lateral e inversa; contacto en los pies; deslizamiento; pérdida de apoyo; altura del cuerpo; elegir la marcha según el terreno — **hecha: [fase2-locomocion.md](fase2-locomocion.md)** | Cada marcha anda en la física; la elección mejora la comparación |
| 3 | Terreno procedural con semillas y dificultad; hundimiento, pérdida de tracción y piedras sueltas (modelos aproximados documentados) | Terrenos reproducibles; métricas por dificultad |
| 4 | Sensores configurables (ToF en abanico, LiDAR 2D/3D, contacto, encoders); nube de puntos; mapa de elevación | Datos coherentes con la geometría (pruebas contra la verdad del simulador) |
| 5 | Clasificación de terreno con datos de sensores (vibración del IMU, deslizamiento, hundimiento de los pies, rugosidad) y características (pendiente, rugosidad, riesgo) | Precisión en terrenos nuevos frente a la línea base |
| 6 | Mapa de transitabilidad (coste, riesgo, incertidumbre) | Elige rutas más seguras que la más corta en pruebas |
| 7 | Odometría + EKF con el IMU; ICP con LiDAR; cuadrícula de ocupación (SLAM 2D) | Error de localización y de mapa medidos contra la verdad |
| 8 | A* / D* Lite global, local reactivo, exploración por fronteras | % explorado, sin revisitas inútiles |
| 9 | Aprendizaje: terreno supervisado, refuerzo para la locomoción, anomalías | Mejor que las reglas en evaluación separada |
| 10 | Energía (batería, consumo por servo), comunicaciones (enlace núcleo ↔ ESP32), diagnóstico | Vuelve a la base antes de agotarse |
| 11 | Gases (CO, H₂S, O₂, CH₄, CO₂) con tiempo de respuesta, deriva y ruido; difusión y ventilación; mapas ambientales | Localiza fuentes en escenarios de mina (experimental) |
| 12 | Laboratorio de evaluación completo (entrenamiento, validación, evaluación) | Informe comparable entre controladores |

## 8. Limitaciones conocidas que se mantienen

- Física de cuerpos rígidos: el suelo granular será un modelo aproximado, no una simulación de partículas.
- La aplicación minera es experimental: el hardware real necesitaría certificación ATEX y protección.
- El firmware y el núcleo en TypeScript son dos implementaciones. Solo la comparación comprueba
  que coinciden.

## 9. Fase 1: implementación

Ver `src/robotics/README.md` (interfaces) y las pruebas `src/robotics/**/*.test.ts`.
