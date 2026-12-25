/**
 * @anonly/grouping-engine — GroupingEngine.
 *
 * Fuente de verdad: docs/core/Grouping_Engine.md (spec completo).
 *
 * Primer motor del Core que CONSUME eventos del bus (además de emitir):
 * escucha `ENTITY_FOUND` en los canales `regex`/`ner`, `REGEX_FINISHED`/
 * `NER_FINISHED`, y los requests de UI en el canal `ui`
 * (`GROUP_UPDATE_REQUESTED`, `GROUP_MERGE_REQUESTED`, `GROUP_SPLIT_REQUESTED`,
 * `GROUP_REMOVE_REQUESTED`, `RULE_CREATED`, `RULE_UPDATED`, `RULE_DELETED`,
 * `CONFLICT_RESOLVE_REQUESTED`, `DOCUMENT_CLOSED`). Corre en el main thread
 * (spec §12): sin Worker, sin transferencia zero-copy.
 *
 * Notas de implementación / decisiones tomadas ante ambigüedades del spec
 * (ver también el reporte final del PR):
 *
 * 1. `startSession`/`closeSession` no están atadas a ningún evento del bus
 *    (04_Event_System.md §"Eventos que consume" de Grouping no lista ninguno
 *    que dispare `startSession`): se invocan directamente por el caller
 *    (Orchestrator en Hito 9, o el propio test), mismo patrón que
 *    `PdfEngine.process`/`RegexEngine.process` (ADR-014: "el Orchestrator lo
 *    invoca directamente").
 * 2. Agregar una `Occurrence` a un grupo EXISTENTE nunca toca
 *    `replacementMode`/`replacementValue` (spec §13 caso 17: "gana el
 *    replacementMode del usuario" cuando llega un nuevo `ENTITY_FOUND`). La
 *    resolución de modo por reglas (`resolveMode`) solo se ejecuta al CREAR
 *    un grupo, al cambiar reglas (`RULE_CREATED/UPDATED/DELETED`), al editar
 *    explícitamente (`GROUP_UPDATE_REQUESTED`) o al resolver un conflicto.
 * 3. `resolveMode` sigue литeralmente el pseudocódigo de
 *    "Algoritmos clave" > "Resolución de modo": el paso 4 ("editado
 *    manualmente") se detecta comparando `group.replacementMode` contra el
 *    default `Placeholder` — no hay un flag separado "fue editado a mano".
 *    Esto es intencional y textual, no una simplificación.
 * 4. `canonicalValue` solo se recalcula automáticamente si el valor actual
 *    sigue estando entre `aliases` (si no, fue fijado manualmente por el
 *    usuario vía `patch.canonicalValue` — spec §13 caso 18 — y se preserva).
 * 5. Fusión (`applyGroupMerge`): sigue literalmente "Algoritmos clave" >
 *    `indexInType`: "tras fusionar A en B: B conserva min(A.index, B.index);
 *    A se elimina" — A=`sourceGroupId`, B=`targetGroupId`. El grupo
 *    sobreviviente conserva su propia identidad (`id`, `replacementMode`,
 *    `enabled`), solo su `indexInType` puede bajar al del origen.
 * 6. Conflictos `overlap`/`disagree`: se detectan por intersección de bbox
 *    (> 50% del área del menor de los dos rects, misma página, distinto
 *    `entityType`) contra ocurrencias YA agrupadas. Si la ocurrencia NUEVA
 *    pierde la resolución default, el grupo existente no se toca y su destino
 *    depende de qué cubre (caso 77, ADR-214): si es manual queda retenida
 *    (caso 56); si es automática y queda contenida entera en la ganadora
 *    (`fragmentsContain`) se descarta sin agruparse; si cubre texto que la
 *    ganadora no cubre, se agrupa igual y quedan las dos. El
 *    `CONFLICT_DETECTED` sale en los tres casos. Si la ocurrencia nueva GANA,
 *    prosigue el flujo de agrupación normal para ella pero el grupo del lado
 *    perdedor (ya emitido previamente) no se corrige retroactivamente — el
 *    spec no describe un mecanismo de "desagrupar" un miembro ya emitido, y
 *    ningún test de §14 lo ejercita.
 * 7. Conflicto `low_confidence`: una duda de NER (que desde ADR-274 se decide
 *    en `finishSession`, `resolvePendingDoubts`) solo genera
 *    `CONFLICT_DETECTED` cuando existe un grupo candidato (mismo
 *    `entityType`, match exacto/fuzzy) al que asociar `Conflict.groupId`
 *    (campo obligatorio, `03_Data_Model.md` §15) y del que derivar un segundo
 *    `ConflictCandidate` (invariante `candidates.length >= 2`). Si no hay
 *    grupo candidato, no existe forma de construir un `Conflict` válido sin
 *    violar esos invariantes: se sugiere (ADR-094) o se registra por
 *    `ctx.logger.warn`.
 * 8. `applyConflictResolve` con `conflictId` desconocido, y
 *    `applyGroupUpdate`/`applyGroupMerge`/`applyGroupSplit` con `groupId`
 *    desconocido, lanzan `GroupingGroupNotFoundError` (único error de
 *    "recurso no encontrado" del enum — spec §11 no define uno específico
 *    para `conflictId`). `applyRuleUpdated`/`applyRuleDeleted` con `ruleId`
 *    desconocido son no-op con warning (mismo patrón que
 *    `RegexEngine.removePattern` con id desconocido).
 *
 * Notas de implementación agregadas en el Hito 10 (ADR-038, spec v1.1.0):
 *
 * 9. Dedup por identidad (§13 caso 23): se compara contra
 *    `session.recordedOccurrences` — ocurrencias YA agrupadas — no contra
 *    ocurrencias descartadas por `low_confidence` ni las que pierden un
 *    conflicto `overlap`/`disagree` y quedan contenidas enteras en la ganadora
 *    (esas no se registran, nota 6/7 arriba; la perdedora que cubre más texto
 *    se agrupa y sí queda registrada, caso 77). Esto es literal con el texto
 *    del ADR-038 §3: "identidad ... ya registrada en la sesión". Una
 *    ocurrencia duplicada de otra ya descartada simplemente vuelve a pasar
 *    por el mismo camino (low_confidence/conflict) sin efecto observable
 *    adicional.
 * 10. `dropOccurrences` (§13 casos 24-25, ADR-038 §2): la condición del ADR
 *    "conflictos cuyos candidates referencian ocurrencias eliminadas O cuyo
 *    grupo se eliminó" se implementa como una única condición determinable:
 *    **el `groupId` del conflicto ya no existe en la sesión**. `Conflict`/
 *    `ConflictCandidate` (`03_Data_Model.md` §15) no retienen `occurrenceId`
 *    por diseño (solo `source`/`entityType`/`confidence`/`value`), así que no
 *    hay forma estructural de verificar "candidates referencian esta
 *    ocurrencia puntual" sin agregar tracking privado inventado; la condición
 *    "grupo eliminado" sí es exacta y cubre el escenario descrito en el caso
 *    25 del spec (re-OCR de una página: el grupo cuyo único member vivía ahí
 *    queda sin members y se elimina). Conflictos cuyo grupo sobrevive (con
 *    otros members) no se tocan. Ver reporte final del PR para que el revisor
 *    confirme esta lectura.
 *
 * Nota agregada en el Hito 10.5 (ADR-057, spec v1.2.0, escalera de
 * abreviaturas del `placeholder`):
 *
 * 11. `computeReplacementValue` pasó de recibir `(type, mode, indexInType,
 *    seed, maskFormat)` a recibir `(group, seed, maskFormat)`: el modo
 *    `placeholder` (ADR-057 §4) necesita además `members` para elegir el
 *    nivel de abreviatura por el peor caso de sus bbox, y en los 10 call
 *    sites reales de esta función (no 3: `dropOccurrences`,
 *    `renumberGroupsCanonically`, `applyGroupUpdate`, `applyGroupMerge`,
 *    `doApplyGroupSplit` ×2, `applyConflictResolve`, `createGroup`,
 *    `recomputeAllGroupModes`) `group.replacementMode`/`indexInType`/
 *    `members` ya reflejan el valor final deseado en el momento de llamar —
 *    pasar el grupo completo evita repetir esos tres campos sueltos.
 *    `resolveLabelSet`/`buildPlaceholderValue` (`labels.ts`) toman
 *    `EntityGroup`, no `InternalGroup`: es estructuralmente compatible
 *    (`Code_Standards.md`), sin conversión explícita.
 * 12. Ningún disparador de recálculo se agregó ni se quitó (ADR-057 §7:
 *    "se recalcula donde ya se recalculaba, sin disparadores nuevos"). En
 *    particular, `renumberGroupsCanonically` conserva intacto el
 *    `if (newIndex === group.indexInType) return;` de ADR-028: es,
 *    incidentalmente, el mismo mecanismo que hace sobrevivir una edición
 *    manual de `replacementValue` a un `finishSession` posterior (caso 30) —
 *    si el índice no cambia, ni siquiera se intenta recomputar. La
 *    contracara (caso 31: un member más angosto sumado en un
 *    `reopenSession` cambia el nivel) se cubre con un escenario donde
 *    TAMBIÉN cambia el índice (dos grupos del mismo tipo reordenados), que sí
 *    dispara el recálculo existente — no se tocó la condición de guarda. No
 *    hay tracking de "este valor fue editado a mano" más allá de ese guard
 *    heredado: si un grupo con `replacementValue` manual además cambia de
 *    índice en una renumeración, ADR-028 ya lo recomputa desde antes de este
 *    PR (comportamiento pre-existente, fuera de alcance de ADR-057 §7, que
 *    solo promete la misma precedencia que ADR-028 ya tenía).
 *
 * Notas agregadas en el Hito 10.6, PR 11c (ADR-069 §5-§7, spec v1.4.0 —
 * inferencia disparada, elección del humano recordada):
 *
 * 13. `inferGenderIfDue` (función de módulo, no método: no lee `this`) se
 *    invoca en los TRES puntos que ADR-069 §6(a) enumera de forma literal —
 *    `createGroup`, `applyGroupMerge` (sobre `target`, el grupo que
 *    sobrevive) y `applyGroupUpdate` cuando `patch.canonicalValue !==
 *    undefined` — más el `created` de `doApplyGroupSplit` (también una
 *    creación de `InternalGroup`, mismo trigger que `createGroup`). **A
 *    propósito NO** se invoca en los recálculos automáticos de
 *    `canonicalValue` que no son ninguno de esos tres (el de
 *    `addOccurrenceToGroup` cuando llega una nueva `Occurrence`, el del
 *    grupo REMANENTE — no el `created` — en `doApplyGroupSplit`, ni el de
 *    `dropOccurrences`): el spec enumera "creación, fusión, y edición manual
 *    de patch.canonicalValue" como una lista cerrada, y la red de
 *    convergencia de `finishSession` (nota siguiente) cubre cualquier
 *    `canonicalValue` que haya evolucionado por fuera de esos tres puntos
 *    durante la sesión — evita, además, recalcular en cada `ENTITY_FOUND`.
 * 14. `finishSession` llama `inferGendersOnFinish` ANTES de
 *    `renumberGroupsCanonically` (ADR-069 §6(b)): sobre todos los grupos
 *    `Person` sin `personGenderUserSet`, para que un género recién resuelto
 *    entre a la misma pasada que ya recalcula `replacementValue` de los
 *    placeholders afectados (mismo "no parpadeo" que ADR-028 le da a
 *    `indexInType`, caso 37).
 * 15. `personGenderUserSet` no tiene guard explícito en `closeSession`: vive
 *    dentro de `InternalGroup`, y `closeSession` ya borra la sesión entera
 *    (`sessions.delete`), así que se limpia solo. `reopenSession` no toca
 *    `session.groups` en absoluto, así que la elección del humano sobrevive
 *    sin código adicional — igual que el resto de las ediciones de grupo
 *    (nota de cabecera del spec, ADR-038 §2).
 */

import {
  alphanumericKey,
  CancelledError,
  ConflictReason,
  DetectionSource,
  GENDER_LEXICON,
  isUserEntityType,
  maskByCharacters,
  normalizeEntityValue,
  EngineDisposedError,
  EngineEvents,
  type EntityTypeId,
  EngineId,
  EngineNotInitializedError,
  EntityType,
  EventChannel,
  InvalidInputError,
  HIDDEN_LAYER_FUSION_MAX_AREA_RATIO,
  HIDDEN_LAYER_FUSION_MIN_OVERLAP,
  MAX_EDIT_CHECKPOINTS,
  ReplacementMode,
  synthesize,
  type BoundingBox,
  type Conflict,
  type ConflictCandidate,
  type ConflictResolveRequested,
  type DocumentClosed,
  type EditPreview,
  type EditPreviewGroup,
  type EditPreviewRequest,
  type EngineContext,
  type EntityFound,
  type EntityGroup,
  type GroupMergeRequested,
  type GroupRemoveRequested,
  type GroupSplitRequested,
  type GroupUpdateRequested,
  type IEngine,
  type IEventBus,
  type NerFinished,
  type Occurrence,
  type OccurrenceRef,
  type PersonGender,
  type RegexFinished,
  type ReplacementPreviews,
  type Rule,
  type RuleCreated,
  type RuleDeleted,
  type RuleUpdated,
  type Unsubscribe,
  type UserEntityTypeDefinition,
  type UserEntityTypeId,
} from "@anonly/shared";

import { inferPersonGender } from "./gender.js";
import { GroupingGroupNotFoundError, GroupingInvalidPatchError } from "./grouping.errors.js";
import type {
  DropOccurrencesFilter,
  GroupingEngineSnapshot,
  ReopenSessionOptions,
} from "./grouping.types.js";
import { assignInitialsValues, buildInitials } from "./initials.js";
import {
  buildPlaceholderLadder,
  buildPlaceholderValue,
  maskFormatFallback,
  type LabelContext,
  type PlaceholderValueInput,
} from "./labels.js";
import { levenshteinNormalizedAtLeast } from "./levenshtein.js";
import { comparisonWords, hasSuggestionShape } from "./suggestions.js";
import { validateUserEntityType } from "./user-types.js";

const DEFAULT_SIMILARITY_THRESHOLD = 0.88;

/*
 * ADR-094 §2: piso de la banda de sugerencia. Una ocurrencia de NER entre
 * este valor y el `confidenceThreshold` se sugiere apagada; por debajo se
 * sigue descartando, porque ahí el modelo no duda — adivina.
 *
 * **El número no está medido, y hay que decirlo.** No hay dataset de
 * referencia con el cual ver cuántas sugerencias produce cada valor; se
 * calibra en el evaluador de recall/precisión cuando exista. Va como
 * constante nombrada justamente para que se pueda encontrar y mover.
 */
const MIN_SUGGESTION_CONFIDENCE = 0.5;

/**
 * ADR-274 §2: parte del área de una duda del OCR que una detección segura de la
 * capa invisible tiene que cubrir para reemplazarla. Con menos, la duda sigue
 * su camino: «Juan» en la capa no borra «Juan Pérez Etcheverry». Con el mismo
 * valor no se mide: es el mismo dato aunque las cajas estén corridas.
 */
const HIDDEN_LAYER_DOUBT_MIN_COVERAGE = 0.9;

/**
 * ADR-171 §3: sentinel de `SessionOccurrenceRecord.groupId` para una
 * ocurrencia suprimida (paso 0 de Matching) — nunca se agrupa, así que no
 * tiene un `groupId` real. `session.groups.get(SUPPRESSED_GROUP_ID)` da
 * siempre `undefined`, exactamente como un `groupId` de un grupo eliminado
 * (mismo patrón ya aceptado por `applyGroupRemove`, que deja `groupId`
 * huérfanos en `recordedOccurrences` a propósito — caso 48 punto 5). Un
 * `crypto.randomUUID()` real nunca produce `""`. Por eso `session.groups.has(rec.groupId)`
 * (el criterio de "registro vivo", ADR-177 §1) ya cubre los dos sentinels
 * sin distinguirlos: ni un `groupId` de grupo eliminado ni `""` están en
 * `session.groups`.
 */
const SUPPRESSED_GROUP_ID = "";

/** ADR-073 §1: los tres tipos cuyo valor es texto libre. */
const FUZZY_MATCHING_TYPES: ReadonlySet<EntityTypeId> = new Set([
  EntityType.Person,
  EntityType.Organization,
  EntityType.Address,
]);

/**
 * ADR-170 §2: bus mudo para el "ctx" del simulacro de `previewEdit` — la
 * copia descartable de la sesión corre exactamente el mismo código de
 * mutación que el pedido real, pero con este bus en vez del real no emite
 * nada observable. `on`/`once` devuelven un `Unsubscribe` no-op porque nada
 * dentro del simulacro se suscribe, pero la forma tiene que ser válida.
 */
const NOOP_BUS: IEventBus = {
  on: () => () => {},
  once: () => () => {},
  off: () => {},
  emit: () => {},
  emitAsync: () => Promise.resolve(),
};

const PATCH_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  "type", // ADR-082 §1
  "replacementMode",
  "replacementValue",
  "enabled",
  "canonicalValue",
  "personGender",
]);

/** Info de "quién detectó primero" un alias — para poblar `ConflictCandidate`. */
interface AliasSourceInfo {
  readonly source: DetectionSource;
  readonly entityType: EntityTypeId;
  readonly confidence: number;
}

/**
 * Estado mutable interno de un grupo. Solo `toPublicGroup()` produce la
 * copia inmutable expuesta (`EntityGroup`, Code_Standards.md §6 aplica a
 * datos PÚBLICOS; este tipo es privado del motor).
 */
interface InternalGroup {
  id: string;
  type: EntityTypeId;
  canonicalValue: string;
  members: OccurrenceRef[];
  replacementMode: ReplacementMode;
  replacementValue: string;
  indexInType: number;
  enabled: boolean;
  /** ADR-094 §4: el detector lo sugirió sin estar seguro. Ver `resolveDoubt`. */
  needsReview: boolean;
  aliases: string[];
  /** Solo relevante para type === Person; ausente = sin determinar (ADR-060 §2). */
  personGender?: PersonGender;
  createdAt: number;
  updatedAt: number;
  // Bookkeeping interno (nunca expuesto):
  readonly normalizedValues: Set<string>;
  readonly aliasFrequency: Map<string, number>;
  readonly aliasFirstSeen: Map<string, AliasSourceInfo>;
  /**
   * ADR-069 §5: la elección del humano (incluido "neutral", que borra
   * `personGender` sin dejar rastro público) tiene que distinguirse de "todavía
   * no se infirió" para que ninguna inferencia posterior la pise. Nunca sale de
   * este motor — mismo criterio que `normalizedValues`/`aliasFrequency`.
   */
  personGenderUserSet: boolean;
  /**
   * ADR-085 §1(a): los tipos de detector que este grupo acepta. Arranca con el
   * tipo de la ocurrencia que lo creó y gana el tipo nuevo en cada
   * reclasificación, de modo que una ocurrencia futura que el detector siga
   * emitiendo con el tipo viejo **caiga igual en el grupo corregido** en vez
   * de crear uno paralelo (escenario B de ADR-082, Consecuencias).
   *
   * Bookkeeping interno, nunca expuesto — mismo criterio que
   * `normalizedValues`/`aliasFrequency`. No guarda ningún valor del documento:
   * solo tipos.
   */
  readonly absorbedTypes: Set<EntityTypeId>;
  /**
   * ADR-076 §1: el `replacementValue` lo escribió el usuario. Ningún
   * recálculo automático lo pisa (§3) — el corte es si el `replacementMode`
   * efectivo cambió, no si el disparador fue "automático" o "manual". Mismo
   * patrón que `personGenderUserSet` y por el mismo motivo: sin este flag, un
   * valor escrito a mano es indistinguible de uno calculado. Nunca sale de
   * este motor.
   */
  replacementValueUserSet: boolean;
  /**
   * ADR-274 §2: el usuario decidió algo sobre este grupo (lo editó, lo fusionó,
   * lo dividió o le resolvió un conflicto), así que la contención que mira al
   * final no le saca ocurrencias. Nunca sale de este motor.
   */
  userDecided: boolean;
  /**
   * ADR-224 §2: el `formatId` del primer miembro, en orden documental, que salió
   * de un formato del tipo del detector igual al tipo actual del grupo. Lo
   * recalcula `refreshFormatId` donde cambian los miembros o el tipo.
   */
  formatId?: string;
  /**
   * ADR-251 §3: el último `replacementPreviews.initials` que salió en un
   * `ENTITY_GROUP_CREATED`/`ENTITY_GROUP_UPDATED` de este grupo. `syncInitials`
   * lo compara contra el valor actual para avisar a los grupos `Person` cuyo
   * número de choque cambió sin que nadie los tocara. Nunca sale de este motor.
   */
  initialsPreview: string;
}

/**
 * ADR-224 §2 / ADR-219: lo que las funciones puras necesitan para resolver un
 * grupo: la semilla de la sesión, el país (tabla de etiquetas y sintetizador) y
 * las definiciones de los tipos propios.
 */
interface GroupEnv extends LabelContext {
  readonly seed: string;
  /**
   * ADR-251 §3: las iniciales de una persona con el número de choque (`M.F. 2`)
   * calculado entre TODOS los grupos `Person` de la sesión; `""` si no tiene
   * ninguna letra; `undefined` si el grupo no es de la sesión.
   */
  readonly initialsOf: (groupId: string) => string | undefined;
}

/**
 * ADR-251 §3: los valores de iniciales de la sesión, con lo que hace falta para
 * saber si siguen valiendo. Se valida contra los grupos `Person` al leerlos
 * (mismo orden, mismo `canonicalValue`, mismo `indexInType`), así un cambio que
 * ningún call site avisó nunca da un valor viejo.
 */
interface InitialsCache {
  readonly ids: ReadonlyArray<string>;
  readonly canonicalValues: ReadonlyArray<string>;
  readonly indexes: ReadonlyArray<number>;
  /** `buildInitials` de cada `canonicalValue` actual: el recálculo no lo repite. */
  readonly byCanonicalValue: ReadonlyMap<string, string>;
  readonly values: ReadonlyMap<string, string>;
}

/** Copia liviana de los campos de `Occurrence` necesarios para matching/conflictos, indexada por sesión. */
interface SessionOccurrenceRecord {
  readonly occurrenceId: string;
  /**
   * El tipo que produjo el DETECTOR, no el del grupo (ADR-082 §3). Una
   * reclasificación del usuario no lo toca: este campo se compara contra lo
   * que el detector vuelve a emitir en un `reanalyze`.
   */
  readonly entityType: EntityTypeId;
  readonly source: DetectionSource;
  readonly confidence: number;
  readonly value: string;
  readonly normalizedValue: string;
  readonly bbox: BoundingBox;
  /**
   * ADR-107: la descomposición por renglón (ADR-074 §1), para que el
   * solapamiento se mida sobre los pedazos REALES y no sobre la envolvente.
   * La envolvente de una entidad partida abarca el bloque de texto entero, y
   * medida contra ella una sola entidad levantaba tres conflictos falsos.
   * Ausente ≡ `[bbox]`.
   */
  readonly fragments?: ReadonlyArray<BoundingBox>;
  readonly pageIndex: number;
  /** ADR-029: formato de máscara del patrón que matcheó (ausente en NER). */
  readonly maskFormat?: string;
  /** ADR-222 §2 / ADR-224 §2: el formato que matcheó; ausente fuera de Regex. */
  readonly formatId?: string;
  readonly formatOrigin?: "base" | "user";
  /**
   * ADR-245 §4: la ocurrencia salió de la capa invisible de un escaneo. Solo lo
   * lee la fusión de las dos fuentes de `finishSession`; no se copia a
   * `OccurrenceRef`.
   */
  readonly fromHiddenLayer?: true;
  /**
   * ADR-274 §2: la ocurrencia tal como llegó. Si sale por contenida, es lo que
   * vuelve a entrar cuando se va la que la contenía.
   */
  readonly occurrence: Occurrence;
  groupId: string;
}

/**
 * Una corrección de tipo del usuario (ADR-085). Guarda además el tipo que el
 * DETECTOR le había dado al valor: sin eso, el pase difuso del lookup corre
 * sobre todas las claves del mapa sin importar de qué tipo eran, y una
 * corrección registrada sobre un valor estructurado (un teléfono, un CUIT)
 * queda expuesta al difuso de un `Person`/`Organization`/`Address` entrante.
 * Hoy no es alcanzable con datos plausibles —un nombre no se parece a una
 * cadena de dígitos— pero el razonamiento de ADR-085 §3 asume que el guard es
 * simétrico, y sin este campo no lo era.
 */
interface TypeCorrection {
  readonly correctedType: EntityTypeId;
  readonly detectorType: EntityTypeId;
}

/**
 * ADR-176 §3: qué le pasó a una ocurrencia `source: Manual` — el registro
 * que la absorbió (la suya propia si se agrupó; el que ya estaba si el
 * dedup la descartó; el contenedor si quedó contenida, ADR-117) o el
 * conflicto que la retiene (quedó retenida, o el dedup la descartó contra
 * una retenida pendiente). Sin entrada = suprimida (ADR-171) — "nada".
 */
type ManualOutcomeAnnotation =
  | { readonly kind: "record"; readonly occurrenceId: string }
  | { readonly kind: "conflict"; readonly conflictId: string };

interface Session {
  readonly documentId: string;
  readonly groups: Map<string, InternalGroup>;
  /** ADR-184: derived candidate index; omitted from snapshots and checkpoints. */
  candidateIndex: GroupCandidateIndex | undefined;
  /** ADR-251 §3: derivado como `candidateIndex`; no sale en el snapshot ni viaja en una copia. */
  initialsCache: InitialsCache | undefined;
  /** ADR-251 §3: se recalculó el caché desde el último `syncInitials`. */
  initialsDirty: boolean;
  readonly nextIndexByType: Map<EntityTypeId, number>;
  rules: Rule[];
  readonly conflicts: Map<string, Conflict>;
  readonly recordedOccurrences: SessionOccurrenceRecord[];
  /**
   * Índice derivado de `recordedOccurrences`, como `candidateIndex`: no sale en
   * el snapshot ni viaja en una copia. `recordOccurrence` lo actualiza; todo lo
   * que saca un registro o le cambia el `groupId` lo invalida.
   */
  recordIndex: RecordIndex | undefined;
  /**
   * ADR-085 §1(b): `normalizedValue` → tipo con el que el usuario corrigió ese
   * valor. Se consulta **solo en `createGroup`** (único call site, alcanzable
   * solo cuando `findMatchingGroup` no encontró nada), o sea una vez por grupo
   * creado y no por ocurrencia.
   *
   * Es lo único que cubre el escenario C de ADR-082: si un `reanalyze` borra
   * el grupo corregido —`dropOccurrences({ source: NER })` lo hace al apagar
   * NER—, `absorbedTypes` se va con él y esto es lo que hace que el grupo
   * recreado nazca con el tipo corregido.
   *
   * RAM y por documento: muere con la sesión (`closeSession`) y sobrevive a
   * `reopenSession`, igual que los grupos y las ediciones del usuario. **No se
   * persiste** (`08_Security_Model.md` §10.2: nunca contenido del documento
   * fuera de RAM).
   */
  readonly typeCorrections: Map<string, TypeCorrection>;
  /**
   * ADR-171 §2/§3: valores normalizados (`Occurrence.normalizedValue`, o sea
   * ya pasados por `normalizeEntityValue`) que el usuario eliminó por
   * `GROUP_REMOVE_REQUESTED` — SIN tipo: se suprime el valor, no el par
   * valor+tipo. Se consulta en el paso 0 de Matching, después del dedup por
   * identidad y antes de cualquier agrupación, para **toda** fuente
   * (incluida `Manual`). Mismo patrón que `typeCorrections`: RAM, por
   * documento, nunca se persiste (`08_Security_Model.md` §10.2). Sobrevive a
   * `reopenSession` (no se toca), muere en `closeSession` y **no** sale en
   * `GroupingEngineSnapshot` (mismo criterio que `typeCorrections`, ADR-085
   * §8).
   */
  readonly removedValues: Set<string>;
  /**
   * ADR-174 §1: ocurrencias `source: Manual` que perdieron una superposición
   * contra otra de otro tipo y quedaron retenidas — indexadas por el `id`
   * del `Conflict` (`heldManual: true`) que las señala. `applyConflictResolve`
   * las consulta por `winner`: `"manual"` las agrupa (`groupOccurrence`) y
   * `"detected"` las descarta. El dedup por identidad (`isDuplicateIdentity`)
   * también las consulta mientras siguen acá, para que una re-emisión de la
   * misma ocurrencia no cree un segundo conflicto mientras el primero sigue
   * sin resolver. La entrada se borra al resolver, por cualquiera de los dos
   * caminos (ADR-174 §3). Sobrevive a `reopenSession` (no se toca) y a los
   * puntos de restauración de ADR-172 (viaja en `cloneSession`, caso 58);
   * muere en `closeSession`.
   */
  readonly heldManualOccurrences: Map<string, Occurrence>;
  /**
   * ADR-178 §1/§3: ocurrencias `source: Manual` que cayeron contenidas
   * (ADR-117) en un registro VIVO (ADR-177 §1), indexadas por el
   * `occurrenceId` del CONTENEDOR. No se registran en `recordedOccurrences`
   * ni forman grupo — la tinta ya la tapa el contenedor —, así que
   * `manualOutcome` sigue apuntando al contenedor (ADR-176 §3, sin cambios).
   * Cuando el contenedor deja de estar vivo (`applyGroupRemove`,
   * `dropOccurrences`), sus entradas se sacan del Map y se re-procesan por
   * `processOccurrence` como si llegaran en ese momento (ADR-178 §2): nunca
   * se pierden en silencio. Mismo tratamiento de vida que
   * `heldManualOccurrences`: viaja en los puntos de restauración
   * (`cloneSession`), sobrevive a `reopenSession`, muere en `closeSession`,
   * no sale en el snapshot. Los arrays NUNCA se mutan en el lugar (siempre
   * se reemplazan con `.set`), así que una copia superficial del Map basta.
   */
  readonly containedManualOccurrences: Map<string, Occurrence[]>;
  /**
   * ADR-176 §3: qué registro absorbió cada ocurrencia `source: Manual`
   * procesada desde el último `reopenSession`, indexada por su propio
   * `occurrenceId`. Se resuelve al LEER (`manualOutcome`), nunca al
   * escribir: una fusión o división posterior que reapunta `groupId` (de un
   * `SessionOccurrenceRecord` o de un `Conflict`) ya es visible a través de
   * la referencia guardada acá, sin que este mapa tenga que actualizarse.
   * Se vacía en `reopenSession` y muere con la sesión en `closeSession`; no
   * sale en el snapshot y no entra en los puntos de restauración
   * (`cloneSession` siempre la arranca vacía) — dura lo que dura un
   * agregado.
   */
  readonly manualOutcomes: Map<string, ManualOutcomeAnnotation>;
  /**
   * ADR-245 §4: ocurrencias con `fromHiddenLayer` que llegaron y esperan a
   * `finishSession`, en orden de llegada. Ahí se funden con las del OCR y las
   * que quedan siguen el camino de siempre. Viaja en los puntos de restauración
   * (`cloneSession` copia el array), `dropOccurrences` se lleva las de sus
   * páginas, sobrevive a `reopenSession` (se vacía al finalizar) y muere con la
   * sesión; no sale en el snapshot.
   */
  pendingHiddenLayer: Occurrence[];
  /**
   * ADR-274 §1: las dudas de NER (bajo `confidenceThreshold`) que esperan a
   * `finishSession`, indexadas por identidad (`identityKey`) para no guardar
   * una repetida. Viaja en los puntos de restauración, `dropOccurrences` se
   * lleva las que alcanza su filtro, sobrevive a `reopenSession` (se vacía al
   * finalizar) y muere con la sesión; no sale en el snapshot.
   */
  pendingDoubts: Map<string, Occurrence>;
  /**
   * ADR-274 §2.2: las dudas descartadas por estar tapadas, indexadas por el
   * `occurrenceId` de lo que las tapaba: si ese registro se va, vuelven a
   * `pendingDoubts`. Mismo tratamiento de vida que ellas. Los arrays nunca se
   * mutan en el lugar, así que una copia superficial del Map basta.
   */
  readonly coveredDoubts: Map<string, ReadonlyArray<Occurrence>>;
  /**
   * ADR-274 §2: las que salieron de su grupo por contenidas y las que descartó
   * la fusión de la capa, indexadas por el `occurrenceId` de la que quedó: si
   * `dropOccurrences` saca esa, vuelven a entrar. Mismo tratamiento de vida que
   * `coveredDoubts`.
   */
  readonly released: Map<string, ReadonlyArray<Occurrence>>;
  readonly seed: string;
  /**
   * ADR-219 §5 / ADR-225 §6: los tipos propios del documento, en orden de
   * creación. Se reemplaza el array entero en cada cambio (nunca se muta en el
   * lugar), así que `cloneSession` comparte la referencia. Viaja en los puntos
   * de restauración, sobrevive a `reopenSession` y muere con la sesión.
   */
  sessionTypes: ReadonlyArray<UserEntityTypeDefinition>;
  /**
   * ADR-191 §2: `id` del próximo grupo que cree una división. La división real
   * lo consume y reserva otro; el simulacro de `previewEdit` y los checkpoints
   * lo heredan por `cloneSession`, así que vista previa y pedido real coinciden.
   */
  reservedSplitGroupId: string;
  readonly startedAt: number;
  regexFinished: boolean;
  nerFinished: boolean;
  finished: boolean;
}

