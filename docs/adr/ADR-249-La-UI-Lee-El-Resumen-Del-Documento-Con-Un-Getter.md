<!-- CONTEXT: scope=adr | dependencias=adr/ADR-243-El-Word-Se-Limpia-Al-Entrar-Y-El-Word-Limpio-Sale-De-Ese-Paquete.md,adr/ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md,adr/ADR-247-La-Interfaz-De-La-1.2-Carga-Revisa-Y-Exporta-Otros-Formatos.md,adr/ADR-061-Agregado-Manual-De-Entidades.md,core/Contracts.md,core/Orchestrator.md,ui/Components.md | audiencia=humanos+IA | fase=1.2 -->

# ADR-249 — La UI lee el resumen del documento con un getter

- **Estado**: Aceptado por el mantenedor el 2026-12-17. Lo propuso el
  planificador al empezar el frente 7 de la 1.2.
- **Fecha**: 2026-12-17.
- **Origen**: ADR-247 y `ui/Components.md` §13c piden que la interfaz lea
  `Document.docxUnavailable`, `Document.figureText`, `Page.origin` y las
  páginas leídas con el texto del escáner. Ningún contrato le da al cliente
  esos datos.

## Contexto

El cliente no ve el `Document`: recibe eventos y pregunta por página
(`getPageWords` y `getPageSize`, ADR-061 §4). Para la 1.2 le faltan cuatro
datos:

1. **Las páginas del texto que no se ve** (`Page.origin: "unseen-text"`,
   ADR-243 §4). `DocumentParsed.pageCount` no las cuenta, porque se emite
   antes de que existan (`Contracts.md` §5.3), y `PageParsed` no dice el
   origen. Sin esto, el visor no las muestra ni las separa.
2. **Si el Word limpio está disponible** (`Document.docxUnavailable`,
   ADR-243 §7). El diálogo de exportar lo deshabilita con su motivo.
3. **Si el Word tiene una marca de agua o un WordArt**
   (`Document.figureText`, ADR-243 §10.2). La revisión lo avisa.
4. **Qué páginas se leyeron con el texto del escáner** (ADR-245 §7). Con la
   opción apagada, el campo es `Page.hiddenLayerInWords`, no
   `Page.hiddenLayer`: los dos nunca van juntos (`Contracts.md` §5).
   `Components.md` §13c.3 nombra `Page.hiddenLayer` por error.

Ninguno cambia después de `Extracting`, salvo el cuarto, que un re-análisis
con `ReanalyzeConfigPatch.ocr.readHiddenLayer` puede cambiar.

## Decisión

### 1. Un getter nuevo en `IPipelineOrchestrator`

```ts
// ADR-249: lo que la interfaz necesita del Document, sin las palabras.
getDocumentOverview(documentId: string): DocumentOverview;

export interface DocumentOverview {
  readonly pageCount: number;                       // Document.pageCount, con las páginas del texto que no se ve
  readonly docxUnavailable?: DocxUnavailableReason; // Document.docxUnavailable
  readonly figureText?: true;                       // Document.figureText
  readonly pages: ReadonlyArray<PageOverview>;      // una por página, en el orden de Document.pages
}

export interface PageOverview {
  readonly width: number;                 // Page.width
  readonly height: number;                // Page.height
  readonly origin?: "unseen-text";        // Page.origin
  readonly hiddenLayerInWords?: true;     // Page.hiddenLayerInWords
}
```

- Es síncrono y no emite eventos, como `getPageSize`.
- Con un `documentId` desconocido lanza `InvalidInputError`, como
  `getPageWords` y `getPageSize` (ADR-061 §4).
- Devuelve el estado de ese momento. Los campos opcionales siguen la regla
  de sus pares en `Document` y `Page`: ausentes cuando no aplican.
- No copia `words`, `text` ni `hiddenLayer`: el cliente no los necesita
  para esto y pesan.

### 2. Cuándo lo lee el cliente

- **Al llegar a `Ready`**, con cada `PIPELINE_STAGE_CHANGED` a `Ready`: la
  primera vez y después de cada re-análisis. Antes de `Ready` no lo lee: la
  pantalla de escaneo no lo usa.
- Con lo que lee actualiza `document.store`: `pageCount` pasa a contar las
  páginas del texto que no se ve, y se guardan los otros campos.

### 3. Errata de `Components.md` §13c.3

El aviso de las páginas leídas con el texto del escáner sale de
`Page.hiddenLayerInWords` (por `PageOverview.hiddenLayerInWords`), no de
`Page.hiddenLayer`.

## Consecuencias

- `core/Contracts.md` §3.5: `getDocumentOverview`, `DocumentOverview` y
  `PageOverview`.
- `core/Orchestrator.md`: la entrada nueva y dos tests de §14:
  - `getDocumentOverview mirrors the Document without words` (contract);
  - `getDocumentOverview on an unknown documentId throws InvalidInputError`
    (edge).
- `ui/React_Client.md` §3.1: los campos nuevos de `document.store` y cuándo
  se llenan.
- `ui/Components.md` §13c.3 y §13c.6: la errata de §3 y el getter en el
  mapeo.
- El código va en dos commits: el façade y el cliente.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Sumar los campos a `DocumentParsed` | Se emite antes de que existan las páginas extra y antes de saber si el Word limpio sale |
| Sumar `origin` y `hiddenLayerInWords` a `PageParsed`, y un evento nuevo para el documento | Dos cambios de contrato en vez de uno, y el re-análisis tendría que volver a emitirlos |
| Un getter por dato | Cuatro entradas nuevas para lo mismo |
