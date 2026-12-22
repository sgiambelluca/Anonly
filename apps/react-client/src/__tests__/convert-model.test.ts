import { EngineErrorCode, type OpenedFile, type SourceFormat } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  actionNotes,
  actionsFor,
  currentAction,
  failureMessage,
  freeName,
  kindFromName,
  mergedName,
  officeOptionsFor,
  outputName,
  resultCopy,
} from "../components/convert/convertModel.js";

function opened(sourceFormat: SourceFormat, extra: Partial<OpenedFile> = {}): OpenedFile {
  return { fileId: crypto.randomUUID(), sourceFormat, ...extra };
}

function engineError(code: EngineErrorCode, details: Record<string, unknown> = {}) {
  return { code, engineId: "core" as const, message: "interno", retryable: false, details };
}

describe("«Convertir archivos»: qué se ofrece (ADR-257 §1)", () => {
  it("ofrece lo que sirve para lo que está abierto", () => {
    expect(actionsFor([])).toEqual([]);
    expect(actionsFor([opened("pdf")])).toEqual([]);
    expect(actionsFor([opened("pdf"), opened("pdf")])).toEqual(["merge-pdf"]);
    expect(actionsFor([opened("docx")])).toEqual(["to-pdf"]);
    expect(actionsFor([opened("jpeg"), opened("pdf")])).toEqual(["to-pdf", "merge-pdf"]);
  });

  it("entra directo si hay una sola acción y conserva la elegida mientras sirva", () => {
    expect(currentAction(null, ["to-pdf"])).toBe("to-pdf");
    expect(currentAction(null, ["to-pdf", "merge-pdf"])).toBeNull();
    expect(currentAction("merge-pdf", ["to-pdf", "merge-pdf"])).toBe("merge-pdf");
    expect(currentAction("merge-pdf", ["to-pdf"])).toBe("to-pdf");
    expect(currentAction("to-pdf", [])).toBeNull();
  });

  it("muestra solo las opciones de los Office que hay", () => {
    const keys = (...formats: SourceFormat[]) =>
      officeOptionsFor(formats.map((format) => opened(format))).map((option) => option.key);
    expect(keys("docx", "docx")).toEqual(["wordComments", "wordTrackedChanges"]);
    expect(keys("xlsx", "pptx", "png")).toEqual(["excelSheetPerPage", "powerPointNotes"]);
    expect(keys("pdf")).toEqual([]);
  });

  it("avisa que se pierden la firma y la contraseña, solo cuando pasa", () => {
    const signed = opened("pdf", { signed: true });
    const locked = opened("pdf", { encrypted: true });
    expect(actionNotes("merge-pdf", [signed, opened("pdf")])).toEqual([
      "Uno de los PDF está firmado. El archivo nuevo sale sin la firma digital.",
    ]);
    expect(actionNotes("merge-pdf", [locked])).toEqual(["El PDF nuevo sale sin contraseña."]);
    // Un PDF que solo pasa a PDF sale igual que entró.
    expect(actionNotes("to-pdf", [signed, locked])).toEqual([]);
    expect(actionNotes("to-pdf", [opened("docx", { encrypted: true })])).toHaveLength(1);
  });
});

describe("«Convertir archivos»: nombres", () => {
  it("cambia la extensión y limpia el nombre escrito", () => {
    expect(outputName("Contrato v1.2.docx", "pdf")).toBe("Contrato v1.2.pdf");
    expect(outputName("sin extensión", "pdf")).toBe("sin extensión.pdf");
    expect(mergedName("Anexo: 1/2.pdf")).toBe("Anexo 12.pdf");
    expect(mergedName("  ")).toBe("Documentos unidos.pdf");
  });

  it("nunca pisa un archivo que ya existe", async () => {
    const taken = new Set(["Nota.pdf", "Nota (2).pdf"]);
    const exists = (name: string) => Promise.resolve(taken.has(name));
    await expect(freeName("Nota.pdf", exists)).resolves.toBe("Nota (3).pdf");
    await expect(freeName("Otra.pdf", exists)).resolves.toBe("Otra.pdf");
  });

  it("reconoce el tipo por la extensión mientras se abre", () => {
    expect(["a.PDF", "b.docx", "c.xls", "d.pptx", "e.jpg"].map(kindFromName)).toEqual([
      "pdf",
      "word",
      "excel",
      "powerpoint",
      "image",
    ]);
  });
});

describe("«Convertir archivos»: resultado", () => {
  it("dice cuántos salieron y cuántos fallaron", () => {
    expect(resultCopy(1, 0, "to-pdf")).toEqual({
      ok: true,
      title: "El PDF está listo",
      detail: null,
    });
    expect(resultCopy(2, 1, "to-pdf").detail).toBe("1 archivo no se pudo convertir.");
    expect(resultCopy(0, 2, "to-pdf").title).toBe("No se pudo convertir ningún archivo");
    expect(resultCopy(0, 1, "merge-pdf")).toMatchObject({ ok: false, title: "No se armó el PDF" });
  });

  it("explica la falla sin el mensaje interno", () => {
    const messages = [
      failureMessage(engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "open" }), "a.pdf"),
      failureMessage(engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "pages" }), "a.pdf"),
      failureMessage(engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "write" }), "a.pdf"),
      failureMessage(engineError(EngineErrorCode.WORKER_CRASHED), "a.docx"),
      failureMessage(engineError(EngineErrorCode.OFFICE_CONVERT_FAILED), "a.docx"),
    ];
    expect(new Set(messages).size).toBe(messages.length);
    for (const message of messages) expect(message).not.toContain("interno");
    expect(messages[4]).toContain("este Word");
  });
});
