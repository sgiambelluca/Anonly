/**
 * El adaptador UNO del hilo (`office-host/uno-adapter.ts`, ADR-248) contra un
 * doble de `zetajs` con un documento en memoria.
 */

import { describe, expect, it } from "vitest";

import { PDF_FILTER_DATA } from "../office-conversion.js";
import { createUnoLibreOffice, describeUnoError } from "../office-host/uno-adapter.js";

import { FakeUnoException, createFakeUno } from "./fixtures/office-uno-fake.js";

function open(options: Parameters<typeof createFakeUno>[0] = {}) {
  const uno = createFakeUno(options);
  const doc = createUnoLibreOffice(uno.thread).loadHidden("/tmp/input.docx");
  if (doc === null) throw new Error("el doble no abrió el documento");
  return { uno, doc };
}

describe("uno-adapter", () => {
  it("opens the file hidden from the in-memory file system", () => {
    const { uno } = open();
    expect(uno.log[0]).toBe("load:file:///tmp/input.docx:_blank:0:Hidden");
  });

  it("returns null when LibreOffice does not open the file", () => {
    const uno = createFakeUno({ opens: false });
    expect(createUnoLibreOffice(uno.thread).loadHidden("/tmp/input.docx")).toBeNull();
  });

  it("turns a UNO exception into an Error with its type and message", () => {
    const uno = createFakeUno({ loadThrows: true });
    expect(() => createUnoLibreOffice(uno.thread).loadHidden("/tmp/input.docx")).toThrow(
      "com.sun.star.io.IOException: falló el filtro",
    );
    // Lo que no es una excepción UNO se deja como está.
    const own = new RangeError("fuera de rango");
    expect(describeUnoError(uno.thread.zetajs, own)).toBe(own);
    expect(describeUnoError(uno.thread.zetajs, "texto").message).toBe("texto");
    expect(describeUnoError(uno.thread.zetajs, new FakeUnoException()).message).toContain("falló");
  });

  it("disables change tracking and clears the protection key", () => {
    const { uno, doc } = open();
    doc.disableChangeTracking();
    expect(uno.properties.get("RecordChanges")).toBe(false);
    expect(uno.properties.get("RedlineProtectionKey")).toMatchObject({
      type: "sequence<byte>",
      value: [],
    });
  });

  it("accepts tracked changes through the dispatcher and reads them without enumerating", () => {
    const { uno, doc } = open({ redlines: 3, acceptAfterPolls: 1 });
    expect(doc.hasTrackedChanges()).toBe(true);
    doc.acceptAllTrackedChanges();
    expect(uno.log).toContain("dispatch:parsed:.uno:AcceptAllTrackedChanges");
    expect(doc.hasTrackedChanges()).toBe(true);
    expect(doc.hasTrackedChanges()).toBe(false);
  });

  it("fails closed when there is no frame or no dispatcher for accepting changes", () => {
    expect(() => open({ redlines: 1, noFrame: true }).doc.acceptAllTrackedChanges()).toThrow(
      "marco",
    );
    expect(() => open({ redlines: 1, noDispatch: true }).doc.acceptAllTrackedChanges()).toThrow(
      "AcceptAllTrackedChanges",
    );
  });

  it("counts and disposes only the Word comments, not the other fields", () => {
    const { uno, doc } = open({ writerComments: 2, otherFields: 3 });
    expect(doc.writerCommentCount()).toBe(2);
    doc.disposeWriterComment(0);
    expect(doc.writerCommentCount()).toBe(1);
    doc.disposeWriterComment(0);
    expect(doc.writerCommentCount()).toBe(0);
    doc.disposeWriterComment(0);
    expect(uno.log.filter((entry) => entry.startsWith("dispose:"))).toEqual([
      "dispose:0",
      "dispose:1",
    ]);
  });

  it("removes the notes of an ordinary sheet and hides those of a protected one", () => {
    const { uno, doc } = open({
      sheets: [{ comments: 2 }, { protected: true, comments: 1 }],
    });
    const [plain, locked] = doc.sheets();
    if (plain === undefined || locked === undefined) throw new Error("faltan hojas");

    expect(plain.isProtected()).toBe(false);
    expect(plain.commentCount()).toBe(2);
    plain.removeComment(0);
    expect(plain.commentCount()).toBe(1);

    expect(locked.isProtected()).toBe(true);
    locked.removeComment(0);
    expect(locked.commentCount()).toBe(1);
    locked.blankAndHideComment(0);
    expect(uno.log).toContain("setString:0:");
    expect(uno.log).toContain("visible:0:false");

    locked.setPrintAnnotations(false);
    expect([...uno.pageStyles.values()]).toEqual([false, false]);
  });

  it("counts and removes the comments of every slide", () => {
    const { uno, doc } = open({ slides: [2, 0] });
    const [first, second] = doc.slides();
    if (first === undefined || second === undefined) throw new Error("faltan diapositivas");

    expect(first.commentCount()).toBe(2);
    expect(second.commentCount()).toBe(0);
    first.removeComment(0);
    expect(first.commentCount()).toBe(1);
    // Un índice que ya no existe no rompe: no hay nada que borrar.
    second.removeComment(5);
    expect(uno.log.filter((entry) => entry.startsWith("removeAnnotation"))).toEqual([
      "removeAnnotation:0",
    ]);
  });

  it("exports with the filter and the FilterData as a sequence of PropertyValue", () => {
    const { uno, doc } = open();
    doc.exportPdf("/tmp/output.pdf", "writer_pdf_Export", PDF_FILTER_DATA);

    const [store] = uno.stores;
    expect(store?.url).toBe("file:///tmp/output.pdf");
    const names = (store?.args ?? []).map((arg) => (arg as { Name: string }).Name);
    expect(names).toEqual(["Overwrite", "FilterName", "FilterData"]);
    const filterData = (
      store?.args[2] as { Value: { type: string; value: Array<{ Name: string; Value: boolean }> } }
    ).Value;
    expect(filterData.type).toBe("sequence<struct>");
    expect(filterData.value.map((entry) => [entry.Name, entry.Value])).toEqual(
      Object.entries(PDF_FILTER_DATA),
    );
  });

  it("reports a failing export and closes without handing over ownership", () => {
    const { uno, doc } = open({ storeThrows: true });
    expect(() => doc.exportPdf("/tmp/output.pdf", "calc_pdf_Export", {})).toThrow(
      "falló el filtro",
    );
    doc.close();
    expect(uno.log.at(-1)).toBe("close:false");
  });
});
