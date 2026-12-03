# Proteo — Fase 14: una IA que elige el modo

> **Cuerpo v2.** Esta fase se hizo con el cuerpo v1. Con el v2 (ruedas de 17 cm, brazos más fuertes) se repitieron sus pruebas y algunos números cambiaron: ver [v2-a-cuerpo-todo-terreno.md](v2-a-cuerpo-todo-terreno.md).

Proteo puede cruzar un escalón de dos maneras:

| Modo | Velocidad | Escalones |
|---|---|---|
| Cuatro ruedas | Rápido, gasta poco | Sube unos 2 cm, y solo si el suelo agarra |
| A cuatro patas (Fase 7) | Unos 35–95 s por escalón, de 10 a 100 veces más energía | Hasta 4–5 cm |

Hasta ahora lo elegía la persona. Ahora lo elige el robot con lo que miden sus sensores, pesando el riesgo, la energía y el tiempo, como pedía el plan de la Fase 1. La IA está aprendida de ensayos con la física, no escrita a mano.

---

## 1. Lo que mide (`perceive` en `src/proteo/ai.ts`)

Parado 2 s delante del tramo, con el mapa de la Fase 11 y el suelo de la Fase 12, mira un pasillo de 40 cm de ancho, de 15 cm a 1,2 m por delante.

- **Altura del escalón.** Lo más alto que vio, sin el 2 % más alto (puntos sueltos con ruido). Sale aproximadamente 1 cm por encima de la verdadera: en llano mide 1,2–1,4 cm. Es un sesgo constante, y el modelo lo aprende.
- **Agarre.** El peor plausible del suelo reconocido, sin las dos celdas peores.
- **Celdas vistas.** Si ve menos de 40, no decide: no ha visto el tramo. Delante de un escalón alto se ven unas 80, porque el escalón tapa lo de detrás.

## 2. Los ensayos (`aitrial.ts`, `ai.data.test.ts`, `ai-data.json`)

Cada ensayo sigue cuatro pasos:

1. Monta el escalón con su suelo.
2. El robot lo mide con sus sensores.
3. Intenta cruzarlo en un modo, sin el freno por cámaras, que vería el escalón como obstáculo.
4. El banco apunta qué pasó: si cruzó, cuánto tardó y cuántos Wh gastó.

Cruzar es tener las cuatro ruedas arriba sin volcar y sin que nada que no sea una rueda toque el terreno. Un golpe cuenta como fallo. Límites: 15 s en ruedas y 150 s a cuatro patas.

| Conjunto | Escalones | Ensayos |
|---|---|---|
| Entrenamiento | 0 a 6 cm, cada centímetro | 70 |
| Validación | 0,5 a 5,5 cm (los intermedios) | 60 |

En los dos conjuntos: cinco suelos (hormigón, madera, chapa, baldosa mojada, hielo) y los dos modos. Tardaron unos 13 minutos en cuatro procesos.

Lo que salió:

- **Ruedas.** Suben 1 cm en todos los suelos. 2 cm solo en hormigón (2,4 s) y madera (7,3 s); en chapa, mojado y hielo patinan contra el borde. 3 cm, nunca.
- **A cuatro patas.**
  - Sube hasta 4 cm en todos los suelos.
  - 5 cm en hormigón, madera y hielo.
  - En chapa y mojado a 5 cm, y en todos a 6 cm, la espinilla toca el borde.
  - Tarda de 35 a 97 s y gasta de 0,8 a 2,6 Wh.

## 3. Lo que aprende y lo que decide

- **Para cada modo:**
  - una regresión logística da la probabilidad de cruzar con [altura medida, agarre];
  - una lineal da el tiempo y la energía cuando cruza;
  - del intento fallido se guarda el tiempo y la energía medios perdidos.
- **Coste esperado, en segundos equivalentes:**
  - si cruza: tiempo + energía × peso;
  - si falla: lo perdido en el intento + el riesgo (golpe o atasco) + no haber llegado (600 s, lo mismo que no intentarlo).
- **Elige** el modo de menor coste entre los que pasan de una probabilidad mínima. Si ninguno pasa, no cruza.

