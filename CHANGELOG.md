# Changelog

Anonly se versiona como **un solo producto**: todos los paquetes `@anonly/*` se mueven juntos (`fixed` en `.changeset/config.json`), y la versión que manda es la de `apps/desktop-shell/package.json`. Cómo se publica: [`RELEASING.md`](./RELEASING.md).

El versionado sigue [Semantic Versioning](https://semver.org/lang/es/).

Acá se resumen los cambios para quienes usan Anonly. Al correr `pnpm run version`, [Changesets](./.changeset/README.md) genera el historial técnico en el `CHANGELOG.md` de cada paquete.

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
