<!-- CONTEXT: scope=paquete-pdf-text | dependencias=core/Contracts.md,core/Export_Engine.md,core/Convert_Engine.md,adr/ADR-244-El-PDF-Con-Texto-Lleva-Solo-El-Texto-Que-Se-Ve.md,adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md | audiencia=IA -->

# PDF Text — Spec del paquete puro

> Escribe texto invisible sobre las páginas de un PDF, para que se pueda buscar y copiar. No es un motor: no emite
> eventos, no recibe `ctx` y no hace E/S. Lo usan el Export Engine y el Convert Engine.

**Paquete**: `@anonly/pdf-text`
**Ubicación**: `packages/anonymization-core/pdf-text/`
**`EngineId`**: ninguno, como `@anonly/ooxml`.

---

## 1. Por qué existe

La fuente sin glifos y la escritura de una palabra vivían en `export-engine/src/worker/glyphless-font.ts`. «Hacer que se
pueda buscar» y PDF/A las necesitan en el Convert Engine, y un motor no importa a otro (P-2, ADR-257, Consecuencias). El
código se **muda** sin cambiar lo que escribe: el PDF con texto de la exportación sale igual, byte por byte.

## 2. Dependencias

`@anonly/shared` y `@cantoo/pdf-lib` **2.11.1**, la misma versión exacta que ya usan los dos motores. Ninguna nueva.
Prohibidas: motores, React, pdfjs y módulos de Node.

## 3. Interfaces públicas

```ts
// Una por documento: el ToUnicode junta los caracteres de todas las páginas.
export class GlyphlessFont {
  constructor(context: PDFContext);
  readonly fontRef: PDFRef;
  get characterCount(): number;
  // Un objeto de texto invisible por palabra, en una página sin giro y con el recorte en el origen.
  buildPageOperators(words: ReadonlyArray<TextLayerWord>, pageHeightPt: number, fontName: string): string;
  finalize(): void;                 // una vez, antes de guardar
}

// Suma el texto a una página que ya existe: encierra su contenido entre q y Q,
// agrega el recurso de la fuente y un contenido nuevo al final. Las cajas llegan en
// la página como se ve; una matriz al principio las pasa al marco del PDF, con el
// giro y el CropBox.
export function addTextLayer(page: PDFPage, words: ReadonlyArray<TextLayerWord>, font: GlyphlessFont): void;

// El archivo TrueType de la fuente. Lo usan los tests y la validación de PDF/A.
export function buildGlyphlessTrueType(): Uint8Array;
```

`GlyphlessFont` se muda con los mismos nombres. `addTextLayer` es nueva y usa `buildPageOperators`.

## 4. Reglas

- La fuente, el modo de texto, el ancho y los giros son los de `Export_Engine.md` §10.2, paso 5.
- El nombre del recurso no puede pisar uno de la página: se busca uno libre.
- Una caja sin área o fuera de la página se descarta.
- Para encerrar el contenido se cuentan los operadores `q` y `Q`, no los nombres de recursos (`/q`) ni lo que va dentro de textos o imágenes.
- Una página que comparte su contenido o sus recursos con otra recibe una copia propia antes de cambiarla.

## 5. Tests

| Nombre | Archivo | Tipo |
|---|---|---|
| `the glyphless font covers any script` | `pdf-text.test.ts` | unit |
| `text lands on the visible box on every rotation and crop` | `pdf-text.test.ts` | contract |
| `an unbalanced page content does not move the text` | `pdf-text.test.ts` | edge |
| `a resource named q is not an operator` | `pdf-text.test.ts` | edge |
| `pages that share resources are not changed twice` | `pdf-text.test.ts` | edge |

Cobertura ≥ 85 %, con su glob en `vitest.config.ts`. Los tests de la capa que ya tiene el Export Engine siguen en su
lugar y tienen que pasar sin cambiar nada más que el import.

## 6. Orden

1. El paquete nuevo, con el código mudado y sus tests.
2. El Export Engine pasa a importarlo y borra su copia, en su propio commit.
3. El Convert Engine lo usa (`Convert_Engine.md` §6.15 y §6.17).
