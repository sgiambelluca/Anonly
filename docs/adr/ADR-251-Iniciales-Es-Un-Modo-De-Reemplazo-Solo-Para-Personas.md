<!-- CONTEXT: scope=adr | dependencias=core/Contracts.md,architecture/03_Data_Model.md,core/Grouping_Engine.md,core/Render_Engine.md,core/Export_Engine.md,adr/ADR-012-Replacement-Modes.md,adr/ADR-057-Escalera-Abreviaturas-Placeholder-Por-Grupo.md,adr/ADR-060-Reemplazo-Por-Genero.md,adr/ADR-071-El-Genero-Se-Muestra-Solo-Donde-Se-Usa.md,adr/ADR-076-La-Edicion-Manual-Del-Valor-De-Reemplazo-Gana.md,adr/ADR-170-Las-Vistas-Previas-De-Edicion-Las-Calcula-El-Core.md,adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-229-La-Pantalla-De-Trabajo-En-La-1.1.md,adr/ADR-250-La-Interfaz-Sin-Ruido-Saca-Lo-Que-No-Suma.md,ui/Components.md,ui/UX_Guidelines.md | audiencia=humanos+IA | fase=1.2 -->

# ADR-251 — «Iniciales» es un modo de reemplazo solo para personas

- **Estado**: Aceptado por el mantenedor el 2026-12-17.
- **Fecha**: 2026-12-17.
- **Decidido por**: el mantenedor pidió el modo en la quinta vuelta del
  lienzo «Anonly — Interfaz sin ruido» (ADR-250): «Martina Ferreyra» queda
  con sus iniciales, solo en Personas. El 2026-12-17 respondió las
  preguntas que dejaba abiertas:
  1. entra en la 1.2, con el rediseño (`Plan_1.2.md` §9, frente 7b);
  2. se escribe «M.F.»: mayúscula y punto, sin espacio (§2);
  3. dos personas con las mismas iniciales llevan número, «M.F. 1» y
     «M.F. 2», solo cuando chocan (§3);
  4. se saltean «de», «del», «de la», «de los» e «y». Un nombre de una
     palabra da una sola inicial, y uno largo da todas (§2).

  Al pasarlo a este ADR, el planificador sumó cinco cosas que el mantenedor
  puede cambiar:
  - el guion separa palabras, como el espacio (§2);
  - un valor sin ninguna letra queda como en «Etiquetar» (§2);
  - el choque se cuenta entre todas las personas del documento, estén en el
    modo que estén (§3);
  - «Todo el documento» no ofrece «Iniciales» (§5);
  - la hoja de referencia no lista las iniciales (§6).
- **Origen**: ADR-250 §3 y `ui/Interfaz_Sin_Ruido.md` §6, que dejaban el
  modo para su propio ADR porque suma un valor a `ReplacementMode`.

## Contexto

Hoy hay cuatro modos (ADR-012): `placeholder` («Etiquetar»), `mask`
(«Ocultar parcialmente»), `synthetic` («Dato falso») y `redact` («Tapar con
negro»). En un escrito con varias personas, «Etiquetar» da `[PERSONA 01]`:
se sigue quién es quién, pero el texto pierde la forma de un nombre. «Dato
falso» la conserva, pero inventa a alguien que no existe. Las iniciales son
lo que se usa a mano en sentencias y en informes: «M.F.» se lee como una
persona y no la nombra.

ADR-060 §1 y ADR-071 §2 rechazaron un quinto modo para el género, por dos
razones. Ninguna de las dos aplica acá:

- **El género no es un modo distinto**: es `placeholder` con otro nombre de
  tipo, y en neutro imprime lo mismo que «Etiquetar». Las iniciales son
  otro texto, que no sale del tipo ni de la escalera de ADR-057.
- **Combinaciones sin sentido**: «Iniciales» sobre un DNI no significa
  nada. Se resuelve como ADR-219 §3 resolvió «Dato falso» en un tipo
  propio (§4).

El costo que ADR-060 §1 nombraba es real: tocar el enum, el selector, las
reglas, la tabla de modos y sus tests. Es el costo de un modo de verdad.

## Decisión

### 1. El contrato

```ts
export enum ReplacementMode {
  Mask = "mask",
  Synthetic = "synthetic",
  Placeholder = "placeholder",
  Redact = "redact",
  Initials = "initials", // ADR-251: solo Person
}

export interface ReplacementPreviews {
  readonly placeholder: string;
  readonly mask: string;
  readonly synthetic: string;
  /** ADR-251: "" si el grupo no es `Person`. */
  readonly initials: string;
  readonly placeholderLadder: ReadonlyArray<string>;
}
```

