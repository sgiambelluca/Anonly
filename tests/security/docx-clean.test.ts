/**
 * ADR-243 §6, como ADR-148 con el PDF: un Word se exporta como Word limpio y
 * ningún dato original sobrevive en ninguna parte del `.docx`. Los datos son
 * inventados; la verificación del paquete no es la que escribió el Word: acá
 * se busca cada valor en los bytes descomprimidos de cada parte.
 */

import { ExportEngine } from "@anonly/export-engine";
import { alignDocx, cleanDocx, encodeAlignment, readZip, writeZip } from "@anonly/ooxml";
import { DetectionSource, EntityType, ReplacementMode, type EngineContext } from "@anonly/shared";
import { describe, expect, it } from "vitest";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"';
const enc = new TextEncoder();
const DNI = "12345678";
const NAME = "Ximena Quiroga";
const HIDDEN = "ZZ-9988-secreto";

describe("el Word limpio no deja ningún dato (ADR-243 §6)", () => {
  it("un Word se exporta como Word limpio y se abre sin ningún dato", async () => {
    const original = await writeZip([
      {
        name: "[Content_Types].xml",
        data: enc.encode(
          `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
        ),
      },
      {
        name: "_rels/.rels",
        data: enc.encode(
          `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
        ),
      },
      {
        name: "docProps/core.xml",
        data: enc.encode(`${XML}<cp:coreProperties xmlns:cp="x">${NAME}</cp:coreProperties>`),
      },
      {
        name: "word/document.xml",
        data: enc.encode(
          `${XML}<w:document ${W}><w:body><w:p><w:r><w:t>Ficha de ${NAME} con DNI ${DNI} y cierre</w:t></w:r></w:p><w:p><w:del w:id="1"><w:r><w:delText>${HIDDEN}</w:delText></w:r></w:del></w:p><w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>${HIDDEN}</w:t></w:r></w:p></w:body></w:document>`,
        ),
      },
    ]);
    const cleaned = await cleanDocx(original, {
      recode: () => Promise.reject(new Error("sin imágenes")),
    });
    const text = `Ficha de ${NAME} con DNI ${DNI} y cierre`;
    const words = text.split(" ").map((t, i) => ({
      text: t,
      bbox: { x: 10 + i * 40, y: 10, width: 35, height: 10 },
      pageIndex: 0,
      confidence: 1,
      source: "pdf" as const,
    }));
    const aligned = await alignDocx(cleaned.package, [words]);
    const engine = new ExportEngine();
    const noop = (): void => undefined;
    const ctx = {
      bus: {
        on: () => noop,
        once: () => noop,
        off: noop,
        emit: noop,
        emitAsync: () => Promise.resolve(),
      },
      logger: { debug: noop, info: noop, warn: noop, error: noop },
      cache: { get: () => undefined, set: noop, delete: noop, clear: noop, size: 0, bytes: 0 },
      abortSignal: new AbortController().signal,
      config: { workerPool: { timeouts: { "export-page": 30_000 } } },
    } as unknown as EngineContext;
    await engine.init(ctx);
    const group = (
      id: string,
      value: string,
      bbox: { x: number; y: number; width: number; height: number },
      type: EntityType,
      replacementValue: string,
    ) => ({
      id,
      type,
      canonicalValue: value,
      replacementMode: ReplacementMode.Placeholder,
      replacementValue,
      indexInType: 1,
      enabled: true,
      aliases: [],
      replacementValueUserSet: false,
      needsReview: false,
      createdAt: 0,
      updatedAt: 0,
      replacementPreviews: {
        placeholder: replacementValue,
        mask: replacementValue,
        synthetic: replacementValue,
        initials: "",
        placeholderLadder: [replacementValue],
      },
      members: [
        { occurrenceId: `${id}-o`, value, pageIndex: 0, bbox, source: DetectionSource.Regex },
      ],
    });
    const out = await engine.export(
      {
        documentId: "doc-1",
        document: {
          id: "doc-1",
          name: "x.docx",
          pageCount: 1,
          pages: [
            {
              index: 0,
              width: 595,
              height: 842,
              words,
              text,
              requiresOCR: false,
              ocrCompleted: false,
            },
          ],
          metadata: { encrypted: false, hasForms: false },
          sourceKind: "text",
          sourceFormat: "docx",
          importedAt: 0,
        },
        groups: [
          group(
            "g1",
            NAME,
            { x: 90, y: 10, width: 75, height: 10 },
            EntityType.Person,
            "[PERSONA-01]",
          ),
          group("g2", DNI, { x: 210, y: 10, width: 35, height: 10 }, EntityType.DNI, "[DNI-01]"),
        ] as never,
        rules: [],
        options: {
          imageFormat: "jpeg",
          jpegQuality: 0.85,
          dpi: 150,
          includeOriginalMetadata: false,
          filename: "a.docx",
          includeMarkerLegend: false,
          output: "docx",
          pdfA: false,
        },
        renderPageProvider: {
          renderFull: () => Promise.reject(new Error("no")),
          renderLegend: () => Promise.reject(new Error("no")),
          coverImagePart: () => Promise.reject(new Error("no")),
          renderFullWithText: () => Promise.reject(new Error("no")),
        },
        userTypes: [],
        docx: { cleanPackage: cleaned.package, alignment: encodeAlignment(aligned.alignment) },
      },
      ctx,
    );
    const parts = await readZip(out.buffer);
    expect(parts.some((p) => p.name.startsWith("docProps/"))).toBe(false);
    for (const part of parts) {
      const body = Buffer.from(part.data).toString("utf8");
      for (const secret of [NAME, "Quiroga", DNI, HIDDEN])
        expect(body, `${part.name} lleva ${secret.length} caracteres de un dato`).not.toContain(
          secret,
        );
    }
    expect(
      Buffer.from(parts.find((p) => p.name === "word/document.xml")?.data ?? []).toString("utf8"),
    ).toContain("[DNI-01]");
  });
});
