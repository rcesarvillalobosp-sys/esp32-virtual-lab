# Hardware real por Web Serial

La pestaña **Hardware real** conecta el laboratorio con un ESP32 físico por USB, usando la API
Web Serial (Chrome o Edge de escritorio; la página debe servirse por https o localhost).

## Conectar

1. Conecte el ESP32 por USB. Si el sistema no lo reconoce, instale el controlador del conversor
   (CP210x o CH340).
2. Elija la velocidad (115200 baudios para MicroPython) y pulse **Conectar placa USB…**.
3. El navegador muestra su propio diálogo con los puertos: elija el de la placa. El laboratorio no
   puede abrir ningún puerto sin esa elección.

Con la conexión abierta tiene un monitor serie con envío de texto, Ctrl-C (interrumpir) y
Ctrl-D (reinicio blando de MicroPython).

## Firmware puente

Para mover y leer los GPIO de la placa real desde el laboratorio, grabe en ella el firmware
puente. Pulse **Copiar firmware puente** y guárdelo como `main.py` con Thonny o con
`mpremote cp main.py :`. Pulse **Identificar**: la placa responde `LAB-BRIDGE 1 esp32`.

### Protocolo

Texto, una orden por línea (`src/hw/bridge.ts`):

| Orden | Respuesta | Efecto |
|---|---|---|
| `?` | `LAB-BRIDGE 1 <plataforma>` | identificación |
| `W <gpio> <0\|1>` | `ok W <gpio> <v>` | salida digital |
| `R <gpio>` | `r <gpio> <0\|1>` | lectura digital |
| `A <gpio>` | `a <gpio> <mV>` | ADC calibrado, 11 dB |
| `P <gpio> <frecuencia> <duty 0–1023>` | `ok P …` | PWM |
| `X <gpio>` | `ok X <gpio>` | libera el pin (entrada) |

Los errores vuelven como `err <motivo>`. El puente rechaza los GPIO 6–11 (unidos a la flash) y
usar como salida los GPIO 34–39 (solo entrada), las mismas reglas que aplica el laboratorio.

## Modo espejo

Elija una placa del laboratorio en **Espejo del laboratorio**. Cada salida digital o PWM que su
firmware simulado ponga en un GPIO se envía a la placa real, en el mismo GPIO. Por ejemplo, el
parpadeo de GPIO2 en el laboratorio hace parpadear el LED azul de la placa física.

Antes de activarlo, compruebe que en el montaje real esos pines no estén unidos a nada que no
deba recibir 3,3 V.

## Estado de la verificación

- **Probado con pruebas automáticas:** el protocolo (codificación, interpretación, separación de líneas) y la traducción del modo espejo (`src/hw/bridge.test.ts`).
- **Comprobado en el navegador:** la detección de Web Serial y la interfaz.
- **Sin probar:** la conexión con una placa física. Ningún ESP32 estaba conectado durante el desarrollo.
