import { EngineErrorCode, type SerializedEngineError } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_LOAD_ERROR_TITLE,
  getLoadErrorCopy,
  officeKindFromFileName,
} from "../components/toolbar/pipelineErrorPresentation.js";

// ADR-247 §2 y Components.md §13c.1: cada código y cada reason tiene su texto.

function error(
  code: EngineErrorCode,
  details: Readonly<Record<string, unknown>> = {},
): SerializedEngineError {
  return { code, engineId: "core", message: "interno", retryable: false, details };
}

const REASONS = [
  ["unknown", "Anonly no puede abrir este archivo"],
  ["office-legacy", "Es un Office de una versión vieja"],
  ["office-variant", "Tiene macros o es una plantilla"],
  ["opendocument", "Es un archivo de OpenDocument"],
  ["google-shortcut", "Es un acceso directo de Google"],
  ["heic", "Es una foto HEIC"],
  ["office-encryption", "Tiene una protección que Anonly no abre"],
] as const;

describe("getLoadErrorCopy", () => {
  it.each(REASONS)("FORMAT_UNSUPPORTED %s tiene su título y su texto", (reason, title) => {
    const copy = getLoadErrorCopy(error(EngineErrorCode.FORMAT_UNSUPPORTED, { reason }), "a.x");
    expect(copy.title).toBe(title);
    expect(copy.message.length).toBeGreaterThan(title.length);
    expect(copy.message).not.toBe("interno");
  });

  it("una reason que no conoce cae al texto de unknown", () => {
    const copy = getLoadErrorCopy(
      error(EngineErrorCode.FORMAT_UNSUPPORTED, { reason: "otra" }),
      null,
    );
    expect(copy.title).toBe("Anonly no puede abrir este archivo");
  });

  it("IMAGE_TOO_LARGE dice los megapíxeles, el lado o las páginas", () => {
    const pixels = getLoadErrorCopy(
      error(EngineErrorCode.IMAGE_TOO_LARGE, { reason: "pixels", width: 8000, height: 8000 }),
      "foto.png",
    );
    expect(pixels.title).toBe("La imagen es demasiado grande");
    expect(pixels.message).toContain("tiene 64 megapíxeles y Anonly abre hasta 50");

    const side = getLoadErrorCopy(
      error(EngineErrorCode.IMAGE_TOO_LARGE, { reason: "side", width: 20000, height: 10 }),
      "foto.png",
    );
    expect(side.message).toContain("16.384 píxeles");

    const pages = getLoadErrorCopy(
      error(EngineErrorCode.IMAGE_TOO_LARGE, { reason: "pages", pageCount: 900 }),
      "scan.tiff",
    );
    expect(pages).toEqual({
      title: "Tiene demasiadas páginas",
      message: "El archivo tiene demasiadas páginas.",
    });
  });

  it("IMAGE_DECODE_FAILED sugiere guardarla como PNG o JPEG", () => {
    const copy = getLoadErrorCopy(
      error(EngineErrorCode.IMAGE_DECODE_FAILED, { pageIndex: 0 }),
      null,
    );
    expect(copy.title).toBe("No se pudo leer la imagen");
    expect(copy.message).toContain("PNG o JPEG");
  });

  it("OFFICE_CONVERT_FAILED nombra el formato por la extensión y no dice dañado", () => {
    const word = getLoadErrorCopy(
      error(EngineErrorCode.OFFICE_CONVERT_FAILED, { phase: "load" }),
      "Contrato.DOCX",
    );
    expect(word.title).toBe("No se pudo abrir el documento");
    expect(word.message).toBe(
      "Anonly no pudo abrir este Word. Probá abrirlo en Office, guardarlo de nuevo y cargarlo.",
    );
    expect(word.message).not.toContain("dañad");
    expect(officeKindFromFileName("a.xlsx")).toBe("este Excel");
    expect(officeKindFromFileName("a.pptx")).toBe("este PowerPoint");
    expect(officeKindFromFileName(null)).toBe("este documento de Office");
  });

  it("CONVERT_TIMEOUT distingue una imagen (con pageIndex) de un Office", () => {
    const image = getLoadErrorCopy(error(EngineErrorCode.CONVERT_TIMEOUT, { pageIndex: 2 }), null);
    expect(image.message).toBe("La imagen tardó demasiado en abrirse.");
    const office = getLoadErrorCopy(error(EngineErrorCode.CONVERT_TIMEOUT, {}), null);
    expect(office.title).toBe("Tardó demasiado en abrirse");
    expect(office.message).toContain("separarlo en archivos más chicos");
  });

  it("un código de la 1.1 usa su mensaje de siempre con el título general", () => {
    const copy = getLoadErrorCopy(error(EngineErrorCode.PDF_INVALID), "a.pdf");
    expect(copy).toEqual({
      title: DEFAULT_LOAD_ERROR_TITLE,
      message: "El archivo no es un PDF válido. Probá con otro documento.",
    });
  });
});
