/**
 * `UserTypeDialog` — crear y editar un tipo propio (`Components.md` §13b.3 y
 * §13d.3, ADR-227 §4, ADR-250 §4). Un solo formulario para cuatro casos, según
 * `scope` (`"saved"` | `"document"`) y `mode` (`"create"` | `"edit"`).
 *
 * - **Sin bajada ni ayuda fija** (ADR-250 §4): «Nombre» (`TypeNameField`), con
 *   el contador desde los 32 caracteres y el error recién después de escribir,
 *   en el espacio que ya hay bajo el campo.
 * - «Se reemplaza por [LEGAJO 01]», armado con el nombre. «Versiones cortas»
 *   es un `<details>` plegado; abierto, flota sobre lo de abajo con «Corta» y
 *   «Mínima» y el reemplazo de cada una.
 * - Al crear un tipo del documento, la caja «Usarlo también en próximos
 *   documentos» (`SaveForLaterBox`). En los otros casos, la nota al pie de
 *   siempre (`typeFormNote`).
 *
 * El componente no sabe a quién entrega la definición: `onSubmit` lo resuelve
 * el que lo monta (el borrador de `detection.store` para `saved`; el
 * Orchestrator para `document`, que arma `PanelDeEntidades`). `existing` es la
 * lista contra la que se compara la etiqueta, **sin el tipo que se edita**.
 */

