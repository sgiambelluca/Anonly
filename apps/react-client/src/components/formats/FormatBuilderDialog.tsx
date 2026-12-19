/**
 * `FormatBuilderDialog` — el generador de formatos (`Components.md` §13b.5,
 * ADR-228).
 *
 * Un diálogo de una sola columna: nombre y «Es un…», variantes en pestañas, la
 * tira de piezas, «Se lee» y «Ejemplo», el ajuste de la pieza elegida, «Solo si
 * antes dice…» y la caja de estado fija. «Probar con un texto» abre un panel
 * flotante (`FormatTestPanel`).
 *
 * El estado vive acá, local: el formato en edición, la variante y la pieza
 * elegidas. Se vuelca al borrador de `detection.store` solo al confirmar, con
 * **un** `DetectionChange` (`onSubmit`). Toda la lógica está en
 * `formatBuilderModel.ts` y `formatBuilderStatus.ts`; este archivo conecta
 * eventos con esas funciones.
 *
 * «Es un…» no ofrece crear un tipo: primero va el tipo y después sus formatos
 * (ADR-228 §1); un tipo nuevo se crea antes, desde «Tus tipos».
 */

import {
  FORMAT_MAX_TEXT,
  FORMAT_MAX_VARIANTS,
  type EntityTypeId,
} from "@anonly/anonymization-core";
import {
  CircleAlertIcon,
  CopyIcon,
  EyeIcon,
  FlaskConicalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { DetectionChange, DetectionState } from "../../store/detectionState.js";
import { Banner } from "../common/Banner.js";
import { Button } from "../common/Button.js";
import { ConfirmDialog } from "../common/ConfirmDialog.js";
import { Dialog } from "../common/Dialog.js";
import { Select } from "../common/Select.js";
import { useEscapeClosesMenu } from "../common/useEscapeClosesMenu.js";

import { ActionsMenu } from "./ActionsMenu.js";
import { ContextWords } from "./ContextWords.js";
import {
  appendPiece,
  automaticVariantName,
  BUILDER_COPY,
  buildDefinition,
  describeVariant,
  draftWithDuplicate,
  draftWithNewVariant,
  draftWithoutVariant,
  draftWithVariantName,
  exampleOfVariant,
  hasChanges,
  moveStep,
  newPiece,
  pieceAt,
  pieceCounter,
  removeAt,
  replaceAt,
  replaceVariant,
  resolveBuilderSetup,
  submitChange,
  typeOptions,
  variantCounter,
  variantLabel,
  variantNameAt,
  type BuilderDraft,
  type BuilderSetup,
  type PieceClassId,
  type PiecePath,
  type Pieces,
} from "./formatBuilderModel.js";
import { evaluateBuilder, statusWithType } from "./formatBuilderStatus.js";
import { FormatStatusBox } from "./FormatStatusBox.js";
import { FormatTestPanel } from "./FormatTestPanel.js";
import { countPieces } from "./formatTexts.js";
import { PieceInspector } from "./PieceInspector.js";
import { PieceStrip } from "./PieceStrip.js";

export type FormatBuilderRequest =
  /**
   * Un formato nuevo: desde el ⋯ de un tipo propio, en ese tipo; desde
   * «Agregar ▾ › Formato», con «Es un…» por elegir (`null`, `Components.md` §13d.5).
   */
  | { readonly kind: "create"; readonly entityType: EntityTypeId | null }
  /** «Editar» un formato propio o una copia editada, por su id. */
  | { readonly kind: "edit"; readonly formatId: string }
  /** «Editar» un formato base `structure`: se edita como copia, por el id del catálogo. */
  | { readonly kind: "editBase"; readonly catalogId: string };

export interface FormatBuilderDialogProps {
  /** `null` = cerrado. */
  readonly request: FormatBuilderRequest | null;
  /** El borrador del árbol. */
  readonly state: DetectionState;
  readonly onSubmit: (change: DetectionChange) => void;
  readonly onClose: () => void;
}

export const BUILDER_TEXTS = {
  nameLabel: "Nombre",
  /** El nombre accesible del campo: contiene el rótulo visible. */
  nameAccessible: "Nombre del formato",
  nameHelp: "Así lo vas a ver en tu lista de formatos",
  namePlaceholder: "Por ejemplo, Legajo de agente",
  typeLabel: "Es un",
  typeAccessible: "Es un…",
  typePlaceholder: "Elegí qué dato es",
  addVariant: "Variante",
  addVariantHint: "Otra forma de escribir el mismo dato",
  variantActions: (n: number) => `Acciones de la variante ${n}`,
  renameVariant: "Cambiar nombre…",
  variantNameLabel: "Nombre de la variante",
  /** El `title` de la pestaña: el nombre entero y cómo cambiarlo. */
  variantTabTitle: (label: string) => `${label} · Doble clic para cambiarle el nombre`,
  duplicateVariant: "Duplicar variante",
  duplicateVariantLimit: `Ya hay ${FORMAT_MAX_VARIANTS} variantes, el máximo`,
  deleteVariant: "Borrar variante…",
  deleteVariantOnly: "Un formato tiene al menos una variante",
  readsLabel: "Se lee",
  exampleLabel: "Ejemplo",
  testButton: "Probar con un texto",
  cancel: "Cancelar",
  /** `ref`: «la variante 2», o el nombre entre comillas si tiene (ADR-233). */
  deleteVariantTitle: (ref: string) => `¿Borrar ${ref}?`,
  deleteVariantLine: (pieces: number, others: number) => {
    const lost =
      pieces === 0
        ? "La variante no tiene piezas."
        : pieces === 1
          ? "Se pierde 1 pieza."
          : `Se pierden ${pieces} piezas.`;
    if (others === 0) return lost;
    return `${lost} ${others === 1 ? "La otra variante queda como está." : `Las otras ${others} variantes quedan como están.`}`;
  },
  deleteVariantConfirm: "Borrar variante",
  keepVariant: "Conservarla",
  discardTitle: "¿Cerrar sin guardar?",
  discardLine: "Lo que armaste en este formato no se guarda.",
  keepEditing: "Seguir editando",
  discard: "Descartar cambios",
} as const;

const INPUT_CLASS =
  "h-9 rounded-lg border border-border bg-bg-primary px-3 text-sm text-text-primary placeholder:text-text-secondary focus-visible:border-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/15";

export function FormatBuilderDialog(props: FormatBuilderDialogProps) {
  if (props.request === null) return null;
  return <BuilderBody {...props} request={props.request} />;
}

interface BodyProps extends FormatBuilderDialogProps {
  readonly request: FormatBuilderRequest;
}

function BuilderBody({ request, state, onSubmit, onClose }: BodyProps) {
  const [setup] = useState<BuilderSetup | null>(() =>
    resolveBuilderSetup(request, state, () => crypto.randomUUID()),
  );
  if (setup === null) {
    // Un formato que ya no existe: no hay nada que abrir.
    return <MissingRequest onClose={onClose} />;
  }
  return <BuilderForm setup={setup} state={state} onSubmit={onSubmit} onClose={onClose} />;
}

function MissingRequest({ onClose }: { readonly onClose: () => void }) {
  // Se cierra solo: el formato pedido no existe en el borrador.
  useEffect(() => {
    onClose();
  }, [onClose]);
  return null;
}

interface FormProps {
  readonly setup: BuilderSetup;
  readonly state: DetectionState;
  readonly onSubmit: (change: DetectionChange) => void;
  readonly onClose: () => void;
}

function BuilderForm({ setup, state, onSubmit, onClose }: FormProps) {
  const [draft, setDraft] = useState<BuilderDraft>(setup.draft);
  const [variantIndex, setVariantIndex] = useState(0);
  const [selected, setSelected] = useState<PiecePath | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const [sampleText, setSampleText] = useState("");
  const [deleteIndex, setDeleteIndex] = useState<number | null>(null);
  // La pestaña que se está renombrando (ADR-233): se vuelve un campo.
  const [renaming, setRenaming] = useState<number | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  // «Es un…» por elegir: el borrador lleva un tipo de relleno hasta que se elige uno.
  const [typeChosen, setTypeChosen] = useState(!setup.typePending);
  // El nombre vacío se dice debajo del campo después de salir de él o de intentar crear.
  const [nameTouched, setNameTouched] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const definition = useMemo(() => buildDefinition(draft, setup), [draft, setup]);
  const evaluation = useMemo(() => {
    const result = evaluateBuilder(definition, state, { nameApart: true });
    return { ...result, status: statusWithType(result.status, typeChosen) };
  }, [definition, state, typeChosen]);
  const options = useMemo(
    () => typeOptions(state.userTypes, draft.entityType),
    [state.userTypes, draft.entityType],
  );

  const variant: Pieces = draft.variants[variantIndex] ?? [];
  const piece = selected === null ? null : (pieceAt(variant, selected) ?? null);
  const pieces = pieceCounter(variant);
  const variants = variantCounter(draft.variants.length);
  const exampleText = exampleOfVariant(variant, definition);
  const readsText = describeVariant(variant, draft.context);
  const readsLine =
    exampleText === ""
      ? `${BUILDER_TEXTS.readsLabel}: ${readsText}`
      : `${BUILDER_TEXTS.readsLabel}: ${readsText} ${BUILDER_TEXTS.exampleLabel}: ${exampleText}`;
  const nameMissing = draft.name.trim() === "";
  const showNameError = nameTouched && nameMissing;
  const changed = hasChanges(setup.draft, draft);

  function setVariant(next: Pieces, nextSelected: PiecePath | null): void {
    setDraft((current) => ({
      ...current,
      variants: replaceVariant(current.variants, variantIndex, next),
    }));
    setSelected(nextSelected);
  }

  function add(id: PieceClassId, parent: number | null): void {
    if (pieces.atLimit) return;
    const result = appendPiece(variant, newPiece(id), parent);
    setVariant(result.variant, result.path);
  }

  function move(direction: -1 | 1): void {
    if (selected === null) return;
    const result = moveStep(variant, selected, direction);
    if (result !== null) setVariant(result.variant, result.path);
  }

  function requestClose(): void {
    if (changed) setConfirmClose(true);
    else onClose();
  }

  function submit(): void {
    if (nameMissing) {
      setNameTouched(true);
      nameRef.current?.focus();
      return;
    }
    if (!evaluation.status.canSubmit) return;
    onSubmit(submitChange(setup, definition));
  }

  /** Al cambiar de variante queda elegida su primera pieza, si tiene: el ajuste nunca queda vacío de más. */
  function selectVariant(index: number, pieces: Pieces = draft.variants[index] ?? []): void {
    setVariantIndex(index);
    setSelected(pieces.length > 0 ? [0] : null);
  }

  /** «Duplicar variante»: la copia queda justo después y elegida. */
  function duplicate(index: number): void {
    if (variants.atLimit) return;
    setDraft((current) => draftWithDuplicate(current, index));
    selectVariant(index + 1, draft.variants[index] ?? []);
  }

  /** Al borrar queda elegida la pieza de al lado, como en el lienzo. */
  function deletePiece(path: PiecePath): void {
    const next = removeAt(variant, path);
    const [first, second] = path;
    if (second === undefined) {
      setVariant(next, next.length > 0 ? [Math.max(0, first - 1)] : null);
      return;
    }
    const parent = next[first];
    const inner = parent?.kind === "optional" ? parent.pieces.length : 0;
    setVariant(next, inner > 0 ? [first, Math.max(0, second - 1)] : [first]);
  }

  function confirmDeleteVariant(): void {
    if (deleteIndex === null) return;
    setDraft((current) => draftWithoutVariant(current, deleteIndex));
    // Con el ⋯ de cada pestaña se puede borrar una que no es la elegida: la elegida
    // sigue siendo la misma, y si estaba después de la borrada corre un lugar.
    setVariantIndex((current) =>
      Math.max(
        0,
        Math.min(deleteIndex < current ? current - 1 : current, draft.variants.length - 2),
      ),
    );
    if (deleteIndex === variantIndex) setSelected(null);
    setDeleteIndex(null);
  }

  const deletingPieces = deleteIndex === null ? 0 : countPieces(draft.variants[deleteIndex] ?? []);
  const deletingRef =
    deleteIndex === null || variantNameAt(draft, deleteIndex) === ""
      ? `la variante ${(deleteIndex ?? 0) + 1}`
      : `«${variantNameAt(draft, deleteIndex)}»`;

  const commitRename = useCallback((index: number, name: string): void => {
    setDraft((current) => draftWithVariantName(current, index, name));
    setRenaming(null);
  }, []);
  const cancelRename = useCallback((): void => setRenaming(null), []);

  return (
    <>
      <Dialog
        open
        onClose={requestClose}
        title={setup.title}
        size="builder"
        tall
        onEscapeKeyDown={(event) => {
          // `Esc` cierra primero el panel de prueba (`UX_Guidelines.md` §11b.7).
          if (testOpen) {
            event.preventDefault();
            setTestOpen(false);
          }
        }}
        headerActions={
          <Button
            variant="secondary"
            size="sm"
            aria-pressed={testOpen}
            className={testOpen ? "!border-accent !bg-accent/10 !text-accent" : ""}
            onClick={() => setTestOpen((current) => !current)}
          >
            <span className="flex items-center gap-1.5">
              <FlaskConicalIcon className="h-4 w-4" aria-hidden />
              {BUILDER_TEXTS.testButton}
            </span>
          </Button>
        }
        footer={
          // La caja de estado va en el pie, a la izquierda de los botones: no scrollea
          // y no ocupa un renglón propio (ADR-228 §7, precisión del 2026-11-21).
          <div className="flex items-center gap-3">
            <FormatStatusBox status={evaluation.status} />
            <div className="flex shrink-0 gap-2">
              <Button variant="secondary" onClick={requestClose}>
                {BUILDER_TEXTS.cancel}
              </Button>
              <Button
                variant="primary"
                className="min-w-[8.75rem]"
                disabled={!evaluation.status.canSubmit}
                onClick={submit}
              >
                {setup.submitLabel}
              </Button>
            </div>
          </div>
        }
      >
        {/* `gap-2`: con dos renglones de piezas y «Letras» elegida entra sin scroll a 1280 × 800 (§11b.18). */}
        <div className="flex flex-col">
          {setup.notice !== null ? <Banner variant="info">{setup.notice}</Banner> : null}

          <div className="grid grid-cols-[minmax(0,1fr)_13.75rem] gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-text-primary">
                {BUILDER_TEXTS.nameLabel}
              </span>
              <input
                ref={nameRef}
                type="text"
                value={draft.name}
                aria-label={BUILDER_TEXTS.nameAccessible}
                aria-invalid={showNameError}
                aria-describedby={showNameError ? "format-name-error" : undefined}
                placeholder={BUILDER_TEXTS.namePlaceholder}
                title={BUILDER_TEXTS.nameHelp}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                onBlur={() => setNameTouched(true)}
                autoFocus
                className={`${INPUT_CLASS} ${showNameError ? "!border-error" : ""}`}
              />
            </label>
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-text-primary">
                {BUILDER_TEXTS.typeLabel}
              </span>
              <Select
                aria-label={BUILDER_TEXTS.typeAccessible}
                value={
                  typeChosen
                    ? (options.find((option) => option.type === draft.entityType)?.value ?? "")
                    : ""
                }
                placeholder={BUILDER_TEXTS.typePlaceholder}
                disabled={setup.typeLocked}
                options={options.map(({ value, label }) => ({ value, label }))}
                onChange={(value) => {
                  const chosen = options.find((option) => option.value === value);
                  if (chosen === undefined) return;
                  setDraft({ ...draft, entityType: chosen.type });
                  setTypeChosen(true);
                }}
              />
            </div>
          </div>
          {/* Un lugar fijo de 22 px: el aviso del nombre no empuja nada (ADR-250 §7). */}
          <div className="flex h-[22px] items-center">
            {showNameError ? (
              <span id="format-name-error" role="alert" className="text-xs text-error">
                {BUILDER_COPY.nameMissing}
              </span>
            ) : null}
          </div>

          <div className="flex flex-col">
            {/*
              Con muchas variantes o nombres largos, las pestañas pasan a un segundo
              renglón en vez de desbordar el diálogo (ADR-233 §5).
            */}
            <div
              className="mb-2.5 flex flex-wrap items-end gap-x-0.5 border-b border-border"
              role="tablist"
              aria-label="Variantes"
            >
              {draft.variants.map((_, index) => {
                const label = variantLabel(draft, index);
                const active = index === variantIndex;
                return (
                  // Cada pestaña lleva su ⋯ (ADR-228 §2, precisión del 2026-11-21): todas, y
                  // no solo la elegida, para que elegir otra no cambie los anchos.
                  <div
                    key={index}
                    role="presentation"
                    className={`-mb-px flex h-8 max-w-[13rem] items-center border-b-2 pr-1 ${
                      active ? "border-accent" : "border-transparent"
                    }`}
                  >
                    {renaming === index ? (
                      <VariantNameField
                        initial={variantNameAt(draft, index)}
                        placeholder={automaticVariantName(index)}
                        onCommit={(name) => commitRename(index, name)}
                        onCancel={cancelRename}
                      />
                    ) : (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={active}
                        title={BUILDER_TEXTS.variantTabTitle(label)}
                        onClick={() => selectVariant(index)}
                        onDoubleClick={() => {
                          selectVariant(index);
                          setRenaming(index);
                        }}
                        className={`flex h-full min-w-0 items-center gap-1.5 pl-3 pr-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          active
                            ? "font-semibold text-text-primary"
                            : "text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        <span className="truncate">{label}</span>
                        {evaluation.variantsWithIssues.has(index) ? (
                          // ADR-250 §7: la variante que tiene algo para corregir lleva un ícono rojo.
                          <CircleAlertIcon
                            data-variant-issue
                            role="img"
                            aria-label="Tiene algo para corregir"
                            className="h-3.5 w-3.5 shrink-0 text-error"
                          />
                        ) : null}
                      </button>
                    )}
                    <ActionsMenu
                      label={BUILDER_TEXTS.variantActions(index + 1)}
                      align="start"
                      compact
                      muted={!active}
                      items={[
                        {
                          label: BUILDER_TEXTS.renameVariant,
                          icon: PencilIcon,
                          onSelect: () => {
                            selectVariant(index);
                            setRenaming(index);
                          },
                        },
                        {
                          label: BUILDER_TEXTS.duplicateVariant,
                          icon: CopyIcon,
                          disabled: variants.atLimit,
                          disabledReason: BUILDER_TEXTS.duplicateVariantLimit,
                          onSelect: () => duplicate(index),
                        },
                        {
                          label: BUILDER_TEXTS.deleteVariant,
                          icon: Trash2Icon,
                          danger: true,
                          disabled: draft.variants.length <= 1,
                          disabledReason: BUILDER_TEXTS.deleteVariantOnly,
                          onSelect: () => setDeleteIndex(index),
                        },
                      ]}
                    />
                  </div>
                );
              })}
              <button
                type="button"
                disabled={variants.atLimit}
                title={BUILDER_TEXTS.addVariantHint}
                onClick={() => {
                  setDraft(draftWithNewVariant(draft));
                  selectVariant(draft.variants.length, []);
                }}
                className="mb-0.5 flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] font-medium text-accent hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
              >
                <PlusIcon className="h-3.5 w-3.5" aria-hidden />
                {BUILDER_TEXTS.addVariant}
              </button>
              <span className="flex-1" />
              {/* Cerca del tope, el contador ocupa el lugar del hint. */}
              <span className="shrink-0 self-center pb-1 text-xs text-text-secondary">
                {variants.visible ? variants.text : BUILDER_COPY.variantsHint}
              </span>
            </div>

            {/*
              La tira y el ajuste de la pieza elegida en una sola caja: una flechita
              une la ficha con su ajuste (`Components.md` §13d.6, ADR-250 §7).
            */}
            <div className="rounded-[10px] border border-border">
              <PieceStrip
                variant={variant}
                selected={selected}
                addDisabled={pieces.atLimit}
                onSelect={setSelected}
                onMoved={(next, path) => setVariant(next, path)}
                onAdd={(id) => add(id, null)}
                onAddInside={(parent, id) => add(id, parent)}
                onDelete={deletePiece}
              />
              <PieceInspector
                piece={piece}
                path={selected}
                variantLength={variant.length}
                canMoveLeft={selected !== null && moveStep(variant, selected, -1) !== null}
                canMoveRight={selected !== null && moveStep(variant, selected, 1) !== null}
                onMove={move}
                onDelete={() => {
                  if (selected !== null) deletePiece(selected);
                }}
                onChange={(next) => {
                  if (selected !== null) setVariant(replaceAt(variant, selected, next), selected);
                }}
              />
            </div>
          </div>

          {/*
            Alto fijo de 34 px: «Se lee… Ejemplo:» con elipsis y el texto completo en
            `title`; sin piezas, el lugar queda (el lienzo de ADR-250 §7).
          */}
          <div className="flex h-[34px] shrink-0 items-center gap-2 text-[13px] text-text-secondary">
            {variant.length > 0 ? (
              <>
                <EyeIcon className="h-[15px] w-[15px] shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate" title={readsLine}>
                  {BUILDER_TEXTS.readsLabel}: {readsText}
                  {exampleText === "" ? null : (
                    <>
                      {" "}
                      {BUILDER_TEXTS.exampleLabel}:{" "}
                      <code className="whitespace-pre rounded bg-bg-tertiary px-[5px] py-px font-mono text-text-primary">
                        {exampleText}
                      </code>
                    </>
                  )}
                </span>
              </>
            ) : (
              <span className="flex-1" />
            )}
            <span className="shrink-0 text-xs">{pieces.visible ? pieces.text : ""}</span>
          </div>

          <ContextWords
            words={draft.context}
            onChange={(context) => setDraft({ ...draft, context })}
          />
        </div>

        {testOpen ? (
          <FormatTestPanel
            definition={definition}
            text={sampleText}
            onTextChange={setSampleText}
            onClose={() => setTestOpen(false)}
          />
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={deleteIndex !== null}
        title={BUILDER_TEXTS.deleteVariantTitle(deletingRef)}
        message={BUILDER_TEXTS.deleteVariantLine(deletingPieces, draft.variants.length - 1)}
        confirmLabel={BUILDER_TEXTS.deleteVariantConfirm}
        cancelLabel={BUILDER_TEXTS.keepVariant}
        variant="danger"
        onConfirm={confirmDeleteVariant}
        onCancel={() => setDeleteIndex(null)}
      />

      <ConfirmDialog
        open={confirmClose}
        title={BUILDER_TEXTS.discardTitle}
        message={BUILDER_TEXTS.discardLine}
        confirmLabel={BUILDER_TEXTS.discard}
        cancelLabel={BUILDER_TEXTS.keepEditing}
        variant="danger"
        onConfirm={() => {
          setConfirmClose(false);
          onClose();
        }}
        onCancel={() => setConfirmClose(false)}
        icon={
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-warning/15 text-warning-strong">
            <TriangleAlertIcon className="h-[18px] w-[18px]" aria-hidden />
          </span>
        }
      />
    </>
  );
}

interface VariantNameFieldProps {
  readonly initial: string;
  readonly placeholder: string;
  readonly onCommit: (name: string) => void;
  readonly onCancel: () => void;
}

/**
 * La pestaña mientras se renombra (ADR-233 §5): `Enter` o salir del campo guardan,
 * `Esc` deja el nombre como estaba sin cerrar el generador, y vacío vuelve al
 * nombre automático, que se ve como placeholder.
 */
function VariantNameField({ initial, placeholder, onCommit, onCancel }: VariantNameFieldProps) {
  const [value, setValue] = useState(initial);
  // Al cancelar, el campo se desmonta y pierde el foco: ese blur no guarda.
  const cancelled = useRef(false);
  const cancel = useCallback((): void => {
    cancelled.current = true;
    onCancel();
  }, [onCancel]);
  useEscapeClosesMenu(true, cancel);

  return (
    <input
      type="text"
      value={value}
      autoFocus
      maxLength={FORMAT_MAX_TEXT}
      placeholder={placeholder}
      aria-label={BUILDER_TEXTS.variantNameLabel}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          cancelled.current = true;
          onCommit(value);
        }
      }}
      onBlur={() => {
        if (!cancelled.current) onCommit(value);
      }}
      className="ml-1 h-7 w-44 min-w-0 rounded-md border border-accent bg-bg-primary px-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
    />
  );
}
