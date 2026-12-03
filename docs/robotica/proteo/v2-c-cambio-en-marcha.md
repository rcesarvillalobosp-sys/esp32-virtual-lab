# Proteo v2, paso C: cambiar de modo en marcha

Hasta ahora, para pasar de rodar a andar el robot tenía que pararse. Luego el gateo colocaba los pies paso a paso, unos 9 s, antes de empezar a trotar. Ahora pasa de rodar a trotar, y de trotar a rodar, sin frenar.

Código: `toWalk` y `toWheels` en `src/proteo/transform.ts`, y `trotStance` y `roll()` en `src/proteo/trot.ts`.

---

## 1. Cómo funciona

La idea es no hacer nunca el cambio de postura sobre dos patas. Se hace rodando sobre las cuatro ruedas, que es estable.

**De rodar a trotar**
1. Sigue rodando a la velocidad pedida.
2. En 0,6 s, las juntas pasan de la postura de cuatro ruedas a la de trote. La postura de trote tiene los pies como en el gateo, pero centrados bajo el centro de masa, para que cada diagonal pase por él.
3. Bloquea las ruedas y arranca el trote ya a la velocidad que lleva (la que miden las ruedas).

**De trotar a rodar**
1. El trote acaba el medio ciclo y apoya las cuatro patas, sin frenar el cuerpo.
2. En ese instante suelta las ruedas y las pone a la misma velocidad.
3. Rodando, en 0,6 s, las juntas vuelven a la postura de cuatro ruedas.

Al empezar a trotar se puede ir hasta 0,35 m/s; más rápido, lo rechaza con un aviso. El gateo sigue igual: empieza parado y es el que sube escalones.

## 2. Resultados

Pruebas en `src/proteo/v2c-cambio-en-marcha.test.ts`, en hormigón llano.

| Prueba | Medido |
|---|---|
| De rodar a trotar, a 0,25 m/s | 0,6 s; la velocidad no baja de 0,18 m/s |
| De trotar a rodar, a 0,25 m/s | 0,7 s; no baja de 0,21 m/s |
| Parado y a 0,35 m/s | Los dos cambios, sin tocar el suelo con el cuerpo |
| A 0,5 m/s | No empieza a trotar y avisa |
| Tiempo hasta trotar, desde parado | 0,6 s (antes unos 9 s) |

Como ahora el trote arranca antes, la prueba del paso B frente al gateo da unas 14 veces más rápido (antes 13).

## 3. Un fallo encontrado por el camino

Girando sin parar, al pasar el rumbo por 180° el robot se caía. Al pasar la orientación a ángulos, un cuaternio con w negativo daba la vuelta larga, de más de 180°. El trote creía estar volcado y corregía de golpe. Ahora se toma siempre w ≥ 0 (q y −q son el mismo giro). La prueba de giro del paso B lo cubre: gira 142° en 10 s.

## 4. Lo que no está hecho

- **Solo entre ruedas y trote.** Pasar a gateo sigue pidiendo estar parado: el gateo es para escalones y empieza colocando los pies uno a uno.
- **En llano.** No se ha probado el cambio en cuesta ni sobre un escalón.
- **No lo decide el robot.** El cambio lo pide quien lo maneja (o el banco de pruebas). Que lo elija la IA según el terreno queda para más adelante, junto con el galope.
- **Los problemas del paso B siguen:** marcha atrás se desliza de lado, y trotando en el sitio deriva 2–3 cm/s.

**Siguiente paso, D:** cuestas y montaña.
