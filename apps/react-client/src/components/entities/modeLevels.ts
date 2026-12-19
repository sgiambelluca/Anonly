/**
 * `modeLevels.ts` — el modo de reemplazo en tres niveles (ADR-087 §3,
 * `ui/UX_Guidelines.md` §3.4).
 *
 * El Core ya resuelve el modo por precedencia **group > type > global**
 * (`core/Grouping_Engine.md` §13 caso 14). Este módulo es la mitad de la UI:
 * lee qué `Rule` existen para saber qué mostrar en cada nivel, y **planifica**
 * qué reglas hay que borrar y cuál crear/actualizar al aplicar un nivel.
 *
 * **El modelo es temporal, no estructural**: gana el último nivel que el
 * usuario tocó. Aplicar en un nivel **barre los de abajo** (§planApply*). Sin
 * ese barrido, una regla de grupo creada antes le ganaría para siempre a la
 * de tipo creada después, y el usuario no podría uniformar un tipo sin
 * repasar fila por fila.
 *
 * **Por qué la fila escribe una `Rule` de scope `group` y no
 * `GROUP_UPDATE_REQUESTED`**: `resolveMode` chequea las reglas **antes** que
 * `group.replacementMode`, y `grouping.engine.ts` lo hace literal —asigna lo
 * que el usuario eligió y una línea después lo pisa con `resolveMode`—, así
 * que con una regla de tipo vigente el selector de la fila **es inerte**. Ver
 * ADR-087 §3.1a.
 *
 * Módulo puro: los tests de `apps/react-client` corren en Node sin jsdom.
 */

import { type EntityTypeId, ReplacementMode, type Rule } from "@anonly/anonymization-core";

/**
 * Default del motor cuando no hay ninguna regla
 * (`Grouping_Engine.md`, último `return` de `resolveMode`).
 */
export const ENGINE_DEFAULT_MODE = ReplacementMode.Placeholder;

/** Prioridad de las reglas creadas desde el árbol. `priority` no se expone en la UI (ADR-087 §3). */
export const UI_RULE_PRIORITY = 100;

function enabledRules(rules: ReadonlyArray<Rule>): ReadonlyArray<Rule> {
  return rules.filter((rule) => rule.enabled);
}

/** La `Rule` de scope `global` vigente, o `undefined`. */
export function findDocumentRule(rules: ReadonlyArray<Rule>): Rule | undefined {
  return enabledRules(rules).find((rule) => rule.scope === "global");
}

/** La `Rule` de scope `type` vigente para ese `EntityType`, o `undefined`. */
export function findTypeRule(rules: ReadonlyArray<Rule>, type: EntityTypeId): Rule | undefined {
  return enabledRules(rules).find(
    (rule) => rule.scope === "type" && rule.target.entityType === type,
  );
}

/** La `Rule` de scope `group` vigente para ese grupo, o `undefined`. */
export function findGroupRule(rules: ReadonlyArray<Rule>, groupId: string): Rule | undefined {
  return enabledRules(rules).find(
    (rule) => rule.scope === "group" && rule.target.groupId === groupId,
  );
}

/**
 * Una fila "tiene decisión propia" ⟺ existe una `Rule` de scope `group` para
 * ella. Es lo que el borde del selector de fila señala (ADR-087 §3.1), y es
 * derivable **sin** un `replacementModeUserSet` en `EntityGroup` —que no
 * existe— precisamente porque la fila ahora escribe una regla.
 */
export function hasOwnDecision(rules: ReadonlyArray<Rule>, groupId: string): boolean {
  return findGroupRule(rules, groupId) !== undefined;
}

/** Modo que muestra el selector de nivel documento. */
export function resolveDocumentMode(rules: ReadonlyArray<Rule>): ReplacementMode {
  return findDocumentRule(rules)?.mode ?? ENGINE_DEFAULT_MODE;
}

/**
 * Lo que muestra la cabecera de un tipo.
 *
 * `"mixed"` cuando sus grupos **no comparten** `replacementMode`: la cabecera
 * no puede mostrar un modo concreto sin mentir sobre las filas que no lo
 * tienen, así que muestra "Varios" (ADR-087 §3.2).
 *
 * Se compara el `replacementMode` **efectivo de los grupos**, no las reglas:
 * es el dato que el usuario ve en las filas, y no exige resolver precedencia.
 */
export type TypeHeaderState =
  | { readonly kind: "uniform"; readonly mode: ReplacementMode }
  | { readonly kind: "mixed" };

export function resolveTypeHeaderState(
  rules: ReadonlyArray<Rule>,
  type: EntityTypeId,
  groupModes: ReadonlyArray<ReplacementMode>,
): TypeHeaderState {
  if (groupModes.length > 0) {
    const [first, ...rest] = groupModes;
    if (first !== undefined && rest.every((mode) => mode === first)) {
      return { kind: "uniform", mode: first };
    }
    return { kind: "mixed" };
  }
  // Tipo sin grupos: no hay nada que comparar, así que la cabecera muestra lo
  // que le correspondería por regla. No es un caso muerto — el árbol puede
  // filtrarse por búsqueda y dejar un tipo sin filas visibles.
  return { kind: "uniform", mode: findTypeRule(rules, type)?.mode ?? resolveDocumentMode(rules) };
}

/**
 * Qué hace falta emitir para aplicar un modo en un nivel: las reglas de abajo
 * que el barrido borra, y si la regla del propio nivel se crea o se
 * actualiza. Deshacerlo ya no se arma desde acá: el plan entero es una
 * entrada de la pila, que vuelve al punto de restauración del Core, reglas
 * incluidas (ADR-172 §4 retiró el snapshot de reglas del toast).
 */
