/**
 * ADR-251: el modo `initials` ("Martina Ferreyra" -> "M.F."). Funciones puras;
 * el motor decide cuándo llamarlas (`grouping.engine.ts`).
 */

/** Partículas que no dan inicial (ADR-251 §2, paso 3), sin distinguir mayúsculas. */
const SKIPPED_WORDS: ReadonlySet<string> = new Set(["de", "del", "la", "las", "los", "y"]);

const LETTER = /\p{L}/u;

/**
 * `buildInitials` es pura, y el motor la llama por cada grupo `Person` en cada
 * recálculo; la memoria evita rehacer la misma partición. Acotada: al pasar el
 * tope se vacía entera (no hay nada que invalidar, el resultado no cambia).
 */
const INITIALS_MEMO_MAX = 20_000;
const initialsMemo = new Map<string, string>();

/** La primera letra de `word`, o `undefined` si no tiene ninguna. */
function firstLetter(word: string): string | undefined {
  for (const char of word) {
    if (LETTER.test(char)) return char;
  }
  return undefined;
}

/**
 * Las iniciales de `canonicalValue` (ADR-251 §2):
 *
 * 1. El valor en NFC se parte en palabras; separan el espacio y el guion.
 * 2. Una palabra sin ninguna letra se descarta.
 * 3. Se saltean «de», «del», «la», «las», «los» e «y», sin distinguir
 *    mayúsculas. Si no queda ninguna palabra, se usan todas.
 * 4. Cada palabra da su primera letra con `toLocaleUpperCase("es")`, con su
 *    tilde, y un punto. Sin espacios: `M.F.`.
 * 5. Si no queda ninguna letra, `""`: el valor del grupo es el de `placeholder`.
 */
export function buildInitials(canonicalValue: string): string {
  const memoized = initialsMemo.get(canonicalValue);
  if (memoized !== undefined) return memoized;

  const words = canonicalValue
    .normalize("NFC")
    .split(/[\s-]+/u)
    .filter((word) => LETTER.test(word));
  const kept = words.filter((word) => !SKIPPED_WORDS.has(word.toLocaleLowerCase("es")));
  const used = kept.length > 0 ? kept : words;

  let initials = "";
  for (const word of used) {
    const letter = firstLetter(word);
    if (letter !== undefined) initials += `${letter.toLocaleUpperCase("es")}.`;
  }

  if (initialsMemo.size >= INITIALS_MEMO_MAX) initialsMemo.clear();
  initialsMemo.set(canonicalValue, initials);
  return initials;
}

/** Lo que `assignInitialsValues` necesita de un grupo `Person`. */
export interface InitialsPerson {
  readonly id: string;
  readonly canonicalValue: string;
  readonly indexInType: number;
}

/**
 * El valor de iniciales de cada persona, por `id` (ADR-251 §3). Si dos o más
 * dan las mismas iniciales, cada una suma `" "` y su posición entre ellas, de 1
 * en adelante, en orden de `indexInType`: `M.F. 1`, `M.F. 2`. Sin choque, no hay
 * número. Una persona sin ninguna letra da `""`: el caller usa el `placeholder`.
 */
export function assignInitialsValues(persons: ReadonlyArray<InitialsPerson>): Map<string, string> {
  const values = new Map<string, string>();
  const byInitials = new Map<string, InitialsPerson[]>();
  for (const person of persons) {
    const initials = buildInitials(person.canonicalValue);
    if (initials === "") {
      values.set(person.id, "");
      continue;
    }
    const sameInitials = byInitials.get(initials);
    if (sameInitials) sameInitials.push(person);
    else byInitials.set(initials, [person]);
  }
  for (const [initials, sameInitials] of byInitials) {
    const only = sameInitials[0];
    if (sameInitials.length === 1 && only !== undefined) {
      values.set(only.id, initials);
      continue;
    }
    const ordered = [...sameInitials].sort((a, b) => a.indexInType - b.indexInType);
    ordered.forEach((person, position) => {
      values.set(person.id, `${initials} ${position + 1}`);
    });
  }
  return values;
}
