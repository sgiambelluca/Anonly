/**
 * `DropZone` — la zona de carga de `LoadScreen` (ADR-168 §2, `Components.md`
 * §2.9, `UX_Guidelines.md` §2.1).
 *
 * Cuatro estados en **el mismo recuadro**: reposo, arrastrando encima,
 * abriendo y error (`dropZoneState.ts` decide cuál). **El recuadro no cambia
 * de tamaño entre estados** (UX-10, ADR-169 §1): tiene alto fijo y cada estado
 * se dibuja centrado adentro, con el nombre de archivo y el motivo truncados
 * o acotados a dos renglones para que ninguno lo empuje.
 *
 * El drag & drop y el botón funcionan los dos (ADR-087 Contexto §1, hallazgo
 * 5). El estado de error es el fallo de importación que vuelve desde
 * `ScanScreen` (ADR-168 §4), con su título (ADR-247 §2).
 *
 * 1.2 (ADR-247 §2): dice «documento» y lista los formatos. El input no filtra
 * por tipo: el formato lo reconoce el Core por el contenido (ADR-238 §1), y un
 * archivo que no entra vuelve con su aviso.
 */

import { FileIcon, ImageIcon, RefreshCwIcon, TriangleAlertIcon, UploadIcon } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";

import { FORMAT_CHIPS } from "../load/formatChips.js";

import { resolveDropZoneState } from "./dropZoneState.js";
import type { DropZoneError } from "./importFailure.js";

export interface DropZoneProps {
  /** Hay un archivo abriéndose (entre el drop y `DOCUMENT_IMPORTED`). */
  readonly openingFileName: string | null;
  readonly error: DropZoneError | null;
  /** Se conserva el orden de selección. El Core reconoce cada formato. */
  readonly onFiles: (files: readonly File[]) => void;
  /** «Convertir archivos» reusa la zona con sus textos (ADR-257 §1 y §2). */
  readonly idle?: {
    readonly icon: ReactNode;
    readonly title: string;
    readonly hint: string;
    readonly note: string;
  };
}

