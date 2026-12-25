/** Los renglones que el PDF ya trae, para corregirlos, moverlos o borrarlos (ADR-285). */

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";

import { changeLine, readTextPage, selectLine, undoPdfText } from "../../core-adapter/pdfText.js";
import type { Box, LineEdit, TextLine } from "../../pdf-text/types.js";
import { usePdfTextStore } from "../../store/pdfText.store.js";
import { showToast } from "../common/toast.js";
import { shortcutHint } from "../toolbar/shortcutHint.js";

import { FONT_CSS } from "./drawStyle.js";
import { LINE_HEIGHT, type PageSize } from "./fillTools.js";

const FAMILY = { sans: "helvetica", serif: "times", mono: "courier" } as const;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
/** Con menos que esto fue un clic, no un arrastre. */
const DRAG_PX = 3;
const NO_EDIT: LineEdit = {};

export function eraseLine(id: string): void {
  changeLine(id, { text: "" });
  selectLine(null);
  showToast({
    title: "Renglón borrado",
    actions: [{ label: "Deshacer", shortcut: shortcutHint("undo"), run: undoPdfText }],
  });
}

export function TextLines({
  pageIndex,
  page,
  visible,
  editable,
}: {
  readonly pageIndex: number;
  readonly page: PageSize;
  /** La página ya se ve: recién ahí se leen sus renglones. */
  readonly visible: boolean;
  readonly editable: boolean;
}) {
  const text = usePdfTextStore((state) => state.pages.get(pageIndex));
  useEffect(() => {
    if (visible) void readTextPage(pageIndex);
  }, [visible, pageIndex]);
  if (text === undefined || text.damaged) return null;
  return text.lines.map((line) => (
    <Line key={line.id} line={line} pageIndex={pageIndex} page={page} editable={editable} />
  ));
}

function placeOf(box: Box, page: PageSize): CSSProperties {
  return {
    left: `${(box.x / page.width) * 100}%`,
    top: `${(box.y / page.height) * 100}%`,
    width: `${(box.width / page.width) * 100}%`,
    height: `${(box.height / page.height) * 100}%`,
  };
}

function Line({
  line,
  pageIndex,
  page,
  editable,
}: {
  readonly line: TextLine;
  readonly pageIndex: number;
  readonly page: PageSize;
  readonly editable: boolean;
}) {
  const { id } = line;
  const edit = usePdfTextStore((state) => state.edits[id] ?? NO_EDIT);
  const moved = usePdfTextStore((state) => state.drawn.get(pageIndex)?.boxes[id]);
  const selected = usePdfTextStore((state) => state.selected === id) && editable;
  const writing = usePdfTextStore((state) => state.writing) && selected;
  const [shift, setShift] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const drag = useRef<{ readonly x: number; readonly y: number; moved: boolean } | null>(null);
  const text = edit.text ?? line.text;
  if (text === "") return null;
  const box = moved ?? line;
  if (writing) return <Writing line={line} text={text} edit={edit} box={box} page={page} />;

  const move = (dx: number, dy: number) =>
    changeLine(id, { dx: (edit.dx ?? 0) + dx, dy: (edit.dy ?? 0) + dy });
  function follow(event: PointerEvent<HTMLElement>): void {
    const start = drag.current;
    if (start === null) return;
    const [x, y] = [event.clientX - start.x, event.clientY - start.y];
    if (!start.moved) {
      if (Math.hypot(x, y) < DRAG_PX) return;
      start.moved = true;
      selectLine(id);
    }
    setShift({ x, y });
  }
  function drop(event: PointerEvent<HTMLElement>): void {
    const sheet = event.currentTarget.closest("[role=group]");
    const start = drag.current;
    if (start?.moved !== true || sheet === null) return;
    const scale = page.width / sheet.getBoundingClientRect().width;
    move((event.clientX - start.x) * scale, (event.clientY - start.y) * scale);
    setShift(null);
  }
  return (
    <button
      type="button"
      data-text-line
      disabled={!editable}
      aria-label={`${text}. Enter para corregirlo, con las flechas se mueve y con Suprimir se borra`}
      onClick={(event) => {
        event.stopPropagation();
        const dragged = drag.current?.moved === true;
        drag.current = null;
        if (!dragged) selectLine(id, true);
      }}
      onKeyDown={(event) => {
        const step = ARROWS[event.key];
        if (step !== undefined) {
          selectLine(id);
          move(step[0], step[1]);
        } else if (event.key === "Delete" || event.key === "Backspace") eraseLine(id);
        else return;
        event.preventDefault();
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        drag.current = { x: event.clientX, y: event.clientY, moved: false };
        // Desde ya: un renglón es finito, y el mouse sale enseguida.
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={follow}
      onPointerUp={drop}
      onPointerCancel={() => {
        drag.current = null;
        setShift(null);
      }}
      className={`absolute cursor-text touch-none rounded-[2px] outline-offset-2 focus:outline-none enabled:hover:bg-[#2563eb]/10 enabled:hover:outline enabled:hover:outline-1 enabled:hover:outline-[#93b4f5] focus-visible:outline focus-visible:outline-[1.5px] focus-visible:outline-[#2563eb] ${
        selected ? "outline outline-[1.5px] outline-[#2563eb]" : ""
      }`}
      style={{
        ...placeOf(box, page),
        ...(shift === null ? {} : { transform: `translate(${shift.x}px, ${shift.y}px)` }),
      }}
    />
  );
}

function Writing({
  line,
  text,
  edit,
  box,
  page,
}: {
  readonly line: TextLine;
  readonly text: string;
  readonly edit: LineEdit;
  readonly box: Box;
  readonly page: PageSize;
}) {
  const [typed, setTyped] = useState(text);
  const ref = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  const { left, top, width } = placeOf(box, page);
  const size = edit.fontSize ?? line.fontSize;
  return (
    <input
      ref={ref}
      type="text"
      aria-label="Texto del renglón"
      value={typed}
      spellCheck
      onChange={(event) => setTyped(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.stopPropagation();
        cancelled.current = event.key === "Escape";
        event.currentTarget.blur();
      }}
      onBlur={() => {
        usePdfTextStore.setState({ writing: false });
        if (cancelled.current) return;
        if (typed.trim() === "") eraseLine(line.id);
        else changeLine(line.id, { text: typed });
      }}
      // Sobre blanco y en negro: así se lee aunque el renglón sea claro sobre un fondo oscuro.
      className="absolute z-10 rounded-[2px] border-0 bg-white p-0 text-[#111827] shadow-md outline outline-2 outline-offset-2 outline-[#2563eb] [field-sizing:content]"
      style={{
        left,
        top,
        minWidth: width,
        fontFamily: FONT_CSS[FAMILY[line.family]],
        fontWeight: line.bold ? 700 : 400,
        fontStyle: line.italic ? "italic" : "normal",
        fontSize: `${(size / page.width) * 100}cqw`,
        lineHeight: LINE_HEIGHT,
      }}
    />
  );
}