- `ReplacementPreviews.initials` es requerido, como sus pares. En un grupo
  que no es `Person` vale `""`, como `synthetic` en un tipo propio
  (ADR-219 §3).
- El invariante de ADR-170 §1 suma el modo: si `replacementMode` es
  `initials` y `replacementValueUserSet === false`, entonces
  `replacementPreviews.initials === replacementValue`.
- No hay eventos ni códigos de error nuevos.

### 2. Cómo se arman

Grouping las arma desde `canonicalValue`, con una función pura
(`buildInitials`) en `grouping-engine`:

1. El valor en NFC se parte en palabras. Separan el espacio y el guion.
2. Una palabra sin ninguna letra se descarta.
3. Se saltean «de», «del», «la», «las», «los» e «y», sin distinguir
   mayúsculas. Si después de saltearlas no queda ninguna palabra, se usan
   todas.
4. Cada palabra da su primera letra en mayúscula
   (`toLocaleUpperCase("es")`), con su tilde, seguida de un punto. Van sin
   espacios.
5. Si no queda ninguna letra, el valor es el de `placeholder`: no hay de
   dónde sacar iniciales.

| `canonicalValue` | Iniciales |
|---|---|
| Martina Ferreyra | M.F. |
| María de los Ángeles Pérez | M.Á.P. |
| Juan Pablo Pérez Gómez | J.P.P.G. |
| Ana Pérez-Gómez | A.P.G. |
| Ferreyra | F. |
| Del Valle | V. |
| MARTINA FERREYRA | M.F. |

Los ejemplos son inventados. Un `canonicalValue` que ya viene con
iniciales («J. Pérez») da «J.P.».

### 3. Dos personas con las mismas iniciales

- Si dos o más grupos `Person` del documento dan las mismas iniciales,
  cada uno suma un espacio y su número: «M.F. 1», «M.F. 2». El orden es el
  de `indexInType` (ADR-028). Sin choque, no hay número.
- **Cuentan todos los grupos `Person`**, habilitados o no y en cualquier
  modo. Así el valor de un grupo no depende del modo de otro: pasar una
  persona a «Iniciales» no cambia el reemplazo de otra, y la vista previa
  es lo que va a salir. El costo: una persona puede salir «M.F. 1» aunque la
  otra «M.F.» esté en «Etiquetar».
- **Se recalcula** cuando cambia el conjunto de grupos `Person`, o el
  `canonicalValue` o el `indexInType` de alguno:
  - al crear, borrar, fusionar, dividir o reclasificar un grupo;
  - al cambiar un `canonicalValue`;
  - en la renumeración de `finishSession`.
- **Un grupo en `initials`** sin valor escrito a mano toma su valor nuevo y
  lo emite con `GROUP_REPLACEMENT_CHANGED`, como en la renumeración de
  `placeholder`. El valor escrito a mano gana siempre (ADR-076).
  `replacementPreviews.initials` se recalcula en todos los grupos `Person`,
  con la regla de ADR-170.

### 4. Solo personas

Es la misma forma de ADR-219 §3:

- **Pedido explícito sobre algo que no es `Person`**: un patch con
  `replacementMode: initials` sobre un grupo que no es `Person`, o una regla
  de `scope: type` con `initials` sobre otro tipo, se rechaza con
  `GROUPING_INVALID_PATCH`.
- **Llegada indirecta**: un `initials` que llega a un grupo que no es
  `Person` por una regla `global` o por el modo heredado al reclasificar se
  resuelve como `placeholder`. Va en `resolveMode`, junto a la regla de
  ADR-219 §3.

### 5. La interfaz

- **Nombre**: «Iniciales», igual en el menú y en la ranura. Glifo «A.B.» y
  descripción «La primera letra de cada nombre y apellido».
- **Dónde está**: va segundo en el menú de modos, después de «Etiquetar».
  Aparece en las filas de Personas y en el menú del tipo Personas. No
  aparece en los otros tipos.
- **«Todo el documento» no lo ofrece**: se aplica a todos los tipos, y en
  los demás caería en «Etiquetar» sin avisar.
- **El menú muestra el resultado exacto**, de
  `replacementPreviews.initials` (ADR-169 §6).
