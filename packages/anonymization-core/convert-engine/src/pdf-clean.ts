/**
 * Limpieza del PDF intermedio de un Office (ADR-240 §3, paso 4;
 * `Convert_Engine.md` §6.6, paso 5). Lo que el PDF lleva por fuera de la página
 * no se muestra ni se detecta, así que no puede llegar a ninguna salida
 * (`Casos_Borde` §2). Se quitan:
 *
 * - el diccionario `Info` y la metadata XMP del catálogo, que llevan el título,
 *   el autor y las palabras clave del documento;
 * - las anotaciones de todas las páginas (`Annots`): enlaces con su dirección,
 *   comentarios, notas y textos de ayuda;
 * - del catálogo, `Outlines`, `Names`, `AcroForm`, `StructTreeRoot`,
 *   `MarkInfo` y `OpenAction`.
 *
 * Quedan las páginas con su contenido, sus recursos y sus cajas.
 *
 * **Quitar la referencia no alcanza**: `pdf-lib` guarda igual los objetos que
 * quedaron sin referencia, y con ellos la metadata y las anotaciones. Por eso
 * se barren los objetos huérfanos (los que no se alcanzan desde el catálogo)
 * antes de guardar.
 */

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRef,
  PDFStream,
  type PDFObject,
} from "@cantoo/pdf-lib";

const CATALOG_KEYS_TO_DROP: ReadonlyArray<string> = [
  "Metadata",
  "Outlines",
  "Names",
  "AcroForm",
  "StructTreeRoot",
  "MarkInfo",
  "OpenAction",
];

export interface CleanedPdf {
  readonly pdf: Uint8Array;
  readonly pageCount: number;
}

/** Los `PDFRef` que cuelgan directamente de un objeto (no sigue las referencias). */
function childrenOf(object: PDFObject | undefined): ReadonlyArray<PDFObject> {
  if (object instanceof PDFDict) return object.values();
  if (object instanceof PDFStream) return object.dict.values();
  if (object instanceof PDFArray) return object.asArray();
  return [];
}

/** Borra del contexto todo objeto indirecto que no se alcanza desde la raíz ni desde `Info`. */
export function sweepOrphans(doc: PDFDocument): void {
  const { context } = doc;
  const reachable = new Set<PDFRef>();
  const stack: PDFObject[] = [];
  const { Root, Info } = context.trailerInfo;
  if (Root !== undefined) stack.push(Root);
  if (Info !== undefined) stack.push(Info);
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) continue;
    if (current instanceof PDFRef) {
      if (reachable.has(current)) continue;
      reachable.add(current);
      stack.push(...childrenOf(context.lookup(current)));
      continue;
    }
    stack.push(...childrenOf(current));
  }
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reachable.has(ref)) context.delete(ref);
  }
}

export async function cleanIntermediatePdf(bytes: Uint8Array): Promise<CleanedPdf> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const { context } = doc;
  delete context.trailerInfo.Info;
  for (const key of CATALOG_KEYS_TO_DROP) doc.catalog.delete(PDFName.of(key));
  for (const page of doc.getPages()) page.node.delete(PDFName.of("Annots"));
  sweepOrphans(doc);
  return { pdf: await doc.save({ useObjectStreams: false }), pageCount: doc.getPageCount() };
}
