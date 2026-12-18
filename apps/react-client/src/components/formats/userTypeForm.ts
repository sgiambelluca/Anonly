/**
 * `userTypeForm.ts` — la lógica del formulario de `UserTypeDialog`
 * (`Components.md` §13b.3 y §13d.3, ADR-227 §4, ADR-250 §4): armar la
 * definición desde los campos, validarla en vivo con `validateUserEntityType` y
 * decidir qué muestra la ranura de alto fijo bajo el nombre.
 *
 * Puro: el componente solo dibuja. El texto de cada falla sale de la tabla de
 * `formatTexts.ts` (`UX_Guidelines.md` §11b.16).
 */

import {
  USER_TYPE_NAME_MAX,
  userTypeLabel,
  validateUserEntityType,
  type CountryCode,
  type UserEntityTypeDefinition,
  type UserEntityTypeId,
} from "@anonly/anonymization-core";

import { lengthCounter } from "../common/fieldHintText.js";

import { userTypeIssueText } from "./formatTexts.js";

export type UserTypeScope = "saved" | "document";
export type UserTypeMode = "create" | "edit";

export interface UserTypeFields {
  readonly name: string;
  readonly level1: string;
  readonly level2: string;
}

export function fieldsOf(definition: UserEntityTypeDefinition | undefined): UserTypeFields {
  return {
    name: definition?.name ?? "",
    level1: definition?.shortLabels?.level1 ?? "",
    level2: definition?.shortLabels?.level2 ?? "",
  };
}

/** La definición con los campos del formulario: sin versión corta vacía (= automática). */
export function buildUserTypeDefinition(
  id: UserEntityTypeId,
  fields: UserTypeFields,
): UserEntityTypeDefinition {
  const level1 = fields.level1.trim();
  const level2 = fields.level2.trim();
  return {
    id,
    name: fields.name.trim(),
    ...(level1 !== "" || level2 !== ""
      ? {
          shortLabels: {
            ...(level1 !== "" ? { level1 } : {}),
            ...(level2 !== "" ? { level2 } : {}),
          },
        }
      : {}),
  };
}

/** Las primeras `count` letras o dígitos de una etiqueta, sin espacios (ADR-219 §2). */
function automaticShort(label: string, count: number): string {
  return Array.from(label.replace(/[^\p{L}\p{N}]/gu, ""))
    .slice(0, count)
    .join("");
}

export interface ReplacementLadder {
  /** Nivel 0: la etiqueta completa. */
  readonly level0: string;
  /** Nivel 1: lo escrito a mano, o las primeras 4 letras o dígitos. */
  readonly level1: string;
  /** Nivel 2: lo escrito a mano, o las primeras 3. */
  readonly level2: string;
}

/**
 * Los tres largos de la escalera de ADR-057 para el nombre y las versiones
 * cortas escritas: «Se reemplaza por» y «Versiones cortas». Sin nombre, vacía.
 */
export function replacementLadder(fields: UserTypeFields): ReplacementLadder {
  const level0 = userTypeLabel(fields.name);
  return {
    level0,
    level1: fields.level1.trim().toUpperCase() || automaticShort(level0, 4),
    level2: fields.level2.trim().toUpperCase() || automaticShort(level0, 3),
  };
}

/**
 * Los tres reemplazos reales de la escalera de ADR-057 para el primer número
 * (`[LEGAJO 01]`, `[LEGA 01]`, `[LEG-01]`). Sin nombre, un guion largo en cada uno.
 */
export function replacementTokens(ladder: ReplacementLadder): readonly [string, string, string] {
  const token = (label: string, separator: string): string =>
    label === "" ? "—" : `[${label}${separator}01]`;
  return [token(ladder.level0, " "), token(ladder.level1, " "), token(ladder.level2, "-")];
}

/** Desde cuántos caracteres aparece el contador del nombre (ADR-250 §4). */
export const NAME_COUNTER_FROM = 32;

/**
 * El contador `N/40` del nombre (ADR-250 §4): recién desde los 32 caracteres;
 * antes, `null`. Sin ayuda fija bajo el nombre.
 */