export interface ApplyModePlan {
  /** Ids de las reglas de niveles **de abajo** que el barrido retira. */
  readonly deleteRuleIds: ReadonlyArray<string>;
  /** `undefined` ⇒ crear una regla nueva; si viene, actualizar ésa (no duplicarla). */
  readonly updateRuleId: string | undefined;
}

function buildPlan(swept: ReadonlyArray<Rule>, existing: Rule | undefined): ApplyModePlan {
  return {
    deleteRuleIds: swept.map((rule) => rule.id),
    updateRuleId: existing?.id,
  };
}

/**
 * Nivel documento (ADR-087 §3.1b regla 3): barre **todo** — las reglas de tipo
 * y las de grupo — y deja la global. "Todo el documento" significa todo.
 */
export function planApplyDocumentMode(rules: ReadonlyArray<Rule>): ApplyModePlan {
  const swept = rules.filter((rule) => rule.scope === "type" || rule.scope === "group");
  return buildPlan(swept, findDocumentRule(rules));
}

/**
 * Nivel tipo (ADR-087 §3.1b regla 2): barre las reglas de grupo **de los
 * grupos de ese tipo**, y deja la de tipo. No toca las de otros tipos ni la
 * global.
 */
export function planApplyTypeMode(
  rules: ReadonlyArray<Rule>,
  type: EntityTypeId,
  groupIdsOfType: ReadonlySet<string>,
): ApplyModePlan {
  const swept = rules.filter(
    (rule) =>
      rule.scope === "group" &&
      rule.target.groupId !== undefined &&
      groupIdsOfType.has(rule.target.groupId),
  );
  return buildPlan(swept, findTypeRule(rules, type));
}

/**
 * Nivel fila: no barre nada —es el nivel más específico, no tiene niveles
 * debajo— y solo crea o actualiza su propia regla.
 */
export function planApplyGroupMode(rules: ReadonlyArray<Rule>, groupId: string): ApplyModePlan {
  return buildPlan([], findGroupRule(rules, groupId));
}

/**
 * Cuánto hay en juego, para la fricción escalada (ADR-087 §3.3): el conteo que
 * el diálogo nombra y el que enciende el acento de precaución del nivel
 * documento (§3.3a).
 */
export interface OverrideCounts {
  readonly types: number;
  readonly groups: number;
}

/**
 * Cuenta solo las reglas que **tocan alguna fila** (ADR-250 §3, ajuste del
 * 2026-12-18): la de un tipo que se quedó sin entidades no cambia nada que se
 * vea, así que no enciende el ámbar ni pide confirmación. El barrido la borra
 * igual, y el toast con «Deshacer» la devuelve.
 */
export function countOverrides(
  rules: ReadonlyArray<Rule>,
  groups: ReadonlyArray<{ readonly id: string; readonly type: EntityTypeId }>,
): OverrideCounts {
  const active = enabledRules(rules);
  const groupIds = new Set(groups.map((group) => group.id));
  const typesWithRows = new Set<EntityTypeId>(groups.map((group) => group.type));
  return {
    types: active.filter(
      (rule) =>
        rule.scope === "type" &&
        rule.target.entityType !== undefined &&
        typesWithRows.has(rule.target.entityType),
    ).length,
    groups: active.filter(
      (rule) =>
        rule.scope === "group" &&
        rule.target.groupId !== undefined &&
        groupIds.has(rule.target.groupId),
    ).length,
  };
}

/** `true` si aplicar en ese nivel destruiría algo — o sea, si hay que confirmar. */
export function needsConfirmation(counts: OverrideCounts): boolean {
  return counts.types > 0 || counts.groups > 0;
}

/**
 * ADR-169 §5: cuántas entidades **no** siguen hoy a la franja "Todo el
 * documento" — las de un tipo con regla propia más las que tienen regla de
 * grupo (sin contar dos veces). Es el N de *"N entidades tienen modo propio:
 * cambiar este modo las pisa."*, o sea exactamente las filas que el barrido
 * del documento va a tocar.
 */
export function countEntitiesWithOwnMode(
  rules: ReadonlyArray<Rule>,
  groups: ReadonlyArray<{ readonly id: string; readonly type: EntityTypeId }>,
): number {
  return groups.filter(
    (group) => hasOwnDecision(rules, group.id) || findTypeRule(rules, group.type) !== undefined,
  ).length;
}

/**
 * ADR-250 §3: lo que dice la tarjeta «Todo el documento» cuando hay entidades
 * con modo propio: «1 editada» o «N editadas».
 */
export function describeEditedCount(entitiesWithOwnMode: number): string {
  return entitiesWithOwnMode === 1 ? "1 editada" : `${entitiesWithOwnMode} editadas`;
}

/** ADR-250 §3: el globo de «N editadas», que dice qué pasa si se cambia el modo. */
export function describeOwnModeTooltip(entitiesWithOwnMode: number): string {
  if (entitiesWithOwnMode === 1) return "1 entidad tiene modo propio: cambiar este modo la pisa.";
  return `${entitiesWithOwnMode} entidades tienen modo propio: cambiar este modo las pisa.`;
}

/**
 * Frase del diálogo y del acento de precaución. Nombra **lo que se va a
 * romper** en vez de advertir en abstracto: "vas a reemplazar los ajustes de
 * N categorías y M entidades" es accionable; "esta acción es destructiva" no.
 */
export function describeOverrides(counts: OverrideCounts): string {
  const parts: string[] = [];
  if (counts.types > 0) {
    parts.push(`${counts.types} ${counts.types === 1 ? "categoría" : "categorías"}`);
  }
  if (counts.groups > 0) {
    parts.push(`${counts.groups} ${counts.groups === 1 ? "entidad" : "entidades"}`);
  }
  return parts.join(" y ");
}
