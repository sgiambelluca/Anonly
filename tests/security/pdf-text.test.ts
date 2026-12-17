/**
 * S-3ter (`08_Security_Model.md` §11, ADR-244 §8): el texto del PDF con texto es
 * solo el que se ve en su imagen. Páginas trampa sintéticas (texto debajo de una
 * caja negra, blanco sobre blanco, en modo invisible, opacidad 0, debajo de una
 * imagen, recortado), pasadas por los motores **reales** —el PDF Engine que lee
 * las palabras, el Render Engine con la prueba de visibilidad, el Export Engine
 * con la capa y su verificación, y de nuevo el PDF Engine que relee el archivo—
 * con pdfjs real y un canvas con píxeles de verdad. Ningún dato real.
 */
import { ExportEngine } from "@anonly/export-engine";
import { PdfEngine } from "@anonly/pdf-engine";
import { RenderEngine } from "@anonly/render-engine";
import {
  DetectionSource,
  EntityType,
  ReplacementMode,
  type EncodedPageImage,
  type EntityGroup,
  type ExportOptions,
  type Replacement,
  type Word,
} from "@anonly/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", async () => await import("pdfjs-dist/legacy/build/pdf.mjs"));

import { createEngineContext } from "./support/engine-context.js";
import { installNodeCanvas } from "./support/node-canvas.js";

const SIZE = 14;
const LINES = [
  { y: 170, text: "VISIBLEUNO", prefix: "" },
  { y: 150, text: "VISIBLEDOS", prefix: "" },
  { y: 130, text: "OCULTOCAJA", prefix: "" },
  { y: 110, text: "OCULTOBLANCO", prefix: "1 g" },
  { y: 90, text: "OCULTOINVIS", prefix: "3 Tr" },
  { y: 70, text: "OCULTOOPACO", prefix: "/G0 gs" },
  { y: 50, text: "OCULTOIMAGEN", prefix: "" },
  { y: 30, text: "OCULTORECORTE", prefix: "q 0 0 5 5 re W n" },
] as const;

function buildTrapPdf(): ArrayBuffer {
  let content = "";
  for (const line of LINES) {
    const close = line.prefix.startsWith("q ") ? "Q\n" : "";
    content += `${line.prefix.startsWith("q ") ? `${line.prefix}\n` : ""}BT ${line.prefix.startsWith("q ") ? "" : line.prefix} /F1 ${SIZE} Tf 10 ${line.y} Td (${line.text}) Tj ET\n${close}`;
    // Después de cada línea, el estado gráfico vuelve a negro y sin invisibilidad.
    content += "0 g 0 Tr\n";
    if (line.text === "OCULTOCAJA") content += `0 g 5 ${line.y - 3} 140 ${SIZE + 2} re f\n`;
    if (line.text === "OCULTOIMAGEN") {
      content += `q 150 0 0 ${SIZE + 2} 5 ${line.y - 3} cm\nBI /W 1 /H 1 /CS /G /BPC 8 ID \x80\nEI Q\n`;
    }
  }
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 5 0 R /Resources << /Font << /F1 3 0 R >> /ExtGState << /G0 << /ca 0 /CA 0 >> >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];
  let out = "%PDF-1.7\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (char) => char.charCodeAt(0) & 255).buffer;
}

