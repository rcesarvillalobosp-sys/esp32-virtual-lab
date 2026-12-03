# Proteo — Fase 9: levantarse solo

Si Proteo acaba en el suelo, se levanta solo y vuelve a cuatro ruedas, sin ayuda. Funciona tumbado boca abajo, boca arriba, sobre un costado o tras volcar por un golpe. Para saber cómo ha caído usa solo sus sensores: la IMU, los encoders y las células de carga de las ruedas.

---

## 1. Antes: autocolisiones

Hasta ahora, los eslabones del robot se atravesaban entre sí. De pie no importaba. Al levantarse, brazos y piernas pasan junto al torso, así que la física tenía que impedirlo. Cada extremidad tiene ahora su grupo de colisión:
- choca con el suelo, con el torso y con las otras extremidades;
- no choca consigo misma;
- las raíces (guiñada y alabeo de cadera, hombro) no chocan con el torso, porque están montadas en él.

Al activarlo salió un fallo de diseño que no se veía. **En cuatro ruedas, los muslos plegados se metían dentro del torso.** Lo corregimos así:

| Cambio | Por qué |
|---|---|
| Cintura estrecha, de 5 cm de fondo | Los muslos pasan a sus lados |
| El pecho empieza a la altura del centro del torso | Los muslos plegados pasan por debajo |
| Batería 6S de 8 Ah de canto dentro de la cintura (16 × 8 × 4,4 cm) | Cabe en la cintura nueva |
| Aleta dorsal de 4 cm (0,1 kg) | Pensada para que rodara de lado estando boca arriba. **No sirvió** (ver §4) |

La masa pasa de 14,91 kg a 15,01 kg. Las pruebas miden cuánto se hunde un eslabón en otro: como mucho 2,3 mm, lo que el solver deja hundirse un contacto cargado.

Con el hombro también cambió una cosa. El hombro gira sin límite (lleva anillo colector), y su controlador ahora va al ángulo equivalente más cercano. Sin eso, tras levantarse con el hombro en −5,3 rad, la suspensión le pedía 0,92 rad: el brazo daba una vuelta entera hacia atrás y el robot volvía a caer.

---

## 2. Cómo decide

1. **Detecta la caída.** Estando en cuatro ruedas o andando, cuenta como caído si pasa una de dos cosas:
   - la orientación se aparta más de 45° de la de cuatro ruedas durante 0,5 s;
   - durante 1 s hay menos de 3 ruedas con carga (> 5 N) y el acelerómetro marca ≈ 1 g, es decir, está quieto y apoyado en otra cosa. Boca abajo no se aparta lo bastante de la orientación de cuatro ruedas, y este es el caso que lo detecta.
2. **Espera 1 s** y que la IMU haya terminado de calibrar.
3. **Mira cómo está.** Con la orientación estimada, mira qué eje del cuerpo apunta más hacia arriba: boca abajo, boca arriba, de costado o del revés. Antes de decidir espera a que el giróscopo esté quieto (< 0,3 rad/s durante 0,3 s, como mucho 3 s): si clasificaba mientras aún rodaba, se equivocaba.
4. **Ejecuta la rutina** de ese caso: una lista de posturas de las juntas, con interpolación suave entre ellas.
5. **Vuelve a mirar.** Si está en cuatro ruedas (a menos de 25° y con las cuatro ruedas a más de 10 N), ha terminado. Si no, elige otra rutina. A los 5 intentos se rinde y lo dice.

Las rutinas son una tabla de datos (`ROUTINES` en `src/proteo/recovery.ts`):

| Rutina | Qué hace |
|---|---|
| Boca abajo | Pasa los brazos por encima del torso, los apoya delante y recoge las piernas |
| Boca arriba | Se sienta en cuclillas empujando con los brazos, levanta el brazo derecho, cae ladeado y rueda boca abajo |
| De costado (extremidades rectas) | Lleva brazos y piernas hacia la espalda: cae boca abajo |
| Enderezar (de costado y doblado) | Pone todo recto y vuelve a mirar |
| Del revés (sobre la tapa) | Pasa los brazos por encima: queda boca arriba |

Las rutinas no están animadas: son posiciones que se piden a los motores, con sus límites de par y velocidad. Si la física no lo permite, el robot no se mueve.

---

## 3. Resultados (`src/proteo/fase9.test.ts`, 9 pruebas)

