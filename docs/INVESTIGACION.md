# Investigación previa: reutilización, simuladores y licencias

Fecha: 2026-11-27. Objetivo: decidir qué se integra, qué se usa solo como referencia y qué se
desarrolla desde cero, sin comprometer la licencia del proyecto.

## 1. Wokwi

| Pieza | Licencia / condiciones | Conclusión |
|---|---|---|
| Simulador web (wokwi.com) | Propietario. Gratis para uso personal; uso comercial con planes de pago. | No se puede incrustar su motor ESP32 dentro de nuestra app sin acuerdo con Wokwi. |
| `wokwi-cli` | Código MIT, pero ejecuta en el servicio de Wokwi y exige un token de API (Wokwi CI). | Viable como **adaptador opcional** de ejecución de firmware para usuarios con token propio. |
| `wokwi-elements` | MIT (componentes web 2D). | Referencia para pinouts y nombres de pines; no se usa su arte 2D en la escena 3D. |
| `avr8js`, `rp2040js` | MIT. | Candidatos directos para Arduino UNO/Mega (AVR) y Raspberry Pi Pico en la Fase 7. |

Decisión: la arquitectura define una interfaz `FirmwareAdapter` (ver `src/sim/interfaces.ts`).
Wokwi entra como una implementación más **solo** cuando haya token/licencia del usuario.

## 2. Ejecución de firmware ESP32 sin Wokwi

| Opción | Estado | Licencia | Uso previsto |
|---|---|---|---|
| QEMU de Espressif (`espressif/qemu`) | Emula ESP32, ESP32-S3, ESP32-C3 y ESP32-C6 (CPU, memoria y *varios* periféricos). | Derivado de QEMU (GPL-2.0). Verificar el repositorio antes de distribuir binarios. | Backend: proceso aislado que ejecuta la imagen compilada. |
| Fork de lcgamboa (`picsimlab-esp32`) | Expone GPIO, ADC, LEDC (PWM), UART, I2C, SPI y RMT mediante callbacks. Sin BLE, *touch* ni DAC. | Derivado de QEMU (GPL-2.0). | Mejor candidato para la Fase 3: permite sincronizar pines con nuestro motor eléctrico. |
| Velxio (proyecto similar) | Usa el fork de lcgamboa + FastAPI + WebSockets + `arduino-cli`. | **AGPLv3** o comercial. | Solo referencia de arquitectura. **No se copia código.** |

Regla de licencias: todo componente GPL se ejecuta como **proceso separado** en el servidor y se
comunica por un protocolo (WebSocket/TCP). Nunca se enlaza dentro del núcleo del laboratorio.

Compilación de Arduino C++: `arduino-cli` (GPL-3.0) + núcleo `arduino-esp32` (LGPL-2.1) o
ESP-IDF (Apache-2.0), en un contenedor del backend. El navegador no compila C++.

## 3. Motores de simulación eléctrica

| Opción | Licencia | Conclusión |
|---|---|---|
| ngspice | BSD-3-Clause | Referencia de exactitud. Compilado a WASM (p. ej. EEcircuit, MIT según su listado; verificar `eecircuit-engine`) sirve para **validar** nuestro solucionador con circuitos de prueba. |
| Falstad CircuitJS1 | GPL-2.0 | No se integra: obligaría a licenciar todo el núcleo como GPL. |
| Solucionador propio (MNA) | Del proyecto | **Se desarrolla desde cero** (Fase 2): análisis nodal modificado en TypeScript, determinista, con modelos por componente y Newton-Raphson para diodos/LED/transistores. |

Motivo de escribir el solucionador propio: necesitamos acoplarlo paso a paso con el firmware
(GPIO cambia → resolver → ADC lee), y ngspice no está pensado para ese bucle interactivo.

## 4. Dependencias del frontend

| Paquete | Licencia | Fase |
|---|---|---|
| three, @react-three/fiber, @react-three/drei | MIT | 1 |
| zustand, zod, react-resizable-panels | MIT | 1 |
| Tailwind CSS | MIT | 1 |
| Fuentes Barlow / JetBrains Mono (Fontsource) | OFL-1.1 | 1 |
| Monaco Editor | MIT | 3 |
| Rapier (`@dimforge/rapier3d-compat`) | Apache-2.0 | 6 |
| esptool-js | Apache-2.0 | 7 (flasheo desde el navegador) |
| MicroPython (puerto WebAssembly) | MIT | 3 (REPL con módulo `machine` enlazado al simulador, marcado como simulación HAL, no emulación del chip) |

Rapier se pospone a la Fase 6 (física mecánica) para no cargar ~1,5 MB de WASM sin uso.

## 5. Datos físicos usados en la Fase 1

- Paso de inserción: 2,54 mm (0,1"). Canal central de la protoboard: 7,62 mm (0,3").
- Protoboard de 830 puntos: 63 columnas × 10 filas + 4 rieles de 50 puntos; 165,1 × 54,6 × 8,5 mm.
- ESP32 DevKit V1 (30 pines): PCB de ~51,8 × 28,2 mm (las medidas varían entre clones);
  15 pines por lado; filas separadas 22,86 mm (0,9"), por eso en una protoboard estándar deja
  un solo hueco libre a cada lado.
- Resistencia de 1/4 W: cuerpo de 6,3 × 2,5 mm. LED de 5 mm: patas a 2,54 mm.

## Fuentes

- [Precios y planes de Wokwi](https://wokwi.com/pricing)
- [wokwi-cli (MIT)](https://github.com/wokwi/wokwi-cli)
- [Documentación de Wokwi](https://docs.wokwi.com)
- [Wokwi en la documentación de ESP-IDF](https://docs.espressif.com/projects/esp-idf/en/latest/esp32c3/third-party-tools/wokwi.html)
- [QEMU de Espressif en ESP-IDF](https://docs.espressif.com/projects/esp-idf/en/v5.5/esp32s3/api-guides/tools/qemu.html)
- [Velxio: emulación ESP32](https://raw.githubusercontent.com/davidmonterocrespo24/velxio/master/docs/ESP32_EMULATION.md)
- [Velxio (repositorio)](https://github.com/davidmonterocrespo24/velxio)
- [EEcircuit](https://github.com/eelab-dev/EEcircuit)
- [ngspice (Wikipedia, licencia)](https://wikipedia.com/wiki/Ngspice)
- [DOIT ESP32 DevKit V1: pinout](https://mischianti.org/doit-esp32-dev-kit-v1-high-resolution-pinout-and-specs/)
- [ESP32 DevKit V1: medidas y encaje en protoboard](https://tinkered.ai/components/esp32-devkit-v1)
- [Medición de la placa en el foro de Fritzing](https://forum.fritzing.org/t/doit-esp32-devkit-v1/6158/9)