/** Los registros por grupo y por página, cada lista en el orden de `recordedOccurrences`. */
interface RecordIndex {
  readonly byGroup: Map<string, SessionOccurrenceRecord[]>;
  readonly byPage: Map<number, SessionOccurrenceRecord[]>;
}

const NO_RECORDS: ReadonlyArray<SessionOccurrenceRecord> = [];

function addToRecordIndex(index: RecordIndex, rec: SessionOccurrenceRecord): void {
  const group = index.byGroup.get(rec.groupId);
  if (group) group.push(rec);
  else index.byGroup.set(rec.groupId, [rec]);
  const page = index.byPage.get(rec.pageIndex);
  if (page) page.push(rec);
  else index.byPage.set(rec.pageIndex, [rec]);
}

function getRecordIndex(session: Session): RecordIndex {
  if (session.recordIndex === undefined) {
    const index: RecordIndex = { byGroup: new Map(), byPage: new Map() };
    for (const rec of session.recordedOccurrences) addToRecordIndex(index, rec);
    session.recordIndex = index;
  }
  return session.recordIndex;
}

function recordsOfGroup(session: Session, groupId: string): ReadonlyArray<SessionOccurrenceRecord> {
  return getRecordIndex(session).byGroup.get(groupId) ?? NO_RECORDS;
}

function recordsOnPage(
  session: Session,
  pageIndex: number,
): ReadonlyArray<SessionOccurrenceRecord> {
  return getRecordIndex(session).byPage.get(pageIndex) ?? NO_RECORDS;
}

interface IndexedAlias {
  readonly groupId: string;
  readonly value: string;
  readonly groupOrder: number;
  readonly aliasOrder: number;
  readonly trigrams: ReadonlyMap<string, number>;
}

/** Per-session exact and multiset-trigram lookup. All ordering mirrors Map/Set insertion order. */
class GroupCandidateIndex {
  readonly exact = new Map<string, IndexedAlias[]>();
  readonly byLength = new Map<number, IndexedAlias[]>();
  readonly postings = new Map<number, Map<string, IndexedAlias[]>>();
  readonly trigramFrequency = new Map<number, Map<string, number>>();
  readonly groupOrders = new Map<string, number>();
  readonly aliasOrders = new Map<string, Map<string, number>>();
  // O-4: aliases de CADA grupo, en aliasOrder (siempre se agregan, nunca se
  // saca uno solo — la única baja es invalidar el índice entero, ver los
  // call sites que ponen `session.candidateIndex = undefined`). Junto con
  // `groupOrders` (Map, conserva el orden de PRIMERA aparición de cada
  // grupo) alcanza para reconstruir el orden (groupOrder, aliasOrder) del
  // fallback de `fuzzyCandidates` sin sort — ver su comentario.
  private readonly aliasesByGroup = new Map<string, IndexedAlias[]>();

  constructor(groups: ReadonlyMap<string, InternalGroup>) {
    let groupOrder = 0;
    for (const group of groups.values()) {
      this.groupOrders.set(group.id, groupOrder++);
      const aliasOrders = new Map<string, number>();
      this.aliasOrders.set(group.id, aliasOrders);
      let aliasOrder = 0;
      for (const value of group.normalizedValues) {
        aliasOrders.set(value, aliasOrder++);
        this.addAlias(group.id, value);
      }
    }
  }

  addGroup(group: InternalGroup): void {
    const groupOrder = this.groupOrders.size;
    this.groupOrders.set(group.id, groupOrder);
    const aliasOrders = new Map<string, number>();
    this.aliasOrders.set(group.id, aliasOrders);
    for (const value of group.normalizedValues) {
      aliasOrders.set(value, aliasOrders.size);
      this.addAlias(group.id, value);
    }
  }

  addAlias(groupId: string, value: string): void {
    const groupOrder = this.groupOrders.get(groupId);
    if (groupOrder === undefined) return;
    let aliasOrders = this.aliasOrders.get(groupId);
    if (!aliasOrders) {
      aliasOrders = new Map();
      this.aliasOrders.set(groupId, aliasOrders);
    }
    if (!aliasOrders.has(value)) aliasOrders.set(value, aliasOrders.size);
    const aliasOrder = aliasOrders.get(value);
    if (aliasOrder === undefined) return;
    const trigrams = countTrigrams(value);
    const entry: IndexedAlias = { groupId, value, groupOrder, aliasOrder, trigrams };
    const groupAliases = this.aliasesByGroup.get(groupId) ?? [];
    groupAliases.push(entry);
    this.aliasesByGroup.set(groupId, groupAliases);
    const exactEntries = this.exact.get(value) ?? [];
    exactEntries.push(entry);
    this.exact.set(value, exactEntries);
    const bucket = this.byLength.get(value.length) ?? [];
    bucket.push(entry);
    this.byLength.set(value.length, bucket);
    const bucketPostings = this.postings.get(value.length) ?? new Map<string, IndexedAlias[]>();
    const frequencies = this.trigramFrequency.get(value.length) ?? new Map<string, number>();
    for (const [trigram] of trigrams) {
      const posting = bucketPostings.get(trigram) ?? [];
      posting.push(entry);
      bucketPostings.set(trigram, posting);
      frequencies.set(trigram, (frequencies.get(trigram) ?? 0) + 1);
    }
    this.postings.set(value.length, bucketPostings);
    this.trigramFrequency.set(value.length, frequencies);
  }

  fuzzyCandidates(query: string, threshold: number): ReadonlyArray<IndexedAlias> {
    if (query.length < 3 || !Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) {
      // O-4: O(N) en vez de aplanar `byLength` (que mezcla el orden de
      // longitudes) y ordenar — mismo resultado y mismo orden
      // (groupOrder, aliasOrder) porque `groupOrders` (Map) conserva el
      // orden de PRIMERA aparición de cada grupo y `aliasesByGroup` conserva
      // el aliasOrder dentro de cada grupo (se agrega, nunca se saca un
      // alias suelto — la única baja es invalidar el índice entero). Un
      // `sort()` acá era O(N log N) por cada ocurrencia de query corto,
      // contra O(N) antes de que este índice existiera (ADR-184).
      const ordered: IndexedAlias[] = [];
      for (const groupId of this.groupOrders.keys()) {
        const groupAliases = this.aliasesByGroup.get(groupId);
        if (groupAliases === undefined) continue;
        for (const entry of groupAliases) ordered.push(entry);
      }
      return ordered;
    }
    const queryTrigrams = countTrigrams(query);
    const matching = new Map<IndexedAlias, number>();
    const candidates = new Set<IndexedAlias>();
    for (const [length, bucket] of this.byLength) {
      const denominator = Math.max(query.length, length);
      const radius = maxAcceptedDistance(denominator, threshold);
      if (radius === undefined || Math.abs(query.length - length) > radius) continue;
      const minimum = Math.max(0, Math.max(query.length - 2, length - 2) - 3 * radius);
      if (minimum === 0) {
        for (const entry of bucket) candidates.add(entry);
        continue;
      }
      const frequencies = this.trigramFrequency.get(length);
      const postings = this.postings.get(length);
      if (!frequencies || !postings) {
        for (const entry of bucket) candidates.add(entry);
        continue;
      }
      const frequent = new Set<string>();
      let omittedUpperBound = 0;
      for (const [trigram, count] of queryTrigrams) {
        if ((frequencies.get(trigram) ?? 0) / bucket.length > 0.2) {
          frequent.add(trigram);
          omittedUpperBound += count;
        }
      }
      const required = minimum - omittedUpperBound;
      if (required <= 0) {
        for (const entry of bucket) candidates.add(entry);
        continue;
      }
      for (const [trigram, queryCount] of queryTrigrams) {
        if (frequent.has(trigram)) continue;
        for (const entry of postings.get(trigram) ?? []) {
          const shared = Math.min(queryCount, entry.trigrams.get(trigram) ?? 0);
          matching.set(entry, (matching.get(entry) ?? 0) + shared);
          if ((matching.get(entry) ?? 0) >= required) candidates.add(entry);
        }
      }
    }
    return [...candidates].sort(
      (left, right) => left.groupOrder - right.groupOrder || left.aliasOrder - right.aliasOrder,
    );
  }
}

function countTrigrams(value: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 0; i + 3 <= value.length; i += 1) {
    const trigram = value.slice(i, i + 3);
    counts.set(trigram, (counts.get(trigram) ?? 0) + 1);
  }
  return counts;
}

/** Necessary multiset-trigram condition from ADR-184, kept internal to this module. */
export function passesNecessaryTrigramCondition(
  query: string,
  candidate: string,
  threshold: number,
): boolean {
  if (
    query.length < 3 ||
    candidate.length < 3 ||
    !Number.isFinite(threshold) ||
    threshold <= 0 ||
    threshold >= 1
  ) {
    return true;
  }
  const denominator = Math.max(query.length, candidate.length);
  const radius = maxAcceptedDistance(denominator, threshold);
  if (radius === undefined || Math.abs(query.length - candidate.length) > radius) return false;
  const floor = Math.max(0, Math.max(query.length - 2, candidate.length - 2) - 3 * radius);
  let common = 0;
  const candidateTrigrams = countTrigrams(candidate);
  for (const [trigram, queryCount] of countTrigrams(query)) {
    common += Math.min(queryCount, candidateTrigrams.get(trigram) ?? 0);
  }
  return common >= floor;
}

function maxAcceptedDistance(length: number, threshold: number): number | undefined {
  if (length <= 0) return undefined;
  let distance = Math.min(length, Math.ceil((1 - threshold) * length) + 1);
  while (distance >= 0 && 1 - distance / length < threshold) distance -= 1;
  return distance < 0 ? undefined : distance;
}

/**
 * ADR-172 §1: "copia estructural" — lo inmutable se comparte entre copias,
 * lo mutable se copia. Un `OccurrenceRef`/`Conflict`/`Rule` nunca se muta en
 * el lugar en este motor (siempre se reemplaza por una referencia nueva), así
 * que compartirlos entre la sesión original y la copia es seguro. Lo que sí
 * se muta en el lugar —los `Set`/`Map` de bookkeeping de un `InternalGroup`,
 * el array `members`, y `SessionOccurrenceRecord.groupId`— necesita una
 * instancia propia por copia.
 */
function cloneInternalGroup(group: InternalGroup): InternalGroup {
  return {
    ...group,
    members: [...group.members],
    aliases: [...group.aliases],
    normalizedValues: new Set(group.normalizedValues),
    aliasFrequency: new Map(group.aliasFrequency),
    aliasFirstSeen: new Map(group.aliasFirstSeen),
    absorbedTypes: new Set(group.absorbedTypes),
  };
}

/** ADR-191 §3: un conflicto "cambió" si difiere en cualquiera de estos campos. */
function conflictChanged(a: Conflict, b: Conflict): boolean {
  return (
    a.groupId !== b.groupId ||
    a.resolved !== b.resolved ||
    a.resolvedType !== b.resolvedType ||
    a.heldManual !== b.heldManual ||
    JSON.stringify(a.candidates) !== JSON.stringify(b.candidates)
  );
}

/**
 * ADR-170 §2 / ADR-172 §1: la misma función de copia para el simulacro de
 * `previewEdit` y para los puntos de restauración de `createCheckpoint`. Una
 * copia por documento; no clona otras sesiones.
 */
function cloneSession(session: Session): Session {
  const groups = new Map<string, InternalGroup>();
  for (const [id, group] of session.groups) groups.set(id, cloneInternalGroup(group));
  return {
    documentId: session.documentId,
    groups,
    candidateIndex: undefined,
    // ADR-251 §3: derivado, se rearma al primer uso de la copia.
    initialsCache: undefined,
    initialsDirty: false,
    nextIndexByType: new Map(session.nextIndexByType),
    rules: [...session.rules],
    conflicts: new Map(session.conflicts),
    // SessionOccurrenceRecord.groupId se muta en el lugar (fusión, división):
    // cada registro necesita su propia copia, no solo el array contenedor.
    recordedOccurrences: session.recordedOccurrences.map((rec) => ({ ...rec })),
    recordIndex: undefined,
    typeCorrections: new Map(session.typeCorrections),
    removedValues: new Set(session.removedValues),
    // ADR-174 §1/ADR-172 §1 (caso 58): las ocurrencias en sí son inmutables
    // (`Occurrence`, nunca se muta en el lugar), así que una copia superficial
    // del Map alcanza — mismo criterio que `typeCorrections`.
    heldManualOccurrences: new Map(session.heldManualOccurrences),
    // ADR-178 §3: mismo criterio que heldManualOccurrences -- viaja en los
    // puntos de restauración. Copia superficial: los arrays nunca se mutan
    // en el lugar (ver el comentario del campo en `Session`).
    containedManualOccurrences: new Map(session.containedManualOccurrences),
    // ADR-176 §3: nunca viaja en una copia — ni al simulacro de `previewEdit`
    // ni a un punto de restauración. "Dura lo que dura un agregado", así que
    // toda copia arranca vacía; `restoreCheckpoint` reemplaza la sesión
    // entera por esta copia, y una anotación vieja sería, en el mejor caso,
    // basura (el agregado que la escribió ya devolvió su resultado) y en el
    // peor, un grupo/conflicto que el punto restaurado no tiene más.
    manualOutcomes: new Map(),
    // ADR-245 §4: las ocurrencias de la capa guardadas viajan en la copia;
    // las `Occurrence` son inmutables, así que alcanza copiar el array.
    pendingHiddenLayer: [...session.pendingHiddenLayer],
    // ADR-274 §1: igual que las de la capa; `Occurrence` es inmutable.
    pendingDoubts: new Map(session.pendingDoubts),
    coveredDoubts: new Map(session.coveredDoubts),
    released: new Map(session.released),
    seed: session.seed,
    // ADR-225 §6: las definiciones de los tipos de la sesión viajan en la
    // copia; el array nunca se muta en el lugar, así que se comparte.
    sessionTypes: session.sessionTypes,
    reservedSplitGroupId: session.reservedSplitGroupId,
    startedAt: session.startedAt,
    regexFinished: session.regexFinished,
    nerFinished: session.nerFinished,
    finished: session.finished,
  };
}

/**
 * ADR-170 §1: `replacementPreviews[modo]` para `placeholder`/`mask`/
 * `synthetic` es EXACTAMENTE lo que `computeReplacementValue` produciría con
 * ese modo sobre el grupo en su estado actual — se llama directo a las
 * mismas funciones puras (`buildPlaceholderValue`, `synthesize`, el
 * `maskFormat` ya resuelto) en vez de mutar una copia del grupo por modo.
 * `redact` no tiene entrada (`Contracts.md` §5: su valor es siempre `""`).
 * Ignora `replacementValueUserSet` a propósito: no es un parámetro de esta
 * función, así que no hay forma de que lo mire.
 */
function computeReplacementPreviews(
  group: PlaceholderValueInput & Pick<EntityGroup, "id" | "canonicalValue">,
  env: GroupEnv,
  maskFormat: string,
): ReplacementPreviews {
  const userType = isUserEntityType(group.type);
  return {
    placeholder: buildPlaceholderValue(group, env),
    // ADR-219 §3: un tipo propio enmascara por caracteres, sin mirar `maskFormat`.
    mask: userType ? maskByCharacters(group.canonicalValue) : maskFormat,
    // ADR-219 §3: un tipo propio nunca llega al sintetizador; su vista es "".
    synthetic: isUserEntityType(group.type)
      ? ""
      : synthesize({
          type: group.type,
          groupId: group.id,
          seed: env.seed,
          indexInType: group.indexInType,
          // ADR-221 §4: el país activo elige el generador.
          country: env.country,
          ...(group.personGender !== undefined ? { personGender: group.personGender } : {}),
        }),
    // ADR-251 §1: "" fuera de `Person`.
    initials: initialsPreviewFor(group, env),
    placeholderLadder: buildPlaceholderLadder(group, env),
  };
}

/**
 * ADR-251: lo que valdría `replacementValue` en modo `initials`. `""` si el grupo
 * no es `Person`. Una persona sin ninguna letra no tiene de dónde sacar
 * iniciales y vale lo que `placeholder` (§2 paso 5), así el invariante de
 * ADR-170 §1 (`initials === replacementValue` en modo `initials`) se cumple
 * también ahí.
 */
function initialsPreviewFor(
  group: PlaceholderValueInput & Pick<EntityGroup, "id" | "canonicalValue">,
  env: GroupEnv,
): string {
  if (group.type !== EntityType.Person) return "";
  const initials = env.initialsOf(group.id) ?? buildInitials(group.canonicalValue);
  return initials !== "" ? initials : buildPlaceholderValue(group, env);
}

/**
 * ADR-170 §1: las claves de `EntityGroup` de las que depende
 * `replacementPreviews` — todas independientes del `replacementMode`/
 * `replacementValue` vigentes, que es justamente lo que las vistas previas
 * muestran para los OTROS modos. `members` cubre también "la escalera",
 * porque el nivel de abreviatura se elige por los bbox de los members.
 */
const PREVIEW_AFFECTING_KEYS: ReadonlySet<keyof EntityGroup> = new Set<keyof EntityGroup>([
  "type",
  "indexInType",
  "personGender",
  "members",
]);

/** Agrega `"replacementPreviews"` a `changed` si alguna clave presente lo afecta (ADR-170 §1). */
function addReplacementPreviewsIfAffected(
  changed: ReadonlyArray<keyof EntityGroup>,
): ReadonlyArray<keyof EntityGroup> {
  if (changed.includes("replacementPreviews")) return changed;
  return changed.some((key) => PREVIEW_AFFECTING_KEYS.has(key))
    ? [...changed, "replacementPreviews"]
    : changed;
}

function toPublicGroup(group: InternalGroup, env: GroupEnv, maskFormat: string): EntityGroup {
  return {
    id: group.id,
    type: group.type,
    canonicalValue: group.canonicalValue,
    members: [...group.members],
    replacementMode: group.replacementMode,
    replacementValue: group.replacementValue,
    indexInType: group.indexInType,
    enabled: group.enabled,
    needsReview: group.needsReview,
    aliases: [...group.aliases],
    // exactOptionalPropertyTypes: no asignar `undefined` explícito (mismo
    // patrón que maskFormat en recordOccurrence).
    ...(group.personGender !== undefined ? { personGender: group.personGender } : {}),
    // ADR-078 §1: el flag sale del motor porque su valor asociado NO delata
    // su procedencia — `[P1]` escrito a mano y `[P1]` calculado son
    // idénticos, así que sin esto la UI no puede pintar el indicador de
    // `UX_Guidelines.md` §3.3 ni ofrecer "restaurar valor calculado".
    // `personGenderUserSet` sigue interno por la razón inversa (ADR-078 §2).
    replacementValueUserSet: group.replacementValueUserSet,
    // ADR-170 §1: recalculado en el mismo punto que produce la copia pública
    // — es lo que hace que "cada vez que el motor emite ENTITY_GROUP_CREATED
    // o ENTITY_GROUP_UPDATED, el grupo sale con sus vistas previas al día".
    replacementPreviews: computeReplacementPreviews(group, env, maskFormat),
    // ADR-224 §2: ausente si ningún miembro salió de un formato del tipo del grupo.
    ...(group.formatId !== undefined ? { formatId: group.formatId } : {}),
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
  };
}

/**
 * ADR-170 §2: proyección de `EntityGroup` a `EditPreviewGroup` para
 * `previewEdit`. `asNew` marca la mitad nueva de un split (`groupId: null`
 * — "el grupo que la operación crearía"); en `type`/`merge` y en la mitad
 * ORIGINAL de un split, `groupId` es el `id` real del grupo existente.
 */
function toEditPreviewGroup(group: EntityGroup, asNew: boolean): EditPreviewGroup {
  return {
    groupId: asNew ? null : group.id,
    type: group.type,
    indexInType: group.indexInType,
    canonicalValue: group.canonicalValue,
    memberCount: group.members.length,
    replacementMode: group.replacementMode,
    replacementValue: group.replacementValue,
  };
}

/**
 * ADR-172 §1: qué claves de `EntityGroup` difieren entre dos proyecciones
 * públicas DEL MISMO `id` — usado por `restoreCheckpoint` para emitir
 * `ENTITY_GROUP_UPDATED` con `changes` exacto (caso 52). Comparación por
 * valor (`JSON.stringify`): todos los campos de `EntityGroup` son datos
 * planos (`string`/`number`/`boolean`/arrays y objetos anidados de esos), sin
 * funciones ni `Date`/`Set`/`Map`, así que la serialización es una prueba de
 * igualdad estructural válida acá — no se usa en ningún hot path (ADR-127 no
 * aplica: esto no es geometría).
 */
function diffEntityGroup(
  before: EntityGroup,
  after: EntityGroup,
): ReadonlyArray<keyof EntityGroup> {
  const keys: ReadonlyArray<keyof EntityGroup> = [
    "type",
    "canonicalValue",
    "members",
    "replacementMode",
    "replacementValue",
    "indexInType",
    "enabled",
    "aliases",
    "personGender",
    "replacementValueUserSet",
    "needsReview",
    "replacementPreviews",
    "formatId",
    "createdAt",
    "updatedAt",
  ];
  const changed: (keyof EntityGroup)[] = [];
  for (const key of keys) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changed.push(key);
  }
  return changed;
}

function toOccurrenceRef(occurrence: Occurrence): OccurrenceRef {
  return {
    occurrenceId: occurrence.id,
    // ADR-104: tal cual, sin normalizar — es lo que la UI muestra.
    value: occurrence.value,
    pageIndex: occurrence.pageIndex,
    bbox: occurrence.bbox,
    source: occurrence.source,
    // ADR-074 §1/§2: copiado tal cual, nunca `fragments: undefined` explícito
    // (exactOptionalPropertyTypes) — mismo patrón que personGender arriba.
    ...(occurrence.fragments !== undefined ? { fragments: occurrence.fragments } : {}),
    // ADR-105: la frase alrededor, tal cual — es lo que distingue apariciones
    // del mismo valor en el separador.
    ...(occurrence.context !== undefined ? { context: occurrence.context } : {}),
    // ADR-224 §2: propagación explícita, como `fragments`.
    ...(occurrence.formatId !== undefined ? { formatId: occurrence.formatId } : {}),
  };
}

function occurrenceAsCandidate(occurrence: Occurrence): ConflictCandidate {
  return {
    source: occurrence.source,
    entityType: occurrence.entityType,
    confidence: occurrence.confidence,
    value: occurrence.value,
    // ADR-222 §2: el formato del candidato, para que el panel lo nombre.
    ...(occurrence.formatId !== undefined ? { formatId: occurrence.formatId } : {}),
  };
}

/** Candidato del registro ya agrupado de un conflicto (ADR-222 §3: con su `formatId`). */
function recordAsCandidate(rec: SessionOccurrenceRecord): ConflictCandidate {
  return {
    source: rec.source,
    entityType: rec.entityType,
    confidence: rec.confidence,
    value: rec.value,
    ...(rec.formatId !== undefined ? { formatId: rec.formatId } : {}),
  };
}

function groupPrimaryCandidate(group: InternalGroup): ConflictCandidate {
  const info = group.aliasFirstSeen.get(group.canonicalValue);
  return {
    source: info?.source ?? DetectionSource.Manual,
    entityType: group.type,
    confidence: info?.confidence ?? 1,
    value: group.canonicalValue,
  };
}

/**
 * ADR-107: el mayor ratio entre los pedazos REALES de dos ocurrencias.
 *
 * `fragments ?? [bbox]` es la regla del contrato (`Contracts.md`, nota de
 * `fragments`; ADR-074 §1): la envolvente de una entidad partida por un salto
 * de renglón abarca el bloque de texto entero, así que medir contra ella hace
 * que una sola entidad choque con todas sus vecinas de esas dos líneas. Medido
 * sobre una pericia real: 3 conflictos falsos contra 0.
 *
 * Para el caso mayoritario —las dos de una sola línea— es literalmente el
 * cálculo de antes, porque `fragments` ausente ≡ `[bbox]`.
 */
function maxFragmentIntersectionRatio(
  aBbox: BoundingBox,
  aFragments: ReadonlyArray<BoundingBox> | undefined,
  bBbox: BoundingBox,
  bFragments: ReadonlyArray<BoundingBox> | undefined,
): number {
  let best = 0;
  for (const a of aFragments ?? [aBbox]) {
    for (const b of bFragments ?? [bBbox]) {
      const ratio = bboxIntersectionRatio(a, b);
      if (ratio > best) best = ratio;
    }
  }
  return best;
}

/** `a` cae entera adentro de `b`, con tolerancia de sub-punto. */
function bboxContains(outer: BoundingBox, inner: BoundingBox): boolean {
  const EPSILON = 0.01;
  return (
    inner.x >= outer.x - EPSILON &&
    inner.y >= outer.y - EPSILON &&
    inner.x + inner.width <= outer.x + outer.width + EPSILON &&
    inner.y + inner.height <= outer.y + outer.height + EPSILON
  );
}

/**
 * ADR-117: cada pedazo de `inner` cae adentro de **algún** pedazo de `outer`.
 *
 * Se mide sobre los fragmentos y no sobre la envolvente por la misma razón que
 * `maxFragmentIntersectionRatio` (ADR-107): la envolvente de una entidad
 * partida por un salto de renglón abarca el bloque de texto entero, y contra
 * ella cualquier vecina de esas dos líneas parecería "contenida".
 */
function fragmentsContain(
  outerBbox: BoundingBox,
  outerFragments: ReadonlyArray<BoundingBox> | undefined,
  innerBbox: BoundingBox,
  innerFragments: ReadonlyArray<BoundingBox> | undefined,
): boolean {
  const outer = outerFragments ?? [outerBbox];
  const inner = innerFragments ?? [innerBbox];
  return inner.every((piece) => outer.some((container) => bboxContains(container, piece)));
}