| Prioridad | Peso de 1 Wh | Riesgo | Probabilidad mínima |
|---|---|---|---|
| Equilibrada | 60 s | 120 s | 60 % |
| Rápida | 10 s | 40 s | 40 % |
| Segura | 60 s | 600 s | 90 % |
| Ahorro de batería | 400 s | 120 s | 60 % |

## 4. Resultados (`src/proteo/fase14.test.ts`, 10 pruebas)

**Predecir.** En los 60 ensayos de validación, que no vio al entrenar, acierta si cada modo cruza en 55: un 92 %.

**Decidir.** En los 30 terrenos de validación, con lo que pasó de verdad en cada ensayo y la prioridad equilibrada:

| | IA | Siempre ruedas | Siempre a cuatro patas | El mejor sabiendo el resultado |
|---|---|---|---|---|
| Cruza | 23 | 11 | 24 | 24 |
| Falla (golpe o atasco) | 2 | 19 | 6 | 0 |
| Tiempo total | 1.469 s | 299 s | 2.159 s | 1.096 s |
| Energía | 36,5 Wh | 9,6 Wh | 54,1 Wh | 27,3 Wh |
| Coste | 8.096 | 14.558 | 9.725 | 6.335 |

- Mejora a los dos modos fijos: falla 2 veces frente a 6, y tarda un 32 % menos que gateando siempre.
- Queda un 28 % por encima del mejor posible.
- Con la prioridad «segura» falla solo 1 vez y cruza 20 de 30. La prioridad cambia decisiones.

**Con la física.** El robot mira, decide y cruza:

| Tramo | Elige | Resultado |
|---|---|---|
| 1 cm de hormigón | Ruedas | Cruza |
| 4 cm de hormigón | A cuatro patas | Cruza |
| 2 cm de hielo | A cuatro patas (las ruedas patinarían) | Cruza |

Ninguno con golpes ni vuelcos.

**Reglas.**
- `ai.ts` no lee la verdad del simulador: ni el material ni la altura reales.
- Sin haber visto el pasillo, no decide.
- Entrenar es determinista, y un ensayo guardado se repite exactamente igual con la física.

**En la web.** Situación nueva: «Escalón delante: la IA elige cómo cruzarlo».

- Se elige la altura (0–6 cm), el suelo y la prioridad.
- «Decidir y cruzar» muestra lo que mide y, para cada modo, la probabilidad, el tiempo, la energía y el coste. Después cruza.
- En cuatro ruedas para al recorrer 1 m según su odometría. A cuatro patas, la odometría no avanza: gatea el tiempo que predice más un 30 % y vuelve a rodar.

## 5. Dónde se equivoca

- **Demasiado prudente con escalones de 1,5 y 2,5 cm.**
  - A 1,5 cm, las ruedas habrían cruzado en todos los suelos, pero elige gatear, unos 45 s en vez de 2.
  - A 2,5 cm en hormigón pasa lo mismo.
  - La causa: el modelo es lineal en la altura y el agarre, y la frontera real no lo es. En el entrenamiento, a 2 cm las ruedas fallaron en tres de cinco suelos, y eso baja la probabilidad de todos los escalones de alrededor.
- **Dos golpes.** A 4,5 cm en hormigón y en baldosa mojada eligió gatear y la espinilla tocó el borde. El modelo de gateo da casi el 100 % hasta 5 cm, y el límite real es irregular (5 cm en hielo sí, 4,5 cm en hormigón no).
- **Pocos datos.** 70 ensayos y dos rasgos. Ni la forma del escalón ni la pendiente entran en la decisión.
- **Solo dos modos.** Las dos ruedas y los saltos no se evalúan. El salto de la Fase 8 es solo vertical: no sirve para subir.
- **Quita el freno por cámaras para cruzar.** Decide que el escalón se puede pasar, y el freno no lo sabe. Mientras cruza, nada lo para si aparece algo más.
- **El final del gateo es por tiempo,** no por lo que mide: a cuatro patas la odometría de ruedas no avanza.

Todo el proyecto: 290 pruebas pasan (2 omitidas: la generación de ensayos y una antigua).

La siguiente fase es la 15: la mina.
