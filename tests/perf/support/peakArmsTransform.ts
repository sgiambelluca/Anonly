import { createHash } from "node:crypto";

/**
 * Campaña de reducción de pico (`docs/roadmap/memoria/Reduccion_De_Pico_Nube_2026-11.md`).
 * Transformación **solo de build**, aplicada por el arnés a una copia en
 * memoria del fuente: `packages/` no se modifica (ADR-218 §2, mismo método).
 *
 * El producto trae C-1 (ADR-230), C-2 (ADR-231) y C-4 en su opción 2 (ADR-232).
 * Cada brazo se arma **quitando** del fuente los cambios que no lleva:
 *
 * | brazo  | C-1 (`parsePage`) | C-2 (baja de NER antes del OCR) | C-4 (cleanup en OCR y export) |
 * |--------|-------------------|---------------------------------|-------------------------------|
 * | `base` | no                | no                              | no                            |
 * | `c1`   | sí                | no                              | no                            |
 * | `c2`   | no                | sí                              | no                            |
 * | `c4`   | no                | no                              | sí                            |
 * | `c14`  | sí                | no                              | sí                            |
 * | `c2b`  | sí                | **movido** (ver abajo)          | sí                            |
 * | `head` | sí                | sí                              | sí (el producto tal cual)     |
 *
 * `c2b` es un experimento sobre `head`: quita la baja de NER de `runOcrStage` y
 * la pone en `handlePageParsed`, para la primera página que pide OCR (unos 3 s
 * antes, antes del transitorio de arranque del OCR).
 *
 * Cada bloque se busca con una coincidencia exacta: si el fuente cambia, el
 * build se niega en vez de medir otra cosa. **Los nombres cambiaron de
 * significado** al implementar C-4: en la versión del arnés anterior a C-4,
 * `c3`, `c4` y `c4r` **agregaban** candidatos sobre `head`
 * (`c4r` era C-4 restringido). Desde entonces `c4` es «solo C-4». Los
 * `transform-<brazo>.json` de cada campaña registran qué se midió.
 */
export type PeakArm = "base" | "c1" | "c2" | "c4" | "c14" | "c2b" | "head";
export type PeakSourceFile = "pdf-engine" | "orchestrator" | "render-kernel";

export const PEAK_ARMS: ReadonlyArray<PeakArm> = ["base", "c1", "c2", "c4", "c14", "c2b", "head"];

/** C-1, `pdf-engine/src/pdf.engine.ts` (ADR-230). */
export const C1_BLOCK =
  "    // ADR-230: pdf.js decodifica las imágenes de la página para armar el\n" +
  "    // operator list y las deja en `pageProxy.objs`; `PDFDocumentProxy` retiene\n" +
  "    // cada página hasta `destroy()`. El recorrido de abajo solo lee operadores\n" +
  "    // y argumentos, así que se sueltan ya (`rotate` y el viewport siguen\n" +
  "    // disponibles). Si `getOperatorList()` falla, el documento se destruye en\n" +
  "    // el camino de fallo: no hace falta el cleanup.\n" +
  "    pageProxy.cleanup();\n";

/** C-2, `src/orchestrator.ts` (ADR-231). */
export const C2_BLOCK =
  "      // ADR-231: en caliente, el modelo de NER del documento anterior sigue\n" +
  "      // residente (ADR-167: 15 s de inactividad) y el OCR de este documento\n" +
  "      // correría apilado sobre él. Se pide la baja UNA vez, antes de despachar\n" +
  "      // la primera página de OCR. `NerEngine.releaseIdleWorkers()` es `void` y\n" +
  "      // trae su guarda (no hace nada con un `processPage`/`processPages` en\n" +
  "      // curso); la recarga cae en la detección, con el pool de OCR ya dado de\n" +
  "      // baja (ADR-157). Un documento sin páginas OCR nunca entra acá.\n" +
  "      this.engines.ner.releaseIdleWorkers();\n" +
  "\n";

/**
 * C-4, `render-engine/src/worker/kernel.ts`, en `kernelRenderPage` (solo `mode: "full"`). Desde
 * ADR-244 §3 el cleanup espera al segundo dibujo cuando hay prueba de visibilidad, así que el
 * bloque lleva también la captura del dibujo A.
 */