export function typeNameCounter(name: string): string | null {
  return Array.from(name.trim()).length >= NAME_COUNTER_FROM
    ? lengthCounter(name, USER_TYPE_NAME_MAX)
    : null;
}

/** Lo que muestra la ranura de alto fijo (`Components.md` §13b.3). */
export type TypeFormSlot =
  | { readonly kind: "idle" }
  | { readonly kind: "error"; readonly text: string };

export interface TypeFormResult {
  readonly definition: UserEntityTypeDefinition;
  readonly slot: TypeFormSlot;
  /** En qué campo va el error (§11b.17): las versiones cortas, o el nombre en todo lo demás. */
  readonly errorField: "name" | "short" | null;
  /** El botón principal se apaga con un error o con el nombre todavía vacío. */
  readonly canSubmit: boolean;
}

/**
 * Valida el formulario en vivo. Un nombre todavía vacío no es un error que
 * mostrar: la ranura queda en reposo (el usuario no escribió nada) y el botón
 * apagado. Con cualquier otro error, la ranura dice por qué y qué hacer.
 *
 * `existing` ya excluye al tipo que se edita (se compara por id).
 */
export function evaluateTypeForm(
  id: UserEntityTypeId,
  fields: UserTypeFields,
  existing: ReadonlyArray<UserEntityTypeDefinition>,
  country: CountryCode,
): TypeFormResult {
  const definition = buildUserTypeDefinition(id, fields);
  const validation = validateUserEntityType(definition, { country, existing });
  const first = validation.issues[0];
  if (first === undefined) {
    return { definition, slot: { kind: "idle" }, errorField: null, canSubmit: true };
  }
  if (definition.name === "" && first.code === "name_empty") {
    return { definition, slot: { kind: "idle" }, errorField: null, canSubmit: false };
  }
  return {
    definition,
    slot: { kind: "error", text: userTypeIssueText(first.code, definition) },
    errorField: first.code === "short_label_invalid" ? "short" : "name",
    canSubmit: false,
  };
}

export const TYPE_FORM_COPY = {
  createTitle: "Nuevo tipo",
  editTitle: "Editar tipo",
  createButton: "Crear tipo",
  editButton: "Guardar",
  nameLabel: "Nombre",
  namePlaceholder: "Por ejemplo, Legajo",
  replacedBy: "Se reemplaza por",
  shortLabelsTitle: "Versiones cortas",
  shortLevel1Label: "Corta",
  shortLevel2Label: "Mínima",
  /** La caja de guardar al crear un tipo del documento (ADR-250 §4). */
  saveTitle: "Usarlo también en próximos documentos",
  saveOff: "Si no lo marcás, el tipo se borra al cerrar este documento.",
  saveOn: "Se guarda en Formatos de detección.",
  noteSaved: "Se guarda en este equipo y se aplica a los próximos documentos que abras.",
  noteSavedEdit:
    "El cambio se aplica al próximo documento que abras. Lo que ya exportaste queda como estaba.",
  noteDocumentEdit:
    "Sigue siendo solo de este documento. Los tipos guardados solo se editan desde «Formatos de detección», en la pantalla de inicio.",
} as const;

/**
 * La línea de la caja de guardar (ADR-250 §4): qué pasa en cada estado, en un
 * renglón.
 */
export function saveBoxLine(save: boolean): string {
  return save ? TYPE_FORM_COPY.saveOn : TYPE_FORM_COPY.saveOff;
}

/**
 * La nota al pie de los casos sin caja de guardar (`Components.md` §13b.3):
 * crear o editar un tipo guardado, y editar uno del documento. Crear uno del
 * documento lleva la caja, no esta nota: `null`.
 */
export function typeFormNote(scope: UserTypeScope, mode: UserTypeMode): string | null {
  if (scope === "saved") {
    return mode === "edit" ? TYPE_FORM_COPY.noteSavedEdit : TYPE_FORM_COPY.noteSaved;
  }
  return mode === "edit" ? TYPE_FORM_COPY.noteDocumentEdit : null;
}
