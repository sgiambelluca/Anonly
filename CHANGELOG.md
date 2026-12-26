# Changelog

Anonly se versiona como **un solo producto**: todos los paquetes `@anonly/*` se mueven juntos (`fixed` en `.changeset/config.json`), y la versión que manda es la de `apps/desktop-shell/package.json`. Cómo se publica: [`RELEASING.md`](./RELEASING.md).

El versionado sigue [Semantic Versioning](https://semver.org/lang/es/).

Acá se resumen los cambios para quienes usan Anonly. Al correr `pnpm run version`, [Changesets](./.changeset/README.md) genera el historial técnico en el `CHANGELOG.md` de cada paquete.

## 1.3.2

### Corregir el texto de un PDF

- En **Editar y firmar**, hacé clic en un texto para corregirlo. El párrafo se reacomoda, y lo que está abajo se corre si hace falta.
- También podés moverlo, sacarlo y cambiarle el color o el tamaño. Un solo **Deshacer** sirve para lo corregido y lo agregado.
- Si al PDF le faltan letras para lo que escribiste, Anonly usa una parecida y te avisa.
- **Corregir no es anonimizar**: el mismo dato puede seguir en otra parte del archivo.

### Exportar y cuidar el trabajo

- Exportá varios documentos juntos, en una carpeta que elegís una sola vez.
- Anonly pregunta antes de cerrar si hay trabajo sin exportar, y cuenta como exportado solo lo que se guardó.
- Si alguna página quedó sin analizar, te dice cuál y la podés reintentar. También lo avisa antes de exportar.
- Repasá de a una las sugerencias marcadas con «?», y agregá varios datos de una vez, uno por renglón.
- Al revisar las palabras dudosas de un escaneo, **Volver atrás** te devuelve a la que aplicaste o salteaste sin querer.

### Cambios en la detección

- Los montos y las leyes ya no se toman por un dato, y se reconocen más formas de escribir uno.
- Un nombre confirmado se busca en todo el documento, y las dudas se deciden con el documento entero leído.
- El mismo documento puede dar un resultado distinto que en la versión anterior.

### Limitaciones conocidas

- Al corregir un PDF, el texto no pasa a la página siguiente: si no hay lugar, Anonly avisa.
- No se corrigen los escaneos ni los textos en árabe o hebreo. Los renglones con números elevados y algunas letras poco comunes pueden cambiar de aspecto.
- Siguen las de la 1.3.1, menos la de **Editar y firmar** sobre el texto del PDF.

## 1.3.1

### Revisar las palabras dudosas de un escaneo

- Al convertir un escaneo, Anonly te dice cuántas palabras leyó con dudas. Podés verlas de a una, con el recorte de la hoja, y elegir la correcta o escribirla.
- Anonly sugiere, pero no cambia nada solo. Cada cambio se puede deshacer, y el archivo se actualiza al terminar.
- La detección y la anonimización no cambian.

### Limitaciones conocidas

- Una palabra mal leída que también existe, como «barro» por «barrio», puede no aparecer entre las dudosas.
- El diccionario es de español. De una hoja en otro idioma se ofrecen solo las palabras que se leyeron muy mal.
- Siguen las de la 1.3.0.

## 1.3.0

### Varios documentos a la vez

- Abrí varios documentos juntos, cada uno en su pestaña. Mientras revisás el primero, Anonly analiza los siguientes. Podés pausar, cambiar el orden o sacar uno de la espera.
- La barra del documento ahora es una sola, y deja más lugar para leer.

### Convertir archivos

- Desde Inicio, **Convertir archivos** pasa un PDF a Word, Excel, PowerPoint, imágenes, texto o Markdown, y un archivo de Office o una imagen a PDF. Todo se hace en tu equipo.
- **Editar y firmar** un PDF: escribí, resaltá, dibujá, poné imágenes o tu firma, y completá formularios.
- También podés unir, ordenar, recortar, comprimir, comparar, limpiar, reparar, poner o sacar la contraseña, pasar a PDF/A y hacer que un escaneo se pueda buscar.
- Separá por rangos, cada tantas páginas o por peso. Numerá y poné una marca de agua, de texto o con tu logo, y mirá cómo queda antes de guardar.
- En Windows, el clic derecho sobre un archivo suma **Convertir con Anonly**.
- **Convertir no anonimiza**: el archivo sale con todo su contenido.

### Cambios en la detección

- **Un escaneo con un sello o una marca de agua encima ahora se lee entero.** Antes Anonly buscaba datos solo en el sello, y los de la hoja quedaban sin tapar. Si anonimizaste un documento así con una versión anterior, revisá la copia.
- Se corrigieron casos en que el tapado podía quedar corrido: renglones escritos en varios pedazos, texto subido o bajado, letras con espaciado propio, y sellos o anotaciones con su propia medida.
- Cancelar una exportación ya no puede dejar un archivo que se confunda con el de la exportación siguiente.
- Ahora se puede anonimizar un PDF con páginas giradas y texto, que antes no se abría.
- El mismo documento puede dar un resultado distinto que en la versión anterior.

### Limitaciones conocidas

- Revisá la copia antes de compartirla. El reconocimiento puede omitir datos en imágenes borrosas.
- Una página escaneada que ya trae 200 letras o más de texto, o que viene cortada en tiras, puede leerse solo por ese texto y no por la foto. Consultá [las limitaciones](./README.md#limitaciones-conocidas).
- **Hacer que se pueda buscar** se ofrece solo para páginas sin ningún texto: no alcanza a un escaneo con un sello.
- **Editar y firmar** agrega cosas encima de la página, pero no cambia el texto que el PDF ya trae. Para corregirlo, pasalo a Word.
- Un PDF pasado a Word, Excel o PowerPoint se rearma a partir de la página. Puede necesitar retoques, sobre todo si es un escaneo.

## 1.2.0

### Más formatos para abrir y compartir

- Abrí Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`) e imágenes JPEG, PNG, TIFF, WebP, GIF, BMP y AVIF además de PDF. El conversor funciona en tu equipo, incluso sin Office instalado.
- Elegí entre **PDF de imagen** (PDF/A-2B) y **PDF con texto** (PDF/A-2U). Si abriste un Word compatible, también podés guardar un **Word limpio** editable, sin comentarios, historial de cambios ni datos del autor.
- En **Personas**, el modo **Iniciales** permite reemplazar «María Fernández» por «M.F.» en todas sus apariciones. El visor respeta las proporciones de cada página, incluso cuando un mismo documento combina distintos tamaños.

### Cambios en la detección

Cuando un escaneo ya trae texto, Anonly te avisa y usa ese texto por defecto. Si activás **Leer también la imagen de los escaneos que ya traen texto**, el mismo archivo puede dar resultados distintos. Con la opción apagada, esas páginas se exportan sin texto seleccionable incluso si elegís **PDF con texto**.

### Limitaciones conocidas

- Revisá la copia antes de compartirla. El reconocimiento puede omitir datos en imágenes borrosas. Las iniciales pueden identificar a alguien por el contexto.
- Anonly no busca datos en marcas de agua ni en WordArt. Quitá los datos sensibles del original y volvé a abrirlo. Consultá [qué revisar en Office](./README.md#qué-revisar-en-archivos-de-office), en especial si hay texto en chino, japonés, tailandés, árabe o hebreo.
- Excel y PowerPoint se exportan a PDF. Revisá las áreas de impresión y las diapositivas visibles. La distribución de Office puede variar según las fuentes disponibles.
- Si el original tenía contraseña, la copia se guarda sin ella. Elegí dónde guardarla y con quién compartirla.
- Falta repetir la [prueba de imágenes de 50 MP](./docs/roadmap/formatos/Cierre_1.2_2026-12-19.md) en un equipo de 8 GB.

Consultá la [guía con capturas](./README.md#cómo-funciona) y los [instaladores publicados](https://github.com/sgiambelluca/Anonly/releases).

## Dónde leer qué cambió

- **Para un usuario**: el menú «Novedades» de la pantalla de inicio, que trae un resumen de cada versión dentro de la aplicación (ADR-216), y las notas completas en [GitHub Releases](https://github.com/sgiambelluca/Anonly/releases).
- **Por paquete**:

| Paquete                      | Qué es                                            | Changelog                                                                                                |
| ---------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `@anonly/desktop-shell`      | Contenedor de escritorio (Electron) y actualizador | [`apps/desktop-shell/CHANGELOG.md`](./apps/desktop-shell/CHANGELOG.md)                                   |
| `@anonly/react-client`       | La interfaz que carga el contenedor               | [`apps/react-client/CHANGELOG.md`](./apps/react-client/CHANGELOG.md)                                     |
| `@anonly/anonymization-core` | Façade y Orchestrator del Core                    | [`packages/anonymization-core/CHANGELOG.md`](./packages/anonymization-core/CHANGELOG.md)                 |
| `@anonly/shared`             | Tipos, contratos y error codes                    | [`shared/CHANGELOG.md`](./packages/anonymization-core/shared/CHANGELOG.md)                               |
| `@anonly/event-system`       | Event Bus tipado                                  | [`event-system/CHANGELOG.md`](./packages/anonymization-core/event-system/CHANGELOG.md)                   |
| `@anonly/convert-engine`     | Importación de imágenes y documentos de Office     | [`convert-engine/CHANGELOG.md`](./packages/anonymization-core/convert-engine/CHANGELOG.md)                |
| `@anonly/ooxml`              | Lectura, limpieza y verificación de Word           | [`ooxml/CHANGELOG.md`](./packages/anonymization-core/ooxml/CHANGELOG.md)                                  |
| `@anonly/pdf-text`           | Capa de texto invisible de un PDF                 | [`pdf-text/CHANGELOG.md`](./packages/anonymization-core/pdf-text/CHANGELOG.md)                           |
| `@anonly/pdf-engine`         | Extracción de PDF                                 | [`pdf-engine/CHANGELOG.md`](./packages/anonymization-core/pdf-engine/CHANGELOG.md)                       |
| `@anonly/ocr-engine`         | OCR con Tesseract.js                              | [`ocr-engine/CHANGELOG.md`](./packages/anonymization-core/ocr-engine/CHANGELOG.md)                       |
| `@anonly/regex-engine`       | Patrones determinísticos                          | [`regex-engine/CHANGELOG.md`](./packages/anonymization-core/regex-engine/CHANGELOG.md)                   |
| `@anonly/ner-engine`         | NER local con Transformers.js + ONNX              | [`ner-engine/CHANGELOG.md`](./packages/anonymization-core/ner-engine/CHANGELOG.md)                       |
| `@anonly/grouping-engine`    | Agrupación, conflictos y reglas                   | [`grouping-engine/CHANGELOG.md`](./packages/anonymization-core/grouping-engine/CHANGELOG.md)             |
| `@anonly/render-engine`      | Render y vista previa                             | [`render-engine/CHANGELOG.md`](./packages/anonymization-core/render-engine/CHANGELOG.md)                 |
| `@anonly/export-engine`      | Exportación en PDF/A y Word limpio                      | [`export-engine/CHANGELOG.md`](./packages/anonymization-core/export-engine/CHANGELOG.md)                 |
| `@anonly/test-utils`         | Utilidades de prueba                              | [`test-utils/CHANGELOG.md`](./packages/anonymization-core/test-utils/CHANGELOG.md)                       |

## Versiones anteriores

El [historial de GitHub Releases](https://github.com/sgiambelluca/Anonly/releases) reúne las fechas, notas e instaladores publicados, incluida la versión preliminar 0.9.2. La 0.9.1 no llegó a publicarse porque falló el empaquetado.

Ningún paquete se publica a npm.