export function DropZone({ openingFileName, error, onFiles, idle }: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const opening = openingFileName !== null;
  const state = resolveDropZoneState({ dragging, opening, hasError: error !== null });

  function pickFile(): void {
    inputRef.current?.click();
  }

  function onDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setDragging(false);
    if (opening) return;
    onFiles(Array.from(event.dataTransfer.files));
  }

  function onDragOver(event: DragEvent<HTMLDivElement>): void {
    // Sin este `preventDefault` el navegador abre el archivo en la pestaña y se
    // lleva puesta la app entera.
    event.preventDefault();
    if (!opening && !dragging) setDragging(true);
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>): void {
    // Pasar de un hijo a otro dispara `dragleave` en el contenedor: solo se
    // sale del estado si el puntero dejó de verdad el recuadro.
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setDragging(false);
  }

  const frameClass =
    state === "dragging"
      ? "border-accent bg-accent/10"
      : state === "error"
        ? "anonly-dz-shake border-error bg-error/5"
        : "border-transparent bg-bg-secondary";

  return (
    <div
      onDrop={onDrop}
      onDragEnter={onDragOver}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      data-state={state}
      // El alto lo da el layout, no el contenido: el recuadro es el mismo en
      // los cuatro estados (UX-10) y se achica con la ventana hasta el mínimo.
      className={`anonly-dots relative flex min-h-[16rem] w-full flex-1 items-center justify-center overflow-hidden rounded-xl border-2 p-4 [@media(max-height:760px)]:min-h-[15rem] [@media(max-height:760px)]:p-2 transition-colors ${frameClass}`}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          onFiles(files);
        }}
      />

      {state === "idle" ? (
        <>
          {/* El borde punteado que avanza: un `rect` y no un `border-dashed`, que no se anima. */}
          <svg
            aria-hidden
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          >
            <rect
              className="anonly-dz-ants text-border"
              x="1"
              y="1"
              rx="11"
              style={{ width: "calc(100% - 2px)", height: "calc(100% - 2px)" }}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeDasharray="12 10"
            />
          </svg>
          <div className="relative flex flex-col items-center gap-2.5 text-center">
            <div className="relative h-16 w-16">
              <div className="anonly-dz-ring flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 text-accent">
                {idle?.icon ?? <UploadIcon className="anonly-dz-bob h-7 w-7" aria-hidden />}
              </div>
              {idle === undefined ? <GhostPdf /> : null}
            </div>
            <p className="mt-1 text-lg font-semibold text-text-primary">
              {idle?.title ?? "Arrastrá uno o varios documentos acá"}
            </p>
            <p className="text-sm text-text-secondary">{idle?.hint ?? "o"}</p>
            <button
              type="button"
              className="anonly-button-primary min-h-10 px-5"
              onClick={pickFile}
            >
              <FileIcon className="h-4 w-4" aria-hidden />
              Elegir archivos
            </button>
            <ul
              aria-label="Formatos que acepta"
              className="mt-1.5 flex flex-wrap justify-center gap-1.5"
            >
              {FORMAT_CHIPS.map((chip) => (
                <li
                  key={chip.label}
                  className="inline-flex h-[26px] items-center gap-[5px] rounded-full border border-border bg-bg-primary pl-2 pr-2.5 text-[12.5px] font-semibold text-text-primary"
                >
                  {chip.icon === "image" ? (
                    <ImageIcon
                      aria-hidden
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: chip.color }}
                    />
                  ) : (
                    <FileIcon
                      aria-hidden
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: chip.color }}
                    />
                  )}
                  {chip.label}
                </li>
              ))}
            </ul>
            {idle !== undefined ? (
              <p className="mt-3 text-[13px] text-text-secondary">{idle.note}</p>
            ) : null}
          </div>
        </>
      ) : null}

      {state === "dragging" ? (
        <div className="pointer-events-none flex flex-col items-center gap-2.5 text-center">
          <span className="relative inline-flex h-20 w-20 items-center justify-center">
            <span className="anonly-dz-halo absolute inset-0 rounded-full bg-accent opacity-25" />
            <span className="anonly-dz-float relative inline-flex h-16 w-16 items-center justify-center rounded-2xl border-[1.5px] border-accent bg-bg-primary text-accent">
              <UploadIcon className="h-7 w-7 rotate-180" aria-hidden />
            </span>
          </span>
          <p className="mt-1 text-lg font-semibold text-text-primary">Soltá los archivos acá</p>
          <p className="text-sm text-text-secondary">
            Se abren en tu computadora, sin subirlos a ningún lado.
          </p>
        </div>
      ) : null}

      {state === "opening" ? (
        <div role="status" className="flex max-w-full flex-col items-center gap-2.5 text-center">
          <span className="relative inline-flex h-16 w-16 items-center justify-center">
            <svg
              className="anonly-spin absolute inset-0"
              width="64"
              height="64"
              viewBox="0 0 64 64"
              fill="none"
              aria-hidden
            >
              <circle cx="32" cy="32" r="29" className="stroke-bg-tertiary" strokeWidth="4" />
              <path
                d="M32 3a29 29 0 0 1 29 29"
                className="stroke-accent"
                strokeWidth="4"
                strokeLinecap="round"
              />
            </svg>
            <FileIcon className="h-6 w-6 text-text-secondary" aria-hidden />
          </span>
          <p
            className="mt-1 max-w-[26rem] truncate text-lg font-semibold text-text-primary"
            title={openingFileName ?? ""}
          >
            Abriendo {openingFileName}…
          </p>
          <button type="button" className="anonly-button-primary min-h-10 px-5" disabled>
            Elegir archivo
          </button>
        </div>
      ) : null}

      {state === "error" && error !== null ? (
        <div className="flex max-w-full flex-col items-center gap-2.5 text-center">
          <span className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-warning/15 text-warning-strong">
            <TriangleAlertIcon className="h-7 w-7" aria-hidden />
          </span>
          <div role="alert" className="flex max-w-[29rem] flex-col items-center gap-2.5">
            <p className="mt-1 text-lg font-semibold text-text-primary">{error.title}</p>
            {error.fileName !== null ? (
              <p
                className="max-w-full truncate font-mono text-[13px] text-text-secondary"
                title={error.fileName}
              >
                {error.fileName}
              </p>
            ) : null}
            <p className="line-clamp-4 text-sm leading-normal text-text-primary">{error.message}</p>
          </div>
          <button type="button" className="anonly-button-primary min-h-10 px-5" onClick={pickFile}>
            <RefreshCwIcon className="h-4 w-4" aria-hidden />
            Elegir otro archivo
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** El documento que "cae" en la zona en reposo (decorativo). */
function GhostPdf() {
  return (
    <svg
      className="anonly-dz-ghost absolute -top-7 left-4 opacity-0 motion-reduce:hidden"
      width="30"
      height="36"
      viewBox="0 0 30 36"
      fill="none"
      aria-hidden
    >
      <path
        d="M5 1.5h13l10 10V32a2.5 2.5 0 0 1-2.5 2.5h-20A2.5 2.5 0 0 1 3 32V4a2.5 2.5 0 0 1 2-2.5Z"
        className="fill-bg-primary stroke-text-secondary"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M18 1.5V9a2.5 2.5 0 0 0 2.5 2.5H28"
        className="stroke-text-secondary"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <rect x="7" y="20" width="16" height="7" rx="1.5" className="fill-accent" />
    </svg>
  );
}
