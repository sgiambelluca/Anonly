import { EngineErrorCode, type OpenedFile, type SourceFormat } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  actionNotes,
  actionsFor,
  currentAction,
  failureMessage,
  freeName,
  kindFromName,
  menuFor,
  mergedName,
  mimeOf,
  officeOptionsFor,
  outputName,
  overLimitCopy,
  partName,
  resultCopy,
  unreadCopy,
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
    expect(actionsFor([opened("pdf")])).toEqual([
      "pdf-to-word",
      "pdf-to-excel",
      "pdf-to-images",
      "pdf-to-text",
      "pdf-to-markdown",
      "arrange-pages",
      "split-pdf",
      "crop-pages",
      "number-pages",
      "watermark-pdf",
      "protect-pdf",
      "clean-pdf",
    ]);
    expect(actionsFor([opened("pdf"), opened("pdf")])[0]).toBe("merge-pdf");
    expect(actionsFor([opened("docx")])).toEqual(["to-pdf"]);
    expect(actionsFor([opened("jpeg"), opened("pdf")])).toEqual(["to-pdf", "merge-pdf"]);
  });

  it("agrupa el menú de los PDF y deja en una lista el de los demás", () => {
    expect(menuFor([opened("pdf")]).map((group) => group.title)).toEqual([
      "Pasar a",
      "Páginas",
      "Completar y proteger",
    ]);
    expect(menuFor([opened("pdf"), opened("pdf")]).map((group) => group.title)).toEqual([
      "Juntos",
      "Pasar a",
      "Cada archivo",
    ]);
    expect(menuFor([opened("docx"), opened("pdf")])).toEqual([
      { title: null, layout: "rows", actions: ["to-pdf", "merge-pdf"] },
    ]);
  });

  it("a las imágenes les ofrece cambiar de formato, si no hay otra cosa", () => {
    expect(actionsFor([opened("png")])).toEqual(["to-pdf", "convert-images"]);
    expect(actionsFor([opened("png"), opened("tiff")])).toContain("convert-images");
    expect(actionsFor([opened("png"), opened("docx")])).not.toContain("convert-images");
  });

  it("ofrece quitar la contraseña solo si todos la tienen", () => {
    const locked = opened("pdf", { encrypted: true });
    expect(actionsFor([locked])).toContain("unprotect-pdf");
    expect(actionsFor([locked])).not.toContain("protect-pdf");
    expect(actionsFor([locked, opened("pdf")])).toContain("protect-pdf");
    expect(actionsFor([locked, opened("pdf")])).not.toContain("unprotect-pdf");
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
    expect(keys("xlsx", "pptx", "png")).toEqual(["powerPointNotes"]);
    expect(keys("pdf")).toEqual([]);
  });

  it("avisa que se pierden la firma y la contraseña, solo cuando pasa", () => {
    const signed = opened("pdf", { signed: true });
    const locked = opened("pdf", { encrypted: true });
    expect(actionNotes("merge-pdf", [signed, opened("pdf")])).toEqual([
      "Uno de los PDF está firmado. El archivo nuevo sale sin la firma digital.",
    ]);
    expect(actionNotes("merge-pdf", [locked])).toEqual(["El archivo nuevo sale sin contraseña."]);
    expect(actionNotes("pdf-to-word", [signed, locked])).toEqual([
      "El archivo nuevo sale sin contraseña.",
    ]);
    // Un PDF que solo pasa a PDF sale igual que entró.
    expect(actionNotes("to-pdf", [signed, locked])).toEqual([]);
    expect(actionNotes("to-pdf", [opened("docx", { encrypted: true })])).toHaveLength(1);
    // Cambiar un PDF conserva la contraseña y rompe la firma.
    expect(
      actionNotes("arrange-pages", [opened("pdf", { signed: true, encrypted: true })]),
    ).toEqual(["Este PDF está firmado. El archivo nuevo sale sin la firma digital."]);
    expect(actionNotes("pdf-to-images", [locked])).toEqual(["Las imágenes salen sin contraseña."]);
  });
});

