/**
 * La capa de texto del PDF con texto (ADR-244 §5 y §7): el plan por página y las
 * reglas de la verificación de la relectura, sobre datos inventados.
 */
import { ReplacementMode, type Replacement, type Word } from "@anonly/shared";
import { describe, expect, it } from "vitest";

import { emptyPageText, planPageText, verifyRereadPage } from "../text-layer.js";

import { createWord } from "./fixtures/test-helpers.js";

const cover = (overrides?: Partial<Replacement>): Replacement => ({
  groupId: "g",
  occurrenceId: "o",
  pageIndex: 0,
  bbox: { x: 60, y: 20, width: 95, height: 12 },
  originalValue: "Juan Perez",
  replacementValue: "[PERSONA 01]",
  mode: ReplacementMode.Placeholder,
  ...overrides,
});

const words = (): Word[] => [
  createWord("Hola", { x: 10, y: 20, width: 40, height: 12 }),
  createWord("Juan", { x: 60, y: 20, width: 40, height: 12 }),
  createWord("Perez", { x: 105, y: 20, width: 50, height: 12 }),
  createWord("mundo", { x: 10, y: 50, width: 50, height: 12 }),
];

function plan(replacements: ReadonlyArray<Replacement>, visible = [0, 1, 2, 3]) {
  return planPageText({
    pageWidth: 200,
    pageHeight: 100,
    words: words(),
    visibleWordIndices: visible,
    replacements,
  });
}

/** Lo releído de un plan: cada palabra de la capa, en su caja. */
function reread(planned: ReturnType<typeof plan>, texts?: ReadonlyArray<string>): Word[] {
  return planned.layer.map((word, i) => ({
    text: texts?.[i] ?? word.text,
    bbox: word.bbox,
    pageIndex: 0,
    confidence: 1,
    source: "pdf" as const,
  }));
}

describe("planPageText (ADR-244 §5)", () => {
  it("plans the visible words and puts each replacement where the first covered word was", () => {
    const planned = plan([cover()]);
    expect(planned.layer.map((word) => word.text)).toEqual(["Hola", "[PERSONA 01]", "mundo"]);
    expect(planned.isReplacement).toEqual([false, true, false]);
  });

  it("ignores indices that are not words, repeated ones and blank words", () => {
    const withBlank = planPageText({
      pageWidth: 200,
      pageHeight: 100,
      words: [...words(), createWord("   ", { x: 100, y: 70, width: 10, height: 10 })],
      visibleWordIndices: [3, 3, 0, 4, 99],
      replacements: [],
    });
    expect(withBlank.layer.map((word) => word.text)).toEqual(["Hola", "mundo"]);
  });

  it("normalizes the text to NFC and drops a replacement with no text", () => {
    const decomposed = planPageText({
      pageWidth: 200,
      pageHeight: 100,
      words: [createWord("Pérez", { x: 10, y: 20, width: 40, height: 12 })],
      visibleWordIndices: [0],
      replacements: [
        cover({ bbox: { x: 150, y: 80, width: 10, height: 10 }, replacementValue: "  " }),
      ],
    });
    expect(decomposed.layer.map((word) => word.text)).toEqual(["Pérez"]);
  });
});

describe("verifyRereadPage (ADR-244 §7)", () => {
  it("passes a faithful reread", () => {
    const planned = plan([cover()]);
    expect(verifyRereadPage(planned, reread(planned))).toBeNull();
  });

  it("passes a piece of the replacement (a narrow box reread in parts)", () => {
    const planned = plan([cover()]);
    const [hola, , mundo] = reread(planned);
    const box = planned.layer[1]!.bbox;
    const pieces: Word[] = [
      { ...hola!, text: "Hola" },
      { ...hola!, text: "[PERSONA", bbox: { ...box, width: box.width / 2 } },
      { ...hola!, text: "01]", bbox: { ...box, x: box.x + box.width / 2, width: box.width / 2 } },
      mundo!,
    ];
    expect(verifyRereadPage(planned, pieces)).toBeNull();
  });

  it("passes a planned neighbour glued to the replacement, on either side", () => {
    const planned = planPageText({
      pageWidth: 200,
      pageHeight: 100,
      words: [
        createWord("de", { x: 40, y: 20, width: 19.5, height: 12 }),
        ...words().slice(1, 3),
        createWord("fin", { x: 156, y: 20, width: 20, height: 12 }),
      ],
      visibleWordIndices: [0, 1, 2, 3],
      replacements: [cover({ replacementValue: "[PERSONA-01]" })],
    });
    expect(planned.layer.map((word) => word.text)).toEqual(["de", "[PERSONA-01]", "fin"]);
    const box = planned.layer[1]!.bbox;
    // La caja de una palabra pegada abarca las dos.
    const glued = (text: string, x: number, width: number): Word => ({
      text,
      bbox: { x, y: box.y, width, height: box.height },
      pageIndex: 0,
      confidence: 1,
      source: "pdf",
    });
    // «de» pegada antes del reemplazo y «fin» pegada después.
    const before = [
      glued("de[PERSONA-01]", 40, box.x + box.width - 40),
      createWord("fin", planned.layer[2]!.bbox),
    ];
    const after = [
      createWord("de", planned.layer[0]!.bbox),
      glued("[PERSONA-01]fin", box.x, 176 - box.x),
    ];
    expect(verifyRereadPage(planned, before)).toBeNull();
    expect(verifyRereadPage(planned, after)).toBeNull();
  });

  it("fails an original word under a cover, and anything over a redact", () => {
    const planned = plan([cover()]);
    const leak = createWord("Perez", { x: 105, y: 20, width: 50, height: 12 });
    expect(verifyRereadPage(planned, [...reread(planned), leak])).toBe("covered");

    const redacted = plan([cover({ mode: ReplacementMode.Redact, replacementValue: "" })]);
    expect(verifyRereadPage(redacted, reread(redacted))).toBeNull();
    const text = createWord("Perez", { x: 105, y: 20, width: 50, height: 12 });
    expect(verifyRereadPage(redacted, [...reread(redacted), text])).toBe("covered");
  });

  it("compares the text as a bag of characters: glued and reordered words pass, others fail", () => {
    const planned = plan([]);
    expect(verifyRereadPage(planned, reread(planned, ["aloH", "naulJ", "Perez", "odnum"]))).toBe(
      "text",
    );
    expect(
      verifyRereadPage(planned, reread(planned, ["aloH", "nauJ", "zerePodnum", ""])),
    ).toBeNull();
    expect(verifyRereadPage(planned, reread(planned).slice(1))).toBe("text");
  });

  it("a page with no layer rereads no character", () => {
    expect(verifyRereadPage(emptyPageText(), [])).toBeNull();
    expect(
      verifyRereadPage(emptyPageText(), [createWord("x", { x: 0, y: 0, width: 5, height: 5 })]),
    ).toBe("text");
  });
});
