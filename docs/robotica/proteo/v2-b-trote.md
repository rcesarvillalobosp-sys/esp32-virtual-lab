# Proteo v2, paso B: trote a cuatro patas

> **Paso C:** el trote ya no empieza desde el gateo. Arranca rodando, en 0,6 s, y vuelve a rodar sin pararse: ver [v2-c-cambio-en-marcha.md](v2-c-cambio-en-marcha.md). Lo de «entrar y salir» de abajo es cómo se hizo en el paso B.

El gateo de la Fase 7 es seguro pero lento: mueve una pata cada vez y avanza 1–2 cm/s. El trote mueve las patas por parejas en diagonal (mano izquierda con pie derecho, y mano derecha con pie izquierdo). Mientras una pareja está en el aire, el robot se apoya en la otra. Las ruedas de apoyo se bloquean como pies; las del aire quedan libres.

Es una marcha dinámica. Con dos apoyos, el centro de masa no está dentro de un polígono, solo cerca de la diagonal. Lo sostienen el ritmo y dónde se ponen los pies.

Código: `src/proteo/trot.ts`. Se elige en la interfaz con **Marcha: trote**, antes de pulsar «Andar a cuatro patas».

---

## 1. Cómo funciona

El trote solo lee sensores: encoders, la orientación estimada por la IMU y las células de carga de las ruedas.

| Qué | Cómo |
|---|---|
| Ritmo | Cada pareja, 0,3 s en el aire; el paso sube 5 cm |
| Velocidad del cuerpo | Odometría de las patas: con las ruedas de apoyo fijas al suelo, el cuerpo se mueve lo contrario que esos pies vistos desde el torso |
| Dónde pisar | Bajo la cadera en mitad del siguiente apoyo, más una corrección por la velocidad que sobra o falta (regla de Raibert) |
| Nivel y rumbo | El error de orientación (alabeo, cabeceo y rumbo, con la velocidad del giróscopo) gira las patas de apoyo respecto al cuerpo |
| Pares | El peso, repartido entre los pies de apoyo, por Jᵀ·F |
| Postura | Los pies se centran bajo el centro de masa, para que cada diagonal pase por él |

**Entrar y salir.** El gateo coloca primero los pies en su postura de andar; ya quieto, arranca el trote. Al volver a rodar, el trote acaba el medio ciclo y apoya las cuatro patas. Luego desliza el cuerpo hasta donde lo tenía el gateo, y el mismo gateo da los pasos de vuelta a cuatro ruedas.

## 2. Lo que costó

- **La corrección de nivel tenía el signo al revés.** El robot volcaba en menos de 3 s, incluso trotando en el sitio. Sin esa corrección ya trotaba estable; con el signo corregido, va más nivelado.
- **Volver a ruedas.** Primero se creaba un gateo nuevo, que no sabía dónde estaban los pies: la espinilla tocaba el suelo. Después se probó a volver a la postura del gateo dando los últimos pasos, pero con esos pies la diagonal ya no pasa bajo el centro de masa y el robot volcaba. Lo que funciona es parar en la postura del trote, con los cuatro pies apoyados, y deslizar ahí el cuerpo.
- **Sin control de rumbo se desviaba** hacia atrás 80 cm por cada metro. Ahora mantiene el rumbo de la IMU y obedece el giro pedido.

## 3. Resultados

Pruebas en `src/proteo/v2b-trote.test.ts`, en hormigón llano:

| Prueba | Medido |
|---|---|
| 8 s pidiendo 0,3 m/s | 2,9 m hacia delante, 7 cm de lado, sin tocar el suelo con el cuerpo (3,5 m tras el paso C) |
| Inclinación máxima | 7° (al arrancar); luego menos de 3° |
| Par | Pico del 87 % del máximo, sin saturar |
| Frente al gateo, mismo tiempo | 3,05 m frente a 0,23 m: unas 13 veces más rápido |
| Giro a 0,2 m/s con 0,3 rad/s pedidos | 135° en unos 9 s |
| Parar y volver a cuatro ruedas | Vuelve, sin golpes |

## 4. Lo que no está resuelto

- **Marcha atrás se desliza de lado.** Mantiene el rumbo, pero se desvía unos 30 cm por metro. La odometría de las patas mide menos velocidad de la real (0,13 frente a 0,2 m/s), porque las ruedas de apoyo resbalan algo. No se ha encontrado una ganancia que lo arregle.
- **Trotando en el sitio deriva** unos 2–3 cm/s: el control corrige la velocidad, no la posición.
- **Solo en llano.** Para escalones sigue el gateo, que nota el suelo con cada pie. Trotar en cuesta es el paso D.
- **Tarda en arrancar:** unos 9 s, porque primero el gateo coloca los pies. (Resuelto en el paso C: 0,6 s.)

**Siguiente paso, C:** cambiar entre ruedas y patas sin pararse.
