<!-- CONTEXT: scope=adr | dependencias=adr/ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md,adr/ADR-264-El-OCR-Lee-Una-Segunda-Vez-Solo-La-Tinta-Que-Falto.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-265: Una hoja dudosa no se lee entera en los cuatro ángulos

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-23
- Alcance: `ocr-engine` y un campo opcional de `OcrPagePayload` (`Contracts.md` §7.1)
- Relacionados: [ADR-190](ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md),
  [ADR-264](ADR-264-El-OCR-Lee-Una-Segunda-Vez-Solo-La-Tinta-Que-Falto.md)

## Contexto

Cuando el detector de orientación no da un veredicto, ADR-190 lee la hoja entera en los cuatro ángulos y se queda con la
mejor lectura. La enmienda del 2026-12-23 corta antes si una lectura es segura: 20 palabras y una confianza de hoja de 0,8.

Quedan dos casos caros:

1. **Una hoja derecha con partes borrosas.** Tiene renglones enteros bien leídos, pero las manchas le bajan la confianza
   de la hoja y no llega a 0,8. Paga tres lecturas para nada.
2. **Una hoja muy cargada que no se lee en ningún ángulo**, como una fotocopia lavada o una foto con trama. Cada lectura
   puede llevar medio minuto. En un documento de 98 hojas, dos así se llevaban casi un tercio del tiempo.

## Decisión

1. **Una lectura también es segura si tiene texto de verdad**: 10 palabras o más con confianza de 80 y tres letras o
   más, que además son el 35 % o más de las palabras fiables. En una hoja mal girada salen palabras sueltas de una o
   dos letras, no eso. **Los números no cuentan** (corregido el 2026-12-24): contándolos, una tabla de 630 números girada
   90° se dio por buena leída patas para arriba, con 47 de confianza, y se acertó 1. Sin contarlos se aciertan 628.
2. **Una hoja cargada se tantea.** Si la primera lectura no es segura y tiene 100 palabras o más, los otros tres ángulos se
   prueban sobre un **recorte**: la ventana de la hoja, del 35 % del ancho y del alto, con más bordes de letra.
3. Pasa el ángulo cuyo recorte tiene una confianza mayor que la de la hoja por 0,05 o más, y cinco palabras fiables. Si
   pasan varios, el de más palabras fiables. **Solo ese ángulo se lee entero**, y compite con la primera lectura como hoy.
   Si no pasa ninguno, queda la primera.
4. Con menos de 100 palabras nada cambia: la lectura entera es barata y un recorte no alcanza para decidir.
5. El trabajo es el mismo `ocr-page`, con un campo opcional: `sample`.
6. **También se tantea si el OSD eligió un ángulo y se lee mal** (2026-12-24): 100 palabras o más y confianza de página por debajo de 0,5.
   Se prueban solo los ángulos que faltan. El OSD se equivoca con apellidos en mayúscula, y una sola palabra que parecía fiable cortaba
   la búsqueda. No vale para una región.

## Medición

141 hojas escaneadas a 200 dpi, con partes flojas, sin veredicto de orientación o al azar, leídas en los cuatro ángulos.
En 89 se sabe cuál es el derecho.

| | Hoy | Con este ADR |
| --- | --- | --- |
| Hojas derechas que se reconocen en la primera lectura | 58 de 89 | 86 de 89 |
| Lecturas mal giradas que se toman por seguras | 0 de 475 | 0 de 475 |
| Tiempo de lectura, con las hojas como llegan | 704 s | 399 s |
| Tiempo de lectura, con cada hoja girada de las cuatro formas | 966 s | 732 s |
| Veces que se elige mal el ángulo, con las cuatro formas | 16 de 356 | 9 de 356 |

El umbral se eligió sobre estas mismas hojas, y por eso se tomó uno más exigente que el mejor (8 palabras y 30 %).

## Consecuencias

- Menos tiempo donde más duele: en las computadoras con uno o dos lectores a la vez.
- Una hoja cargada decodifica la hoja en grises una vez por ángulo tanteado: 4 MB a 200 dpi, y unos 40 ms.
- Con el recorte se puede perder una hoja girada cuyo texto está todo fuera de la ventana. En la medición no pasó.

## Descartado

- **Tantear con el recorte todas las hojas**: en una de las hojas con poco texto eligió mal y se perdieron 567 letras de
  577.
- **Exigir una ventaja de 0,15 o más**: ahorra un 1 % más y duplica los errores.
