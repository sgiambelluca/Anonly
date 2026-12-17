import {
  EngineErrorCode,
  EntityType,
  type EntityGroup,
  type SerializedEngineError,
} from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  DOCX_UNAVAILABLE_TEXT,
  OUTPUT_UNAVAILABLE_LINE,
  VERIFY_FAILED_TITLE,
  exportFootnote,
  exportOutputChoices,
  exportOutputError,
  initialExportOutput,
  legendDescription,
  outputSummaryTile,
  pagesList,
  scannerTextExportNotice,
} from "../components/export/exportOutputCopy.js";

// ADR-247 §5: lo que el diálogo de exportar dice según la salida.

describe("las salidas del documento", () => {
  it("un Word ofrece tres y viene elegido el Word limpio", () => {
    expect(exportOutputChoices("docx", undefined).map((choice) => choice.output)).toEqual([
      "docx",
      "pdf-image",
      "pdf-text",
    ]);
    expect(initialExportOutput("docx", undefined)).toBe("docx");
  });

  it("todo lo demás ofrece dos y viene elegido el PDF de imagen", () => {
    for (const format of ["pdf", "xlsx", "pptx", "png"] as const) {
      expect(exportOutputChoices(format, undefined).map((choice) => choice.output)).toEqual([
        "pdf-image",
        "pdf-text",
      ]);
      expect(initialExportOutput(format, undefined)).toBe("pdf-image");
    }
  });

  it("sin Word limpio, se ve deshabilitado con su motivo y viene elegido el PDF de imagen", () => {
    const [docx] = exportOutputChoices("docx", "too-large");
    expect(docx).toEqual({ output: "docx", disabled: true, line: OUTPUT_UNAVAILABLE_LINE });
    expect(initialExportOutput("docx", "align-failed")).toBe("pdf-image");
    expect(DOCX_UNAVAILABLE_TEXT["too-large"]).toContain("límite de memoria");
  });
});

describe("lo que cambia con la salida", () => {
  it("la casilla de la referencia describe una tabla con el Word limpio", () => {
    expect(legendDescription("docx")).toMatch(/^Una tabla al final del Word/);
    expect(legendDescription("pdf-image")).toMatch(/^Explica qué significa cada marcador/);
  });

  it("la ranura avisa de la página del texto que no se ve solo con el Word limpio", () => {
    expect(exportFootnote("docx", 9)).toEqual({
      kind: "unseen",
      text: "Antes de exportar, revisá la página 10: junta texto del Word, como cuadros o formas, que no aparece en las demás páginas pero sí va en el Word limpio.",
      pageIndex: 9,
    });
    expect(exportFootnote("docx", null).text).toMatch(/^El Word limpio sale sin comentarios/);
    expect(exportFootnote("pdf-text", 9)).toEqual({
      kind: "clean",
      text: "El PDF sale sin los datos del archivo original: ni el autor, ni el programa, ni las fechas, ni los comentarios.",
    });
  });

  it("la tarjeta dice el formato con el Word limpio y las páginas con un PDF", () => {
    expect(
      outputSummaryTile({
        output: "docx",
        documentPages: 9,
        unseenPages: 1,
        includeMarkerLegend: true,
      }),
    ).toEqual({
      label: "Formato",
      value: "Igual al original",
      detail: "con su diseño, estilos y tablas",
      note: null,
    });
    expect(
      outputSummaryTile({
        output: "pdf-image",
        documentPages: 9,
        unseenPages: 1,
        includeMarkerLegend: false,
      }),
    ).toEqual({
      label: "Páginas",
      value: "9",
      detail: "en la copia anonimizada",
      note: "+ 1 de texto que no se ve, que no va en el PDF",
    });
    expect(
      outputSummaryTile({
        output: "pdf-text",
        documentPages: 4,
        unseenPages: 0,
        includeMarkerLegend: true,
      }),
    ).toMatchObject({ value: "5", detail: "4 del documento + 1 de referencia", note: null });
  });
});

describe("los escaneos leídos con el texto del escáner", () => {
  it("nombra las páginas como en el lienzo", () => {
    expect(pagesList([1])).toBe("Página 2");
    expect(pagesList([1, 2])).toBe("Páginas 2 y 3");
    expect(pagesList([1, 2, 4])).toBe("Páginas 2, 3 y 5");
  });

  it("con el PDF con texto avisa que salen sin texto; con las otras, que pueden faltar datos", () => {
    const pdfText = scannerTextExportNotice("pdf-text", [1, 2, 4]);
    expect(pdfText?.title).toBe("3 páginas van a salir sin texto");
    expect(pdfText?.text).toMatch(/En el PDF con texto salen solo como imagen\.$/);
    expect(pdfText?.pageIndex).toBe(1);
    const image = scannerTextExportNotice("pdf-image", [1, 2, 4]);
    expect(image?.title).toBe("3 páginas se leyeron con el texto del escáner");
    expect(image?.text).toMatch(/puede no estar detectado\.$/);
    expect(scannerTextExportNotice("docx", [])).toBeNull();
  });
});

function error(
  code: EngineErrorCode,
  details: Record<string, unknown> = {},
): SerializedEngineError {
  return { code, engineId: "core", message: "", retryable: false, details };
}

const GROUP = {
  id: "g1",
  type: EntityType.Person,
  canonicalValue: "Lautaro Quiroga",
  members: [
    {
      occurrenceId: "o1",
      value: "Lautaro Quiroga",
      pageIndex: 2,
      bbox: { x: 10, y: 20, width: 80, height: 12 },
      source: "ner",
    },
  ],
} as unknown as EntityGroup;

describe("el error cuando la salida no sale", () => {
  it("los datos sin ubicar se nombran con la aparición de su caja", () => {
    const view = exportOutputError(
      error(EngineErrorCode.EXPORT_DOCX_UNLOCATED, {
        replacements: [
          { pageIndex: 2, bbox: { x: 10.2, y: 20, width: 80, height: 12 } },
          { pageIndex: 4, bbox: { x: 1, y: 1, width: 1, height: 1 } },
        ],
      }),
      [GROUP],
    );
    expect(view).toMatchObject({
      kind: "unlocated",
      title: "No se pudo armar el Word limpio",
      rows: [
        { type: EntityType.Person, value: "Lautaro Quiroga", pageIndex: 2 },
        { type: null, value: null, pageIndex: 4 },
      ],
    });
    expect(view?.text).toMatch(/^Estos 2 datos se ven en las páginas/);
  });

  it("los dos controles finales comparten el mismo texto", () => {
    for (const code of [
      EngineErrorCode.EXPORT_DOCX_VERIFY_FAILED,
      EngineErrorCode.EXPORT_PDF_TEXT_VERIFY_FAILED,
    ]) {
      expect(exportOutputError(error(code), [])).toMatchObject({
        kind: "verify",
        title: VERIFY_FAILED_TITLE,
      });
    }
  });

  it("otro error, o ninguno, no es de este estado", () => {
    expect(exportOutputError(error(EngineErrorCode.EXPORT_FAILED), [])).toBeNull();
    expect(exportOutputError(null, [])).toBeNull();
  });
});
