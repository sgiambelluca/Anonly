import { describe, expect, it } from "vitest";

import { shouldReopenOnResult } from "../components/export/ExportDialog.js";
import {
  EXPORT_DPI,
  EXPORT_IMAGE_FORMAT,
  EXPORT_JPEG_QUALITY,
  MAX_EXPORT_DPI,
  MAX_JPEG_QUALITY,
  MIN_EXPORT_DPI,
  MIN_JPEG_QUALITY,
  buildExportOptions,
  defaultExportBasename,
  normalizeExportFilename,
} from "../components/export/exportValidation.js";

// ADR-087 §5: el formulario ya no tiene campos técnicos, así que no hay nada
// que validar — `validateExportForm` se retira con ellos. Lo que sí importa
// afirmar es que los valores fijos que quedan **caen dentro** de las
// restricciones de `core/Export_Engine.md` §9, porque ahora nadie los revisa
// en runtime.

describe("buildExportOptions", () => {
  it("arma las opciones con los valores fijos de ADR-087 §5", () => {
    expect(
      buildExportOptions({
        output: "pdf-image",
        filename: "anonimizado",
        includeMarkerLegend: false,
      }),
    ).toEqual({
      imageFormat: "jpeg",
      jpegQuality: 0.92,
      dpi: 150,
      includeOriginalMetadata: false,
      filename: "anonimizado.pdf",
      includeMarkerLegend: false,
      output: "pdf-image",
      pdfA: true,
    });
  });

  it("manda la salida elegida y PDF/A solo con las salidas PDF (ADR-247 §5)", () => {
    const pdfA = (output: "docx" | "pdf-image" | "pdf-text") =>
      buildExportOptions({ output, filename: "x", includeMarkerLegend: false });
    expect(pdfA("pdf-image")).toMatchObject({ output: "pdf-image", pdfA: true });
    expect(pdfA("pdf-text")).toMatchObject({ output: "pdf-text", pdfA: true });
    expect(pdfA("docx")).toMatchObject({ output: "docx", pdfA: false, filename: "x.docx" });
  });

  it("propaga el único control que queda", () => {
    expect(
      buildExportOptions({
        output: "pdf-image",
        filename: "anonimizado",
        includeMarkerLegend: true,
      }).includeMarkerLegend,
    ).toBe(true);
  });

  it("nunca arrastra metadata del original, sea cual sea el input", () => {
    for (const includeMarkerLegend of [true, false]) {
      expect(
        buildExportOptions({
          output: "pdf-image",
          filename: "anonimizado",
          includeMarkerLegend,
        }).includeOriginalMetadata,
      ).toBe(false);
    }
  });
});

describe("los valores fijos respetan el contrato del motor", () => {
  it("el DPI cae dentro del rango de Export_Engine.md §9", () => {
    expect(EXPORT_DPI).toBeGreaterThanOrEqual(MIN_EXPORT_DPI);
    expect(EXPORT_DPI).toBeLessThanOrEqual(MAX_EXPORT_DPI);
  });

  it("la calidad JPEG cae dentro del rango de Export_Engine.md §9", () => {
    expect(EXPORT_JPEG_QUALITY).toBeGreaterThanOrEqual(MIN_JPEG_QUALITY);
    expect(EXPORT_JPEG_QUALITY).toBeLessThanOrEqual(MAX_JPEG_QUALITY);
  });

  it("la calidad es 0.92 y no 1.00: a 1.00 el archivo crece ×3-4 sin diferencia visible", () => {
    expect(EXPORT_JPEG_QUALITY).toBe(0.92);
    expect(EXPORT_JPEG_QUALITY).toBeLessThan(MAX_JPEG_QUALITY);
  });

  it("el rango de calidad solo aplica al formato jpeg, que es el que se usa", () => {
    expect(EXPORT_IMAGE_FORMAT).toBe("jpeg");
  });
});

describe("normalizeExportFilename", () => {
  it("agrega la extensión de la salida: un archivo sin extensión no lo abre nada", () => {
    expect(normalizeExportFilename("pericia-2026", "pdf-image")).toBe("pericia-2026.pdf");
    expect(normalizeExportFilename("pericia-2026", "pdf-text")).toBe("pericia-2026.pdf");
    expect(normalizeExportFilename("pericia-2026", "docx")).toBe("pericia-2026.docx");
  });

  it("saca la extensión que haya escrito el usuario, aunque venga en mayúsculas", () => {
    expect(normalizeExportFilename("pericia-2026.pdf", "pdf-image")).toBe("pericia-2026.pdf");
    expect(normalizeExportFilename("PERICIA.PDF", "docx")).toBe("PERICIA.docx");
    expect(normalizeExportFilename("pericia.docx", "pdf-text")).toBe("pericia.pdf");
  });

  it("no toca un punto que no es una extensión de salida", () => {
    expect(normalizeExportFilename("informe.final", "docx")).toBe("informe.final.docx");
  });

  it("un nombre vacío o de solo espacios cae al default, no es un error", () => {
    // El campo arranca poblado: vaciarlo es "no me importa el nombre", no algo
    // que merezca frenar el export con un mensaje.
    expect(normalizeExportFilename("", "pdf-image")).toBe("anonimizado.pdf");
    expect(normalizeExportFilename("   ", "docx", "contrato-anonimizado")).toBe(
      "contrato-anonimizado.docx",
    );
    expect(normalizeExportFilename(".pdf", "pdf-image")).toBe("anonimizado.pdf");
  });

  it("recorta los espacios de los bordes", () => {
    expect(normalizeExportFilename("  pericia.pdf  ", "pdf-image")).toBe("pericia.pdf");
  });

  it("el nombre normalizado es el que viaja en las opciones", () => {
    expect(
      buildExportOptions({
        output: "pdf-image",
        filename: "  pericia  ",
        includeMarkerLegend: false,
      }).filename,
    ).toBe("pericia.pdf");
  });

  it("el nombre por defecto es el del archivo sin su extensión, más -anonimizado", () => {
    expect(defaultExportBasename("contrato_locacion.docx")).toBe("contrato_locacion-anonimizado");
    expect(defaultExportBasename("dni.frente.jpg")).toBe("dni.frente-anonimizado");
    expect(defaultExportBasename(".oculto")).toBe(".oculto-anonimizado");
    expect(defaultExportBasename(null)).toBe("anonimizado");
  });
});

describe("shouldReopenOnResult", () => {
  it("con un resultado vigente, reabrir muestra el resultado y no el formulario", () => {
    // Regresión: al cerrar el diálogo tras exportar, el blobUrl seguía en
    // `pipeline.store` pero la UI no tenía camino de vuelta a él — reabrir
    // mostraba un formulario en blanco y la única salida era re-exportar.
    expect(shouldReopenOnResult({ blobUrl: "blob:x" }, 2, 2)).toBe(true);
    expect(shouldReopenOnResult({ blobUrl: "blob:x" }, 3, 2)).toBe(false);
  });

  it("sin resultado, reabrir muestra el formulario", () => {
    expect(shouldReopenOnResult(null, 0, null)).toBe(false);
  });
});