describe("«Convertir archivos»: nombres", () => {
  it("cambia la extensión y limpia el nombre escrito", () => {
    expect(outputName("Contrato v1.2.docx", "pdf")).toBe("Contrato v1.2.pdf");
    expect(outputName("sin extensión", "pdf")).toBe("sin extensión.pdf");
    expect(mergedName("Anexo: 1/2.pdf")).toBe("Anexo 12.pdf");
    expect(mergedName("  ")).toBe("Documentos unidos.pdf");
  });

  it("numera las partes para que la carpeta las muestre en orden", () => {
    const part = (number: number, total: number) =>
      ({ extension: "png", part: { number, total } }) as const;
    expect(partName("Acta v1.2.pdf", part(3, 120), "página")).toBe("Acta v1.2 - página 003.png");
    expect(partName("Acta.pdf", { ...part(2, 3), extension: "pdf" }, "parte")).toBe(
      "Acta - parte 2.pdf",
    );
    expect(partName("Acta.docx", { extension: "pdf" }, "parte")).toBe("Acta.pdf");
  });

  it("guarda cada formato con su tipo", () => {
    expect(mimeOf("a.b.pdf")).toBe("application/pdf");
    expect(mimeOf("a.docx")).toContain("wordprocessingml");
    expect(mimeOf("a.xlsx")).toContain("spreadsheetml");
    expect([mimeOf("a.md"), mimeOf("a.txt")]).toEqual(["text/markdown", "text/plain"]);
    expect(mimeOf("constructor")).toBe("application/octet-stream");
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
    expect(resultCopy(1, 0, "pdf-to-excel").title).toBe("El Excel está listo");
    expect(resultCopy(3, 0, "pdf-to-text").title).toBe("Los 3 archivos de texto están listos");
    expect(resultCopy(12, 0, "pdf-to-images").title).toBe("Las 12 imágenes están listas");
    expect(resultCopy(2, 1, "to-pdf").detail).toBe("1 archivo no se pudo convertir.");
    expect(resultCopy(0, 2, "to-pdf").title).toBe("No se pudo convertir ningún archivo");
    expect(resultCopy(0, 1, "merge-pdf")).toMatchObject({ ok: false, title: "No se armó el PDF" });
  });

  it("dice qué páginas no se pudieron leer (ADR-258 §11)", () => {
    const output = (extra: object) => ({
      fileIds: ["a"],
      extension: "docx" as const,
      bytes: new ArrayBuffer(1),
      ...extra,
    });
    expect(unreadCopy([output({})])).toBeNull();
    expect(unreadCopy([output({ imagePages: [63] })])).toBe(
      "La página 64 quedó como foto, porque no se pudo leer su texto.",
    );
    expect(unreadCopy([output({ imagePages: [11, 63, 65] })])).toContain(": 12, 64 y 66.");
    const many = Array.from({ length: 10 }, (_, i) => i);
    expect(unreadCopy([output({ unreadPages: many })])).toBe(
      "Falta el texto de estas páginas, porque no se pudo leer: 1, 2, 3, 4, 5, 6, 7, 8 y 2 más.",
    );
    expect(unreadCopy([output({ unreadPages: [0] }), output({})])).toBe(
      "En 1 archivo falta el texto de algunas páginas, porque no se pudo leer.",
    );
  });

  it("avisa la página que sola pasa el peso pedido", () => {
    const output = { fileIds: ["a"], extension: "pdf" as const, bytes: new ArrayBuffer(1) };
    const over = { ...output, overLimit: true as const };
    expect(overLimitCopy([output])).toBeNull();
    expect(overLimitCopy([over, output])).toContain("Hay una página");
    expect(overLimitCopy([over, over])).toContain("Hay 2 páginas");
  });

  it("explica la falla sin el mensaje interno", () => {
    const messages = [
      failureMessage(engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "open" }), "a.pdf"),
      failureMessage(engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "pages" }), "a.pdf"),
      failureMessage(engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "write" }), "a.pdf"),
      failureMessage(
        engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "no-tables" }),
        "a.pdf",
      ),
      failureMessage(engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "no-text" }), "a.pdf"),
      failureMessage(engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "font" }), "a.pdf"),
      failureMessage(engineError(EngineErrorCode.OCR_PAGE_FAILED), "a.pdf"),
      failureMessage(engineError(EngineErrorCode.WORKER_CRASHED), "a.docx"),
      failureMessage(engineError(EngineErrorCode.OFFICE_CONVERT_FAILED), "a.docx"),
    ];
    expect(new Set(messages).size).toBe(messages.length);
    for (const message of messages) expect(message).not.toContain("interno");
    expect(messages.at(-1)).toContain("este Word");
  });
});
