/**
 * `PieceStrip` — la tira de piezas de una variante (`Components.md` §13b.5,
 * ADR-228 §3).
 *
 * Cada pieza es una ficha de tres renglones; una parte opcional es una caja
 * punteada con sus piezas adentro y el rótulo «( ) Parte opcional» apoyado
 * sobre el borde (`Components.md` §13d.6). «+ Pieza» va pegado a la última
 * pieza y baja con ella si la fila se llena. Un clic elige la pieza; con la
 * tira en una sola línea, una flechita la une con su ajuste, que va debajo en
 * la misma caja. **Arrastre** con las
 * APIs del navegador (sin dependencia nueva): reordena, mete y saca de una parte
 * opcional, con una marca que muestra dónde va a quedar. La alternativa por
 * teclado son los botones «Mover» del `PieceInspector`.
 *
 * La lógica de a dónde cae cada cosa está en `formatBuilderModel.ts`
 * (`moveToSlot`); acá solo se traducen eventos del DOM a lugares.
 */

import type { FormatPiece } from "@anonly/anonymization-core";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CornerDownRightIcon,
  CornerRightDownIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { useEscapeClosesMenu } from "../common/useEscapeClosesMenu.js";
import { observeMenuLayout, type MenuLayout } from "../entities/menuPlacement.js";

import {
  lineStarts,
  moveStep,
  moveToSlot,
  OPTIONAL_INNER_MENU,
  pieceAt,
  pieceCard,
  pieceChip,
  PIECE_MENU,
  samePath,
  sameSlot,
  slotAfter,
  slotBefore,
  type PieceClassId,
  type PieceMenuEntry,
  type PiecePath,
  type Pieces,
  type Slot,
} from "./formatBuilderModel.js";
import { PieceContextMenu } from "./PieceContextMenu.js";

export interface PieceStripProps {
  readonly variant: Pieces;
  readonly selected: PiecePath | null;
  /** Con el tope de piezas, «+ Pieza» está apagado. */
  readonly addDisabled: boolean;
  readonly onSelect: (path: PiecePath) => void;
  /** El arrastre dejó la variante así, con la pieza movida en `selected`. */
  readonly onMoved: (variant: Pieces, selected: PiecePath) => void;
  readonly onAdd: (id: PieceClassId) => void;
  /** El «+» de adentro de una parte opcional: suma la pieza al final de esa parte. */
  readonly onAddInside: (parent: number, id: PieceClassId) => void;
  /** «Borrar pieza» del clic derecho, o `Supr` sobre la ficha. */
  readonly onDelete: (path: PiecePath) => void;
}

/** El menú del clic derecho abierto: sobre qué pieza y dónde. */
interface PieceMenuState {
  readonly path: PiecePath;
  readonly x: number;
  readonly y: number;
}

/**
 * Dónde abrir el menú. Con el mouse, en el puntero; con la tecla de menú o
 * `Mayús`+`F10` el evento puede traer un punto que no está sobre la ficha, y
 * entonces va debajo de su borde izquierdo.
 */
function menuPoint(event: ReactMouseEvent<HTMLElement>): { x: number; y: number } {
  const rect = event.currentTarget.getBoundingClientRect();
  const inside =
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom;
  return inside ? { x: event.clientX, y: event.clientY } : { x: rect.left + 8, y: rect.bottom + 4 };
}

const DRAG_MIME = "text/plain";
const DRAG_PAYLOAD = "anonly-piece";

function activate(event: KeyboardEvent<HTMLElement>, action: () => void): void {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    action();
  }
}

/** ¿El puntero está en la mitad derecha del elemento? Decide si la pieza cae antes o después. */
function inRightHalf(event: DragEvent<HTMLElement>): boolean {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientX > rect.left + rect.width / 2;
}

interface DropSlotProps {
  readonly active: boolean;
  readonly onOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
}

/**
 * Dónde cae lo que se arrastra. Una parte opcional vacía ya no lleva un lugar
 * ancho: su «+» ocupa ese espacio y la zona entera recibe lo que se suelta.
 */
