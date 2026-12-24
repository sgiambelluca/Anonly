<!-- CONTEXT: scope=adr | dependencias=adr/ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md,adr/ADR-265-Una-Hoja-Dudosa-No-Se-Lee-Entera-En-Los-Cuatro-Angulos.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-269: Un «al revés» dudoso se lee primero derecho

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-24
- Alcance: `shared` (`OcrOrientationResult`), `ocr-engine`
- Relacionados: [ADR-190](ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md),
  [ADR-265](ADR-265-Una-Hoja-Dudosa-No-Se-Lee-Entera-En-Los-Cuatro-Angulos.md)

## Contexto

Cuando el detector del giro dice que una hoja está al revés (180°), se lee entera así y después derecha, y queda la mejor (ADR-190 §2).
En los documentos de la campaña lo dijo en 14 hojas y en 12 ganó la derecha. La lectura al revés es además la más lenta: en una hoja llevó
6,5 s, contra 4,4 de la derecha.

## Decisión

1. **Si el detector dice 180° con una seguridad menor que 3, la hoja se lee primero derecha.** Si esa lectura es segura (ADR-265 §1),
   termina ahí. Si no, se lee también al revés y se elige igual que siempre.
2. **Es para toda lectura de una hoja entera con tinta**, también al anonimizar: se comparan las mismas dos lecturas con la misma regla,
   y una lectura segura ya alcanzaba para no seguir.
3. **No cambia** con seguridad de 3 o más, con 90° o 270°, en un recorte de región ni en una hoja casi sin tinta, donde se hace una sola
   lectura.
4. **`OcrOrientationResult` suma `confidence`**, opcional: la seguridad que da el detector, sin tope. Está solo si hay veredicto. Si
   falta, se respeta el orden de siempre.

## Medición

**Tiempo.** Baja el 9 % de la lectura en un documento de la campaña, el 4 % en otro y el 3 % en otro. En los demás no hay hojas así y no
cambia. El texto y el Word salen idénticos en los seis que se midieron.

**El corte.** Se le preguntó el giro al detector en 207 hojas de cinco documentos, como vienen y dadas vuelta a propósito:

| Seguridad menor que | Dice 180° en una hoja como viene (18) | Dice 180° en una hoja dada vuelta (121) |
| --- | --: | --: |
| 2 | 10 | 15 |
| **3** | **15** | **34** |
| 4 | 15 | 47 |
| 5 | 17 | 58 |

Entre las 18 hay por lo menos dos en las que gana la lectura al revés. Con 3 se arregla la mayoría de los errores, y en un documento
escaneado al revés paga una lectura de más cerca de una hoja de cada cuatro.

## Descartado

- **Leer siempre primero derecho**: duplica la lectura de un documento escaneado al revés.
- **Comparar los dos sentidos con un recorte**: son dos lecturas más en todas esas hojas. Lo que ahorra se va casi todo en los recortes.
- **No creerle al detector por debajo de 3**: con el mismo corte acierta en muchas hojas que sí están al revés.