| Caso | De vuelta en cuatro ruedas | Rutinas que usó |
|---|---|---|
| Boca abajo | 8,3 s | boca abajo |
| Boca arriba | 17,6 s | boca arriba → boca abajo |
| Costado izquierdo | 9,4 s | boca abajo (al relajarse ya cae boca abajo) |
| Costado derecho | 11,4 s | costado → boca abajo |
| Volcado por un golpe lateral (250 N durante 0,3 s) | unos 22 s después del golpe | enderezar → boca arriba → boca abajo |

En todos los casos termina así:
- cabeceo entre −82° y −68°;
- las cuatro ruedas cargadas a más de 10 N;
- ninguna otra parte del cuerpo toca el suelo;
- par de cada motor dentro de su pico.

Después conduce 2 s hacia delante, para comprobar que vuelve a funcionar normal. En cuatro ruedas parado, no se cree volcado. Es determinista. La batería no se corta en ningún caso.

En la web: situación «Tumbado boca arriba», o el botón «Volcar» en cuatro ruedas. Se ve la rutina, el movimiento y los intentos.

---

## 4. Lo que no funcionó

- **Boca abajo, empujando con los brazos hacia los pies.** El torso volcaba sobre su tapa y quedaba del revés. La solución fue pasar los brazos por encima, hacia delante.
- **Boca arriba, rodar de lado.** No hubo forma. La espalda mide 24 cm de ancho y es plana, y piernas y zapatas apuntalan el cuerpo como un trípode. **La aleta dorsal tampoco lo arregló.** Se quedó porque no estorba, pero no hace lo que esperábamos. La salida fue sentarse primero y caer ladeado.
- **La batería se cortaba.** En el suelo, la suspensión pedía la postura de cuatro ruedas con las 18 juntas a la vez. Saturadas, pedían unos 127 A, y la protección de la batería cortaba (por debajo de 18 V). Ahora, tumbado, el robot arranca ya en «caído» y no intenta esa postura.
- **Clasificar mientras rodaba** daba casos equivocados. Por eso espera al giróscopo.

---

## 5. Efectos en las fases anteriores

El torso cambió de forma y de masa, así que repetimos todas las pruebas:

| Fase | Qué pasó | Ajuste |
|---|---|---|
| 2 y 5 | Masa 15,01 kg | Pruebas actualizadas |
| 4 | Fuerza sostenida: 12 N en un sentido en vez de 15 | Inclinación máxima contra la fuerza: 5 cm. Con 15 N aguanta delante y detrás |
| 6 | Al apoyarse, unos brazos se descargaban 0,35 s (límite 0,3) | Inclinación al apoyarse: 0,2 (antes 0,18). Máximo descargado: 0,20 s |
| 7 | — | Margen en el gateo 2,3 cm; un muslo roza el torso sin hundirse |

**La fuerza sostenida es frágil.** Barrimos la inclinación máxima de 4 a 6 cm. Solo 5 cm da 15 N en los dos sentidos; 4,5 cm lo daba con el modelo anterior. El valor está en el límite de lo que aguanta y cambia con detalles pequeños del modelo. No es un margen cómodo, y lo dejamos escrito.

---

## 6. Limitaciones

- **Es lento:** de 8 a 24 s según cómo cayó.
- **Solo en llano.** No se ha probado en pendiente, ni junto a una pared o un escalón.
- **De pie (sobre las zapatas)** no se cae como caso aparte: la rutina «derecho» no existe.
- **Rutinas fijas.** Se encontraron probando, no se planifican. Un caso que no esté en la tabla agota los intentos.
- **Par al 100 %:** algunos motores llegan a su pico (sin pasarlo) al sentarse.
- **Los eslabones se tocan entre sí.** No se atraviesan, pero se rozan.

---

## 7. Pruebas

- Clasificación de cómo está tumbado.
- Los cuatro casos tumbado: acaba en cuatro ruedas antes de 21 s, con orientación, cargas, par y autocolisión dentro de los límites, y después conduce.
- Volcado por un golpe lateral: lo detecta en el mismo segundo y se levanta.
- En cuatro ruedas quieto: no se cree volcado.
- Reglas: `recovery.ts` y `transform.ts` no leen la verdad del simulador. Determinismo.

Todo el proyecto: 251 pruebas pasan (1 omitida).

La siguiente fase es la 10: sensores de 360° ([fase10-percepcion.md](fase10-percepcion.md)).
