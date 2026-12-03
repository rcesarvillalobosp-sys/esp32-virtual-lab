# Arquitectura de ESP32 Virtual Lab

## Principio rector

La escena 3D **dibuja** el circuito; no lo define. El circuito es un documento de datos puros
(`CircuitDoc`) y todo lo eléctrico se calcula a partir de él con módulos sin React ni Three.js.
Así cada motor se puede probar, sustituir o ejecutar en un Web Worker o en el servidor.

```
            ┌──────────────────────────────────────────────────────────┐
            │                    UI (React + Tailwind)                 │
            │  Catálogo │ Escena 3D (R3F) │ Inspector │ Panel inferior │
            └─────┬───────────────┬────────────────┬───────────────────┘
                  │ acciones      │ lee            │ lee
            ┌─────▼───────────────▼────────────────▼───────────────────┐
            │          Store (Zustand): CircuitDoc + historial + UI     │
            └─────┬─────────────────────────────────────────────────────┘
                  │ CircuitDoc (datos puros, serializable)
  ┌───────────────▼──────────────┐   ┌──────────────────────────────────┐
  │ core/ (TS puro)              │   │ sim/ (interfaces de motores)     │
  │  registry   ← plugins        │   │  ElectricalEngine  (Fase 2, MNA) │
  │  geometry   (rejilla 2,54)   │──▶│  FirmwareAdapter   (Fase 3)      │
  │  netlist    (unión-búsqueda) │   │    · QEMU (proceso en servidor)  │
  │  erc        (verificación)   │   │    · Wokwi (opcional, con token) │
  │  persistence (zod, versión)  │   │    · Hardware real (Web Serial)  │
  └──────────────────────────────┘   └──────────────────────────────────┘
```

## Carpetas

| Carpeta | Contenido | Puede importar |
|---|---|---|
| `src/core` | Tipos, rejilla, geometría, registro de componentes, netlist, verificación, persistencia. | Solo `core` y `zod`. |
| `src/sim` | Contratos de los motores eléctrico y de firmware. | `core`. |
| `src/parts/<id>` | Un plugin por componente: `definition.ts` (datos puros) + `Model.tsx` (modelo 3D). | `core`, `scene` (solo el modelo). |
| `src/store` | Estado global y acciones con deshacer/rehacer y autoguardado. | `core`, `parts`. |
| `src/scene` | Mesa, cámara, cables, interacción con el ratón. | todo lo anterior. |
| `src/ui` | Paneles, barra de herramientas, símbolos esquemáticos. | todo lo anterior. |

La prueba `src/core/boundaries.test.ts` falla si `core` o `sim` importan React o Three.js.

## Sistema de componentes (plugins)

Cada componente es un `PartPlugin`:

```ts
{ definition: ComponentDefinition, Model: React.FC<PartModelProps> }
```

`ComponentDefinition` contiene: id único, nombre, categoría, dimensiones, pines (función de los
parámetros, porque p. ej. la separación de patas de una resistencia cambia la posición de los
pines), conexiones internas (tiras de la protoboard, pines GND unidos), parámetros
configurables, ficha técnica y **estado de soporte** (`visual`, `electrical`, `firmware`).

Agregar un componente nuevo (p. ej. un transmisor de presión 4-20 mA) = crear su carpeta en
`src/parts/` y añadirlo a `src/parts/index.ts`. No se toca el núcleo.

### Pines

Cada pin declara posición local en la rejilla, tipo mecánico (`male` = pata o pin de cabecera
que se inserta; `socket` = hueco que la recibe), papel eléctrico (`gpio`, `gpio-input`,
`power-out`, `power-in`, `ground`, `enable`, `passive`, `socket`), límites (V máx., I máx.),
funciones (ADC, PWM, UART, I2C, SPI, *touch*, DAC…) y restricciones (pines de arranque, solo
entrada, sin *pull-up*…).

## Conexiones eléctricas (Fase 1)

Coordenadas en milímetros; la mesa está en `y = 0`; todos los pines están sobre la rejilla de
2,54 mm y los giros son de 90°, así que una pata cae exactamente en un hueco.

