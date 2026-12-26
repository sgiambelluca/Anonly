# @anonly/anonymization-core

## 1.3.2

### Patch Changes

- @anonly/convert-engine@1.3.2
- @anonly/event-system@1.3.2
- @anonly/export-engine@1.3.2
- @anonly/grouping-engine@1.3.2
- @anonly/ner-engine@1.3.2
- @anonly/ocr-engine@1.3.2
- @anonly/pdf-engine@1.3.2
- @anonly/regex-engine@1.3.2
- @anonly/render-engine@1.3.2
- @anonly/shared@1.3.2

## 1.3.1

### Patch Changes

- @anonly/convert-engine@1.3.1
- @anonly/event-system@1.3.1
- @anonly/export-engine@1.3.1
- @anonly/grouping-engine@1.3.1
- @anonly/ner-engine@1.3.1
- @anonly/ocr-engine@1.3.1
- @anonly/pdf-engine@1.3.1
- @anonly/regex-engine@1.3.1
- @anonly/render-engine@1.3.1
- @anonly/shared@1.3.1

## 1.3.0

### Minor Changes

- 0c087af: - Podés abrir varios documentos a la vez, cada uno en su pestaña. Mientras revisás el primero, Anonly analiza los siguientes, y podés pausar, reordenar o cancelar la espera.
  - «Convertir archivos», desde Inicio, pasa un PDF a Word, Excel, PowerPoint, imágenes, texto o Markdown, y un Office o una imagen a PDF. No anonimiza: el archivo sale con todo su contenido.
  - En la misma pantalla podés unir, separar, ordenar, recortar, numerar, comprimir, comparar, completar y firmar, limpiar, reparar, proteger con contraseña y pasar a PDF/A, y hacer que un escaneo se pueda buscar.
  - Un PDF escaneado con una marca de agua o un sello encima ahora se lee con OCR. Antes Anonly buscaba datos solo en la marca, y lo que estaba en la foto quedaba sin tapar. Si anonimizaste un documento así con una versión anterior, revisalo.
  - Un PDF con páginas giradas y texto ahora se puede anonimizar. Antes no se podía abrir.
  - En Windows, el clic derecho sobre un archivo suma «Convertir con Anonly».
  - Cambia la lectura de escaneos y la posición de algunos textos: el mismo documento puede dar un resultado distinto que en la versión anterior. Se corrigieron casos en que el tapado podía quedar corrido: renglones escritos en varios pedazos, texto subido o bajado, letras con espaciado propio, y sellos o anotaciones con su propia medida.
  - Cancelar una exportación ya no puede dejar un archivo que se confunda con el de la exportación siguiente.

### Patch Changes

- Updated dependencies [0c087af]
  - @anonly/convert-engine@1.3.0
  - @anonly/export-engine@1.3.0
  - @anonly/event-system@1.3.0
  - @anonly/grouping-engine@1.3.0
  - @anonly/ner-engine@1.3.0
  - @anonly/ocr-engine@1.3.0
  - @anonly/pdf-engine@1.3.0
  - @anonly/regex-engine@1.3.0
  - @anonly/render-engine@1.3.0
  - @anonly/shared@1.3.0

## 1.2.0

### Minor Changes

- 17e67da: - Ahora podés abrir archivos de Word, Excel y PowerPoint (.docx, .xlsx y .pptx) e imágenes JPEG, PNG, TIFF, WebP, GIF, BMP y AVIF.
  - Podés exportar en PDF/A de imagen o con texto para buscar y copiar. Si abrís un .docx compatible, también podés guardar un Word limpio y editable.
  - El modo Iniciales reemplaza nombres de personas por sus iniciales. En Configuración podés pedir que se lea también la imagen de los escaneos que ya traen texto.

### Patch Changes

- Updated dependencies [17e67da]
  - @anonly/convert-engine@1.2.0
  - @anonly/export-engine@1.2.0
  - @anonly/event-system@1.2.0
  - @anonly/grouping-engine@1.2.0
  - @anonly/ner-engine@1.2.0
  - @anonly/ocr-engine@1.2.0
  - @anonly/pdf-engine@1.2.0
  - @anonly/regex-engine@1.2.0
  - @anonly/render-engine@1.2.0
  - @anonly/shared@1.2.0

## 1.1.0

### Minor Changes

