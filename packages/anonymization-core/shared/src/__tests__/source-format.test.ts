import { describe, expect, it } from "vitest";

import {
  defaultExportOutput,
  EngineError,
  EngineErrorCode,
  exportExtension,
  exportOutputsFor,
  isEngineErrorCode,
  UnsupportedFormatError,
} from "../index.js";
import type {
  Document,
  DocumentMetadata,
  DocumentParsed,
  ExportFinished,
  ExportOptions,
  ExportOutput,
  SourceFormat,
  UnsupportedFormatReason,
} from "../index.js";

const ALL_FORMATS: ReadonlyArray<SourceFormat> = [
  "pdf",
  "docx",
  "xlsx",
  "pptx",
  "png",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "tiff",
  "avif",
];

describe("formato de origen y salida (ADR-238, Contracts.md §5.3)", () => {
  describe("exportOutputsFor", () => {
    it("un Word admite docx, pdf-image y pdf-text, en ese orden", () => {
      expect(exportOutputsFor("docx")).toEqual(["docx", "pdf-image", "pdf-text"]);
    });

    it("cualquier otro formato admite solo las dos salidas PDF", () => {
      for (const format of ALL_FORMATS.filter((f) => f !== "docx")) {
        expect(exportOutputsFor(format)).toEqual(["pdf-image", "pdf-text"]);
      }
    });
  });

  describe("defaultExportOutput", () => {
    it("un Word sale como Word; el resto, como PDF de imagen", () => {
      expect(defaultExportOutput("docx")).toBe("docx");
      for (const format of ALL_FORMATS.filter((f) => f !== "docx")) {
        expect(defaultExportOutput(format)).toBe("pdf-image");
      }
    });

    it("el default siempre está entre las salidas que admite el formato", () => {
      for (const format of ALL_FORMATS) {
        expect(exportOutputsFor(format)).toContain(defaultExportOutput(format));
      }
    });
  });

  describe("exportExtension", () => {
    it("las dos salidas PDF son .pdf y docx es .docx", () => {
      expect(exportExtension("pdf-image")).toBe(".pdf");
      expect(exportExtension("pdf-text")).toBe(".pdf");
      expect(exportExtension("docx")).toBe(".docx");
    });
  });

  describe("FORMAT_UNSUPPORTED / UnsupportedFormatError (ADR-238 §4)", () => {
    it("tiene code, engineId core, retryable false y la reason en details", () => {
      const err = new UnsupportedFormatError("heic");
      expect(err).toBeInstanceOf(EngineError);
      expect(err.code).toBe(EngineErrorCode.FORMAT_UNSUPPORTED);
      expect(err.code).toBe("FORMAT_UNSUPPORTED");
      expect(err.engineId).toBe("core");
      expect(err.retryable).toBe(false);
      expect(err.details).toEqual({ reason: "heic" });
    });

    it("sobrevive al boundary de un worker y se discrimina por code (ADR-049)", () => {
      const reasons: ReadonlyArray<UnsupportedFormatReason> = [
        "unknown",
        "office-legacy",
        "office-variant",
        "opendocument",
        "google-shortcut",
        "heic",
      ];
      for (const reason of reasons) {
        const back = EngineError.deserialize(new UnsupportedFormatError(reason).serialize());
        expect(back instanceof UnsupportedFormatError).toBe(false);
        expect(isEngineErrorCode(back, EngineErrorCode.FORMAT_UNSUPPORTED)).toBe(true);
        expect(back.details).toEqual({ reason });
        expect(back.retryable).toBe(false);
      }
    });
  });

  describe("campos nuevos sobre tipos existentes", () => {
    it("DocumentMetadata.pdfVersion es opcional", () => {
      const metadata: DocumentMetadata = { encrypted: false, hasForms: false };
      expect(metadata.pdfVersion).toBeUndefined();
    });

    it("Document.sourceFormat es requerido", () => {
      // @ts-expect-error ADR-238 §3: sourceFormat es requerido, no admite omitirse.
      const missing: Document = {
        id: "d",
        name: "n",
        pageCount: 0,
        pages: [],
        metadata: { encrypted: false, hasForms: false },
        sourceKind: "text",
        importedAt: 0,
      };
      expect(missing).toBeDefined();
    });

    it("ExportOptions.output y pdfA son requeridos", () => {
      // @ts-expect-error ADR-238 §5: output y pdfA son requeridos.
      const missing: ExportOptions = {
        imageFormat: "png",
        jpegQuality: 0.85,
        dpi: 150,
        includeOriginalMetadata: false,
        filename: "anonimizado.pdf",
        includeMarkerLegend: false,
      };
      expect(missing).toBeDefined();
    });

    it("DocumentParsed y ExportFinished llevan sourceFormat, output y pdfA", () => {
      const output: ExportOutput = "pdf-image";
      const parsed: DocumentParsed = {
        documentId: "d",
        pageCount: 1,
        textlessPages: [],
        sourceKind: "text",
        sourceFormat: "pdf",
      };
      const finished: ExportFinished = {
        documentId: "d",
        blobUrl: "blob:x",
        sizeBytes: 1,
        durationMs: 1,
        output,
        pdfA: false,
      };
      expect(parsed.sourceFormat).toBe("pdf");
      expect(finished.output).toBe("pdf-image");
      expect(finished.pdfA).toBe(false);
    });
  });
});
