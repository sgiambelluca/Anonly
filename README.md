# Anonly

**Español** · [English](#anonly-english)

> Anonimizá documentos sin que salgan de tu computadora.

Anonly es una aplicación libre y gratuita para Windows y macOS. Abre **PDF, Word, Excel, PowerPoint e imágenes**, detecta datos personales y te deja revisar cada reemplazo. Podés compartir una copia en PDF/A o, si abriste un Word compatible, seguir editando el documento anonimizado en Word.

[**Descargar la última versión estable**](https://github.com/sgiambelluca/Anonly/releases/latest) · [Novedades de la 1.2](./CHANGELOG.md#120) · [Privacidad](./PRIVACY.md)

![Inicio de Anonly 1.2 con los cinco tipos de archivo y la lista de datos que puede detectar](./docs/assets/screenshots/01-inicio.png)

## Cómo funciona

1. **Abrí un documento.** Arrastralo a la ventana o pulsá **Elegir archivo**. Anonly lee el texto y usa reconocimiento óptico (OCR) en las páginas escaneadas sin texto.
2. **Revisá los datos.** La lista agrupa las apariciones de cada nombre, DNI, CUIT, dirección, teléfono o correo. Seleccioná en el original lo que falte. En **Ver y editar los formatos** podés definir patrones propios.
3. **Elegí cómo reemplazarlos.** Podés usar etiquetas, valores ficticios, máscaras o tachados. Para personas también podés usar **Iniciales**. Alterná entre **Original** y **Anonimizado** para comparar.
4. **Exportá la copia.** Elegí la salida y el nombre del archivo. Abrí la copia y revisá todas las páginas antes de compartirla.

En este acuerdo ficticio, el cambio de «María Fernández» a «M.F.» se aplica en las dos apariciones. Los DNI y los correos se reemplazan por etiquetas. El panel izquierdo conserva los valores originales para que puedas revisarlos.

| Original | Anonimizado |
|---|---|
| [![Word con los nombres, DNI y correos detectados](./docs/assets/screenshots/02-revisar-original.png)](./docs/assets/screenshots/02-revisar-original.png) | [![Vista previa con iniciales para los nombres y etiquetas para los demás datos](./docs/assets/screenshots/03-revisar-anonimizado.png)](./docs/assets/screenshots/03-revisar-anonimizado.png) |

Podés abrir varios documentos a la vez. Cada uno queda en su pestaña y se analiza por turno, así que podés revisar el primero mientras Anonly sigue con los demás.

## Formatos de entrada

| Archivo | Qué vas a ver |
|---|---|
| PDF | Páginas con texto, escaneadas o una combinación de ambas. |
| Word (`.docx`) | El texto con los cambios aceptados y sin comentarios. Si está disponible Word limpio, el texto que Anonly localiza fuera de las páginas visibles se reúne al final en una o más páginas de revisión. Esas páginas no se exportan al PDF. |
| Excel (`.xlsx`) | Las páginas de impresión. Quedan fuera las hojas, filas y columnas ocultas. |
| PowerPoint (`.pptx`) | Una página por diapositiva visible, sin las notas del orador. |
| JPEG, PNG, TIFF, WebP, GIF, BMP y AVIF | Una página por imagen o por página del TIFF. En GIF y WebP animados se lee el primer cuadro. |

No necesitás instalar Office. Si el documento tiene una contraseña de apertura compatible, Anonly te la pide. Para archivos de Google Docs, Sheets o Slides, descargá una copia en el formato de Office correspondiente o en PDF. Los archivos `.doc`, `.xls`, `.ppt` y de OpenDocument se pasan antes al formato actual desde **Convertir archivos**. Convertí las fotos HEIC a JPEG o PNG con otro programa.

## Qué salida elegir

| Salida | Cuándo usarla |
|---|---|
| **PDF de imagen** (PDF/A-2B) | Para compartir las páginas como imágenes, sin texto seleccionable. |
| **PDF con texto** (PDF/A-2U) | Para buscar y copiar el texto visible que quedó en la copia, incluidos los datos que no se reemplazaron. |
| **Word limpio** (`.docx`) | Para seguir editando un Word compatible. Se eliminan comentarios, historial de cambios y datos del autor. Si esta opción no está disponible, elegí PDF. |

![Selector de salida al exportar el acuerdo de Word con las opciones Word limpio, PDF de imagen y PDF con texto](./docs/assets/screenshots/04-exportar.png)

**Si el escáner ya agregó texto**, Anonly usa ese texto por defecto y te avisa. Esas páginas salen como imagen incluso en **PDF con texto**. Para comprobar también la imagen, activá **Configuración → Leer también la imagen de los escaneos que ya traen texto** antes de abrir el archivo. Puede cambiar lo que se detecta en el mismo documento.

## Convertir archivos

Desde Inicio, **Convertir archivos** cambia un documento de formato sin subirlo a ningún sitio. **No anonimiza: el archivo sale con todo su contenido.** Para ocultar datos, abrí el documento desde Inicio.

| Con | Podés |
|---|---|
| Un PDF | Pasarlo a Word, Excel, PowerPoint, imágenes, texto o Markdown. Ordenar, separar, recortar o numerar sus páginas. Corregir su texto, completarlo y firmarlo con una imagen de tu firma. Compararlo con otro PDF. Comprimirlo, pasarlo a PDF/A, repararlo, limpiar sus datos ocultos o ponerle contraseña. |
| Un escaneo | Lo mismo, y agregarle texto para poder buscar en él. |
| Word, Excel, PowerPoint y OpenDocument | Pasarlos a PDF, y los formatos viejos, al actual. |
| Imágenes | Pasarlas a PDF o cambiar su formato. |
| Varios archivos | Unirlos en un solo PDF. |

Revisá el resultado: al pasar un PDF a Word o a Excel, las tablas y las columnas pueden quedar distintas. En Windows también podés empezar desde el Explorador, con el clic derecho y **Convertir con Anonly**.

## Privacidad

El análisis y la conversión funcionan sin conexión, sin cuenta y sin telemetría. El motor procesa el documento en memoria. Vos elegís dónde guardar la copia. **La copia anonimizada no hereda la contraseña del original.** En **Convertir archivos**, un PDF que sigue siendo PDF la conserva, salvo al unirlo, pasarlo a PDF/A o sacarle la contraseña.

Anonly consulta GitHub para buscar actualizaciones y las verifica antes de instalarlas. Podés desactivar la búsqueda automática en **Configuración → Actualizaciones → No buscar**. Consultá [qué se guarda en tu equipo](./PRIVACY.md).

## Instalación

Descargá el instalador de [GitHub Releases](https://github.com/sgiambelluca/Anonly/releases/latest) para Windows 10 u 11 de 64 bits (`Anonly-Setup-<versión>.exe`) o macOS con Apple Silicon o Intel (`Anonly-<versión>-universal.dmg`). Incluye los modelos de detección, el OCR y el conversor de Office.

El mínimo es **8 GB de RAM**. Todavía falta validar en ese equipo las imágenes de 50 megapíxeles. En el [equipo de prueba de 15,8 GiB](./docs/roadmap/formatos/Cierre_1.2_2026-12-19.md) la vista previa de una imagen de ese tamaño llegó a usar unos 4 GB.

Windows puede mostrar «editor desconocido» y macOS puede bloquear la primera apertura. Antes de abrir el instalador, [verificá el archivo descargado](./CODE_SIGNING.md). Cada versión publica las sumas SHA-256 y las atestaciones de compilación.

## Limitaciones conocidas

- **Revisá también lo que quedó visible.** Las iniciales y el contexto pueden identificar a una persona. Un dato omitido sigue visible incluso en el PDF de imagen.
- Pueden pasar inadvertidos los nombres y direcciones poco frecuentes, los correos en escaneos borrosos y el texto girado. Los números de expediente judicial no se detectan automáticamente.
- Un escaneo con mucho texto escrito encima (200 caracteres o más) y una marca que lo cruza, o con la foto partida en tiras, puede quedar en parte sin leer. Comparalo con el original.
- El límite por imagen es de 50 megapíxeles y 16.384 píxeles por lado.
- La interfaz está en español. Los formatos incorporados se orientan a documentos argentinos.

### Qué revisar en archivos de Office

- **Marcas de agua y WordArt.** Anonly los trata como figuras y no busca datos en su texto. Si contienen información personal, quitala en el archivo de origen y volvé a abrirlo en Anonly. El PDF muestra las figuras tal como se ven. El aviso sobre estas figuras solo aparece en Word.
- **Chino, japonés y tailandés.** El conversor no incluye las fuentes necesarias. Esos caracteres no llegan al PDF y pueden quedar sin detectar en el Word editable. Revisá el Word exportado en un programa que los muestre.
- **Árabe y hebreo.** El texto extraído pierde el espacio junto a un número o una palabra en alfabeto latino. Comprobá esas uniones.
- **Diseño y páginas.** Las fuentes pueden cambiar la distribución. Revisá el área de impresión en Excel. Excel y PowerPoint se exportan solo a PDF.

## Para desarrollar

**Requisitos**: Node ≥ 22 y pnpm ≥ 9. Funciona nativo en Windows, macOS y Linux.

```bash
pnpm install
```

Descargá los modelos, el OCR y el conversor local de Office. El proyecto verifica los archivos contra `assets.lock.json`. Después iniciá la interfaz de desarrollo.

```bash
pnpm assets:mirror
pnpm dev
```

Antes de abrir un PR, corré `pnpm gates`. Para probar en Electron las entradas y salidas de la 1.2 y el menú de novedades, corré `pnpm test:e2e image-import office-import release-notes`.

El monorepo reúne el [Core](./packages/anonymization-core/) con sus ocho motores, la [interfaz React](./apps/react-client/) y el [contenedor Electron](./apps/desktop-shell/). Los comandos de prueba se detallan en la [estrategia de rendimiento](./docs/architecture/07_Performance_Strategy.md) §11.4.

### Contribuir

Los cambios llegan por pull request desde un fork hacia `develop`, y los revisa y mergea el mantenedor. `develop` reúne y prueba la próxima versión; luego se integra a la rama estable `main`. El flujo está en [`RELEASING.md`](./RELEASING.md). Las reglas principales:

- Un commit toca un solo módulo.
- Los contratos públicos de `docs/core/Contracts.md` no se rompen, y una decisión técnica no trivial se escribe como ADR antes de implementarse.
- TypeScript estricto, y todo cambio trae sus tests.
- Nunca se commitean datos de un documento real.

El detalle está en [`docs/ai/AI_Development_Guide.md`](./docs/ai/AI_Development_Guide.md) y [`docs/ai/Code_Standards.md`](./docs/ai/Code_Standards.md). El proyecto se desarrolla con asistencia de IA bajo un esquema de planificador, implementador y revisor: [`CLAUDE.md`](./CLAUDE.md).

Para reportar una vulnerabilidad: [`SECURITY.md`](./SECURITY.md).

## Documentación

| Tema | Dónde |
|---|---|
| Visión del producto | [`docs/00_Project_Vision.md`](./docs/00_Project_Vision.md) |
| Arquitectura, pipeline y modelo de seguridad | [`docs/architecture/`](./docs/architecture/) |
| Contratos y especificación de cada motor | [`docs/core/`](./docs/core/) |
| Interfaz | [`docs/ui/`](./docs/ui/) |
| Decisiones (ADR) | [`docs/adr/`](./docs/adr/) |
| Roadmap | [`docs/roadmap/`](./docs/roadmap/README.md) |

## Licencia y créditos

Anonly es software libre bajo licencia [MIT](./LICENSE).

El léxico usado para sugerir el género de los reemplazos de personas incorpora datos derivados de «Nombres» (Buenos Aires Data, CC-BY-2.5-AR). La atribución completa, y la lista del software y los modelos de terceros que el instalador distribuye, están en [`NOTICE`](./NOTICE) y en el diálogo «Acerca de» de la aplicación.

---

# Anonly (English)

[Español](#anonly) · **English**

> Anonymize documents on your computer, even when you're offline.

Anonly is a free, open source desktop app for Windows and macOS. Open **PDFs, Word documents, Excel workbooks, PowerPoint presentations and images**, review the personal information Anonly finds and choose how to replace it. Export a PDF/A or keep editing a compatible Word document.

[**Download the latest stable release**](https://github.com/sgiambelluca/Anonly/releases/latest) · [Screenshots](#cómo-funciona) · [Privacy](./PRIVACY.md#privacy-english)

The interface is in Spanish. Built-in patterns focus on Argentine documents, including national ID numbers (DNI), tax IDs (CUIT), phone numbers and license plates.

## How it works

1. **Open a document.** Drop it onto the window or click **Elegir archivo**. Anonly reads the text and uses optical character recognition (OCR) for scans without a text layer.
2. **Review the matches.** The sidebar groups repeated names, IDs, addresses and other values. Select missed text in the original to add it. You can define your own patterns in **Ver y editar los formatos**.
3. **Choose replacements.** Use labels, fictional values, masks or black bars. For names, you can also choose **Iniciales**. In the [sample agreement](#cómo-funciona), both instances of María Fernández become M.F. The sidebar still shows the original values for review. All sample data is fictional.
4. **Export a copy.** Compare **Original** and **Anonimizado**, then click **Exportar**. Open the saved copy and check every page before sharing.

You can open several documents at once. Each one gets its own tab and they are analyzed in turn, so you can review the first while Anonly works on the rest.

## Supported files

| File | What you can review |
|---|---|
| PDF | Text, scans or a mix of both. |
| Word (`.docx`) | Tracked changes are accepted and comments removed. When Word export is available, text Anonly finds outside the visible pages appears on one or more extra review pages at the end. These pages are excluded from PDF exports. |
| Excel (`.xlsx`) | The print layout, excluding hidden sheets, rows and columns. |
| PowerPoint (`.pptx`) | One page per visible slide, without speaker notes. |
| JPEG, PNG, TIFF, WebP, GIF, BMP and AVIF | One page per image or TIFF page. Animated GIF and WebP files use the first frame. |

Office does not need to be installed. Anonly prompts for a password on supported protected files. Download Google Docs, Sheets and Slides as Office files or PDFs first. Use **Convertir archivos** to update `.doc`, `.xls`, `.ppt` and OpenDocument files first. Convert HEIC photos to JPEG or PNG with another program.

## Choosing an output

The [export dialog](./docs/assets/screenshots/04-exportar.png) offers these options.

| Spanish label | Output |
|---|---|
| **PDF de imagen** | Image-only PDF/A-2B with no selectable text. |
| **PDF con texto** | PDF/A-2U with searchable, selectable text, including visible information you left unchanged. |
| **Word limpio** | Editable `.docx` for compatible Word documents. Comments, revision history and author information are removed. If unavailable, choose PDF. |

**Scans with an existing text layer** use the scanner's text by default. Anonly flags those pages and exports them as images even in a searchable PDF. To analyze the image as well, turn on **Configuración → Leer también la imagen de los escaneos que ya traen texto** before opening the file. This can change which values Anonly finds in the same document.

## Converting files

**Convertir archivos**, on the home screen, changes a file's format on your computer. **It does not anonymize: the result keeps all of its content.** To hide information, open the document from the home screen instead.

| With | You can |
|---|---|
| A PDF | Convert it to Word, Excel, PowerPoint, images, text or Markdown. Reorder, split, crop or number its pages. Correct its text, fill it in and sign it with an image of your signature. Compare it with another PDF. Compress it, convert it to PDF/A, repair it, remove hidden data or set a password. |
| A scan | Do all of the above and add searchable text. |
| Word, Excel, PowerPoint and OpenDocument files | Convert them to PDF and update older formats. |
| Images | Convert them to PDF or change their format. |
| Several files | Merge them into one PDF. |

Check the result: tables and columns can change when a PDF becomes a Word or Excel file. On Windows you can also right-click a file in Explorer and choose **Convertir con Anonly**.

## Privacy

Analysis and conversion take place in memory on your computer, without an account or telemetry. You choose where to save the copy. **The anonymized copy does not inherit the original password.** In **Convertir archivos**, a PDF that stays a PDF keeps it, unless you merge it, turn it into PDF/A or remove its password.

Anonly checks GitHub for updates and verifies them before installing. Disable automatic checks under **Configuración → Actualizaciones → No buscar**. See [what stays on your computer](./PRIVACY.md#what-stays-on-your-computer).

## Installation

Download the [latest stable installer](https://github.com/sgiambelluca/Anonly/releases/latest) for 64-bit Windows 10 or 11 (`Anonly-Setup-<version>.exe`) or macOS on Apple Silicon or Intel (`Anonly-<version>-universal.dmg`). The installer includes detection models, OCR and the Office converter.

The minimum is **8 GB of RAM**. Testing 50-megapixel images on an 8 GB machine is still pending. Previewing one of these images used about 4 GB on the [15.8 GiB test machine](./docs/roadmap/formatos/Cierre_1.2_2026-12-19.md).

Windows may show an unknown publisher warning and macOS may block the first launch. [Verify your download](./CODE_SIGNING.md) before opening it. Releases include SHA-256 checksums and build attestations.

## Known limitations

- **Check what remains visible.** Initials and context can still identify someone. Missed values remain visible even in an image-only PDF.
- Unusual names and addresses, email addresses in blurry scans, and rotated text can be missed. Court case numbers are not detected automatically.
- Each image is limited to 50 megapixels and 16,384 pixels per side.

### What to check in Office files

- **Watermarks and WordArt.** Anonly treats them as graphics and does not scan their text for personal data. Remove sensitive information in the source file and reopen it in Anonly. The PDF shows these graphics as they appear on the page. Only Word documents trigger a warning about them.
- **Chinese, Japanese and Thai.** The converter lacks the required fonts. These characters are missing from the PDF and can remain undetected in editable Word files. Check the exported Word file in an application that displays them.
- **Arabic and Hebrew.** Extracted text loses the space next to a number or a word in Latin script. Check those boundaries.
- **Layout and pages.** Font substitutions can change the layout. Check the print area in Excel. Excel and PowerPoint export only to PDF.

## Development

**Requirements**: Node ≥ 22 and pnpm ≥ 9. Runs natively on Windows, macOS and Linux.

```bash
pnpm install
```

Download the models, OCR assets and local Office converter, then start the development interface. The project checks the downloaded files against `assets.lock.json`.

```bash
pnpm assets:mirror
pnpm dev
```

Run `pnpm gates` before opening a pull request. To test the new formats and release notes in Electron, run `pnpm test:e2e image-import office-import release-notes`.

The pnpm monorepo contains the [Core](./packages/anonymization-core/) with eight engines, the [React interface](./apps/react-client/) and the [Electron shell](./apps/desktop-shell/).

### Contributing

Changes arrive as pull requests from a fork targeting `develop` and are reviewed and merged by the maintainer. `develop` brings together and tests the next version before it is merged into the stable `main` branch. The workflow is documented in [`RELEASING.md`](./RELEASING.md) (Spanish). The main rules:

- A commit touches a single module.
- The public contracts in `docs/core/Contracts.md` are not broken, and any non-trivial technical decision is written as an ADR before it is implemented.
- Strict TypeScript, and every change comes with its tests.
- Data from a real document is never committed.

Details are in [`docs/ai/AI_Development_Guide.md`](./docs/ai/AI_Development_Guide.md) and [`docs/ai/Code_Standards.md`](./docs/ai/Code_Standards.md). The documentation is written in Spanish. The project is developed with AI assistance under a planner, implementer and reviewer scheme: [`CLAUDE.md`](./CLAUDE.md).

To report a vulnerability: [`SECURITY.md`](./SECURITY.md).

## License and credits

Anonly is free software under the [MIT](./LICENSE) license.

The lexicon used to suggest the gender of person replacements includes data derived from "Nombres" (Buenos Aires Data, CC-BY-2.5-AR). Full attribution, and the list of third-party software and models the installer distributes, are in [`NOTICE`](./NOTICE) and in the application's «Acerca de» (About) dialog.
