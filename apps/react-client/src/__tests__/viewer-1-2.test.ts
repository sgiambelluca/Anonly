import type { DocumentOverview, OccurrenceRef } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import { isUnseenOnly, unseenPageSet } from "../components/entities/unseenOnly.js";
import {
  buildHeaderNotices,
  FIGURE_TEXT_HELP,
  FIGURE_TEXT_MESSAGE,
  noticesSummary,
  scannerTextMessage,
  type HeaderNotice,
} from "../components/toolbar/headerNoticeList.js";
import { describeDocumentDetail } from "../components/toolbar/openDocumentLine.js";
import {
  A4_POINTS,
  columnWidth,
  MAX_SIDE_FACTOR,
  pageDisplaySize,
  pageShapeLabel,
} from "../components/viewer/pageGeometry.js";
import {
  countPages,
  describePage,
  firstUnseenPageIndex,
  scannerTextPages,
} from "../components/viewer/pageLabels.js";
import { BASE_PAGE_HEIGHT_PX } from "../components/viewer/pageLayout.js";
import { computePageSlots, UNREADABLE_STRIP_PX } from "../components/viewer/pageSlots.js";

// ADR-247 §3 y ADR-249: el visor y el encabezado de la 1.2.

const WORD_WITH_UNSEEN: DocumentOverview = {
  pageCount: 3,
  pages: [
    { width: 612, height: 792 },
    { width: 792, height: 612 },
    { width: 595, height: 842, origin: "unseen-text" },
  ],
};

describe("cada página con su proporción (pageGeometry)", () => {
  it("un A4 vertical mide el alto de referencia, como en la 1.1", () => {
    const size = pageDisplaySize(A4_POINTS, 1);
    expect(size.height).toBeCloseTo(BASE_PAGE_HEIGHT_PX);
    expect(size.width).toBeCloseTo((BASE_PAGE_HEIGHT_PX * 595) / 842);
  });

  it("una página apaisada usa la misma escala: es la vertical girada", () => {
    const portrait = pageDisplaySize({ width: 612, height: 792 }, 0.75);
    const landscape = pageDisplaySize({ width: 792, height: 612 }, 0.75);
    expect(landscape.width).toBeCloseTo(portrait.height);
    expect(landscape.height).toBeCloseTo(portrait.width);
  });

  it("sin resumen, o con un tamaño inválido, la página es A4 vertical", () => {
    const a4 = pageDisplaySize(A4_POINTS, 1);
    expect(pageDisplaySize(undefined, 1)).toEqual(a4);
    expect(pageDisplaySize({ width: 0, height: 500 }, 1)).toEqual(a4);
  });

  it("una imagen enorme se achica entera hasta el tope, sin deformarse", () => {
    const size = pageDisplaySize({ width: 4000, height: 3000 }, 1);
    expect(size.width).toBeCloseTo(BASE_PAGE_HEIGHT_PX * MAX_SIDE_FACTOR);
    expect(size.width / size.height).toBeCloseTo(4000 / 3000);
  });

  it("la columna mide lo que la página más ancha", () => {
    expect(
      columnWidth(
        [
          { width: 300, height: 1 },
          { width: 520, height: 1 },
        ],
        100,
      ),
    ).toBe(520);
    expect(columnWidth([], 100)).toBe(100);
  });

  it("nombra la forma: diapositiva, hoja apaisada, sección apaisada, carta y oficio", () => {
    expect(pageShapeLabel({ width: 960, height: 540 }, "pptx")).toBe("diapositiva 16:9");
    expect(pageShapeLabel({ width: 720, height: 540 }, "pptx")).toBe("diapositiva 4:3");
    expect(pageShapeLabel({ width: 842, height: 595 }, "xlsx")).toBe("hoja apaisada");
    expect(pageShapeLabel({ width: 792, height: 612 }, "docx")).toBe(
      "sección apaisada del mismo Word",
    );
    expect(pageShapeLabel({ width: 792, height: 612 }, "pdf")).toBe("apaisada");
    expect(pageShapeLabel({ width: 612, height: 792 }, "docx")).toBe("carta");
    expect(pageShapeLabel({ width: 612, height: 1008 }, "pdf")).toBe("oficio");
    expect(pageShapeLabel({ width: 595, height: 842 }, "pdf")).toBeNull();
  });
});

describe("las etiquetas de página (pageLabels)", () => {
  it("cuenta aparte las páginas del texto que no se ve", () => {
    expect(countPages(WORD_WITH_UNSEEN, 3)).toEqual({ documentPages: 2, unseenPages: 1 });
    expect(countPages(null, 5)).toEqual({ documentPages: 5, unseenPages: 0 });
    expect(firstUnseenPageIndex(WORD_WITH_UNSEEN)).toBe(2);
    expect(firstUnseenPageIndex(null)).toBeNull();
  });

  it("las páginas del documento cuentan sin las del texto que no se ve y nombran su forma", () => {
    expect(describePage(0, WORD_WITH_UNSEEN, 3, "docx")).toEqual({
      text: "Página 1 de 2 · carta",
      unseen: false,
      scannerText: false,
    });
    expect(describePage(1, WORD_WITH_UNSEEN, 3, "docx").text).toBe(
      "Página 2 de 2 · sección apaisada del mismo Word",
    );
  });

  it("la página del texto que no se ve dice «Texto que no se ve · 1 de 1»", () => {
    expect(describePage(2, WORD_WITH_UNSEEN, 3, "docx")).toEqual({
      text: "Texto que no se ve · 1 de 1",
      unseen: true,
      scannerText: false,
    });
  });

  it("la página leída con el texto del escáner lleva su marca", () => {
    const scan: DocumentOverview = {
      pageCount: 2,
      pages: [
        { width: 595, height: 842 },
        { width: 595, height: 842, hiddenLayerInWords: true },
      ],
    };
    expect(describePage(1, scan, 2, "pdf")).toEqual({
      text: "Página 2 de 2",
      unseen: false,
      scannerText: true,
    });
    expect(scannerTextPages(scan)).toEqual([1]);
    expect(scannerTextPages(null)).toEqual([]);
  });

  it("sin resumen, la etiqueta es la de la 1.1", () => {
    expect(describePage(2, null, 4, null).text).toBe("Página 3 de 4");
  });
});