describe("export-engine — security (PDF con texto, ADR-244 §8)", () => {
  beforeEach(() => {
    installNodeCanvas();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("el PDF con texto no deja copiar nada escondido ni tapado", async () => {
    const ctx = createEngineContext();
    const documentId = "doc-trap";
    const pdf = new PdfEngine();
    const render = new RenderEngine();
    const exporter = new ExportEngine();
    await Promise.all([pdf.init(ctx), render.init(ctx), exporter.init(ctx)]);

    // 1. Las palabras que el PDF Engine lee del original: las ocultas están entre ellas.
    const parsed = await pdf.process(
      { documentId, buffer: buildTrapPdf(), sourceFormat: "pdf", readHiddenLayer: false },
      ctx,
    );
    const document = parsed.document;
    const page = document.pages[0];
    expect(page?.words.map((word) => word.text)).toEqual(
      expect.arrayContaining([
        "VISIBLEUNO",
        "OCULTOCAJA",
        "OCULTOBLANCO",
        "OCULTOINVIS",
        "OCULTOOPACO",
      ]),
    );
    const visibleDos = page?.words.find((word) => word.text === "VISIBLEDOS");
    expect(visibleDos).toBeDefined();

    // 2. «VISIBLEDOS» se tapa con un reemplazo: su texto no puede volver, y el reemplazo sí.
    const group: EntityGroup = {
      id: "g1",
      type: EntityType.Person,
      canonicalValue: "VISIBLEDOS",
      members: [
        {
          occurrenceId: "o1",
          value: "VISIBLEDOS",
          pageIndex: 0,
          bbox: visibleDos!.bbox,
          source: DetectionSource.Regex,
        },
      ],
      replacementMode: ReplacementMode.Placeholder,
      replacementValue: "[PERSONA 01]",
      indexInType: 1,
      enabled: true,
      aliases: [],
      replacementValueUserSet: false,
      replacementPreviews: {
        placeholder: "[PERSONA 01]",
        mask: "[PERSONA 01]",
        synthetic: "[PERSONA 01]",
        initials: "",
        placeholderLadder: ["[PERSONA 01]"],
      },
      needsReview: false,
      createdAt: 0,
      updatedAt: 0,
    };

    // 3. El export con texto: Render Engine real para la imagen y la prueba, PDF Engine real para releer.
    await render.loadDocument(documentId, buildTrapPdf());
    const renderPage = async (
      pageIndex: number,
      replacements: ReadonlyArray<Replacement>,
      visibilityWords: ReadonlyArray<Word> | undefined,
    ) => {
      const output = await render.renderPage(
        {
          documentId,
          pageIndex,
          kind: "anonymized",
          mode: "full",
          replacements,
          imageFormat: "jpeg",
          ...(visibilityWords !== undefined ? { visibilityWords } : {}),
        },
        ctx,
      );
      if (output.encoded === undefined) throw new Error("sin imagen");
      return output;
    };
    const options: ExportOptions = {
      imageFormat: "jpeg",
      jpegQuality: 0.85,
      dpi: 150,
      includeOriginalMetadata: false,
      filename: "anonimizado.pdf",
      includeMarkerLegend: false,
      output: "pdf-text",
      pdfA: true,
    };
    const exported = await exporter.export(
      {
        documentId,
        document,
        groups: [group],
        rules: [],
        options,
        userTypes: [],
        renderPageProvider: {
          renderFull: async (pageIndex, replacements): Promise<EncodedPageImage> =>
            (await renderPage(pageIndex, replacements, undefined)).encoded as EncodedPageImage,
          renderFullWithText: async (pageIndex, replacements, words) => {
            const output = await renderPage(pageIndex, replacements, words);
            if (output.textVisibility === undefined) throw new Error("sin prueba");
            return {
              image: output.encoded as EncodedPageImage,
              textVisibility: output.textVisibility,
            };
          },
          renderLegend: () => Promise.reject(new Error("sin leyenda")),
          coverImagePart: () => Promise.reject(new Error("sin Word")),
        },
        exportedPdfReader: {
          readText: (buffer) => pdf.readExportedText(buffer.slice(0), ctx),
        },
      },
      ctx,
    );

    // 4. Lo que relee pdfjs del archivo entregado.
    const reread = await pdf.readExportedText(exported.buffer.slice(0), ctx);
    const text = (reread[0] ?? []).map((word) => word.text).join(" ");
    for (const hidden of [
      "OCULTOCAJA",
      "OCULTOBLANCO",
      "OCULTOINVIS",
      "OCULTOOPACO",
      "OCULTOIMAGEN",
      "OCULTORECORTE",
    ]) {
      expect(text, hidden).not.toContain(hidden);
    }
    // Lo tapado tampoco: su valor no está, y en su lugar va el reemplazo.
    expect(text).not.toContain("VISIBLEDOS");
    expect(text).toContain("[PERSONA");
    // Lo que se ve, sí.
    expect(text).toContain("VISIBLEUNO");
  });
});
