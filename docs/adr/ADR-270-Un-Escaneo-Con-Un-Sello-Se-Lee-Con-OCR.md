<!-- CONTEXT: scope=adr | dependencias=adr/ADR-065-OCR-Por-Region.md,adr/ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md,adr/ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-270: Un escaneo con un sello o una marca encima se lee con OCR

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-24
- Alcance: `shared` (`HiddenLayer`, dos constantes), `pdf-engine`, `grouping-engine`, façade
- Relacionados: [ADR-065](ADR-065-OCR-Por-Region.md), [ADR-245](ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md) (enmienda §2, §4 y §5),
  [ADR-258](ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md)

## Contexto

Una página va entera al OCR solo si no tiene ninguna palabra escrita. Una foto con una marca de agua o un renglón de sello encima tiene
algunas, así que no va. ADR-065 debía cubrirla leyendo la foto por región, pero pide un hueco libre de al menos el 40 % de la imagen: una
palabra en diagonal cruza el centro de la hoja y el hueco más grande queda en un tercio.

El resultado es que nadie lee la foto. Los datos salen a la vista, y sin aviso. Pasa desde la 1.0. En la campaña quedaron así dos
documentos enteros de 11 y 19 páginas, uno de 4 y 8 páginas de otro.

«Convertir archivos» no lo sufre: usa otra regla (una imagen de al menos el 60 % de la página y menos de 200 caracteres).

## Decisión

1. **Una página es un escaneo con poco texto** si tiene alguna palabra nativa y se cumplen las dos cosas:
   - una imagen cubre al menos `HIDDEN_LAYER_MIN_IMAGE_COVERAGE` (60 %) de la página, igual que en ADR-245 §2;
   - el contenido de la página tiene menos de `SPARSE_SCAN_MAX_CHARS` (200) caracteres, sin contar los espacios ni las anotaciones
     (firma digital, campos, notas).
2. **Va entera al OCR**, con el camino de ADR-245 §3: las palabras nativas pasan a `Page.hiddenLayer` y las de la página son las del OCR.
   Regex y NER buscan en las dos fuentes, así que un dato del sello no se pierde.
3. **No depende de `OcrConfig.readHiddenLayer`.** `HiddenLayer` suma `sparse?: true`, que marca estas páginas: `applyHiddenLayerOption` y
   `reanalyze` no las devuelven a la capa. Vale también si el poco texto es invisible: 200 caracteres no son la lectura de una hoja.
4. **En un Word** (`sourceFormat: "docx"`) las palabras nativas se quedan en la página, porque el Word limpio ubica cada dato por ellas. La
   foto entera se lee como región de ADR-065, sin pedir el hueco del 40 %, y lo que el OCR vuelve a leer del sello en el mismo lugar no se
   repite. «El mismo lugar» pide tamaños parecidos, con el tope de §5: la caja de una marca en diagonal contiene palabras ajenas. Una página con `origin` no entra en la regla.
5. **La fusión de ADR-245 §4 pide además tamaños parecidos**: la caja de la capa no puede tener más de
   `HIDDEN_LAYER_FUSION_MAX_AREA_RATIO` (4) veces el área de la del OCR. La caja de una marca en diagonal es un rectángulo enorme que
   contiene renglones ajenos: sin esto, un nombre de la foto haría descartar el nombre escrito en la marca, que quedaría a la vista.

## Medición

Con la app compilada, los datos distintos tapados pasan de 5 a 30, de 4 a 340, de 9 a 126 y de 285 a 293 en los cuatro documentos con estas
páginas, y se siguen encontrando todos los de antes. Un escaneo sin marca y un documento de texto quedan iguales
([informe](../roadmap/mediciones/transversal/Anonimizacion_1.3_Contra_1.2_2026-12-24.md)).

## Consecuencias

- Esas páginas tardan lo que tarda un escaneo. Antes no se leían.
- Una carátula con una foto de fondo y pocas letras también pasa por el OCR. Cuesta una lectura y no pierde nada.
- Lo que la marca pisa se puede leer mal.
- Siguen sin leerse: un escaneo con 200 caracteres escritos o más y la foto dividida por una marca, y la foto partida en tiras.
- En un Word, un renglón que la marca cruza puede quedar con la palabra de la marca en el medio.

## Descartado

- **Bajar el 40 % de ADR-065**: deja afuera lo que está debajo y del otro lado de la marca, porque lee una sola región.
- **Reconocer y borrar la marca de agua**: no hace falta para leer la foto, y un sello puede tener datos.
- **Avisar sin leer**: obliga a reconocer la página igual y deja el problema al usuario.
