# Proteo v2: tres patas (rodar sobre tres ruedas)

Lo que se pidió: que el robot pueda moverse a tres y a cuatro patas. El plan de este paso tenía dos partes: rodar sobre tres ruedas con una extremidad levantada, y trotar o saltar sobre tres patas. **La primera está hecha. La segunda no**: se intentó andar a tres patas y el robot cae en el primer paso. Abajo se explica por qué.

Código:
- `src/proteo/tripod.ts`: busca la postura de tres ruedas y los pasos para llegar a ella.
- `src/proteo/transform.ts`: etapa `tres`, `toThree(t, extremidad)` y `toFourFromThree(t)`.
- `src/proteo/wheels.ts`: rueda levantada (`lifted`), límites antivuelco con el triángulo y corrección de las manos.

Pruebas: `src/proteo/v2f-tres-ruedas.test.ts`. En la interfaz: botón «Levantar» y selector de extremidad, con una tabla de tres ruedas.

---

## 1. El problema

En la postura de cuatro ruedas, el centro de masa está en el centro y 3 cm por delante del punto medio entre ejes.
- **Si se levanta una mano**, queda 10 cm fuera del triángulo de las otras tres: el robot vuelca hacia ese lado.
- **Si se levanta un pie**, queda dentro, con 7,6 cm de margen.

## 2. Qué hace

**Busca la postura con la cinemática, no a mano.** Prueba a mover las ruedas de apoyo y se queda con la postura que deja más margen al centro de masa, moviendo las ruedas lo menos posible. Los movimientos que prueba:
- la otra mano, hacia el centro;
- los dos pies, adelante y atrás;
- los dos pies, hacia un lado;
- los dos pies, más abiertos o más juntos.

Para cada intento comprueba que las patas llegan, con la cinemática inversa de cada extremidad y sus topes.

| Extremidad levantada | Qué recoloca | Margen del centro de masa |
|---|---|---|
| Una mano | Los dos pies: 12 cm adelante y hacia el lado de la mano que apoya | 3,4 cm |
| Un pie | Nada | 7,6 cm |

**Cada rueda que cambia de sitio da un paso.** Se levanta y se pone en su sitio mientras las otras tres apoyan. Antes de levantarla, el robot comprueba que el centro de masa queda dentro del triángulo de esas tres, con al menos 1,5 cm de margen, y prueba los dos órdenes posibles. Con una mano levantada, el peor paso deja 3,4 cm. Después sube la rueda libre 10 cm: primero en vertical y luego hacia dentro. Para bajarla hace lo mismo al revés.

**Todo esto puede hacerlo rodando.** Si va a más de 0,5 m/s, primero frena hasta ahí. Mientras cambia de postura va a 0,5 m/s como mucho, y después vuelve a la velocidad pedida.

**Rodando sobre tres ruedas:**
- La rueda levantada gira libre y no se orienta.
- La anticipación de carga reparte el peso entre las tres ruedas de apoyo, con el centro de masa en el triángulo.
- Los límites antivuelco (acelerar, frenar y aceleración lateral) salen de la distancia del centro de masa al borde del triángulo. Antes salían de la caja que forman las cuatro ruedas, que con tres daría márgenes que no hay.

**Las manos se abren con un pie levantado.** Con un pie arriba, las manos se abrían metro a metro:
- de ±23 a ±47 cm en 6 m a 0,8 m/s;
- el alabeo de los dos hombros iba al par de pico;
- al final un brazo cedía y el antebrazo tocaba el suelo.

Es el mismo fenómeno del equilibrio en curva, pero hacia fuera. Con un pie levantado, la dirección corrige cada mano por separado y en los dos sentidos. En cuatro ruedas la corrección no cambia: solo hacia dentro y las dos manos a la vez, porque si no estorbaba a la navegación.

## 3. Medido

| Caso | Resultado |
|---|---|
| Mano izquierda arriba, 0,8 m/s, girando 0,5 rad/s durante 5 s | No toca el suelo; gira 158° y vuelve a cuatro ruedas |
| Mano derecha arriba, 0,3 m/s, girando −0,3 rad/s | No toca el suelo; vuelve a cuatro ruedas |
| Pie derecho arriba, 1 m/s, girando −0,5 rad/s | No toca el suelo; manos a ±28 cm como mucho, hombro al 88 % del par de pico |
| Pie izquierdo arriba, 0,8 m/s recto | 11 m sin tocar el suelo (antes de corregir las manos, el brazo cedía a los 6,5 m) |
| Levantar una mano parado | Bien, sin girar |
| Rueda levantada | 3 N de carga como mucho (ruido de la célula) |

## 4. Lo que se probó y no funcionó

- **Recolocar las ruedas arrastrándolas, sin pasos.** Los pies tenían que moverse 20 cm de lado. Las ruedas no se deslizan de lado: el robot giró 25° y volcó. Parado volcaba igual, porque las ruedas frenadas no dejaban mover las patas.
- **Bajar la mano en diagonal.** Tocaba el suelo de lado antes de llegar y el robot giraba 13°. Ahora baja en vertical al final.
- **Rampa de giro más suave sobre tres ruedas.** Se pensó que el vuelco al dejar de girar con un pie arriba venía del cambio brusco de giro. No cambió nada. La causa eran las manos abriéndose.
- **Corregir cada mano solo hacia dentro.** No hizo nada, porque con un pie arriba las manos se abren hacia fuera.
- **Andar a tres patas.** Gateo con una pata levantada: antes de cada paso, el cuerpo lleva el centro de masa sobre la línea de los dos apoyos que quedan, y el paso dura 0,4 s.
  - **Con la postura de rodar**, el triángulo es ancho. El cuerpo tendría que desplazarse 10–18 cm, y las patas no llegan (el error de la cinemática inversa llega a 8 cm).
  - **Con una postura estrecha pensada para andar**, el balanceo baja a 4 cm. Es la mano que apoya muy abierta (32 cm) y los pies adelantados bajo el centro de masa. Aun así cae en el primer paso. Con dos apoyos, cualquier error del centro de masa de más de 1–2 cm lo vuelca en lo que dura el paso. Se probó:
    - dejar el centro de masa de 1,5 a 3 cm hacia el pie que se levanta, para que el pie lo recoja;
    - pasos de 0,3 s;
    - un desplazamiento del cuerpo más lento.

    Nada funcionó.
  - **Al pasar de rodar a andar**, el robot daba un tirón de 6 cm. El gateo arrancaba con los ángulos de dirección del plan, no con los que había dejado el control de las ruedas. Eso se arregló, pero no bastó.

  El código de andar a tres patas se quitó. Hace falta una marcha dinámica, con realimentación de equilibrio durante el paso, como la del trote: dónde poner el pie según cómo cae el cuerpo.

## 5. Lo que queda

- **Andar, trotar o saltar a tres patas.** No está hecho (ver arriba).
- **Margen con una mano levantada:** 3,4 cm. La aceleración lateral permitida es de unos 0,35–0,6 m/s², así que gira poco a la vez.
- **Hombros con un pie levantado y a 1 m/s girando:** llegan al 88 % del par de pico. Va justo.
- **Hasta dónde se ha probado:** solo en llano.
- **Algo que apareció de paso:** tras levantarse solo después de un vuelco, el robot se arrastró 4–6 cm/s durante unos segundos sobre cuatro ruedas frenadas. No se ha investigado.
