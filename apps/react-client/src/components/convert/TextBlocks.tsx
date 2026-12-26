/** Los textos que el PDF ya trae: un clic los corrige, y se mueven y se sacan como lo agregado (ADR-285). */

import { XIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";

import { undoFill } from "../../core-adapter/fillHistory.js";
import { changeText, readTextPage, selectText } from "../../core-adapter/pdfText.js";
import type { Box, TextBlock, TextEdit } from "../../pdf-text/types.js";
import { usePdfTextStore } from "../../store/pdfText.store.js";
import { showToast } from "../common/toast.js";
import { shortcutHint } from "../toolbar/shortcutHint.js";

import { FONT_CSS } from "./drawStyle.js";
import type { PageSize } from "./fillTools.js";

const FAMILY = { sans: "helvetica", serif: "times", mono: "courier" } as const;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
/** Con menos que esto fue un clic, no un arrastre. */
const DRAG_PX = 3;
const NO_EDIT: TextEdit = {};

function erase(id: string): void {
  changeText(id, { text: "" });
  selectText(null);
  showToast({
    title: "Texto: fuera de la página",
    actions: [{ label: "Deshacer", shortcut: shortcutHint("undo"), run: undoFill }],
  });
}

export function TextBlocks({
  pageIndex,
  page,
  visible,
  editable,
}: {
  readonly pageIndex: number;
  readonly page: PageSize;
  /** La página ya se ve: recién ahí se leen sus textos. */
  readonly visible: boolean;
  readonly editable: boolean;
}) {
  const text = usePdfTextStore((state) => state.pages.get(pageIndex));
  useEffect(() => {
    if (visible) void readTextPage(pageIndex);
  }, [visible, pageIndex]);
  if (text === undefined || text.damaged) return null;
  return text.blocks.map((block) => (
    <Block key={block.id} block={block} pageIndex={pageIndex} page={page} editable={editable} />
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

function Block({
  block,
  pageIndex,
  page,
  editable,
}: {
  readonly block: TextBlock;
  readonly pageIndex: number;
  readonly page: PageSize;
  readonly editable: boolean;
}) {
  const { id } = block;
  const edit = usePdfTextStore((state) => state.edits[id] ?? NO_EDIT);
  const drawn = usePdfTextStore((state) => state.drawn.get(pageIndex)?.boxes[id]);
  const selected = usePdfTextStore((state) => state.selected === id) && editable;
  const writing = usePdfTextStore((state) => state.writing) && selected;
  const [shift, setShift] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const drag = useRef<{ readonly x: number; readonly y: number; moved: boolean } | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const byKeyboard = useRef(false);
  // Al terminar con el teclado, el foco vuelve al texto.
  useEffect(() => {
    if (writing || !byKeyboard.current) return;
    byKeyboard.current = false;
    place.current?.focus({ preventScroll: true });
  }, [writing]);
  const text = edit.text ?? block.text;
  if (text === "") return null;
  const box = drawn ?? block;
  if (writing)
    return (
      <Writing
        block={block}
        text={text}
        edit={edit}
        box={box}
        page={page}
        onKeyDone={() => {
          byKeyboard.current = true;
        }}
      />
    );

  const move = (dx: number, dy: number) =>
    changeText(id, { dx: (edit.dx ?? 0) + dx, dy: (edit.dy ?? 0) + dy });
  function follow(event: PointerEvent<HTMLElement>): void {
    const start = drag.current;
    if (start === null) return;
    const [x, y] = [event.clientX - start.x, event.clientY - start.y];
    if (!start.moved) {
      if (Math.hypot(x, y) < DRAG_PX) return;
      start.moved = true;
      selectText(id);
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
    <div
      className={`absolute ${selected ? "z-[5]" : ""}`}
      style={{
        ...placeOf(box, page),
        ...(shift === null ? {} : { transform: `translate(${shift.x}px, ${shift.y}px)` }),
      }}
    >
      <div
        ref={place}
        role="button"
        data-pdf-text
        tabIndex={editable ? 0 : -1}
        aria-label={`${text}. Con Enter se corrige, con las flechas se mueve y con Suprimir se saca`}
        onClick={(event) => {
          event.stopPropagation();
          const dragged = drag.current?.moved === true;
          drag.current = null;
          if (editable && !dragged) selectText(id, true);
        }}
        onFocus={() => {
          if (editable) selectText(id);
        }}
        onKeyDown={(event) => {
          if (!editable) return;
          const step = ARROWS[event.key];
          if (step !== undefined) move(step[0] * 2, step[1] * 2);
          else if (event.key === "Delete" || event.key === "Backspace") erase(id);
          else if (event.key === "Enter") selectText(id, true);
          else return;
          event.preventDefault();
        }}
        onPointerDown={(event) => {
          if (!editable || event.button !== 0) return;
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
        className={`absolute inset-0 touch-none focus:outline-none ${editable ? "cursor-text" : ""} ${
          selected
            ? "rounded-[2px] outline outline-[1.5px] outline-offset-[3px] outline-[#2563eb]"
            : editable
              ? "rounded-[2px] outline-offset-2 hover:bg-[#2563eb]/5 hover:outline hover:outline-1 hover:outline-[#93b4f5]"
              : ""
        }`}
      />
      {selected ? (
        <button
          type="button"
          aria-label="Sacar de la página"
          title="Sacar de la página"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            erase(id);
          }}
          className="absolute -right-4 -top-4 flex h-6 w-6 items-center justify-center rounded-full bg-[#111827] text-white"
        >
          <XIcon className="h-3 w-3" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

/** El texto entero del párrafo. Al salir se reacomoda en la página. */
function Writing({
  block,
  text,
  edit,
  box,
  page,
  onKeyDone,
}: {
  readonly block: TextBlock;
  readonly text: string;
  readonly edit: TextEdit;
  readonly box: Box;
  readonly page: PageSize;
  readonly onKeyDone: () => void;
}) {
  const [typed, setTyped] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);
  const cancelled = useRef(false);
  useLayoutEffect(() => ref.current?.focus({ preventScroll: true }), []);
  const { left, top } = placeOf(box, page);
  const size = edit.fontSize ?? block.fontSize;
  const wide = Math.min(Math.max(box.width, block.room), page.width - box.x);
  return (
    <textarea
      ref={ref}
      aria-label="Texto del PDF"
      rows={1}
      value={typed}
      spellCheck
      onChange={(event) => setTyped(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        const done = event.key === "Enter" && (event.ctrlKey || event.metaKey);
        if (event.key !== "Escape" && !done) return;
        event.stopPropagation();
        event.preventDefault();
        cancelled.current = !done;
        onKeyDone();
        event.currentTarget.blur();
      }}
      onBlur={() => {
        usePdfTextStore.setState({ writing: false });
        if (cancelled.current) return;
        if (typed.trim() === "") erase(block.id);
        else changeText(block.id, { text: typed });
      }}
      // Sobre blanco y en negro: así se lee aunque el texto sea claro sobre un fondo oscuro.
      className="absolute z-10 resize-none overflow-hidden rounded-[2px] border-0 bg-white p-0 text-[#111827] shadow-md outline outline-2 outline-offset-[3px] outline-[#2563eb] [field-sizing:content]"
      style={{
        left,
        top,
        width: `${((wide + size * 0.6) / page.width) * 100}%`,
        minHeight: `${(box.height / page.height) * 100}%`,
        fontFamily: FONT_CSS[FAMILY[block.family]],
        fontWeight: block.bold ? 700 : 400,
        fontStyle: block.italic ? "italic" : "normal",
        fontSize: `${(size / page.width) * 100}cqw`,
        lineHeight: block.leading / block.fontSize,
      }}
    />
  );
}