function DropSlot({ active, onOver, onDrop }: DropSlotProps) {
  return (
    <div
      onDragOver={onOver}
      onDrop={onDrop}
      className="flex w-2 shrink-0 items-center justify-center self-stretch"
    >
      <span
        className={`h-full min-h-11 w-0.5 rounded-full ${active ? "bg-accent" : "bg-transparent"}`}
      />
    </div>
  );
}

interface PieceChipProps {
  readonly piece: Exclude<FormatPiece, { readonly kind: "optional" }>;
  readonly selected: boolean;
  /** Dentro de una parte opcional: más baja, para que el grupo mida como una tarjeta suelta. */
  readonly compact?: boolean;
  readonly onSelect: () => void;
  readonly onMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onDelete: () => void;
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
  /** La ruta como texto (`0`, `2.1`): la flechita del ajuste busca la ficha elegida por acá. */
  readonly pathKey: string;
}

/** `Enter`/espacio eligen; `Supr` borra (ADR-228 §3, precisión del 2026-11-21). */
function chipKeys(event: KeyboardEvent<HTMLElement>, onSelect: () => void, onDelete: () => void) {
  if (event.key === "Delete") {
    event.preventDefault();
    onDelete();
    return;
  }
  activate(event, onSelect);
}

function PieceChip({
  piece,
  selected,
  compact = false,
  onSelect,
  onMenu,
  onDelete,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  pathKey,
}: PieceChipProps) {
  const chip = pieceChip(piece);
  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      data-piece-path={pathKey}
      aria-pressed={selected}
      aria-label={`${chip.title}, ${chip.summary}`}
      title="Clic para ajustarla; arrastrala para moverla"
      onClick={onSelect}
      onContextMenu={onMenu}
      onKeyDown={(event) => chipKeys(event, onSelect, onDelete)}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
      // Una ficha de un renglón con su glifo, como en el lienzo (ADR-250 §7): 50 px,
      // 44 dentro de una parte opcional. Se levanta un poco con el hover.
      className={`relative flex ${compact ? "h-11" : "h-[50px]"} max-w-[13rem] shrink-0 cursor-grab items-center gap-2 rounded-lg border bg-bg-primary pl-2 pr-2.5 text-left transition-[transform,box-shadow,border-color] duration-[120ms] hover:-translate-y-px hover:shadow-[0_3px_8px_rgba(17,24,39,0.08)] active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        selected ? "border-accent ring-1 ring-accent" : "border-border hover:border-border-strong"
      }`}
    >
      <span
        aria-hidden
        className={`flex ${compact ? "h-6 w-6" : "h-[26px] w-[26px]"} shrink-0 items-center justify-center rounded-md bg-bg-tertiary font-mono text-[11px] font-semibold text-text-primary`}
      >
        {chip.glyph}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[13px] font-medium leading-tight text-text-primary">
          {chip.title}
        </span>
        <span className="truncate font-mono text-xs leading-tight text-text-secondary">
          {chip.summary}
        </span>
      </span>
    </div>
  );
}

interface AddPieceMenuProps {
  readonly disabled: boolean;
  readonly onAdd: (id: PieceClassId) => void;
  /**
   * El «+» de adentro de una parte opcional: un cubo chico del alto de las
   * tarjetas de adentro, y las cinco clases que admite: todas menos otra parte
   * opcional (ADR-228 §4).
   */
  readonly inside?: boolean;
  /** Arranca abierto: la parte opcional recién creada ofrece su primera pieza en el mismo paso. */
  readonly openOnMount?: boolean;
}

/**
 * El borde derecho de lo que recorta al menú horizontalmente: el primer ancestro
 * con scroll (el cuerpo del generador) o la ventana.
 */
function horizontalBoundaryRight(element: HTMLElement): number {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      return Math.min(node.getBoundingClientRect().right, window.innerWidth);
    }
  }
  return window.innerWidth;
}

/** Si el menú, abierto hacia la derecha desde el botón, se saldría del borde. Pura. */
export function menuOpensLeft(
  trigger: { readonly left: number },
  boundaryRight: number,
  menuWidth: number,
): boolean {
  return trigger.left + menuWidth > boundaryRight - 4;
}