- - Tipos de entidad del usuario, guardados o del documento, con su etiqueta, sus versiones cortas y su modo (ADR-219, ADR-225).
  - Formatos armados con piezas y recorridos en tiempo lineal; el catálogo de Argentina sale de un catálogo por país (ADR-220, ADR-221).
  - Dos formatos que se pisan van al panel de conflicto, que nace resuelto (ADR-222).
  - `DetectionConfig`, y exportar e importar formatos con `validateFormatsFile` (ADR-223).
  - La hoja de referencia del export se pagina y nombra los tipos propios. Un formato que falla no frena el análisis y se avisa en `skippedFormats`.

### Patch Changes

- - Baja el pico de memoria del segundo escaneo: el parseo suelta las imágenes de cada página, el kernel de Render suelta la página al terminar y el Orchestrator da de baja el pool ocioso de NER al empezar el OCR (ADR-230 a ADR-232).
- Updated dependencies
- Updated dependencies
  - @anonly/pdf-engine@1.1.0
  - @anonly/render-engine@1.1.0
  - @anonly/shared@1.1.0
  - @anonly/regex-engine@1.1.0
  - @anonly/grouping-engine@1.1.0
  - @anonly/export-engine@1.1.0
  - @anonly/event-system@1.1.0
  - @anonly/ner-engine@1.1.0
  - @anonly/ocr-engine@1.1.0

## 1.0.2

### Patch Changes

- 1d0b02b: - La búsqueda y la selección sobre la vista anonimizada siguen la posición visible del texto, incluso cuando una etiqueta desplaza el resto del renglón. El texto tapado queda fuera de la selección (ADR-204).
  - Si editás después de exportar, el diálogo avisa que hay cambios pendientes y permite generar una copia actualizada (ADR-205).
  - Los menús de las entidades se mantienen dentro del área visible y un selector abierto en Configuración se cierra sin cerrar el diálogo (ADR-207).
  - Los avisos breves se sustituyen y duran tres segundos; eliminar una entidad conserva la acción Deshacer y el aviso saliente deja de recibir foco.
  - La búsqueda manual de actualizaciones confirma cuando el actualizador informa que estás usando la última versión; no confirma ante una búsqueda omitida o fallida (ADR-206).
- Updated dependencies [fcee056]
- Updated dependencies [1d0b02b]
  - @anonly/regex-engine@1.0.2
  - @anonly/ocr-engine@1.0.2
  - @anonly/ner-engine@1.0.2
  - @anonly/grouping-engine@1.0.2
  - @anonly/render-engine@1.0.2
  - @anonly/shared@1.0.2
  - @anonly/event-system@1.0.2
  - @anonly/export-engine@1.0.2
  - @anonly/pdf-engine@1.0.2

## 1.0.1

### Patch Changes

- @anonly/event-system@1.0.1
- @anonly/export-engine@1.0.1
- @anonly/grouping-engine@1.0.1
- @anonly/ner-engine@1.0.1
- @anonly/ocr-engine@1.0.1
- @anonly/pdf-engine@1.0.1
- @anonly/regex-engine@1.0.1
- @anonly/render-engine@1.0.1
- @anonly/shared@1.0.1

## 1.0.0

### Patch Changes

- @anonly/event-system@1.0.0
- @anonly/export-engine@1.0.0
- @anonly/grouping-engine@1.0.0
- @anonly/ner-engine@1.0.0
- @anonly/ocr-engine@1.0.0
- @anonly/pdf-engine@1.0.0
- @anonly/regex-engine@1.0.0
- @anonly/render-engine@1.0.0
- @anonly/shared@1.0.0

## 0.9.2

### Patch Changes

- 9058528: Corrige el empaquetado de macOS para publicar un instalador universal y un único appcast de Sparkle.
- Updated dependencies [9058528]
  - @anonly/event-system@0.9.2
  - @anonly/export-engine@0.9.2
  - @anonly/grouping-engine@0.9.2
  - @anonly/ner-engine@0.9.2
  - @anonly/ocr-engine@0.9.2
  - @anonly/pdf-engine@0.9.2
  - @anonly/regex-engine@0.9.2
  - @anonly/render-engine@0.9.2
  - @anonly/shared@0.9.2

## 0.9.1

### Patch Changes

- @anonly/event-system@0.9.1
- @anonly/export-engine@0.9.1
- @anonly/grouping-engine@0.9.1
- @anonly/ner-engine@0.9.1
- @anonly/ocr-engine@0.9.1
- @anonly/pdf-engine@0.9.1
- @anonly/regex-engine@0.9.1
- @anonly/render-engine@0.9.1
- @anonly/shared@0.9.1