describe("el renglón de la barra (describeDocumentDetail)", () => {
  it("dice el formato y las páginas, y aparte las del texto que no se ve", () => {
    expect(describeDocumentDetail({ formatName: "Word", documentPages: 9, unseenPages: 1 })).toBe(
      "Word · 9 páginas y 1 de texto que no se ve",
    );
    expect(describeDocumentDetail({ formatName: "Excel", documentPages: 1, unseenPages: 0 })).toBe(
      "Excel · 1 página",
    );
  });

  it("sin páginas todavía, solo el formato", () => {
    expect(describeDocumentDetail({ formatName: "PDF", documentPages: 0, unseenPages: 0 })).toBe(
      "PDF",
    );
  });
});

describe("la ranura de avisos del encabezado (headerNoticeList)", () => {
  const legacy: HeaderNotice = {
    id: "incomplete",
    message: "El análisis quedó incompleto.",
    action: { kind: "reload" },
  };

  it("sin avisos, la lista queda vacía", () => {
    expect(buildHeaderNotices({ legacy: null, scannerTextPages: [], figureText: false })).toEqual(
      [],
    );
  });

  it("las páginas del escáner llevan «Ir a la página» a la primera", () => {
    const [notice] = buildHeaderNotices({
      legacy: null,
      scannerTextPages: [1, 4, 6],
      figureText: false,
    });
    expect(notice).toEqual({
      id: "scanner-text",
      message: "3 páginas se leyeron con el texto del escáner, no desde la imagen. Revisalas.",
      action: { kind: "page", pageIndex: 1 },
    });
    expect(scannerTextMessage(1)).toBe(
      "1 página se leyó con el texto del escáner, no desde la imagen. Revisala.",
    );
  });

  it("la marca de agua lleva «Qué hacer» con su explicación, sin ir a una página", () => {
    const [notice] = buildHeaderNotices({ legacy: null, scannerTextPages: [], figureText: true });
    expect(notice).toEqual({
      id: "figure-text",
      message: FIGURE_TEXT_MESSAGE,
      action: { kind: "explain", label: "Qué hacer", text: FIGURE_TEXT_HELP },
    });
  });

  it("con un aviso de la 1.1 y uno nuevo, la barra dice «Análisis incompleto» y el globo trae los dos", () => {
    const notices = buildHeaderNotices({ legacy, scannerTextPages: [0], figureText: false });
    expect(notices.map((notice) => notice.id)).toEqual(["incomplete", "scanner-text"]);
    expect(noticesSummary(notices)).toBe("Análisis incompleto");
  });

  it("los avisos que no son graves se resumen con cuántos hay", () => {
    const one = buildHeaderNotices({ legacy: null, scannerTextPages: [0], figureText: false });
    expect(noticesSummary(one)).toBe("1 aviso");
    const two = buildHeaderNotices({ legacy: null, scannerTextPages: [0], figureText: true });
    expect(noticesSummary(two)).toBe("2 avisos");
  });
});

describe("el scroll virtual con páginas de distinto alto (pageSlots)", () => {
  it("cada fila usa su alto, y la franja se suma encima", () => {
    const slots = computePageSlots({
      pageCount: 3,
      baseHeight: 100,
      stripPages: new Set([1]),
      rowHeights: [100, 60, 250],
    });
    expect(slots.heights).toEqual([100, 60 + UNREADABLE_STRIP_PX, 250]);
    expect(slots.offsets).toEqual([0, 100, 160 + UNREADABLE_STRIP_PX]);
    expect(slots.totalHeight).toBe(410 + UNREADABLE_STRIP_PX);
  });
});

describe("la etiqueta «Solo en texto que no se ve» (unseenOnly)", () => {
  const unseen = unseenPageSet(WORD_WITH_UNSEEN);

  it("la llevan las entidades con todas sus apariciones en esas páginas", () => {
    expect([...unseen]).toEqual([2]);
    expect(isUnseenOnly({ members: [member(2), member(2)] }, unseen)).toBe(true);
    expect(isUnseenOnly({ members: [member(0), member(2)] }, unseen)).toBe(false);
  });

  it("sin páginas así, o sin apariciones, nadie la lleva", () => {
    expect(isUnseenOnly({ members: [member(0)] }, unseenPageSet(null))).toBe(false);
    expect(isUnseenOnly({ members: [] }, unseen)).toBe(false);
  });
});

function member(pageIndex: number): Pick<OccurrenceRef, "pageIndex"> {
  return { pageIndex };
}