/**
 * El menú «+ Pieza»: las seis clases, cada una con su descripción. Mismo
 * disclosure hecho a mano que `ActionsMenu`, flotante y sin empujar nada.
 */
function AddPieceMenu({ disabled, onAdd, inside = false, openOnMount = false }: AddPieceMenuProps) {
  const entries: ReadonlyArray<PieceMenuEntry> = inside ? OPTIONAL_INNER_MENU : PIECE_MENU;
  const [open, setOpen] = useState(openOnMount && !disabled);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<MenuLayout>({ placement: "bottom", top: 0, maxHeight: 0 });
  // A la izquierda del botón si a su derecha no entra: «+ Pieza» se corre a la
  // derecha a medida que se suman piezas, y el área del generador recorta.
  const [alignRight, setAlignRight] = useState(false);

  useLayoutEffect(() => {
    if (!open) return;
    const container = containerRef.current;
    const menu = menuRef.current;
    if (container === null || menu === null) return;
    setAlignRight(
      menuOpensLeft(
        container.getBoundingClientRect(),
        horizontalBoundaryRight(container),
        menu.getBoundingClientRect().width,
      ),
    );
    return observeMenuLayout(container, menu, (next) => {
      setLayout((previous) =>
        previous.placement === next.placement &&
        previous.top === next.top &&
        previous.maxHeight === next.maxHeight
          ? previous
          : next,
      );
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent): void {
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  // `Esc` cierra el menú y no el generador.
  const closeMenu = useCallback(() => setOpen(false), []);
  useEscapeClosesMenu(open, closeMenu);

  return (
    <div ref={containerRef} className={`relative shrink-0 self-center ${inside ? "ml-1" : ""}`}>
      {inside ? (
        <button
          type="button"
          disabled={disabled}
          aria-expanded={open}
          aria-haspopup="true"
          aria-label="Sumar una pieza a la parte opcional"
          title="Sumar una pieza a la parte opcional"
          onClick={() => setOpen(!open)}
          className="flex h-11 items-center justify-center rounded-lg border border-dashed border-accent bg-bg-primary px-2 text-accent hover:border-solid hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          <PlusIcon className="h-3.5 w-3.5" aria-hidden />
        </button>
      ) : (
        <button
          type="button"
          disabled={disabled}
          aria-expanded={open}
          aria-haspopup="true"
          onClick={() => setOpen(!open)}
          className="flex h-[50px] items-center gap-1.5 rounded-lg border border-dashed border-accent bg-bg-primary px-3.5 text-[13px] font-medium text-accent hover:border-solid hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          <PlusIcon className="h-3.5 w-3.5" aria-hidden />
          Pieza
        </button>
      )}
      {open ? (
        <div
          ref={menuRef}
          role="group"
          aria-label={inside ? "Clases de pieza para la parte opcional" : "Clases de pieza"}
          data-placement={layout.placement}
          style={{ top: `${layout.top}px`, maxHeight: `${layout.maxHeight}px` }}
          // 26rem: cada descripción entra en un renglón y las seis opciones caben
          // sin scroll (con 20rem casi todas pasaban a dos y aparecía la barra).
          // El scroll queda solo como resguardo de una ventana muy baja.
          className={`absolute ${alignRight ? "right-0" : "left-0"} z-50 w-[22rem] max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-[10px] border border-border bg-bg-primary p-1 shadow-[0_12px_32px_rgba(17,24,39,0.14)]`}
        >
          {entries.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => {
                setOpen(false);
                onAdd(entry.id);
              }}
              className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span
                aria-hidden
                className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md bg-bg-tertiary font-mono text-[11px] font-semibold text-text-primary"
              >
                {entry.glyph}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-[13px] font-medium text-text-primary">{entry.label}</span>
                <span className="text-xs text-text-secondary">{entry.description}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function PieceStrip({
  variant,
  selected,
  addDisabled,
  onSelect,
  onMoved,
  onAdd,
  onAddInside,
  onDelete,
}: PieceStripProps) {
  const [dragging, setDragging] = useState<PiecePath | null>(null);
  const [over, setOver] = useState<Slot | null>(null);
  const [menu, setMenu] = useState<PieceMenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Una variante que cambia por otro camino (otra pestaña, el ajuste) deja el menú sin pieza.
  useEffect(() => {
    setMenu(null);
  }, [variant]);
  // La parte opcional que se acaba de crear con «+ Pieza»: su «+» de adentro
  // monta abierto, para elegir la primera pieza en el mismo paso (una parte
  // opcional vacía no deja crear el formato). Se limpia apenas se usó.
  const [openInsideOf, setOpenInsideOf] = useState<number | null>(null);
  useEffect(() => {
    if (openInsideOf !== null) setOpenInsideOf(null);
  }, [openInsideOf]);
  const [starts, setStarts] = useState<ReadonlyArray<number>>([]);
  const rowRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);

  // Dónde empieza cada renglón, para las flechas de continuación (ADR-228 §3).
  const pieceCount = variant.length;
  const measureLines = useCallback((): void => {
    const tops = Array.from(
      { length: pieceCount },
      (_, index) => itemRefs.current[index]?.offsetTop ?? 0,
    );
    const next = lineStarts(tops);
    setStarts((previous) =>
      previous.length === next.length && previous.every((value, i) => value === next[i])
        ? previous
        : next,
    );
  }, [pieceCount]);

  useLayoutEffect(measureLines);

  useEffect(() => {
    const row = rowRef.current;
    if (row === null) return;
    const observer = new ResizeObserver(measureLines);
    observer.observe(row);
    return () => observer.disconnect();
  }, [measureLines]);

  function hover(event: DragEvent<HTMLElement>, slot: Slot): void {
    if (dragging === null || moveToSlot(variant, dragging, slot) === null) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    setOver((previous) => (sameSlot(previous, slot) ? previous : slot));
  }

  function drop(event: DragEvent<HTMLElement>, slot: Slot): void {
    event.preventDefault();
    event.stopPropagation();
    const from = dragging;
    setDragging(null);
    setOver(null);
    if (from === null) return;
    const result = moveToSlot(variant, from, slot);
    if (result !== null) onMoved(result.variant, result.path);
  }

  function startDrag(event: DragEvent<HTMLElement>, path: PiecePath): void {
    event.stopPropagation();
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(DRAG_MIME, DRAG_PAYLOAD);
    setDragging(path);
    onSelect(path);
  }

  function endDrag(): void {
    setDragging(null);
    setOver(null);
  }

  /** Sobre una ficha: la pieza cae antes o después según la mitad. */
  function chipSlot(event: DragEvent<HTMLElement>, path: PiecePath): Slot {
    return inRightHalf(event) ? slotAfter(path) : slotBefore(path);
  }

  /** Clic derecho (o tecla de menú): elige la pieza y abre su menú. */
  function openMenu(event: ReactMouseEvent<HTMLElement>, path: PiecePath): void {
    event.preventDefault();
    event.stopPropagation();
    onSelect(path);
    setMenu({ path, ...menuPoint(event) });
  }

  function moveFromMenu(path: PiecePath, direction: -1 | 1): void {
    const result = moveStep(variant, path, direction);
    if (result !== null) onMoved(result.variant, result.path);
  }

  function renderMenu(state: PieceMenuState) {
    const piece = pieceAt(variant, state.path);
    if (piece === undefined) return null;
    const optional = piece.kind === "optional";
    const name = optional ? "Parte opcional" : pieceCard(piece).title;
    return (
      <PieceContextMenu
        x={state.x}
        y={state.y}
        label={`Acciones de la pieza ${name}`}
        onClose={closeMenu}
        items={[
          {
            label: "Mover a la izquierda",
            icon: ChevronLeftIcon,
            disabled: moveStep(variant, state.path, -1) === null,
            onSelect: () => moveFromMenu(state.path, -1),
          },
          {
            label: "Mover a la derecha",
            icon: ChevronRightIcon,
            disabled: moveStep(variant, state.path, 1) === null,
            onSelect: () => moveFromMenu(state.path, 1),
          },
          {
            label: optional ? "Borrar parte opcional" : "Borrar pieza",
            icon: Trash2Icon,
            danger: true,
            onSelect: () => onDelete(state.path),
          },
        ]}
      />
    );
  }

  function renderChip(
    piece: Exclude<FormatPiece, { readonly kind: "optional" }>,
    path: PiecePath,
    compact = false,
  ) {
    return (
      <PieceChip
        piece={piece}
        compact={compact}
        selected={samePath(selected, path)}
        onSelect={() => onSelect(path)}
        onMenu={(event) => openMenu(event, path)}
        onDelete={() => onDelete(path)}
        onDragStart={(event) => startDrag(event, path)}
        onDragEnd={endDrag}
        onDragOver={(event) => hover(event, chipSlot(event, path))}
        onDrop={(event) => drop(event, chipSlot(event, path))}
        pathKey={path.join(".")}
      />
    );
  }

  /** «+ Pieza»: suma siempre al final; la parte opcional nueva queda en `variant.length`. */
  function renderAdd() {
    return (
      <AddPieceMenu
        disabled={addDisabled}
        onAdd={(id) => {
          if (id === "optional") setOpenInsideOf(variant.length);
          onAdd(id);
        }}
      />
    );
  }

  function renderSlot(slot: Slot) {
    return (
      <DropSlot
        active={over !== null && sameSlot(over, slot)}
        onOver={(event) => hover(event, slot)}
        onDrop={(event) => drop(event, slot)}
      />
    );
  }

  // La flechita que une la ficha elegida con su ajuste (`Components.md` §13d.6):
  // solo con la tira en una línea y sin arrastrar, como en el lienzo. Se mide en
  // el DOM porque el ancho de cada ficha depende de su texto.
  const oneLine = starts.length === 0;
  const selectedKey = selected === null ? null : selected.join(".");
  const [notchLeft, setNotchLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    const chip =
      row === null || selectedKey === null || !oneLine || dragging !== null
        ? null
        : row.querySelector<HTMLElement>(`[data-piece-path="${selectedKey}"]`);
    const next =
      row === null || chip === null
        ? null
        : Math.round(
            chip.getBoundingClientRect().left +
              chip.getBoundingClientRect().width / 2 -
              row.getBoundingClientRect().left,
          );
    setNotchLeft((previous) => (previous === next ? previous : next));
  });

  const lastIndex = variant.length - 1;

  return (
    <div
      ref={rowRef}
      role="group"
      aria-label="Piezas de la variante"
      // La mitad de arriba de la caja: el ajuste va debajo, en la misma caja (`FormatBuilderDialog`).
      className="relative flex min-h-[86px] flex-wrap content-center items-center gap-y-3.5 rounded-t-[9px] border-b border-border bg-bg-tertiary pb-3 pl-1.5 pr-3.5 pt-3.5"
    >
      {variant.map((piece, index) => {
        const path: PiecePath = [index];
        const startsLine = starts.includes(index);
        const endsLine = starts.includes(index + 1);
        const optionalSelected = samePath(selected, path);
        return (
          <div key={index} className="flex items-center">
            {renderSlot({ parent: null, index })}
            <div
              ref={(element) => {
                itemRefs.current[index] = element;
              }}
              className="relative"
            >
              {startsLine ? (
                <CornerDownRightIcon
                  data-continuation="start"
                  className="pointer-events-none absolute -left-3 top-1/2 h-3 w-3 -translate-y-1/2 text-text-secondary"
                  aria-hidden
                />
              ) : null}
              {piece.kind === "optional" ? (
                <div
                  // Clic derecho en cualquier lugar de la caja que no sea una ficha de adentro.
                  onContextMenu={(event) => openMenu(event, path)}
                  data-piece-path={path.join(".")}
                  className={`group/opt relative flex items-center rounded-[10px] border-[1.5px] border-dashed bg-opt-bg py-1.5 pl-0 pr-1.5 ${
                    optionalSelected
                      ? "border-accent"
                      : "border-opt-line hover:border-opt-line-hover"
                  }`}
                >
                  {/*
                    El rótulo «( ) Parte opcional», apoyado sobre el borde (ADR-250 §7):
                    elige la parte, se arrastra y abre su menú con `Supr` para borrarla.
                  */}
                  <div
                    role="button"
                    tabIndex={0}
                    draggable
                    aria-pressed={optionalSelected}
                    aria-label={`Parte opcional, ${piece.pieces.length} piezas`}
                    onClick={() => onSelect(path)}
                    onKeyDown={(event) =>
                      chipKeys(
                        event,
                        () => onSelect(path),
                        () => onDelete(path),
                      )
                    }
                    onDragStart={(event) => startDrag(event, path)}
                    onDragEnd={endDrag}
                    onDragOver={(event) => hover(event, chipSlot(event, path))}
                    onDrop={(event) => drop(event, chipSlot(event, path))}
                    className={`absolute -top-[11px] left-2.5 z-10 flex h-4 cursor-grab items-center gap-1 whitespace-nowrap rounded-full border bg-bg-primary px-[7px] text-xs font-semibold leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      optionalSelected
                        ? "border-accent text-accent"
                        : "border-opt-line text-text-primary group-hover/opt:border-opt-line-hover"
                    }`}
                  >
                    <code
                      className={`font-mono font-bold ${optionalSelected ? "" : "text-text-secondary"}`}
                    >
                      ( )
                    </code>
                    Parte opcional
                  </div>
                  <div
                    className="flex items-center"
                    onDragOver={(event) =>
                      hover(event, { parent: index, index: piece.pieces.length })
                    }
                    onDrop={(event) => drop(event, { parent: index, index: piece.pieces.length })}
                  >
                    {piece.pieces.map((inner, innerIndex) => {
                      const innerPath: PiecePath = [index, innerIndex];
                      return (
                        <div key={innerIndex} className="flex items-center">
                          {renderSlot({ parent: index, index: innerIndex })}
                          {inner.kind === "optional" ? null : renderChip(inner, innerPath, true)}
                        </div>
                      );
                    })}
                    {renderSlot({ parent: index, index: piece.pieces.length })}
                    {/*
                      El «+» de adentro (pasada de UI de la 1.1): se suma donde se ve
                      que cae la pieza, igual que «+ Pieza» afuera. Toda esta zona
                      sigue recibiendo lo que se arrastra, al final de la parte.
                    */}
                    <AddPieceMenu
                      inside
                      openOnMount={openInsideOf === index}
                      disabled={addDisabled}
                      onAdd={(id) => onAddInside(index, id)}
                    />
                  </div>
                </div>
              ) : (
                renderChip(piece, path)
              )}
              {endsLine ? (
                // Hacia adelante y abajo: la lectura sigue en el renglón de abajo,
                // no vuelve a esta ficha (ADR-228 §3, precisión del 2026-11-21).
                <CornerRightDownIcon
                  data-continuation="end"
                  className="pointer-events-none absolute -right-3 top-1/2 h-3 w-3 -translate-y-1/2 text-text-secondary"
                  aria-hidden
                />
              ) : null}
            </div>
            {index === lastIndex ? (
              // «+ Pieza» pegado a la última pieza, en el mismo grupo: si la fila se
              // llena, baja con ella (ADR-250 §7, `Components.md` §13d.6).
              <>
                {renderSlot({ parent: null, index: variant.length })}
                {renderAdd()}
              </>
            ) : null}
          </div>
        );
      })}
      {variant.length === 0 ? (
        <>
          {renderSlot({ parent: null, index: 0 })}
          {renderAdd()}
        </>
      ) : null}
      {notchLeft !== null ? (
        <span
          aria-hidden
          data-piece-notch
          style={{ left: `${notchLeft}px` }}
          className="pointer-events-none absolute -bottom-[7px] z-10 h-3 w-3 -translate-x-1/2 rotate-45 border-l border-t border-border bg-bg-primary"
        />
      ) : null}
      {menu !== null ? renderMenu(menu) : null}
    </div>
  );
}
