<!-- CONTEXT: scope=adr | dependencias=adr/ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md,adr/ADR-264-El-OCR-Lee-Una-Segunda-Vez-Solo-La-Tinta-Que-Falto.md,adr/ADR-265-Una-Hoja-Dudosa-No-Se-Lee-Entera-En-Los-Cuatro-Angulos.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-268: Una foto no se gira al convertir

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-24
- Alcance: `shared` (`OcrOrientationResult`), `ocr-engine`, `packages/anonymization-core/src/file-tools.ts`
- Relacionados: [ADR-190](ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md),
  [ADR-264](ADR-264-El-OCR-Lee-Una-Segunda-Vez-Solo-La-Tinta-Que-Falto.md),
  [ADR-265](ADR-265-Una-Hoja-Dudosa-No-Se-Lee-Entera-En-Los-Cuatro-Angulos.md)

## Contexto

Una foto no tiene un sentido de lectura. El detector del giro no responde, y la hoja se lee entera en los cuatro ángulos buscando un
texto que no existe. En un documento de 58 hojas leídas, casi todas fotos, girarlas es la mitad de la lectura.

## Decisión

1. **Una hoja entera no se prueba en otros ángulos** si se cumplen las tres:
   - más del 25 % de la hoja es oscura;
   - el detector del giro no dio un veredicto;
   - la primera lectura trae dos palabras claras o menos. Una palabra clara es la de ADR-265: confianza de 0,8 y tres letras o números.
2. **La segunda lectura (ADR-264) se hace igual.** Es la que encuentra letras que la primera no vio.
3. **Solo si se pide**: `OcrPageRequest` suma `skipPhotoTurns`. Lo usa «Convertir archivos». **La anonimización no lo pide y no cambia**:
   ahí un dato que no se lee es un dato que queda a la vista.
4. **`OcrOrientationResult` suma `darkRatio`**, opcional: la parte de la hoja que es más oscura que el papel. Papel es el tono claro
   más repetido, y oscuro, 55 tonos por debajo: el mismo criterio con que el conversor reconoce una foto. Se mide sobre los píxeles que
   ya se recorren para `inkRatio`. Si falta, la hoja se gira como siempre.

## Medición

**Tiempo a Word**, en una MacBook Air M1 de 8 GB: el documento de fotos pasa de 139 a 73 s, y uno con pocas fotos, de 108 a 101 s. En los
que no tienen fotos no cambia. Los archivos de Word salen idénticos.

**Qué texto se pierde.** Los tres documentos con fotos suman 11.066 palabras claras; no girarlas pierde 3 (calculado). Con el cambio hecho, en los
archivos de texto cambian los restos que el OCR cree ver en las fotos, y casi ninguna palabra.

**Qué pasa con las hojas oscuras que sí tienen texto.** Se leyeron 31 hojas oscuras distintas, de otros documentos; 12 tenían diez
palabras claras o más. La regla no corta ninguna. Giradas a propósito 90, 180 y 270 grados, corta 2 de 36: las dos son la misma hoja,
mal leída aun derecha. Es una muestra chica, de 9 documentos.

## Consecuencias

- Una hoja oscura, girada y con texto que el detector no reconoce puede quedar sin leer al convertir. A Word va como imagen y se
  avisa; en un texto falta.
- Los documentos sin fotos no cambian.

## Descartado

- **Separar las fotos antes de leer, solo por lo oscuras**: 12 de esas 31 hojas tenían texto, y una, 658 palabras claras.
- **Saltear también la segunda lectura**: ahorra más, un 68 % en vez de un 50 % en el documento de fotos, pero pierde 13 palabras claras
  en vez de 3.