export const C4_RENDER_BLOCK =
  "    if (probesVisibility) {\n" +
  "      drawA = context2d.getImageData(0, 0, canvas.width, canvas.height);\n" +
  "      probeOpen = true;\n" +
  '    } else if (mode === "full") {\n' +
  '      // ADR-232: solo en `mode: "full"` (export, una vez por página). El preview\n' +
  "      // conserva lo que dibujó para que un zoom o un cambio de vista no vuelva\n" +
  "      // a decodificar la imagen. Después de este punto la función no vuelve a\n" +
  "      // usar `pageProxy` (el viewport ya está calculado).\n" +
  "      pageProxy.cleanup();\n" +
  "    }\n";

/** C-4, `render-engine/src/worker/kernel.ts`, en `kernelRasterizePage` (OCR). */
export const C4_RASTER_BLOCK =
  "      // ADR-232: pdf.js deja en `pageProxy.objs` las imágenes decodificadas para\n" +
  "      // dibujar, y `PDFDocumentProxy` retiene la página hasta `destroy()`. Se\n" +
  "      // sueltan apenas el dibujo terminó, antes de recortar o codificar. Si el\n" +
  "      // render falla o se cancela no se llega acá. No se vuelve a usar\n" +
  "      // `pageProxy` después (viewport y `cropRect` ya están calculados).\n" +
  "      pageProxy.cleanup();\n";

/** C-2b: ancla en `src/orchestrator.ts` donde el brazo `c2b` pone la baja de NER. */
export const C2B_ANCHOR = "  private handlePageParsed(_payload: PageParsed): void {\n";
export const C2B_INSERTION =
  "    // experimento C-2b (solo build del arnés): suelta NER en la primera página con OCR.\n" +
  "    if (_payload.requiresOCR) this.engines.ner.releaseIdleWorkers();\n";

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

export function parsePeakArm(value: string | undefined): PeakArm {
  if ((PEAK_ARMS as ReadonlyArray<string>).includes(value ?? "")) return value as PeakArm;
  throw new Error("arnés de pico: brazo desconocido (base, c1, c2, c4, c14, c2b o head)");
}

/** Si el brazo conserva el cambio implementado de ese archivo. */
export function armKeeps(arm: PeakArm, file: PeakSourceFile): boolean {
  if (arm === "head") return true;
  if (file === "pdf-engine") return arm === "c1" || arm === "c14" || arm === "c2b";
  if (file === "orchestrator") return arm === "c2";
  return arm === "c4" || arm === "c14" || arm === "c2b";
}

function blocksFor(file: PeakSourceFile): ReadonlyArray<string> {
  if (file === "pdf-engine") return [C1_BLOCK];
  if (file === "orchestrator") return [C2_BLOCK];
  return [C4_RENDER_BLOCK, C4_RASTER_BLOCK];
}

/** Exige cada bloque exactamente una vez y los quita si el brazo no lleva ese cambio. */
export function transformPeakSource(source: string, file: PeakSourceFile, arm: PeakArm): string {
  let out = source;
  for (const block of blocksFor(file)) {
    if (out.split(block).length !== 2)
      throw new Error(`arnés de pico: un bloque de ${file} no aparece exactamente una vez`);
    if (!armKeeps(arm, file)) out = out.replace(block, "");
  }
  if (file === "orchestrator") {
    if (out.split(C2B_ANCHOR).length !== 2)
      throw new Error("arnés de pico: el ancla de C-2b no aparece exactamente una vez");
    if (arm === "c2b") out = out.replace(C2B_ANCHOR, C2B_ANCHOR + C2B_INSERTION);
  }
  return out;
}

export interface PeakArmIdentity {
  readonly schema: 1;
  readonly arm: PeakArm;
  readonly file: PeakSourceFile;
  readonly kept: boolean;
  readonly sourceSha256: string;
  readonly transformedSha256: string;
}

export function createPeakArmIdentity(
  source: string,
  file: PeakSourceFile,
  arm: PeakArm,
): PeakArmIdentity {
  return {
    schema: 1,
    arm,
    file,
    kept: armKeeps(arm, file),
    sourceSha256: sha256(source),
    transformedSha256: sha256(transformPeakSource(source, file, arm)),
  };
}
