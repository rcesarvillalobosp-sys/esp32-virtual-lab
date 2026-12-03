# src/robotics — plataforma de robots autónomos

Arquitectura, auditoría y plan: [docs/robotica/arquitectura.md](../../docs/robotica/arquitectura.md).

```
src/robotics/
  core/                      Núcleo de inteligencia: NO sabe qué robot es
    contracts.ts             Contratos de datos (sensores, lecturas, capacidades, locomoción…)
    perception/
      terrainAhead.ts        Altura del terreno delante, memoria y acercamiento activo
    decision/
      obstacle.ts            Negociación de obstáculos: elegir modo o rodear
    locomotion/
      stability.ts           Margen de estabilidad estática (apoyos + IMU), para cualquier plataforma
    core.test.ts             Independencia del núcleo + plataforma de ruedas de juguete
  platforms/
    hexapod/platform.ts      Hexápodo G1: sensores, lecturas, apoyos, capacidades, locomoción
    hexapod/supervisor.ts    Supervisor de locomoción: acantilados, bordes, recuperación, patrón automático
```

## Reglas

1. **`core/` no importa** nada de `platforms/`, ni de `src/robot/`, ni del motor físico. Solo
   `three` para matemáticas. Lo comprueba `core.test.ts`.
2. **La percepción solo recibe un `SensorFrame`**, que sale de los modelos de sensor, con su ruido
   y su alcance. La verdad del simulador (`simTruth`) es para evaluar y para la cámara.
3. **Las capacidades llevan su fuente** (`Capability.source`). Si un valor no se ha medido, es
   `null` con su motivo.
4. **Una plataforma nueva** (la G2 híbrida) implementa `RobotPlatform` y declara sus
   `LocomotionMode`. El núcleo no cambia.

## Interfaces

### Sensores
- **`SensorSpec`:**
  - id, tipo y rol (`ground-ahead`, `obstacle-left`, `attitude`…);
  - modelo comercial;
  - montaje (posición y dirección en el cuerpo);
  - campo de visión, alcance, resolución, frecuencia, ruido y zonas ciegas.
- **`SensorReading`:** `range`, `attitude`, `imu-raw`, `contact` o `scalar`, con el sensor y el
  instante.
- **`SensorFrame`:** las lecturas de un instante.

### Locomoción
- **`LocomotionMode`:** id, altura del cuerpo, velocidad de crucero, `success(alturaVista)`
  aprendido y esfuerzo medido.
- **`RobotCapabilities`:** obstáculo y pendiente máximos, ancho de paso, radio de giro,
  velocidad, desplazamiento lateral, carga, recuperación de vuelcos, consumo, alcance delantero y
  modos. Cada valor lleva su fuente.
- **`LocomotionCommand`:** `vx`, `vy`, `turn` y `mode`.
- **`LocomotionStatus`:** modo, apoyos estimados (con el radio del pie o la rueda) y fallos.
- **`LocomotionController`:** `capabilities()`, `command(cmd)` y `status()`.
- **`RobotPlatform`:** id, sensores, `read()` y `locomotion`.

### Resto
- **`Diagnostic`:** nivel, subsistema y mensaje.
- **`Goal`, `Trajectory` y `MapLayer`:** definidos para las fases 6–8; aún sin uso.

## Núcleo

### perception/terrainAhead.ts
- `senseAhead(frame, sensores, estado)` → `{ height, ahead }`: la altura del terreno en el punto
  del sensor de suelo sobre el plano de apoyo, girada con la actitud del IMU.
- `tiltOf(frame, sensores)`: la inclinación según el IMU.
- `rangeOf`, `attitudeOf` y `sensorWithRole`: para leer sensores por su rol.
- `TerrainMemory`: el máximo de lo visto en una ventana de tiempo, con una mediana de 3.
- `Approach(config)`: avanzar, mirar con postura alta y decidir a `decideAt` del canto (que se
  lleva por odometría).

### decision/obstacle.ts
- `chooseMode(capacidades, alturaVista, cfg)`: la utilidad de cada modo es
  P(pasa) − peso · esfuerzo; la de rodear es fija.
- `ObstacleNegotiator(sensores, capacidades, cfg).step(frame, estado)`: devuelve la orden, el
  motivo, la etapa y la última decisión. Para si el IMU detecta un vuelco y gira ante lo que ven
  los sensores de obstáculos.

## Hexápodo G1 (platforms/hexapod/platform.ts)

- `HEXAPOD_SENSORS`: los 2 HC-SR04, el VL53L0X y el MPU6050, con su montaje real.
- `hexapodFrame(estado)`: las lecturas de esos sensores.
- `hexapodSupport(fase, órdenes)` y `hexapodStatus(...)`: los pies apoyados según el propio robot
  (cinemática con los ángulos mandados).
- `hexapodCapabilities(modelo)`: las capacidades con su fuente, y los modos «normal» y «terreno
  difícil» con el modelo aprendido.
- `hexapodNegotiatorConfig(capacidades)`: la configuración entrenada y comparada. Decide 3 cm
  antes de que lleguen los pies delanteros.
- `HexapodLocomotion`: el controlador de locomoción; avisa si se le pide un modo desconocido o
  desplazamiento lateral.
- `simTruth(estado)`: la verdad del simulador, aparte.

## Quién lo usa

- `src/robot/perception.ts` y `src/robot/controller.ts` (`SpiderAI`) son adaptadores sobre el
  núcleo, con la interfaz de antes. Los usan el entrenamiento, la comparación y la vista.
- El firmware del ESP32 (C++) sigue siendo una implementación aparte, de los niveles 1–2. El
  enlace núcleo ↔ firmware llega en la Fase 10.