function intersectionArea(a: BoundingBox, b: BoundingBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

/**
 * Ratio de intersección de bbox relativo al área del rectángulo MÁS CHICO de
 * los dos (spec: "intersección > 50%" no especifica el denominador; se elige
 * el área menor para que una entidad pequeña contenida en una más grande
 * cuente como overlap — ver reporte del PR).
 */
function bboxIntersectionRatio(a: BoundingBox, b: BoundingBox): number {
  const interArea = intersectionArea(a, b);
  if (interArea === 0) return 0;
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  const minArea = Math.min(areaA, areaB);
  if (minArea <= 0) return 0;
  return interArea / minArea;
}

/** Igualdad estricta de bbox (ADR-038 §3: la identidad de una ocurrencia usa igualdad exacta, no tolerancia). */
function bboxEquals(a: BoundingBox, b: BoundingBox): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/**
 * Un filtro que no alcanza a ninguna ocurrencia (`pageIndices` vacío no incluye
 * ninguna página). `doDropOccurrences` lo usa cuando saca registros por id: las
 * retenidas y las contenidas no se descartan por filtro, solo se reprocesan si su
 * contenedor se fue.
 */
const NO_STORED_OCCURRENCE_FILTER: DropOccurrencesFilter = { pageIndices: [] };

/** Lo que la fusión de ADR-245 §4 compara de cada lado. */
type LayerFusionCandidate = Pick<
  Occurrence,
  "normalizedValue" | "pageIndex" | "entityType" | "bbox" | "fragments" | "source" | "confidence"
>;

/** ADR-245 §4: la regla de superposición de una de la capa con una del OCR. */
function overlapsOcr(
  layer: LayerFusionCandidate,
  ocr: LayerFusionCandidate & { readonly fromHiddenLayer?: true },
): boolean {
  return (
    ocr.fromHiddenLayer !== true &&
    ocr.pageIndex === layer.pageIndex &&
    ocr.entityType === layer.entityType &&
    bboxIntersectionRatio(ocr.bbox, layer.bbox) >= HIDDEN_LAYER_FUSION_MIN_OVERLAP &&
    layer.bbox.width * layer.bbox.height <=
      ocr.bbox.width * ocr.bbox.height * HIDDEN_LAYER_FUSION_MAX_AREA_RATIO
  );
}

/** ADR-274 §2: ¿una segura de la capa que pisa a esta duda del OCR la reemplaza? */
function replacesDoubt(
  layer: Pick<Occurrence, "bbox" | "fragments" | "normalizedValue">,
  doubt: Pick<Occurrence, "bbox" | "fragments" | "normalizedValue">,
): boolean {
  return (
    layer.normalizedValue === doubt.normalizedValue ||
    coveredAreaRatio(layer, doubt) >= HIDDEN_LAYER_DOUBT_MIN_COVERAGE
  );
}

/** Parte del área de `target` que cae dentro de `cover`, sumada por fragmento. */
function coveredAreaRatio(
  cover: Pick<Occurrence, "bbox" | "fragments">,
  target: Pick<Occurrence, "bbox" | "fragments">,
): number {
  let covered = 0;
  let total = 0;
  for (const piece of target.fragments ?? [target.bbox]) {
    const area = piece.width * piece.height;
    const inside = (cover.fragments ?? [cover.bbox]).reduce(
      (sum, box) => sum + intersectionArea(piece, box),
      0,
    );
    covered += Math.min(area, inside);
    total += area;
  }
  return total > 0 ? covered / total : 0;
}

/** La identidad de una ocurrencia (ADR-038 §3) como clave. */
function identityKey(occurrence: Occurrence): string {
  const { x, y, width, height } = occurrence.bbox;
  return JSON.stringify([
    occurrence.entityType,
    occurrence.pageIndex,
    occurrence.normalizedValue,
    x,
    y,
    width,
    height,
  ]);
}

/**
 * Agrega a la lista guardada bajo `holderId`, sin repetir identidades
 * (ADR-038 §3). Reemplaza el array: así `cloneSession` copia solo el Map.
 */
function holdUnder(
  held: Map<string, ReadonlyArray<Occurrence>>,
  holderId: string,
  occurrences: ReadonlyArray<Occurrence>,
): void {
  if (occurrences.length === 0) return;
  const byIdentity = new Map(
    [...(held.get(holderId) ?? []), ...occurrences].map((o) => [identityKey(o), o]),
  );
  held.set(holderId, [...byIdentity.values()]);
}

/** Palabra → personas confirmadas del documento que la tienen (ADR-274 §3). */
function confirmedPersonWords(session: Session): ReadonlyMap<string, ReadonlySet<string>> {
  const index = new Map<string, Set<string>>();
  for (const group of session.groups.values()) {
    if (group.type !== EntityType.Person || !group.enabled || group.needsReview) continue;
    for (const value of [group.canonicalValue, ...group.normalizedValues]) {
      for (const word of comparisonWords(value)) {
        const owners = index.get(word);
        if (owners) owners.add(group.id);
        else index.set(word, new Set([group.id]));
      }
    }
  }
  return index;
}

/** `DropOccurrencesFilter`: al menos un campo presente, AND si ambos (ADR-038 §2). */
function matchesDropFilter(
  rec: Pick<SessionOccurrenceRecord, "source" | "pageIndex">,
  filter: DropOccurrencesFilter,
): boolean {
  if (filter.source !== undefined && rec.source !== filter.source) return false;
  if (filter.pageIndices !== undefined && !filter.pageIndices.includes(rec.pageIndex)) return false;
  return true;
}

/**
 * Posición de primera aparición documental de un grupo (ADR-028, "Algoritmos
 * clave" > `indexInType`), usada para la renumeración canónica en
 * `finishSession`.
 */
interface DocumentPosition {
  readonly pageIndex: number;
  readonly y: number;
  readonly x: number;
  readonly normalizedValue: string;
}

/** Orden lexicográfico (pageIndex, y, x, normalizedValue) — ADR-028. */
function compareDocumentPosition(a: DocumentPosition, b: DocumentPosition): number {
  if (a.pageIndex !== b.pageIndex) return a.pageIndex - b.pageIndex;
  if (a.y !== b.y) return a.y - b.y;
  if (a.x !== b.x) return a.x - b.x;
  if (a.normalizedValue < b.normalizedValue) return -1;
  if (a.normalizedValue > b.normalizedValue) return 1;
  return 0;
}

/** ADR-274 §1: orden documental de las dudas; empates por tipo y después por valor. */
function compareDoubts(a: Occurrence, b: Occurrence): number {
  const byPosition = compareDocumentPosition(
    { pageIndex: a.pageIndex, y: a.bbox.y, x: a.bbox.x, normalizedValue: "" },
    { pageIndex: b.pageIndex, y: b.bbox.y, x: b.bbox.x, normalizedValue: "" },
  );
  if (byPosition !== 0) return byPosition;
  if (a.entityType !== b.entityType) return a.entityType < b.entityType ? -1 : 1;
  if (a.value !== b.value) return a.value < b.value ? -1 : 1;
  return 0;
}

function recordPosition(rec: SessionOccurrenceRecord): DocumentPosition {
  return {
    pageIndex: rec.pageIndex,
    y: rec.bbox.y,
    x: rec.bbox.x,
    normalizedValue: rec.normalizedValue,
  };
}

type RecordWithMaskFormat = SessionOccurrenceRecord & { readonly maskFormat: string };

/**
 * Resolución de `mask` por grupo (ADR-029 §3): si algún member lleva
 * `maskFormat`, gana el más frecuente entre los que lo llevan; empate → el
 * del member con primera aparición documental (mismo comparador que ADR-028).
 * Si ninguno lo lleva (grupo formado solo por NER), fallback
 * `MASK_FORMAT_BY_TYPE[type]`.
 */
function resolveMaskFormatFromRecords(
  records: ReadonlyArray<SessionOccurrenceRecord>,
  type: EntityTypeId,
): string {
  const withFormat = records.filter((r): r is RecordWithMaskFormat => r.maskFormat !== undefined);
  if (withFormat.length === 0) return maskFormatFallback(type);

  const counts = new Map<string, number>();
  for (const rec of withFormat) {
    counts.set(rec.maskFormat, (counts.get(rec.maskFormat) ?? 0) + 1);
  }
  const maxFreq = Math.max(...counts.values());
  const topCandidates = withFormat.filter((rec) => counts.get(rec.maskFormat) === maxFreq);

  const winner = topCandidates.reduce((earliest, rec) =>
    compareDocumentPosition(recordPosition(rec), recordPosition(earliest)) < 0 ? rec : earliest,
  );
  return winner.maskFormat;
}

/** "Algoritmos clave" > "Resolución de modo" (literal, ver nota 3 del header). */
function resolveMode(
  group: Pick<InternalGroup, "id" | "type" | "replacementMode">,
  rules: ReadonlyArray<Rule>,
): ReplacementMode {
  const mode = resolveModeByRules(group, rules);
  // ADR-219 §3, después de resolver: un tipo propio no sintetiza.
  if (isUserEntityType(group.type) && mode === ReplacementMode.Synthetic) {
    return ReplacementMode.Placeholder;
  }
  // ADR-251 §4, después de resolver: las iniciales son solo de `Person`.
  if (group.type !== EntityType.Person && mode === ReplacementMode.Initials) {
    return ReplacementMode.Placeholder;
  }
  return mode;
}

function resolveModeByRules(
  group: Pick<InternalGroup, "id" | "type" | "replacementMode">,
  rules: ReadonlyArray<Rule>,
): ReplacementMode {
  const groupRules = rules.filter(
    (r) => r.enabled && r.scope === "group" && r.target.groupId === group.id,
  );
  if (groupRules.length > 0) return topPriority(groupRules).mode;

  const typeRules = rules.filter(
    (r) => r.enabled && r.scope === "type" && r.target.entityType === group.type,
  );
  if (typeRules.length > 0) return topPriority(typeRules).mode;

  const globalRules = rules.filter((r) => r.enabled && r.scope === "global");
  if (globalRules.length > 0) return topPriority(globalRules).mode;

  if (group.replacementMode !== ReplacementMode.Placeholder) return group.replacementMode;
  return ReplacementMode.Placeholder;
}

function topPriority(rules: ReadonlyArray<Rule>): Rule {
  return rules.reduce((best, r) => (r.priority > best.priority ? r : best));
}

/**
 * `group` es siempre un `InternalGroup` en runtime, estructuralmente
 * compatible con este `Pick<EntityGroup, ...>` (tiene todos estos campos más
 * bookkeeping interno) — sin conversión explícita, `Code_Standards.md`. Se
 * le pide el grupo completo (no `type`/`mode`/`indexInType` sueltos) porque
 * el modo `placeholder` (ADR-057) necesita además `group.members` para
 * elegir el nivel de abreviatura por el peor caso de sus bbox; en todos los
 * call sites, `group.replacementMode`/`indexInType`/`members` ya reflejan el
 * valor final deseado en el momento de llamar.
 *
 * ADR-170 §1: el parámetro es un `Pick`, no `EntityGroup` completo —
 * `EntityGroup` ganó el campo requerido `replacementPreviews`, que
 * `InternalGroup` no tiene (solo `toPublicGroup()` lo produce, y esta misma
 * función es una de las piezas que ese cómputo usa).
 */
type ReplacementValueInput = PlaceholderValueInput &
  Pick<EntityGroup, "id" | "replacementMode" | "canonicalValue">;

function computeReplacementValue(
  group: ReplacementValueInput,
  env: GroupEnv,
  maskFormat: string,
): string {
  switch (group.replacementMode) {
    case ReplacementMode.Mask:
      // ADR-219 §3: un tipo propio enmascara por caracteres, sin mirar `maskFormat`.
      return isUserEntityType(group.type) ? maskByCharacters(group.canonicalValue) : maskFormat;
    case ReplacementMode.Synthetic:
      // ADR-219 §3: un tipo propio nunca llega acá (`resolveMode` lo pasa a
      // placeholder); por las dudas, no sintetiza.
      if (isUserEntityType(group.type)) return buildPlaceholderValue(group, env);
      // ADR-072 §1-§2: la semilla del sorteo es la identidad del grupo
      // (`group.id`), no su `indexInType`. ADR-071 §5: `personGender`
      // filtra el pool de nombres de pila y NO entra a la semilla; se omite
      // por completo cuando está ausente (exactOptionalPropertyTypes no
      // permite `personGender: undefined` explícito, mismo patrón que la
      // línea 295 de este archivo).
      return synthesize({
        type: group.type,
        groupId: group.id,
        seed: env.seed,
        indexInType: group.indexInType,
        // ADR-221 §4: el país activo elige el generador.
        country: env.country,
        ...(group.personGender !== undefined ? { personGender: group.personGender } : {}),
      });
    case ReplacementMode.Placeholder:
      return buildPlaceholderValue(group, env);
    case ReplacementMode.Initials:
      // ADR-251 §4: fuera de `Person` nunca llega acá (`resolveMode`); por las
      // dudas, `placeholder`.
      return group.type === EntityType.Person
        ? initialsPreviewFor(group, env)
        : buildPlaceholderValue(group, env);
    case ReplacementMode.Redact:
      return "";
    default:
      return buildPlaceholderValue(group, env);
  }
}

/**
 * `InternalGroup.personGender` es opcional SIN `| undefined` explícito
 * (mismo criterio que `EntityGroup.personGender` — `exactOptionalPropertyTypes`
 * exige que "ausente" y "presente con valor `undefined`" no se mezclen, así
 * que `group.personGender = undefined` no compila). `delete` es la única vía
 * válida para volver a "ausente" sobre una propiedad opcional.
 */
function setPersonGender(group: InternalGroup, value: PersonGender | undefined): void {
  if (value === undefined) {
    delete group.personGender;
  } else {
    group.personGender = value;
  }
}

/**
 * ADR-069 §6: dispara la inferencia de género sobre `group.canonicalValue`
 * en los dos puntos que el spec enumera (creación/fusión/edición manual de
 * `canonicalValue`, y la pasada de `finishSession`) — nunca sobre un tipo
 * distinto de `Person` ni sobre un grupo con elección del humano
 * (`personGenderUserSet`). Idempotente: misma tabla + mismo `canonicalValue`
 * ⇒ mismo resultado, así que llamarla de más (p. ej. en cada fusión, cambie
 * o no el `canonicalValue`) no tiene efecto observable extra. Devuelve
 * `true` solo si `personGender` cambió, para que el caller sume la clave a
 * su `changed` y decida si hace falta recalcular `replacementValue`.
 */
/**
 * Default de ADR-083 §4: el candidato de mayor `confidence`, con empate a
 * favor de `Regex`. Es la misma regla que `conflictWinnerIsNew` ya aplica al
 * crear el conflicto — y como `regex-engine` emite siempre `confidence: 1.0`,
 * coincide con la resolución automática. O sea: resolver sin elegir confirma
 * lo que el motor decidió, y no cambia ningún dato.
 */
function defaultCandidateType(conflict: Conflict): EntityTypeId | undefined {
  let best: ConflictCandidate | undefined;
  for (const candidate of conflict.candidates) {
    if (best === undefined || candidate.confidence > best.confidence) {
      best = candidate;
      continue;
    }
    if (
      candidate.confidence === best.confidence &&
      candidate.source === DetectionSource.Regex &&
      best.source !== DetectionSource.Regex
    ) {
      best = candidate;
    }
  }
  return best?.entityType;
}

function inferGenderIfDue(group: InternalGroup): boolean {
  if (group.type !== EntityType.Person || group.personGenderUserSet) return false;
  const inferred = inferPersonGender(group.canonicalValue, GENDER_LEXICON);
  if (inferred === group.personGender) return false;
  setPersonGender(group, inferred);
  return true;
}

export class GroupingEngine implements IEngine {
  readonly id = EngineId.Grouping;

  private ctx: EngineContext | null = null;
  private initialized = false;
  private disposed = false;
  private unsubscribes: Unsubscribe[] = [];
  private sessions = new Map<string, Session>();
  /**
   * ADR-172 §1: puntos de restauración por documento, insertados en orden
   * (un `Map` de JS preserva orden de inserción — así el más viejo es
   * siempre el primero al iterar `.keys()`, sin necesidad de una lista
   * paralela). Hasta `MAX_EDIT_CHECKPOINTS` por documento; al pasarse, se
   * descarta el más viejo. Cada valor es una copia estructural completa de
   * la `Session` en ese momento (`cloneSession`, la misma función que usa
   * `previewEdit`).
   */
  private checkpoints = new Map<string, Map<string, Session>>();

  private readonly handleEntityFound = (payload: EntityFound): void => {
    const session = this.sessions.get(payload.documentId);
    if (!session) {
      this.ctx?.logger.warn("ENTITY_FOUND sin sesión de grouping activa; se descarta.", {
        documentId: payload.documentId,
        occurrenceId: payload.occurrence.id,
      });
      return;
    }
    if (this.ctx?.abortSignal.aborted) return;
    this.processOccurrence(session, payload.occurrence);
  };

  private readonly handleRegexFinished = (payload: RegexFinished): void => {
    const session = this.sessions.get(payload.documentId);
    if (!session) return;
    session.regexFinished = true;
    this.maybeFinishSession(session);
  };

  private readonly handleNerFinished = (payload: NerFinished): void => {
    const session = this.sessions.get(payload.documentId);
    if (!session) return;
    session.nerFinished = true;
    this.maybeFinishSession(session);
  };

  private readonly handleGroupUpdateRequested = (payload: GroupUpdateRequested): void => {
    this.applyGroupUpdate(payload).catch((err: unknown) => {
      this.logUiError("GROUP_UPDATE_REQUESTED", err);
    });
  };

  private readonly handleGroupMergeRequested = (payload: GroupMergeRequested): void => {
    this.applyGroupMerge(payload).catch((err: unknown) => {
      this.logUiError("GROUP_MERGE_REQUESTED", err);
    });
  };

  private readonly handleGroupSplitRequested = (payload: GroupSplitRequested): void => {
    this.applyGroupSplit(payload).catch((err: unknown) => {
      this.logUiError("GROUP_SPLIT_REQUESTED", err);
    });
  };

  private readonly handleGroupRemoveRequested = (payload: GroupRemoveRequested): void => {
    this.applyGroupRemove(payload).catch((err: unknown) => {
      this.logUiError("GROUP_REMOVE_REQUESTED", err);
    });
  };

  private readonly handleRuleCreated = (payload: RuleCreated): void => {
    this.applyRuleCreated(payload).catch((err: unknown) => {
      this.logUiError("RULE_CREATED", err);
    });
  };

  private readonly handleRuleUpdated = (payload: RuleUpdated): void => {
    this.applyRuleUpdated(payload).catch((err: unknown) => {
      this.logUiError("RULE_UPDATED", err);
    });
  };

  private readonly handleRuleDeleted = (payload: RuleDeleted): void => {
    this.applyRuleDeleted(payload).catch((err: unknown) => {
      this.logUiError("RULE_DELETED", err);
    });
  };

  private readonly handleConflictResolveRequested = (payload: ConflictResolveRequested): void => {
    this.applyConflictResolve(payload).catch((err: unknown) => {
      this.logUiError("CONFLICT_RESOLVE_REQUESTED", err);
    });
  };

  private readonly handleDocumentClosed = (payload: DocumentClosed): void => {
    this.closeSession(payload.documentId).catch((err: unknown) => {
      this.logUiError("DOCUMENT_CLOSED", err);
    });
  };

  init(ctx: EngineContext): Promise<void> {
    this.ctx = ctx;
    this.initialized = true;
    this.disposed = false;
    this.sessions = new Map();
    this.teardownSubscriptions();
    this.wireSubscriptions(ctx);
    ctx.logger.info("Grouping Engine initialized");
    return Promise.resolve();
  }

  startSession(documentId: string): void {
    this.assertNotDisposed();
    this.assertInitialized();
    this.sessions.set(documentId, {
      documentId,
      groups: new Map(),
      candidateIndex: undefined,
      initialsCache: undefined,
      initialsDirty: false,
      nextIndexByType: new Map(),
      rules: [],
      conflicts: new Map(),
      recordedOccurrences: [],
      recordIndex: undefined,
      typeCorrections: new Map(),
      removedValues: new Set(),
      heldManualOccurrences: new Map(),
      containedManualOccurrences: new Map(),
      manualOutcomes: new Map(),
      pendingHiddenLayer: [],
      pendingDoubts: new Map(),
      coveredDoubts: new Map(),
      released: new Map(),
      seed: crypto.randomUUID(),
      sessionTypes: [],
      reservedSplitGroupId: crypto.randomUUID(),
      startedAt: Date.now(),
      regexFinished: false,
      nerFinished: false,
      finished: false,
    });
  }

  getSnapshot(documentId: string): GroupingEngineSnapshot {
    this.assertNotDisposed();
    this.assertInitialized();
    const session = this.sessions.get(documentId);
    if (!session) {
      return { documentId, groups: [], conflicts: [], rules: [] };
    }
    return {
      documentId,
      groups: [...session.groups.values()].map((group) =>
        toPublicGroup(group, this.env(session), this.resolveMaskFormat(session, group)),
      ),
      conflicts: [...session.conflicts.values()],
      rules: [...session.rules],
    };
  }

  finishSession(documentId: string): Promise<void> {
    this.assertNotDisposed();
    this.assertInitialized();
    const session = this.sessions.get(documentId);
    if (!session) {
      this.ctx?.logger.warn("finishSession() sin sesión activa.", { documentId });
      return Promise.resolve();
    }
    if (session.finished) return Promise.resolve();
    session.finished = true;

    // ADR-245 §4: las dos fuentes de un escaneo con capa invisible se funden
    // antes de renumerar, así los índices y los placeholders ya salen con lo
    // que queda.
    this.fuseHiddenLayerOccurrences(session);

    // ADR-274 §2: la contención no depende de qué llegó primero.
    this.dropContainedRecords(session);

    // ADR-274 §1: las dudas se deciden con todo el documento leído, también las
    // que la fusión acaba de dejar guardadas.
    this.resolvePendingDoubts(session);
    // Una duda que entró a un grupo activo puede contener a una anterior.
    this.dropContainedRecords(session);

    // ADR-069 §6(b): red de convergencia — corre ANTES de la renumeración
    // canónica para que un género recién resuelto entre en la misma pasada
    // que ya recalcula índices y placeholders (spec §13 caso 37, mismo
    // criterio que el "no parpadeo" de ADR-028).
    this.inferGendersOnFinish(session);
    this.renumberGroupsCanonically(session);
    // ADR-251 §3: la renumeración mueve el orden de los números de choque.
    this.syncInitials(session);

    const durationMs = Date.now() - session.startedAt;
    const groupCount = session.groups.size;
    const conflictCount = session.conflicts.size;
    this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.GROUPING_FINISHED, {
      documentId,
      groupCount,
      conflictCount,
      durationMs,
    });
    return Promise.resolve();
  }

  /**
   * Reabre una sesión existente (grupos/reglas/conflictos/ediciones
   * intactos) para una segunda pasada de detección (ADR-038 §2). Setea
   * `finished = false` (permite que `finishSession` vuelva a correr, incluida
   * su renumeración canónica — ADR-028 extendido) y los flags de auto-finish
   * según qué detector va a re-correr. Válido también sobre una sesión NO
   * finalizada (recuperación desde `Failed` a mitad de detección — ADR-038
   * §2, "mismo efecto sobre los flags"). Defensivo como `finishSession`:
   * sesión inexistente → warn + no-op.
   */
  reopenSession(documentId: string, options: ReopenSessionOptions): void {
    this.assertNotDisposed();
    this.assertInitialized();
    const session = this.sessions.get(documentId);
    if (!session) {
      this.ctx?.logger.warn("reopenSession() sin sesión activa.", { documentId });
      return;
    }
    session.finished = false;
    session.regexFinished = !options.expectRegex;
    session.nerFinished = !options.expectNer;
    // ADR-176 §3: la anotación de manualOutcome se vacía en cada
    // reopenSession — "desde cada reopenSession" es literal, así que una
    // pasada anterior no contamina la que sigue.
    session.manualOutcomes.clear();
    // Errata (2026-09-23) del caso 53: reopenSession NO descarta los puntos
    // de restauración. El descarte por re-análisis lo hace el Orchestrator
    // en `reanalyze`, antes de llamar a este método (ADR-172 §1,
    // `Orchestrator.md` §6). Descartar aquí rompía `addManualEntity`, que
    // reabre la sesión (ADR-061 §6): agregar a mano borraba todo el
    // historial de deshacer y el propio agregado quedaba sin poder
    // deshacerse.
  }

  /**
   * Elimina del registro de sesión las ocurrencias que matchean `filter` y
   * sus `members` de los grupos afectados (ADR-038 §2, casos 24-25).
   * Recalcula `aliases`/frecuencias/`canonicalValue` de cada grupo afectado
   * (salvo `canonicalValue` editado manualmente, caso 18, que se conserva) y
   * `replacementValue` (depende de members vía `maskFormat`, ADR-029). Un
   * grupo que queda sin members se elimina (`ENTITY_GROUP_REMOVED`,
   * invariante `members.length >= 1`, `03_Data_Model.md` §9) aunque tuviera
   * ediciones. Conflictos cuyo grupo fue eliminado se descartan con
   * `CONFLICT_RESOLVED` (mode = modo efectivo del grupo antes de eliminarlo;
   * ver nota 10 del header sobre el alcance exacto de esta condición). No
   * renumera `indexInType` (eso ocurre en el próximo `finishSession`).
   *
   * ADR-178 §2: también reconcilia `containedManualOccurrences` —
   * `reconcileContainedOccurrencesForDrop`, al final— con dos reglas
   * independientes de qué registros se borran: una guardada que el filtro
   * alcanza (misma página o misma fuente que ella) sale SIN re-procesar,
   * tenga o no su contenedor entre los borrados (la re-aplicación de
   * literales tras el re-análisis la trae de vuelta, ADR-061 §5); una
   * guardada que el filtro no alcanza pero cuyo contenedor SÍ se borra se
   * re-procesa por `processOccurrence` completo, en el mismo punto de
   * deshacer que el drop (ADR-172).
   */
  dropOccurrences(documentId: string, filter: DropOccurrencesFilter): void {
    this.assertNotDisposed();
    this.assertInitialized();
    if (filter.source === undefined && filter.pageIndices === undefined) {
      throw new InvalidInputError(
        "DropOccurrencesFilter debe especificar al menos un campo (source o pageIndices).",
        { documentId },
      );
    }
    const session = this.sessions.get(documentId);
    if (!session) {
      this.ctx?.logger.warn("dropOccurrences() sin sesión activa.", { documentId });
      return;
    }
    // ADR-245 §4: las ocurrencias de la capa que esperan a finishSession y caen
    // en el filtro se van sin dejar rastro, como las no registradas que son.
    session.pendingHiddenLayer = session.pendingHiddenLayer.filter(
      (occurrence) => !matchesDropFilter(occurrence, filter),
    );
    // ADR-274 §1: lo mismo con las dudas guardadas.
    const droppedDoubtIds = new Set<string>();
    for (const [key, occurrence] of session.pendingDoubts) {
      if (!matchesDropFilter(occurrence, filter)) continue;
      session.pendingDoubts.delete(key);
      droppedDoubtIds.add(occurrence.id);
    }
    // Y con las tapadas y las contenidas: una alcanzada no vuelve aunque se
    // vaya lo que la tapaba o contenía.
    for (const held of [session.coveredDoubts, session.released]) {
      for (const [holderId, occurrences] of held) {
        held.set(
          holderId,
          occurrences.filter((occurrence) => !matchesDropFilter(occurrence, filter)),
        );
      }
    }
    this.doDropOccurrences(session, filter);
    this.restoreReleased(session, droppedDoubtIds);
  }

  /**
   * `explicitIds` (ADR-245 §4): saca esos registros y nada más. La fusión de
   * `finishSession` lo usa para las ocurrencias de la capa que ahora pisa una del
   * OCR; el resto del barrido (grupos, conflictos, retenidas, contenidas) es el
   * mismo, con un filtro que no alcanza a ninguna ocurrencia guardada.
   */
  private doDropOccurrences(
    session: Session,
    filter: DropOccurrencesFilter,
    explicitIds?: ReadonlySet<string>,
  ): void {
    const documentId = session.documentId;
    const toDrop = session.recordedOccurrences.filter((rec) =>
      explicitIds !== undefined
        ? explicitIds.has(rec.occurrenceId)
        : matchesDropFilter(rec, filter),
    );
    // Calculado ANTES del early-return: `reconcileContainedOccurrencesForDrop`
    // (ADR-178 §2) lo necesita en los dos caminos, y un `toDrop` vacío es un
    // Set vacío legítimo (ningún contenedor se borra, pero una guardada
    // puede seguir cayendo en el filtro por su propia página/fuente).
    const droppedIds = new Set(toDrop.map((rec) => rec.occurrenceId));
    if (toDrop.length > 0) session.candidateIndex = undefined;
    // ADR-175 §1 (casos 59-60): a diferencia del resto de este método, una
    // ocurrencia manual retenida NUNCA vive en `recordedOccurrences` (nota 9
    // del header) — así que el barrido de conflictos `heldManual` no puede
    // depender de `toDrop`. Corre siempre, incluso cuando el filtro no toca
    // ningún `SessionOccurrenceRecord`.
    if (toDrop.length === 0) {
      this.resolveHeldManualConflictsForDrop(session, filter, new Set(), new Map());
      this.reconcileContainedOccurrencesForDrop(session, filter, droppedIds);
      return;
    }

    const keptRecords = session.recordedOccurrences.filter(
      (rec) => !droppedIds.has(rec.occurrenceId),
    );
    session.recordedOccurrences.splice(0, session.recordedOccurrences.length, ...keptRecords);
    session.recordIndex = undefined;
    this.restoreCoveredDoubts(session, droppedIds);

    const affectedGroupIds = new Set(toDrop.map((rec) => rec.groupId));
    // Tipo del grupo antes de eliminarlo: capturado ANTES de mutar/eliminar,
    // para los conflictos que queden huérfanos. Desde ADR-083 §3 lo que
    // registra un conflicto resuelto es el TIPO con el que quedó clasificado
    // el grupo, no el modo de reemplazo.
    const typeBeforeRemoval = new Map<string, EntityTypeId>();
    for (const groupId of affectedGroupIds) {
      const group = session.groups.get(groupId);
      if (group) typeBeforeRemoval.set(groupId, group.type);
    }

    // Grupos efectivamente eliminados EN ESTA llamada (no re-derivado de
    // "groupId ausente" en general: los conflictos overlap/disagree/
    // low_confidence nacen con resolved=true desde su creación —
    // emitOverlapOrDisagreeConflict/joinDoubtToGroup pasan resolved=true—,
    // así que "ya resuelto" no sirve como marca de "ya procesado por
    // dropOccurrences"; solo el conjunto preciso de grupos borrados AHORA
    // dispara CONFLICT_RESOLVED, evitando reprocesar el mismo conflicto en
    // llamadas futuras con un `mode` stale).
    const removedGroupIds = new Set<string>();

    for (const groupId of affectedGroupIds) {
      const group = session.groups.get(groupId);
      if (!group) continue;

      const remainingMembers = group.members.filter((m) => !droppedIds.has(m.occurrenceId));
      if (remainingMembers.length === 0) {
        session.groups.delete(groupId);
        removedGroupIds.add(groupId);
        this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED, {
          documentId,
          groupId,
        });
        continue;
      }

      const remainingRecords = recordsOfGroup(session, groupId);
      // Caso 18 (§13): canonicalValue editado manualmente (ya no está entre
      // los aliases derivables) se conserva, igual que en doApplyGroupSplit.
      const preserveCanonical = !group.aliases.includes(group.canonicalValue);
      const previousCanonical = group.canonicalValue;
      group.members = remainingMembers;
      this.rebuildAliasBookkeeping(group, remainingRecords);
      if (preserveCanonical) {
        group.canonicalValue = previousCanonical;
      } else if (group.aliases.length > 0) {
        this.recomputeCanonicalValue(session, group);
      }

      const beforeReplacement = {
        replacementMode: group.replacementMode,
        replacementValue: group.replacementValue,
      };
      // ADR-029: el mask depende de los members remanentes, así que sin
      // edición manual se recalcula siempre (mismo criterio que
      // applyGroupMerge/doApplyGroupSplit) y emitReplacementChangeIfNeeded
      // decide si de verdad cambió. group.members ya refleja remainingMembers
      // (arriba): la escalera de ADR-057 usa el conjunto correcto. ADR-076
      // §4 fila 9: perder ocurrencias no es una decisión sobre el valor — un
      // replacementValue editado a mano se respeta igual, en los cuatro
      // modos (incluido mask: la guarda envuelve la llamada entera, sin
      // excepción por modo — ADR-076 §3).
      if (!group.replacementValueUserSet) {
        group.replacementValue = computeReplacementValue(
          group,
          this.env(session),
          this.resolveMaskFormat(session, group),
        );
      }
      group.updatedAt = Date.now();

      const changed: (keyof EntityGroup)[] = ["members", "aliases", "updatedAt"];
      if (group.canonicalValue !== previousCanonical) changed.push("canonicalValue");
      // ADR-224 §2: cambiaron los members, así que se recalcula el formato.
      if (this.refreshFormatId(session, group)) changed.push("formatId");
      changed.push(...this.emitReplacementChangeIfNeeded(session, group, beforeReplacement));
      this.emitGroupUpdated(session, group, changed);
    }

    // Nota 10 del header: un conflicto queda "stale" cuando su groupId fue
    // eliminado EN ESTA llamada (no "resolved", ver comentario arriba: los
    // conflictos overlap/disagree/low_confidence ya nacen resueltos). No hay
    // evento CONFLICT_REMOVED (ADR-038 §2): se re-emite CONFLICT_RESOLVED,
    // sobrescribiendo el `resolvedType` anterior.
    //
    // ADR-175 §1 (casos 59-60): barre los conflictos `heldManual` ANTES del
    // barrido genérico de abajo, que no distingue "se oculta sola" (caso 59)
    // de "se descarta con su página, sin identidad" (caso 60) y dejaría
    // `resolved: true` con `heldManual` todavía puesto (el invariante que
    // ADR-175 prohíbe). Devuelve los ids que ya resolvió, para que el
    // barrido genérico no los vuelva a tocar.
    const handledConflictIds = this.resolveHeldManualConflictsForDrop(
      session,
      filter,
      removedGroupIds,
      typeBeforeRemoval,
    );

    // Solo se barren los conflictos cuyo GRUPO desapareció. Un conflicto cuyo
    // grupo sobrevive pero cuyos candidatos describían una ocurrencia borrada
    // NO es detectable —`ConflictCandidate` no tiene `occurrenceId` ni
    // `bbox`— y queda stale: ruido de UI inofensivo, sin corrupción ni fuga.
    // Errata de spec 2026-08-19 (`Grouping_Engine.md` §13 caso 25).
    for (const [conflictId, conflict] of session.conflicts) {
      if (handledConflictIds.has(conflictId)) continue;
      if (!removedGroupIds.has(conflict.groupId)) continue;
      const entityType =
        typeBeforeRemoval.get(conflict.groupId) ?? conflict.candidates[0]?.entityType;
      if (entityType === undefined) continue;
      session.conflicts.set(conflictId, { ...conflict, resolved: true, resolvedType: entityType });
      this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_RESOLVED, {
        documentId,
        conflictId,
        entityType,
      });
    }

    // ADR-178 §2: al final, para que el re-proceso vea la sesión ya
    // consistente (registros recortados, grupos y conflictos resueltos).
    this.reconcileContainedOccurrencesForDrop(session, filter, droppedIds);
    this.restoreReleased(session, droppedIds);
    // ADR-251 §3: grupos eliminados o con otro `canonicalValue`.
    this.syncInitials(session);
  }

  /** ADR-274 §2.2: las dudas que tapaba algo que se fue vuelven a la espera. */
  private restoreCoveredDoubts(session: Session, droppedIds: ReadonlySet<string>): void {
    for (const covererId of droppedIds) {
      for (const occurrence of session.coveredDoubts.get(covererId) ?? []) {
        session.pendingDoubts.set(identityKey(occurrence), occurrence);
      }
      session.coveredDoubts.delete(covererId);
    }
  }

  /**
   * ADR-274 §2: lo que estaba guardado junto a algo que se fue vuelve a entrar
   * por el camino normal (una duda vuelve a `pendingDoubts`): primero las del
   * OCR y, dentro de cada fuente, de la caja más grande a la más chica. Lo que
   * otra detección que sigue pisa queda guardado junto a esa.
   */
  private restoreReleased(session: Session, droppedIds: ReadonlySet<string>): void {
    const returning: Occurrence[] = [];
    for (const holderId of droppedIds) {
      returning.push(...(session.released.get(holderId) ?? []));
      session.released.delete(holderId);
    }
    const fromLayer = (o: Occurrence): number => (o.fromHiddenLayer === true ? 1 : 0);
    const area = (o: Occurrence): number => o.bbox.width * o.bbox.height;
    returning.sort((a, b) => fromLayer(a) - fromLayer(b) || area(b) - area(a));
    for (const occurrence of returning) {
      const keeperId = this.findKeeperId(session, occurrence);
      if (keeperId !== undefined) holdUnder(session.released, keeperId, [occurrence]);
      else this.processOccurrenceNow(session, occurrence);
    }
  }

  /**
   * ADR-274 §2: ADR-117 solo descarta la contenida que llega después. Acá sale
   * de su grupo la que llegó antes, por el mismo camino que `dropOccurrences`:
   * contenida entera en otra del mismo tipo, ninguna manual, los dos grupos
   * activos, y sin decisiones del usuario sobre el grupo que la pierde. Queda
   * guardada junto a la que la contiene.
   */
  private dropContainedRecords(session: Session): void {
    const ruledGroupIds = new Set(
      session.rules.filter((r) => r.scope === "group").map((r) => r.target.groupId),
    );
    const byPageAndType = new Map<string, SessionOccurrenceRecord[]>();
    for (const rec of session.recordedOccurrences) {
      if (rec.source === DetectionSource.Manual) continue;
      if (session.groups.get(rec.groupId)?.enabled !== true) continue;
      const key = JSON.stringify([rec.pageIndex, rec.entityType]);
      const bucket = byPageAndType.get(key);
      if (bucket) bucket.push(rec);
      else byPageAndType.set(key, [rec]);
    }

    const contains = (outer: SessionOccurrenceRecord, inner: SessionOccurrenceRecord): boolean =>
      fragmentsContain(outer.bbox, outer.fragments, inner.bbox, inner.fragments);
    // Contención estricta: dos que se contienen entre sí se quedan.
    const strictlyContains = (
      outer: SessionOccurrenceRecord,
      inner: SessionOccurrenceRecord,
    ): boolean =>
      !bboxEquals(outer.bbox, inner.bbox) && contains(outer, inner) && !contains(inner, outer);

    const contained = new Set<string>();
    for (const bucket of byPageAndType.values()) {
      const removable = bucket.filter(
        (inner) =>
          session.groups.get(inner.groupId)?.userDecided !== true &&
          !ruledGroupIds.has(inner.groupId) &&
          bucket.some((outer) => strictlyContains(outer, inner)),
      );
      const leaving = new Set(removable);
      for (const inner of removable) {
        // Se guarda junto a una que se queda: en una cadena, la de más afuera.
        const holder = bucket.find(
          (outer) => !leaving.has(outer) && strictlyContains(outer, inner),
        );
        if (!holder) continue;
        contained.add(inner.occurrenceId);
        // Lo que dependía de la que sale pasa a depender de la que se queda.
        holdUnder(session.released, holder.occurrenceId, [
          inner.occurrence,
          ...(session.released.get(inner.occurrenceId) ?? []),
        ]);
        holdUnder(
          session.coveredDoubts,
          holder.occurrenceId,
          session.coveredDoubts.get(inner.occurrenceId) ?? [],
        );
        session.released.delete(inner.occurrenceId);
        session.coveredDoubts.delete(inner.occurrenceId);
      }
    }
    if (contained.size > 0) {
      this.doDropOccurrences(session, NO_STORED_OCCURRENCE_FILTER, contained);
    }
  }

  /**
   * ADR-178 §2: reconcilia `containedManualOccurrences` contra un
   * `dropOccurrences`. Para cada contenedor guardado (haya sido borrado en
   * esta llamada o no), separa sus ocurrencias guardadas en dos grupos:
   * las que el filtro alcanza por su PROPIA página/fuente salen sin
   * re-procesar (la re-aplicación de literales tras el re-análisis las trae
   * de vuelta, ADR-061 §5) — pase lo que pase con el contenedor; las que el
   * filtro no alcanza se re-procesan por `processOccurrence`, pero SOLO si
   * su contenedor fue uno de los registros borrados (`droppedContainerIds`)
   * — si el contenedor sigue vivo, siguen guardadas tal cual.
   */
  private reconcileContainedOccurrencesForDrop(
    session: Session,
    filter: DropOccurrencesFilter,
    droppedContainerIds: ReadonlySet<string>,
  ): void {
    const toReprocess: Occurrence[] = [];
    for (const containerId of [...session.containedManualOccurrences.keys()]) {
      const saved = session.containedManualOccurrences.get(containerId);
      if (!saved) continue;
      const containerDropped = droppedContainerIds.has(containerId);
      const kept: Occurrence[] = [];
      for (const occurrence of saved) {
        if (matchesDropFilter(occurrence, filter)) continue; // descartada, sin re-procesar
        if (containerDropped) toReprocess.push(occurrence);
        else kept.push(occurrence);
      }
      if (containerDropped || kept.length === 0) {
        session.containedManualOccurrences.delete(containerId);
      } else if (kept.length !== saved.length) {
        session.containedManualOccurrences.set(containerId, kept);
      }
    }
    for (const occurrence of toReprocess) this.processOccurrenceNow(session, occurrence);
  }

  /**
   * ADR-175 §1 (casos 59-60): barre los conflictos `heldManual` de la sesión
   * antes de que `doDropOccurrences` los toque genéricamente — una ocurrencia
   * retenida no vive en `recordedOccurrences` (nota 9 del header), así que el
   * barrido por `removedGroupIds` no la ve. Dos caminos, mutuamente
   * excluyentes por conflicto:
   *
   *  - la retenida misma cae en el filtro (`matchesDropFilter` sobre su
   *    propio `source`/`pageIndex`) -> sale de `heldManualOccurrences` SIN
   *    dejar identidad registrada (a diferencia de `winner: "detected"`, que
   *    sí la registra) y el conflicto cierra `resolved: true` SIN
   *    `heldManual`, con el tipo detectado vigente (caso 60);
   *  - si no, pero el grupo detectado del conflicto queda sin members EN
   *    ESTA llamada (`emptiedGroupIds`) -> se oculta sola por el mismo
   *    camino que `winner: "manual"` (caso 59).
   *
   * Un conflicto cuya retenida no cae en el filtro y cuyo grupo detectado
   * sobrevive no se toca: el choque sigue pendiente. Devuelve los ids que
   * resolvió, para que el caller no los reprocese.
   */
  private resolveHeldManualConflictsForDrop(
    session: Session,
    filter: DropOccurrencesFilter,
    emptiedGroupIds: ReadonlySet<string>,
    typeBeforeRemoval: ReadonlyMap<string, EntityTypeId>,
  ): Set<string> {
    const handled = new Set<string>();
    for (const [conflictId, heldOccurrence] of session.heldManualOccurrences) {
      const conflict = session.conflicts.get(conflictId);
      if (!conflict || conflict.heldManual !== true) continue;

      if (matchesDropFilter(heldOccurrence, filter)) {
        session.heldManualOccurrences.delete(conflictId);
        const resolvedType =
          typeBeforeRemoval.get(conflict.groupId) ??
          session.groups.get(conflict.groupId)?.type ??
          conflict.candidates[0]?.entityType;
        if (resolvedType === undefined) continue; // invariante roto: no debería pasar (candidates.length >= 2)
        const { heldManual: _heldManual, ...rest } = conflict;
        session.conflicts.set(conflictId, { ...rest, resolved: true, resolvedType });
        handled.add(conflictId);
        this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_RESOLVED, {
          documentId: session.documentId,
          conflictId,
          entityType: resolvedType,
        });
        continue;
      }

      if (emptiedGroupIds.has(conflict.groupId)) {
        this.resolveHeldManualConflict(session, conflict, "manual");
        handled.add(conflictId);
      }
    }
    return handled;
  }

  /**
   * ADR-069 §6(b): sobre todos los grupos `Person` sin elección del humano,
   * re-corre la inferencia una última vez. Es la red que garantiza
   * convergencia pase lo que pase durante la sesión (fusiones, ediciones,
   * ocurrencias que llegan fuera de orden) — al cerrar, todo grupo `Person`
   * tiene el género que le corresponde según el `canonicalValue` final.
   * `inferGenderIfDue` ya filtra `type`/`personGenderUserSet`; recorrer TODOS
   * los grupos de la sesión (no solo los `Person`) es más simple que filtrar
   * dos veces y el chequeo interno es barato.
   */
  private inferGendersOnFinish(session: Session): void {
    for (const group of session.groups.values()) {
      if (!inferGenderIfDue(group)) continue;

      const beforeReplacement = {
        replacementMode: group.replacementMode,
        replacementValue: group.replacementValue,
      };
      if (
        (group.replacementMode === ReplacementMode.Placeholder ||
          group.replacementMode === ReplacementMode.Synthetic) &&
        !group.replacementValueUserSet // ADR-076 §4 fila 3
      ) {
        // ADR-071 §6: un género INFERIDO en finishSession repinta el token
        // también en modo synthetic, no solo en placeholder.
        group.replacementValue = computeReplacementValue(
          group,
          this.env(session),
          this.resolveMaskFormat(session, group),
        );
      }
      group.updatedAt = Date.now();

      const changed: (keyof EntityGroup)[] = [
        "personGender",
        ...this.emitReplacementChangeIfNeeded(session, group, beforeReplacement),
        "updatedAt",
      ];
      this.emitGroupUpdated(session, group, changed);
    }
  }

  /**
   * Renumeración canónica de `indexInType` (ADR-028, una sola vez, antes de
   * `GROUPING_FINISHED`): reemplaza los índices provisionales asignados por
   * orden de llegada de `ENTITY_FOUND` (no-determinístico entre corridas —
   * motores en paralelo, NER por prioridad visible) por el orden de primera
   * aparición documental de cada grupo dentro de su `entityType`.
   */
  private renumberGroupsCanonically(session: Session): void {
    const groupsByType = new Map<EntityTypeId, InternalGroup[]>();
    for (const group of session.groups.values()) {
      const list = groupsByType.get(group.type);
      if (list) list.push(group);
      else groupsByType.set(group.type, [group]);
    }

    // ADR-251 §3: primero se asignan TODOS los índices nuevos y recién después se
    // recalculan los valores y se emite: el número de choque de las iniciales
    // depende del `indexInType` de otras personas, y ninguna emisión puede salir
    // con los índices a medio renumerar. El resultado por grupo y el orden de
    // los eventos son los de siempre.
    const renumbered: Array<{
      readonly group: InternalGroup;
      readonly beforeReplacement: Pick<InternalGroup, "replacementMode" | "replacementValue">;
    }> = [];

    for (const [type, groups] of groupsByType) {
      const ordered = groups
        .map((group) => ({ group, pos: this.firstDocumentPosition(session, group) }))
        .sort((a, b) => compareDocumentPosition(a.pos, b.pos));

      ordered.forEach(({ group }, i) => {
        const newIndex = i + 1;
        if (newIndex === group.indexInType) return;

        renumbered.push({
          group,
          beforeReplacement: {
            replacementMode: group.replacementMode,
            replacementValue: group.replacementValue,
          },
        });
        group.indexInType = newIndex;
      });

      // Tras la renumeración los índices del tipo son 1..N contiguos: el
      // contador de nextIndex() continúa en N (no en el máximo provisional).
      session.nextIndexByType.set(type, ordered.length);
    }

    for (const { group, beforeReplacement } of renumbered) {
      // ADR-076 §4 fila 2 (el defecto que reporta este ADR): renumerar no
      // es una decisión sobre el valor. Antes de este ADR, la guarda de
      // arriba (`newIndex === group.indexInType`) era el único mecanismo
      // que hacía sobrevivir una edición manual, y solo por accidente —
      // acá se hace explícito.
      if (group.replacementMode === ReplacementMode.Placeholder && !group.replacementValueUserSet) {
        // ADR-057: la escalera usa group.members (sin cambios acá) contra
        // el indexInType YA actualizado arriba.
        group.replacementValue = computeReplacementValue(
          group,
          this.env(session),
          // maskFormat no aplica: esta rama solo corre en modo placeholder.
          maskFormatFallback(group.type),
        );
      }
      // ADR-251 §3: el `indexInType` ordena el número de choque.
      this.refreshInitialsValue(session, group);
      group.updatedAt = Date.now();

      const changed: (keyof EntityGroup)[] = [
        "indexInType",
        ...this.emitReplacementChangeIfNeeded(session, group, beforeReplacement),
        "updatedAt",
      ];
      this.emitGroupUpdated(session, group, changed);
    }
  }

  /**
   * Primera aparición documental de un grupo: mínimo entre sus ocurrencias
   * grabadas por (`pageIndex`, `bbox.y`, `bbox.x`) — desempate por
   * `normalizedValue` asc para determinismo total (ADR-028).
   */
  private firstDocumentPosition(session: Session, group: InternalGroup): DocumentPosition {
    let best: DocumentPosition | null = null;
    for (const rec of recordsOfGroup(session, group.id)) {
      const candidate = recordPosition(rec);
      if (!best || compareDocumentPosition(candidate, best) < 0) best = candidate;
    }
    // Invariante members.length >= 1 (Grouping_Engine.md §10): todo grupo
    // tiene al menos una ocurrencia grabada.
    return best ?? { pageIndex: 0, y: 0, x: 0, normalizedValue: group.canonicalValue };
  }

  /**
   * ADR-219 §2: la definición de un tipo propio, primero entre los guardados
   * (`detection.userTypes`) y después entre los del documento.
   */
  private findUserType(
    session: Session,
    id: UserEntityTypeId,
  ): UserEntityTypeDefinition | undefined {
    return (
      this.ctx?.config.detection.userTypes.find((type) => type.id === id) ??
      session.sessionTypes.find((type) => type.id === id)
    );
  }

  /** Lo que las funciones puras necesitan para resolver los grupos de `session` (ADR-219, ADR-221). */
  private env(session: Session): GroupEnv {
    return {
      seed: session.seed,
      country: this.ctx?.config.detection.country ?? "AR",
      findUserType: (id) => this.findUserType(session, id),
      initialsOf: (groupId) => this.initialsValues(session).get(groupId),
    };
  }

  /**
   * ADR-251 §3: las iniciales de cada grupo `Person` de la sesión, con el número
   * de choque. Se valida contra los grupos `Person` actuales en cada lectura
   * (O(grupos), sin asignar) y se recalcula si cambió el conjunto, algún
   * `canonicalValue` o algún `indexInType`; al recalcular marca `initialsDirty`
   * para que `syncInitials` avise a quienes les cambió.
   */
  private initialsValues(session: Session): ReadonlyMap<string, string> {
    const cache = session.initialsCache;
    if (cache !== undefined) {
      let position = 0;
      let valid = true;
      for (const group of session.groups.values()) {
        if (group.type !== EntityType.Person) continue;
        if (
          cache.ids[position] !== group.id ||
          cache.canonicalValues[position] !== group.canonicalValue ||
          cache.indexes[position] !== group.indexInType
        ) {
          valid = false;
          break;
        }
        position += 1;
      }
      if (valid && position === cache.ids.length) return cache.values;
    }
    const persons = [...session.groups.values()].filter(
      (group) => group.type === EntityType.Person,
    );
    const byCanonicalValue = new Map<string, string>();
    for (const { canonicalValue } of persons) {
      byCanonicalValue.set(
        canonicalValue,
        cache?.byCanonicalValue.get(canonicalValue) ?? buildInitials(canonicalValue),
      );
    }
    const next: InitialsCache = {
      ids: persons.map((group) => group.id),
      canonicalValues: persons.map((group) => group.canonicalValue),
      indexes: persons.map((group) => group.indexInType),
      byCanonicalValue,
      values: assignInitialsValues(
        persons,
        (value) => byCanonicalValue.get(value) ?? buildInitials(value),
      ),
    };
    session.initialsCache = next;
    session.initialsDirty = true;
    return next.values;
  }

  /**
   * ADR-251 §3: si el grupo está en `initials` y el valor no lo escribió el
   * usuario, lo deja con el valor de iniciales actual. No emite: lo hace quien
   * llama, con su `emitReplacementChangeIfNeeded` o el `ENTITY_GROUP_*` que ya
   * iba a emitir.
   */
  private refreshInitialsValue(
    session: Session,
    group: InternalGroup,
    env: GroupEnv = this.env(session),
  ): void {
    if (group.replacementMode !== ReplacementMode.Initials || group.replacementValueUserSet) return;
    group.replacementValue = computeReplacementValue(group, env, "");
  }

  /**
   * ADR-251 §3: después de una mutación que cambió el conjunto de grupos
   * `Person`, el `canonicalValue` o el `indexInType` de alguno, los demás
   * grupos `Person` pueden haber cambiado su número de choque. Los que están en
   * `initials` sin valor escrito a mano toman el valor nuevo y lo emiten con
   * `GROUP_REPLACEMENT_CHANGED`, como la renumeración de `placeholder`; todos los
   * que cambiaron sus vistas previas salen en un `ENTITY_GROUP_UPDATED` con
   * `"replacementPreviews"` en `changes`. Un valor escrito a mano no se toca
   * (ADR-076). Sin cambio en las iniciales, no hace nada.
   */
  private syncInitials(session: Session): void {
    const values = this.initialsValues(session);
    if (!session.initialsDirty) return;
    session.initialsDirty = false;
    // Un solo caché para todo el recorrido: `this.env` lo revalida en cada lectura.
    const env: GroupEnv = { ...this.env(session), initialsOf: (groupId) => values.get(groupId) };
    for (const group of [...session.groups.values()]) {
      if (group.type !== EntityType.Person) continue;
      const beforeReplacement = {
        replacementMode: group.replacementMode,
        replacementValue: group.replacementValue,
      };
      this.refreshInitialsValue(session, group, env);
      const replacementChanged = this.emitReplacementChangeIfNeeded(
        session,
        group,
        beforeReplacement,
      );
      if (
        replacementChanged.length === 0 &&
        initialsPreviewFor(group, env) === group.initialsPreview
      ) {
        continue;
      }
      group.updatedAt = Date.now();
      this.emitGroupUpdated(session, group, [...replacementChanged, "updatedAt"]);
    }
  }

  /** ADR-219 §2: ¿es un tipo base, o un tipo propio guardado o de la sesión? */
  private isKnownType(session: Session, type: EntityTypeId): boolean {
    return !isUserEntityType(type) || this.findUserType(session, type) !== undefined;
  }

  /**
   * ADR-219 §3: rechaza (sin mutar nada) un tipo propio desconocido como destino
   * de una reclasificación o de un conflicto.
   */
  private assertKnownType(session: Session, type: EntityTypeId): void {
    if (this.isKnownType(session, type)) return;
    throw new GroupingInvalidPatchError("patch.type es un tipo propio desconocido.", {
      documentId: session.documentId,
      type,
    });
  }

  /**
   * ADR-224 §2: recalcula `formatId` del grupo. Es el `formatId` del primer
   * registro (orden documental) del grupo que lo tiene y cuyo tipo de detector
   * es el tipo actual del grupo. Devuelve `true` si cambió.
   */
  private refreshFormatId(session: Session, group: InternalGroup): boolean {
    let best: SessionOccurrenceRecord | undefined;
    for (const rec of recordsOfGroup(session, group.id)) {
      if (rec.formatId === undefined) continue;
      if (rec.entityType !== group.type) continue;
      if (
        best === undefined ||
        compareDocumentPosition(recordPosition(rec), recordPosition(best)) < 0
      ) {
        best = rec;
      }
    }
    if (best?.formatId === group.formatId) return false;
    if (best?.formatId === undefined) delete group.formatId;
    else group.formatId = best.formatId;
    return true;
  }

  /** ADR-029: resolución de `mask` para un grupo ya existente en la sesión. */
  private resolveMaskFormat(session: Session, group: InternalGroup): string {
    return resolveMaskFormatFromRecords(recordsOfGroup(session, group.id), group.type);
  }

  /*
   * No es `async`: todo el trabajo es cómputo síncrono en memoria. Se
   * envuelve en try/catch devolviendo Promise.resolve/reject explícitos para
   * conservar el contrato `Promise<T>` sin disparar
   * @typescript-eslint/require-await — mismo patrón que
   * `RegexEngine.process` (regex-engine/src/regex.engine.ts), necesario acá
   * porque los handlers del bus (`handleGroupUpdateRequested`, etc.) dependen
   * de que todo throw se convierta en rejection para que su `.catch(...)`
   * lo capture (una `throw` síncrona de una función no-async rompería esa
   * cadena).
   */
  applyGroupUpdate(req: GroupUpdateRequested): Promise<EntityGroup> {
    try {
      return Promise.resolve(this.doApplyGroupUpdate(req));
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * ADR-170 §2: cuerpo síncrono de `applyGroupUpdate`, extraído para que
   * `previewEdit` pueda reusarlo directo (sin pasar por una `Promise`, que
   * no se puede desenvolver síncronamente aunque ya esté resuelta — los
   * callbacks de `.then` siempre van a la cola de microtareas). Mismo patrón
   * que `applyGroupSplit`/`doApplyGroupSplit`, que ya lo hacía.
   */
  private doApplyGroupUpdate(req: GroupUpdateRequested): EntityGroup {
    {
      this.assertNotDisposed();
      this.assertInitialized();
      this.assertValidRequest(req);
      const { session, group } = this.requireGroup(req.documentId, req.groupId);
      this.validatePatch(req.patch);

      const { type, replacementMode, replacementValue, enabled, canonicalValue, personGender } =
        req.patch;
      // ADR-219 §3: se rechaza ANTES de mutar nada. Un tipo propio desconocido
      // como destino, y `synthetic` sobre un tipo propio (el destino, si el
      // patch también reclasifica).
      if (type !== undefined) this.assertKnownType(session, type);
      if (replacementMode === ReplacementMode.Synthetic && isUserEntityType(type ?? group.type)) {
        throw new GroupingInvalidPatchError(
          "replacementMode synthetic no se acepta sobre un tipo propio.",
          { documentId: req.documentId, groupId: group.id, type: type ?? group.type },
        );
      }
      // ADR-251 §4: `initials` solo sobre `Person` (el destino, si el patch
      // también reclasifica). Mismo rechazo previo a mutar que el de arriba.
      if (
        replacementMode === ReplacementMode.Initials &&
        (type ?? group.type) !== EntityType.Person
      ) {
        throw new GroupingInvalidPatchError("replacementMode initials solo aplica a Person.", {
          documentId: req.documentId,
          groupId: group.id,
          type: type ?? group.type,
        });
      }
      group.userDecided = true;
      const changed = new Set<keyof EntityGroup>();
      const beforeReplacement = {
        replacementMode: group.replacementMode,
        replacementValue: group.replacementValue,
      };

      // ADR-082 §2: va PRIMERO — el tipo gobierna el label del token, qué
      // regla de scope `type` aplica y si `personGender` tiene sentido, así
      // que las ramas de abajo tienen que ver el tipo nuevo. Un `type` igual
      // al vigente es no-op (no entra en `changed`).
      if (type !== undefined && type !== group.type) {
        for (const key of this.changeGroupType(session, group, type)) changed.add(key);
      }

      if (canonicalValue !== undefined) {
        group.canonicalValue = canonicalValue;
        changed.add("canonicalValue");
      }

      // ADR-069 §4: "f"/"m" escriben el campo, "neutral" lo borra, y los tres
      // marcan la elección como del humano. Sobre un grupo que no es Person
      // se ignora con warn y no toca replacementValue (ADR-060 §2).
      if (personGender !== undefined) {
        if (group.type !== EntityType.Person) {
          this.ctx?.logger.warn(
            "patch.personGender sobre un grupo que no es Person; se ignora (ADR-069 §4).",
            { documentId: req.documentId, groupId: group.id, type: group.type },
          );
        } else {
          const nextGender: PersonGender | undefined =
            personGender === "neutral" ? undefined : personGender;
          if (nextGender !== group.personGender) {
            setPersonGender(group, nextGender);
            changed.add("personGender");
          }
          group.personGenderUserSet = true;
        }
      }

      // ADR-069 §6(a): edición manual de canonicalValue re-infiere género en
      // un Person sin elección del humano. Si el patch.personGender de arriba
      // vino en la misma request, ya marcó personGenderUserSet=true y
      // inferGenderIfDue queda en no-op — la elección explícita siempre gana.
      if (canonicalValue !== undefined && inferGenderIfDue(group)) {
        changed.add("personGender");
      }

      if (enabled !== undefined) {
        group.enabled = enabled;
        changed.add("enabled");
        /*
         * ADR-094 §4: la marca significa "el detector dudó y NADIE decidió
         * todavía". Tildar o destildar la casilla ES decidir, en los dos
         * sentidos — el usuario ya la miró. Sin esto la marca quedaría pegada
         * a un grupo que el usuario ya resolvió.
         */
        if (group.needsReview) {
          group.needsReview = false;
          changed.add("needsReview");
        }
      }

      if (replacementMode !== undefined) {
        group.replacementMode = replacementMode;
        group.replacementMode = resolveMode(group, session.rules);
        if (replacementValue === undefined) {
          // ADR-057 §7: solo se llega acá cuando el patch NO trae
          // replacementValue explícito — la edición manual del usuario nunca
          // pasa por la escalera. ADR-076 §3/§4 fila 4: el usuario tocó el
          // selector de modo — el valor atado al modo anterior ya no aplica,
          // así que esto recalcula y apaga el flag sin importar su estado
          // previo (es también la vía de vuelta al valor automático, §5).
          group.replacementValue = computeReplacementValue(
            group,
            this.env(session),
            this.resolveMaskFormat(session, group),
          );
          group.replacementValueUserSet = false;
        }
      }

      if (replacementValue !== undefined) {
        // ADR-076 §2: el único canal por el que el usuario escribe un valor.
        // "" cuenta como edición (es lo que corresponde para redact) — no
        // hay chequeo de longitud. Si el patch también trae replacementMode,
        // la rama de arriba ya corrió y no tocó replacementValue (guardada
        // por `replacementValue === undefined`): la que gana es la que el
        // usuario escribió (§2, segunda precisión).
        group.replacementValue = replacementValue;
        group.replacementValueUserSet = true;
      } else if (
        replacementMode === undefined &&
        changed.has("personGender") &&
        !group.replacementValueUserSet && // ADR-076 §4 fila 5
        (group.replacementMode === ReplacementMode.Placeholder ||
          group.replacementMode === ReplacementMode.Synthetic)
      ) {
        // El género cambió (explícito o inferido por el trigger de arriba) y
        // ninguna otra rama recalculó replacementValue todavía: el label de
        // la escalera (labels.ts, resolveLabelSet) depende de personGender,
        // y desde ADR-071 §5/§6 el sintetizador también filtra por género —
        // atado antes solo a placeholder (ADR-071 §6).
        group.replacementValue = computeReplacementValue(
          group,
          this.env(session),
          this.resolveMaskFormat(session, group),
        );
      } else if (
        canonicalValue !== undefined &&
        isUserEntityType(group.type) &&
        group.replacementMode === ReplacementMode.Mask &&
        !group.replacementValueUserSet
      ) {
        // ADR-219 §3: la máscara de un tipo propio sigue al valor canónico.
        group.replacementValue = computeReplacementValue(
          group,
          this.env(session),
          this.resolveMaskFormat(session, group),
        );
      } else if (canonicalValue !== undefined) {
        // ADR-251 §3: las iniciales siguen al valor canónico (no-op en otro modo).
        this.refreshInitialsValue(session, group);
      }

      for (const key of this.emitReplacementChangeIfNeeded(session, group, beforeReplacement)) {
        changed.add(key);
      }

      if (changed.size === 0) {
        return toPublicGroup(group, this.env(session), this.resolveMaskFormat(session, group));
      }

      group.updatedAt = Date.now();
      changed.add("updatedAt");

      this.emitGroupUpdated(session, group, [...changed]);
      if (enabled !== undefined) {
        this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.GROUP_TOGGLED, {
          documentId: req.documentId,
          groupId: group.id,
          enabled: group.enabled,
        });
      }
      // ADR-251 §3: un `canonicalValue`, un tipo o un modo nuevos pueden cambiar
      // el número de choque de las demás personas.
      this.syncInitials(session);

      return toPublicGroup(group, this.env(session), this.resolveMaskFormat(session, group));
    }
  }

  // No `async`: ver nota en applyGroupUpdate.
  applyGroupMerge(req: GroupMergeRequested): Promise<EntityGroup> {
    try {
      return Promise.resolve(this.doApplyGroupMerge(req));
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /** ADR-170 §2: ídem `doApplyGroupUpdate`, cuerpo síncrono para que `previewEdit` lo reuse. */
  private doApplyGroupMerge(req: GroupMergeRequested): EntityGroup {
    {
      this.assertNotDisposed();
      this.assertInitialized();
      this.assertValidRequest(req);
      const { documentId, sourceGroupId, targetGroupId } = req;
      const session = this.sessions.get(documentId);
      const source = session?.groups.get(sourceGroupId);
      const target = session?.groups.get(targetGroupId);
      if (!session || !source) throw new GroupingGroupNotFoundError(documentId, sourceGroupId);
      if (!target) throw new GroupingGroupNotFoundError(documentId, targetGroupId);

      // Caso 54 (§13, ADR-173 §1): rechazar SIN mutar nada — mismo grupo, o
      // tipos distintos (un grupo tiene un solo `replacementValue`; fusionar
      // tipos distintos haría que el documento afirmara que dos entidades de
      // tipos distintos son la misma).
      if (sourceGroupId === targetGroupId) {
        throw new GroupingInvalidPatchError("sourceGroupId y targetGroupId son el mismo grupo.", {
          documentId,
          sourceGroupId,
          targetGroupId,
        });
      }
      if (source.type !== target.type) {
        throw new GroupingInvalidPatchError("los grupos a fusionar son de tipos distintos.", {
          documentId,
          sourceGroupId,
          targetGroupId,
          sourceType: source.type,
          targetType: target.type,
        });
      }
      session.candidateIndex = undefined;

      target.userDecided = true;

      // "Algoritmos clave" > indexInType: fusionar A(source) en B(target) ->
      // B conserva min(A.index, B.index); A se elimina.
      const newIndex = Math.min(source.indexInType, target.indexInType);
      target.indexInType = newIndex;

      for (const [value, freq] of source.aliasFrequency) {
        const current = target.aliasFrequency.get(value) ?? 0;
        if (current === 0) target.aliases.push(value);
        target.aliasFrequency.set(value, current + freq);
        if (!target.aliasFirstSeen.has(value)) {
          const info = source.aliasFirstSeen.get(value);
          if (info) target.aliasFirstSeen.set(value, info);
        }
      }
      for (const nv of source.normalizedValues) target.normalizedValues.add(nv);
      // ADR-085 §7: pasaron a ser un solo grupo, así que el sobreviviente
      // acepta los tipos que aceptaba cualquiera de los dos.
      for (const t of source.absorbedTypes) target.absorbedTypes.add(t);
      target.members.push(...source.members);

      // Reasignar ANTES de recalcular canonicalValue/replacementValue: ambos
      // se derivan de session.recordedOccurrences, que debe reflejar ya la
      // membresía fusionada (incluye resolveMaskFormat, ADR-029).
      for (const rec of session.recordedOccurrences) {
        if (rec.groupId === sourceGroupId) rec.groupId = targetGroupId;
      }
      session.recordIndex = undefined;

      // ADR-176 §2: todo conflicto SIN RESOLVER de `source` pasa a apuntar a
      // `target` -- `source` desaparece abajo, y un conflicto que siguiera
      // apuntando a él quedaría inalcanzable (caso 61, el invariante "todo
      // conflicto sin resolver apunta a un grupo que existe"). A diferencia
      // de la división, acá no hace falta el criterio geométrico: el grupo
      // entero se va, así que TODO conflicto pendiente lo sigue, sea o no
      // `heldManual`.
      for (const [conflictId, c] of session.conflicts) {
        if (c.resolved) continue;
        if (c.groupId !== sourceGroupId) continue;
        session.conflicts.set(conflictId, { ...c, groupId: targetGroupId });
      }

      const beforeCanonical = target.canonicalValue;
      if (target.aliases.includes(target.canonicalValue)) {
        this.recomputeCanonicalValue(session, target);
      }

      // ADR-069 §6(a): "al fusionar" — trigger propio, no condicionado a que
      // canonicalValue haya cambiado de verdad. `target` es el grupo que
      // sobrevive (su identidad no cambia con el merge): su personGender y
      // personGenderUserSet ya vienen de él solo — no se copian del `source`
      // que se elimina abajo (ADR-069 §5, "hereda... del grupo que sobrevive").
      const genderChanged = inferGenderIfDue(target);

      const beforeReplacement = {
        replacementMode: target.replacementMode,
        replacementValue: target.replacementValue,
      };
      // ADR-029: el replacementValue (mask, y por índice placeholder/
      // synthetic) depende de la membresía fusionada — se recalcula siempre
      // tras un merge, no solo cuando cambia el índice. target.members ya
      // incluye los de `source` (arriba): la escalera de ADR-057 ve el peor
      // caso del grupo fusionado completo, ya con el personGender resuelto
      // arriba si cambió. ADR-076 §4 fila 6: el grupo sobreviviente conserva
      // su identidad —id, modo, personGenderUserSet (ADR-069 §5)— y también
      // su replacementValueUserSet; `source` se elimina sin que su propio
      // flag importe.
      if (!target.replacementValueUserSet) {
        target.replacementValue = computeReplacementValue(
          target,
          this.env(session),
          this.resolveMaskFormat(session, target),
        );
      }
      target.updatedAt = Date.now();

      session.groups.delete(sourceGroupId);
      // ADR-251 §3: `source` ya no es una persona que pueda chocar con `target`.
      this.refreshInitialsValue(session, target);

      const changed: (keyof EntityGroup)[] = ["members", "aliases", "updatedAt", "indexInType"];
      if (target.canonicalValue !== beforeCanonical) changed.push("canonicalValue");
      // ADR-224 §2: la fusión recalcula el formato (los records ya apuntan a `target`).
      if (this.refreshFormatId(session, target)) changed.push("formatId");
      if (genderChanged) changed.push("personGender");
      changed.push(...this.emitReplacementChangeIfNeeded(session, target, beforeReplacement));

      this.emitGroupUpdated(session, target, changed);
      this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED, {
        documentId,
        groupId: sourceGroupId,
      });
      this.syncInitials(session);

      return toPublicGroup(target, this.env(session), this.resolveMaskFormat(session, target));
    }
  }

  // No `async`: ver nota en applyGroupUpdate.
  applyGroupSplit(
    req: GroupSplitRequested,
  ): Promise<{ merged: EntityGroup; created: EntityGroup }> {
    try {
      return Promise.resolve(this.doApplyGroupSplit(req));
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private doApplyGroupSplit(req: GroupSplitRequested): {
    merged: EntityGroup;
    created: EntityGroup;
  } {
    this.assertNotDisposed();
    this.assertInitialized();
    this.assertValidRequest(req);
    const { documentId, groupId, occurrenceIds } = req;
    const { session, group } = this.requireGroup(documentId, groupId);

    const idsToMove = new Set(occurrenceIds);
    const movedMembers = group.members.filter((m) => idsToMove.has(m.occurrenceId));
    const remainingMembers = group.members.filter((m) => !idsToMove.has(m.occurrenceId));

    // Caso 55 (§13, ADR-173 §2): rechazar SIN mutar nada — vacío, un id que
    // no es member del grupo, o todos los members (dejaría el grupo original
    // sin members, violando el invariante `members.length >= 1` de
    // `03_Data_Model.md` §9).
    if (occurrenceIds.length === 0) {
      throw new GroupingInvalidPatchError("occurrenceIds vacío.", { documentId, groupId });
    }
    if (movedMembers.length !== idsToMove.size) {
      throw new GroupingInvalidPatchError(
        "occurrenceIds contiene un id que no es member del grupo.",
        { documentId, groupId, occurrenceIds },
      );
    }
    if (remainingMembers.length === 0) {
      throw new GroupingInvalidPatchError("occurrenceIds contiene todos los members del grupo.", {
        documentId,
        groupId,
        occurrenceIds,
      });
    }

    session.candidateIndex = undefined;

    const recordsById = new Map(session.recordedOccurrences.map((r) => [r.occurrenceId, r]));
    const movedRecords = movedMembers
      .map((m) => recordsById.get(m.occurrenceId))
      .filter((r): r is SessionOccurrenceRecord => r !== undefined);
    const remainingRecords = remainingMembers
      .map((m) => recordsById.get(m.occurrenceId))
      .filter((r): r is SessionOccurrenceRecord => r !== undefined);

    const now = Date.now();
    const newIndex = this.nextIndex(session, group.type);
    // ADR-191 §2: consume el id reservado y reserva uno nuevo.
    const createdId = session.reservedSplitGroupId;
    session.reservedSplitGroupId = crypto.randomUUID();
    const created: InternalGroup = {
      id: createdId,
      type: group.type,
      canonicalValue: "",
      members: movedMembers,
      // §13 caso 6: hereda el modo del grupo original, incluido uno puesto a
      // mano. `resolveMode` corre igual más abajo, así que una regla de
      // grupo/tipo/global sigue ganando sobre lo heredado con la precedencia
      // de siempre — lo único que cambia es el piso: antes era `placeholder`
      // fijo, y un `synthetic` elegido a mano se perdía al dividir. La
      // fusión ya preservaba el modo del sobreviviente; esto deja las dos
      // operaciones con el mismo criterio.
      replacementMode: group.replacementMode,
      replacementValue: "",
      indexInType: newIndex,
      enabled: true,
      needsReview: false,
      aliases: [],
      createdAt: now,
      updatedAt: now,
      personGenderUserSet: false,
      // ADR-076 §4 fila 1/7: un grupo recién creado no tiene edición que
      // preservar.
      replacementValueUserSet: false,
      userDecided: false,
      initialsPreview: "",
      // ADR-085 §7: copia, no la misma referencia — es la misma
      // clasificación partida en dos, pero cada mitad evoluciona sola.
      absorbedTypes: new Set(group.absorbedTypes),
      normalizedValues: new Set(),
      aliasFrequency: new Map(),
      aliasFirstSeen: new Map(),
    };
    this.rebuildAliasBookkeeping(created, movedRecords);
    if (created.aliases.length > 0) this.recomputeCanonicalValue(session, created);
    // ADR-069 §6(a): "al crearlo" — un split crea un InternalGroup nuevo, sin
    // elección del humano todavía, igual que createGroup.
    inferGenderIfDue(created);
    const createdMode = resolveMode(created, session.rules);
    created.replacementMode = createdMode;
    // ADR-057: created.members ya es movedMembers (arriba) — la escalera ve
    // exactamente los members del grupo nuevo.
    // movedRecords, no session.recordedOccurrences: la reasignación de
    // groupId a `created.id` recién pasa más abajo.
    const movedMaskFormat = resolveMaskFormatFromRecords(movedRecords, created.type);
    created.replacementValue = computeReplacementValue(created, this.env(session), movedMaskFormat);
    session.groups.set(created.id, created);
    // ADR-274 §2: las dos mitades las agrupó el usuario.
    created.userDecided = true;
    group.userDecided = true;

    // El grupo original preserva canonicalValue si fue fijado manualmente
    // (no está entre los aliases actuales, spec §13 caso 18).
    const preserveCanonical = !group.aliases.includes(group.canonicalValue);
    const previousCanonical = group.canonicalValue;
    group.members = remainingMembers;
    this.rebuildAliasBookkeeping(group, remainingRecords);
    if (preserveCanonical) {
      group.canonicalValue = previousCanonical;
    } else if (group.aliases.length > 0) {
      this.recomputeCanonicalValue(session, group);
    }

    const beforeReplacement = {
      replacementMode: group.replacementMode,
      replacementValue: group.replacementValue,
    };
    // ADR-029: el mask depende de los members remanentes tras la división.
    // Se usa `remainingRecords` directo (no session.recordedOccurrences): la
    // reasignación de groupId a `created.id` para los movidos pasa recién
    // abajo. group.members ya es remainingMembers (arriba): la escalera de
    // ADR-057 ve el grupo original ya reducido. ADR-076 §4 fila 8: `group`
    // es el mismo grupo de antes, con menos members — su valor manual, si
    // tiene uno, se respeta igual que el de `dropOccurrences` (fila 9).
    const remainingMaskFormat = resolveMaskFormatFromRecords(remainingRecords, group.type);
    if (!group.replacementValueUserSet) {
      group.replacementValue = computeReplacementValue(
        group,
        this.env(session),
        remainingMaskFormat,
      );
    }
    group.updatedAt = now;

    for (const rec of session.recordedOccurrences) {
      if (idsToMove.has(rec.occurrenceId)) rec.groupId = created.id;
    }
    session.recordIndex = undefined;
    // ADR-224 §2: la división recalcula el formato de las dos mitades, ya con
    // los records reasignados.
    const formatIdChanged = this.refreshFormatId(session, group);
    this.refreshFormatId(session, created);
    // ADR-251 §3: las dos mitades ya tienen su valor canónico final y están en
    // la sesión; el número de choque se calcula sobre eso.
    this.refreshInitialsValue(session, created);
    this.refreshInitialsValue(session, group);

    // ADR-176 §2: un conflicto `heldManual` SIN RESOLVER del grupo dividido
    // pasa al grupo -- original o nuevo -- que se queda con el member que se
    // superpone a la ocurrencia retenida. Mismo criterio con el que nació el
    // conflicto (`findOverlapConflict`: fragmentos, ADR-107, ratio > 0.5). A
    // diferencia de la fusión, acá NO se reapuntan los conflictos genéricos:
    // el grupo original sigue existiendo, así que uno sin `heldManual` (sin
    // `occurrenceId`/`bbox` en sus candidatos, caso 25 errata) no tiene con
    // qué decidir si se fue con el nuevo o se quedó, y por default se queda
    // -- ya apunta a `groupId`, que no cambió.
    for (const [conflictId, c] of session.conflicts) {
      if (c.resolved || c.heldManual !== true || c.groupId !== groupId) continue;
      const heldOccurrence = session.heldManualOccurrences.get(conflictId);
      if (!heldOccurrence) continue;
      const wentWithCreated = movedRecords.some(
        (rec) =>
          maxFragmentIntersectionRatio(
            rec.bbox,
            rec.fragments,
            heldOccurrence.bbox,
            heldOccurrence.fragments,
          ) > 0.5,
      );
      if (wentWithCreated) {
        session.conflicts.set(conflictId, { ...c, groupId: created.id });
      }
    }

    const changed: (keyof EntityGroup)[] = [
      "members",
      "aliases",
      "canonicalValue",
      "updatedAt",
      ...(formatIdChanged ? (["formatId"] as const) : []),
      ...this.emitReplacementChangeIfNeeded(session, group, beforeReplacement),
    ];
    this.emitGroupUpdated(session, group, changed);
    this.emitGroupCreated(session, created);
    this.syncInitials(session);

    return {
      merged: toPublicGroup(group, this.env(session), remainingMaskFormat),
      created: toPublicGroup(created, this.env(session), movedMaskFormat),
    };
  }

  /**
   * ADR-171 §2: el usuario elimina la entidad. Quita el grupo de la sesión y
   * emite `ENTITY_GROUP_REMOVED`; descarta sus conflictos con
   * `CONFLICT_RESOLVED` (mismo criterio que `dropOccurrences` cuando un
   * grupo se queda sin members, caso 25); su `indexInType` queda como hueco
   * hasta la próxima renumeración de `finishSession` (caso 15); cada alias
   * normalizado entra a `Session.removedValues`; y — a diferencia de
   * `dropOccurrences` — los registros de ocurrencias del grupo se
   * **conservan** en `session.recordedOccurrences` (nunca se tocan acá), así
   * el dedup por identidad (ADR-038 §3) los sigue reconociendo. Sin grupo
   * vivo (`session.groups.has(rec.groupId)` da `false` tras el `delete` de
   * arriba), esos registros dejan de ocupar lugar para contención y
   * superposición (ADR-177 §1) — ver `findContainingRecord`/
   * `findOverlapConflict`. Grupo inexistente (nunca existió, o pedirlo dos
   * veces) → `warn` + no-op: idempotente por construcción.
   *
   * ADR-175 §1 (caso 59): un conflicto `heldManual` de este grupo NO se
   * resuelve como los demás — el invariante de `Conflict.heldManual`
   * prohíbe `resolved: true` con `heldManual` todavía puesto. Se oculta
   * sola por el mismo camino que `winner: "manual"`
   * (`resolveHeldManualConflict`), y si su valor normalizado quedó en
   * `removedValues` por el barrido de `group.normalizedValues` de abajo, se
   * quita: lo que el usuario marcó a mano gana sobre la supresión de la
   * detección que acaba de desaparecer.
   *
   * ADR-178 §2: al final, por cada registro del grupo eliminado (en el
   * orden de `recordedOccurrences`), lo que quedó guardado a su nombre
   * (ocurrencias manuales contenidas, ADR-178 §1) se saca de
   * `containedManualOccurrences` y se re-procesa por `processOccurrence`
   * COMPLETO — dedup, paso 0, contención, superposición, matching — como si
   * llegara en este momento. Corre DESPUÉS de poblar `removedValues`
   * arriba a propósito: si el valor contenido estaba entre los alias
   * eliminados, el paso 0 lo suprime, que es lo correcto (B5-1 de la
   * revisión 5).
   */
  applyGroupRemove(req: GroupRemoveRequested): Promise<void> {
    try {
      this.assertNotDisposed();
      this.assertInitialized();
      this.assertValidRequest(req);
      const session = this.sessions.get(req.documentId);
      const group = session?.groups.get(req.groupId);
      if (!session || !group) {
        this.ctx?.logger.warn("GROUP_REMOVE_REQUESTED con groupId desconocido; no-op.", {
          documentId: req.documentId,
          groupId: req.groupId,
        });
        return Promise.resolve();
      }

      session.candidateIndex = undefined;
      session.groups.delete(req.groupId);
      this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED, {
        documentId: req.documentId,
        groupId: req.groupId,
      });

      const revivedNormalizedValues: string[] = [];
      for (const [conflictId, conflict] of session.conflicts) {
        if (conflict.groupId !== req.groupId) continue;
        if (conflict.heldManual === true) {
          const heldOccurrence = session.heldManualOccurrences.get(conflictId);
          this.resolveHeldManualConflict(session, conflict, "manual");
          if (heldOccurrence) revivedNormalizedValues.push(heldOccurrence.normalizedValue);
          continue;
        }
        session.conflicts.set(conflictId, {
          ...conflict,
          resolved: true,
          resolvedType: group.type,
        });
        this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_RESOLVED, {
          documentId: req.documentId,
          conflictId,
          entityType: group.type,
        });
      }

      for (const normalizedValue of group.normalizedValues) {
        session.removedValues.add(normalizedValue);
      }
      for (const normalizedValue of revivedNormalizedValues) {
        session.removedValues.delete(normalizedValue);
      }

      // ADR-178 §2: el grupo eliminado deja de tapar lo que quedó guardado a
      // nombre de sus registros. Orden determinista: por contenedor en el
      // orden de `recordedOccurrences` (nunca se tocan por un
      // `applyGroupRemove`, así que siguen apuntando a `req.groupId`), y
      // dentro de cada contenedor en orden de llegada (orden del array).
      for (const containerRecord of session.recordedOccurrences) {
        if (containerRecord.groupId !== req.groupId) continue;
        const saved = session.containedManualOccurrences.get(containerRecord.occurrenceId);
        if (!saved) continue;
        session.containedManualOccurrences.delete(containerRecord.occurrenceId);
        for (const occurrence of saved) {
          this.processOccurrenceNow(session, occurrence);
        }
      }
      // ADR-251 §3: una persona menos puede soltar el número de otra.
      this.syncInitials(session);

      return Promise.resolve();
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * ADR-171 §4: quita `value` (normalizado con `normalizeEntityValue`, la
   * misma normalización de `Occurrence.normalizedValue` — ADR-115 §1) de
   * `Session.removedValues`. Solo lo invoca el Orchestrator en
   * `addManualEntity` para un agregado manual NUEVO, antes de `reopenSession`
   * — la re-aplicación automática de literales retenidos tras un
   * `reanalyze` (ADR-061 §5) no la llama, así que sus ocurrencias de un
   * valor eliminado se siguen descartando por el paso 0 de Matching. Sesión
   * inexistente → `warn` + no-op.
   *
   * ADR-175 §2 (caso 62), reemplazado por ADR-177 §2: también olvida TODO
   * registro NO VIVO (`!session.groups.has(rec.groupId)`) con este valor
   * normalizado, sea del grupo eliminado o `SUPPRESSED_GROUP_ID`, sin
   * importar qué lo dejó no vivo — una eliminación (ADR-171 §2, paso 5) o un
   * `winner: "detected"` sobre un conflicto `heldManual`
   * (`resolveHeldManualConflict`, ADR-175 §2). Los registros VIVOS no se
   * tocan. Sin esto, `findDuplicateAnnotation` sigue viendo el registro no
   * vivo y un agregado manual nuevo del mismo valor, en la misma posición,
   * se descarta en silencio en vez de agruparse como entidad nueva (caso 64).
   */
  liftRemoval(documentId: string, value: string): void {
    this.assertNotDisposed();
    this.assertInitialized();
    const session = this.sessions.get(documentId);
    if (!session) {
      this.ctx?.logger.warn("liftRemoval() sin sesión activa.", { documentId });
      return;
    }
    const normalizedValue = normalizeEntityValue(value);
    session.removedValues.delete(normalizedValue);
    const kept = session.recordedOccurrences.filter(
      (rec) => !(!session.groups.has(rec.groupId) && rec.normalizedValue === normalizedValue),
    );
    session.recordedOccurrences.splice(0, session.recordedOccurrences.length, ...kept);
    session.recordIndex = undefined;
  }

  /**
   * ADR-176 §3: qué pasó con cada ocurrencia `source: Manual` de
   * `occurrenceIds`, procesada desde el último `reopenSession`. Solo lo
   * llama el façade (`addManualEntity`). Reemplaza el cálculo por
   * `normalizedValue`/tipo de ADR-175 §3 y su errata: acá no se compara
   * ningún valor, se lee la anotación que dejó `processOccurrence`.
   *
   * `groupIds`: los grupos ACTUALES (`session.groups`, así que una fusión o
   * división posterior ya se refleja) de los registros anotados, sin
   * repetir. Un registro cuyo grupo desapareció (fusión no debería dejar
   * huérfanos; por las dudas, se filtra) no aporta nada.
   * `heldConflictIds`: los conflictos anotados que siguen `heldManual` sin
   * resolver -- uno ya resuelto no cuenta más.
   * Ocurrencia sin anotación (id desconocido, o suprimida por ADR-171 §3) no
   * aporta a ninguna lista.
   * Sesión inexistente → listas vacías + `warn`.
   */
  manualOutcome(
    documentId: string,
    occurrenceIds: ReadonlyArray<string>,
  ): { readonly groupIds: ReadonlyArray<string>; readonly heldConflictIds: ReadonlyArray<string> } {
    this.assertNotDisposed();
    this.assertInitialized();
    const session = this.sessions.get(documentId);
    if (!session) {
      this.ctx?.logger.warn("manualOutcome() sin sesión activa.", { documentId });
      return { groupIds: [], heldConflictIds: [] };
    }
    const groupIds = new Set<string>();
    const heldConflictIds = new Set<string>();
    for (const occurrenceId of occurrenceIds) {
      const annotation = session.manualOutcomes.get(occurrenceId);
      if (!annotation) continue;
      if (annotation.kind === "conflict") {
        const conflict = session.conflicts.get(annotation.conflictId);
        if (conflict?.heldManual === true && !conflict.resolved) {
          heldConflictIds.add(annotation.conflictId);
        }
        continue;
      }
      const record = session.recordedOccurrences.find(
        (rec) => rec.occurrenceId === annotation.occurrenceId,
      );
      if (record && record.groupId !== SUPPRESSED_GROUP_ID && session.groups.has(record.groupId)) {
        groupIds.add(record.groupId);
      }
    }
    return { groupIds: [...groupIds], heldConflictIds: [...heldConflictIds] };
  }

  // No `async`: ver nota en applyGroupUpdate.
  applyRuleCreated(req: RuleCreated): Promise<void> {
    try {
      this.assertNotDisposed();
      this.assertInitialized();
      this.assertValidRequest(req);
      const session = this.sessions.get(req.documentId);
      if (!session) {
        this.ctx?.logger.warn("RULE_CREATED sin sesión activa.", { documentId: req.documentId });
        return Promise.resolve();
      }
      this.assertRuleAllowed(req.documentId, req.rule);
      session.rules.push(req.rule);
      this.recomputeAllGroupModes(session);
      return Promise.resolve();
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  // No `async`: ver nota en applyGroupUpdate.
  applyRuleUpdated(req: RuleUpdated): Promise<void> {
    try {
      this.assertNotDisposed();
      this.assertInitialized();
      this.assertValidRequest(req);
      const session = this.sessions.get(req.documentId);
      if (!session) {
        this.ctx?.logger.warn("RULE_UPDATED sin sesión activa.", { documentId: req.documentId });
        return Promise.resolve();
      }
      const idx = session.rules.findIndex((r) => r.id === req.ruleId);
      const current = idx >= 0 ? session.rules[idx] : undefined;
      if (idx < 0 || !current) {
        this.ctx?.logger.warn("RULE_UPDATED con ruleId desconocido; se ignora.", {
          documentId: req.documentId,
          ruleId: req.ruleId,
        });
        return Promise.resolve();
      }
      const updated = { ...current, ...req.patch, updatedAt: Date.now() };
      this.assertRuleAllowed(req.documentId, updated);
      session.rules[idx] = updated;
      this.recomputeAllGroupModes(session);
      return Promise.resolve();
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  // No `async`: ver nota en applyGroupUpdate.
  applyRuleDeleted(req: RuleDeleted): Promise<void> {
    try {
      this.assertNotDisposed();
      this.assertInitialized();
      this.assertValidRequest(req);
      const session = this.sessions.get(req.documentId);
      if (!session) {
        this.ctx?.logger.warn("RULE_DELETED sin sesión activa.", { documentId: req.documentId });
        return Promise.resolve();
      }
      const before = session.rules.length;
      session.rules = session.rules.filter((r) => r.id !== req.ruleId);
      if (session.rules.length === before) {
        this.ctx?.logger.warn("RULE_DELETED con ruleId desconocido; no-op.", {
          documentId: req.documentId,
          ruleId: req.ruleId,
        });
        return Promise.resolve();
      }
      this.recomputeAllGroupModes(session);
      return Promise.resolve();
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  // No `async`: ver nota en applyGroupUpdate.
  applyConflictResolve(req: ConflictResolveRequested): Promise<Conflict> {
    try {
      this.assertNotDisposed();
      this.assertInitialized();
      this.assertValidRequest(req);
      const session = this.sessions.get(req.documentId);
      const conflict = session?.conflicts.get(req.conflictId);
      if (!session || !conflict) {
        // spec §11 no define un EngineErrorCode dedicado a "conflictId no
        // encontrado" — se reutiliza GroupingGroupNotFoundError (ver nota 8 del
        // header de este archivo y grouping.errors.ts).
        throw new GroupingGroupNotFoundError(req.documentId, req.conflictId, { kind: "conflict" });
      }

      // ADR-174 §3: `winner` solo tiene sentido sobre un conflicto con
      // `heldManual` — sobre cualquier otro, rechazado. Un solo `warn`
      // (ADR-175 §2, hallazgo de la revisión 2): el propio throw alcanza,
      // igual que el resto de los rechazos de este motor (`validatePatch`,
      // `applyGroupMerge`/`applyGroupSplit`) — el handler del bus
      // (`logUiError`) es quien loguea cuando el pedido llega por
      // `CONFLICT_RESOLVE_REQUESTED`; loguear acá ADEMÁS producía dos warns
      // para el mismo rechazo.
      if (req.winner !== undefined && conflict.heldManual !== true) {
        throw new GroupingInvalidPatchError("winner solo aplica a un conflicto con heldManual.", {
          documentId: req.documentId,
          conflictId: req.conflictId,
          winner: req.winner,
        });
      }
      if (conflict.heldManual === true) {
        const resolved = this.resolveHeldManualConflict(
          session,
          conflict,
          req.winner ?? "detected",
        );
        return Promise.resolve(resolved);
      }

      // ADR-083 §1/§4: el usuario elige el TIPO. Ausente = el default, que es
      // el candidato de mayor confidence (empate a favor de Regex). Como
      // `regex-engine` emite siempre `confidence: 1.0`, ese default coincide
      // con la resolución automática que el motor ya tomó al crear el
      // conflicto — o sea que resolver sin elegir es confirmar, y no cambia
      // ningún dato.
      const chosenType = req.entityType ?? defaultCandidateType(conflict);
      if (chosenType === undefined) {
        // Conflicto sin candidatos: no debería existir (siempre se construye
        // con al menos dos), pero un `resolvedType` inventado sería peor que
        // rechazar.
        throw new GroupingInvalidPatchError("El conflicto no tiene candidatos con tipo.", {
          documentId: req.documentId,
          conflictId: req.conflictId,
        });
      }
      // ADR-219 §3: un tipo propio desconocido se rechaza antes de mutar nada.
      this.assertKnownType(session, chosenType);
      const resolved: Conflict = { ...conflict, resolved: true, resolvedType: chosenType };
      session.conflicts.set(conflict.id, resolved);

      const group = session.groups.get(conflict.groupId);
      if (group) group.userDecided = true;
      if (group && chosenType !== group.type) {
        // ADR-083 §2: aplicar = reclasificar por la MISMA vía que
        // `updateGroup({ type })` (ADR-082 §2), no un camino paralelo.
        const beforeReplacement = {
          replacementMode: group.replacementMode,
          replacementValue: group.replacementValue,
        };
        const typeChanges = this.changeGroupType(session, group, chosenType);
        group.updatedAt = Date.now();

        const changed: (keyof EntityGroup)[] = [
          ...typeChanges,
          ...this.emitReplacementChangeIfNeeded(session, group, beforeReplacement),
          "updatedAt",
        ];
        this.emitGroupUpdated(session, group, changed);
        // ADR-251 §3: reclasificar cambia el conjunto de personas.
        this.syncInitials(session);
      }

      this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_RESOLVED, {
        documentId: req.documentId,
        conflictId: conflict.id,
        entityType: chosenType,
      });

      return Promise.resolve(resolved);
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * Caso 57 (§13, ADR-174 §3): resuelve un conflicto `heldManual`.
   * `"manual"` agrupa la ocurrencia retenida por el mismo camino que si
   * hubiera ganado (`groupOccurrence`: se une a un grupo de su valor y tipo,
   * o crea uno) sin tocar la detección existente — `resolvedType` es el tipo
   * del candidato manual. `"detected"` la descarta; su identidad se
   * re-registra con el sentinel de "suprimida sin agrupar" (mismo patrón que
   * el paso 0 de Matching, ADR-171 §3) para que una re-aplicación del
   * literal (ADR-061 §5, caso 58) no vuelva a crear el conflicto —
   * `resolvedType` es el tipo ya vigente del grupo detectado, que este
   * camino no toca. `heldManualOccurrences` se limpia en los dos casos: ya
   * no hay nada retenido una vez decidido.
   */
  private resolveHeldManualConflict(
    session: Session,
    conflict: Conflict,
    winner: "manual" | "detected",
  ): Conflict {
    const heldOccurrence = session.heldManualOccurrences.get(conflict.id);
    session.heldManualOccurrences.delete(conflict.id);

    let resolvedType: EntityTypeId | undefined;
    if (winner === "manual" && heldOccurrence) {
      const group = this.groupOccurrence(session, heldOccurrence);
      resolvedType = group.type;
    } else {
      if (heldOccurrence) this.recordOccurrence(session, heldOccurrence, SUPPRESSED_GROUP_ID);
      resolvedType = session.groups.get(conflict.groupId)?.type ?? defaultCandidateType(conflict);
    }
    if (resolvedType === undefined) {
      // No debería ocurrir: `emitHeldManualConflict` siempre construye el
      // conflicto sobre un `existing.groupId` real y con >= 2 candidates
      // (invariante de `03_Data_Model.md` §15) — un `resolvedType` inventado
      // sería peor que rechazar, mismo criterio que la rama ADR-083 de arriba.
      throw new GroupingInvalidPatchError("El conflicto heldManual no tiene un tipo resoluble.", {
        documentId: session.documentId,
        conflictId: conflict.id,
      });
    }

    // `heldManual` no viaja al conflicto resuelto: ya no queda nada retenido
    // (exactOptionalPropertyTypes exige omitir la clave, no `undefined`).
    const { heldManual: _heldManual, ...rest } = conflict;
    const resolved: Conflict = { ...rest, resolved: true, resolvedType };
    session.conflicts.set(conflict.id, resolved);

    this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_RESOLVED, {
      documentId: session.documentId,
      conflictId: conflict.id,
      entityType: resolvedType,
    });

    return resolved;
  }

  /**
   * ADR-170 §2: simulacro de una operación de edición sobre una copia
   * descartable de la sesión, con el mismo código que el pedido real
   * (`doApplyGroupUpdate`/`doApplyGroupMerge`/`doApplyGroupSplit`) — nunca
   * muta la sesión real ni emite nada. Sincrónico, como `findText`
   * (ADR-061 §8 errata). Documento sin sesión, o un pedido que el real
   * rechazaría (`GroupingGroupNotFoundError`, etc.) -> `InvalidInputError`
   * (Contracts.md §3.5): el simulacro normaliza cualquier rechazo del real a
   * ese único código, para que el caller no tenga que discriminar el motivo.
   */
  previewEdit(documentId: string, request: EditPreviewRequest): EditPreview {
    this.assertNotDisposed();
    this.assertInitialized();
    const groups = this.runInSandbox(documentId, () => {
      switch (request.kind) {
        case "type": {
          const updated = this.doApplyGroupUpdate({
            documentId,
            groupId: request.groupId,
            patch: { type: request.type },
          });
          return [toEditPreviewGroup(updated, false)];
        }
        case "merge": {
          const [survivorId, ...restIds] = request.targetGroupIds;
          if (survivorId === undefined) {
            throw new InvalidInputError("previewEdit: merge sin targetGroupIds.", { documentId });
          }
          // ADR-170 §2: mismo orden que `mergePlan` en la UI — primero
          // source -> targetGroupIds[0], después cada targetGroupIds[i] ->
          // targetGroupIds[0]. El sobreviviente conserva el id de
          // targetGroupIds[0] y el MENOR indexInType de todos, porque cada
          // fusión sucesiva toma min(sobreviviente, entrante).
          let survivor = this.doApplyGroupMerge({
            documentId,
            sourceGroupId: request.sourceGroupId,
            targetGroupId: survivorId,
          });
          for (const nextSourceId of restIds) {
            survivor = this.doApplyGroupMerge({
              documentId,
              sourceGroupId: nextSourceId,
              targetGroupId: survivorId,
            });
          }
          return [toEditPreviewGroup(survivor, false)];
        }
        case "split": {
          const { merged, created } = this.doApplyGroupSplit({
            documentId,
            groupId: request.groupId,
            occurrenceIds: request.occurrenceIds,
          });
          return [toEditPreviewGroup(merged, false), toEditPreviewGroup(created, true)];
        }
      }
    });
    return { groups };
  }

  /**
   * ADR-170 §2 / ADR-172 §1: corre `fn` con `this.sessions`/`this.ctx`
   * apuntando a una COPIA descartable de la sesión de `documentId` y a un
   * `ctx` idéntico salvo por el bus, que se reemplaza por uno mudo
   * (`NOOP_BUS`) — así `fn` puede invocar el mismo código que el pedido real
   * (que emite incondicionalmente vía `this.ctx?.bus.emit`) sin que nada
   * salga observable. Restaura los dos en un `finally`, incluso si `fn`
   * lanza. Cualquier error que `fn` lance —el que sea— se normaliza a
   * `InvalidInputError` (Contracts.md §3.5, ADR-170 §2): es un simulacro de
   * solo lectura, así que el único contrato de error que promete es "esto no
   * se puede".
   */
  private runInSandbox<T>(documentId: string, fn: () => T): T {
    const realSession = this.sessions.get(documentId);
    if (!realSession) {
      throw new InvalidInputError("previewEdit: documento sin sesión de grouping.", {
        documentId,
      });
    }
    const realCtx = this.ctx;
    if (!realCtx) {
      throw new EngineNotInitializedError(EngineId.Grouping);
    }
    this.sessions.set(documentId, cloneSession(realSession));
    this.ctx = { ...realCtx, bus: NOOP_BUS };
    try {
      return fn();
    } catch (err: unknown) {
      if (err instanceof InvalidInputError) throw err;
      throw new InvalidInputError(err instanceof Error ? err.message : String(err), {
        documentId,
      });
    } finally {
      this.sessions.set(documentId, realSession);
      this.ctx = realCtx;
    }
  }

  /**
   * ADR-172 §1: copia estructural de la sesión completa (`cloneSession`, la
   * misma función que usa `previewEdit`; por ADR-225 §6 incluye las
   * definiciones de los tipos de la sesión) bajo un id opaco. Hasta
   * `MAX_EDIT_CHECKPOINTS` por documento — al pasarse, se descarta el más
   * viejo. Sincrónico. Documento sin sesión → `InvalidInputError`: no hay
   * forma de que este método, que siempre devuelve un `string`, señalice
   * "no-op" — a diferencia de `reopenSession`/`dropOccurrences`, que
   * devuelven `void`.
   */
  createCheckpoint(documentId: string): string {
    this.assertNotDisposed();
    this.assertInitialized();
    const session = this.sessions.get(documentId);
    if (!session) {
      throw new InvalidInputError("createCheckpoint: documento sin sesión de grouping.", {
        documentId,
      });
    }
    let byDocument = this.checkpoints.get(documentId);
    if (!byDocument) {
      byDocument = new Map();
      this.checkpoints.set(documentId, byDocument);
    }
    const checkpointId = crypto.randomUUID();
    byDocument.set(checkpointId, cloneSession(session));
    if (byDocument.size > MAX_EDIT_CHECKPOINTS) {
      // `Map` preserva orden de inserción: la primera clave al iterar es la
      // más vieja.
      const oldestId = byDocument.keys().next().value;
      if (oldestId !== undefined) byDocument.delete(oldestId);
    }
    return checkpointId;
  }

  /**
   * ADR-172 §1: reemplaza el estado de la sesión por la copia del
   * checkpoint (re-clonada, para que el punto guardado siga siendo
   * restaurable más de una vez sin que las ediciones posteriores lo
   * corrompan) y emite SOLO la diferencia — grupos idénticos no emiten
   * nada; los que sobran → `ENTITY_GROUP_REMOVED`; los que faltan →
   * `ENTITY_GROUP_CREATED`; los que cambiaron → `ENTITY_GROUP_UPDATED` con
   * `changes` exacto (`diffEntityGroup`); conflictos →
   * `CONFLICT_DETECTED`/`CONFLICT_RESOLVED` (caso 52). `checkpointId`
   * desconocido, descartado o de otro documento → `InvalidInputError`
   * (caso 53) — los checkpoints se guardan por documento, así que un id de
   * otro documento ya cae en "desconocido" sin lógica extra.
   */
  restoreCheckpoint(documentId: string, checkpointId: string): Promise<void> {
    try {
      this.assertNotDisposed();
      this.assertInitialized();
      const target = this.checkpoints.get(documentId)?.get(checkpointId);
      if (!target) {
        throw new InvalidInputError("restoreCheckpoint: checkpointId desconocido.", {
          documentId,
          checkpointId,
        });
      }
      const before = this.sessions.get(documentId);
      if (!before) {
        throw new InvalidInputError("restoreCheckpoint: documento sin sesión de grouping.", {
          documentId,
        });
      }

      const beforeGroups = before.groups;
      const beforeConflicts = before.conflicts;

      const after = cloneSession(target);
      this.sessions.set(documentId, after);
      // ADR-251 §3: `restoreCheckpoint` devuelve valores guardados, que ya
      // cumplen la regla de las iniciales, así que `syncInitials` no corre. La
      // diferencia contra `before` se emite abajo con `diffEntityGroup`, que
      // ya compara `replacementPreviews.initials`; el "último valor emitido" de
      // cada persona queda en lo que el punto restaurado dice.
      const afterEnv = this.env(after);
      for (const group of after.groups.values()) {
        group.initialsPreview = initialsPreviewFor(group, afterEnv);
      }

      // Grupos que sobran (estaban antes, no en el punto restaurado).
      for (const id of beforeGroups.keys()) {
        if (after.groups.has(id)) continue;
        this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED, {
          documentId,
          groupId: id,
        });
      }
      // Grupos que faltan (están en el punto restaurado, no estaban antes).
      for (const [id, group] of after.groups) {
        if (beforeGroups.has(id)) continue;
        this.emitGroupCreated(after, group);
      }
      // Grupos en los dos: diff exacto.
      for (const [id, afterGroup] of after.groups) {
        const beforeGroup = beforeGroups.get(id);
        if (!beforeGroup) continue;
        const beforePublic = toPublicGroup(
          beforeGroup,
          this.env(before),
          this.resolveMaskFormat(before, beforeGroup),
        );
        const afterPublic = toPublicGroup(
          afterGroup,
          this.env(after),
          this.resolveMaskFormat(after, afterGroup),
        );
        const changed = diffEntityGroup(beforePublic, afterPublic);
        if (changed.length === 0) continue;
        this.emitGroupUpdated(after, afterGroup, changed);
      }

      // Conflictos: mismo criterio de tres vías. En la práctica, un
      // conflictId nunca desaparece del Map de una sesión (solo se muta
      // resolved/resolvedType) — "sobra" significa que se creó DESPUÉS del
      // checkpoint; se re-emite como CONFLICT_RESOLVED porque no existe un
      // evento "removido" (mismo criterio que dropOccurrences con un grupo
      // eliminado).
      for (const [id, conflict] of beforeConflicts) {
        if (after.conflicts.has(id)) continue;
        const entityType = conflict.resolvedType ?? conflict.candidates[0]?.entityType;
        if (entityType === undefined) continue;
        this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_RESOLVED, {
          documentId,
          conflictId: id,
          entityType,
        });
      }
      for (const [id, conflict] of after.conflicts) {
        const previous = beforeConflicts.get(id);
        if (!previous) {
          this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_DETECTED, {
            documentId,
            conflict,
          });
          continue;
        }
        if (!conflictChanged(previous, conflict)) continue;
        if (conflict.resolved && conflict.resolvedType !== undefined) {
          this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_RESOLVED, {
            documentId,
            conflictId: id,
            entityType: conflict.resolvedType,
          });
        } else {
          this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_DETECTED, {
            documentId,
            conflict,
          });
        }
      }

      return Promise.resolve();
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * ADR-172 §1: borra todos los puntos de restauración del documento.
   * También se invoca internamente desde `closeSession` (caso 53) — **no**
   * desde `reopenSession` (errata 2026-09-23: el descarte por re-análisis lo
   * hace el Orchestrator en `reanalyze`, antes de reabrir la sesión). El
   * Orchestrator también la expone directo para `closeDocument`/`dispose`.
   * No-op silencioso si no había ninguno (el caso común: la mayoría de los
   * documentos nunca llaman a `createCheckpoint`).
   */
  discardCheckpoints(documentId: string): void {
    this.assertNotDisposed();
    this.assertInitialized();
    this.checkpoints.delete(documentId);
  }

  /**
   * ADR-219 §5: registra un tipo propio del documento. Valida con
   * `validateUserEntityType` contra los tipos base del país, los guardados
   * (`ctx.config.detection.userTypes`) y los de la sesión. Inválido, repetido o
   * sin sesión -> `InvalidInputError`. No emite eventos. Viaja en los puntos de
   * restauración (ADR-225 §6), sobrevive a `reopenSession` y muere en
   * `closeSession`.
   */
  defineSessionType(documentId: string, definition: UserEntityTypeDefinition): void {
    this.assertNotDisposed();
    this.assertInitialized();
    const session = this.requireSessionForTypes("defineSessionType", documentId);
    this.assertValidSessionType(session, definition, this.allUserTypes(session));
    session.sessionTypes = [...session.sessionTypes, definition];
  }

  /** ADR-219 §5: los tipos del documento, en orden de creación. Sin sesión, `[]`. */
  getSessionTypes(documentId: string): ReadonlyArray<UserEntityTypeDefinition> {
    this.assertNotDisposed();
    this.assertInitialized();
    return [...(this.sessions.get(documentId)?.sessionTypes ?? [])];
  }

  /**
   * ADR-225 §3: reemplaza la definición del tipo de la sesión que tiene ese id.
   * Valida como `defineSessionType`, sin comparar la etiqueta contra sí misma.
   * En cada grupo del tipo recalcula `replacementPreviews` y, en `placeholder`
   * sin `replacementValueUserSet`, `replacementValue`; emite
   * `ENTITY_GROUP_UPDATED` y `GROUP_REPLACEMENT_CHANGED` por el camino de
   * siempre. No cambia `id`, `indexInType` ni modo. Definición inválida, etiqueta
   * repetida, id que no es de un tipo de la sesión (un tipo guardado tampoco),
   * o sin sesión -> `InvalidInputError`, sin mutar nada. No es `async` por la
   * misma razón que `applyGroupUpdate`.
   */
  updateSessionType(documentId: string, definition: UserEntityTypeDefinition): Promise<void> {
    try {
      this.assertNotDisposed();
      this.assertInitialized();
      const session = this.requireSessionForTypes("updateSessionType", documentId);
      this.requireSessionType(session, "updateSessionType", definition.id);
      this.assertValidSessionType(
        session,
        definition,
        this.allUserTypes(session).filter((other) => other.id !== definition.id),
      );

      const affected = [...session.groups.values()].filter((group) => group.type === definition.id);
      const previewsBefore = affected.map((group) =>
        JSON.stringify(
          computeReplacementPreviews(
            group,
            this.env(session),
            this.resolveMaskFormat(session, group),
          ),
        ),
      );
      session.sessionTypes = session.sessionTypes.map((type) =>
        type.id === definition.id ? definition : type,
      );

      affected.forEach((group, i) => {
        const beforeReplacement = {
          replacementMode: group.replacementMode,
          replacementValue: group.replacementValue,
        };
        if (
          group.replacementMode === ReplacementMode.Placeholder &&
          !group.replacementValueUserSet
        ) {
          group.replacementValue = computeReplacementValue(
            group,
            this.env(session),
            this.resolveMaskFormat(session, group),
          );
        }
        const previewsChanged =
          JSON.stringify(
            computeReplacementPreviews(
              group,
              this.env(session),
              this.resolveMaskFormat(session, group),
            ),
          ) !== previewsBefore[i];
        const replacementChanged = this.emitReplacementChangeIfNeeded(
          session,
          group,
          beforeReplacement,
        );
        if (!previewsChanged && replacementChanged.length === 0) return;
        group.updatedAt = Date.now();
        this.emitGroupUpdated(session, group, [
          "replacementPreviews",
          ...replacementChanged,
          "updatedAt",
        ]);
      });
      return Promise.resolve();
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * ADR-225 §4: borra un tipo de la sesión. Cada grupo del tipo pasa por
   * `applyGroupRemove` (`ENTITY_GROUP_REMOVED`, `CONFLICT_RESOLVED`,
   * `removedValues`). Después descarta la definición, las entradas de
   * `typeCorrections` que apuntan a ese tipo y las reglas que lo tienen de
   * objetivo. Un tipo sin grupos se borra sin emitir. Id que no es de un tipo de
   * la sesión (un tipo guardado tampoco), o sin sesión -> `InvalidInputError`,
   * sin mutar nada.
   */
  async removeSessionType(documentId: string, typeId: UserEntityTypeId): Promise<void> {
    this.assertNotDisposed();
    this.assertInitialized();
    const session = this.requireSessionForTypes("removeSessionType", documentId);
    this.requireSessionType(session, "removeSessionType", typeId);

    // Un grupo que reaparece por una ocurrencia manual contenida que
    // `applyGroupRemove` re-procesa también se elimina: sin definición, un grupo
    // de este tipo no tendría etiqueta.
    for (;;) {
      const groups = [...session.groups.values()].filter((group) => group.type === typeId);
      if (groups.length === 0) break;
      for (const group of groups) {
        await this.applyGroupRemove({ documentId, groupId: group.id });
      }
    }

    // v1.19.1: una retenida manual del tipo, en un conflicto `heldManual` sin
    // resolver, se descarta: el conflicto se resuelve como `winner: "detected"`
    // (ADR-174 §3) y el grupo detectado queda como estaba.
    for (const [conflictId, held] of [...session.heldManualOccurrences]) {
      if (held.entityType !== typeId) continue;
      const conflict = session.conflicts.get(conflictId);
      if (conflict?.heldManual !== true || conflict.resolved) continue;
      this.resolveHeldManualConflict(session, conflict, "detected");
    }

    session.sessionTypes = session.sessionTypes.filter((type) => type.id !== typeId);
    for (const [normalizedValue, correction] of session.typeCorrections) {
      if (correction.correctedType === typeId) session.typeCorrections.delete(normalizedValue);
    }
    session.rules = session.rules.filter((rule) => rule.target.entityType !== typeId);
  }

  /** ADR-219 §5: los guardados y los del documento, en ese orden. */
  private allUserTypes(session: Session): ReadonlyArray<UserEntityTypeDefinition> {
    return [...(this.ctx?.config.detection.userTypes ?? []), ...session.sessionTypes];
  }

  private requireSessionForTypes(method: string, documentId: string): Session {
    const session = this.sessions.get(documentId);
    if (!session) {
      throw new InvalidInputError(`${method}: documento sin sesión de grouping.`, { documentId });
    }
    return session;
  }

  /** ADR-225 §3/§4: solo se editan y se borran los tipos del documento, no los guardados. */
  private requireSessionType(session: Session, method: string, typeId: UserEntityTypeId): void {
    if (session.sessionTypes.some((type) => type.id === typeId)) return;
    throw new InvalidInputError(`${method}: el id no es de un tipo de la sesión.`, {
      documentId: session.documentId,
      typeId,
    });
  }

  private assertValidSessionType(
    session: Session,
    definition: UserEntityTypeDefinition,
    existing: ReadonlyArray<UserEntityTypeDefinition>,
  ): void {
    const validation = validateUserEntityType(definition, {
      country: this.ctx?.config.detection.country ?? "AR",
      existing,
    });
    if (validation.ok) return;
    throw new InvalidInputError("el tipo propio no es válido.", {
      documentId: session.documentId,
      issues: validation.issues.map((issue) => issue.code),
    });
  }

  closeSession(documentId: string): Promise<void> {
    this.assertNotDisposed();
    this.assertInitialized();
    this.sessions.delete(documentId);
    this.checkpoints.delete(documentId);
    return Promise.resolve();
  }

  dispose(): Promise<void> {
    this.teardownSubscriptions();
    this.sessions.clear();
    this.checkpoints.clear();
    this.disposed = true;
    this.initialized = false;
    this.ctx = null;
    return Promise.resolve();
  }

  // ─── Internos: suscripción al bus ───

  private wireSubscriptions(ctx: EngineContext): void {
    const bus = ctx.bus;
    this.unsubscribes.push(
      bus.on(EventChannel.Regex, EngineEvents.ENTITY_FOUND, this.handleEntityFound),
      bus.on(EventChannel.Ner, EngineEvents.ENTITY_FOUND, this.handleEntityFound),
      bus.on(EventChannel.Regex, EngineEvents.REGEX_FINISHED, this.handleRegexFinished),
      bus.on(EventChannel.Ner, EngineEvents.NER_FINISHED, this.handleNerFinished),
      bus.on(EventChannel.UI, EngineEvents.GROUP_UPDATE_REQUESTED, this.handleGroupUpdateRequested),
      bus.on(EventChannel.UI, EngineEvents.GROUP_MERGE_REQUESTED, this.handleGroupMergeRequested),
      bus.on(EventChannel.UI, EngineEvents.GROUP_SPLIT_REQUESTED, this.handleGroupSplitRequested),
      bus.on(EventChannel.UI, EngineEvents.GROUP_REMOVE_REQUESTED, this.handleGroupRemoveRequested),
      bus.on(EventChannel.UI, EngineEvents.RULE_CREATED, this.handleRuleCreated),
      bus.on(EventChannel.UI, EngineEvents.RULE_UPDATED, this.handleRuleUpdated),
      bus.on(EventChannel.UI, EngineEvents.RULE_DELETED, this.handleRuleDeleted),
      bus.on(
        EventChannel.UI,
        EngineEvents.CONFLICT_RESOLVE_REQUESTED,
        this.handleConflictResolveRequested,
      ),
      bus.on(EventChannel.UI, EngineEvents.DOCUMENT_CLOSED, this.handleDocumentClosed),
    );
  }

  private teardownSubscriptions(): void {
    for (const unsub of this.unsubscribes) unsub();
    this.unsubscribes = [];
  }

  private logUiError(event: string, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    this.ctx?.logger.warn(`Fallo al procesar ${event}: ${message}`, { event });
  }

  // ─── Internos: agrupación ───

  private maybeFinishSession(session: Session): void {
    if (session.regexFinished && session.nerFinished && !session.finished) {
      this.finishSession(session.documentId).catch((err: unknown) => {
        this.logUiError("GROUPING_FINISHED (auto)", err);
      });
    }
  }

  /**
   * La puerta de entrada de las ocurrencias que llegan por el bus (ADR-245 §4):
   * una con `fromHiddenLayer` no se procesa al llegar, queda guardada hasta
   * `finishSession`, salvo que ya esté registrada o guardada (dedup por
   * identidad, ADR-038 §3). Todo lo demás sigue de largo.
   */
  private processOccurrence(session: Session, occurrence: Occurrence): void {
    if (!this.ctx) return;
    if (occurrence.fromHiddenLayer !== true) {
      this.processOccurrenceNow(session, occurrence);
      return;
    }
    if (!this.isKnownType(session, occurrence.entityType)) {
      // Mismo descarte que processOccurrenceNow (caso 88, ADR-219).
      this.processOccurrenceNow(session, occurrence);
      return;
    }
    const duplicateAnnotation = this.findDuplicateAnnotation(session, occurrence);
    if (duplicateAnnotation) {
      this.recordManualOutcome(session, occurrence, duplicateAnnotation);
      this.ctx.logger.debug(
        "ENTITY_FOUND de la capa con identidad duplicada; se descarta en silencio (ADR-038 §3).",
        {
          documentId: session.documentId,
          occurrenceId: occurrence.id,
          entityType: occurrence.entityType,
          pageIndex: occurrence.pageIndex,
        },
      );
      return;
    }
    const alreadyPending = session.pendingHiddenLayer.some(
      (held) =>
        held.entityType === occurrence.entityType &&
        held.pageIndex === occurrence.pageIndex &&
        held.normalizedValue === occurrence.normalizedValue &&
        bboxEquals(held.bbox, occurrence.bbox),
    );
    if (alreadyPending) return;
    session.pendingHiddenLayer.push(occurrence);
  }

  /**
   * ADR-245 §4, en `finishSession` y antes de renumerar. Una ocurrencia de la
   * capa y una del OCR, de la misma página y del mismo tipo, que se pisan en al
   * menos `HIDDEN_LAYER_FUSION_MIN_OVERLAP` del área de la caja más chica, son
   * el mismo dato: queda la del OCR, con su valor.
   *
   *  1. Las ocurrencias de la capa ya registradas por una pasada anterior que
   *     ahora pisa una del OCR salen de su grupo como en `dropOccurrences`, así
   *     no importa en qué orden llegaron las dos fuentes.
   *  2. Las guardadas que pisa una del OCR se descartan en silencio (una manual
   *     cuenta como absorbida por la que la pisó, ADR-176 §3). Las demás siguen
   *     el camino de siempre, en orden de llegada: una que está solo en la capa
   *     se queda, con el valor de la capa.
   *
   * ADR-274 §2: las dudas del OCR guardadas también cuentan, con la misma regla.
   * Entre dos dudas queda la del OCR; una segura de la capa se registra, y
   * reemplaza a la duda del OCR solo si cubre casi toda su área. Una duda del
   * OCR ya registrada tampoco le gana a una segura de la capa.
   */
  private fuseHiddenLayerOccurrences(session: Session): void {
    const ocrDoubtsByPage = new Map<number, Array<readonly [string, Occurrence]>>();
    for (const entry of session.pendingDoubts) {
      if (entry[1].fromHiddenLayer === true) continue;
      const page = ocrDoubtsByPage.get(entry[1].pageIndex);
      if (page) page.push(entry);
      else ocrDoubtsByPage.set(entry[1].pageIndex, [entry]);
    }
    const overlappingOcrDoubts = (
      layer: LayerFusionCandidate,
    ): ReadonlyArray<readonly [string, Occurrence]> =>
      (ocrDoubtsByPage.get(layer.pageIndex) ?? []).filter(([, doubt]) => overlapsOcr(layer, doubt));
    // Se sacan al final: así una duda de la capa encuentra a su gemela aunque
    // antes haya llegado una segura sobre el mismo dato. Clave de la duda → la
    // de la capa que la reemplaza.
    const replacedDoubts = new Map<string, string>();
    const replaceDoubts = (layer: LayerFusionCandidate, layerId: string): void => {
      for (const [key, doubt] of overlappingOcrDoubts(layer)) {
        if (replacesDoubt(layer, doubt)) replacedDoubts.set(key, layerId);
      }
    };
    // Lo que se descarta queda junto a lo que lo pisa (ADR-274 §2), salvo que
    // eso ya no esté porque el usuario lo eliminó: ahí decidió él.
    const keepBeside = (keeper: SessionOccurrenceRecord, discarded: Occurrence): void => {
      if (session.groups.has(keeper.groupId)) {
        holdUnder(session.released, keeper.occurrenceId, [discarded]);
      }
    };

    const staleLayerRecordIds = new Set<string>();
    for (const rec of session.recordedOccurrences) {
      if (rec.fromHiddenLayer !== true) continue;
      const live = session.groups.has(rec.groupId);
      const twin = this.findOcrTwinRecord(session, rec);
      const doubtTwin = overlappingOcrDoubts(rec)[0]?.[1];
      if (twin !== undefined) {
        staleLayerRecordIds.add(rec.occurrenceId);
        if (live) keepBeside(twin, rec.occurrence);
      } else if (doubtTwin !== undefined) {
        // Una duda de la capa que sigue siendo solo una sugerencia sin decidir
        // le deja el lugar a la del OCR; si ya está segura, tapada o decidida
        // por el usuario, se queda.
        if (this.isDoubt(rec) && session.groups.get(rec.groupId)?.needsReview === true) {
          staleLayerRecordIds.add(rec.occurrenceId);
          holdUnder(session.released, doubtTwin.id, [rec.occurrence]);
        } else {
          replaceDoubts(rec, rec.occurrenceId);
        }
      }
    }
    if (staleLayerRecordIds.size > 0) {
      this.doDropOccurrences(session, NO_STORED_OCCURRENCE_FILTER, staleLayerRecordIds);
    }

    const pending = session.pendingHiddenLayer;
    session.pendingHiddenLayer = [];
    for (const occurrence of pending) {
      const twin = this.findOcrTwinRecord(session, occurrence);
      if (twin !== undefined) {
        keepBeside(twin, occurrence);
        this.recordManualOutcome(session, occurrence, {
          kind: "record",
          occurrenceId: twin.occurrenceId,
        });
        this.logDiscardedLayerOccurrence(session, occurrence);
        continue;
      }
      const doubtTwin = overlappingOcrDoubts(occurrence)[0]?.[1];
      if (doubtTwin !== undefined && this.isDoubt(occurrence)) {
        holdUnder(session.released, doubtTwin.id, [occurrence]);
        this.logDiscardedLayerOccurrence(session, occurrence);
        continue;
      }
      this.processOccurrenceNow(session, occurrence);
      // La duda del OCR solo se va si la segura quedó registrada.
      if (
        doubtTwin !== undefined &&
        session.recordedOccurrences.some((rec) => rec.occurrenceId === occurrence.id)
      ) {
        replaceDoubts(occurrence, occurrence.id);
      }
    }
    for (const [key, layerId] of replacedDoubts) {
      const doubt = session.pendingDoubts.get(key);
      if (!doubt) continue;
      session.pendingDoubts.delete(key);
      // Con lo que la duda tenía guardado.
      holdUnder(session.released, layerId, [doubt, ...(session.released.get(doubt.id) ?? [])]);
      session.released.delete(doubt.id);
    }
  }

  /**
   * La detección del OCR ya registrada que es el mismo dato que una de la capa
   * (ADR-245 §4). Una duda del OCR no le gana a una segura de la capa.
   */
  private findOcrTwinRecord(
    session: Session,
    layer: LayerFusionCandidate,
  ): SessionOccurrenceRecord | undefined {
    return recordsOnPage(session, layer.pageIndex).find(
      (rec) => overlapsOcr(layer, rec) && (this.isDoubt(layer) || !this.isDoubt(rec)),
    );
  }

  /**
   * Para una que vuelve: el `occurrenceId` de la detección que sigue y es el
   * mismo dato, por contención (ADR-117) o por la fusión de la capa.
   */
  private findKeeperId(session: Session, occurrence: Occurrence): string | undefined {
    const container = this.findContainingRecord(session, occurrence);
    if (container) return container.occurrenceId;
    const live = (rec: SessionOccurrenceRecord | undefined): string | undefined =>
      rec && session.groups.has(rec.groupId) ? rec.occurrenceId : undefined;
    if (occurrence.fromHiddenLayer === true) {
      const twinId = live(this.findOcrTwinRecord(session, occurrence));
      // Una segura no se guarda detrás de una duda: quedaría a la vista.
      if (twinId !== undefined || !this.isDoubt(occurrence)) return twinId;
      return [...session.pendingDoubts.values()].find((doubt) => overlapsOcr(occurrence, doubt))
        ?.id;
    }
    if (!this.isDoubt(occurrence)) return undefined;
    return live(
      recordsOnPage(session, occurrence.pageIndex).find(
        (rec) =>
          rec.fromHiddenLayer === true &&
          !this.isDoubt(rec) &&
          overlapsOcr(rec, occurrence) &&
          replacesDoubt(rec.occurrence, occurrence),
      ),
    );
  }

  private logDiscardedLayerOccurrence(session: Session, occurrence: Occurrence): void {
    this.ctx?.logger.debug(
      "ENTITY_FOUND de la capa pisada por una del OCR; se descarta (ADR-245 §4).",
      {
        documentId: session.documentId,
        occurrenceId: occurrence.id,
        entityType: occurrence.entityType,
        pageIndex: occurrence.pageIndex,
      },
    );
  }

  /** Caso 9 (§13): la baja confianza solo aplica a ocurrencias NER. */
  private isDoubt(occurrence: {
    readonly source: DetectionSource;
    readonly confidence: number;
  }): boolean {
    const threshold = this.ctx?.config.ner.confidenceThreshold;
    return (
      threshold !== undefined &&
      occurrence.source === DetectionSource.NER &&
      occurrence.confidence < threshold
    );
  }

  /**
   * Los tres descartes que van antes de todo lo demás: dedup por identidad
   * (ADR-038 §3), supresión (ADR-171) y contención (ADR-117). Corren al llegar
   * la ocurrencia y otra vez al decidir una duda (ADR-274 §2.1), porque pudo
   * entrar algo en el medio. `true` = la ocurrencia ya quedó resuelta.
   */
  private discardBeforeGrouping(session: Session, occurrence: Occurrence): boolean {
    // Caso 23 (§13, ADR-038 §3): invariante permanente de dedup por
    // identidad — no exclusivo de sesiones reabiertas. Se descarta en
    // silencio (sin eventos, sin tocar frecuencias/aliases) toda ocurrencia
    // cuya (entityType, pageIndex, bbox, normalizedValue) ya está registrada.
    const duplicateAnnotation = this.findDuplicateAnnotation(session, occurrence);
    if (duplicateAnnotation) {
      this.recordManualOutcome(session, occurrence, duplicateAnnotation);
      this.ctx?.logger.debug(
        "ENTITY_FOUND con identidad duplicada; se descarta en silencio (ADR-038 §3).",
        {
          documentId: session.documentId,
          occurrenceId: occurrence.id,
          entityType: occurrence.entityType,
          pageIndex: occurrence.pageIndex,
        },
      );
      return true;
    }

    /*
     * Paso 0 de Matching (ADR-171 §3): un valor que el usuario eliminó
     * (`Session.removedValues`, poblado por `applyGroupRemove`) se descarta
     * SIN agrupar — de CUALQUIER fuente, incluida `Manual` (el propio
     * `addManualEntity` es quien decide levantar la supresión ANTES de
     * re-detectar, vía `liftRemoval`; la re-aplicación automática de
     * literales retenidos tras un `reanalyze`, ADR-061 §5, no la llama, así
     * que sus ocurrencias de un valor eliminado caen acá). Va después del
     * dedup por identidad y antes de TODO lo demás (contención ADR-117, baja
     * confianza, conflictos de solapamiento, matching real): ninguno de esos
     * caminos tiene sentido sobre un valor que el usuario ya dijo que no
     * quiere ver. Se registra igual en `recordedOccurrences` (sin grupo real,
     * `SUPPRESSED_GROUP_ID`) para que una repetición exacta de esta misma
     * ocurrencia la atrape el dedup por identidad de arriba, no este paso de
     * nuevo.
     */
    if (session.removedValues.has(occurrence.normalizedValue)) {
      this.recordOccurrence(session, occurrence, SUPPRESSED_GROUP_ID);
      this.ctx?.logger.debug(
        "ENTITY_FOUND con valor eliminado por el usuario; se descarta sin agrupar (ADR-171 §3).",
        {
          documentId: session.documentId,
          occurrenceId: occurrence.id,
          entityType: occurrence.entityType,
        },
      );
      return true;
    }

    /*
     * ADR-117: una ocurrencia contenida ENTERA dentro de otra del mismo tipo
     * ya registrada y VIVA (ADR-177 §1: `session.groups.has(rec.groupId)`)
     * no aporta tinta nueva. Va antes que todo lo demás — incluida la rama
     * de baja confianza— porque no es una decisión sobre cuál entidad es la
     * buena: es que no hay entidad nueva que decidir. Un contenedor
     * eliminado o suprimido no tapa nada (caso 65): esa tinta ya no está
     * oculta, así que la ocurrencia nueva tiene que agruparse.
     *
     * El caso que lo motiva: "Agregar como…" tokeniza la consulta en
     * sub-tokens y barre el documento entero, así que agregar un apellido
     * suelto lo arranca de adentro de cada nombre completo que el detector ya
     * había separado bien. Medido sobre un expediente escaneado: 10
     * ocurrencias nuevas, las 10 dentro de `Bartolomé Arturo Suarez`,
     * `Mariela Suarez` o `Leonardo Suarez` — o sea, el apellido de tres
     * personas distintas cayendo en un mismo grupo, que en el PDF exportado
     * las tapa a las tres con el mismo token.
     *
     * Por qué el descarte es seguro: el pipeline automático casi no produce
     * contenciones (medido, 8 documentos / 763 ocurrencias: **1**, y era
     * `Person "I"` dentro de `Person "Juez X.Y"`). `aggregateTokensToSpans`
     * emite spans disjuntos por página y `resolveOverlaps` ya se queda con el
     * más largo en regex: la contención es un artefacto del barrido literal,
     * no del detector.
     *
     * Y el orden está garantizado, no es suerte: el Orchestrator corre regex
     * completo, después NER completo, y `addManualEntity` exige `stage: Ready`
     * —no puede correr mientras el documento se analiza—. Medido: en 11 de 11
     * contenciones el contenedor llegó primero.
     *
     * Límite conocido, deliberado: esto protege cuando el contenedor ya está
     * registrado. Agregar a mano un valor LARGO sobre una detección corta ya
     * registrada deja el duplicado, igual que antes de este ADR — no empeora,
     * pero tampoco lo cierra.
     *
     * ADR-178 §1: una ocurrencia `source: Manual` contenida NO se descarta
     * sin dejar rastro — queda GUARDADA a nombre del contenedor
     * (`Session.containedManualOccurrences`), porque B5-1 (revisión 5) mostró
     * que "descartar en silencio" es correcto solo MIENTRAS el contenedor
     * sigue vivo: si después se elimina, lo contenido tiene que aparecer, y
     * `applyGroupRemove`/`dropOccurrences` son quienes la sacan del Map y la
     * re-procesan. Una detección contenida sigue descartándose sin guardar
     * (es artefacto del barrido literal, no algo que el usuario pidió).
     */
    const container = this.findContainingRecord(session, occurrence);
    if (container) {
      if (occurrence.source === DetectionSource.Manual) {
        this.saveContainedManualOccurrence(session, container.occurrenceId, occurrence);
      }
      this.recordManualOutcome(session, occurrence, {
        kind: "record",
        occurrenceId: container.occurrenceId,
      });
      this.ctx?.logger.debug(
        "ENTITY_FOUND contenida entera en otra ocurrencia del mismo tipo; se descarta (ADR-117).",
        {
          documentId: session.documentId,
          occurrenceId: occurrence.id,
          entityType: occurrence.entityType,
          pageIndex: occurrence.pageIndex,
        },
      );
      return true;
    }
    return false;
  }

  private processOccurrenceNow(session: Session, occurrence: Occurrence): void {
    if (!this.ctx) return;

    // Caso 88 (§9, ADR-219): una ocurrencia de un tipo propio desconocido se
    // descarta con `warn` y no crea grupo. No debería pasar: Regex solo emite
    // tipos de `detection.userTypes` y el Orchestrator valida el agregado manual.
    if (!this.isKnownType(session, occurrence.entityType)) {
      this.ctx.logger.warn(
        "ENTITY_FOUND con un tipo propio desconocido; se descarta sin agrupar (ADR-219).",
        {
          documentId: session.documentId,
          occurrenceId: occurrence.id,
          entityType: occurrence.entityType,
        },
      );
      return;
    }

    if (this.discardBeforeGrouping(session, occurrence)) return;

    // Caso 9 (§13): low_confidence.
    if (this.isDoubt(occurrence)) {
      // ADR-274 §1: la duda espera a `finishSession`, sin evento.
      const key = identityKey(occurrence);
      if (!session.pendingDoubts.has(key)) session.pendingDoubts.set(key, occurrence);
      return;
    }

    // Casos 7-8 (§13): overlap / disagree contra ocurrencias ya agrupadas.
    const conflictMatch = this.findOverlapConflict(session, occurrence);
    if (conflictMatch) {
      const { existing, reason } = conflictMatch;
      const newWins = this.conflictWinnerIsNew(existing, occurrence, reason);
      /*
       * Caso 56 (§13, ADR-174 §1): una ocurrencia MANUAL que pierde no sigue
       * el camino de las automáticas (caso 77) — queda retenida, adjunta al
       * conflicto, esperando que el usuario decida (`winner`,
       * `applyConflictResolve`). Una ocurrencia manual que gana sigue el
       * camino de siempre (agruparse, sin retención) — no entra acá.
       */
      if (!newWins && occurrence.source === DetectionSource.Manual) {
        this.emitHeldManualConflict(session, existing, occurrence, reason);
        return;
      }
      this.emitOverlapOrDisagreeConflict(session, existing, occurrence, reason);
      /*
       * Caso 77 (§13, ADR-214): la que llega y pierde ya no se descarta
       * siempre. Descartar solo es inocuo cuando la ganadora ya tapa TODO su
       * texto: contenida entera, con el criterio geométrico de ADR-117
       * (`fragmentsContain`, que cuenta como contenidas a dos cajas
       * idénticas). Si cubre texto que la ganadora no cubre, ese texto
       * quedaría a la vista, así que se agrupa por el camino de siempre y
       * quedan las dos, igual que cuando la que llega gana. La ganadora no se
       * toca y el conflicto ya salió con el mismo payload de siempre.
       */
      if (
        !newWins &&
        fragmentsContain(existing.bbox, existing.fragments, occurrence.bbox, occurrence.fragments)
      ) {
        return;
      }
    }

    this.groupOccurrence(session, occurrence);
    // ADR-176 §3: se agrupó -- su propio registro (recordOccurrence, adentro
    // de groupOccurrence, ya lo dejó en recordedOccurrences bajo occurrence.id
    // en los dos casos: match existente o grupo nuevo).
    this.recordManualOutcome(session, occurrence, { kind: "record", occurrenceId: occurrence.id });
  }

  /**
   * ADR-176 §3: anota en `Session.manualOutcomes` qué absorbió una
   * ocurrencia `source: Manual` (no-op para cualquier otra fuente). Se
   * consulta desde `manualOutcome`, nunca desde acá — este método solo
   * escribe.
   */
  private recordManualOutcome(
    session: Session,
    occurrence: Occurrence,
    annotation: ManualOutcomeAnnotation,
  ): void {
    if (occurrence.source !== DetectionSource.Manual) return;
    session.manualOutcomes.set(occurrence.id, annotation);
  }

  /**
   * ADR-274 §1: decide las dudas guardadas, en orden documental y no de llegada
   * (empates por tipo y después por valor).
   */
  private resolvePendingDoubts(session: Session): void {
    if (session.pendingDoubts.size === 0) return;
    const doubts = [...session.pendingDoubts.values()].sort(compareDoubts);
    session.pendingDoubts = new Map();

    // Índice por página de lo registrado, para §2.2. Durante esta pasada los
    // registros solo se agregan al final, así que se completa de a tramos.
    const recordsByPage = new Map<number, SessionOccurrenceRecord[]>();
    let indexed = 0;
    const findCoverer = (occurrence: Occurrence): SessionOccurrenceRecord | undefined => {
      for (; indexed < session.recordedOccurrences.length; indexed++) {
        const rec = session.recordedOccurrences[indexed];
        if (!rec) continue;
        const page = recordsByPage.get(rec.pageIndex);
        if (page) page.push(rec);
        else recordsByPage.set(rec.pageIndex, [rec]);
      }
      return (recordsByPage.get(occurrence.pageIndex) ?? []).find(
        (rec) =>
          session.groups.get(rec.groupId)?.enabled === true &&
          fragmentsContain(rec.bbox, rec.fragments, occurrence.bbox, occurrence.fragments),
      );
    };

    // Las personas confirmadas no cambian en esta pasada: una duda nunca
    // confirma un grupo y solo entra con un valor que el grupo ya tiene.
    const confirmedPersons = confirmedPersonWords(session);
    const confirmedPersonCarries = (words: ReadonlyArray<string>): boolean => {
      const [first, ...rest] = words;
      if (first === undefined) return false;
      return [...(confirmedPersons.get(first) ?? [])].some((groupId) =>
        rest.every((word) => confirmedPersons.get(word)?.has(groupId) === true),
      );
    };

    for (const occurrence of doubts) {
      if (this.discardBeforeGrouping(session, occurrence)) continue;
      const coverer = findCoverer(occurrence);
      if (coverer) {
        holdUnder(session.coveredDoubts, coverer.occurrenceId, [occurrence]);
        this.ctx?.logger.debug(
          "Ocurrencia NER de baja confianza ya tapada por un grupo activo; se descarta (ADR-274).",
          {
            documentId: session.documentId,
            occurrenceId: occurrence.id,
            entityType: occurrence.entityType,
            pageIndex: occurrence.pageIndex,
          },
        );
        continue;
      }
      this.resolveDoubt(session, occurrence, confirmedPersonCarries);
    }
  }

  /** ADR-274 §2.3 a §2.6: el primero que se cumple. */
  private resolveDoubt(
    session: Session,
    occurrence: Occurrence,
    confirmedPersonCarries: (words: ReadonlyArray<string>) => boolean,
  ): void {
    // Exacto de su tipo, después exacto de otro tipo, y recién después el
    // parecido de su tipo (§2.3 a §2.5).
    const sameType = this.findMatchingGroup(session, occurrence);
    const candidateGroup =
      sameType?.normalizedValues.has(occurrence.normalizedValue) === true
        ? sameType
        : (this.findExactGroupOfAnotherType(session, occurrence) ?? sameType);
    if (candidateGroup) {
      this.joinDoubtToGroup(session, candidateGroup, occurrence);
      return;
    }
    /*
     * ADR-094 §1: sin grupo al que parecerse, la duda no se tira en silencio:
     * crea el grupo APAGADO y marcado, que no tapa nada hasta que el usuario
     * decida.
     */
    if (this.isSuggestable(occurrence, confirmedPersonCarries)) {
      const suggested = this.createGroup(session, occurrence);
      suggested.enabled = false;
      suggested.needsReview = true;
      this.recordOccurrence(session, occurrence, suggested.id);
      if (occurrence.formatId !== undefined) this.refreshFormatId(session, suggested);
      this.emitGroupCreated(session, suggested);
      this.syncInitials(session);
      return;
    }
    this.ctx?.logger.warn(
      "Ocurrencia NER de baja confianza descartada sin grupo candidato; no se emite CONFLICT_DETECTED.",
      {
        documentId: session.documentId,
        occurrenceId: occurrence.id,
        confidence: occurrence.confidence,
      },
    );
  }

  /*
   * ADR-094 §2 y ADR-274 §3: solo tipos de texto libre (ADR-073 §1), por
   * encima del piso —debajo el modelo adivina— y con la forma de su tipo.
   */
  private isSuggestable(
    occurrence: Occurrence,
    confirmedPersonCarries: (words: ReadonlyArray<string>) => boolean,
  ): boolean {
    if (!FUZZY_MATCHING_TYPES.has(occurrence.entityType)) return false;
    if (occurrence.confidence < MIN_SUGGESTION_CONFIDENCE) return false;
    return hasSuggestionShape(occurrence, confirmedPersonCarries);
  }

  /**
   * ADR-274 §2.4: la duda cuyo valor es EXACTAMENTE el de un grupo de otro tipo
   * de texto libre. Primero los confirmados y después los sugeridos; en cada
   * caso, el primero en orden de creación. Un grupo que el usuario apagó no es
   * ninguna de las dos cosas.
   */
  private findExactGroupOfAnotherType(
    session: Session,
    occurrence: Occurrence,
  ): InternalGroup | null {
    if (!FUZZY_MATCHING_TYPES.has(occurrence.entityType)) return null;
    const entries = this.getCandidateIndex(session).exact.get(occurrence.normalizedValue) ?? [];
    const groups = [...entries]
      .sort((left, right) => left.groupOrder - right.groupOrder)
      .map((entry) => session.groups.get(entry.groupId))
      .filter(
        (group): group is InternalGroup =>
          group !== undefined &&
          group.type !== occurrence.entityType &&
          FUZZY_MATCHING_TYPES.has(group.type) &&
          group.normalizedValues.has(occurrence.normalizedValue),
      );
    return (
      groups.find((group) => group.enabled && !group.needsReview) ??
      groups.find((group) => group.needsReview) ??
      null
    );
  }

  private joinDoubtToGroup(
    session: Session,
    candidateGroup: InternalGroup,
    occurrence: Occurrence,
  ): void {
    const conflict = this.buildConflict(
      session,
      candidateGroup.id,
      ConflictReason.LowConfidence,
      [groupPrimaryCandidate(candidateGroup), occurrenceAsCandidate(occurrence)],
      true,
      candidateGroup.type,
    );
    this.emitConflictDetected(session, conflict);

    /*
     * ADR-116: si la clave coincide EXACTO con la del grupo, la ocurrencia
     * entra igual. `findMatchingGroup` devuelve un grupo por dos vías de
     * fuerza muy distinta —`normalizedValue` idéntico, o Levenshtein sobre
     * `similarityThreshold`— y tratarlas igual es lo que hacía que un valor
     * que el documento YA confirmó se llamara "conflicto" y se tirara.
     *
     * Medido sobre 8 documentos: de 54 ocurrencias bajo el umbral, 9 tienen
     * clave exacta contra un grupo ya abierto y **ninguna** coincide solo por
     * el pase difuso. Una de esas 9 era el apellido del imputado en la única
     * página de veinte donde quedaba a la vista, con el sello leído al 96 %:
     * el modelo le dio 0,612 contra un umbral de 0,7.
     *
     * Esta rama NUNCA crea un grupo — para eso hace falta una detección por
     * encima del umbral (la rama de arriba, ADR-094 §1). Solo agrega
     * apariciones a un grupo que el documento ya abrió, así que la superficie
     * de falsos positivos no crece: el grupo equivocado, si lo hubiera, ya
     * existe y ya tapa en otro lado.
     *
     * El conflicto se emite igual y ANTES: el rastro de que el detector dudó
     * no se pierde por taparlo (ADR-094).
     *
     * Deliberadamente **no** se hereda la promoción de ADR-094 §3: si el
     * grupo estaba apagado por ser una sugerencia, una ocurrencia dudosa más
     * no alcanza para encenderlo — eso lo decide el usuario o una detección
     * por encima del umbral.
     */
    if (!candidateGroup.normalizedValues.has(occurrence.normalizedValue)) return;

    const changed = [...this.addOccurrenceToGroup(session, candidateGroup, occurrence)];
    this.recordOccurrence(session, occurrence, candidateGroup.id);
    this.emitGroupUpdated(session, candidateGroup, changed);
    this.syncInitials(session);
  }

  /**
   * Identidad (entityType, pageIndex, bbox, normalizedValue) ya registrada en
   * la sesión (ADR-038 §3). Solo compara contra ocurrencias YA agrupadas
   * (`recordedOccurrences`); las descartadas por low_confidence o por perder
   * un conflicto overlap/disagree quedando contenidas enteras en la ganadora
   * no se registran (nota 6/7 del header; caso 77, ADR-214), así que un
   * duplicado de esas vuelve a pasar por ese mismo camino. La perdedora que
   * cubre más texto se agrupa y sí queda registrada.
   *
   * ADR-176 §3: devuelve la anotación de `manualOutcome` en vez de un
   * booleano — el registro que ya estaba (dedup contra `recordedOccurrences`)
   * o el conflicto de la retenida pendiente (dedup contra
   * `heldManualOccurrences`, ADR-174 §1) — para que `processOccurrence` la
   * escriba sin repetir la búsqueda. `null` = no hay duplicado.
   */
  private findDuplicateAnnotation(
    session: Session,
    occurrence: Occurrence,
  ): ManualOutcomeAnnotation | null {
    const sameIdentity = (rec: {
      readonly entityType: EntityTypeId;
      readonly pageIndex: number;
      readonly normalizedValue: string;
      readonly bbox: BoundingBox;
    }): boolean =>
      rec.entityType === occurrence.entityType &&
      rec.pageIndex === occurrence.pageIndex &&
      rec.normalizedValue === occurrence.normalizedValue &&
      bboxEquals(rec.bbox, occurrence.bbox);
    const existingRecord = recordsOnPage(session, occurrence.pageIndex).find(sameIdentity);
    if (existingRecord) return { kind: "record", occurrenceId: existingRecord.occurrenceId };
    // ADR-174 §1: una ocurrencia manual retenida (sin resolver todavía) no
    // vive en `recordedOccurrences` — se consulta acá para que re-emitirla
    // mientras el conflicto sigue abierto no cree un segundo conflicto.
    for (const [conflictId, held] of session.heldManualOccurrences) {
      if (sameIdentity(held)) return { kind: "conflict", conflictId };
    }
    return null;
  }

  /**
   * ADR-117: ¿esta ocurrencia cae entera adentro de otra del **mismo tipo** ya
   * registrada?
   *
   * Contención **estricta**: se exige que todos sus pedazos entren en los de
   * la otra y que las dos no sean el mismo rectángulo. Un solapamiento
   * PARCIAL no cuenta — ahí sí hay tinta que la otra no cubre, y además no
   * existe hoy: medido sobre 8 documentos, 0 solapamientos parciales del
   * mismo tipo.
   *
   * El tipo tiene que coincidir. Dos entidades de tipos distintos sobre la
   * misma tinta son un desacuerdo entre detectores, y eso ya lo resuelve
   * `findOverlapConflict` con su propia regla (casos 7-8 de §13).
   *
   * ADR-176 §3: devuelve el registro contenedor (no un booleano) — es lo que
   * `manualOutcome` anota para una ocurrencia Manual contenida.
   */
  private findContainingRecord(
    session: Session,
    occurrence: Occurrence,
  ): SessionOccurrenceRecord | undefined {
    return recordsOnPage(session, occurrence.pageIndex).find((rec) => {
      // ADR-177 §1: un contenedor no vivo (grupo eliminado o SUPPRESSED_GROUP_ID)
      // no tapa nada -- caso 65.
      if (!session.groups.has(rec.groupId)) return false;
      if (rec.entityType !== occurrence.entityType) return false;
      if (bboxEquals(rec.bbox, occurrence.bbox)) return false;
      return fragmentsContain(rec.bbox, rec.fragments, occurrence.bbox, occurrence.fragments);
    });
  }

  private findOverlapConflict(
    session: Session,
    occurrence: Occurrence,
  ): { existing: SessionOccurrenceRecord; reason: ConflictReason } | null {
    for (const rec of recordsOnPage(session, occurrence.pageIndex)) {
      // ADR-177 §1: un registro no vivo no puede chocar -- caso 66.
      if (!session.groups.has(rec.groupId)) continue;
      if (rec.entityType === occurrence.entityType) continue;
      const ratio = maxFragmentIntersectionRatio(
        rec.bbox,
        rec.fragments,
        occurrence.bbox,
        occurrence.fragments,
      );
      if (ratio > 0.5) {
        const reason =
          rec.source !== occurrence.source ? ConflictReason.Disagree : ConflictReason.Overlap;
        return { existing: rec, reason };
      }
    }
    return null;
  }

  private conflictWinnerIsNew(
    existing: SessionOccurrenceRecord,
    occurrence: Occurrence,
    reason: ConflictReason,
  ): boolean {
    if (reason === ConflictReason.Disagree) {
      // Caso 8 (§13): "gana Regex" siempre, sin importar confidence.
      return occurrence.source === DetectionSource.Regex;
    }
    // Caso 7 (§13): gana mayor confidence; en empate, source: "regex".
    if (occurrence.confidence !== existing.confidence) {
      return occurrence.confidence > existing.confidence;
    }
    if (occurrence.source === DetectionSource.Regex && existing.source === DetectionSource.Regex) {
      // Caso 85 (ADR-222 §3): dos ocurrencias de Regex con la misma confidence.
      // Gana la de formato propio; con el mismo origen, la de valor más largo;
      // con el mismo largo, la que ya estaba registrada.
      if (occurrence.formatOrigin !== existing.formatOrigin) {
        return occurrence.formatOrigin === "user";
      }
      if (occurrence.value.length !== existing.value.length) {
        return occurrence.value.length > existing.value.length;
      }
      return false;
    }
    if (occurrence.source === existing.source) return false;
    return occurrence.source === DetectionSource.Regex;
  }

  private emitOverlapOrDisagreeConflict(
    session: Session,
    existing: SessionOccurrenceRecord,
    occurrence: Occurrence,
    reason: ConflictReason,
  ): void {
    const group = session.groups.get(existing.groupId);
    // ADR-222 §3: entre dos ocurrencias de Regex el conflicto nace resuelto con
    // el tipo de la ganadora; en los demás casos, el del grupo existente.
    const bothRegex =
      existing.source === DetectionSource.Regex && occurrence.source === DetectionSource.Regex;
    const resolvedType =
      bothRegex && this.conflictWinnerIsNew(existing, occurrence, reason)
        ? occurrence.entityType
        : group?.type;
    const conflict = this.buildConflict(
      session,
      existing.groupId,
      reason,
      [recordAsCandidate(existing), occurrenceAsCandidate(occurrence)],
      true,
      resolvedType,
    );
    this.emitConflictDetected(session, conflict);
  }

  /**
   * Caso 56 (§13, ADR-174 §1): una ocurrencia `source: Manual` que pierde
   * queda retenida en vez de descartada — se registra en
   * `Session.heldManualOccurrences` bajo el id del conflicto nuevo, que sale
   * `resolved: false` (sin `resolvedType`: nadie decidió todavía) y
   * `heldManual: true`. La detección que ya estaba (`existing`) no se toca.
   * `applyConflictResolve` con `winner` es quien la agrupa o la descarta
   * (ADR-174 §3).
   */
  private emitHeldManualConflict(
    session: Session,
    existing: SessionOccurrenceRecord,
    occurrence: Occurrence,
    reason: ConflictReason,
  ): void {
    const conflict: Conflict = {
      id: crypto.randomUUID(),
      groupId: existing.groupId,
      reason,
      candidates: [recordAsCandidate(existing), occurrenceAsCandidate(occurrence)],
      resolved: false,
      heldManual: true,
    };
    session.conflicts.set(conflict.id, conflict);
    session.heldManualOccurrences.set(conflict.id, occurrence);
    this.emitConflictDetected(session, conflict);
    // ADR-176 §3: quedó retenida -- se anota el id del conflicto.
    this.recordManualOutcome(session, occurrence, { kind: "conflict", conflictId: conflict.id });
  }

  private groupOccurrence(session: Session, occurrence: Occurrence): InternalGroup {
    const match = this.findMatchingGroup(session, occurrence);
    if (match) {
      const changed = [...this.addOccurrenceToGroup(session, match, occurrence)];
      /*
       * ADR-094 §3 — la promoción, y no es un detalle. `findMatchingGroup` no
       * filtra por `enabled`, así que un grupo sugerido absorbe igual una
       * ocurrencia posterior del mismo valor. Sin esto se quedaría apagado y
       * una detección que hoy funciona pasaría a no taparse: el arreglo
       * introduciría la clase de defecto que viene a cerrar.
       *
       * Se llega acá solo con ocurrencias que NO son de baja confianza — el
       * guard de `low_confidence` corre antes y guarda la duda, que no pasa por acá.
       */
      if (match.needsReview) {
        match.enabled = true;
        match.needsReview = false;
        changed.push("enabled", "needsReview");
      }
      this.recordOccurrence(session, occurrence, match.id);
      // ADR-224 §2: entró una ocurrencia; solo una con formato puede mover el `formatId`.
      if (occurrence.formatId !== undefined && this.refreshFormatId(session, match)) {
        changed.push("formatId");
      }
      this.emitGroupUpdated(session, match, changed);
      this.syncInitials(session);
      return match;
    }
    const created = this.createGroup(session, occurrence);
    this.recordOccurrence(session, occurrence, created.id);
    if (occurrence.formatId !== undefined) this.refreshFormatId(session, created);
    this.emitGroupCreated(session, created);
    this.syncInitials(session);
    return created;
  }

  /**
   * ADR-219 §4: la agrupación de un tipo propio compara `alphanumericKey` de los
   * dos lados, así que `"0170-0994"` y `"01700994"` caen en un mismo grupo. Una
   * clave vacía (un valor sin letras ni dígitos) compara el valor tal cual. El
   * pase difuso nunca corre. Se recorre en el orden de creación de los grupos.
   */
  private findMatchingUserTypeGroup(
    session: Session,
    occurrence: Occurrence,
  ): InternalGroup | null {
    const keyOf = (value: string): string => alphanumericKey(value) || value;
    const key = keyOf(occurrence.normalizedValue);
    for (const group of session.groups.values()) {
      if (group.type !== occurrence.entityType && !group.absorbedTypes.has(occurrence.entityType)) {
        continue;
      }
      for (const normalizedValue of group.normalizedValues) {
        if (keyOf(normalizedValue) === key) return group;
      }
    }
    return null;
  }

  private findMatchingGroup(session: Session, occurrence: Occurrence): InternalGroup | null {
    if (isUserEntityType(occurrence.entityType)) {
      return this.findMatchingUserTypeGroup(session, occurrence);
    }
    const threshold = this.ctx?.config.grouping.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD;
    const index = this.getCandidateIndex(session);
    const exact = [...(index.exact.get(occurrence.normalizedValue) ?? [])].sort(
      (left, right) => left.groupOrder - right.groupOrder || left.aliasOrder - right.aliasOrder,
    );
    for (const entry of exact) {
      const group = session.groups.get(entry.groupId);
      if (
        group &&
        group.normalizedValues.has(occurrence.normalizedValue) &&
        (group.type === occurrence.entityType || group.absorbedTypes.has(occurrence.entityType))
      ) {
        return group;
      }
    }
    if (!FUZZY_MATCHING_TYPES.has(occurrence.entityType)) return null;
    for (const entry of index.fuzzyCandidates(occurrence.normalizedValue, threshold)) {
      const group = session.groups.get(entry.groupId);
      if (
        !group ||
        !group.normalizedValues.has(entry.value) ||
        (group.type !== occurrence.entityType && !group.absorbedTypes.has(occurrence.entityType))
      ) {
        continue;
      }
      if (levenshteinNormalizedAtLeast(occurrence.normalizedValue, entry.value, threshold)) {
        return group;
      }
    }
    return null;
  }

  private getCandidateIndex(session: Session): GroupCandidateIndex {
    session.candidateIndex ??= new GroupCandidateIndex(session.groups);
    return session.candidateIndex;
  }

  /**
   * Memoria de reclasificación (ADR-085 §3): exacto por `normalizedValue`, y
   * si falla, un pase difuso **solo** para los tipos de texto libre.
   *
   * El guard va sobre `occurrence.entityType` —lo que emite el detector— y no
   * sobre el tipo destino de la corrección: el riesgo que ADR-073 identificó
   * (dos CUIT que difieren en un dígito dan 0.909 sobre un umbral de 0.88)
   * vive en el VALOR que se compara, y ese valor es el que el detector
   * clasificó. Mismo criterio, misma constante y mismo umbral que el pase
   * difuso de `findMatchingGroup`.
   */
  private correctedTypeFor(session: Session, occurrence: Occurrence): EntityTypeId | undefined {
    if (session.typeCorrections.size === 0) return undefined;

    const exact = session.typeCorrections.get(occurrence.normalizedValue);
    if (exact !== undefined) return exact.correctedType;

    if (!FUZZY_MATCHING_TYPES.has(occurrence.entityType)) return undefined;
    const threshold = this.ctx?.config.grouping.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD;
    for (const [normalizedValue, correction] of session.typeCorrections) {
      // El guard es SIMÉTRICO: además del tipo entrante, el tipo con el que el
      // detector había clasificado el valor corregido tiene que tolerar el
      // difuso. Una corrección sobre un teléfono no se hereda por parecido a
      // un nombre — es la misma razón de ADR-073, aplicada a los dos lados de
      // la comparación.
      if (!FUZZY_MATCHING_TYPES.has(correction.detectorType)) continue;
      if (levenshteinNormalizedAtLeast(occurrence.normalizedValue, normalizedValue, threshold)) {
        return correction.correctedType;
      }
    }
    return undefined;
  }

  private createGroup(session: Session, occurrence: Occurrence): InternalGroup {
    const now = Date.now();
    // ADR-085 §1(b)/§2: único punto donde se consulta la memoria de
    // reclasificación. Se llega acá solo si `findMatchingGroup` no encontró
    // nada, o sea una vez por grupo creado — no por ocurrencia.
    const effectiveType = this.correctedTypeFor(session, occurrence) ?? occurrence.entityType;
    const indexInType = this.nextIndex(session, effectiveType);
    const group: InternalGroup = {
      id: crypto.randomUUID(),
      type: effectiveType,
      canonicalValue: occurrence.value,
      members: [toOccurrenceRef(occurrence)],
      replacementMode: ReplacementMode.Placeholder,
      replacementValue: "",
      indexInType,
      enabled: true,
      needsReview: false,
      aliases: [occurrence.value],
      createdAt: now,
      updatedAt: now,
      personGenderUserSet: false,
      // ADR-076 §4 fila 1/7: un grupo recién creado no tiene edición que
      // preservar.
      replacementValueUserSet: false,
      userDecided: false,
      initialsPreview: "",
      // ADR-085 §2: se siembra con LOS DOS tipos, así las ocurrencias 2..N del
      // mismo valor las resuelve `absorbedTypes` y el mapa no se vuelve a
      // tocar para ese valor en todo el documento.
      absorbedTypes: new Set([occurrence.entityType, effectiveType]),
      normalizedValues: new Set([occurrence.normalizedValue]),
      aliasFrequency: new Map([[occurrence.value, 1]]),
      aliasFirstSeen: new Map([
        [
          occurrence.value,
          {
            source: occurrence.source,
            entityType: occurrence.entityType,
            confidence: occurrence.confidence,
          },
        ],
      ]),
    };
    // ADR-069 §6(a): "al crearlo" — antes de resolver el modo/valor, para que
    // un placeholder recién creado ya nazca con el label de género correcto.
    inferGenderIfDue(group);
    group.replacementMode = resolveMode(group, session.rules);
    // ADR-251 §3: el grupo entra a la sesión ANTES de calcular su valor, así las
    // iniciales lo cuentan entre las personas que pueden chocar.
    session.groups.set(group.id, group);
    // ADR-057: group.members ya es [toOccurrenceRef(occurrence)] (única
    // ocurrencia del grupo recién creado) — la escalera arranca desde ahí.
    group.replacementValue = computeReplacementValue(
      group,
      this.env(session),
      // Única ocurrencia en el grupo recién creado: no hace falta pasar por
      // session.recordedOccurrences (recordOccurrence() corre después).
      occurrence.maskFormat ?? maskFormatFallback(occurrence.entityType),
    );
    session.candidateIndex?.addGroup(group);
    return group;
  }

  private addOccurrenceToGroup(
    session: Session,
    group: InternalGroup,
    occurrence: Occurrence,
  ): ReadonlyArray<keyof EntityGroup> {
    const changed = new Set<keyof EntityGroup>(["members", "updatedAt"]);
    group.members.push(toOccurrenceRef(occurrence));
    const hadNormalizedValue = group.normalizedValues.has(occurrence.normalizedValue);
    group.normalizedValues.add(occurrence.normalizedValue);
    if (!hadNormalizedValue) session.candidateIndex?.addAlias(group.id, occurrence.normalizedValue);

    const isNewAlias = !group.aliasFrequency.has(occurrence.value);
    if (isNewAlias) {
      group.aliases.push(occurrence.value);
      group.aliasFrequency.set(occurrence.value, 1);
      group.aliasFirstSeen.set(occurrence.value, {
        source: occurrence.source,
        entityType: occurrence.entityType,
        confidence: occurrence.confidence,
      });
      changed.add("aliases");
    } else {
      group.aliasFrequency.set(
        occurrence.value,
        (group.aliasFrequency.get(occurrence.value) ?? 0) + 1,
      );
    }

    // Caso 18 (§13): si canonicalValue ya no está entre los aliases, fue
    // fijado manualmente por el usuario — no se recalcula automáticamente.
    let canonicalChanged = false;
    if (group.aliases.includes(group.canonicalValue)) {
      const before = group.canonicalValue;
      this.recomputeCanonicalValue(session, group);
      canonicalChanged = group.canonicalValue !== before;
      if (canonicalChanged) changed.add("canonicalValue");
    }

    // ADR-191 §1: el nivel de la escalera depende de la caja más angosta del
    // grupo; solo `placeholder` sin valor manual depende de los miembros.
    // ADR-219 §3: la máscara de un tipo propio sigue al valor canónico.
    const maskFollowsCanonical =
      canonicalChanged &&
      group.replacementMode === ReplacementMode.Mask &&
      isUserEntityType(group.type);
    // ADR-251 §3: las iniciales siguen al valor canónico.
    const initialsFollowCanonical =
      canonicalChanged && group.replacementMode === ReplacementMode.Initials;
    if (
      (group.replacementMode === ReplacementMode.Placeholder ||
        maskFollowsCanonical ||
        initialsFollowCanonical) &&
      !group.replacementValueUserSet
    ) {
      const beforeReplacement = {
        replacementMode: group.replacementMode,
        replacementValue: group.replacementValue,
      };
      group.replacementValue = computeReplacementValue(group, this.env(session), "");
      for (const key of this.emitReplacementChangeIfNeeded(session, group, beforeReplacement)) {
        changed.add(key);
      }
    }

    group.updatedAt = Date.now();
    return [...changed];
  }

  /**
   * Reclasificación de un grupo (ADR-082 §2). El orden importa: índice → modo
   * efectivo → **género** → valor. El género va ANTES que el valor, a
   * diferencia de lo que decía la primera redacción de ADR-082 §2: al entrar a
   * `Person`, el label del placeholder depende del género recién inferido
   * (`[MUJER 01]` vs `[PERSONA 01]`, ADR-060 §3), así que calcular el valor
   * primero lo dejaría con el género viejo. Los `recordedOccurrences` **no**
   * se tocan (§3).
   *
   * No fusiona con un grupo existente del tipo destino aunque compartan
   * `normalizedValue` (ADR-082 §7): fusionar es `GROUP_MERGE_REQUESTED`, y
   * hacerlo acá borraría un grupo sin que el usuario lo pida.
   */
  private changeGroupType(
    session: Session,
    group: InternalGroup,
    nextType: EntityTypeId,
  ): ReadonlyArray<keyof EntityGroup> {
    const previousMode = group.replacementMode;
    const previousType = group.type;
    const previousGender = group.personGender;
    group.type = nextType;

    // ADR-085 §1(a)/§4: el grupo pasa a aceptar los dos tipos, así una
    // ocurrencia futura que el detector emita con el original cae acá.
    group.absorbedTypes.add(previousType);
    group.absorbedTypes.add(nextType);

    // ADR-085 §1(b)/§5: se registran TODOS los `normalizedValues` del grupo,
    // no solo el canónico — el grupo ES sus alias. Gana la última elección: un
    // `set` sobre una clave existente la sobrescribe, sin historial.
    for (const normalizedValue of group.normalizedValues) {
      session.typeCorrections.set(normalizedValue, {
        correctedType: nextType,
        detectorType: previousType,
      });
    }

    // Índice nuevo en la secuencia del tipo destino. El índice viejo queda
    // como hueco a propósito: compactarlo acá duplicaría
    // `renumberGroupsCanonically` (ADR-028) con otro criterio, y esa es la
    // que corre en el próximo `finishSession`.
    group.indexInType = this.nextIndex(session, nextType);

    // El tipo destino puede tener otra regla de scope `type`.
    group.replacementMode = resolveMode(group, session.rules);

    // ADR-082 §2 paso 4: el género solo existe para Person.
    if (nextType !== EntityType.Person) {
      setPersonGender(group, undefined);
      group.personGenderUserSet = false;
    } else {
      inferGenderIfDue(group);
    }

    // ADR-076 §3, ratificado por ADR-082 §4: una edición manual del valor
    // sobrevive al cambio de tipo. La salvedad sale sola — si el tipo nuevo
    // cambió el modo EFECTIVO, es la regla de ADR-076 §4 fila 4 y el valor se
    // recalcula apagando el flag, sin excepción nueva.
    const effectiveModeChanged = group.replacementMode !== previousMode;
    if (!group.replacementValueUserSet || effectiveModeChanged) {
      group.replacementValue = computeReplacementValue(
        group,
        this.env(session),
        this.resolveMaskFormat(session, group),
      );
      if (effectiveModeChanged) group.replacementValueUserSet = false;
    }

    // ADR-082 §3: `SessionOccurrenceRecord.entityType` **NO** sigue al grupo.
    // Es la huella de lo que el DETECTOR produjo, y se compara contra lo que
    // el detector vuelve a emitir en un `reanalyze` — que no sabe nada de la
    // corrección del usuario. Si el registro siguiera al tipo nuevo, el dedup
    // por identidad (`isDuplicateIdentity`, que corre ANTES que la detección
    // de conflictos) dejaría de reconocer la ocurrencia re-emitida, y esta
    // caería en `findOverlapConflict` contra su propio grupo, generando un
    // conflicto espurio del grupo consigo mismo.

    // ADR-082 §5: los campos que de verdad cambiaron, para que el caller los
    // ponga en `ENTITY_GROUP_UPDATED.changes`. `personGender` es el que se
    // escapaba: `changeGroupType` lo borra al salir de Person y lo re-infiere
    // al entrar, y ningún caller lo reportaba — la UI nunca se enteraba.
    const changed: (keyof EntityGroup)[] = ["type", "indexInType"];
    if (group.replacementMode !== previousMode) changed.push("replacementMode");
    if (group.personGender !== previousGender) changed.push("personGender");
    // ADR-224 §2: un grupo reclasificado pierde el subnivel, y lo recupera si
    // vuelve a su tipo (el registro conserva el tipo del detector).
    if (this.refreshFormatId(session, group)) changed.push("formatId");
    return changed;
  }

  private nextIndex(session: Session, type: EntityTypeId): number {
    const current = session.nextIndexByType.get(type) ?? 0;
    const next = current + 1;
    session.nextIndexByType.set(type, next);
    return next;
  }

  private recomputeCanonicalValue(session: Session, group: InternalGroup): void {
    const entries = [...group.aliasFrequency.entries()];
    if (entries.length === 0) return;

    const maxFreq = Math.max(...entries.map(([, f]) => f));
    const topByFreq = entries.filter(([, f]) => f === maxFreq);
    if (topByFreq.length === 1) {
      group.canonicalValue = topByFreq[0]?.[0] ?? group.canonicalValue;
      return;
    }

    const maxLen = Math.max(...topByFreq.map(([v]) => v.length));
    const topByLen = topByFreq.filter(([v]) => v.length === maxLen);
    if (topByLen.length === 1) {
      group.canonicalValue = topByLen[0]?.[0] ?? group.canonicalValue;
      return;
    }

    // Empate real (misma frecuencia y misma longitud): arbitrario, el
    // primero encontrado (orden de inserción en `aliases`) — caso 10 (§13).
    const tieValues = new Set(topByLen.map(([v]) => v));
    const first = group.aliases.find((a) => tieValues.has(a));
    group.canonicalValue = first ?? topByLen[0]?.[0] ?? group.canonicalValue;

    // ADR-193: las formas que solo difieren en mayúsculas no son un empate;
    // se pregunta por la primera insertada de cada forma distinta.
    const byLowerCase = new Map<string, string>();
    for (const alias of group.aliases) {
      if (!tieValues.has(alias)) continue;
      const key = alias.toLowerCase();
      if (!byLowerCase.has(key)) byLowerCase.set(key, alias);
    }
    if (byLowerCase.size < 2) return;
    this.raiseAmbiguousCanonicalConflict(session, group, [...byLowerCase.values()]);
  }

  private raiseAmbiguousCanonicalConflict(
    session: Session,
    group: InternalGroup,
    tieValues: ReadonlyArray<string>,
  ): void {
    const candidates: ConflictCandidate[] = tieValues.map((value) => {
      const info = group.aliasFirstSeen.get(value);
      return {
        source: info?.source ?? DetectionSource.Manual,
        entityType: group.type,
        confidence: info?.confidence ?? 1,
        value,
      };
    });
    const conflict = this.buildConflict(
      session,
      group.id,
      ConflictReason.AmbiguousCanonical,
      candidates,
      false,
      undefined,
    );
    this.emitConflictDetected(session, conflict);
  }

  private rebuildAliasBookkeeping(
    group: InternalGroup,
    records: ReadonlyArray<SessionOccurrenceRecord>,
  ): void {
    group.normalizedValues.clear();
    group.aliasFrequency.clear();
    group.aliasFirstSeen.clear();
    group.aliases = [];
    for (const rec of records) {
      group.normalizedValues.add(rec.normalizedValue);
      const freq = group.aliasFrequency.get(rec.value) ?? 0;
      if (freq === 0) group.aliases.push(rec.value);
      group.aliasFrequency.set(rec.value, freq + 1);
      if (!group.aliasFirstSeen.has(rec.value)) {
        group.aliasFirstSeen.set(rec.value, {
          source: rec.source,
          entityType: rec.entityType,
          confidence: rec.confidence,
        });
      }
    }
  }

  private recomputeAllGroupModes(session: Session): void {
    for (const group of session.groups.values()) {
      const beforeReplacement = {
        replacementMode: group.replacementMode,
        replacementValue: group.replacementValue,
      };
      // ADR-076 §4 fila 11: ya corre solo cuando el modo EFECTIVO cambió —
      // exactamente la condición de §3 ("el corte es si el modo cambió"),
      // así que no hace falta mirar el flag para decidir si entra; solo
      // apagarlo una vez adentro. Es el único caso donde un valor manual se
      // pierde sin que el usuario haya tocado ese grupo (§6) — correcto por
      // §3, documentado porque puede sorprender.
      const effectiveMode = resolveMode(group, session.rules);
      if (effectiveMode === beforeReplacement.replacementMode) continue;

      group.replacementMode = effectiveMode;
      group.replacementValue = computeReplacementValue(
        group,
        this.env(session),
        this.resolveMaskFormat(session, group),
      );
      group.replacementValueUserSet = false;
      group.updatedAt = Date.now();

      const changed: (keyof EntityGroup)[] = [
        ...this.emitReplacementChangeIfNeeded(session, group, beforeReplacement),
        "updatedAt",
      ];
      this.emitGroupUpdated(session, group, changed);
    }
  }

  private recordOccurrence(session: Session, occurrence: Occurrence, groupId: string): void {
    const record: SessionOccurrenceRecord = {
      occurrence,
      occurrenceId: occurrence.id,
      entityType: occurrence.entityType,
      source: occurrence.source,
      confidence: occurrence.confidence,
      value: occurrence.value,
      normalizedValue: occurrence.normalizedValue,
      bbox: occurrence.bbox,
      pageIndex: occurrence.pageIndex,
      groupId,
      // exactOptionalPropertyTypes: no asignar `undefined` explícito a un
      // campo opcional — se omite la clave si la Occurrence no trae maskFormat.
      ...(occurrence.maskFormat !== undefined ? { maskFormat: occurrence.maskFormat } : {}),
      // ADR-107: se propagan explícitamente, mismo criterio que ADR-074 §1 —
      // nada viaja por una copia de campos.
      ...(occurrence.fragments !== undefined ? { fragments: occurrence.fragments } : {}),
      // ADR-222 §3 / ADR-224 §2: el desempate entre dos Regex y el `formatId`
      // del grupo leen el formato del registro.
      ...(occurrence.formatId !== undefined ? { formatId: occurrence.formatId } : {}),
      ...(occurrence.formatOrigin !== undefined ? { formatOrigin: occurrence.formatOrigin } : {}),
      // ADR-245 §4: solo el registro lo sabe; después de fundir, nada más lo lee.
      ...(occurrence.fromHiddenLayer === true ? { fromHiddenLayer: true as const } : {}),
    };
    session.recordedOccurrences.push(record);
    if (session.recordIndex !== undefined) addToRecordIndex(session.recordIndex, record);
  }

  /**
   * ADR-178 §1: guarda una ocurrencia `source: Manual` contenida a nombre de
   * su contenedor, sin duplicar por identidad (mismo criterio que el dedup
   * de `findDuplicateAnnotation`: `entityType`, `pageIndex`, `bbox`,
   * `normalizedValue`). Reemplaza el array con `.set` en vez de mutarlo en
   * el lugar -- lo que hace segura la copia superficial de `cloneSession`
   * (comentario del campo en `Session`).
   */
  private saveContainedManualOccurrence(
    session: Session,
    containerOccurrenceId: string,
    occurrence: Occurrence,
  ): void {
    const existing = session.containedManualOccurrences.get(containerOccurrenceId) ?? [];
    const sameIdentity = (saved: Occurrence): boolean =>
      saved.entityType === occurrence.entityType &&
      saved.pageIndex === occurrence.pageIndex &&
      saved.normalizedValue === occurrence.normalizedValue &&
      bboxEquals(saved.bbox, occurrence.bbox);
    if (existing.some(sameIdentity)) return;
    session.containedManualOccurrences.set(containerOccurrenceId, [...existing, occurrence]);
  }

  private buildConflict(
    session: Session,
    groupId: string,
    reason: ConflictReason,
    candidates: ReadonlyArray<ConflictCandidate>,
    resolved: boolean,
    // ADR-083 §3: un conflicto resuelto registra el TIPO con el que quedó
    // clasificado el grupo, no el modo de reemplazo.
    resolvedType: EntityTypeId | undefined,
  ): Conflict {
    const conflict: Conflict =
      resolved && resolvedType !== undefined
        ? { id: crypto.randomUUID(), groupId, reason, candidates, resolved, resolvedType }
        : { id: crypto.randomUUID(), groupId, reason, candidates, resolved: false };
    session.conflicts.set(conflict.id, conflict);
    return conflict;
  }

  private emitConflictDetected(session: Session, conflict: Conflict): void {
    this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.CONFLICT_DETECTED, {
      documentId: session.documentId,
      conflict,
    });
  }

  private emitGroupCreated(session: Session, group: InternalGroup): void {
    const publicGroup = toPublicGroup(
      group,
      this.env(session),
      this.resolveMaskFormat(session, group),
    );
    group.initialsPreview = publicGroup.replacementPreviews.initials;
    this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_CREATED, {
      documentId: session.documentId,
      group: publicGroup,
    });
  }

  private emitGroupUpdated(
    session: Session,
    group: InternalGroup,
    changes: ReadonlyArray<keyof EntityGroup>,
  ): void {
    if (changes.length === 0) return;
    const publicGroup = toPublicGroup(
      group,
      this.env(session),
      this.resolveMaskFormat(session, group),
    );
    // ADR-251 §3: las iniciales dependen también del `canonicalValue` y de los
    // demás grupos `Person`; si la vista previa cambió desde la última vez que
    // salió, `changes` lo dice.
    const initialsChanged = publicGroup.replacementPreviews.initials !== group.initialsPreview;
    group.initialsPreview = publicGroup.replacementPreviews.initials;
    // ADR-170 §1: "replacementPreviews" entra a `changes` cuando cambió
    // algo de lo que depende — índice, tipo, género o members (que incluye
    // la escalera: el nivel se elige por los bbox de los members). El modo/
    // valor vigentes NO lo afectan: las tres vistas previas son
    // independientes del `replacementMode` actual del grupo.
    const affected = addReplacementPreviewsIfAffected(changes);
    this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: session.documentId,
      group: publicGroup,
      changes:
        initialsChanged && !affected.includes("replacementPreviews")
          ? [...affected, "replacementPreviews"]
          : affected,
    });
  }

  /**
   * Único punto de emisión de `GROUP_REPLACEMENT_CHANGED` (spec §7: "cuando
   * replacementMode o replacementValue cambian" — incondicional a la causa de
   * la mutación; Render lo consume para el delta render, `Render_Engine.md`
   * §8). Compara el estado del grupo ANTES de la mutación contra su estado
   * actual: si `replacementMode` o `replacementValue` difieren, emite el
   * evento y devuelve las claves que cambiaron, para que el caller las sume
   * al `changed` de `ENTITY_GROUP_UPDATED` que esté armando. Todos los
   * caminos de mutación (`applyGroupUpdate`, `applyGroupMerge`,
   * `doApplyGroupSplit`, recompute por reglas, renumeración de ADR-028) pasan
   * por acá — un solo punto de verdad.
   */
  private emitReplacementChangeIfNeeded(
    session: Session,
    group: InternalGroup,
    before: Pick<InternalGroup, "replacementMode" | "replacementValue">,
  ): ReadonlyArray<keyof EntityGroup> {
    const changed: (keyof EntityGroup)[] = [];
    if (group.replacementMode !== before.replacementMode) changed.push("replacementMode");
    if (group.replacementValue !== before.replacementValue) changed.push("replacementValue");
    if (changed.length === 0) return changed;

    this.ctx?.bus.emit(EventChannel.Grouping, EngineEvents.GROUP_REPLACEMENT_CHANGED, {
      documentId: session.documentId,
      groupId: group.id,
      mode: group.replacementMode,
      value: group.replacementValue,
    });
    return changed;
  }

  // ─── Internos: helpers de request ───

  private requireGroup(
    documentId: string,
    groupId: string,
  ): { session: Session; group: InternalGroup } {
    const session = this.sessions.get(documentId);
    const group = session?.groups.get(groupId);
    if (!session || !group) {
      throw new GroupingGroupNotFoundError(documentId, groupId);
    }
    return { session, group };
  }

  /**
   * ADR-219 §3: una regla de `scope: type` con `synthetic` sobre un tipo propio
   * no se acepta (GROUPING_INVALID_PATCH), sin mutar nada. Una regla `global` en
   * `synthetic` sí: `resolveMode` deja los grupos de tipo propio en placeholder.
   */
  private assertRuleAllowed(documentId: string, rule: Rule): void {
    const type = rule.target.entityType;
    if (
      rule.scope === "type" &&
      rule.mode === ReplacementMode.Synthetic &&
      type !== undefined &&
      isUserEntityType(type)
    ) {
      throw new GroupingInvalidPatchError(
        "una regla de tipo con synthetic no se acepta sobre un tipo propio.",
        { documentId, ruleId: rule.id, type },
      );
    }
    // ADR-251 §4: una regla de tipo con `initials` solo vale sobre `Person`. Una
    // regla `global` sí: `resolveMode` deja los demás tipos en `placeholder`.
    if (
      rule.scope === "type" &&
      rule.mode === ReplacementMode.Initials &&
      type !== undefined &&
      type !== EntityType.Person
    ) {
      throw new GroupingInvalidPatchError(
        "una regla de tipo con initials solo se acepta sobre Person.",
        { documentId, ruleId: rule.id, type },
      );
    }
  }

  private validatePatch(patch: GroupUpdateRequested["patch"]): void {
    if (patch == null || typeof patch !== "object") {
      throw new GroupingInvalidPatchError("el patch debe ser un objeto.");
    }
    const invalidKeys = Object.keys(patch).filter((k) => !PATCH_ALLOWED_KEYS.has(k));
    if (invalidKeys.length > 0) {
      throw new GroupingInvalidPatchError(`campos no permitidos: ${invalidKeys.join(", ")}`, {
        invalidKeys,
      });
    }
  }

  private assertValidRequest(req: unknown): void {
    if (req == null) {
      throw new InvalidInputError("Request es null o undefined.", { engineId: EngineId.Grouping });
    }
    if (this.ctx?.abortSignal.aborted) {
      throw new CancelledError();
    }
  }

  private assertInitialized(): void {
    if (!this.initialized) {
      throw new EngineNotInitializedError(EngineId.Grouping);
    }
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new EngineDisposedError(EngineId.Grouping);
    }
  }
}
