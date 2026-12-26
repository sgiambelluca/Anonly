# @anonly/react-client

## 1.3.2

### Patch Changes

- @anonly/anonymization-core@1.3.2
- @anonly/convert-engine@1.3.2
- @anonly/export-engine@1.3.2
- @anonly/ner-engine@1.3.2
- @anonly/ocr-engine@1.3.2
- @anonly/pdf-engine@1.3.2
- @anonly/render-engine@1.3.2

## 1.3.1

### Patch Changes

- @anonly/anonymization-core@1.3.1
- @anonly/convert-engine@1.3.1
- @anonly/export-engine@1.3.1
- @anonly/ner-engine@1.3.1
- @anonly/ocr-engine@1.3.1
- @anonly/pdf-engine@1.3.1
- @anonly/render-engine@1.3.1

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
  - @anonly/anonymization-core@1.3.0
  - @anonly/convert-engine@1.3.0
  - @anonly/export-engine@1.3.0
  - @anonly/ner-engine@1.3.0
  - @anonly/ocr-engine@1.3.0
  - @anonly/pdf-engine@1.3.0
  - @anonly/render-engine@1.3.0

## 1.2.0

### Minor Changes

- 17e67da: - Ahora podés abrir archivos de Word, Excel y PowerPoint (.docx, .xlsx y .pptx) e imágenes JPEG, PNG, TIFF, WebP, GIF, BMP y AVIF.
  - Podés exportar en PDF/A de imagen o con texto para buscar y copiar. Si abrís un .docx compatible, también podés guardar un Word limpio y editable.
  - El modo Iniciales reemplaza nombres de personas por sus iniciales. En Configuración podés pedir que se lea también la imagen de los escaneos que ya traen texto.

### Patch Changes

- Updated dependencies [17e67da]
  - @anonly/anonymization-core@1.2.0
  - @anonly/convert-engine@1.2.0
  - @anonly/export-engine@1.2.0
  - @anonly/ner-engine@1.2.0
  - @anonly/ocr-engine@1.2.0
  - @anonly/pdf-engine@1.2.0
  - @anonly/render-engine@1.2.0

## 1.1.0

### Minor Changes

- - «Formatos de detección» desde la pantalla de inicio: árbol de tipos y formatos, generador de piezas con prueba en vivo, y exportar e importar formatos (ADR-227, ADR-228).
  - Tipos del documento en el panel de entidades, «Nuevo tipo» en línea en los selectores, subnivel por formato y cuatro filtros (ADR-224 a ADR-226, ADR-229).
  - El tooltip del visor nombra el formato del usuario, el aviso de formatos salteados llega también al exportar y Configuración lista los atajos (ADR-229).
  - Un clic sobre una entidad del visor la selecciona en el panel. Los globos «Agregar como…» y los menús quedan enteros dentro del área visible (ADR-207).
  - «Acerca de» dice quién hace Anonly y cómo escribirle (ADR-234).

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @anonly/pdf-engine@1.1.0
  - @anonly/render-engine@1.1.0
  - @anonly/anonymization-core@1.1.0
  - @anonly/export-engine@1.1.0
  - @anonly/ner-engine@1.1.0
  - @anonly/ocr-engine@1.1.0

## 1.0.2

### Patch Changes

- 8a1dbcf: - El aviso de espacio justo (]↔[) muestra cómo queda el texto hoy y cómo quedaría con cada salida, y aplica la que elegís. «Dejarlo a la vista» confirma con un aviso y se puede deshacer (ADR-215).
  - «Eliminar entidad» pide confirmación con un diálogo que muestra qué pasa con el texto: queda a la vista en todas sus apariciones (ADR-215).
  - La versión del pie de inicio abre «Novedades», con lo que trae cada versión (ADR-216).