`buildNetlist(doc)`:
1. Calcula la posición en mundo de cada pin.
2. **Contactos**: una pata `male` sobre un hueco `socket` (tolerancia 0,5 mm) queda unida.
3. Une las **conexiones internas** de cada definición (tiras a-e, f-j, rieles, GND).
4. Une los extremos de cada **cable**.
5. Agrupa con unión-búsqueda → nodos (nets) con nombre determinista (`GND`, `3V3`, `GPIO2`…).

`runErc(doc, netlist)` hace verificación **topológica** (sin solucionador): cortocircuitos entre
alimentación y GND, fuentes distintas unidas, LED sin resistencia limitadora, LED o resistencia
puenteados, GPIO de solo entrada usado como salida, huecos con dos patas, pines sin conectar.
Los valores de tensión y corriente llegan con el solucionador de la Fase 2.

## Motor eléctrico (Fase 2)

```
CircuitDoc ──buildNetlist──▶ Netlist (nets) ──simulate──▶ SimResult
                                   │                         ├─ tensión por net
             parts/<id>/electrical.ts (build)                ├─ lecturas por instancia
                                   ▼                         └─ incidencias eléctricas
                 elementos R · V · I · D · NL · CCCS + dispositivos con modos
                                   ▼
                    sim/mna.ts: MNA + Newton-Raphson + bucle de modos
```

- **Nodos**: cada net con algún elemento es un nodo; los componentes pueden crear nodos internos
  (resistencia serie de un diodo, salida del regulador…). La referencia es la net de GND; si no
  hay, el borne − de una fuente. Un circuito aislado recibe su propia referencia (resistencia de
  1 Ω a 0 V por la que no circula corriente, porque no hay otro camino).
- **No linealidades**: diodos y LED con modelo de Shockley y limitación de tensión de unión
  (equivalente a `pnjlim` de SPICE); cargas no lineales con su derivada. GMIN de 1 pS en cada nodo.
- **Dispositivos con modos**: fuente CV/CC, regulador (regulación / caída / límite / apagado) y
  autorrango del óhmetro. El bucle exterior resuelve, pregunta a cada dispositivo si su modo es
  coherente con la solución y repite; detecta ciclos de modos.
- **Respaldo**: si Newton no converge, se aumentan las fuentes de 10 % en 10 % (source stepping).
- **Determinismo**: el resultado es función pura del documento; se memoriza por referencia.
- **Efectos con estado**: un componente puede emitir eventos (un fusible que se funde). El store
  los aplica sin entrada de historial, porque son consecuencia física y no acción del usuario.
- **Plugins**: `ElectricalModel { build, report }` en `parts/<id>/electrical.ts`. `report` devuelve
  valores para la interfaz y la escena (lecturas, brillo de LED) e incidencias propias.

## Análisis transitorio (Fase 5)

```
CircuitDoc + estado de los GPIO ──withFirmware──▶ buildSystem(transient = true)
      │                                                │  C, L, R con rt(t), V/I con wave(t)
      │                                                ▼
      │                         solveTransient: punto de operación DC → pasos de Δt fijo
      │                                                ▼
      └──────── Web Worker (instruments/scopeWorker.ts) ── captura: disparo, picos, medidas
```

- **Integración**: Euler implícito. Condensador → G = C/Δt en paralelo con una fuente que guarda
  la tensión del paso anterior; bobina → rama con V = (L/Δt)·(I − I_anterior). Estable y sin
  oscilaciones numéricas en los flancos del PWM.
- **Elementos variables**: `R.rt(t)` (la etapa de salida de un GPIO en PWM conmuta entre 30/25 Ω y
  abierto) y `V/I.wave(t)` (generador de funciones). En continua se usan sus equivalentes medios,
  así el transitorio parte casi del régimen permanente.
- **Paso**: ≤ 1/50 del periodo más rápido y ≤ ventana/2000, con un tope de 12 000 pasos; si no
  basta, la captura se marca como submuestreada.
- **Firmware y transitorio**: el firmware sigue leyendo la solución en continua (valores medios);
  el transitorio es lo que ven los instrumentos de tiempo. Así el firmware no se frena.

