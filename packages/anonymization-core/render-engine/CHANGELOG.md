# @anonly/render-engine

## 1.3.2

### Patch Changes

- @anonly/shared@1.3.2

## 1.3.1

### Patch Changes

- @anonly/shared@1.3.1

## 1.3.0

### Patch Changes

- @anonly/shared@1.3.0

## 1.2.0

### Patch Changes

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
  - @anonly/shared@1.1.0

## 1.0.2

### Patch Changes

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
- Updated dependencies [1d0b02b]
  - @anonly/shared@1.0.2

## 1.0.1

### Patch Changes

- @anonly/shared@1.0.1

## 1.0.0

### Patch Changes

- @anonly/shared@1.0.0

## 0.9.2

### Patch Changes

- 9058528: Corrige el empaquetado de macOS para publicar un instalador universal y un único appcast de Sparkle.
- Updated dependencies [9058528]
  - @anonly/shared@0.9.2

## 0.9.1

### Patch Changes

- @anonly/shared@0.9.1