- fcee056: Cambia la detección y el PDF exportado: el mismo documento puede dar un resultado distinto que en la versión anterior.

  - Una dirección incluye la altura que la sigue: «Maipú 1434» se tapa entera, y antes quedaba el número a la vista (ADR-212).
  - Se reconoce una dirección precedida por «calle», «Av.» o una expresión de domicilio, también en mayúsculas, aunque el modelo no reconozca el nombre de la calle (ADR-217).
  - En texto en mayúsculas, una dirección que chocaba con el patrón de patente («AVENIDA DEL MAR 450») ya no deja la calle a la vista (ADR-214).
  - En escaneos de baja resolución se detecta el email cuando la lectura confunde la `@` con una `Q` (ADR-211).
  - Una página casi vacía con tinta y sin orientación reconocida prueba los cuatro ángulos para recuperar un renglón de costado (enmienda RC de ADR-190).
  - Cuando una etiqueta no entra en el lugar del dato, el resto del renglón se corre con su letra original, igual a cualquier zoom y en el PDF exportado (ADR-210).
  - Al cambiar entre Original y Anonimizado después de un zoom o de una edición, la página se ve nítida, y bajo «Anonimizado» nunca se muestra la imagen original (ADR-213).

- 1d0b02b: - La búsqueda y la selección sobre la vista anonimizada siguen la posición visible del texto, incluso cuando una etiqueta desplaza el resto del renglón. El texto tapado queda fuera de la selección (ADR-204).
  - Si editás después de exportar, el diálogo avisa que hay cambios pendientes y permite generar una copia actualizada (ADR-205).
  - Los menús de las entidades se mantienen dentro del área visible y un selector abierto en Configuración se cierra sin cerrar el diálogo (ADR-207).
  - Los avisos breves se sustituyen y duran tres segundos; eliminar una entidad conserva la acción Deshacer y el aviso saliente deja de recibir foco.
  - La búsqueda manual de actualizaciones confirma cuando el actualizador informa que estás usando la última versión; no confirma ante una búsqueda omitida o fallida (ADR-206).
- Updated dependencies [fcee056]
- Updated dependencies [1d0b02b]
  - @anonly/ocr-engine@1.0.2
  - @anonly/ner-engine@1.0.2
  - @anonly/render-engine@1.0.2
  - @anonly/anonymization-core@1.0.2
  - @anonly/export-engine@1.0.2
  - @anonly/pdf-engine@1.0.2

## 1.0.1

### Patch Changes

- Las actualizaciones muestran el avance de la descarga en una tarjeta, se instalan sin asistente y, con «Instalar automáticamente», al cerrar Anonly (en macOS, al abrirlo). El instalador se vuelve a verificar antes de usarse y Windows lo vuelve a correr si la instalación se corta (ADR-197). El instalador de Windows se publica con el nombre que indica su manifiesto (ADR-198).
  - @anonly/anonymization-core@1.0.1
  - @anonly/export-engine@1.0.1
  - @anonly/ner-engine@1.0.1
  - @anonly/ocr-engine@1.0.1
  - @anonly/pdf-engine@1.0.1
  - @anonly/render-engine@1.0.1

## 1.0.0

### Minor Changes

- df0c629: La búsqueda automática de actualizaciones se puede apagar desde Configuración (ADR-188).

### Patch Changes

- 6d989b3: El instalador incluye los textos de licencia del software de terceros que distribuye, y «Acerca de» lista los componentes principales (ADR-196).
  - @anonly/anonymization-core@1.0.0
  - @anonly/export-engine@1.0.0
  - @anonly/ner-engine@1.0.0
  - @anonly/ocr-engine@1.0.0
  - @anonly/pdf-engine@1.0.0
  - @anonly/render-engine@1.0.0

## 0.9.2

### Patch Changes

- 9058528: Corrige el empaquetado de macOS para publicar un instalador universal y un único appcast de Sparkle.
- Updated dependencies [9058528]
  - @anonly/anonymization-core@0.9.2
  - @anonly/export-engine@0.9.2
  - @anonly/ner-engine@0.9.2
  - @anonly/ocr-engine@0.9.2
  - @anonly/pdf-engine@0.9.2
  - @anonly/render-engine@0.9.2

## 0.9.1

### Patch Changes

- @anonly/anonymization-core@0.9.1
- @anonly/export-engine@0.9.1
- @anonly/ner-engine@0.9.1
- @anonly/ocr-engine@0.9.1
- @anonly/pdf-engine@0.9.1
- @anonly/render-engine@0.9.1
