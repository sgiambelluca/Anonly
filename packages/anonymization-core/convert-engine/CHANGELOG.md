# @anonly/convert-engine

## 1.3.2

### Patch Changes

- @anonly/ooxml@1.3.2
- @anonly/pdf-text@1.3.2
- @anonly/shared@1.3.2

## 1.3.1

### Patch Changes

- @anonly/ooxml@1.3.1
- @anonly/pdf-text@1.3.1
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
  - @anonly/ooxml@1.3.0
  - @anonly/pdf-text@1.3.0
  - @anonly/shared@1.3.0

## 1.2.0

### Minor Changes

- 17e67da: - Ahora podés abrir archivos de Word, Excel y PowerPoint (.docx, .xlsx y .pptx) e imágenes JPEG, PNG, TIFF, WebP, GIF, BMP y AVIF.
  - Podés exportar en PDF/A de imagen o con texto para buscar y copiar. Si abrís un .docx compatible, también podés guardar un Word limpio y editable.
  - El modo Iniciales reemplaza nombres de personas por sus iniciales. En Configuración podés pedir que se lea también la imagen de los escaneos que ya traen texto.

### Patch Changes

- Updated dependencies [17e67da]
  - @anonly/ooxml@1.2.0
  - @anonly/shared@1.2.0
