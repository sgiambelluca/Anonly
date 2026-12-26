import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../core-adapter/index.js", () => ({ getCoreWhenReady: vi.fn() }));

const {
  clickPage,
  drawOnPage,
  finishDrawing,
  pickTool,
  removeStamp,
  selectStamp,
  setStampStyle,
  writeStamp,
} = await import("../core-adapter/formFill.js");
const { undoFill } = await import("../core-adapter/fillHistory.js");
const { EMPTY_FILL_STATE, useFillStore } = await import("../store/fill.store.js");

const state = () => useFillStore.getState();

beforeEach(() => {
  useFillStore.setState({
    ...EMPTY_FILL_STATE,
    fileId: "a",
    form: { pages: [{ width: 600, height: 800 }], fields: [] },
  });
});

describe("deshacer y soltar al editar un PDF (ADR-272 §1)", () => {
  it("deshacer un cambio de estilo conserva lo escrito después", () => {
    pickTool("text");
    clickPage(0, 100, 100);
    const { id } = state().stamps[0]!;
    setStampStyle({ bold: true });
    writeStamp(id, "Revisado");
    selectStamp(null);
    undoFill();
    expect(state().stamps).toMatchObject([{ id, text: "Revisado", bold: false }]);
    removeStamp(id);
    undoFill();
    expect(state().stamps).toMatchObject([{ id, text: "Revisado" }]);
  });

  it("soltar la herramienta a mitad de un trazo lo descarta", () => {
    pickTool("line");
    drawOnPage(0, [
      { x: 10, y: 10 },
      { x: 200, y: 200 },
    ]);
    expect(state().draft).not.toBeNull();
    pickTool("line");
    finishDrawing(true);
    expect(state()).toMatchObject({ draft: null, stamps: [] });
  });
});
