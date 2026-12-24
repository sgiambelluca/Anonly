<!-- CONTEXT: scope=medicion | dependencias=adr/ADR-270-Un-Escaneo-Con-Un-Sello-Se-Lee-Con-OCR.md,roadmap/Plan_1.3.md | audiencia=humanos+IA | fase=1.3 -->

# Anonimizar con la 1.3 contra la 1.2

- **Fecha**: 2026-12-24. **Equipo**: MacBook Air M1 de 8 GB, perfil Medio, app Electron compilada.
- **Qué se midió**: desde que se importa el PDF hasta que se puede revisar. Una corrida por versión y documento.
- **Cómo se comparan los resultados**: por cantidades y por coincidencia exacta de cada valor.
- **Documentos**: los de la campaña del conversor (`Conversor_Base_Mac_8GB_2026-12-23.md`).

## Lo que apareció: escaneos que nadie leía

En las dos versiones, C1, C2 y C3 no pasaban por el OCR, y 8 hojas de C6 tampoco. Tienen una marca y un renglón escritos encima de la foto.
Lo corrige [ADR-270](../../../adr/ADR-270-Un-Escaneo-Con-Un-Sello-Se-Lee-Con-OCR.md).

| Documento | Hojas leídas | Datos distintos tapados | Tiempo (s) | Pico (MiB) |
| --- | --: | --: | --: | --: |
| C1 | 0 → 4 | 5 → 30 | 2,0 → 13,5 | 1480 → 1483 |
| C2 | 0 → 11 | 4 → 340 | 2,3 → 55,0 | 1763 → 1495 |
| C3 | 0 → 19 | 9 → 126 | 2,9 → 65,3 | 1435 → 1937 |
| C6 | 0 → 27 | 285 → 293 | 27,7 → 91,1 | 1932 → 2169 |
| C7, sin marca | 20 → 20 | 71 → 71 | 45,1 → 38,3 | 1935 → 1487 |
| C8, texto nativo | 0 → 0 | 117 → 117 | 33,2 → 37,3 | 1764 → 1829 |

Se encuentran todos los valores que tapaba la 1.2. En C6, tres organizaciones pasan de taparse solas a sugerirse con «?»; ya pasaba antes
de ADR-270. No se revisó cuántos de los nuevos son falsos positivos.

C5 no se puede comparar: tres de sus páginas están giradas y tienen texto, y la 1.2 rechaza el documento. Con
[ADR-271](../../../adr/ADR-271-Una-Pagina-Girada-Con-Texto-Se-Anonimiza.md) la 1.3 lo analiza entero en 279,9 s, con un pico de 1762 MiB:
16 hojas pasan por el OCR y las demás ya traen el texto del escáner. Tapa datos en las tres páginas giradas.

## El OCR de la 1.3 contra el de la 1.2

Para comparar solo el OCR, se le puso ADR-270 a una copia de la 1.2. C7 no lo necesita.

| Documento | Hasta terminar el OCR (s) | Pico (MiB) | Palabras claras | Claras perdidas |
| --- | --: | --: | --: | --: |
| C1 | 12,7 → 9,0 | 1602 → 1483 | 503 → 517 | 0 |
| C2 | 61,0 → 41,5 | 1912 → 1495 | 1484 → 1532 | 0 |
| C3 | 83,1 → 52,2 | 2239 → 1937 | 1949 → 2051 | 0 |
| C6 | 108,4 → 57,1 | 2352 → 2169 | 137 → 142 | 23 |
| C7 | 31,9 → 24,5 | 1935 → 1487 | 3704 → 3704 | 0 |

- **Clara**: confianza de 0,9 o más y tres letras o números.
- De las 23 perdidas en C6, 22 son del renglón repetido en todas las hojas, que se busca igual en el texto nativo.
- **Valores con números**: en C2 falta uno que la 1.2 había leído con 0,55 de confianza, y en C6 otro, de una hoja sin palabras claras
  fuera del renglón. En C3 aparece uno más.
- Los nombres, las organizaciones y las direcciones cambian en los dos sentidos: el modelo es sensible a la lectura de alrededor. La
  cantidad tapada queda parecida (29 y 30, 346 y 340, 125 y 126, 291 y 293).

## Tablas de costado

32 hojas sintéticas: ocho tablas en las cuatro posiciones, a 300 dpi.

- La regla de lectura segura contaba los números. Una tabla de 630 números girada 90° se dio por buena patas para arriba: 1 acierto,
  contra 628 de la 1.2. Con la corrección (ADR-190 y ADR-265: hacen falta palabras con letras) son 628.
- **Una tabla de apellidos en mayúscula** a 90° y a 180° no se leía: el OSD elige mal y no se probaba el ángulo correcto. La 1.2 acertaba
  50 y 0 de 198. Con el tanteo de ADR-265 §6 son 189 y 188. Las otras dos tablas que se repitieron no empeoran, y C2, C3 y C6 dan los
  mismos datos y las mismas palabras que antes de ese cambio.