- **El botón de género se oculta**, porque las iniciales no lo usan.
  `isPersonGenderToggleVisible` ya lo muestra solo en `placeholder` y
  `synthetic` (ADR-071 §1), así que no cambia.
- **Cambiar tipo**: si una persona en «Iniciales» pasa a otro tipo, «Cómo
  queda» avisa que pasa a «Etiquetar», como con «Dato falso» en un tipo
  propio (ADR-229 §3).
- **El filtro «Modo de reemplazo»** lista «Iniciales» con su glifo
  (ADR-250 §3).
- **Espacio justo** (ADR-062): es un modo con texto, y el aviso y su
  diálogo funcionan como en los demás.

### 6. Render y export

- Es un modo con texto. Render dibuja `replacementValue` como en
  `placeholder` y `synthetic`, con el ajuste al ancho de ADR-058 §1.
- La capa de texto del PDF (ADR-244) y el Word limpio (`core/OOXML.md`) ya
  usan `replacementValue` en todo modo que no es `redact`. No cambian.
- **La hoja de referencia** (ADR-059) no lista los grupos en `initials`,
  como no lista los de `mask` ni los de `synthetic`: lista prefijos de
  etiquetas, y las iniciales no tienen prefijo.

### 7. La escalera de abreviaturas

`initials` no participa (ADR-057 §6). «M.F.» ya es corto, y acortarlo
perdería la persona. Si no entra, lo resuelve el render, como en los demás
modos.

## Consecuencias

- **`core/Contracts.md`**:
  - §5, el enum y `ReplacementPreviews`;
  - la nota de los campos de la 1.1, en la línea de
    `ReplacementPreviews.synthetic`.
- **`architecture/03_Data_Model.md`**:
  - §9, la fila de `replacementPreviews` y los invariantes;
  - §11, el enum, la tabla por modo y el párrafo de los modos que dependen
    del tipo.
- **`core/Grouping_Engine.md`**:
  - «Resolución de modo»;
  - «`replacementValue` por modo»;
  - «Vistas previas»;
  - la escalera;
  - los casos 98 a 105 de §13 y sus filas de §14:
    - `initials are built from canonicalValue: "Martina Ferreyra" gives "M.F."` (unit, caso 98);
    - `initials skip de, del, la, las, los and y, keep accents and split on hyphens` (unit, caso 99);
    - `a one-word name gives one initial and a value without letters falls back to placeholder` (edge, caso 100);
    - `persons with the same initials get " 1" and " 2" by indexInType, whatever their mode` (unit, caso 101);
    - `a new person with the same initials renumbers the other group and emits GROUP_REPLACEMENT_CHANGED` (unit, caso 102);
    - `initials on a non-person group by patch or type rule is rejected with GROUPING_INVALID_PATCH` (edge, caso 103);
    - `initials reaching a non-person group by global rule or retype resolves to placeholder` (edge, caso 104);
    - `replacementPreviews.initials is "" outside Person and equals replacementValue in initials mode` (contract, caso 105).
- **`core/Render_Engine.md`**: la lista de modos con texto.
- **`core/Export_Engine.md`**: el caso 22, que nombra los modos sin fila en
  la hoja de referencia.
- **`ui/UX_Guidelines.md`** §3.5 y **`ui/Components.md`** §3.4: el modo en
  la tabla de nombres y descripciones.
- **Notas al pie de ADR-012 y ADR-060 §1**: este ADR suma un quinto modo,
  y no contradice el argumento del género.
- **El código va en commits separados**, uno por módulo:
  - `shared`, con el enum y el contrato;
  - `grouping-engine`;
  - `render-engine` y `export-engine`, solo si un `switch` exhaustivo pide
    el caso nuevo;
  - `apps/react-client`.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Iniciales como otro nivel de la escalera de «Etiquetar» | La escalera abrevia el tipo y conserva el número. Las iniciales salen del nombre: es otro texto, no otra abreviatura |
| Que la interfaz arme las iniciales | El motor calcula todo reemplazo (U-3, ADR-170), y Render y Export leen `replacementValue`, no la interfaz |
| Contar el choque solo entre las personas en «Iniciales» | Cambiar el modo de una persona cambiaría el reemplazo de otra, y la vista previa no diría lo que va a salir |
| «M. F.» con espacio, o «m.f.» | El mantenedor eligió «M.F.» el 2026-12-17 |
| Dejar iguales dos «M.F.» | En el documento parecerían la misma persona |