import type {
  CountryCode,
  UserEntityTypeDefinition,
  UserEntityTypeId,
} from "@anonly/anonymization-core";
import { ChevronDownIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "../common/Button.js";
import { Dialog } from "../common/Dialog.js";
import { fieldBorderClass } from "../common/fieldHintText.js";

import {
  ReplacedByLine,
  ReplacementTag,
  SaveForLaterBox,
  TypeNameField,
} from "./userTypeFields.js";
import {
  evaluateTypeForm,
  fieldsOf,
  replacementLadder,
  replacementTokens,
  TYPE_FORM_COPY,
  typeFormNote,
  type UserTypeFields,
  type UserTypeMode,
  type UserTypeScope,
} from "./userTypeForm.js";

export interface UserTypeDialogProps {
  readonly open: boolean;
  readonly scope: UserTypeScope;
  readonly mode: UserTypeMode;
  /** El tipo que se edita; ausente al crear. */
  readonly initial?: UserEntityTypeDefinition;
  /** Los tipos propios contra los que se compara la etiqueta, sin el que se edita. */
  readonly existing: ReadonlyArray<UserEntityTypeDefinition>;
  readonly country: CountryCode;
  /**
   * `save`: al crear un tipo del documento, si se marcó «Usarlo también en
   * próximos documentos» (ADR-225 §5, ADR-250 §4). En los otros casos, siempre
   * `false`.
   */
  readonly onSubmit: (definition: UserEntityTypeDefinition, save: boolean) => void;
  readonly onClose: () => void;
}

function newTypeId(): UserEntityTypeId {
  return `user:${crypto.randomUUID()}`;
}

export function UserTypeDialog({
  open,
  scope,
  mode,
  initial,
  existing,
  country,
  onSubmit,
  onClose,
}: UserTypeDialogProps) {
  const [fields, setFields] = useState<UserTypeFields>(() => fieldsOf(initial));
  // Un id por apertura: crear dos tipos seguidos no repite id.
  const [freshId, setFreshId] = useState<UserEntityTypeId>(newTypeId);
  const [save, setSave] = useState(false);
  const [shortOpen, setShortOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFields(fieldsOf(initial));
    setFreshId(newTypeId());
    setSave(false);
    setShortOpen(false);
  }, [open, initial]);

  const id = initial?.id ?? freshId;
  const result = useMemo(
    () => evaluateTypeForm(id, fields, existing, country),
    [id, fields, existing, country],
  );
  const ladder = replacementLadder(fields);
  const tokens = replacementTokens(ladder);
  const editing = mode === "edit";
  // La casilla de guardar solo existe al crear un tipo del documento.
  const offersSave = scope === "document" && !editing;
  const errorText = result.slot.kind === "error" ? result.slot.text : null;
  const nameError = result.errorField === "name" ? errorText : null;
  const shortError = result.errorField === "short" ? errorText : null;
  const note = typeFormNote(scope, mode);

  function update(patch: Partial<UserTypeFields>): void {
    setFields((current) => ({ ...current, ...patch }));
  }

  function submit(): void {
    if (!result.canSubmit) return;
    onSubmit(result.definition, offersSave && save);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? TYPE_FORM_COPY.editTitle : TYPE_FORM_COPY.createTitle}
      // Sin bajada (ADR-250 §4). El cuerpo no recorta: «Versiones cortas» flota.
      // `lg`: con `md` la línea de la caja de guardar no entraba en un renglón.
      size="lg"
      bodyOverflow="visible"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={!result.canSubmit} onClick={submit}>
            {editing ? TYPE_FORM_COPY.editButton : TYPE_FORM_COPY.createButton}
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TypeNameField
          id="user-type-name"
          value={fields.name}
          onChange={(name) => update({ name })}
          error={nameError}
          autoFocus
        />

        <div className="mb-3">
          <ReplacedByLine token={tokens[0]} />
        </div>

        <details
          // Abierto también si una versión corta tiene un error: si no, el
          // botón se apagaría sin decir por qué.
          open={shortOpen || shortError !== null}
          onToggle={(event) => setShortOpen(event.currentTarget.open)}
          className="group relative mb-5"
        >
          <summary className="inline-flex h-7 cursor-pointer list-none items-center gap-1 rounded text-sm text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden">
            {TYPE_FORM_COPY.shortLabelsTitle}
            <ChevronDownIcon
              aria-hidden
              className="h-4 w-4 transition-transform group-open:rotate-180"
            />
          </summary>
          {/* Flota sobre lo de abajo: abrirlo no mueve nada (UX-10). */}
          <div className="absolute left-0 top-[34px] z-10 grid w-[22rem] grid-cols-[4rem_minmax(0,1fr)_5.5rem] items-center gap-2.5 rounded-[10px] border border-border bg-bg-primary p-3.5 shadow-md">
            <label htmlFor="user-type-short-1" className="text-[13px] text-text-secondary">
              {TYPE_FORM_COPY.shortLevel1Label}
            </label>
            <input
              id="user-type-short-1"
              type="text"
              value={fields.level1}
              placeholder={ladder.level1}
              onChange={(event) => update({ level1: event.target.value })}
              aria-invalid={shortError !== null}
              aria-describedby="user-type-short-error"
              className={`h-8 min-w-0 rounded-lg border ${fieldBorderClass(shortError !== null)} bg-bg-primary px-2.5 font-mono text-sm text-text-primary placeholder:text-text-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
            />
            <span className="flex min-w-0">
              <ReplacementTag token={tokens[1]} />
            </span>
            <label htmlFor="user-type-short-2" className="text-[13px] text-text-secondary">
              {TYPE_FORM_COPY.shortLevel2Label}
            </label>
            <input
              id="user-type-short-2"
              type="text"
              value={fields.level2}
              placeholder={ladder.level2}
              onChange={(event) => update({ level2: event.target.value })}
              aria-invalid={shortError !== null}
              aria-describedby="user-type-short-error"
              className={`h-8 min-w-0 rounded-lg border ${fieldBorderClass(shortError !== null)} bg-bg-primary px-2.5 font-mono text-sm text-text-primary placeholder:text-text-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
            />
            <span className="flex min-w-0">
              <ReplacementTag token={tokens[2]} />
            </span>
            {shortError !== null ? (
              <p
                id="user-type-short-error"
                role="alert"
                className="col-span-3 text-xs leading-4 text-error"
              >
                {shortError}
              </p>
            ) : null}
          </div>
        </details>

        {offersSave ? (
          <SaveForLaterBox id="user-type-save" checked={save} onCheckedChange={setSave} />
        ) : note !== null && scope === "document" ? (
          <p className="flex items-start gap-2 rounded-lg border border-warning-strong bg-warning/15 px-3 py-2 text-sm text-text-primary">
            <TriangleAlertIcon
              className="mt-0.5 h-4 w-4 shrink-0 text-warning-strong"
              aria-hidden
            />
            <span>{note}</span>
          </p>
        ) : note !== null ? (
          <p className="flex items-start gap-2 text-sm text-text-secondary">
            <InfoIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
            <span>{note}</span>
          </p>
        ) : null}
        {/* Enter dentro de un campo envía el formulario; el botón del pie es el visible. */}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}
