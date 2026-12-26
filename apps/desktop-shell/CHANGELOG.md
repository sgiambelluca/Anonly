# @anonly/desktop-shell

## 1.3.2

### Patch Changes

- Se puede corregir el texto que un PDF ya trae, exportar varios documentos juntos y repasar las sugerencias de a una. Mejora la detección y se cuida más el trabajo sin guardar.

## 1.3.1

### Patch Changes

- 2500820: Al convertir un escaneo, Anonly ofrece revisar las palabras que leyó con dudas.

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

## 1.2.0

### Minor Changes

- 17e67da: - Ahora podés abrir archivos de Word, Excel y PowerPoint (.docx, .xlsx y .pptx) e imágenes JPEG, PNG, TIFF, WebP, GIF, BMP y AVIF.
  - Podés exportar en PDF/A de imagen o con texto para buscar y copiar. Si abrís un .docx compatible, también podés guardar un Word limpio y editable.
  - El modo Iniciales reemplaza nombres de personas por sus iniciales. En Configuración podés pedir que se lea también la imagen de los escaneos que ya traen texto.

## 1.1.0

### Patch Changes

- - Electron sube a 44.11 por alertas de seguridad.
  - El enlace de correo de «Acerca de» abre el programa de correo del sistema (ADR-234).

## 1.0.2

## 1.0.1

### Patch Changes

- Las actualizaciones muestran el avance de la descarga en una tarjeta, se instalan sin asistente y, con «Instalar automáticamente», al cerrar Anonly (en macOS, al abrirlo). El instalador se vuelve a verificar antes de usarse y Windows lo vuelve a correr si la instalación se corta (ADR-197). El instalador de Windows se publica con el nombre que indica su manifiesto (ADR-198).

## 1.0.0

### Major Changes

- Primera versión estable. El estado del producto y sus limitaciones conocidas están en `docs/roadmap/Version_1.0.md`.

### Minor Changes

- df0c629: La búsqueda automática de actualizaciones se puede apagar desde Configuración (ADR-188).

### Patch Changes

- 6d989b3: El instalador incluye los textos de licencia del software de terceros que distribuye, y «Acerca de» lista los componentes principales (ADR-196).

## 0.9.2

### Patch Changes

- 9058528: Corrige el empaquetado de macOS para publicar un instalador universal y un único appcast de Sparkle.

## 0.9.1

### Patch Changes

- b7bfc21: Verifica las actualizaciones de Windows con una firma Ed25519 propia antes de
  aceptar el instalador descargado.