## Instrumentos digitales (Fase 5)

El worker de cada placa registra los cambios de GPIO con su instante (µs) y la hora de escritura
de cada byte de UART; `firmware/trace.ts` reconstruye niveles, PWM y tramas 8N1 a partir de ese
registro. Todos los relojes se refieren a `performance.timeOrigin`, común a todos los hilos. Las
interrupciones (`Timer`, `Pin.irq`, `attachInterrupt`, temporizadores hardware) se atienden en las
esperas del programa, troceadas hasta el siguiente vencimiento.

## Electromecánica (Fase 6)

Los dispositivos no lineales y los motores entran en el mismo MNA, sin simuladores aparte:

- **MOSFET**: elemento `FET` de 3 terminales, modelo cuadrático con `gm` y `gds` para Newton.
  Es simétrico: con Vds < 0 intercambia drenador y fuente.
- **BJT**: modelo de Ebers-Moll de transporte. Diodos B-E y B-C con amperímetros de 0 V que gobiernan fuentes de corriente controladas (`CCCS`).
- **Motor DC**: mecánica como circuito análogo.
  - ω es la tensión de un nodo.
  - J es un `C` y b una `R` = 1/b.
  - El par k·i es un `CCCS` gobernado por la corriente del inducido.
  - La fcem es un `VCVS` = k·ω.

  El régimen permanente sale del análisis en continua y el arranque del transitorio.
- **Arranque del transitorio con PWM**: el estado inicial de condensadores y bobinas (y por tanto
  ω) es el promedio ponderado de las variantes alto/bajo del PWM (`SimResult.reactive`). No
  sale de un punto de operación con la puerta a tensión media, que no es físico.

## Red (Fase 7)

```
firmware (worker) ── postMessage {type:'net', req} ──▶ net/hub.ts (hilo principal)
      ▲                                                 │ radio (net/wifi.ts): RSSI, PER, retardos
      │                                                 │ broker MQTT (net/broker.ts) por router
      └──── anillo de red en memoria compartida ◀───────┘ paquetes NetPacket con su retardo
```

- **Cliente:** el cliente del firmware (`firmware/netClient.ts`) es común a MicroPython y Arduino. Bloquea con el reloj de la placa en las operaciones que esperan respuesta (CONNACK, SUBACK, PUBACK).
- **Anillo de red:** es de 16 KB, con tramas de longitud + JSON, y usa sus propios índices en `ctrl` ([8] y [9]). El hilo principal escribe la trama entera antes de publicar la cola.
- **Recomprobación:** el centro de red se recalcula al cambiar el documento (mover piezas, apagar el router). Al detener una placa, sus conexiones caen sin DISCONNECT y el broker publica su LWT.

## Simulación: tres modos separados

| Modo | Qué es | Estado |
|---|---|---|
| Simulación eléctrica propia | MNA sobre la netlist, modelos por componente. | Listo: continua y transitorio |
| Firmware en simulador compatible | El binario real corre en QEMU (servidor) o Wokwi (opcional); los GPIO se sincronizan con el motor eléctrico. | Fase 3 |
| Hardware real | Placa por USB con Web Serial; firmware puente con protocolo definido (docs/HARDWARE.md). | Listo; sin probar con placa física |

La interfaz muestra siempre cuál está activo y no presenta resultados que no provengan de uno de
ellos.

## Persistencia

- Formato `esp32-virtual-lab` con `schemaVersion` y migraciones (`core/persistence.ts`).
- Validación con zod al abrir; los componentes de plugins no instalados se informan y se omiten.
- Autoguardado en `localStorage`; exportación/importación `.json` y exportación de netlist.
- Fase posterior: `ProjectRepository` con backend FastAPI + PostgreSQL (misma forma de documento).

## Backend previsto (Fase 3 en adelante)

FastAPI + WebSockets: compilación (`arduino-cli`/ESP-IDF en contenedor), sesiones de QEMU por
usuario, persistencia en PostgreSQL y Redis para colas de compilación. El frontend habla con él
mediante `FirmwareAdapter` y `ProjectRepository`, por lo que hoy funciona sin servidor.
